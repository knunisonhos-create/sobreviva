/**
 * Construtor de geometria de chunks 32×32 (terreno com chanfros 45° e penhascos 2+ níveis,
 * paredes laterais e água) e coleta de instâncias de props 3D. Executado integralmente dentro
 * do Web Worker para nunca travar a thread principal.
 */

import { BIOMA_LATERAL_LIN, LISTA_BIOMAS } from '../dados/biomas';
import {
  INDICE_TEXTURA_PAREDE,
  LISTA_TILES,
  TILE_LATERAL_LIN,
  obterUvCelula,
  propInstanciaVisivel,
} from '../dados/tiles';
import {
  avaliarAlturaNaSuperficie,
  calcularGeometriaTopTile,
  criarGeometriaTopTileVazia,
  type DadosRelevoSuperficie,
} from '../gen/relevoSuperficie';
import { AGUA_FOZ, AGUA_LAGOA, AGUA_MAR, AGUA_NENHUMA, AGUA_OASIS, AGUA_RIO } from '../gen/rios';
import { clamp, hash2D, hexParaRgb, lerp, type RuidoSimplex2D } from '../gen/ruido';
import {
  ALTURA_AGUA_MAR,
  ALTURA_DEGRAU,
  PARAMETROS_PADRAO,
  TAMANHO_CHUNK,
  TEMP_MAX_NEVE,
  type BufferChunkAgua,
  type BufferChunkTerreno,
  type LotePropInstancias,
  type TipoProp,
} from '../tipos';

function codigoAguaShader(camada?: string): number {
  switch (camada) {
    case 'mar_profundo':
    case 'mar':
    case 'mar_raso':
      return 0;
    case 'rio_raso':
    case 'rio_fundo':
    case 'foz':
      return 1;
    case 'corredeira':
    case 'cachoeira':
      return 2;
    case 'lagoa_rasa':
    case 'lagoa_funda':
    case 'oasis':
      return 3;
    case 'pantano':
      return 4;
    case 'gelo':
      return 5;
    default:
      return 0;
  }
}

export interface ResultadoMalhas {
  chunksTerreno: BufferChunkTerreno[];
  chunksAgua: BufferChunkAgua[];
  lotesProps: LotePropInstancias[];
}

export function construirMalhasEProps(
  tamanho: number,
  elevacao: Float32Array,
  altitude: Float32Array,
  bioma: Uint8Array,
  tipoAgua: Uint8Array,
  tile: Uint16Array,
  fluxoDirX: Float32Array,
  fluxoDirY: Float32Array,
  nivelMar: number,
  seedNum: number,
  ruidoCor: RuidoSimplex2D,
  alturaDegrau = ALTURA_DEGRAU,
  temperatura?: Float32Array,
  tamanhoPlanicies = PARAMETROS_PADRAO.tamanhoPlanicies,
): ResultadoMalhas {
  const metade = tamanho * 0.5;
  const numChunks = Math.ceil(tamanho / TAMANHO_CHUNK);

  // Pré-calcula UVs do atlas para todos os tiles + parede lateral
  const uvTiles: Array<[number, number, number, number]> = LISTA_TILES.map((t) =>
    obterUvCelula(t.indice),
  );
  const uvParede = obterUvCelula(INDICE_TEXTURA_PAREDE);

  // Pré-calcula nível da superfície da água em cada tile (para continuidade e cachoeiras)
  const n = tamanho * tamanho;
  const yAguaMapa = new Float32Array(n);
  const temAgua = new Uint8Array(n);

  const rebaixoRio = clamp(alturaDegrau * 0.5, 0.22, 0.48);
  const rebaixoPantano = clamp(alturaDegrau * 0.22, 0.10, 0.20);

  for (let i = 0; i < n; i++) {
    const def = LISTA_TILES[tile[i]];
    const ta = tipoAgua[i];
    if (ta === AGUA_MAR || ta === AGUA_FOZ) {
      temAgua[i] = 1;
      yAguaMapa[i] = ALTURA_AGUA_MAR;
    } else if (ta === AGUA_RIO || ta === AGUA_LAGOA || ta === AGUA_OASIS) {
      temAgua[i] = 1;
      const topoDegrau = elevacao[i] - def.altura * 0.08;
      yAguaMapa[i] = Math.max(ALTURA_AGUA_MAR + 0.015, topoDegrau - rebaixoRio);
    } else if (def.ehAgua) {
      temAgua[i] = 1;
      const topoDegrau = elevacao[i] - def.altura * 0.08;
      yAguaMapa[i] = Math.max(ALTURA_AGUA_MAR + 0.015, topoDegrau - rebaixoPantano);
    }
  }

  // Elevação visual do sólido (leito abaixo da água para profundidade e margens fechadas sem frestas)
  const ySolido = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (tipoAgua[i] === AGUA_MAR) {
      ySolido[i] = elevacao[i];
    } else if (temAgua[i]) {
      ySolido[i] = yAguaMapa[i] - 0.28;
    } else {
      ySolido[i] = elevacao[i];
    }
  }

  // Pré-calcula cantos, pontos médios e centro de cada tile usando o módulo compartilhado
  const dadosRelevo: DadosRelevoSuperficie = {
    tamanho,
    elevacao,
    altitude,
    tipoAgua,
    tile,
    nivelMar,
    tamanhoPlanicies,
  };
  // cantos: [yNW, ySW, ySE, yNE], mids: [midN, midW, midS, midE]
  const cantos = new Float32Array(n * 4);
  const mids = new Float32Array(n * 4);
  const yCentros = new Float32Array(n);
  const flagsTop = new Uint8Array(n); // bit 0: usarCentro, bit 1: diagSWNE
  const auxGeo = criarGeometriaTopTileVazia();

  for (let gz = 0; gz < tamanho; gz++) {
    const row = gz * tamanho;
    for (let gx = 0; gx < tamanho; gx++) {
      const i = row + gx;
      calcularGeometriaTopTile(dadosRelevo, gx, gz, auxGeo, alturaDegrau);
      const o = i * 4;
      cantos[o] = auxGeo.yNW;
      cantos[o + 1] = auxGeo.ySW;
      cantos[o + 2] = auxGeo.ySE;
      cantos[o + 3] = auxGeo.yNE;
      mids[o] = auxGeo.midN;
      mids[o + 1] = auxGeo.midW;
      mids[o + 2] = auxGeo.midS;
      mids[o + 3] = auxGeo.midE;
      yCentros[i] = auxGeo.yCentro;
      flagsTop[i] = (auxGeo.usarCentro ? 1 : 0) | (auxGeo.diagSWNE ? 2 : 0);
    }
  }

  const getCanto = (x: number, z: number, cantoIdx: number): number => {
    if (x < 0 || z < 0 || x >= tamanho || z >= tamanho) return -3.4;
    return cantos[(z * tamanho + x) * 4 + cantoIdx];
  };

  /** Oclusão ambiente simétrica por vértice de canto (0.745 a 1.0) sem emendas entre rampa e base. */
  const aoVerticeCanto = (vx: number, vz: number, yV: number): number => {
    let occ = 0;
    const checar = (tx: number, tz: number, cIdx: number) => {
      if (tx < 0 || tz < 0 || tx >= tamanho || tz >= tamanho) return;
      const idx = tz * tamanho + tx;
      const yc = cantos[idx * 4 + cIdx];
      if (yc > yV + 0.25) {
        occ += 1.0;
      } else if (ySolido[idx] > yV + 0.25) {
        occ += 0.35;
      }
    };
    checar(vx - 1, vz - 1, 2); // SE de (vx-1, vz-1)
    checar(vx, vz - 1, 1);     // SW de (vx, vz-1)
    checar(vx - 1, vz, 3);     // NE de (vx-1, vz)
    checar(vx, vz, 0);         // NW de (vx, vz)
    return 1.0 - Math.min(3.0, occ) * 0.085;
  };

  const getYAgua = (x: number, z: number): number => {
    if (x < 0 || z < 0 || x >= tamanho || z >= tamanho) return ALTURA_AGUA_MAR;
    const idx = z * tamanho + x;
    return temAgua[idx] ? yAguaMapa[idx] : -999;
  };

  const chunksTerreno: BufferChunkTerreno[] = [];
  const chunksAgua: BufferChunkAgua[] = [];

  // Acumuladores dinâmicos para instâncias de props (stride = 9)
  const propsMap = new Map<TipoProp, number[]>();
  const addProp = (
    tipo: TipoProp,
    x: number,
    y: number,
    z: number,
    escala: number,
    rotY: number,
    r: number,
    g: number,
    b: number,
    vento: number,
  ) => {
    let arr = propsMap.get(tipo);
    if (!arr) {
      arr = [];
      propsMap.set(tipo, arr);
    }
    arr.push(x, y, z, escala, rotY, r, g, b, vento);
  };

  for (let cz = 0; cz < numChunks; cz++) {
    for (let cx = 0; cx < numChunks; cx++) {
      const startX = cx * TAMANHO_CHUNK;
      const startZ = cz * TAMANHO_CHUNK;
      const endX = Math.min(tamanho, startX + TAMANHO_CHUNK);
      const endZ = Math.min(tamanho, startZ + TAMANHO_CHUNK);

      const pos: number[] = [];
      const norm: number[] = [];
      const uv: number[] = [];
      const col: number[] = [];
      const idxArr: number[] = [];
      let vCount = 0;
      let minY = 999;
      let maxY = -999;

      const wPos: number[] = [];
      const wTipo: number[] = [];
      const wProf: number[] = [];
      const wFluxo: number[] = [];
      const wEspuma: number[] = [];
      const wIdx: number[] = [];
      let wCount = 0;
      let wMinY = 999;
      let wMaxY = -999;

      const emitirTriTop = (
        ax: number, ay: number, az: number, au: number, av: number, ar: number, ag: number, ab: number,
        bx: number, by: number, bz: number, bu: number, bv: number, br: number, bg: number, bb: number,
        cx0: number, cy0: number, cz0: number, cu: number, cv: number, cr: number, cg: number, cb: number,
      ) => {
        const ux = bx - ax;
        const uy = by - ay;
        const uz = bz - az;
        const vx = cx0 - ax;
        const vy = cy0 - ay;
        const vz = cz0 - az;
        let nx = uy * vz - uz * vy;
        let ny = uz * vx - ux * vz;
        let nz = ux * vy - uy * vx;
        const len = Math.hypot(nx, ny, nz);
        if (len > 1e-6) {
          const inv = 1 / len;
          nx *= inv;
          ny *= inv;
          nz *= inv;
        } else {
          nx = 0;
          ny = 1;
          nz = 0;
        }

        pos.push(ax, ay, az, bx, by, bz, cx0, cy0, cz0);
        norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
        uv.push(au, av, bu, bv, cu, cv);
        col.push(ar, ag, ab, br, bg, bb, cr, cg, cb);
        idxArr.push(vCount, vCount + 1, vCount + 2);
        vCount += 3;

        if (ay < minY) minY = ay;
        if (by < minY) minY = by;
        if (cy0 < minY) minY = cy0;
        if (ay > maxY) maxY = ay;
        if (by > maxY) maxY = by;
        if (cy0 > maxY) maxY = cy0;
      };

      const emitirParedeQuad = (
        ax: number, ay: number, az: number,
        bx: number, by: number, bz: number,
        nx: number, ny: number, nz: number,
        baseYA: number, baseYB: number,
        lr: number, lg: number, lb: number,
        sombraFace: number,
      ) => {
        const [u0, v0, u1, v1] = uvParede;
        const hA = Math.max(0, ay - baseYA);
        const hB = Math.max(0, by - baseYB);
        const aoTopo = sombraFace;
        const aoBaseA = lerp(0.88, 0.68, clamp(hA / 2.2, 0, 1)) * sombraFace;
        const aoBaseB = lerp(0.88, 0.68, clamp(hB / 2.2, 0, 1)) * sombraFace;

        const temA = hA > 1e-4;
        const temB = hB > 1e-4;
        if (!temA && !temB) return;

        if (temA && temB) {
          pos.push(ax, ay, az, ax, baseYA, az, bx, baseYB, bz, bx, by, bz);
          norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz, nx, ny, nz);
          uv.push(u0, v1, u0, v0, u1, v0, u1, v1);
          col.push(
            lr * aoTopo, lg * aoTopo, lb * aoTopo,
            lr * aoBaseA, lg * aoBaseA, lb * aoBaseA,
            lr * aoBaseB, lg * aoBaseB, lb * aoBaseB,
            lr * aoTopo, lg * aoTopo, lb * aoTopo,
          );
          idxArr.push(vCount, vCount + 1, vCount + 2, vCount, vCount + 2, vCount + 3);
          vCount += 4;
        } else if (temA) {
          pos.push(ax, ay, az, ax, baseYA, az, bx, by, bz);
          norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
          uv.push(u0, v1, u0, v0, u1, v1);
          col.push(
            lr * aoTopo, lg * aoTopo, lb * aoTopo,
            lr * aoBaseA, lg * aoBaseA, lb * aoBaseA,
            lr * aoTopo, lg * aoTopo, lb * aoTopo,
          );
          idxArr.push(vCount, vCount + 1, vCount + 2);
          vCount += 3;
        } else {
          pos.push(ax, ay, az, bx, baseYB, bz, bx, by, bz);
          norm.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
          uv.push(u0, v1, u1, v0, u1, v1);
          col.push(
            lr * aoTopo, lg * aoTopo, lb * aoTopo,
            lr * aoBaseB, lg * aoBaseB, lb * aoBaseB,
            lr * aoTopo, lg * aoTopo, lb * aoTopo,
          );
          idxArr.push(vCount, vCount + 1, vCount + 2);
          vCount += 3;
        }

        const bMin = Math.min(baseYA, baseYB);
        const tMax = Math.max(ay, by);
        if (bMin < minY) minY = bMin;
        if (tMax > maxY) maxY = tMax;
      };

      const emitirParedeBorda = (
        ax: number, ay: number, az: number,
        bx: number, by: number, bz: number,
        nx: number, ny: number, nz: number,
        baseYA: number, baseYB: number,
        lr: number, lg: number, lb: number,
        sombraFace: number,
      ) => {
        const eps = 0.008;
        const dA = ay - baseYA;
        const dB = by - baseYB;
        if (dA <= eps && dB <= eps) return;

        if (dA > eps && dB < -eps) {
          const t = dA / (dA - dB);
          const mx = lerp(ax, bx, t);
          const my = lerp(ay, by, t);
          const mz = lerp(az, bz, t);
          emitirParedeQuad(ax, ay, az, mx, my, mz, nx, ny, nz, baseYA, my, lr, lg, lb, sombraFace);
        } else if (dB > eps && dA < -eps) {
          const t = dA / (dA - dB);
          const mx = lerp(ax, bx, t);
          const my = lerp(ay, by, t);
          const mz = lerp(az, bz, t);
          emitirParedeQuad(mx, my, mz, bx, by, bz, nx, ny, nz, my, baseYB, lr, lg, lb, sombraFace);
        } else {
          emitirParedeQuad(
            ax, ay, az,
            bx, by, bz,
            nx, ny, nz,
            Math.min(ay, baseYA),
            Math.min(by, baseYB),
            lr, lg, lb, sombraFace,
          );
        }
      };

      const emitirQuadAgua = (
        x0: number,
        z0: number,
        x1: number,
        z1: number,
        y: number,
        codigo: number,
        prof: number,
        fx: number,
        fz: number,
        espuma: number,
      ) => {
        wPos.push(x0, y, z0, x0, y, z1, x1, y, z1, x1, y, z0);
        wTipo.push(codigo, codigo, codigo, codigo);
        wProf.push(prof, prof, prof, prof);
        wFluxo.push(fx, fz, fx, fz, fx, fz, fx, fz);
        wEspuma.push(espuma, espuma, espuma, espuma);
        wIdx.push(wCount, wCount + 1, wCount + 2, wCount, wCount + 2, wCount + 3);
        wCount += 4;
        if (y < wMinY) wMinY = y;
        if (y > wMaxY) wMaxY = y;
      };

      const emitirCachoeira = (
        ax: number,
        ay: number,
        az: number,
        bx: number,
        by: number,
        bz: number,
        baseY: number,
      ) => {
        wPos.push(ax, ay, az, ax, baseY, az, bx, baseY, bz, bx, by, bz);
        wTipo.push(6, 6, 6, 6);
        wProf.push(0.25, 0.25, 0.25, 0.25);
        wFluxo.push(0, 1.0, 0, 1.0, 0, 1.0, 0, 1.0);
        wEspuma.push(0.0, 0.0, 0.0, 0.0);
        wIdx.push(wCount, wCount + 1, wCount + 2, wCount, wCount + 2, wCount + 3);
        wCount += 4;
        if (baseY < wMinY) wMinY = baseY;
        if (ay > wMaxY) wMaxY = ay;
      };

      for (let gz = startZ; gz < endZ; gz++) {
        const row = gz * tamanho;
        const z0 = gz - metade;
        const z1 = z0 + 1;
        const zc = z0 + 0.5;
        for (let gx = startX; gx < endX; gx++) {
          const i = row + gx;
          const x0 = gx - metade;
          const x1 = x0 + 1;
          const xc = x0 + 0.5;
          const y = ySolido[i];
          const tIdx = tile[i];
          const bIdx = bioma[i];
          const def = LISTA_TILES[tIdx];

          const o = i * 4;
          const yNW = cantos[o];
          const ySW = cantos[o + 1];
          const ySE = cantos[o + 2];
          const yNE = cantos[o + 3];
          const midN = mids[o];
          const midW = mids[o + 1];
          const midS = mids[o + 2];
          const midE = mids[o + 3];
          const yC = yCentros[i];
          const flag = flagsTop[i];
          const usarCentro = (flag & 1) !== 0;
          const diagSWNE = (flag & 2) !== 0;

          // Variação sutil de cor por tile (ruído de baixa frequência) para quebrar repetição
          const macro = ruidoCor.fbmSigned(gx * 0.045, gz * 0.045, 2) * 0.075;
          const micro = (hash2D(gx, gz, seedNum ^ 313) - 0.5) * 0.032;
          const variacao = 1.0 + macro + micro;
          const tintR = clamp(variacao, 0.84, 1.16);
          const tintG = clamp(variacao + macro * 0.15, 0.84, 1.16);
          const tintB = clamp(variacao - macro * 0.12, 0.84, 1.16);

          const [u0, v0, u1, v1] = uvTiles[tIdx];
          const ao0 = aoVerticeCanto(gx, gz, yNW);
          const ao1 = aoVerticeCanto(gx, gz + 1, ySW);
          const ao2 = aoVerticeCanto(gx + 1, gz + 1, ySE);
          const ao3 = aoVerticeCanto(gx + 1, gz, yNE);

          const r0 = tintR * ao0, g0 = tintG * ao0, b0 = tintB * ao0;
          const r1 = tintR * ao1, g1 = tintG * ao1, b1 = tintB * ao1;
          const r2 = tintR * ao2, g2 = tintG * ao2, b2 = tintB * ao2;
          const r3 = tintR * ao3, g3 = tintG * ao3, b3 = tintB * ao3;

          const plano =
            !usarCentro &&
            Math.abs(yNW - ySW) < 1e-4 &&
            Math.abs(yNW - ySE) < 1e-4 &&
            Math.abs(yNW - yNE) < 1e-4;

          if (plano) {
            pos.push(x0, yNW, z0, x0, ySW, z1, x1, ySE, z1, x1, yNE, z0);
            norm.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
            uv.push(u0, v1, u0, v0, u1, v0, u1, v1);
            col.push(r0, g0, b0, r1, g1, b1, r2, g2, b2, r3, g3, b3);
            if (ao0 + ao2 < ao1 + ao3) {
              idxArr.push(vCount + 1, vCount + 2, vCount + 3, vCount + 1, vCount + 3, vCount);
            } else {
              idxArr.push(vCount, vCount + 1, vCount + 2, vCount, vCount + 2, vCount + 3);
            }
            vCount += 4;
            if (yNW < minY) minY = yNW;
            if (yNW > maxY) maxY = yNW;
          } else if (!usarCentro) {
            const inverterParaAO =
              Math.abs(yNW - ySE) < 1e-4 &&
              Math.abs(ySW - yNE) < 1e-4 &&
              ao0 + ao2 < ao1 + ao3;
            if (diagSWNE || inverterParaAO) {
              emitirTriTop(
                x0, yNW, z0, u0, v1, r0, g0, b0,
                x0, ySW, z1, u0, v0, r1, g1, b1,
                x1, yNE, z0, u1, v1, r3, g3, b3,
              );
              emitirTriTop(
                x0, ySW, z1, u0, v0, r1, g1, b1,
                x1, ySE, z1, u1, v0, r2, g2, b2,
                x1, yNE, z0, u1, v1, r3, g3, b3,
              );
            } else {
              emitirTriTop(
                x0, yNW, z0, u0, v1, r0, g0, b0,
                x0, ySW, z1, u0, v0, r1, g1, b1,
                x1, ySE, z1, u1, v0, r2, g2, b2,
              );
              emitirTriTop(
                x0, yNW, z0, u0, v1, r0, g0, b0,
                x1, ySE, z1, u1, v0, r2, g2, b2,
                x1, yNE, z0, u1, v1, r3, g3, b3,
              );
            }
          } else {
            const uc = (u0 + u1) * 0.5;
            const vc = (v0 + v1) * 0.5;
            const aoC = yC >= y - 0.04 ? 1.0 : (ao0 + ao1 + ao2 + ao3) * 0.25;
            const rc = tintR * aoC, gc = tintG * aoC, bc = tintB * aoC;

            // Borda Oeste (NW -> SW)
            if (Math.abs(midW - (yNW + ySW) * 0.5) > 0.01) {
              emitirTriTop(
                xc, yC, zc, uc, vc, rc, gc, bc,
                x0, yNW, z0, u0, v1, r0, g0, b0,
                x0, midW, zc, u0, vc, tintR, tintG, tintB,
              );
              emitirTriTop(
                xc, yC, zc, uc, vc, rc, gc, bc,
                x0, midW, zc, u0, vc, tintR, tintG, tintB,
                x0, ySW, z1, u0, v0, r1, g1, b1,
              );
            } else {
              emitirTriTop(
                xc, yC, zc, uc, vc, rc, gc, bc,
                x0, yNW, z0, u0, v1, r0, g0, b0,
                x0, ySW, z1, u0, v0, r1, g1, b1,
              );
            }

            // Borda Sul (SW -> SE)
            if (Math.abs(midS - (ySW + ySE) * 0.5) > 0.01) {
              emitirTriTop(
                xc, yC, zc, uc, vc, rc, gc, bc,
                x0, ySW, z1, u0, v0, r1, g1, b1,
                xc, midS, z1, uc, v0, tintR, tintG, tintB,
              );
              emitirTriTop(
                xc, yC, zc, uc, vc, rc, gc, bc,
                xc, midS, z1, uc, v0, tintR, tintG, tintB,
                x1, ySE, z1, u1, v0, r2, g2, b2,
              );
            } else {
              emitirTriTop(
                xc, yC, zc, uc, vc, rc, gc, bc,
                x0, ySW, z1, u0, v0, r1, g1, b1,
                x1, ySE, z1, u1, v0, r2, g2, b2,
              );
            }

            // Borda Leste (SE -> NE)
            if (Math.abs(midE - (ySE + yNE) * 0.5) > 0.01) {
              emitirTriTop(
                xc, yC, zc, uc, vc, rc, gc, bc,
                x1, ySE, z1, u1, v0, r2, g2, b2,
                x1, midE, zc, u1, vc, tintR, tintG, tintB,
              );
              emitirTriTop(
                xc, yC, zc, uc, vc, rc, gc, bc,
                x1, midE, zc, u1, vc, tintR, tintG, tintB,
                x1, yNE, z0, u1, v1, r3, g3, b3,
              );
            } else {
              emitirTriTop(
                xc, yC, zc, uc, vc, rc, gc, bc,
                x1, ySE, z1, u1, v0, r2, g2, b2,
                x1, yNE, z0, u1, v1, r3, g3, b3,
              );
            }

            // Borda Norte (NE -> NW)
            if (Math.abs(midN - (yNE + yNW) * 0.5) > 0.01) {
              emitirTriTop(
                xc, yC, zc, uc, vc, rc, gc, bc,
                x1, yNE, z0, u1, v1, r3, g3, b3,
                xc, midN, z0, uc, v1, tintR, tintG, tintB,
              );
              emitirTriTop(
                xc, yC, zc, uc, vc, rc, gc, bc,
                xc, midN, z0, uc, v1, tintR, tintG, tintB,
                x0, yNW, z0, u0, v1, r0, g0, b0,
              );
            } else {
              emitirTriTop(
                xc, yC, zc, uc, vc, rc, gc, bc,
                x1, yNE, z0, u1, v1, r3, g3, b3,
                x0, yNW, z0, u0, v1, r0, g0, b0,
              );
            }
          }

          // Cor lateral (mistura do tile com a rocha/solo predominante do bioma)
          const tl = tIdx * 3;
          const bl = bIdx * 3;
          const lr = lerp(TILE_LATERAL_LIN[tl], BIOMA_LATERAL_LIN[bl], 0.35) * variacao;
          const lg = lerp(TILE_LATERAL_LIN[tl + 1], BIOMA_LATERAL_LIN[bl + 1], 0.35) * variacao;
          const lb = lerp(TILE_LATERAL_LIN[tl + 2], BIOMA_LATERAL_LIN[bl + 2], 0.35) * variacao;

          // Paredes laterais (usando as alturas exatas dos cantos dos vizinhos)
          emitirParedeBorda(
            x0, ySW, z1, x1, ySE, z1, 0, 0, 1,
            getCanto(gx, gz + 1, 0), getCanto(gx, gz + 1, 3),
            lr, lg, lb, 0.98,
          );
          emitirParedeBorda(
            x1, ySE, z1, x1, yNE, z0, 1, 0, 0,
            getCanto(gx + 1, gz, 1), getCanto(gx + 1, gz, 0),
            lr, lg, lb, 0.84,
          );
          emitirParedeBorda(
            x1, yNE, z0, x0, yNW, z0, 0, 0, -1,
            getCanto(gx, gz - 1, 2), getCanto(gx, gz - 1, 1),
            lr, lg, lb, 0.78,
          );
          emitirParedeBorda(
            x0, yNW, z0, x0, ySW, z1, -1, 0, 0,
            getCanto(gx - 1, gz, 3), getCanto(gx - 1, gz, 2),
            lr, lg, lb, 0.88,
          );

          // Superfície de água animada
          if (temAgua[i]) {
            const ya = yAguaMapa[i];
            const codigo = codigoAguaShader(def.camadaAgua);
            let prof = 0.5;
            if (tipoAgua[i] === AGUA_MAR) {
              prof = clamp((nivelMar - altitude[i]) / Math.max(0.08, nivelMar), 0.04, 1.0);
              if (def.id === 'recife_raso' || def.id === 'banco_de_areia_submerso') {
                prof = Math.min(prof, 0.14);
              }
            } else if (def.camadaAgua === 'rio_fundo' || def.camadaAgua === 'lagoa_funda' || def.id === 'agua_escura_profunda') {
              prof = 0.78;
            } else if (def.camadaAgua === 'rio_raso' || def.camadaAgua === 'lagoa_rasa' || def.camadaAgua === 'oasis') {
              prof = 0.24;
            } else if (def.camadaAgua === 'pantano') {
              prof = 0.42;
            } else if (def.camadaAgua === 'corredeira' || def.camadaAgua === 'cachoeira') {
              prof = 0.18;
            } else if (def.camadaAgua === 'gelo') {
              prof = 0.3;
            }

            let encostaTerra = false;
            if (
              (gx > 0 && !temAgua[i - 1]) ||
              (gx + 1 < tamanho && !temAgua[i + 1]) ||
              (gz > 0 && !temAgua[i - tamanho]) ||
              (gz + 1 < tamanho && !temAgua[i + tamanho])
            ) {
              encostaTerra = true;
            }
            let espuma = 0.0;
            if (encostaTerra && codigo !== 4 && codigo !== 5) espuma = 0.78;
            if (codigo === 2 || def.camadaAgua === 'foz') espuma = Math.max(espuma, 0.92);
            if (tipoAgua[i] === AGUA_MAR && prof < 0.22) {
              espuma = Math.max(espuma, (1 - prof / 0.22) * 0.48);
            }

            const fx = fluxoDirX[i];
            const fz = fluxoDirY[i];
            emitirQuadAgua(x0, z0, x1, z1, ya, codigo, prof, fx, fz, espuma);

            if (tipoAgua[i] === AGUA_RIO || tipoAgua[i] === AGUA_LAGOA || tipoAgua[i] === AGUA_OASIS) {
              const yaS = getYAgua(gx, gz + 1);
              const yaL = getYAgua(gx + 1, gz);
              const yaN = getYAgua(gx, gz - 1);
              const yaO = getYAgua(gx - 1, gz);
              if (yaS > -50 && ya > yaS + 0.18) emitirCachoeira(x0, ya, z1, x1, ya, z1, yaS);
              if (yaL > -50 && ya > yaL + 0.18) emitirCachoeira(x1, ya, z1, x1, ya, z0, yaL);
              if (yaN > -50 && ya > yaN + 0.18) emitirCachoeira(x1, ya, z0, x0, ya, z0, yaN);
              if (yaO > -50 && ya > yaO + 0.18) emitirCachoeira(x0, ya, z0, x0, ya, z1, yaO);
            }
          }

          // Coleta determinística de props 3D (ancorados exatamente na superfície inclinada ou plana)
          if (def.prop && def.densidadeProp) {
            const qtd = def.qtdPorTile ?? 1;
            const bInfo = LISTA_BIOMAS[bIdx];
            const ventoBioma = bInfo ? bInfo.ventoIntensidade : 0.6;
            const [pr0, pg0, pb0] = hexParaRgb(def.corProp ?? def.cor);
            const baseEsc = def.escalaProp ?? 1.0;

            auxGeo.yNW = yNW;
            auxGeo.ySW = ySW;
            auxGeo.ySE = ySE;
            auxGeo.yNE = yNE;
            auxGeo.midN = midN;
            auxGeo.midW = midW;
            auxGeo.midS = midS;
            auxGeo.midE = midE;
            auxGeo.yCentro = yC;
            auxGeo.usarCentro = usarCentro;
            auxGeo.diagSWNE = diagSWNE;
            auxGeo.yBase = y;
            const inclinado =
              Math.max(Math.abs(yNW - ySE), Math.abs(ySW - yNE), Math.abs(yC - yNW)) > 0.12;
            const afundarTerra = inclinado ? 0.08 : 0.02;

            for (let q = 0; q < qtd; q++) {
              if (!propInstanciaVisivel(def, gx, gz, q, tamanho, seedNum)) continue;

              const jx = (hash2D(gx + q * 17, gz + 3, seedNum ^ 101) - 0.5) * 0.66;
              const jz = (hash2D(gx + 7, gz + q * 29, seedNum ^ 211) - 0.5) * 0.66;
              const rot = hash2D(gx + q * 11, gz + 13, seedNum ^ 307) * Math.PI * 2;
              const escVar = 0.82 + hash2D(gx + 19, gz + q * 31, seedNum ^ 409) * 0.36;
              const esc = baseEsc * escVar * (q === 0 ? 1 : 0.84);
              const corVar = 0.88 + hash2D(gx + 23, gz + q * 37, seedNum ^ 503) * 0.24;

              const py = !temAgua[i]
                ? avaliarAlturaNaSuperficie(auxGeo, 0.5 + jx, 0.5 + jz) - afundarTerra
                : def.prop === 'vitoria_regia'
                  ? yAguaMapa[i] + 0.025
                  : def.prop === 'conchas'
                    ? yAguaMapa[i] + 0.015
                    : yAguaMapa[i] - 0.12;

              const tipoProp: TipoProp =
                def.prop === 'pinheiro_neve' && temperatura && temperatura[i] > TEMP_MAX_NEVE
                  ? 'pinheiro'
                  : def.prop;

              addProp(
                tipoProp,
                x0 + 0.5 + jx,
                py,
                z0 + 0.5 + jz,
                esc,
                rot,
                clamp((pr0 / 255) * corVar, 0, 1),
                clamp((pg0 / 255) * corVar, 0, 1),
                clamp((pb0 / 255) * corVar, 0, 1),
                ventoBioma,
              );
            }
          }
        }
      }

      if (vCount > 0) {
        chunksTerreno.push({
          cx,
          cz,
          positions: new Float32Array(pos),
          normals: new Float32Array(norm),
          uvs: new Float32Array(uv),
          colors: new Float32Array(col),
          indices: new Uint32Array(idxArr),
          minY,
          maxY,
        });
      }

      if (wCount > 0) {
        chunksAgua.push({
          cx,
          cz,
          positions: new Float32Array(wPos),
          tipos: new Float32Array(wTipo),
          profundidades: new Float32Array(wProf),
          fluxos: new Float32Array(wFluxo),
          espumas: new Float32Array(wEspuma),
          indices: new Uint32Array(wIdx),
          minY: wMinY,
          maxY: wMaxY,
        });
      }
    }
  }

  const lotesProps: LotePropInstancias[] = [];
  for (const [tipo, arr] of propsMap.entries()) {
    lotesProps.push({
      tipo,
      quantidade: arr.length / 9,
      dados: new Float32Array(arr),
    });
  }

  return { chunksTerreno, chunksAgua, lotesProps };
}
