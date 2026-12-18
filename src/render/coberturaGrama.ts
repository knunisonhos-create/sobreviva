/**
 * Camada 3D não-colidível de grama alta e vegetação rasteira assentada sobre a base
 * dos tiles de terreno.
 *
 * Características:
 *   - Não altera `mapa.elevacao`, `alturaSuperficieTile` nem colisão: o personagem
 *     caminha normalmente sobre a base do tile e entra dentro da vegetação, ficando
 *     com os pés e canelas ocultos entre as pontas verdes.
 *   - Superfície superior totalmente triangulada em malha quadriculada com vértices
 *     pontudos (picos alternados com vales e diagonais ligando os vales para formar
 *     pirâmides agudas) e vértices de borda alinhados em coordenadas de mundo para
 *     emendar tiles vizinhos do mesmo nível sem frestas.
 *   - Saias laterais denteadas descem até a base do tile sempre que o vizinho não
 *     possui cobertura, está em outra elevação ou tem vegetação mais baixa.
 *   - Agrupada em chunks 32×32 com frustum culling, sombreamento facetado (flatShading),
 *     gradiente vertical de cor (raiz escura → vale → ponta iluminada) e leve balanço
 *     de vento nas pontas via vertex shader.
 */

import * as THREE from 'three';
import { LISTA_TILES } from '../dados/tiles';
import {
  avaliarAlturaNaSuperficie,
  calcularGeometriaTopTile,
  criarGeometriaTopTileVazia,
  extrairDadosRelevoMapa,
} from '../gen/relevoSuperficie';
import { AGUA_NENHUMA } from '../gen/rios';
import { clamp, hash2D, hashSeed } from '../gen/ruido';
import { ALTURA_AGUA_MAR, TAMANHO_CHUNK, obterPerfilRelevo, type ResultadoGeracaoWorker } from '../tipos';

export type NivelCoberturaGrama = 'alta' | 'rasteira';

/** Tiles de grama alta e capim denso (picos ~0.30 u, ocultam pés, tornozelos e canelas). */
export const TILES_GRAMA_ALTA = new Set<string>([
  'grama_alta',
  'mato_alto',
  'grama_alta_tropical',
  'grama_seca_alta',
  'capim_dourado',
  'capim_ondulante',
  'grama_alta_fria',
  'mato_alto_seco',
  'samambaias_gigantes',
  'junco',
  'taboa',
  'oasis_vegetacao_ao_redor',
  'mato_de_restinga',
]);

/** Tiles de vegetação rasteira (picos ~0.20 u, ocultam pés e parte inferior da canela). */
export const TILES_VEGETACAO_RASTEIRA = new Set<string>([
  'mato_baixo',
  'samambaias',
  'campo_de_flores',
  'folhagem_larga',
  'trepadeiras_no_chao',
  'flores_tropicais',
  'mato_seco',
  'tufos_de_capim',
  'campo_de_flores_secas',
  'trevo',
  'campo_de_flores_silvestres',
  'grama_umida',
  'mato_alagado',
  'musgo_espesso',
  'musgo',
  'grama_alpina',
  'mato_rasteiro_de_altitude',
  'capim_de_duna',
  'duna_com_capim',
]);

/** Tiles cuja base é arenosa: a cobertura usa a cor verde do capim (`corProp`) em vez da areia. */
const USAR_COR_PROP = new Set<string>(['capim_de_duna', 'duna_com_capim']);

interface ConfigNivel {
  codigo: 1 | 2;
  hVale: number;
  hPico: number;
  jitterY: number;
  alturaMarcador: number;
}

const CFG_RASTEIRA: ConfigNivel = {
  codigo: 1,
  hVale: 0.085,
  hPico: 0.195,
  jitterY: 0.024,
  alturaMarcador: 0.25,
};

const CFG_ALTA: ConfigNivel = {
  codigo: 2,
  hVale: 0.145,
  hPico: 0.295,
  jitterY: 0.032,
  alturaMarcador: 0.36,
};

// Tabelas pré-indexadas pelo índice numérico do tile para consulta O(1)
const NIVEL_POR_INDICE = new Uint8Array(LISTA_TILES.length);
const COR_BASE_LIN = new Float32Array(LISTA_TILES.length * 3);

(() => {
  const cor = new THREE.Color();
  const hsl = { h: 0, s: 0, l: 0 };
  for (let i = 0; i < LISTA_TILES.length; i++) {
    const def = LISTA_TILES[i];
    if (TILES_GRAMA_ALTA.has(def.id)) {
      NIVEL_POR_INDICE[i] = CFG_ALTA.codigo;
    } else if (TILES_VEGETACAO_RASTEIRA.has(def.id)) {
      NIVEL_POR_INDICE[i] = CFG_RASTEIRA.codigo;
    } else {
      continue;
    }

    const hex = USAR_COR_PROP.has(def.id) && def.corProp ? def.corProp : def.cor;
    cor.set(hex);
    cor.getHSL(hsl);
    // Enriquece a saturação vegetal e aprofunda levemente o tom para a grama 3D destacar-se da base
    hsl.s = clamp(hsl.s + 0.14, 0.26, 0.76);
    hsl.l = clamp(hsl.l * 0.90, 0.16, 0.50);
    cor.setHSL(hsl.h, hsl.s, hsl.l);
    COR_BASE_LIN[i * 3] = cor.r;
    COR_BASE_LIN[i * 3 + 1] = cor.g;
    COR_BASE_LIN[i * 3 + 2] = cor.b;
  }
})();

function obterConfig(codigo: number): ConfigNivel | null {
  if (codigo === CFG_ALTA.codigo) return CFG_ALTA;
  if (codigo === CFG_RASTEIRA.codigo) return CFG_RASTEIRA;
  return null;
}

/** Retorna a altura visual dos picos da cobertura 3D no tile `(x, y)` (0 se não houver). */
export function alturaCoberturaGramaTile(
  mapa: ResultadoGeracaoWorker,
  x: number,
  y: number,
): number {
  if (x < 0 || y < 0 || x >= mapa.tamanho || y >= mapa.tamanho) return 0;
  const i = y * mapa.tamanho + x;
  if (mapa.tipoAgua[i] !== AGUA_NENHUMA) return 0;
  const cod = NIVEL_POR_INDICE[mapa.tile[i]];
  if (cod === CFG_ALTA.codigo) return CFG_ALTA.alturaMarcador;
  if (cod === CFG_RASTEIRA.codigo) return CFG_RASTEIRA.alturaMarcador;
  return 0;
}

interface UniformsVentoGrama {
  uTempo: { value: number };
  uVentoDir: { value: THREE.Vector2 };
  uVentoAtivo: { value: number };
}

function criarMaterialCoberturaGrama(uniforms: UniformsVentoGrama): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.86,
    metalness: 0.0,
    flatShading: true,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTempo = uniforms.uTempo;
    shader.uniforms.uVentoDir = uniforms.uVentoDir;
    shader.uniforms.uVentoAtivo = uniforms.uVentoAtivo;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        attribute float aPesoVento;
        uniform float uTempo;
        uniform vec2 uVentoDir;
        uniform float uVentoAtivo;
        `,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        if (aPesoVento > 0.001) {
          float fase = uTempo * 2.15 + transformed.x * 0.65 + transformed.z * 0.58;
          float onda = sin(fase) * 0.020 + sin(fase * 2.3 + 1.1) * 0.007;
          float amp = aPesoVento * uVentoAtivo;
          transformed.x += uVentoDir.x * onda * amp;
          transformed.z += uVentoDir.y * onda * amp;
        }
        `,
      );
  };
  mat.customProgramCacheKey = () => 'cobertura-grama-vento-v1';
  return mat;
}

export class CoberturaGrama {
  readonly grupo = new THREE.Group();
  private readonly uniforms: UniformsVentoGrama;
  private readonly material: THREE.MeshStandardMaterial;
  private meshes: THREE.Mesh[] = [];

  constructor() {
    this.uniforms = {
      uTempo: { value: 0 },
      uVentoDir: { value: new THREE.Vector2(0.78, 0.62) },
      uVentoAtivo: { value: 1 },
    };
    this.material = criarMaterialCoberturaGrama(this.uniforms);
  }

  limpar(): void {
    for (const m of this.meshes) {
      this.grupo.remove(m);
      m.geometry.dispose();
    }
    this.meshes = [];
  }

  carregarMapa(mapa: ResultadoGeracaoWorker): void {
    this.limpar();

    const tam = mapa.tamanho;
    const metade = tam * 0.5;
    const numChunks = Math.ceil(tam / TAMANHO_CHUNK);
    const seedNum = hashSeed(mapa.parametros.seed) ^ 0x51a7c3d1;
    const n = tam >= 512 ? 4 : 6;
    const passo = 1 / n;
    const lado = n + 1;

    const dadosRelevo = extrairDadosRelevoMapa(mapa);
    const alturaDegrau = obterPerfilRelevo(dadosRelevo.tamanhoPlanicies).alturaDegrau;
    const geoP = criarGeometriaTopTileVazia();
    const geoN = criarGeometriaTopTileVazia();

    // Buffers reutilizáveis por tile para a grade (n+1)×(n+1)
    const gxBuf = new Float32Array(lado * lado);
    const gyBuf = new Float32Array(lado * lado);
    const gySurf = new Float32Array(lado * lado);
    const gzBuf = new Float32Array(lado * lado);
    const gShade = new Float32Array(lado * lado);
    const gPeso = new Float32Array(lado * lado);

    const nivelNo = (tx: number, tz: number): number => {
      if (tx < 0 || tz < 0 || tx >= tam || tz >= tam) return 0;
      const idx = tz * tam + tx;
      if (mapa.tipoAgua[idx] !== AGUA_NENHUMA) return 0;
      const tIdx = mapa.tile[idx];
      if (LISTA_TILES[tIdx].ehAgua) return 0;
      return NIVEL_POR_INDICE[tIdx];
    };

    for (let cz = 0; cz < numChunks; cz++) {
      for (let cx = 0; cx < numChunks; cx++) {
        const startX = cx * TAMANHO_CHUNK;
        const startZ = cz * TAMANHO_CHUNK;
        const endX = Math.min(tam, startX + TAMANHO_CHUNK);
        const endZ = Math.min(tam, startZ + TAMANHO_CHUNK);

        const pos: number[] = [];
        const col: number[] = [];
        const peso: number[] = [];
        let minY = 999;
        let maxY = -999;

        const pushTri = (
          ax: number, ay: number, az: number, ar: number, ag: number, ab: number, aw: number,
          bx: number, by: number, bz: number, br: number, bg: number, bb: number, bw: number,
          cx0: number, cy0: number, cz0: number, cr: number, cg: number, cb: number, cw: number,
        ) => {
          pos.push(ax, ay, az, bx, by, bz, cx0, cy0, cz0);
          col.push(ar, ag, ab, br, bg, bb, cr, cg, cb);
          peso.push(aw, bw, cw);
          if (ay < minY) minY = ay;
          if (by < minY) minY = by;
          if (cy0 < minY) minY = cy0;
          if (ay > maxY) maxY = ay;
          if (by > maxY) maxY = by;
          if (cy0 > maxY) maxY = cy0;
        };

        for (let tz = startZ; tz < endZ; tz++) {
          for (let tx = startX; tx < endX; tx++) {
            const cod = nivelNo(tx, tz);
            if (cod === 0) continue;
            const cfg = obterConfig(cod)!;
            const idx = tz * tam + tx;
            const tIdx = mapa.tile[idx];
            calcularGeometriaTopTile(dadosRelevo, tx, tz, geoP, alturaDegrau);
            const x0 = tx - metade;
            const z0 = tz - metade;

            // Leve variação determinística de tom por tile
            const varTile = 0.94 + hash2D(tx, tz, seedNum ^ 0x2c1b3c6d) * 0.12;
            const br0 = COR_BASE_LIN[tIdx * 3] * varTile;
            const bg0 = COR_BASE_LIN[tIdx * 3 + 1] * varTile;
            const bb0 = COR_BASE_LIN[tIdx * 3 + 2] * varTile;

            // Gera grade de vértices com picos pontudos e vales alternados acompanhando a inclinação do tile
            for (let v = 0; v <= n; v++) {
              const wz = tz * n + v;
              const bordaZ = v === 0 || v === n;
              for (let u = 0; u <= n; u++) {
                const wx = tx * n + u;
                const bordaX = u === 0 || u === n;
                const k = v * lado + u;
                const ehPico = ((wx + wz) & 1) === 1;

                // Mantém a borda alinhada ao tile para não invadir estradas/areia nem abrir frestas
                const jx = bordaX ? 0 : (hash2D(wx, wz, seedNum ^ 17) - 0.5) * passo * 0.36;
                const jz = bordaZ ? 0 : (hash2D(wx, wz, seedNum ^ 53) - 0.5) * passo * 0.36;
                const jy = (hash2D(wx, wz, seedNum ^ 97) - 0.5) * 2 * cfg.jitterY;
                const jCor = 0.94 + hash2D(wx, wz, seedNum ^ 139) * 0.12;

                const lu = clamp(u * passo + jx, 0, 1);
                const lv = clamp(v * passo + jz, 0, 1);
                const surfY = Math.max(ALTURA_AGUA_MAR, avaliarAlturaNaSuperficie(geoP, lu, lv));

                gxBuf[k] = x0 + u * passo + jx;
                gzBuf[k] = z0 + v * passo + jz;
                gySurf[k] = surfY;
                gyBuf[k] = surfY + (ehPico ? cfg.hPico : cfg.hVale) + jy;
                gShade[k] = (ehPico ? 1.22 : 0.56) * jCor;
                gPeso[k] = ehPico ? 1.0 : 0.25;
              }
            }

            // Topo triangulado: a diagonal liga os dois vales para cada pico virar uma ponta aguda
            for (let v = 0; v < n; v++) {
              for (let u = 0; u < n; u++) {
                const i00 = v * lado + u;
                const i10 = i00 + 1;
                const i01 = i00 + lado;
                const i11 = i01 + 1;

                const s00 = gShade[i00];
                const s10 = gShade[i10];
                const s01 = gShade[i01];
                const s11 = gShade[i11];

                if (((u + v) & 1) === 0) {
                  // i00 e i11 são vales; i10 e i01 são picos pontudos
                  pushTri(
                    gxBuf[i00], gyBuf[i00], gzBuf[i00], br0 * s00, bg0 * s00, bb0 * s00, gPeso[i00],
                    gxBuf[i01], gyBuf[i01], gzBuf[i01], br0 * s01, bg0 * s01, bb0 * s01, gPeso[i01],
                    gxBuf[i11], gyBuf[i11], gzBuf[i11], br0 * s11, bg0 * s11, bb0 * s11, gPeso[i11],
                  );
                  pushTri(
                    gxBuf[i00], gyBuf[i00], gzBuf[i00], br0 * s00, bg0 * s00, bb0 * s00, gPeso[i00],
                    gxBuf[i11], gyBuf[i11], gzBuf[i11], br0 * s11, bg0 * s11, bb0 * s11, gPeso[i11],
                    gxBuf[i10], gyBuf[i10], gzBuf[i10], br0 * s10, bg0 * s10, bb0 * s10, gPeso[i10],
                  );
                } else {
                  // i10 e i01 são vales; i00 e i11 são picos pontudos
                  pushTri(
                    gxBuf[i00], gyBuf[i00], gzBuf[i00], br0 * s00, bg0 * s00, bb0 * s00, gPeso[i00],
                    gxBuf[i01], gyBuf[i01], gzBuf[i01], br0 * s01, bg0 * s01, bb0 * s01, gPeso[i01],
                    gxBuf[i10], gyBuf[i10], gzBuf[i10], br0 * s10, bg0 * s10, bb0 * s10, gPeso[i10],
                  );
                  pushTri(
                    gxBuf[i10], gyBuf[i10], gzBuf[i10], br0 * s10, bg0 * s10, bb0 * s10, gPeso[i10],
                    gxBuf[i01], gyBuf[i01], gzBuf[i01], br0 * s01, bg0 * s01, bb0 * s01, gPeso[i01],
                    gxBuf[i11], gyBuf[i11], gzBuf[i11], br0 * s11, bg0 * s11, bb0 * s11, gPeso[i11],
                  );
                }
              }
            }

            // Saias laterais denteadas (CCW voltado para fora) quando o vizinho não fecha a borda
            const precisaSaia = (nx: number, nz: number, borda: 'S' | 'N' | 'E' | 'W'): boolean => {
              const nv = nivelNo(nx, nz);
              if (nv === 0 || nv < cod) return true;
              calcularGeometriaTopTile(dadosRelevo, nx, nz, geoN, alturaDegrau);
              if (borda === 'S') {
                return (
                  Math.abs(Math.max(ALTURA_AGUA_MAR, geoP.ySW) - Math.max(ALTURA_AGUA_MAR, geoN.yNW)) > 0.012 ||
                  Math.abs(Math.max(ALTURA_AGUA_MAR, geoP.midS) - Math.max(ALTURA_AGUA_MAR, geoN.midN)) > 0.012 ||
                  Math.abs(Math.max(ALTURA_AGUA_MAR, geoP.ySE) - Math.max(ALTURA_AGUA_MAR, geoN.yNE)) > 0.012
                );
              }
              if (borda === 'N') {
                return (
                  Math.abs(Math.max(ALTURA_AGUA_MAR, geoP.yNW) - Math.max(ALTURA_AGUA_MAR, geoN.ySW)) > 0.012 ||
                  Math.abs(Math.max(ALTURA_AGUA_MAR, geoP.midN) - Math.max(ALTURA_AGUA_MAR, geoN.midS)) > 0.012 ||
                  Math.abs(Math.max(ALTURA_AGUA_MAR, geoP.yNE) - Math.max(ALTURA_AGUA_MAR, geoN.ySE)) > 0.012
                );
              }
              if (borda === 'E') {
                return (
                  Math.abs(Math.max(ALTURA_AGUA_MAR, geoP.yNE) - Math.max(ALTURA_AGUA_MAR, geoN.yNW)) > 0.012 ||
                  Math.abs(Math.max(ALTURA_AGUA_MAR, geoP.midE) - Math.max(ALTURA_AGUA_MAR, geoN.midW)) > 0.012 ||
                  Math.abs(Math.max(ALTURA_AGUA_MAR, geoP.ySE) - Math.max(ALTURA_AGUA_MAR, geoN.ySW)) > 0.012
                );
              }
              return (
                Math.abs(Math.max(ALTURA_AGUA_MAR, geoP.yNW) - Math.max(ALTURA_AGUA_MAR, geoN.yNE)) > 0.012 ||
                Math.abs(Math.max(ALTURA_AGUA_MAR, geoP.midW) - Math.max(ALTURA_AGUA_MAR, geoN.midE)) > 0.012 ||
                Math.abs(Math.max(ALTURA_AGUA_MAR, geoP.ySW) - Math.max(ALTURA_AGUA_MAR, geoN.ySE)) > 0.012
              );
            };

            const emitirSaiaSeg = (ia: number, ib: number, fatorLado: number) => {
              const ax = gxBuf[ia];
              const ay = gyBuf[ia];
              const az = gzBuf[ia];
              const bx = gxBuf[ib];
              const by = gyBuf[ib];
              const bz = gzBuf[ib];
              const saiaA = gySurf[ia] - 0.035;
              const saiaB = gySurf[ib] - 0.035;
              const sa = gShade[ia] * fatorLado;
              const sb = gShade[ib] * fatorLado;
              const sr = 0.36 * fatorLado;
              const wa = gPeso[ia];
              const wb = gPeso[ib];

              pushTri(
                ax, ay, az, br0 * sa, bg0 * sa, bb0 * sa, wa,
                ax, saiaA, az, br0 * sr, bg0 * sr, bb0 * sr, 0,
                bx, saiaB, bz, br0 * sr, bg0 * sr, bb0 * sr, 0,
              );
              pushTri(
                ax, ay, az, br0 * sa, bg0 * sa, bb0 * sa, wa,
                bx, saiaB, bz, br0 * sr, bg0 * sr, bb0 * sr, 0,
                bx, by, bz, br0 * sb, bg0 * sb, bb0 * sb, wb,
              );
            };

            // Sul (+Z)
            if (precisaSaia(tx, tz + 1, 'S')) {
              const row = n * lado;
              for (let u = 0; u < n; u++) emitirSaiaSeg(row + u, row + u + 1, 0.90);
            }
            // Norte (-Z)
            if (precisaSaia(tx, tz - 1, 'N')) {
              for (let u = 0; u < n; u++) emitirSaiaSeg(u + 1, u, 0.78);
            }
            // Leste (+X)
            if (precisaSaia(tx + 1, tz, 'E')) {
              for (let v = 0; v < n; v++) emitirSaiaSeg((v + 1) * lado + n, v * lado + n, 0.95);
            }
            // Oeste (-X)
            if (precisaSaia(tx - 1, tz, 'W')) {
              for (let v = 0; v < n; v++) emitirSaiaSeg(v * lado, (v + 1) * lado, 0.80);
            }
          }
        }

        if (pos.length === 0) continue;

        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
        geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
        geo.setAttribute('aPesoVento', new THREE.Float32BufferAttribute(peso, 1));
        geo.computeVertexNormals();

        const bx0 = startX - metade - 0.1;
        const bz0 = startZ - metade - 0.1;
        geo.boundingBox = new THREE.Box3(
          new THREE.Vector3(bx0, minY - 0.05, bz0),
          new THREE.Vector3(endX - metade + 0.1, maxY + 0.1, endZ - metade + 0.1),
        );
        geo.boundingSphere = geo.boundingBox.getBoundingSphere(new THREE.Sphere());

        const mesh = new THREE.Mesh(geo, this.material);
        mesh.castShadow = false;
        mesh.receiveShadow = true;
        mesh.frustumCulled = true;
        mesh.renderOrder = 2;
        this.grupo.add(mesh);
        this.meshes.push(mesh);
      }
    }
  }

  atualizar(
    tempo: number,
    ventoX: number,
    ventoZ: number,
    visivel: boolean,
    animar: boolean,
  ): void {
    this.grupo.visible = visivel;
    if (!visivel) return;
    this.uniforms.uTempo.value = tempo;
    this.uniforms.uVentoDir.value.set(ventoX, ventoZ);
    this.uniforms.uVentoAtivo.value = animar ? 1 : 0;
  }

  dispose(): void {
    this.limpar();
    this.material.dispose();
  }
}
