/**
 * Sistema de props 3D procedurais compostos (árvores, pinheiros, palmeiras,
 * acácias, baobás, ciprestes, bambus, arbustos, cactos, pedras, cristais roxos,
 * cogumelos, juncos, troncos caídos, ruínas e vitórias-régias) usando InstancedMesh.
 *
 * Cada prop combina múltiplas sub-peças esculpidas (pivô em y = 0, nada flutuando)
 * e a folhagem balança suavemente no vertex shader de acordo com o vento do bioma.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { LISTA_TILES } from '../dados/tiles';
import { hashSeed } from '../gen/ruido';
import { avaliarPropERecursosTile } from '../jogo/logicaJogo';
import type { RegistroEsgotamento } from '../jogo/tiposJogo';
import type { LotePropInstancias, ResultadoGeracaoWorker, TipoProp } from '../tipos';

interface ModeloProp {
  /** Geometria rígida (tronco, pedra, ruína, haste) com cor fixa em vertex colors. */
  rigido?: THREE.BufferGeometry;
  /** Se true, a parte rígida recebe tint por instância (ex.: pedras de cor diferente por bioma). */
  tingirRigido?: boolean;
  /** Geometria de folhagem que balança com o vento e recebe tint por instância. */
  folhagem?: THREE.BufferGeometry;
  /** Se true, usa material cristalino emissivo/brilhante. */
  ehCristal?: boolean;
  /** Se true, usa material acetinado para destacar frutas silvestres no arbusto. */
  ehFruta?: boolean;
  /** Se true, some primeiro no LOD de zoom distante. */
  ehPequeno: boolean;
}

const _tmpCor = new THREE.Color();

/** Normaliza uma geometria (sem índice, sem UV, com vertex colors lineares) e aplica transformações. */
function prepararPeca(
  geoBase: THREE.BufferGeometry,
  corHex: string,
  pos: [number, number, number] = [0, 0, 0],
  rot: [number, number, number] = [0, 0, 0],
  esc: [number, number, number] = [1, 1, 1],
  aoBase = 1.0,
): THREE.BufferGeometry {
  const g = geoBase.index ? geoBase.toNonIndexed() : geoBase.clone();
  if (g.hasAttribute('uv')) g.deleteAttribute('uv');
  if (g.hasAttribute('tangent')) g.deleteAttribute('tangent');

  g.scale(esc[0], esc[1], esc[2]);
  if (rot[0] !== 0) g.rotateX(rot[0]);
  if (rot[2] !== 0) g.rotateZ(rot[2]);
  if (rot[1] !== 0) g.rotateY(rot[1]);
  g.translate(pos[0], pos[1], pos[2]);
  g.computeVertexNormals();

  g.computeBoundingBox();
  const minY = g.boundingBox ? g.boundingBox.min.y : 0;
  const maxY = g.boundingBox ? g.boundingBox.max.y : 1;
  const spanY = Math.max(0.001, maxY - minY);

  _tmpCor.set(corHex);
  const posAttr = g.getAttribute('position');
  const cores = new Float32Array(posAttr.count * 3);
  for (let i = 0; i < posAttr.count; i++) {
    const t = (posAttr.getY(i) - minY) / spanY;
    // Gradiente sutil de AO vertical (mais escuro embaixo, iluminado no topo)
    const f = aoBase + (1.0 - aoBase) * Math.min(1, t * 1.15);
    cores[i * 3] = _tmpCor.r * f;
    cores[i * 3 + 1] = _tmpCor.g * f;
    cores[i * 3 + 2] = _tmpCor.b * f;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cores, 3));
  return g;
}

function unir(pecas: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const res = mergeGeometries(pecas, false);
  for (const p of pecas) p.dispose();
  if (!res) {
    throw new Error('Falha ao mesclar sub-peças de prop procedural.');
  }
  res.computeBoundingSphere();
  return res;
}

function criarBibliotecaModelos(): Record<TipoProp, ModeloProp> {
  // Primitivas base compartilhadas (serão clonadas em prepararPeca e descartadas ao fim)
  const ico0 = new THREE.IcosahedronGeometry(1, 0);
  const ico1 = new THREE.IcosahedronGeometry(1, 1);
  const dode = new THREE.DodecahedronGeometry(1, 0);
  const cyl6 = new THREE.CylinderGeometry(0.65, 1, 1, 6, 1);
  const cyl5 = new THREE.CylinderGeometry(0.5, 1, 1, 5, 1);
  const cone6 = new THREE.ConeGeometry(1, 1, 6, 1);
  const cone7 = new THREE.ConeGeometry(1, 1, 7, 1);
  const box = new THREE.BoxGeometry(1, 1, 1);
  const cyl8Flat = new THREE.CylinderGeometry(1, 0.9, 1, 8, 1);

  const modelos: Record<TipoProp, ModeloProp> = {
    arvore_temperada: {
      ehPequeno: false,
      rigido: unir([
        prepararPeca(cyl6, '#6e4e35', [0, 0.42, 0], [0, 0, 0], [0.16, 0.86, 0.16], 0.72),
        prepararPeca(cyl5, '#5e412b', [0.14, 0.14, 0.06], [0, 0, -0.55], [0.09, 0.34, 0.09], 0.7),
        prepararPeca(cyl5, '#5e412b', [-0.12, 0.14, -0.09], [0.4, 0, 0.45], [0.08, 0.32, 0.08], 0.7),
        prepararPeca(cyl5, '#6b4c33', [0.14, 0.86, 0.04], [0, 0, -0.45], [0.07, 0.36, 0.07], 0.8),
      ]),
      folhagem: unir([
        prepararPeca(ico0, '#ffffff', [0, 1.32, 0], [0.2, 0.4, 0], [0.58, 0.50, 0.58], 0.68),
        prepararPeca(ico0, '#f2f6ee', [0.34, 1.12, 0.18], [0, 1.1, 0.3], [0.38, 0.34, 0.38], 0.65),
        prepararPeca(ico0, '#e8efe4', [-0.30, 1.16, -0.14], [0.3, 2.0, 0], [0.40, 0.36, 0.40], 0.65),
        prepararPeca(ico0, '#f7faf2', [-0.04, 1.62, 0.08], [0.1, 0.8, 0.2], [0.34, 0.30, 0.34], 0.78),
      ]),
    },

    arvore_carvalho: {
      ehPequeno: false,
      rigido: unir([
        prepararPeca(cyl6, '#5c402c', [0, 0.45, 0], [0, 0.2, 0], [0.22, 0.92, 0.22], 0.68),
        prepararPeca(cyl5, '#4d3523', [0.20, 0.16, 0.08], [0, 0, -0.6], [0.12, 0.38, 0.12], 0.65),
        prepararPeca(cyl5, '#4d3523', [-0.18, 0.16, 0.12], [-0.4, 0, 0.55], [0.11, 0.36, 0.11], 0.65),
        prepararPeca(cyl5, '#593e2a', [-0.20, 0.92, -0.08], [0.2, 0, 0.52], [0.10, 0.42, 0.10], 0.75),
        prepararPeca(cyl5, '#593e2a', [0.22, 0.90, 0.10], [-0.2, 0, -0.5], [0.09, 0.40, 0.09], 0.75),
      ]),
      folhagem: unir([
        prepararPeca(ico1, '#ffffff', [0, 1.38, 0], [0, 0, 0], [0.68, 0.48, 0.68], 0.66),
        prepararPeca(ico0, '#f0f5ea', [0.46, 1.22, 0.22], [0.2, 0.5, 0], [0.42, 0.34, 0.42], 0.62),
        prepararPeca(ico0, '#e6ede0', [-0.45, 1.24, -0.18], [0, 1.3, 0.2], [0.44, 0.36, 0.44], 0.62),
        prepararPeca(ico0, '#edf3e6', [0.08, 1.22, -0.44], [0.3, 2.2, 0], [0.38, 0.32, 0.38], 0.64),
        prepararPeca(ico0, '#f8fbf4', [-0.06, 1.66, 0.14], [0, 0.9, 0], [0.40, 0.30, 0.40], 0.8),
      ]),
    },

    pinheiro: {
      ehPequeno: false,
      rigido: unir([
        prepararPeca(cyl5, '#573c29', [0, 0.32, 0], [0, 0, 0], [0.12, 0.68, 0.12], 0.68),
        prepararPeca(cyl5, '#4a3221', [0.09, 0.08, 0], [0, 0, -0.5], [0.06, 0.22, 0.06], 0.68),
      ]),
      folhagem: unir([
        prepararPeca(cone6, '#dfe8e2', [0, 0.82, 0], [0, 0.1, 0], [0.62, 0.78, 0.62], 0.62),
        prepararPeca(cone6, '#eaf1ec', [0, 1.28, 0], [0, 0.6, 0], [0.50, 0.74, 0.50], 0.68),
        prepararPeca(cone6, '#f4f8f5', [0, 1.72, 0], [0, 1.1, 0], [0.36, 0.68, 0.36], 0.74),
        prepararPeca(cone6, '#ffffff', [0, 2.08, 0], [0, 1.6, 0], [0.22, 0.52, 0.22], 0.82),
      ]),
    },

    pinheiro_neve: {
      ehPequeno: false,
      rigido: unir([
        prepararPeca(cyl5, '#4f3726', [0, 0.32, 0], [0, 0, 0], [0.12, 0.68, 0.12], 0.68),
        // Camadas superiores salpicadas de neve (cor fixa branca-azulada)
        prepararPeca(cone6, '#e6eff5', [0, 1.02, 0], [0, 0.1, 0], [0.52, 0.34, 0.52], 0.85),
        prepararPeca(cone6, '#edf4f8', [0, 1.48, 0], [0, 0.6, 0], [0.42, 0.34, 0.42], 0.88),
        prepararPeca(cone6, '#f6fafc', [0, 1.92, 0], [0, 1.1, 0], [0.30, 0.32, 0.30], 0.92),
        prepararPeca(cone6, '#ffffff', [0, 2.24, 0], [0, 1.6, 0], [0.18, 0.28, 0.18], 0.96),
      ]),
      folhagem: unir([
        prepararPeca(cone6, '#d8e3dc', [0, 0.80, 0], [0, 0.1, 0], [0.64, 0.78, 0.64], 0.60),
        prepararPeca(cone6, '#e6efe9', [0, 1.26, 0], [0, 0.6, 0], [0.52, 0.74, 0.52], 0.66),
        prepararPeca(cone6, '#f0f6f2', [0, 1.70, 0], [0, 1.1, 0], [0.38, 0.66, 0.38], 0.72),
      ]),
    },

    betula: {
      ehPequeno: false,
      rigido: unir([
        prepararPeca(cyl6, '#e4e0d8', [0, 0.58, 0], [0, 0, 0], [0.10, 1.18, 0.10], 0.82),
        prepararPeca(cyl5, '#3b3732', [0, 0.28, 0], [0, 0, 0], [0.105, 0.08, 0.105], 0.9),
        prepararPeca(cyl5, '#3b3732', [0, 0.62, 0], [0, 0, 0], [0.092, 0.07, 0.092], 0.9),
        prepararPeca(cyl5, '#dcd8cf', [0.11, 0.96, 0], [0, 0, -0.45], [0.045, 0.36, 0.045], 0.85),
      ]),
      folhagem: unir([
        prepararPeca(ico0, '#ffffff', [0, 1.48, 0], [0.1, 0.4, 0], [0.46, 0.52, 0.46], 0.72),
        prepararPeca(ico0, '#f4f7ec', [0.28, 1.26, 0.12], [0, 1.0, 0.2], [0.30, 0.34, 0.30], 0.7),
        prepararPeca(ico0, '#eef2e4', [-0.24, 1.32, -0.14], [0.2, 2.0, 0], [0.30, 0.34, 0.30], 0.7),
      ]),
    },

    arvore_tropical: {
      ehPequeno: false,
      rigido: unir([
        prepararPeca(cyl6, '#5c412d', [0, 0.55, 0], [0.06, 0, 0.08], [0.18, 1.14, 0.18], 0.65),
        prepararPeca(cyl6, '#694b34', [0.08, 1.32, 0.06], [-0.08, 0, -0.08], [0.12, 0.72, 0.12], 0.76),
        prepararPeca(cyl5, '#4b3423', [0.22, 0.22, 0.06], [0, 0, -0.65], [0.12, 0.48, 0.12], 0.62),
        prepararPeca(cyl5, '#4b3423', [-0.18, 0.22, -0.12], [0.5, 0, 0.55], [0.11, 0.46, 0.11], 0.62),
      ]),
      folhagem: unir([
        prepararPeca(ico1, '#ffffff', [0.06, 1.78, 0.04], [0, 0, 0], [0.78, 0.34, 0.78], 0.66),
        prepararPeca(ico0, '#e8f3e8', [0.52, 1.62, 0.24], [0.1, 0.6, 0], [0.46, 0.24, 0.46], 0.62),
        prepararPeca(ico0, '#e2efe2', [-0.46, 1.66, -0.22], [0, 1.4, 0.1], [0.48, 0.25, 0.48], 0.62),
        prepararPeca(ico0, '#f4faf4', [0.0, 2.04, 0.0], [0.1, 2.2, 0], [0.44, 0.24, 0.44], 0.8),
      ]),
    },

    palmeira: {
      ehPequeno: false,
      rigido: unir([
        prepararPeca(cyl6, '#876847', [0, 0.32, 0], [0.06, 0, -0.16], [0.13, 0.66, 0.13], 0.72),
        prepararPeca(cyl6, '#947451', [0.10, 0.88, 0.04], [0.08, 0, -0.22], [0.11, 0.62, 0.11], 0.78),
        prepararPeca(cyl6, '#8f6f4c', [0.24, 1.42, 0.08], [0.06, 0, -0.18], [0.09, 0.58, 0.09], 0.82),
        // Cocos sob a copa
        prepararPeca(ico0, '#5a3d22', [0.34, 1.60, 0.04], [0, 0, 0], [0.07, 0.07, 0.07], 0.8),
        prepararPeca(ico0, '#5a3d22', [0.26, 1.60, 0.16], [0, 0, 0], [0.07, 0.07, 0.07], 0.8),
      ]),
      folhagem: unir(
        Array.from({ length: 6 }, (_, k) => {
          const ang = (k / 6) * Math.PI * 2;
          const dx = Math.cos(ang) * 0.42;
          const dz = Math.sin(ang) * 0.42;
          return prepararPeca(
            cone6,
            k % 2 === 0 ? '#ffffff' : '#eef5e6',
            [0.30 + dx, 1.72, 0.10 + dz],
            [0, Math.PI - ang, 1.52],
            [0.20, 0.90, 0.09],
            0.74,
          );
        }),
      ),
    },

    bambu: {
      ehPequeno: false,
      rigido: unir([
        prepararPeca(cyl5, '#729e4c', [-0.18, 0.88, -0.14], [0.05, 0, -0.06], [0.055, 1.78, 0.055], 0.68),
        prepararPeca(cyl5, '#669142', [0.16, 1.02, 0.12], [-0.04, 0, 0.07], [0.06, 2.06, 0.06], 0.68),
        prepararPeca(cyl5, '#7ea856', [0.02, 0.96, -0.04], [0.03, 0, 0.04], [0.055, 1.94, 0.055], 0.72),
        prepararPeca(cyl5, '#608a3d', [-0.10, 0.74, 0.18], [-0.06, 0, -0.05], [0.05, 1.50, 0.05], 0.68),
      ]),
      folhagem: unir([
        prepararPeca(ico0, '#ffffff', [0.18, 1.98, 0.14], [0, 0, 0], [0.34, 0.22, 0.34], 0.75),
        prepararPeca(ico0, '#eef5e4', [-0.20, 1.72, -0.16], [0, 1, 0], [0.30, 0.20, 0.30], 0.75),
        prepararPeca(ico0, '#f5fae9', [0.02, 1.52, -0.04], [0, 2, 0], [0.28, 0.18, 0.28], 0.72),
      ]),
    },

    acacia: {
      ehPequeno: false,
      rigido: unir([
        prepararPeca(cyl6, '#6e523a', [0, 0.45, 0], [0.04, 0, 0.14], [0.14, 0.92, 0.14], 0.7),
        prepararPeca(cyl5, '#6b4f38', [0.26, 0.98, 0.04], [0, 0, -0.62], [0.08, 0.58, 0.08], 0.78),
        prepararPeca(cyl5, '#6b4f38', [-0.14, 0.92, -0.08], [0.2, 0, 0.54], [0.07, 0.46, 0.07], 0.78),
      ]),
      folhagem: unir([
        // Copas largas e achatadas típicas da savana
        prepararPeca(cyl8Flat, '#ffffff', [0.32, 1.24, 0.04], [0, 0.3, 0], [0.76, 0.20, 0.66], 0.7),
        prepararPeca(cyl8Flat, '#f0f2e0', [-0.24, 1.12, -0.10], [0, 1.2, 0], [0.54, 0.17, 0.48], 0.68),
        prepararPeca(cyl8Flat, '#f8faec', [0.18, 1.38, 0.02], [0, 0.7, 0], [0.46, 0.14, 0.40], 0.84),
      ]),
    },

    baoba: {
      ehPequeno: false,
      rigido: unir([
        // Tronco em garrafa icônico
        prepararPeca(cyl6, '#7a5d47', [0, 0.58, 0], [0, 0, 0], [0.40, 1.18, 0.38], 0.68),
        prepararPeca(cyl5, '#725641', [0.34, 1.22, 0.08], [0, 0, -0.75], [0.12, 0.52, 0.12], 0.78),
        prepararPeca(cyl5, '#725641', [-0.32, 1.24, -0.10], [0.2, 0, 0.72], [0.11, 0.50, 0.11], 0.78),
        prepararPeca(cyl5, '#725641', [0.02, 1.22, 0.32], [0.7, 0, 0], [0.11, 0.46, 0.11], 0.78),
        prepararPeca(cyl5, '#725641', [-0.04, 1.22, -0.32], [-0.7, 0, 0], [0.10, 0.44, 0.10], 0.78),
      ]),
      folhagem: unir([
        prepararPeca(ico0, '#ffffff', [0.52, 1.44, 0.12], [0, 0, 0], [0.34, 0.18, 0.32], 0.72),
        prepararPeca(ico0, '#f0f3e2', [-0.50, 1.46, -0.14], [0, 1, 0], [0.32, 0.18, 0.30], 0.72),
        prepararPeca(ico0, '#e8ece0', [0.04, 1.44, 0.48], [0, 2, 0], [0.28, 0.16, 0.28], 0.72),
        prepararPeca(ico0, '#f6f8ec', [0.0, 1.54, -0.06], [0, 0.5, 0], [0.38, 0.20, 0.36], 0.78),
      ]),
    },

    cipreste: {
      ehPequeno: false,
      rigido: unir([
        // Base dilatada de cipreste pantanoso
        prepararPeca(cyl6, '#4f4434', [0, 0.30, 0], [0, 0, 0], [0.28, 0.62, 0.28], 0.6),
        prepararPeca(cyl6, '#574b3a', [0, 0.90, 0], [0.04, 0, -0.04], [0.14, 0.76, 0.14], 0.72),
        prepararPeca(cyl5, '#463c2d', [0.22, 0.14, 0.10], [0, 0, -0.7], [0.09, 0.34, 0.09], 0.6),
        prepararPeca(cyl5, '#463c2d', [-0.20, 0.14, -0.12], [0.4, 0, 0.65], [0.08, 0.32, 0.08], 0.6),
      ]),
      folhagem: unir([
        prepararPeca(cone7, '#e2ebe0', [0, 1.24, 0], [0, 0.2, 0], [0.58, 0.62, 0.58], 0.58),
        prepararPeca(cone7, '#eef5ec', [0, 1.62, 0], [0, 0.9, 0], [0.46, 0.58, 0.46], 0.65),
        prepararPeca(cone7, '#f8fcf6', [0, 1.94, 0], [0, 1.5, 0], [0.30, 0.46, 0.30], 0.74),
      ]),
    },

    arvore_morta: {
      ehPequeno: false,
      tingirRigido: true,
      rigido: unir([
        prepararPeca(cyl5, '#ffffff', [0, 0.58, 0], [0.08, 0, -0.10], [0.14, 1.18, 0.14], 0.66),
        prepararPeca(cyl5, '#e8e4de', [-0.22, 1.02, 0.06], [0, 0, 0.68], [0.07, 0.52, 0.07], 0.75),
        prepararPeca(cyl5, '#e0dcd5', [0.20, 0.88, -0.08], [0.2, 0, -0.72], [0.06, 0.44, 0.06], 0.75),
        prepararPeca(cyl5, '#d8d4cd', [0.04, 1.18, 0.16], [0.65, 0, 0], [0.05, 0.36, 0.05], 0.78),
      ]),
    },

    arbusto: {
      ehPequeno: true,
      folhagem: unir([
        prepararPeca(ico0, '#ffffff', [0, 0.22, 0], [0.1, 0.4, 0], [0.32, 0.24, 0.32], 0.62),
        prepararPeca(ico0, '#edf3e9', [0.20, 0.16, 0.10], [0, 1.2, 0.2], [0.22, 0.18, 0.22], 0.6),
        prepararPeca(ico0, '#e5ece1', [-0.18, 0.17, -0.08], [0.2, 2.1, 0], [0.22, 0.18, 0.22], 0.6),
      ]),
    },

    arbusto_frutas: {
      ehPequeno: true,
      ehFruta: true,
      rigido: unir([
        // 10 frutinhas silvestres vibrantes salientes na superfície externa da copa
        prepararPeca(ico0, '#ff3b5c', [0.24, 0.39, 0.25], [0.2, 0.4, 0], [0.078, 0.072, 0.078], 0.92),
        prepararPeca(ico0, '#e62e4d', [-0.25, 0.36, 0.22], [0, 0.8, 0.2], [0.074, 0.068, 0.074], 0.92),
        prepararPeca(ico0, '#ff5c77', [0.02, 0.54, 0.14], [0.3, 0.1, 0], [0.080, 0.072, 0.080], 0.94),
        prepararPeca(ico0, '#d92646', [0.10, 0.52, -0.18], [0, 1.3, 0.1], [0.074, 0.070, 0.074], 0.92),
        prepararPeca(ico0, '#ff4566', [-0.28, 0.28, -0.20], [0.1, 2.0, 0], [0.072, 0.066, 0.072], 0.90),
        prepararPeca(ico0, '#e62e4d', [0.38, 0.27, 0.08], [0, 0.5, 0.3], [0.074, 0.068, 0.074], 0.90),
        prepararPeca(ico0, '#ff5c77', [0.30, 0.31, -0.26], [0.2, 1.1, 0], [0.070, 0.066, 0.070], 0.90),
        prepararPeca(ico0, '#d92646', [-0.08, 0.29, 0.39], [0, 1.8, 0.2], [0.076, 0.070, 0.076], 0.90),
        prepararPeca(ico0, '#ff3b5c', [-0.39, 0.24, 0.02], [0.3, 0.3, 0], [0.070, 0.064, 0.070], 0.90),
        prepararPeca(ico0, '#ff4f6e', [-0.12, 0.48, -0.06], [0.1, 2.4, 0.1], [0.072, 0.068, 0.072], 0.94),
      ]),
      folhagem: unir([
        prepararPeca(ico0, '#ffffff', [0, 0.30, 0], [0.1, 0.4, 0], [0.38, 0.29, 0.38], 0.58),
        prepararPeca(ico0, '#edf5e8', [0.25, 0.21, 0.12], [0, 1.2, 0.2], [0.26, 0.21, 0.26], 0.56),
        prepararPeca(ico0, '#e3ede0', [-0.24, 0.22, -0.10], [0.2, 2.1, 0], [0.26, 0.21, 0.26], 0.56),
        prepararPeca(ico0, '#f2f8ee', [-0.10, 0.20, 0.24], [0.15, 0.7, 0.1], [0.24, 0.19, 0.24], 0.56),
        prepararPeca(ico0, '#e6f0e2', [0.16, 0.22, -0.22], [0.2, 2.6, 0.15], [0.24, 0.20, 0.24], 0.56),
      ]),
    },

    cacto: {
      ehPequeno: false,
      tingirRigido: true,
      rigido: unir([
        prepararPeca(cyl6, '#ffffff', [0, 0.56, 0], [0, 0, 0], [0.14, 1.12, 0.14], 0.72),
        prepararPeca(cyl6, '#f2f7ef', [0.22, 0.54, 0], [0, 0, -1.2], [0.09, 0.32, 0.09], 0.74),
        prepararPeca(cyl6, '#ffffff', [0.32, 0.78, 0], [0, 0, 0], [0.09, 0.42, 0.09], 0.78),
        prepararPeca(cyl6, '#eef4eb', [-0.20, 0.44, 0], [0, 0, 1.2], [0.08, 0.28, 0.08], 0.74),
        prepararPeca(cyl6, '#ffffff', [-0.28, 0.64, 0], [0, 0, 0], [0.08, 0.34, 0.08], 0.78),
      ]),
    },

    pedra: {
      ehPequeno: true,
      tingirRigido: true,
      rigido: unir([
        prepararPeca(dode, '#ffffff', [0, 0.16, 0], [0.3, 0.5, 0.2], [0.28, 0.20, 0.25], 0.62),
        prepararPeca(dode, '#e8e8e8', [0.22, 0.11, 0.10], [0.6, 1.4, 0], [0.18, 0.14, 0.16], 0.58),
        prepararPeca(dode, '#f0f0f0', [-0.18, 0.09, -0.12], [0.2, 2.2, 0.4], [0.15, 0.12, 0.14], 0.6),
      ]),
    },

    pedra_grande: {
      ehPequeno: false,
      tingirRigido: true,
      rigido: unir([
        prepararPeca(dode, '#ffffff', [0, 0.28, 0], [0.2, 0.3, 0.1], [0.42, 0.34, 0.38], 0.58),
        prepararPeca(dode, '#e2e2e8', [0.30, 0.18, 0.16], [0.5, 1.5, 0.2], [0.28, 0.24, 0.26], 0.55),
        prepararPeca(dode, '#ececf0', [-0.24, 0.16, -0.18], [0.1, 2.4, 0.5], [0.26, 0.20, 0.24], 0.58),
      ]),
    },

    mesa_rocha: {
      ehPequeno: false,
      tingirRigido: true,
      rigido: unir([
        prepararPeca(cyl6, '#e6e6e6', [0, 0.24, 0], [0, 0.2, 0], [0.48, 0.48, 0.44], 0.58),
        prepararPeca(cyl6, '#f4f4f4', [0.02, 0.60, -0.02], [0, 0.8, 0], [0.34, 0.32, 0.32], 0.72),
        prepararPeca(cyl5, '#ffffff', [-0.04, 0.84, 0.02], [0, 1.4, 0], [0.20, 0.22, 0.20], 0.84),
      ]),
    },

    cristal: {
      ehPequeno: false,
      ehCristal: true,
      tingirRigido: true,
      rigido: unir([
        prepararPeca(cone6, '#ffffff', [0, 0.52, 0], [0.10, 0.2, -0.08], [0.18, 1.06, 0.18], 0.68),
        prepararPeca(cone6, '#f2e0ff', [0.22, 0.34, 0.12], [0.25, 1.1, -0.45], [0.12, 0.74, 0.12], 0.65),
        prepararPeca(cone6, '#e8d0ff', [-0.20, 0.30, -0.10], [-0.28, 2.0, 0.42], [0.12, 0.68, 0.12], 0.65),
        prepararPeca(cone6, '#faf0ff', [-0.04, 0.24, 0.20], [0.48, 0.6, 0.15], [0.09, 0.52, 0.09], 0.7),
      ]),
    },

    cogumelo: {
      ehPequeno: true,
      tingirRigido: true,
      rigido: unir([
        prepararPeca(cyl5, '#f2ead8', [0, 0.12, 0], [0, 0, 0], [0.06, 0.24, 0.06], 0.75),
        prepararPeca(cone7, '#ffffff', [0, 0.28, 0], [0, 0, 0], [0.20, 0.16, 0.20], 0.78),
        prepararPeca(cyl5, '#f2ead8', [0.18, 0.08, 0.10], [0, 0, -0.15], [0.045, 0.16, 0.045], 0.75),
        prepararPeca(cone7, '#f0f0f0', [0.20, 0.19, 0.10], [0, 0, -0.15], [0.13, 0.11, 0.13], 0.78),
        prepararPeca(cyl5, '#f2ead8', [-0.14, 0.06, -0.10], [0, 0, 0.15], [0.038, 0.12, 0.038], 0.75),
        prepararPeca(cone7, '#e8e8e8', [-0.16, 0.14, -0.10], [0, 0, 0.15], [0.11, 0.09, 0.11], 0.78),
      ]),
    },

    junco: {
      ehPequeno: true,
      folhagem: unir([
        prepararPeca(cone6, '#ffffff', [-0.14, 0.24, -0.08], [0.12, 0, 0.16], [0.04, 0.50, 0.04], 0.62),
        prepararPeca(cone6, '#f0f5e6', [0.0, 0.28, 0.04], [-0.08, 0, -0.06], [0.04, 0.58, 0.04], 0.62),
        prepararPeca(cone6, '#e8efe0', [0.14, 0.22, -0.04], [0.06, 0, -0.18], [0.038, 0.46, 0.038], 0.62),
        prepararPeca(cone6, '#f5fae9', [0.06, 0.25, 0.14], [0.18, 0, 0.08], [0.036, 0.52, 0.036], 0.62),
        prepararPeca(cone6, '#edf3e2', [-0.10, 0.20, 0.12], [-0.16, 0, 0.14], [0.036, 0.42, 0.036], 0.62),
      ]),
    },

    tronco: {
      ehPequeno: true,
      tingirRigido: true,
      rigido: unir([
        prepararPeca(cyl6, '#ffffff', [0, 0.11, 0], [0, 0.35, Math.PI / 2], [0.12, 0.78, 0.12], 0.65),
        prepararPeca(cyl5, '#e8e0d8', [0.18, 0.18, 0.08], [0.3, 0.2, -0.7], [0.06, 0.28, 0.06], 0.7),
        prepararPeca(ico0, '#9db878', [-0.16, 0.20, -0.04], [0, 0, 0], [0.10, 0.07, 0.09], 0.75),
      ]),
    },

    ruina: {
      ehPequeno: false,
      tingirRigido: true,
      rigido: unir([
        prepararPeca(box, '#ffffff', [-0.26, 0.42, -0.16], [0, 0.15, 0.05], [0.22, 0.86, 0.22], 0.62),
        prepararPeca(box, '#e8ece6', [0.26, 0.30, 0.16], [0, -0.1, -0.08], [0.22, 0.62, 0.22], 0.62),
        prepararPeca(box, '#dce2da', [0.0, 0.12, 0.24], [0.1, 0.4, 0.15], [0.36, 0.22, 0.18], 0.6),
        prepararPeca(box, '#f2f5f0', [-0.08, 0.82, -0.06], [0.08, 0.25, -0.12], [0.52, 0.14, 0.22], 0.76),
      ]),
    },

    vitoria_regia: {
      ehPequeno: true,
      folhagem: unir([
        prepararPeca(cyl8Flat, '#ffffff', [-0.10, 0.02, -0.08], [0, 0.2, 0], [0.24, 0.03, 0.24], 0.9),
        prepararPeca(cyl8Flat, '#eef5ea', [0.18, 0.02, 0.14], [0, 1.4, 0], [0.17, 0.03, 0.17], 0.9),
        prepararPeca(cyl8Flat, '#e4ede0', [-0.16, 0.02, 0.20], [0, 2.3, 0], [0.13, 0.03, 0.13], 0.9),
      ]),
    },

    conchas: {
      ehPequeno: true,
      tingirRigido: true,
      rigido: unir([
        prepararPeca(cyl8Flat, '#fff7ed', [-0.12, 0.025, -0.06], [0.16, 0.4, 0.12], [0.13, 0.045, 0.11], 0.85),
        prepararPeca(cone6, '#f6e2d0', [0.14, 0.035, 0.08], [0.92, 0.9, 0.3], [0.055, 0.14, 0.055], 0.82),
        prepararPeca(cyl8Flat, '#fde8d7', [0.02, 0.022, 0.16], [-0.18, 1.7, 0.1], [0.10, 0.038, 0.09], 0.85),
        prepararPeca(cone6, '#edd5be', [-0.16, 0.03, 0.12], [0.85, -0.6, -0.25], [0.046, 0.11, 0.046], 0.82),
        prepararPeca(ico0, '#fff3e6', [0.12, 0.032, -0.14], [0.2, 1.1, 0], [0.075, 0.055, 0.065], 0.88),
      ]),
    },

    banco_argila: {
      ehPequeno: true,
      tingirRigido: true,
      rigido: unir([
        prepararPeca(cyl8Flat, '#ffffff', [0, 0.05, 0], [0, 0.3, 0], [0.34, 0.10, 0.30], 0.72),
        prepararPeca(cyl8Flat, '#f2e8df', [0.04, 0.11, -0.03], [0.04, 1.1, -0.04], [0.24, 0.08, 0.21], 0.78),
        prepararPeca(dode, '#e8dcd2', [-0.16, 0.06, 0.12], [0.2, 0.8, 0.1], [0.13, 0.08, 0.12], 0.72),
        prepararPeca(dode, '#f7efe7', [0.16, 0.05, 0.14], [0.1, 2.0, -0.2], [0.11, 0.07, 0.10], 0.76),
      ]),
    },

    erva_medicinal: {
      ehPequeno: true,
      rigido: unir([
        prepararPeca(cyl5, '#4c8c58', [0.0, 0.15, 0.0], [0.06, 0, 0.04], [0.022, 0.30, 0.022], 0.72),
        prepararPeca(ico0, '#a7f3d0', [0.01, 0.32, 0.01], [0, 0.4, 0], [0.068, 0.052, 0.068], 0.94),
        prepararPeca(cyl5, '#4c8c58', [-0.11, 0.13, 0.08], [-0.18, 0, 0.16], [0.018, 0.26, 0.018], 0.72),
        prepararPeca(ico0, '#fef08a', [-0.14, 0.26, 0.11], [0.2, 1.1, 0], [0.055, 0.046, 0.055], 0.94),
        prepararPeca(cyl5, '#4c8c58', [0.12, 0.12, -0.07], [0.16, 0, -0.2], [0.018, 0.24, 0.018], 0.72),
        prepararPeca(ico0, '#ffffff', [0.15, 0.25, -0.09], [0, 1.8, 0.2], [0.054, 0.044, 0.054], 0.95),
      ]),
      folhagem: unir([
        prepararPeca(cone6, '#ffffff', [-0.10, 0.11, -0.06], [0.28, 0.2, 0.32], [0.065, 0.26, 0.032], 0.65),
        prepararPeca(cone6, '#edf7ea', [0.11, 0.11, 0.06], [-0.26, 1.2, -0.34], [0.065, 0.26, 0.032], 0.65),
        prepararPeca(cone6, '#e2f2e0', [-0.04, 0.10, 0.12], [-0.36, 2.2, 0.12], [0.060, 0.24, 0.030], 0.65),
        prepararPeca(cone6, '#f4fbf2', [0.05, 0.11, -0.12], [0.34, 0.7, -0.18], [0.060, 0.24, 0.030], 0.65),
      ]),
    },

    veio_minerio: {
      ehPequeno: false,
      tingirRigido: false,
      rigido: unir([
        prepararPeca(dode, '#5c556b', [0, 0.24, 0], [0.2, 0.4, 0.15], [0.40, 0.30, 0.36], 0.62),
        prepararPeca(dode, '#4d465b', [-0.24, 0.15, -0.14], [0.4, 1.6, 0.2], [0.25, 0.20, 0.23], 0.58),
        prepararPeca(dode, '#6a617a', [0.24, 0.14, 0.16], [0.1, 2.2, -0.3], [0.22, 0.18, 0.21], 0.60),
        // Fragmentos metálicos de cobre e ferro incrustados na rocha
        prepararPeca(ico0, '#e87f3a', [0.12, 0.34, 0.22], [0.3, 0.8, 0.2], [0.11, 0.095, 0.10], 0.90),
        prepararPeca(ico0, '#d96f2e', [-0.22, 0.24, 0.10], [0.2, 1.9, 0.4], [0.095, 0.085, 0.09], 0.88),
        prepararPeca(ico0, '#cdd6e4', [-0.08, 0.42, -0.06], [0.5, 0.3, 0.1], [0.115, 0.095, 0.105], 0.92),
        prepararPeca(ico0, '#b8c3d4', [0.26, 0.24, -0.12], [0.1, 1.4, 0.3], [0.090, 0.080, 0.085], 0.90),
      ]),
    },
  };

  ico0.dispose();
  ico1.dispose();
  dode.dispose();
  cyl6.dispose();
  cyl5.dispose();
  cone6.dispose();
  cone7.dispose();
  box.dispose();
  cyl8Flat.dispose();

  return modelos;
}

interface UniformsVento {
  uTempo: { value: number };
  uVentoDir: { value: THREE.Vector2 };
  uVentoAtivo: { value: number };
}

function criarMaterialFolhagemComVento(uniformsVento: UniformsVento): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    vertexColors: true,
    roughness: 0.78,
    metalness: 0.02,
    flatShading: true,
  });

  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTempo = uniformsVento.uTempo;
    shader.uniforms.uVentoDir = uniformsVento.uVentoDir;
    shader.uniforms.uVentoAtivo = uniformsVento.uVentoAtivo;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        attribute float aVento;
        uniform float uTempo;
        uniform vec2 uVentoDir;
        uniform float uVentoAtivo;
        `,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        float pesoAltura = max(0.0, transformed.y - 0.14);
        #ifdef USE_INSTANCING
          vec2 posInst = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
        #else
          vec2 posInst = vec2(0.0);
        #endif
        float fase = uTempo * 1.9 + posInst.x * 0.27 + posInst.y * 0.23;
        float balanco = sin(fase) * 0.065 + sin(fase * 2.1) * 0.02;
        float amp = pesoAltura * aVento * uVentoAtivo * 0.62;
        transformed.x += uVentoDir.x * balanco * amp;
        transformed.z += uVentoDir.y * balanco * amp;
        `,
      );
  };
  mat.customProgramCacheKey = () => 'folhagem-vento-v1';
  return mat;
}

const _dummy = new THREE.Object3D();
const _instCor = new THREE.Color();
const _branco = new THREE.Color(1, 1, 1);

interface LoteGerenciado {
  dados: Float32Array;
  visivel: Uint8Array;
  meshRigido: THREE.InstancedMesh | null;
  meshFolhagem: THREE.InstancedMesh | null;
}

interface RefInstancia {
  lote: LoteGerenciado;
  instIdx: number;
}

interface ArbustoSubstituto {
  x: number;
  y: number;
  z: number;
  rot: number;
  esc: number;
  vento: number;
}

export class GerenciadorProps {
  readonly grupo = new THREE.Group();
  private readonly modelos: Record<TipoProp, ModeloProp>;
  private readonly matRigido: THREE.MeshStandardMaterial;
  private readonly matCristal: THREE.MeshStandardMaterial;
  private readonly matFruta: THREE.MeshStandardMaterial;
  private readonly matFolhagem: THREE.MeshStandardMaterial;
  private readonly uniformsVento: UniformsVento;
  private meshesGrandes: THREE.InstancedMesh[] = [];
  private meshesPequenos: THREE.InstancedMesh[] = [];
  private meshesCristal: THREE.InstancedMesh[] = [];
  private lotesGerenciados: LoteGerenciado[] = [];
  private porTile = new Map<number, RefInstancia[]>();
  private tilesModificados = new Set<number>();
  private arbustosSubstitutosPorTile = new Map<number, ArbustoSubstituto>();
  private meshArbustosSubstitutos: THREE.InstancedMesh | null = null;
  private tamanhoMapa = 256;
  private seedNum = 0;
  private ultimoMostrarPequenos = true;

  constructor() {
    this.uniformsVento = {
      uTempo: { value: 0 },
      uVentoDir: { value: new THREE.Vector2(0.78, 0.62) },
      uVentoAtivo: { value: 1 },
    };

    this.modelos = criarBibliotecaModelos();
    this.matRigido = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      roughness: 0.90,
      metalness: 0.02,
      flatShading: true,
    });
    this.matCristal = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      roughness: 0.18,
      metalness: 0.18,
      emissive: new THREE.Color('#7c3aed'),
      emissiveIntensity: 0.45,
      flatShading: true,
    });
    this.matFruta = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      vertexColors: true,
      roughness: 0.32,
      metalness: 0.04,
      emissive: new THREE.Color('#4d0816'),
      emissiveIntensity: 0.26,
      flatShading: true,
    });
    this.matFolhagem = criarMaterialFolhagemComVento(this.uniformsVento);
  }

  private limparArbustosSubstitutos(): void {
    if (this.meshArbustosSubstitutos) {
      this.grupo.remove(this.meshArbustosSubstitutos);
      this.meshArbustosSubstitutos.geometry.dispose();
      this.meshArbustosSubstitutos.dispose();
      this.meshArbustosSubstitutos = null;
    }
  }

  limpar(): void {
    this.limparArbustosSubstitutos();
    const todos = [...this.meshesGrandes, ...this.meshesPequenos];
    for (const m of todos) {
      this.grupo.remove(m);
      m.geometry.dispose();
      m.dispose();
    }
    this.meshesGrandes = [];
    this.meshesPequenos = [];
    this.meshesCristal = [];
    this.lotesGerenciados = [];
    this.porTile.clear();
    this.tilesModificados.clear();
    this.arbustosSubstitutosPorTile.clear();
  }

  carregarLotes(
    lotes: LotePropInstancias[],
    projetarSombras: boolean,
    tamanho = 256,
    seed = '',
  ): void {
    this.limpar();
    this.tamanhoMapa = tamanho;
    this.seedNum = hashSeed(seed);
    const metade = tamanho * 0.5;

    for (const lote of lotes) {
      if (lote.quantidade === 0) continue;
      const mod = this.modelos[lote.tipo];
      if (!mod) continue;

      const dados = lote.dados;
      const qtd = lote.quantidade;

      const criarInst = (geoBase: THREE.BufferGeometry, mat: THREE.Material, aplicarCor: boolean, ehFolia: boolean) => {
        const geo = geoBase.clone();
        if (ehFolia) {
          const ventos = new Float32Array(qtd);
          for (let i = 0; i < qtd; i++) ventos[i] = dados[i * 9 + 8];
          geo.setAttribute('aVento', new THREE.InstancedBufferAttribute(ventos, 1));
        }

        const im = new THREE.InstancedMesh(geo, mat, qtd);
        for (let i = 0; i < qtd; i++) {
          const o = i * 9;
          _dummy.position.set(dados[o], dados[o + 1], dados[o + 2]);
          _dummy.rotation.set(0, dados[o + 4], 0);
          _dummy.scale.setScalar(dados[o + 3]);
          _dummy.updateMatrix();
          im.setMatrixAt(i, _dummy.matrix);

          if (aplicarCor) {
            _instCor.setRGB(dados[o + 5], dados[o + 6], dados[o + 7], THREE.SRGBColorSpace);
            im.setColorAt(i, _instCor);
          } else {
            im.setColorAt(i, _branco);
          }
        }
        im.instanceMatrix.needsUpdate = true;
        if (im.instanceColor) im.instanceColor.needsUpdate = true;
        im.computeBoundingSphere();
        im.castShadow = projetarSombras && !mod.ehPequeno;
        im.receiveShadow = true;

        this.grupo.add(im);
        if (mod.ehPequeno) this.meshesPequenos.push(im);
        else this.meshesGrandes.push(im);
        if (mod.ehCristal) this.meshesCristal.push(im);
        return im;
      };

      const meshRigido = mod.rigido
        ? criarInst(
            mod.rigido,
            mod.ehCristal ? this.matCristal : mod.ehFruta ? this.matFruta : this.matRigido,
            Boolean(mod.tingirRigido),
            false,
          )
        : null;
      const meshFolhagem = mod.folhagem
        ? criarInst(mod.folhagem, this.matFolhagem, true, true)
        : null;

      const visivel = new Uint8Array(qtd);
      visivel.fill(1);
      const loteGer: LoteGerenciado = { dados, visivel, meshRigido, meshFolhagem };
      this.lotesGerenciados.push(loteGer);

      for (let i = 0; i < qtd; i++) {
        const o = i * 9;
        const gx = Math.floor(dados[o] + metade);
        const gz = Math.floor(dados[o + 2] + metade);
        if (gx < 0 || gz < 0 || gx >= tamanho || gz >= tamanho) continue;
        const tileIdx = gz * tamanho + gx;
        let lista = this.porTile.get(tileIdx);
        if (!lista) {
          lista = [];
          this.porTile.set(tileIdx, lista);
        }
        lista.push({ lote: loteGer, instIdx: i });
      }
    }
  }

  private reconstruirArbustosSubstitutos(): void {
    this.limparArbustosSubstitutos();
    const lista = Array.from(this.arbustosSubstitutosPorTile.values());
    const geoBase = this.modelos.arbusto.folhagem;
    if (lista.length === 0 || !geoBase) return;

    const geo = geoBase.clone();
    const ventos = new Float32Array(lista.length);
    for (let i = 0; i < lista.length; i++) ventos[i] = lista[i].vento;
    geo.setAttribute('aVento', new THREE.InstancedBufferAttribute(ventos, 1));

    const im = new THREE.InstancedMesh(geo, this.matFolhagem, lista.length);
    for (let i = 0; i < lista.length; i++) {
      const it = lista[i];
      _dummy.position.set(it.x, it.y, it.z);
      _dummy.rotation.set(0, it.rot, 0);
      _dummy.scale.setScalar(it.esc);
      _dummy.updateMatrix();
      im.setMatrixAt(i, _dummy.matrix);
      _instCor.set('#4d853d');
      im.setColorAt(i, _instCor);
    }
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere();
    im.castShadow = false;
    im.receiveShadow = true;
    im.visible = this.ultimoMostrarPequenos;

    this.grupo.add(im);
    this.meshArbustosSubstitutos = im;
  }

  sincronizarEsgotados(
    mapa: ResultadoGeracaoWorker | null,
    esgotados: Record<string, RegistroEsgotamento>,
  ): void {
    if (!mapa || this.lotesGerenciados.length === 0) return;

    const tam = this.tamanhoMapa;
    const tilesParaChecar = new Set<number>(this.tilesModificados);
    for (const chave of Object.keys(esgotados)) {
      if (chave.startsWith('fauna:')) continue;
      const sep = chave.indexOf(':');
      if (sep <= 0) continue;
      const coord = chave.slice(0, sep);
      const coma = coord.indexOf(',');
      if (coma <= 0) continue;
      const gx = Number(coord.slice(0, coma));
      const gz = Number(coord.slice(coma + 1));
      if (!Number.isInteger(gx) || !Number.isInteger(gz)) continue;
      if (gx < 0 || gz < 0 || gx >= tam || gz >= tam) continue;
      tilesParaChecar.add(gz * tam + gx);
    }

    if (tilesParaChecar.size === 0) return;

    const meshesAtualizados = new Set<THREE.InstancedMesh>();
    let arbustosAlterados = false;

    for (const tileIdx of tilesParaChecar) {
      const refs = this.porTile.get(tileIdx);
      if (!refs || refs.length === 0) {
        this.tilesModificados.delete(tileIdx);
        if (this.arbustosSubstitutosPorTile.delete(tileIdx)) arbustosAlterados = true;
        continue;
      }

      const gx = tileIdx % tam;
      const gz = Math.floor(tileIdx / tam);
      const def = LISTA_TILES[mapa.tile[tileIdx]];
      const ehAgua = mapa.tipoAgua[tileIdx] !== 0;
      const { estadoProp } = avaliarPropERecursosTile(
        def,
        gx,
        gz,
        ehAgua,
        mapa.bioma[tileIdx],
        tam,
        this.seedNum,
        esgotados,
      );

      if (estadoProp === 'original') {
        for (const { lote, instIdx } of refs) {
          if (lote.visivel[instIdx] === 0) {
            const o = instIdx * 9;
            const d = lote.dados;
            _dummy.position.set(d[o], d[o + 1], d[o + 2]);
            _dummy.rotation.set(0, d[o + 4], 0);
            _dummy.scale.setScalar(d[o + 3]);
            _dummy.updateMatrix();
            if (lote.meshRigido) {
              lote.meshRigido.setMatrixAt(instIdx, _dummy.matrix);
              meshesAtualizados.add(lote.meshRigido);
            }
            if (lote.meshFolhagem) {
              lote.meshFolhagem.setMatrixAt(instIdx, _dummy.matrix);
              meshesAtualizados.add(lote.meshFolhagem);
            }
            lote.visivel[instIdx] = 1;
          }
        }
        this.tilesModificados.delete(tileIdx);
        if (this.arbustosSubstitutosPorTile.delete(tileIdx)) {
          arbustosAlterados = true;
        }
      } else {
        for (const { lote, instIdx } of refs) {
          if (lote.visivel[instIdx] === 1) {
            _dummy.position.set(0, -50, 0);
            _dummy.rotation.set(0, 0, 0);
            _dummy.scale.set(0, 0, 0);
            _dummy.updateMatrix();
            if (lote.meshRigido) {
              lote.meshRigido.setMatrixAt(instIdx, _dummy.matrix);
              meshesAtualizados.add(lote.meshRigido);
            }
            if (lote.meshFolhagem) {
              lote.meshFolhagem.setMatrixAt(instIdx, _dummy.matrix);
              meshesAtualizados.add(lote.meshFolhagem);
            }
            lote.visivel[instIdx] = 0;
          }
        }
        this.tilesModificados.add(tileIdx);

        if (estadoProp === 'arbusto') {
          if (!this.arbustosSubstitutosPorTile.has(tileIdx)) {
            const prim = refs[0];
            const o = prim.instIdx * 9;
            const d = prim.lote.dados;
            this.arbustosSubstitutosPorTile.set(tileIdx, {
              x: d[o],
              y: d[o + 1],
              z: d[o + 2],
              rot: d[o + 4],
              esc: def.prop === 'arbusto_frutas' ? d[o + 3] : 0.92,
              vento: d[o + 8],
            });
            arbustosAlterados = true;
          }
        } else if (this.arbustosSubstitutosPorTile.delete(tileIdx)) {
          arbustosAlterados = true;
        }
      }
    }

    for (const im of meshesAtualizados) {
      im.instanceMatrix.needsUpdate = true;
    }
    if (arbustosAlterados) {
      this.reconstruirArbustosSubstitutos();
    }
  }

  definirSombras(ativo: boolean): void {
    for (const m of this.meshesGrandes) {
      m.castShadow = ativo;
    }
    for (const m of this.meshesPequenos) {
      m.castShadow = false;
    }
  }

  /** Atualiza animação de vento, brilho noturno dos cristais e LOD por zoom da câmera. */
  atualizar(
    tempo: number,
    ventoX: number,
    ventoZ: number,
    fatorNoite: number,
    zoom: number,
    modoNormal: boolean,
    animar: boolean,
  ): void {
    this.uniformsVento.uTempo.value = tempo;
    this.uniformsVento.uVentoDir.value.set(ventoX, ventoZ);
    this.uniformsVento.uVentoAtivo.value = animar ? 1 : 0;

    // Cristais roxos brilham mais suavemente ao anoitecer
    this.matCristal.emissiveIntensity = 0.35 + fatorNoite * 1.15;

    // LOD: no modo de depuração (2–8) ou zoom muito distante, oculta props
    const mostrarGrandes = modoNormal && zoom >= 0.25;
    const mostrarPequenos = modoNormal && zoom >= 0.56;
    this.ultimoMostrarPequenos = mostrarPequenos;

    for (let i = 0; i < this.meshesGrandes.length; i++) {
      this.meshesGrandes[i].visible = mostrarGrandes;
    }
    for (let i = 0; i < this.meshesPequenos.length; i++) {
      this.meshesPequenos[i].visible = mostrarPequenos;
    }
    if (this.meshArbustosSubstitutos) {
      this.meshArbustosSubstitutos.visible = mostrarPequenos;
    }
    // Mantém referência de cristais limpa se precisarmos de ajuste futuro
    void this.meshesCristal;
  }

  dispose(): void {
    this.limpar();
    for (const mod of Object.values(this.modelos)) {
      mod.rigido?.dispose();
      mod.folhagem?.dispose();
    }
    this.matRigido.dispose();
    this.matCristal.dispose();
    this.matFruta.dispose();
    this.matFolhagem.dispose();
  }
}
