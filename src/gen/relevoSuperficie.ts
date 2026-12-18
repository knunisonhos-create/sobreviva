/**
 * Cálculo determinístico da geometria de superfície de cada tile (cantos, chanfros a 45°
 * no primeiro tile de cada elevação e quinas quadradas para penhascos de 2+ níveis).
 *
 * Compartilhado entre o construtor de malhas no Web Worker (`malhaChunks.ts`),
 * cobertura 3D de grama (`coberturaGrama.ts`), picking da câmera (`camera.ts`),
 * entidades de jogo (`logicaJogo.ts`) e fauna (`fauna.ts`) para que colisão visual,
 * cursor, props e personagens concordem 100% com o terreno renderizado.
 */

import { LISTA_TILES } from '../dados/tiles';
import {
  ALTURA_AGUA_MAR,
  calcularDegrauAltitude,
  obterPerfilRelevo,
  type ResultadoGeracaoWorker,
} from '../tipos';
import { AGUA_FOZ, AGUA_LAGOA, AGUA_MAR, AGUA_NENHUMA, AGUA_OASIS, AGUA_RIO } from './rios';
import { clamp } from './ruido';

export interface DadosRelevoSuperficie {
  tamanho: number;
  elevacao: Float32Array;
  altitude: Float32Array;
  tipoAgua: Uint8Array;
  tile: Uint16Array;
  nivelMar: number;
  tamanhoPlanicies: number;
}

export interface GeometriaTopTile {
  yNW: number;
  ySW: number;
  ySE: number;
  yNE: number;
  midN: number;
  midW: number;
  midS: number;
  midE: number;
  yCentro: number;
  usarCentro: boolean;
  diagSWNE: boolean;
  yBase: number;
  degrau: number;
  temAgua: boolean;
}

export function criarGeometriaTopTileVazia(): GeometriaTopTile {
  return {
    yNW: 0,
    ySW: 0,
    ySE: 0,
    yNE: 0,
    midN: 0,
    midW: 0,
    midS: 0,
    midE: 0,
    yCentro: 0,
    usarCentro: false,
    diagSWNE: false,
    yBase: 0,
    degrau: -1,
    temAgua: false,
  };
}

export function extrairDadosRelevoMapa(mapa: ResultadoGeracaoWorker): DadosRelevoSuperficie {
  return {
    tamanho: mapa.tamanho,
    elevacao: mapa.elevacao,
    altitude: mapa.altitude,
    tipoAgua: mapa.tipoAgua,
    tile: mapa.tile,
    nivelMar: mapa.parametros.nivelMar,
    tamanhoPlanicies: mapa.parametros.tamanhoPlanicies,
  };
}

export function degrauRelevoEm(d: DadosRelevoSuperficie, x: number, z: number): number {
  if (x < 0 || z < 0 || x >= d.tamanho || z >= d.tamanho) return -1;
  const idx = z * d.tamanho + x;
  const ta = d.tipoAgua[idx];
  if (ta === AGUA_MAR || ta === AGUA_FOZ) return -1;
  return calcularDegrauAltitude(d.altitude[idx], d.nivelMar, d.tamanhoPlanicies);
}

export function temAguaRelevoEm(d: DadosRelevoSuperficie, x: number, z: number): boolean {
  if (x < 0 || z < 0 || x >= d.tamanho || z >= d.tamanho) return true;
  const idx = z * d.tamanho + x;
  if (d.tipoAgua[idx] !== AGUA_NENHUMA) return true;
  return Boolean(LISTA_TILES[d.tile[idx]].ehAgua);
}

export function yAguaRelevoEm(d: DadosRelevoSuperficie, x: number, z: number, alturaDegrau: number): number {
  if (x < 0 || z < 0 || x >= d.tamanho || z >= d.tamanho) return ALTURA_AGUA_MAR;
  const idx = z * d.tamanho + x;
  const ta = d.tipoAgua[idx];
  const def = LISTA_TILES[d.tile[idx]];
  if (ta === AGUA_MAR || ta === AGUA_FOZ) return ALTURA_AGUA_MAR;
  if (ta === AGUA_RIO || ta === AGUA_LAGOA || ta === AGUA_OASIS) {
    const rebaixoRio = clamp(alturaDegrau * 0.5, 0.22, 0.48);
    const topoDegrau = d.elevacao[idx] - def.altura * 0.08;
    return Math.max(ALTURA_AGUA_MAR + 0.015, topoDegrau - rebaixoRio);
  }
  if (def.ehAgua) {
    const rebaixoPantano = clamp(alturaDegrau * 0.22, 0.10, 0.20);
    const topoDegrau = d.elevacao[idx] - def.altura * 0.08;
    return Math.max(ALTURA_AGUA_MAR + 0.015, topoDegrau - rebaixoPantano);
  }
  return -999;
}

export function ySolidoRelevoEm(d: DadosRelevoSuperficie, x: number, z: number, alturaDegrau: number): number {
  if (x < 0 || z < 0 || x >= d.tamanho || z >= d.tamanho) return -3.4;
  const idx = z * d.tamanho + x;
  const ta = d.tipoAgua[idx];
  if (ta === AGUA_MAR) return d.elevacao[idx];
  if (temAguaRelevoEm(d, x, z)) {
    return yAguaRelevoEm(d, x, z, alturaDegrau) - 0.28;
  }
  return d.elevacao[idx];
}

function yNivelAlvoEm(d: DadosRelevoSuperficie, x: number, z: number): number {
  if (x < 0 || z < 0 || x >= d.tamanho || z >= d.tamanho) return ALTURA_AGUA_MAR;
  const idx = z * d.tamanho + x;
  const ta = d.tipoAgua[idx];
  if (ta === AGUA_MAR || ta === AGUA_FOZ) return ALTURA_AGUA_MAR;
  return Math.max(ALTURA_AGUA_MAR, d.elevacao[idx]);
}

function calcularAlturaCantoTile(
  d: DadosRelevoSuperficie,
  gx: number,
  gz: number,
  dP: number,
  yP: number,
  dx1: number,
  dz1: number,
  dx2: number,
  dz2: number,
  dxD: number,
  dzD: number,
): number {
  const x1 = gx + dx1;
  const z1 = gz + dz1;
  const x2 = gx + dx2;
  const z2 = gz + dz2;
  const xD = gx + dxD;
  const zD = gz + dzD;

  const d1 = degrauRelevoEm(d, x1, z1);
  const d2 = degrauRelevoEm(d, x2, z2);
  const dD = degrauRelevoEm(d, xD, zD);

  // Fecho transitivo nos 4 tiles que compartilham este vértice:
  // arestas cardinais com diferença <= 1 degrau formam uma rampa contínua sem quinas nem paredes triangulares;
  // arestas com diferença >= 2 degraus permanecem desconectadas para preservar penhascos quadrados.
  const cP1 = Math.abs(dP - d1) <= 1;
  const cP2 = Math.abs(dP - d2) <= 1;
  const c1D = Math.abs(d1 - dD) <= 1;
  const c2D = Math.abs(d2 - dD) <= 1;

  const inD = (cP1 && c1D) || (cP2 && c2D);
  const in1 = cP1 || (inD && c1D);
  const in2 = cP2 || (inD && c2D);

  let minD = dP;
  if (in1 && d1 < minD) minD = d1;
  if (in2 && d2 < minD) minD = d2;
  if (inD && dD < minD) minD = dD;

  // Se todos no componente já estão no mesmo degrau que P (e nenhum abaixo), mantém yP se for o menor
  // ou alinha ao menor nível do componente para zero frestas/pontas no vértice compartilhado.
  if (dP - minD > 2) {
    // Limita queda em espiral extrema a no máximo 2 degraus em um único canto de tile
    minD = dP - 2;
  }

  let achouMin = false;
  let yMin = yP;

  if (dP === minD) {
    achouMin = true;
    yMin = yP;
  }
  if (in1 && d1 === minD) {
    const v = yNivelAlvoEm(d, x1, z1);
    if (!achouMin || v < yMin) yMin = v;
    achouMin = true;
  }
  if (in2 && d2 === minD) {
    const v = yNivelAlvoEm(d, x2, z2);
    if (!achouMin || v < yMin) yMin = v;
    achouMin = true;
  }
  if (inD && dD === minD) {
    const v = yNivelAlvoEm(d, xD, zD);
    if (!achouMin || v < yMin) yMin = v;
    achouMin = true;
  }

  if (achouMin) {
    return Math.min(yP, yMin);
  }

  // Fallback caso minD tenha sido limitado (dP - 2) em espiral rara
  let maxAlvo = yP;
  let achouFallback = false;
  if (in1 && d1 < dP) {
    const v = yNivelAlvoEm(d, x1, z1);
    if (!achouFallback || v > maxAlvo) maxAlvo = v;
    achouFallback = true;
  }
  if (in2 && d2 < dP) {
    const v = yNivelAlvoEm(d, x2, z2);
    if (!achouFallback || v > maxAlvo) maxAlvo = v;
    achouFallback = true;
  }
  if (inD && dD < dP) {
    const v = yNivelAlvoEm(d, xD, zD);
    if (!achouFallback || v > maxAlvo) maxAlvo = v;
    achouFallback = true;
  }
  return achouFallback ? Math.min(yP, maxAlvo) : yP;
}

/**
 * Preenche `out` com a geometria exata da face superior do tile `(gx, gz)` (zero GC).
 */
export function calcularGeometriaTopTile(
  d: DadosRelevoSuperficie,
  gx: number,
  gz: number,
  out: GeometriaTopTile,
  alturaDegrau = obterPerfilRelevo(d.tamanhoPlanicies).alturaDegrau,
): GeometriaTopTile {
  const dP = degrauRelevoEm(d, gx, gz);
  const ehAgua = temAguaRelevoEm(d, gx, gz);
  const yBase = ySolidoRelevoEm(d, gx, gz, alturaDegrau);

  out.degrau = dP;
  out.temAgua = ehAgua;
  out.yBase = yBase;

  if (ehAgua || dP < 0) {
    out.yNW = yBase;
    out.ySW = yBase;
    out.ySE = yBase;
    out.yNE = yBase;
    out.midN = yBase;
    out.midW = yBase;
    out.midS = yBase;
    out.midE = yBase;
    out.yCentro = yBase;
    out.usarCentro = false;
    out.diagSWNE = false;
    return out;
  }

  const yNW = calcularAlturaCantoTile(d, gx, gz, dP, yBase, -1, 0, 0, -1, -1, -1);
  const ySW = calcularAlturaCantoTile(d, gx, gz, dP, yBase, -1, 0, 0, 1, -1, 1);
  const ySE = calcularAlturaCantoTile(d, gx, gz, dP, yBase, 1, 0, 0, 1, 1, 1);
  const yNE = calcularAlturaCantoTile(d, gx, gz, dP, yBase, 1, 0, 0, -1, 1, -1);

  out.yNW = yNW;
  out.ySW = ySW;
  out.ySE = ySE;
  out.yNE = yNE;

  let midN = (yNW + yNE) * 0.5;
  let midW = (yNW + ySW) * 0.5;
  let midS = (ySW + ySE) * 0.5;
  let midE = (yNE + ySE) * 0.5;

  const limiar = 0.08;
  let temMidElevado = false;
  let maxMidElevado = -999;

  // Suaviza a crista em espigões de 1 tile de largura mantendo simetria exata com o vizinho
  if (!temAguaRelevoEm(d, gx, gz - 1) && degrauRelevoEm(d, gx, gz - 1) === dP) {
    const yRef = Math.min(yBase, ySolidoRelevoEm(d, gx, gz - 1, alturaDegrau));
    if (yNW < yRef - limiar && yNE < yRef - limiar) {
      const baseMeio = (yNW + yNE) * 0.5;
      midN = baseMeio + (yRef - baseMeio) * 0.28;
      temMidElevado = true;
      if (midN > maxMidElevado) maxMidElevado = midN;
    }
  }
  if (!temAguaRelevoEm(d, gx - 1, gz) && degrauRelevoEm(d, gx - 1, gz) === dP) {
    const yRef = Math.min(yBase, ySolidoRelevoEm(d, gx - 1, gz, alturaDegrau));
    if (yNW < yRef - limiar && ySW < yRef - limiar) {
      const baseMeio = (yNW + ySW) * 0.5;
      midW = baseMeio + (yRef - baseMeio) * 0.28;
      temMidElevado = true;
      if (midW > maxMidElevado) maxMidElevado = midW;
    }
  }
  if (!temAguaRelevoEm(d, gx, gz + 1) && degrauRelevoEm(d, gx, gz + 1) === dP) {
    const yRef = Math.min(yBase, ySolidoRelevoEm(d, gx, gz + 1, alturaDegrau));
    if (ySW < yRef - limiar && ySE < yRef - limiar) {
      const baseMeio = (ySW + ySE) * 0.5;
      midS = baseMeio + (yRef - baseMeio) * 0.28;
      temMidElevado = true;
      if (midS > maxMidElevado) maxMidElevado = midS;
    }
  }
  if (!temAguaRelevoEm(d, gx + 1, gz) && degrauRelevoEm(d, gx + 1, gz) === dP) {
    const yRef = Math.min(yBase, ySolidoRelevoEm(d, gx + 1, gz, alturaDegrau));
    if (yNE < yRef - limiar && ySE < yRef - limiar) {
      const baseMeio = (yNE + ySE) * 0.5;
      midE = baseMeio + (yRef - baseMeio) * 0.28;
      temMidElevado = true;
      if (midE > maxMidElevado) maxMidElevado = midE;
    }
  }

  const todosBaixos =
    yNW < yBase - limiar &&
    ySW < yBase - limiar &&
    ySE < yBase - limiar &&
    yNE < yBase - limiar;
  const sela =
    Math.abs(yNW - ySE) < 0.02 &&
    Math.abs(ySW - yNE) < 0.02 &&
    Math.abs(yNW - ySW) > limiar;

  const usarCentro = todosBaixos || sela || temMidElevado;
  out.midN = midN;
  out.midW = midW;
  out.midS = midS;
  out.midE = midE;
  out.usarCentro = usarCentro;

  if (usarCentro) {
    out.diagSWNE = false;
    const mediaCantos = (yNW + ySW + ySE + yNE) * 0.25;
    if (temMidElevado) {
      out.yCentro = Math.max(mediaCantos + (yBase - mediaCantos) * 0.28, maxMidElevado);
    } else if (todosBaixos) {
      out.yCentro = mediaCantos + (yBase - mediaCantos) * 0.22;
    } else {
      out.yCentro = mediaCantos;
    }
  } else {
    const diagSWNE = Math.abs(yNW - ySE) > Math.abs(ySW - yNE);
    out.diagSWNE = diagSWNE;
    out.yCentro = diagSWNE ? (ySW + yNE) * 0.5 : (yNW + ySE) * 0.5;
  }

  return out;
}

function interpTriangulo2D(
  px: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  cx: number,
  cy: number,
  cz: number,
): number {
  const denom = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
  if (Math.abs(denom) < 1e-8) return ay;
  const wA = ((bz - cz) * (px - cx) + (cx - bx) * (pz - cz)) / denom;
  const wB = ((cz - az) * (px - cx) + (ax - cx) * (pz - cz)) / denom;
  const wC = 1 - wA - wB;
  return wA * ay + wB * by + wC * cy;
}

/**
 * Avalia a altura exata da superfície do tile nas coordenadas locais `(u, v)` em `[0, 1] × [0, 1]`.
 */
export function avaliarAlturaNaSuperficie(g: GeometriaTopTile, u: number, v: number): number {
  const uu = clamp(u, 0, 1);
  const vv = clamp(v, 0, 1);

  if (!g.usarCentro) {
    if (g.diagSWNE) {
      if (uu + vv <= 1) {
        return g.yNW + (g.yNE - g.yNW) * uu + (g.ySW - g.yNW) * vv;
      }
      return g.ySE + (g.ySW - g.ySE) * (1 - uu) + (g.yNE - g.ySE) * (1 - vv);
    }
    if (uu <= vv) {
      return g.yNW + (g.ySE - g.ySW) * uu + (g.ySW - g.yNW) * vv;
    }
    return g.yNW + (g.yNE - g.yNW) * uu + (g.ySE - g.yNE) * vv;
  }

  const du = uu - 0.5;
  const dv = vv - 0.5;
  const yC = g.yCentro;

  if (du <= 0 && Math.abs(du) >= Math.abs(dv)) {
    if (vv <= 0.5) {
      return interpTriangulo2D(uu, vv, 0.5, yC, 0.5, 0, g.yNW, 0, 0, g.midW, 0.5);
    }
    return interpTriangulo2D(uu, vv, 0.5, yC, 0.5, 0, g.midW, 0.5, 0, g.ySW, 1);
  }
  if (dv >= 0 && Math.abs(dv) >= Math.abs(du)) {
    if (uu <= 0.5) {
      return interpTriangulo2D(uu, vv, 0.5, yC, 0.5, 0, g.ySW, 1, 0.5, g.midS, 1);
    }
    return interpTriangulo2D(uu, vv, 0.5, yC, 0.5, 0.5, g.midS, 1, 1, g.ySE, 1);
  }
  if (du >= 0 && Math.abs(du) >= Math.abs(dv)) {
    if (vv >= 0.5) {
      return interpTriangulo2D(uu, vv, 0.5, yC, 0.5, 1, g.ySE, 1, 1, g.midE, 0.5);
    }
    return interpTriangulo2D(uu, vv, 0.5, yC, 0.5, 1, g.midE, 0.5, 1, g.yNE, 0);
  }
  if (uu >= 0.5) {
    return interpTriangulo2D(uu, vv, 0.5, yC, 0.5, 1, g.yNE, 0, 0.5, g.midN, 0);
  }
  return interpTriangulo2D(uu, vv, 0.5, yC, 0.5, 0.5, g.midN, 0, 0, g.yNW, 0);
}

const _auxGeo = criarGeometriaTopTileVazia();
const _auxDados: DadosRelevoSuperficie = {
  tamanho: 0,
  elevacao: new Float32Array(0),
  altitude: new Float32Array(0),
  tipoAgua: new Uint8Array(0),
  tile: new Uint16Array(0),
  nivelMar: 0.2,
  tamanhoPlanicies: 0.35,
};

/** Calcula a altura exata da superfície do tile `(gx, gz)` nas coordenadas locais `(u, v)`. */
export function avaliarAlturaSuperficieMapa(
  mapa: ResultadoGeracaoWorker,
  gx: number,
  gz: number,
  u = 0.5,
  v = 0.5,
): number {
  _auxDados.tamanho = mapa.tamanho;
  _auxDados.elevacao = mapa.elevacao;
  _auxDados.altitude = mapa.altitude;
  _auxDados.tipoAgua = mapa.tipoAgua;
  _auxDados.tile = mapa.tile;
  _auxDados.nivelMar = mapa.parametros.nivelMar;
  _auxDados.tamanhoPlanicies = mapa.parametros.tamanhoPlanicies;
  calcularGeometriaTopTile(_auxDados, gx, gz, _auxGeo);
  return avaliarAlturaNaSuperficie(_auxGeo, u, v);
}

/** Preenche `out` com a geometria superior do tile `(gx, gz)` a partir de `ResultadoGeracaoWorker`. */
export function obterGeometriaTopTileMapa(
  mapa: ResultadoGeracaoWorker,
  gx: number,
  gz: number,
  out: GeometriaTopTile,
): GeometriaTopTile {
  _auxDados.tamanho = mapa.tamanho;
  _auxDados.elevacao = mapa.elevacao;
  _auxDados.altitude = mapa.altitude;
  _auxDados.tipoAgua = mapa.tipoAgua;
  _auxDados.tile = mapa.tile;
  _auxDados.nivelMar = mapa.parametros.nivelMar;
  _auxDados.tamanhoPlanicies = mapa.parametros.tamanhoPlanicies;
  return calcularGeometriaTopTile(_auxDados, gx, gz, out);
}
