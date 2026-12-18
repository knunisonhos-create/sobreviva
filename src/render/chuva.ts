/**
 * Sistema de chuva localizada na GPU (THREE.Points + ShaderMaterial).
 * Renderiza gotas inclinadas pelo vento exclusivamente dentro dos discos de
 * chuva ativos no período atual de 12 horas.
 */

import * as THREE from 'three';
import { mulberry32 } from '../gen/ruido';
import { MAX_ZONAS_CHUVA, type ZonaChuva } from '../jogo/tiposJogo';
import { ELEV_MAX_META } from '../tipos';

export class SistemaChuva {
  readonly pontos: THREE.Points;
  private readonly material: THREE.ShaderMaterial;
  private readonly geometria: THREE.BufferGeometry;
  private readonly vecZonas: THREE.Vector4[];
  private numZonas = 0;

  constructor(tamanhoMapa: number, mapaMeta: THREE.DataTexture, quantidade = 2000) {
    const rng = mulberry32(918273);
    const pos = new Float32Array(quantidade * 3);
    const seeds = new Float32Array(quantidade * 4);

    for (let i = 0; i < quantidade; i++) {
      // r = sqrt(rng) para distribuição uniforme no disco
      pos[i * 3] = Math.sqrt(rng());
      pos[i * 3 + 1] = rng();
      pos[i * 3 + 2] = rng() * Math.PI * 2;

      seeds[i * 4] = rng() * Math.PI * 2;
      seeds[i * 4 + 1] = 0.85 + rng() * 0.45;
      seeds[i * 4 + 2] = i % MAX_ZONAS_CHUVA;
      seeds[i * 4 + 3] = 0.8 + rng() * 0.55;
    }

    this.vecZonas = Array.from({ length: MAX_ZONAS_CHUVA }, () => new THREE.Vector4(0, 0, 0, 0));

    this.geometria = new THREE.BufferGeometry();
    this.geometria.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.geometria.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));

    this.material = new THREE.ShaderMaterial({
      uniforms: {
        uTempo: { value: 0 },
        uVento: { value: new THREE.Vector2(1, 0.5) },
        uTamanhoMapa: { value: tamanhoMapa },
        uElevMax: { value: ELEV_MAX_META },
        uMapaMeta: { value: mapaMeta },
        uPixelRatio: { value: 1 },
        uZoom: { value: 1 },
        uNumZonas: { value: 0 },
        uZonas: { value: this.vecZonas },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        uniform float uTempo;
        uniform vec2 uVento;
        uniform float uTamanhoMapa;
        uniform float uElevMax;
        uniform sampler2D uMapaMeta;
        uniform float uPixelRatio;
        uniform float uZoom;
        uniform float uNumZonas;
        uniform vec4 uZonas[4];

        varying float vAlpha;
        varying float vAng;
        varying vec3 vCor;

        vec3 srgbParaLinear(vec3 c) {
          return pow(max(c, vec3(0.0)), vec3(2.2));
        }

        void main() {
          if (uNumZonas < 0.5) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            gl_PointSize = 0.0;
            vAlpha = 0.0;
            return;
          }

          int zi = int(mod(aSeed.z, uNumZonas));
          vec4 zona = uZonas[0];
          if (zi == 1) zona = uZonas[1];
          else if (zi == 2) zona = uZonas[2];
          else if (zi == 3) zona = uZonas[3];

          if (zona.z <= 0.5 || zona.w <= 0.01) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            gl_PointSize = 0.0;
            vAlpha = 0.0;
            return;
          }

          float raio = zona.z;
          float ang = position.z;
          float distDisk = position.x * raio;
          float vel = aSeed.y;
          float hMax = 11.5;
          float queda = mod(position.y * hMax - uTempo * 11.5 * vel + aSeed.x, hMax);
          float fracAlt = queda / hMax;

          vec2 ventoNorm = normalize(uVento + vec2(0.001, 0.001));
          vec2 posXZ = zona.xy + vec2(cos(ang), sin(ang)) * distDisk + ventoNorm * ((hMax - queda) * 0.12);

          vec2 uv = (posXZ + uTamanhoMapa * 0.5) / uTamanhoMapa;
          if (uv.x < 0.01 || uv.x > 0.99 || uv.y < 0.01 || uv.y > 0.99) {
            gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
            gl_PointSize = 0.0;
            vAlpha = 0.0;
            return;
          }

          vec4 meta = texture2D(uMapaMeta, uv);
          float aByte = floor(meta.a * 255.0 + 0.5);
          float yChao = aByte > 0.5 ? ((aByte - 1.0) / 254.0) * uElevMax : 0.0;
          float wy = yChao + 0.15 + queda;

          float bordaDisk = smoothstep(raio, raio * 0.58, distDisk);
          float fadeVert = smoothstep(0.0, 0.18, fracAlt) * smoothstep(1.0, 0.72, fracAlt);

          vAlpha = bordaDisk * fadeVert * (0.19 + 0.17 * zona.w);
          vAng = -0.22 + uVento.x * 0.16;
          vCor = srgbParaLinear(vec3(0.72, 0.83, 0.94));

          gl_Position = projectionMatrix * modelViewMatrix * vec4(posXZ.x, wy, posXZ.y, 1.0);
          gl_PointSize = clamp((11.5 + aSeed.w * 6.5) * clamp(uZoom, 0.45, 2.0) * uPixelRatio, 5.0, 26.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vAlpha;
        varying float vAng;
        varying vec3 vCor;

        void main() {
          if (vAlpha <= 0.005) discard;
          vec2 c = gl_PointCoord - 0.5;
          float cs = cos(vAng);
          float sn = sin(vAng);
          vec2 rc = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs);
          float quedaLateral = exp(-rc.x * rc.x * 115.0);
          float quedaPonta = smoothstep(0.49, 0.14, abs(rc.y));
          float alpha = quedaLateral * quedaPonta * vAlpha;
          if (alpha <= 0.005) discard;
          gl_FragColor = vec4(vCor, alpha);
          #include <colorspace_fragment>
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.NormalBlending,
    });

    this.pontos = new THREE.Points(this.geometria, this.material);
    this.pontos.frustumCulled = false;
    this.pontos.renderOrder = 8;
    this.pontos.visible = false;
  }

  definirZonas(zonas: ZonaChuva[], tamanhoMapa: number): void {
    const metade = tamanhoMapa * 0.5;
    const n = Math.min(MAX_ZONAS_CHUVA, zonas.length);
    this.numZonas = n;
    this.material.uniforms.uNumZonas.value = n;
    for (let i = 0; i < MAX_ZONAS_CHUVA; i++) {
      if (i < n) {
        const z = zonas[i];
        this.vecZonas[i].set(z.x - metade + 0.5, z.y - metade + 0.5, z.raio, z.intensidade);
      } else {
        this.vecZonas[i].set(0, 0, 0, 0);
      }
    }
  }

  atualizarMapa(tamanhoMapa: number, mapaMeta: THREE.DataTexture): void {
    this.material.uniforms.uTamanhoMapa.value = tamanhoMapa;
    this.material.uniforms.uMapaMeta.value = mapaMeta;
  }

  atualizar(
    tempo: number,
    ventoX: number,
    ventoZ: number,
    zoom: number,
    pixelRatio: number,
    visivel: boolean,
  ): void {
    this.pontos.visible = visivel && this.numZonas > 0;
    if (!this.pontos.visible) return;
    const u = this.material.uniforms;
    u.uTempo.value = tempo;
    u.uVento.value.set(ventoX, ventoZ);
    u.uZoom.value = zoom;
    u.uPixelRatio.value = pixelRatio;
  }

  dispose(): void {
    this.geometria.dispose();
    this.material.dispose();
  }
}
