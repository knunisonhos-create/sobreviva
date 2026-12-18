/**
 * Pipeline causal determinístico de geração da ilha (seção 2 e 3).
 *
 * Ordem obrigatória:
 *   1. máscara da ilha
 *   2. altitude (e elevação quantizada)
 *   3. inclinação
 *   4. temperatura
 *   5. umidade (com sombra de chuva)
 *   6. bioma (Whittaker + Voronoi + domain warping)
 *   7. rios e lagoas (priority-flood + flow accumulation)
 *   8. vegetação potencial (passada 1)
 *   9. FERTILIDADE (derivada, nunca aleatória)
 *  10. vegetação final (passada 2, retroalimentação)
 *  11. pedregosidade (causal)
 *  12. tile final (manchas agrupadas por ruído de detalhe)
 *  13. pós-processamento (costa, praia, rios, transições, autômato celular)
 */

import { BIOMAS, LISTA_BIOMAS } from '../dados/biomas';
import { LISTA_TILES, ehTileNeveOuGelo, indiceTile } from '../dados/tiles';
import { construirMalhasEProps } from '../render/malhaChunks';
import {
  ELEV_MAX_META,
  ModoVisualizacao,
  TEMP_MAX_NEVE,
  calcularDegrauAltitude,
  calcularElevacaoMundo,
  obterPerfilRelevo,
  type DefinicaoBioma,
  type EstatisticasMapa,
  type ParametrosGeracao,
  type RegraTile,
  type ResultadoGeracaoWorker,
} from '../tipos';
import { preencherMapaCoresModo } from './paletasDebug';
import { posProcessarMapa } from './pos-processamento';
import {
  AGUA_FOZ,
  AGUA_LAGOA,
  AGUA_MAR,
  AGUA_NENHUMA,
  AGUA_OASIS,
  AGUA_RIO,
  gerarRiosELagoas,
  transformadaDistancia,
} from './rios';
import { RuidoSimplex2D, clamp, hash2D, hashSeed, lerp, mulberry32, smoothstep } from './ruido';

interface CtxFertilidade {
  umid: number;
  temp: number;
  alt: number;
  veg: number;
  distAgua: number;
  inclinacao: number;
  distRio: number;
}

/**
 * Fórmula causal multiplicativa de fertilidade (seção 3.8).
 * Se água, temperatura ou relevo falham, a fertilidade despenca.
 */
function calcularFertilidade(
  x: number,
  y: number,
  ctx: CtxFertilidade,
  ruidoFino: RuidoSimplex2D,
): number {
  const { umid, temp, alt, veg, distAgua, inclinacao, distRio } = ctx;
  const agua = umid * 0.6 + Math.max(0, 1 - distAgua / 8) * 0.4;
  const tempIdeal = 1 - Math.abs(temp - 0.6) * 1.5;
  const organico = veg;
  const solo = (1 - inclinacao) * (1 - Math.max(0, alt - 0.6));
  let f = agua * Math.max(0, tempIdeal) * (0.4 + organico * 0.6) * solo;
  // Planície aluvial: margens de rio são muito férteis
  if (distRio < 4 && alt < 0.35) f += (1 - distRio / 4) * 0.3;
  // Ruído só para variação fina (máx ±5%, amplitude total 0.1)
  f += (ruidoFino.fbm(x * 0.1, y * 0.1, 2) - 0.5) * 0.1;
  return clamp(f, 0, 1);
}

/** Calcula distância climática (Whittaker) entre um ponto e as faixas de um bioma interior. */
function distanciaBioma(b: DefinicaoBioma, temp: number, umid: number, altEfetiva: number): number {
  const dt =
    temp < b.temp[0] ? b.temp[0] - temp : temp > b.temp[1] ? temp - b.temp[1] : 0;
  const du =
    umid < b.umid[0] ? b.umid[0] - umid : umid > b.umid[1] ? umid - b.umid[1] : 0;
  const da =
    altEfetiva < b.alt[0]
      ? b.alt[0] - altEfetiva
      : altEfetiva > b.alt[1]
        ? altEfetiva - b.alt[1]
        : 0;
  // Desempate suave pela proximidade ao centro climático da tabela
  const ct = (b.temp[0] + b.temp[1]) * 0.5;
  const cu = (b.umid[0] + b.umid[1]) * 0.5;
  const ca = (b.alt[0] + b.alt[1]) * 0.5;
  const centro = Math.abs(temp - ct) * 0.16 + Math.abs(umid - cu) * 0.16 + Math.abs(altEfetiva - ca) * 0.1;
  return dt * 2.1 + du * 2.0 + da * 1.7 + centro;
}

function dentroFaixa(v: number, faixa?: [number, number]): boolean {
  if (!faixa) return true;
  return v >= faixa[0] && v <= faixa[1];
}

/**
 * Curva monotônica em patamares (t em [0, 1] acima do nível do mar):
 * alarga a planície baixa em um grande plano contínuo, ergue mesas médias de topo
 * plano com escarpas íngremes e eleva planaltos/cumes montanhosos altos.
 * Os patamares são alinhados aos degraus de `obterPerfilRelevo(1.0)` (10 degraus, exp 1.18).
 */
function curvaPlanicieEMesa(t: number): number {
  if (t < 0.08) {
    // Faixa costeira e praia suave (degrau 0)
    return lerp(0.0, 0.125, t / 0.08);
  }
  if (t < 0.14) {
    // Degrau curto da praia para a grande planície
    return lerp(0.125, 0.16, smoothstep(0.08, 0.14, t));
  }
  if (t < 0.44) {
    // Grande planície baixa ampla e plana (degrau 1)
    return lerp(0.16, 0.242, (t - 0.14) / 0.30);
  }
  if (t < 0.52) {
    // Escarpa íngreme subindo até a mesa intermediária
    return lerp(0.242, 0.468, smoothstep(0.44, 0.52, t));
  }
  if (t < 0.69) {
    // Topo amplo e plano da mesa / planalto (degrau 4)
    return lerp(0.468, 0.542, (t - 0.52) / 0.17);
  }
  if (t < 0.76) {
    // Segunda escarpa subindo para o maciço montanhoso alto
    return lerp(0.542, 0.75, smoothstep(0.69, 0.76, t));
  }
  if (t < 0.86) {
    // Planalto alpino elevado (degrau 7)
    return lerp(0.75, 0.818, (t - 0.76) / 0.10);
  }
  // Cumes altos (degraus 8 e 9)
  return lerp(0.818, 1.0, Math.pow((t - 0.86) / 0.14, 0.85));
}

export function gerarIlhaCompleta(
  parametros: ParametrosGeracao,
  onProgresso?: (fracao: number, etapa: string) => void,
): ResultadoGeracaoWorker {
  const tInicio = performance.now();
  const reportar = (fracao: number, etapa: string) => onProgresso?.(fracao, etapa);

  const tamanho = parametros.tamanho;
  const n = tamanho * tamanho;
  const nivelMar = parametros.nivelMar;
  const seedNum = hashSeed(parametros.seed);
  const rng = mulberry32(seedNum);

  // Geradores de ruído independentes mas 100% derivados da mesma seed
  const ruidoForma = new RuidoSimplex2D(seedNum ^ 0x13579bdf);
  const ruidoRelevo = new RuidoSimplex2D(seedNum ^ 0x2468ace0);
  const ruidoCrista = new RuidoSimplex2D(seedNum ^ 0x369cf123);
  const ruidoTemp = new RuidoSimplex2D(seedNum ^ 0x48151623);
  const ruidoUmid = new RuidoSimplex2D(seedNum ^ 0x55aa55aa);
  const ruidoWarp = new RuidoSimplex2D(seedNum ^ 0x6789abcd);
  const ruidoDetalhe = new RuidoSimplex2D(seedNum ^ 0x7711ee33);
  const ruidoCor = new RuidoSimplex2D(seedNum ^ 0x89abcdef);

  // Coordenada normalizada por 256 para manter escala de feições consistente entre 128, 256 e 512
  const escalaBase = (parametros.escalaRuido / tamanho) * 3.8;
  const escalaForma = 2.1 / tamanho;

  // Fator de relevo: 0 = elevação suave, 0.35 = padrão equilibrado, 1 = grandes planícies, mesas e montanhas altas
  const pPlan = clamp(parametros.tamanhoPlanicies ?? 0.35, 0, 1);
  const pesoSuave = pPlan < 0.35 ? 1 - pPlan / 0.35 : 0;
  const pesoMesa = pPlan > 0.35 ? (pPlan - 0.35) / 0.65 : 0;
  const escalaRelevo = escalaBase * lerp(lerp(1.0, 1.06, pesoSuave), 0.68, pesoMesa);
  const ganhoFbm = lerp(lerp(0.5, 0.45, pesoSuave), 0.33, pesoMesa);
  const fatorCrista = lerp(lerp(0.36, 0.18, pesoSuave), 0.48, pesoMesa);
  const picoAlvo = lerp(lerp(0.93, 0.84, pesoSuave), 0.99, pesoMesa);

  // Índices de biomas especiais
  const biomaCostaIdx = BIOMAS.costa_dunas.indice;
  const biomaMontanhaIdx = BIOMAS.montanha_roxa.indice;
  const biomaPantanoIdx = BIOMAS.pantano.indice;
  const biomaDesertoIdx = BIOMAS.deserto.indice;
  const biomasInteriores = LISTA_BIOMAS.filter((b) => !b.ehCosteiro && !b.ehMontanha && !b.ehPantano);

  // =========================================================================
  // PASSO 1 & 2: MÁSCARA DA ILHA E ALTITUDE
  // =========================================================================
  reportar(0.06, 'Esculpindo máscara da ilha e altitude...');

  interface MascaraCentro {
    cx: number;
    cy: number;
    raio: number;
    peso: number;
  }
  const centros: MascaraCentro[] = [];
  if (parametros.formato === 'unica') {
    centros.push({
      cx: 0.5 + (rng() - 0.5) * 0.05,
      cy: 0.5 + (rng() - 0.5) * 0.05,
      raio: 0.44,
      peso: 1.0,
    });
  } else if (parametros.formato === 'duas') {
    const ang = rng() * Math.PI;
    const offX = Math.cos(ang) * 0.2;
    const offY = Math.sin(ang) * 0.2;
    centros.push({ cx: 0.5 - offX, cy: 0.5 - offY, raio: 0.30, peso: 1.0 });
    centros.push({ cx: 0.5 + offX, cy: 0.5 + offY, raio: 0.26, peso: 0.94 });
  } else {
    // Arquipélago: 1 ilha central média + 3 ilhotas periféricas distribuídas
    centros.push({
      cx: 0.5 + (rng() - 0.5) * 0.08,
      cy: 0.5 + (rng() - 0.5) * 0.08,
      raio: 0.24,
      peso: 1.0,
    });
    const angBase = rng() * Math.PI * 2;
    const qtdExtras = 3;
    for (let k = 0; k < qtdExtras; k++) {
      const a = angBase + (k * Math.PI * 2) / qtdExtras + (rng() - 0.5) * 0.4;
      const dist = 0.25 + rng() * 0.06;
      centros.push({
        cx: clamp(0.5 + Math.cos(a) * dist, 0.2, 0.8),
        cy: clamp(0.5 + Math.sin(a) * dist, 0.2, 0.8),
        raio: 0.17 + rng() * 0.05,
        peso: 0.84 + rng() * 0.14,
      });
    }
  }

  const mascara = new Float32Array(n);
  const altitude = new Float32Array(n);

  for (let y = 0; y < tamanho; y++) {
    const ny = y / tamanho;
    const row = y * tamanho;
    for (let x = 0; x < tamanho; x++) {
      const nx = x / tamanho;
      const idx = row + x;

      // Distorção orgânica da máscara
      const warp = ruidoForma.fbmSigned(x * escalaForma, y * escalaForma, 3, 2.0, 0.52) * 0.28;
      let m = 0;
      for (let c = 0; c < centros.length; c++) {
        const mc = centros[c];
        const dx = nx - mc.cx;
        const dy = ny - mc.cy;
        const d = Math.sqrt(dx * dx + dy * dy) / mc.raio;
        const v = Math.max(0, 1 - Math.pow(Math.max(0, d + warp), 2)) * mc.peso;
        // União suave entre máscaras de ilhas
        m = Math.max(m, v + m * 0.22);
      }

      // Margem obrigatória de oceano nas bordas do mapa
      const bordaX = Math.min(nx, 1 - nx);
      const bordaY = Math.min(ny, 1 - ny);
      const borda = smoothstep(0.02, 0.10, Math.min(bordaX, bordaY));
      m = clamp(m * borda, 0, 1);
      mascara[idx] = m;

      // Domain warping no relevo
      const [wx, wy] = ruidoWarp.domainWarp(x * escalaRelevo, y * escalaRelevo, 0.72, 0.55);
      const baseFbm = ruidoRelevo.fbm(wx, wy, 5, 2.05, ganhoFbm);
      const crista = ruidoCrista.ridgedFbm(wx * 1.12 + 5.3, wy * 1.12 - 8.1, 4, 2.05, 0.52);

      // Mistura fBM suave com cristas no interior (modulada por tamanhoPlanicies)
      const pesoCrista = smoothstep(0.42, 0.85, m) * fatorCrista;
      const relevo = lerp(baseFbm, baseFbm * 0.52 + crista * 0.62, pesoCrista);

      // Fórmula causal: altura = relevo * (1 - (d + warp)^2), reescalada suavemente para usar 0..1
      const h = (0.12 + relevo * 0.92) * Math.pow(m, 1.04);
      altitude[idx] = clamp(h, 0, 1);
    }
  }

  // Normalização suave do pico máximo de terra conforme o perfil de relevo
  let maxAlt = 0.01;
  for (let i = 0; i < n; i++) {
    if (altitude[i] > maxAlt) maxAlt = altitude[i];
  }
  const fatorAlt = maxAlt > 0.35 ? picoAlvo / maxAlt : 1.0;
  for (let i = 0; i < n; i++) {
    altitude[i] = clamp(altitude[i] * fatorAlt, 0, 1);
  }

  // Remodelagem causal de altitude para elevação suave ou planícies/mesas amplas (antes de inclinação e clima)
  if (pesoMesa > 0.01) {
    // Suavização 3×3 leve antes da curva em degraus para bordas de mesa limpas e contínuas
    const copiaAlt = new Float32Array(altitude);
    const forcaSuav = pesoMesa * 0.72;
    for (let y = 1; y < tamanho - 1; y++) {
      const row = y * tamanho;
      for (let x = 1; x < tamanho - 1; x++) {
        const idx = row + x;
        if (copiaAlt[idx] < nivelMar) continue;
        const media =
          (copiaAlt[idx] * 4 +
            copiaAlt[idx - 1] +
            copiaAlt[idx + 1] +
            copiaAlt[idx - tamanho] +
            copiaAlt[idx + tamanho]) *
          0.125;
        altitude[idx] = lerp(copiaAlt[idx], Math.max(nivelMar + 0.002, media), forcaSuav);
      }
    }
    const faixaTerra = Math.max(0.15, 1 - nivelMar);
    const misturaMesa = pesoMesa * 0.94;
    for (let i = 0; i < n; i++) {
      if (altitude[i] < nivelMar) continue;
      const t = clamp((altitude[i] - nivelMar) / faixaTerra, 0, 1);
      const tNovo = lerp(t, curvaPlanicieEMesa(t), misturaMesa);
      altitude[i] = clamp(nivelMar + tNovo * faixaTerra, nivelMar + 0.001, 1);
    }
  } else if (pesoSuave > 0.01) {
    const faixaTerra = Math.max(0.15, 1 - nivelMar);
    for (let i = 0; i < n; i++) {
      if (altitude[i] < nivelMar) continue;
      const t = clamp((altitude[i] - nivelMar) / faixaTerra, 0, 1);
      const tNovo = lerp(t, Math.pow(t, 0.92), pesoSuave * 0.7);
      altitude[i] = clamp(nivelMar + tNovo * faixaTerra, nivelMar + 0.001, 1);
    }
  }

  // Suavização anti-pontas em terra firme: elimina picos/buracos isolados de 1 tile
  // e arredonda cristas finas demais produzidas por ridgedFbm
  {
    const altCopia = new Float32Array(n);
    for (let passada = 0; passada < 2; passada++) {
      altCopia.set(altitude);
      for (let y = 1; y < tamanho - 1; y++) {
        const row = y * tamanho;
        for (let x = 1; x < tamanho - 1; x++) {
          const idx = row + x;
          const a = altCopia[idx];
          if (a < nivelMar) continue;
          const aW = altCopia[idx - 1];
          const aE = altCopia[idx + 1];
          const aN = altCopia[idx - tamanho];
          const aS = altCopia[idx + tamanho];
          const max4 = Math.max(aW, aE, aN, aS);
          const min4 = Math.min(aW, aE, aN, aS);
          const avg4 = (aW + aE + aN + aS) * 0.25;
          if (a > max4) {
            altitude[idx] = Math.max(nivelMar + 0.001, lerp(a, max4, 0.85));
          } else if (a < min4) {
            altitude[idx] = Math.max(nivelMar + 0.001, lerp(a, min4, 0.80));
          } else if (pesoMesa <= 0.35 && a - avg4 > 0.012) {
            altitude[idx] = Math.max(nivelMar + 0.001, lerp(a, avg4, 0.30));
          }
        }
      }
    }
  }

  // =========================================================================
  // PASSO 3: INCLINAÇÃO
  // =========================================================================
  reportar(0.14, 'Calculando inclinação e encostas...');
  const inclinacao = new Float32Array(n);
  const escalaInc = (tamanho / 256) * 11;
  for (let y = 1; y < tamanho - 1; y++) {
    const row = y * tamanho;
    for (let x = 1; x < tamanho - 1; x++) {
      const idx = row + x;
      const gx = altitude[idx + 1] - altitude[idx - 1];
      const gy = altitude[idx + tamanho] - altitude[idx - tamanho];
      inclinacao[idx] = clamp(Math.sqrt(gx * gx + gy * gy) * escalaInc, 0, 1);
    }
  }

  // Distância inicial ao mar (para moderação térmica e umidade costeira)
  const distMar = transformadaDistancia(tamanho, tamanho, (i) => altitude[i] < nivelMar);

  // =========================================================================
  // PASSO 4: TEMPERATURA
  // =========================================================================
  reportar(0.22, 'Simulando temperatura e efeito da altitude...');
  const temperatura = new Float32Array(n);
  const escalaClima = (parametros.escalaRuido / tamanho) * 1.9;
  for (let y = 0; y < tamanho; y++) {
    const row = y * tamanho;
    for (let x = 0; x < tamanho; x++) {
      const idx = row + x;
      const a = altitude[idx];
      // Norte visual isométrico está em (x + y) menor (topo da tela)
      const sulNorm = (x + y) / (2 * tamanho);
      const gradienteNorte = (sulNorm - 0.5) * 0.46;
      const rTemp = ruidoTemp.fbmSigned(x * escalaClima + 17.2, y * escalaClima - 9.4, 3, 2.0, 0.5) * 0.36;

      // Base ao nível do mar calibrada para que planícies fiquem em torno de 0.52-0.62 após -alt*0.4
      let t = 0.68 + gradienteNorte + rTemp + parametros.temperaturaGlobal;
      // Reduzida pela altitude: montanha é mais fria
      t -= a * 0.4;
      // Água modera extremos: perto do mar aproxima de 0.54
      const modMar = Math.max(0, 1 - distMar[idx] / (tamanho * 0.06)) * 0.18;
      t = lerp(t, 0.54, modMar);
      temperatura[idx] = clamp(t, 0, 1);
    }
  }

  // =========================================================================
  // PASSO 5: UMIDADE (COM SOMBRA DE CHUVA)
  // =========================================================================
  reportar(0.30, 'Simulando umidade e sombra de chuva...');
  const umidade = new Float32Array(n);
  const radVento = (parametros.direcaoVento * Math.PI) / 180;
  // Vetor apontando CONTRA o vento (upwind) para detectar barreiras montanhosas
  const upX = -Math.cos(radVento);
  const upY = -Math.sin(radVento);
  const passosVento = Math.round(tamanho * 0.14);

  for (let y = 0; y < tamanho; y++) {
    const row = y * tamanho;
    for (let x = 0; x < tamanho; x++) {
      const idx = row + x;
      const a = altitude[idx];
      const rUmid = ruidoUmid.fbmSigned(x * escalaClima - 31.5, y * escalaClima + 22.8, 3, 2.0, 0.5) * 0.50;
      const proxMar = Math.max(0, 1 - distMar[idx] / (tamanho * 0.08)) * 0.16;
      // Leve bônus de condensação em altitude média
      const bonusAlt = Math.exp(-Math.pow((a - 0.46) / 0.15, 2)) * 0.08;

      // Sombra de chuva: soma barreiras mais altas a barlavento
      let sombra = 0;
      let barlavento = 0;
      if (a >= nivelMar) {
        for (let s = 2; s <= passosVento; s += 2) {
          const sx = Math.round(x + upX * s);
          const sy = Math.round(y + upY * s);
          if (sx < 0 || sy < 0 || sx >= tamanho || sy >= tamanho) break;
          const ha = altitude[sy * tamanho + sx];
          const diff = ha - a;
          if (diff > 0.07) {
            sombra += diff * (1 - s / passosVento) * 0.12;
          } else if (diff < -0.09 && s < 10) {
            barlavento += 0.016;
          }
        }
      }

      const u =
        0.47 +
        rUmid +
        proxMar +
        bonusAlt +
        Math.min(0.09, barlavento) -
        Math.min(0.40, sombra) +
        parametros.umidadeGlobal;
      umidade[idx] = clamp(u, 0, 1);
    }
  }

  // Helper: normaliza altitude acima do mar para a escala padrão [0.20, 1.0] quando o usuário muda nivelMar.
  // Decisão: mantém as faixas de bioma/tile em biomas.ts coerentes mesmo ao elevar ou abaixar o nível do mar.
  const paraAltEfetiva = (a: number): number => {
    if (a < nivelMar) return (a / Math.max(0.02, nivelMar)) * 0.2;
    return 0.2 + ((a - nivelMar) / Math.max(0.15, 1 - nivelMar)) * 0.8;
  };

  // =========================================================================
  // PASSO 6: BIOMA (WHITTAKER + VORONOI + DOMAIN WARPING)
  // =========================================================================
  reportar(0.40, 'Classificando biomas (Whittaker e Voronoi)...');

  // Espalha ~64 pontos-âncora Voronoi determinísticos em grade com jitter
  interface AncoraVoronoi {
    x: number;
    y: number;
    temp: number;
    umid: number;
    biomaIdx: number;
  }
  const ancoras: AncoraVoronoi[] = [];
  const gradeV = 8;
  for (let gy = 0; gy < gradeV; gy++) {
    for (let gx = 0; gx < gradeV; gx++) {
      const px = ((gx + 0.15 + rng() * 0.7) / gradeV) * tamanho;
      const py = ((gy + 0.15 + rng() * 0.7) / gradeV) * tamanho;
      const ix = clamp(Math.floor(px), 0, tamanho - 1);
      const iy = clamp(Math.floor(py), 0, tamanho - 1);
      const idx = iy * tamanho + ix;
      if (altitude[idx] < nivelMar) continue;
      const t = temperatura[idx];
      const u = umidade[idx];
      const ae = paraAltEfetiva(altitude[idx]);
      let melhor = biomasInteriores[0];
      let melhorD = 999;
      for (const b of biomasInteriores) {
        const d = distanciaBioma(b, t, u, ae);
        if (d < melhorD) {
          melhorD = d;
          melhor = b;
        }
      }
      ancoras.push({
        x: px,
        y: py,
        temp: (melhor.temp[0] + melhor.temp[1]) * 0.5,
        umid: (melhor.umid[0] + melhor.umid[1]) * 0.5,
        biomaIdx: melhor.indice,
      });
    }
  }

  const bioma = new Uint8Array(n);
  const faixaCosta = Math.max(4, Math.round((tamanho / 256) * 7.2));
  const escalaWarpVoronoi = 0.025 * (256 / tamanho);
  const forcaWarpVoronoi = 11 * (tamanho / 256);

  for (let y = 0; y < tamanho; y++) {
    const row = y * tamanho;
    for (let x = 0; x < tamanho; x++) {
      const idx = row + x;
      const a = altitude[idx];
      const ae = paraAltEfetiva(a);

      // Faixa costeira e dunas (até ~7 tiles do mar em altitude baixa)
      const jitterCosta = ruidoWarp.fbmSigned(x * 0.06, y * 0.06, 2) * 2.4;
      if (a >= nivelMar && distMar[idx] <= faixaCosta + jitterCosta && ae < 0.38 && inclinacao[idx] < 0.38) {
        bioma[idx] = biomaCostaIdx;
        continue;
      }

      // Montanha rochosa roxa em altitude alta (> 0.65) ou encostas muito elevadas e íngremes
      const jitterMont = ruidoWarp.fbmSigned(x * 0.05 + 11, y * 0.05 - 7, 2) * 0.04;
      if (ae > 0.65 + jitterMont || (ae > 0.60 && inclinacao[idx] > 0.56)) {
        bioma[idx] = biomaMontanhaIdx;
        continue;
      }

      // Mistura do clima real com o bioma-âncora Voronoi mais próximo (com domain warping)
      let tMist = temperatura[idx];
      let uMist = umidade[idx];
      if (ancoras.length > 0 && a >= nivelMar) {
        const [wx, wy] = ruidoWarp.domainWarp(x, y, escalaWarpVoronoi, forcaWarpVoronoi);
        let melhorA = ancoras[0];
        let melhorDistSq = 1e12;
        for (let k = 0; k < ancoras.length; k++) {
          const an = ancoras[k];
          const dx = wx - an.x;
          const dy = wy - an.y;
          const dSq = dx * dx + dy * dy;
          if (dSq < melhorDistSq) {
            melhorDistSq = dSq;
            melhorA = an;
          }
        }
        tMist = lerp(temperatura[idx], melhorA.temp, 0.44);
        uMist = lerp(umidade[idx], melhorA.umid, 0.44);
      }

      let melhor = biomasInteriores[0];
      let melhorD = 999;
      for (const b of biomasInteriores) {
        const d = distanciaBioma(b, tMist, uMist, ae);
        if (d < melhorD) {
          melhorD = d;
          melhor = b;
        }
      }
      bioma[idx] = melhor.indice;
    }
  }

  // =========================================================================
  // PASSO 7: RIOS E LAGOAS
  // =========================================================================
  reportar(0.50, 'Traçando rios, lagoas e acumulação de fluxo...');
  const hidro = gerarRiosELagoas(
    tamanho,
    altitude,
    umidade,
    temperatura,
    bioma,
    nivelMar,
    parametros.numRios,
    seedNum,
    biomaDesertoIdx,
    biomaPantanoIdx,
    pPlan,
  );

  // Recalcula umidade perto de rios/lagoas recém-criados e forma Pântanos em baixadas alagadiças
  for (let i = 0; i < n; i++) {
    if (hidro.tipoAgua[i] === AGUA_NENHUMA) {
      const bonusRio = Math.max(0, 1 - hidro.distRio[i] / 7) * 0.24;
      const bonusLagoa =
        hidro.distAgua[i] < 8 && distMar[i] > hidro.distAgua[i] + 1
          ? Math.max(0, 1 - hidro.distAgua[i] / 8) * 0.26
          : 0;
      umidade[i] = clamp(umidade[i] + Math.max(bonusRio, bonusLagoa), 0, 1);

      const ae = paraAltEfetiva(altitude[i]);
      if (
        ae < 0.38 &&
        inclinacao[i] < 0.24 &&
        umidade[i] > 0.64 &&
        temperatura[i] > 0.36 &&
        temperatura[i] < 0.86 &&
        bioma[i] !== biomaDesertoIdx &&
        distMar[i] > 3.5 &&
        (hidro.distAgua[i] < 14 || umidade[i] > 0.75)
      ) {
        bioma[i] = biomaPantanoIdx;
      }
    }
  }

  // =========================================================================
  // PASSO 8: VEGETAÇÃO POTENCIAL (PASSADA 1)
  // =========================================================================
  reportar(0.60, 'Calculando vegetação potencial...');
  const vegetacaoPot = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (hidro.tipoAgua[i] !== AGUA_NENHUMA) {
      vegetacaoPot[i] = 0;
      continue;
    }
    const b = LISTA_BIOMAS[bioma[i]];
    const u = umidade[i];
    const t = temperatura[i];
    const ae = paraAltEfetiva(altitude[i]);
    const fatorUmid = smoothstep(0.06, 0.70, u);
    const fatorTemp = clamp(1 - Math.abs(t - 0.58) * 1.25, 0.18, 1);
    const fatorAlt = clamp(1 - smoothstep(0.58, 0.86, ae) * 0.92, 0.04, 1);
    vegetacaoPot[i] = clamp(fatorUmid * fatorTemp * fatorAlt * b.vegBase * 1.38, 0, 1);
  }

  // =========================================================================
  // PASSO 9: FERTILIDADE (DERIVADA, NUNCA ALEATÓRIA)
  // =========================================================================
  reportar(0.66, 'Derivando fertilidade causal do solo...');
  const fertilidade = new Float32Array(n);
  const ctxFert: CtxFertilidade = {
    umid: 0,
    temp: 0,
    alt: 0,
    veg: 0,
    distAgua: 0,
    inclinacao: 0,
    distRio: 0,
  };
  for (let y = 0; y < tamanho; y++) {
    const row = y * tamanho;
    for (let x = 0; x < tamanho; x++) {
      const idx = row + x;
      if (hidro.tipoAgua[idx] !== AGUA_NENHUMA) {
        fertilidade[idx] = 0;
        continue;
      }
      ctxFert.umid = umidade[idx];
      ctxFert.temp = temperatura[idx];
      ctxFert.alt = altitude[idx];
      ctxFert.veg = vegetacaoPot[idx];
      ctxFert.distAgua = hidro.distAgua[idx];
      ctxFert.inclinacao = inclinacao[idx];
      ctxFert.distRio = hidro.distRio[idx];
      let f = calcularFertilidade(x, y, ctxFert, ruidoDetalhe);
      // Deserto permanece estéril fora de oásis imediatos (critério de aceitação)
      if (bioma[idx] === biomaDesertoIdx && hidro.distAgua[idx] > 4) {
        f = Math.min(f, 0.16);
      }
      fertilidade[idx] = f;
    }
  }

  // =========================================================================
  // PASSO 10 & 11: VEGETAÇÃO FINAL (PASSADA 2) E PEDREGOSIDADE
  // =========================================================================
  reportar(0.72, 'Aplicando retroalimentação de vegetação e pedregosidade...');
  const vegetacao = new Float32Array(n);
  const pedregosidade = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (hidro.tipoAgua[i] !== AGUA_NENHUMA) {
      vegetacao[i] = 0;
      pedregosidade[i] = 0;
      continue;
    }
    const f = fertilidade[i];
    vegetacao[i] = clamp(vegetacaoPot[i] * (0.5 + f * 0.5), 0, 1);
    pedregosidade[i] = clamp(
      inclinacao[i] * 0.5 + Math.max(0, altitude[i] - 0.45) * 0.8 + (1 - f) * 0.2,
      0,
      1,
    );
  }

  // =========================================================================
  // PASSO 12: ESCOLHA DO TILE FINAL
  // =========================================================================
  reportar(0.78, 'Selecionando tiles finais em manchas orgânicas...');
  const tile = new Uint16Array(n);

  // Cache de índices dos tiles de água/costa
  const idxMarProfundo = indiceTile('mar_profundo');
  const idxMar = indiceTile('mar');
  const idxMarRaso = indiceTile('mar_raso_costeiro');
  const idxRecife = indiceTile('recife_raso');
  const idxBancoAreia = indiceTile('banco_de_areia_submerso');
  const idxPocaMare = indiceTile('poca_de_mare');
  const idxPraiaClara = indiceTile('praia_areia_clara');
  const idxPraiaMolhada = indiceTile('praia_areia_molhada');
  const idxPraiaPedregosa = indiceTile('praia_pedregosa');
  const idxPraiaConchas = indiceTile('praia_conchas');
  const idxRioRaso = indiceTile('agua_rasa_rio_corrente');
  const idxRioFundo = indiceTile('agua_profunda_rio');
  const idxCorredeira = indiceTile('rio_corredeira');
  const idxFoz = indiceTile('foz_de_rio');
  const idxMargemRioLama = indiceTile('margem_de_rio_lama');
  const idxMargemRioGrama = indiceTile('margem_de_rio_grama');
  const idxLagoaRasa = indiceTile('agua_rasa_lagoa');
  const idxLagoaFunda = indiceTile('agua_profunda_lagoa');
  const idxMargemLagoaLama = indiceTile('margem_lagoa_lama');
  const idxLagoaVitorias = indiceTile('lagoa_com_vitorias_regias');
  const idxLagoaJuncos = indiceTile('lagoa_com_juncos');
  const idxCachoeiraTopo = indiceTile('cachoeira_topo');
  const idxCachoeiraBase = indiceTile('cachoeira_base');
  const idxRioCongelado = indiceTile('rio_congelado');
  const idxOasisAgua = indiceTile('oasis_agua_rasa');

  // Pré-compila regras com índice numérico para evitar lookup por string no loop
  const regrasPorBioma: Array<Array<{ regra: RegraTile; tileIdx: number }>> = LISTA_BIOMAS.map((b) =>
    b.tiles.map((regra) => ({ regra, tileIdx: indiceTile(regra.id) })),
  );
  const candidatas: Array<{ tileIdx: number; peso: number }> = [];

  for (let y = 0; y < tamanho; y++) {
    const row = y * tamanho;
    for (let x = 0; x < tamanho; x++) {
      const idx = row + x;
      const ta = hidro.tipoAgua[idx];
      const a = altitude[idx];
      const ae = paraAltEfetiva(a);
      const t = temperatura[idx];
      const u = umidade[idx];
      const inc = inclinacao[idx];
      const veg = vegetacao[idx];
      const fert = fertilidade[idx];
      const pedra = pedregosidade[idx];
      // Ruído de detalhe em escala ~0.08 para manchas agrupadas (nunca pixels soltos)
      const nDet = ruidoDetalhe.fbm(x * 0.08, y * 0.08, 3, 2.0, 0.5);
      const nDet2 = ruidoDetalhe.fbm(x * 0.065 + 73.1, y * 0.065 - 41.9, 2);

      // 1. Água e costa primeiro
      if (ta === AGUA_MAR) {
        if (ae < 0.05) {
          tile[idx] = idxMarProfundo;
        } else if (ae < 0.15) {
          tile[idx] = idxMar;
        } else {
          // Água rasa costeira com recifes (águas mornas), bancos de areia e poças de maré
          if (t > 0.54 && nDet > 0.68 && ae > 0.16 && ae < 0.19) {
            tile[idx] = idxRecife;
          } else if (nDet2 > 0.74 && distMar[idx] <= 2.5 && ae > 0.175) {
            tile[idx] = idxBancoAreia;
          } else if (nDet < 0.24 && ae > 0.188 && inc < 0.15) {
            tile[idx] = idxPocaMare;
          } else {
            tile[idx] = idxMarRaso;
          }
        }
        continue;
      }

      if (ta === AGUA_FOZ) {
        tile[idx] = idxFoz;
        continue;
      }

      if (ta === AGUA_RIO) {
        if (t < 0.24) {
          tile[idx] = idxRioCongelado;
        } else if (hidro.ehCachoeiraTopo[idx]) {
          tile[idx] = idxCachoeiraTopo;
        } else if (hidro.ehCachoeiraBase[idx]) {
          tile[idx] = idxCachoeiraBase;
        } else if (hidro.ehCorredeira[idx] || inc > 0.28) {
          tile[idx] = idxCorredeira;
        } else if (hidro.fluxoBruto[idx] > 4.6) {
          tile[idx] = idxRioFundo;
        } else {
          tile[idx] = idxRioRaso;
        }
        continue;
      }

      if (ta === AGUA_OASIS) {
        tile[idx] = idxOasisAgua;
        continue;
      }

      if (ta === AGUA_LAGOA) {
        if (hidro.distMargemLagoa[idx] > 2.0) {
          tile[idx] = idxLagoaFunda;
        } else if (t > 0.44 && nDet > 0.68) {
          tile[idx] = idxLagoaVitorias;
        } else if (nDet2 > 0.66) {
          tile[idx] = idxLagoaJuncos;
        } else {
          tile[idx] = idxLagoaRasa;
        }
        continue;
      }

      // Praia imediata junto ao mar (ae 0.20–0.24 e adjacente à água)
      if (ae < 0.242 && distMar[idx] <= 2.8) {
        if (pedra > 0.42 || inc > 0.28) {
          tile[idx] = idxPraiaPedregosa;
        } else if (distMar[idx] <= 1.25) {
          tile[idx] = idxPraiaMolhada;
        } else if (nDet > 0.68) {
          tile[idx] = idxPraiaConchas;
        } else {
          tile[idx] = idxPraiaClara;
        }
        continue;
      }

      // Margens imediatas de rios e lagoas (exceto deserto que usa tiles de oásis)
      if (bioma[idx] !== biomaDesertoIdx && bioma[idx] !== biomaMontanhaIdx) {
        if (hidro.ehMargemRio[idx] && nDet > 0.36) {
          tile[idx] = fert > 0.48 && nDet2 > 0.46 ? idxMargemRioGrama : idxMargemRioLama;
          continue;
        }
        if (hidro.ehMargemLagoa[idx] && nDet > 0.44) {
          tile[idx] = idxMargemLagoaLama;
          continue;
        }
      }

      // 2. Em terra: seleciona pela tabela causal do bioma (faixa de prioridade + peso + ruído agrupado)
      const regras = regrasPorBioma[bioma[idx]];
      candidatas.length = 0;
      let melhorPrio = -999;
      let banda = 10;

      for (let k = 0; k < regras.length; k++) {
        const item = regras[k];
        const rg = item.regra;
        if (melhorPrio !== -999 && rg.prioridade < melhorPrio - banda) break;
        if (t > TEMP_MAX_NEVE && ehTileNeveOuGelo(LISTA_TILES[item.tileIdx])) continue;

        if (!dentroFaixa(veg, rg.veg)) continue;
        if (!dentroFaixa(fert, rg.fert)) continue;
        if (!dentroFaixa(pedra, rg.pedra)) continue;
        if (!dentroFaixa(u, rg.umid)) continue;
        if (!dentroFaixa(ae, rg.alt)) continue;
        if (!dentroFaixa(inc, rg.inclinacao)) continue;
        if (!dentroFaixa(t, rg.temp)) continue;
        if (rg.distAguaMax !== undefined && hidro.distAgua[idx] > rg.distAguaMax) continue;
        if (rg.distRioMax !== undefined && hidro.distRio[idx] > rg.distRioMax) continue;
        if (rg.distMarMax !== undefined && distMar[idx] > rg.distMarMax) continue;

        if (melhorPrio === -999) {
          melhorPrio = rg.prioridade;
          // Regras de altíssima prioridade (oásis, neve no pico, penhasco) usam banda estreita
          banda = melhorPrio >= 90 ? 4 : 11;
        }
        candidatas.push({ tileIdx: item.tileIdx, peso: rg.peso });
      }

      if (candidatas.length === 0) {
        // Fallback causal: escolhe a regra geral mais próxima de (veg, fert, pedra) sem cair em terra árida sob floresta
        let melhorFb = regras[regras.length - 1].tileIdx;
        let menorDist = 999;
        for (let k = 0; k < regras.length; k++) {
          const item = regras[k];
          const rg = item.regra;
          if (rg.distAguaMax !== undefined || rg.distRioMax !== undefined || rg.distMarMax !== undefined) continue;
          if (rg.prioridade >= 90) continue;
          if (t > TEMP_MAX_NEVE && (ehTileNeveOuGelo(LISTA_TILES[item.tileIdx]) || (rg.temp && rg.temp[1] <= TEMP_MAX_NEVE))) continue;
          let d = 0;
          if (rg.veg) d += (veg < rg.veg[0] ? rg.veg[0] - veg : veg > rg.veg[1] ? veg - rg.veg[1] : 0) * 2.4;
          if (rg.fert) d += (fert < rg.fert[0] ? rg.fert[0] - fert : fert > rg.fert[1] ? fert - rg.fert[1] : 0) * 1.6;
          if (rg.pedra) d += (pedra < rg.pedra[0] ? rg.pedra[0] - pedra : pedra > rg.pedra[1] ? pedra - rg.pedra[1] : 0) * 1.4;
          if (rg.umid) d += (u < rg.umid[0] ? rg.umid[0] - u : u > rg.umid[1] ? u - rg.umid[1] : 0) * 1.0;
          if (rg.alt) d += (ae < rg.alt[0] ? rg.alt[0] - ae : ae > rg.alt[1] ? ae - rg.alt[1] : 0) * 1.2;
          if (rg.inclinacao) d += (inc < rg.inclinacao[0] ? rg.inclinacao[0] - inc : inc > rg.inclinacao[1] ? inc - rg.inclinacao[1] : 0) * 1.0;
          if (rg.temp) d += (t < rg.temp[0] ? rg.temp[0] - t : t > rg.temp[1] ? t - rg.temp[1] : 0) * 2.8;
          if (d < menorDist) {
            menorDist = d;
            melhorFb = item.tileIdx;
          }
        }
        tile[idx] = melhorFb;
      } else if (candidatas.length === 1) {
        tile[idx] = candidatas[0].tileIdx;
      } else {
        // Resolve empates com peso + ruído suave de detalhe (~0.08) para manchas naturais
        let somaPesos = 0;
        for (let k = 0; k < candidatas.length; k++) somaPesos += candidatas[k].peso;
        // Combina fBM suave (92%) com hash mínimo (8%) para quebrar contornos rígidos sem virar ruído
        const seletor = clamp(nDet * 0.68 + nDet2 * 0.24 + hash2D(x, y, seedNum ^ 617) * 0.08, 0, 0.9999);
        let alvo = seletor * somaPesos;
        let escolhido = candidatas[candidatas.length - 1].tileIdx;
        for (let k = 0; k < candidatas.length; k++) {
          alvo -= candidatas[k].peso;
          if (alvo <= 0) {
            escolhido = candidatas[k].tileIdx;
            break;
          }
        }
        tile[idx] = escolhido;
      }
    }
  }

  // =========================================================================
  // PASSO 13: PÓS-PROCESSAMENTO
  // =========================================================================
  reportar(0.84, 'Aplicando pós-processamento e transições...');
  posProcessarMapa(tamanho, tile, bioma, hidro.tipoAgua, altitude, temperatura, nivelMar, ruidoDetalhe);

  // Remove pontas/torres discretas de 1 tile criadas pela quantização em degraus
  {
    const perfilRelevo = obterPerfilRelevo(pPlan);
    const faixaTerra = Math.max(0.15, 1 - nivelMar);
    const altParaDegrau = (dTarget: number): number => {
      const clampedD = clamp(dTarget, 0, perfilRelevo.degraus - 1);
      const norm = Math.pow((clampedD + 0.5) / perfilRelevo.degraus, 1 / perfilRelevo.expoente);
      return clamp(nivelMar + norm * faixaTerra, nivelMar + 0.002, 1);
    };
    const degViz = (nIdx: number): number => {
      const ta = hidro.tipoAgua[nIdx];
      if (ta === AGUA_MAR || ta === AGUA_FOZ) return -1;
      return calcularDegrauAltitude(altitude[nIdx], nivelMar, pPlan);
    };
    const vizOffsets = [-1, 1, -tamanho, tamanho];

    for (let passada = 0; passada < 2; passada++) {
      for (let y = 1; y < tamanho - 1; y++) {
        const row = y * tamanho;
        for (let x = 1; x < tamanho - 1; x++) {
          const idx = row + x;
          if (hidro.tipoAgua[idx] !== AGUA_NENHUMA || LISTA_TILES[tile[idx]].ehAgua) continue;
          const dP = calcularDegrauAltitude(altitude[idx], nivelMar, pPlan);
          if (dP <= 0) continue;

          let menores = 0;
          let maxVizDeg = -1;
          let maxVizAlt = nivelMar + 0.002;
          for (let k = 0; k < 4; k++) {
            const nIdx = idx + vizOffsets[k];
            const dv = degViz(nIdx);
            if (dv < dP) menores++;
            if (dv > maxVizDeg) {
              maxVizDeg = dv;
              maxVizAlt = altitude[nIdx];
            } else if (dv === maxVizDeg && dv >= 0 && altitude[nIdx] > maxVizAlt) {
              maxVizAlt = altitude[nIdx];
            }
          }

          if (menores === 4) {
            // Saliência isolada de 1×1 acima dos 4 vizinhos cardinais
            altitude[idx] = maxVizDeg < 0 ? altParaDegrau(0) : Math.min(altitude[idx], maxVizAlt);
          } else if (menores >= 3 && dP >= maxVizDeg + 2) {
            // Espigão de 1 tile saltando 2+ níveis acima de 3 vizinhos vira rampa de 1 nível
            altitude[idx] = altParaDegrau(Math.max(0, maxVizDeg + 1));
          }
        }
      }
    }
  }

  // Calcula elevação quantizada final (usando o micro-degrau de cada tile)
  const elevacao = new Float32Array(n);
  let somaX = 0;
  let somaY = 0;
  let contaTerra = 0;
  for (let y = 0; y < tamanho; y++) {
    const row = y * tamanho;
    for (let x = 0; x < tamanho; x++) {
      const idx = row + x;
      const def = LISTA_TILES[tile[idx]];
      elevacao[idx] = calcularElevacaoMundo(altitude[idx], nivelMar, def.altura, pPlan);
      if (hidro.tipoAgua[idx] !== AGUA_MAR) {
        somaX += x;
        somaY += y;
        contaTerra++;
      }
    }
  }
  const centroIlha: [number, number] =
    contaTerra > 0 ? [somaX / contaTerra, somaY / contaTerra] : [tamanho * 0.5, tamanho * 0.5];

  // Estatísticas de contagem por bioma e por tile
  const porBioma: EstatisticasMapa['porBioma'] = {};
  const porBiomaETile: EstatisticasMapa['porBiomaETile'] = {};
  for (const b of LISTA_BIOMAS) {
    porBioma[b.id] = { total: 0, tiposDistintos: 0, definidos: b.tiles.length };
    porBiomaETile[b.id] = {};
  }
  const porTile: Record<string, number> = {};
  let aguaTotal = 0;

  for (let i = 0; i < n; i++) {
    const def = LISTA_TILES[tile[i]];
    porTile[def.id] = (porTile[def.id] ?? 0) + 1;
    if (hidro.tipoAgua[i] === AGUA_MAR) {
      aguaTotal++;
    } else {
      const b = LISTA_BIOMAS[bioma[i]];
      porBioma[b.id].total++;
      porBiomaETile[b.id][def.id] = (porBiomaETile[b.id][def.id] ?? 0) + 1;
    }
  }
  for (const b of LISTA_BIOMAS) {
    const definidosSet = new Set(b.tiles.map((rg) => rg.id));
    let nativos = 0;
    for (const tid of Object.keys(porBiomaETile[b.id])) {
      if (definidosSet.has(tid)) nativos++;
    }
    porBioma[b.id].tiposDistintos = nativos;
  }

  // Minimapa RGBA (cores por bioma + água detalhada) e textura auxiliar para shaders
  const minimapRgba = new Uint8ClampedArray(n * 4);
  preencherMapaCoresModo(
    {
      tamanho,
      altitude,
      temperatura,
      umidade,
      bioma,
      vegetacao,
      fertilidade,
      fluxo: hidro.fluxo,
      tipoAgua: hidro.tipoAgua,
      tile,
    },
    ModoVisualizacao.Biomas,
    minimapRgba,
  );

  // Textura meta: R = bioma | (128 se neve/gelo), G = temperatura (limiar em TEMP_MAX_NEVE), B = névoa pântano, A = 0 água ou 1..255 elevação
  const limiarTempByte = Math.floor(TEMP_MAX_NEVE * 255);
  const metaShaderRgba = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const off = i * 4;
    const tVal = temperatura[i];
    const temNeve = tVal <= TEMP_MAX_NEVE && ehTileNeveOuGelo(LISTA_TILES[tile[i]]) ? 128 : 0;
    metaShaderRgba[off] = (bioma[i] & 0x7f) | temNeve;
    const tByte = Math.round(tVal * 255);
    metaShaderRgba[off + 1] =
      tVal > TEMP_MAX_NEVE ? Math.max(limiarTempByte + 1, tByte) : Math.min(limiarTempByte, tByte);
    const ehPant = bioma[i] === biomaPantanoIdx && hidro.tipoAgua[i] !== AGUA_MAR;
    const nevoa = ehPant ? clamp((umidade[i] - 0.55) * 2.2, 0.25, 1) : 0;
    metaShaderRgba[off + 2] = Math.round(nevoa * 255);
    metaShaderRgba[off + 3] =
      hidro.tipoAgua[i] !== AGUA_NENHUMA
        ? 0
        : 1 + Math.round(clamp(elevacao[i] / ELEV_MAX_META, 0, 1) * 254);
  }

  // =========================================================================
  // PASSO 14: CONSTRUÇÃO DAS MALHAS DE CHUNKS 32×32 E INSTÂNCIAS DE PROPS
  // =========================================================================
  reportar(0.90, 'Montando malhas 3D dos chunks 32×32...');
  const { chunksTerreno, chunksAgua, lotesProps } = construirMalhasEProps(
    tamanho,
    elevacao,
    altitude,
    bioma,
    hidro.tipoAgua,
    tile,
    hidro.fluxoDirX,
    hidro.fluxoDirY,
    nivelMar,
    seedNum,
    ruidoCor,
    obterPerfilRelevo(pPlan).alturaDegrau,
    temperatura,
    pPlan,
  );

  const tempoMs = Math.round(performance.now() - tInicio);
  reportar(1.0, 'Finalizando...');

  return {
    tamanho,
    parametros,
    altitude,
    elevacao,
    inclinacao,
    temperatura,
    umidade,
    bioma,
    vegetacaoPot,
    fertilidade,
    vegetacao,
    pedregosidade,
    fluxo: hidro.fluxo,
    tipoAgua: hidro.tipoAgua,
    tile,
    minimapRgba,
    metaShaderRgba,
    chunksTerreno,
    chunksAgua,
    lotesProps,
    estatisticas: {
      porBioma,
      porTile,
      porBiomaETile,
      aguaTotal,
      terraTotal: contaTerra,
      tempoMs,
    },
    centroIlha,
  };
}
