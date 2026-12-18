/**
 * Motor principal de renderização WebGL com Three.js.
 *
 * Coordena:
 *   - WebGLRenderer (guarda software WebGL + afterDraw via fenceSync, ACESFilmic, RoomEnvironment)
 *   - Chunks 32×32 de terreno com atlas procedural e shader de troca instantânea dos modos 1–8
 *   - Chunks de água + plano infinito de oceano
 *   - Props compostos em InstancedMesh com vento e LOD
 *   - Partículas por bioma e névoa baixa no pântano
 *   - Iluminação 3-pontos e ciclo de dia/noite
 *   - Pós-processamento (EffectComposer com bloom, vinheta, correção por bioma e FXAA)
 *   - Câmera ortográfica isométrica e destaque visual do tile sob o mouse/selecionado
 */

import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { LISTA_BIOMAS } from '../dados/biomas';
import { LISTA_TILES } from '../dados/tiles';
import { preencherMapaCoresModo } from '../gen/paletasDebug';
import { criarGeometriaTopTileVazia, obterGeometriaTopTileMapa } from '../gen/relevoSuperficie';
import { clamp } from '../gen/ruido';
import {
  ALTURA_AGUA_MAR,
  ModoVisualizacao,
  TAMANHO_CHUNK,
  type InfoTileInspecionado,
  type QualidadeGrafica,
  type ResultadoGeracaoWorker,
} from '../tipos';
import { criarMaterialAgua, criarOceanoInfinito, type UniformsAgua } from './agua';
import { criarAtlasTexturas } from './atlas';
import { ControladorCameraIsometrica, FRUSTUM_BASE } from './camera';
import {
  MAX_ZONAS_CHUVA,
  type CanibalTribal,
  type CoordTile,
  type EntidadeFauna,
  type EstruturaConstruida,
  type FerimentosRegioes,
  type MissaoResgate,
  type PassoCaminho,
  type PontoInteresse,
  type RegistroEsgotamento,
  type TipoAnimacaoAcao,
  type TipoCustoPasso,
  type TriboIndigena,
  type ZonaChuva,
} from '../jogo/tiposJogo';
import { ControladorCeuELuz } from './ceu';
import { SistemaChuva } from './chuva';
import { CoberturaGrama, alturaCoberturaGramaTile } from './coberturaGrama';
import { EntidadesJogo, type CallbacksResgateEngine } from './entidadesJogo';
import { GerenciadorFauna } from './fauna';
import { NeblinaPantano } from './neblinaPantano';
import { SistemaParticulas } from './particulas';
import { PipelinePosProcessamento } from './posProcessamento';
import { GerenciadorProps } from './props';
import { GerenciadorTribos } from './tribos';

export interface CallbacksEngine {
  onHoverTile: (info: InfoTileInspecionado | null) => void;
  onCliqueTile: (info: InfoTileInspecionado | null) => void;
  onTelemetria: (fps: number, camX: number, camY: number, zoom: number) => void;
  onCantosMinimap: (cantos: Array<[number, number]>) => void;
  onContextoPerdido: (perdido: boolean) => void;
  onHoraAuto?: (hora: number) => void;
}

function detectarSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) ?? '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

interface UniformsTerreno {
  uMapaDebug: { value: THREE.DataTexture };
  uUsarDebug: { value: number };
  uTamanhoMapa: { value: number };
  uLodDistante: { value: number };
  uNumZonasChuva: { value: number };
  uZonasChuva: { value: THREE.Vector4[] };
}

function criarMaterialTerreno(
  atlas: THREE.CanvasTexture,
  mapaDebug: THREE.DataTexture,
  tamanhoMapa: number,
): { material: THREE.MeshStandardMaterial; uniforms: UniformsTerreno } {
  const uniforms: UniformsTerreno = {
    uMapaDebug: { value: mapaDebug },
    uUsarDebug: { value: 0 },
    uTamanhoMapa: { value: tamanhoMapa },
    uLodDistante: { value: 0 },
    uNumZonasChuva: { value: 0 },
    uZonasChuva: {
      value: Array.from({ length: MAX_ZONAS_CHUVA }, () => new THREE.Vector4(0, 0, 0, 0)),
    },
  };

  const material = new THREE.MeshStandardMaterial({
    map: atlas,
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uMapaDebug = uniforms.uMapaDebug;
    shader.uniforms.uUsarDebug = uniforms.uUsarDebug;
    shader.uniforms.uTamanhoMapa = uniforms.uTamanhoMapa;
    shader.uniforms.uLodDistante = uniforms.uLodDistante;
    shader.uniforms.uNumZonasChuva = uniforms.uNumZonasChuva;
    shader.uniforms.uZonasChuva = uniforms.uZonasChuva;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        varying vec2 vWorldXZ;
        varying float vNormalY;
        `,
      )
      .replace(
        '#include <begin_vertex>',
        /* glsl */ `
        #include <begin_vertex>
        vec4 wpTerreno = modelMatrix * vec4(transformed, 1.0);
        vWorldXZ = wpTerreno.xz;
        vNormalY = normal.y;
        `,
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        /* glsl */ `
        #include <common>
        uniform sampler2D uMapaDebug;
        uniform float uUsarDebug;
        uniform float uTamanhoMapa;
        uniform float uLodDistante;
        uniform float uNumZonasChuva;
        uniform vec4 uZonasChuva[4];
        varying vec2 vWorldXZ;
        varying float vNormalY;
        `,
      )
      .replace(
        '#include <map_fragment>',
        /* glsl */ `
        #ifdef USE_MAP
          vec4 sampledDiffuseColor = texture2D( map, vMapUv );
          // Em zoom muito distante, suaviza levemente para a cor média do mapa
          if (uLodDistante > 0.01 && vNormalY > 0.2 && uUsarDebug < 0.5) {
            vec2 uvLod = clamp((vWorldXZ + uTamanhoMapa * 0.5) / uTamanhoMapa, 0.0, 1.0);
            vec3 corLod = pow(texture2D(uMapaDebug, uvLod).rgb, vec3(2.2));
            sampledDiffuseColor.rgb = mix(sampledDiffuseColor.rgb, corLod, uLodDistante * 0.55);
          }
          diffuseColor *= sampledDiffuseColor;
        #endif
        if (uUsarDebug < 0.5 && uNumZonasChuva > 0.5) {
          float maskChuva = 0.0;
          for (int k = 0; k < 4; k++) {
            if (float(k) < uNumZonasChuva && uZonasChuva[k].z > 0.5) {
              float d = distance(vWorldXZ, uZonasChuva[k].xy);
              float m = smoothstep(uZonasChuva[k].z, uZonasChuva[k].z * 0.78, d) * uZonasChuva[k].w;
              maskChuva = max(maskChuva, m);
            }
          }
          if (maskChuva > 0.005) {
            diffuseColor.rgb *= mix(vec3(1.0), vec3(0.68, 0.75, 0.85), maskChuva * 0.65);
          }
        }
        if (uUsarDebug > 0.5) {
          vec2 uvDbg = clamp((vWorldXZ + uTamanhoMapa * 0.5) / uTamanhoMapa, 0.0, 1.0);
          vec3 dbgLin = pow(texture2D(uMapaDebug, uvDbg).rgb, vec3(2.2));
          if (vNormalY < 0.2) dbgLin *= 0.76;
          diffuseColor.rgb = mix(diffuseColor.rgb, dbgLin, uUsarDebug);
        }
        `,
      )
      .replace(
        '#include <color_fragment>',
        /* glsl */ `
        #if defined( USE_COLOR_ALPHA )
          diffuseColor *= vColor;
        #elif defined( USE_COLOR )
          float aoProxy = clamp(dot(vColor.rgb, vec3(0.3333)) * 0.48 + 0.56, 0.55, 1.05);
          diffuseColor.rgb *= mix(vColor.rgb, vec3(aoProxy), uUsarDebug);
        #endif
        `,
      );
  };
  material.customProgramCacheKey = () => 'terreno-atlas-debug-v3';
  return { material, uniforms };
}

function criarDestaqueTile(): THREE.LineSegments {
  const r = 0.51;
  // 8 segmentos de borda acompanhando os 4 cantos + 4 pontos médios do tile
  const verts = new Float32Array([
    -r, 0, -r,  0, 0, -r,
     0, 0, -r,  r, 0, -r,
     r, 0, -r,  r, 0,  0,
     r, 0,  0,  r, 0,  r,
     r, 0,  r,  0, 0,  r,
     0, 0,  r, -r, 0,  r,
    -r, 0,  r, -r, 0,  0,
    -r, 0,  0, -r, 0, -r,
  ]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  const mat = new THREE.LineBasicMaterial({
    color: '#f7cf78',
    transparent: true,
    opacity: 0.95,
    depthTest: true,
  });
  const seg = new THREE.LineSegments(geo, mat);
  seg.visible = false;
  seg.frustumCulled = false;
  seg.renderOrder = 6;
  return seg;
}

export class EngineIlha {
  readonly isSoftwareGl: boolean;
  readonly cameraCtrl: ControladorCameraIsometrica;

  private readonly container: HTMLElement;
  private readonly callbacks: CallbacksEngine;
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene: THREE.Scene;
  private readonly envRT: THREE.WebGLRenderTarget;
  private readonly ceu: ControladorCeuELuz;
  private readonly atlas: THREE.CanvasTexture;
  private readonly grupoTerreno = new THREE.Group();
  private readonly grupoAgua = new THREE.Group();
  private readonly props: GerenciadorProps;
  private readonly coberturaGrama: CoberturaGrama;
  private readonly entidades: EntidadesJogo;
  private readonly fauna: GerenciadorFauna;
  private readonly tribos: GerenciadorTribos;
  private readonly particulas: SistemaParticulas;
  private readonly chuva: SistemaChuva;
  private readonly neblinaPantano: NeblinaPantano;
  private readonly posProc: PipelinePosProcessamento;
  private readonly destaqueHover: THREE.LineSegments;
  private readonly destaqueFixo: THREE.LineSegments;
  private readonly auxGeoDestaque = criarGeometriaTopTileVazia();
  private modoJogo = false;

  private mapaDebugTex: THREE.DataTexture;
  private mapaDebugBuf: Uint8Array;
  private mapaMetaTex: THREE.DataTexture;
  private readonly matTerreno: THREE.MeshStandardMaterial;
  private readonly uniformsTerreno: UniformsTerreno;
  private readonly matAgua: THREE.ShaderMaterial;
  private readonly uniformsAgua: UniformsAgua;
  private oceanoInfinito: THREE.Mesh;

  private mapaAtual: ResultadoGeracaoWorker | null = null;
  private modo: ModoVisualizacao = ModoVisualizacao.TilesFinais;
  private qualidade: QualidadeGrafica = 'media';
  private hora = 10.5;
  private cicloAutomatico = false;
  private reduzMovimento = false;
  private ventoX = Math.cos((38 * Math.PI) / 180);
  private ventoZ = Math.sin((38 * Math.PI) / 180);
  private tileFixo: [number, number] | null = null;
  private ultimoHoverKey = -1;

  private destruido = false;
  private contextoPerdido = false;
  private frameId = 0;
  private tempoAnteriorMs = 0;
  private tempoAcumulado = 0;
  private framesJanela = 0;
  private inicioJanelaFps = 0;
  private ultimoSyncHoraMs = 0;
  private readonly resizeObserver: ResizeObserver;

  constructor(container: HTMLElement, callbacks: CallbacksEngine) {
    this.container = container;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectarSoftwareWebGL();
    this.reduzMovimento =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true;

    const largura = Math.max(1, container.clientWidth || window.innerWidth);
    const altura = Math.max(1, container.clientHeight || window.innerHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.06;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(largura, altura);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();

    // Ambiente PBR procedural (RoomEnvironment) em todos os dispositivos
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const room = new RoomEnvironment();
    this.envRT = pmrem.fromScene(room, 0.04);
    this.scene.environment = this.envRT.texture;
    room.dispose();
    pmrem.dispose();

    this.ceu = new ControladorCeuELuz(this.scene);

    // Texturas placeholder 1×1 até o primeiro mapa chegar do Web Worker
    this.mapaDebugBuf = new Uint8Array([20, 56, 92, 255]);
    this.mapaDebugTex = new THREE.DataTexture(this.mapaDebugBuf, 1, 1, THREE.RGBAFormat);
    this.mapaDebugTex.needsUpdate = true;

    this.mapaMetaTex = new THREE.DataTexture(new Uint8Array([0, 255, 0, 0]), 1, 1, THREE.RGBAFormat);
    this.mapaMetaTex.magFilter = THREE.NearestFilter;
    this.mapaMetaTex.minFilter = THREE.NearestFilter;
    this.mapaMetaTex.needsUpdate = true;

    this.atlas = criarAtlasTexturas(this.renderer.capabilities.getMaxAnisotropy());
    const terreno = criarMaterialTerreno(this.atlas, this.mapaDebugTex, 256);
    this.matTerreno = terreno.material;
    this.uniformsTerreno = terreno.uniforms;

    const agua = criarMaterialAgua(this.mapaDebugTex, 256);
    this.matAgua = agua.material;
    this.uniformsAgua = agua.uniforms;

    this.oceanoInfinito = criarOceanoInfinito(256, this.matAgua);
    this.scene.add(this.oceanoInfinito);
    this.scene.add(this.grupoTerreno);
    this.scene.add(this.grupoAgua);

    this.props = new GerenciadorProps();
    this.scene.add(this.props.grupo);

    this.coberturaGrama = new CoberturaGrama();
    this.scene.add(this.coberturaGrama.grupo);

    this.entidades = new EntidadesJogo(this.isSoftwareGl);
    this.scene.add(this.entidades.grupo);

    this.fauna = new GerenciadorFauna();
    this.scene.add(this.fauna.grupo);

    this.tribos = new GerenciadorTribos();
    this.scene.add(this.tribos.grupo);

    this.neblinaPantano = new NeblinaPantano(256, this.mapaMetaTex);
    this.scene.add(this.neblinaPantano.mesh);

    this.particulas = new SistemaParticulas(256, this.mapaMetaTex, 850);
    this.scene.add(this.particulas.pontos);

    this.chuva = new SistemaChuva(256, this.mapaMetaTex, 1800);
    this.scene.add(this.chuva.pontos);

    this.destaqueHover = criarDestaqueTile();
    this.destaqueFixo = criarDestaqueTile();
    (this.destaqueFixo.material as THREE.LineBasicMaterial).color.set('#ffffff');
    this.scene.add(this.destaqueHover);
    this.scene.add(this.destaqueFixo);

    this.cameraCtrl = new ControladorCameraIsometrica(
      this.renderer.domElement,
      largura,
      altura,
      {
        onHoverTile: (gx, gz) => this.tratarHover(gx, gz),
        onCliqueTile: (gx, gz) => this.tratarClique(gx, gz),
      },
    );

    this.posProc = new PipelinePosProcessamento(
      this.renderer,
      this.scene,
      this.cameraCtrl.camera,
      largura,
      altura,
    );
    this.definirQualidade('media');

    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLost, false);
    this.renderer.domElement.addEventListener('webglcontextrestored', this.onContextRestored, false);

    this.resizeObserver = new ResizeObserver(() => this.redimensionar());
    this.resizeObserver.observe(container);

    this.tempoAnteriorMs = performance.now();
    this.inicioJanelaFps = this.tempoAnteriorMs;
    this.iniciarLoop();
  }

  private readonly onContextLost = (e: Event) => {
    e.preventDefault();
    this.contextoPerdido = true;
    this.callbacks.onContextoPerdido(true);
  };

  private readonly onContextRestored = () => {
    this.contextoPerdido = false;
    this.callbacks.onContextoPerdido(false);
    this.agendarProximoFrame();
  };

  private montarInfoTile(gx: number, gz: number): InfoTileInspecionado | null {
    const m = this.mapaAtual;
    if (!m || gx < 0 || gz < 0 || gx >= m.tamanho || gz >= m.tamanho) return null;
    const i = gz * m.tamanho + gx;
    const tDef = LISTA_TILES[m.tile[i]];
    const bDef = LISTA_BIOMAS[m.bioma[i]];
    return {
      x: gx,
      y: gz,
      tileId: tDef.id,
      tileNome: tDef.nome,
      tileCor: tDef.cor,
      andavel: tDef.andavel,
      ehAgua: Boolean(tDef.ehAgua || m.tipoAgua[i] !== 0),
      biomaId: bDef.id,
      biomaNome: m.tipoAgua[i] === 1 ? 'Oceano' : bDef.nome,
      biomaCor: m.tipoAgua[i] === 1 ? tDef.cor : bDef.corMapa,
      altitude: m.altitude[i],
      inclinacao: m.inclinacao[i],
      temperatura: m.temperatura[i],
      umidade: m.umidade[i],
      vegetacao: m.vegetacao[i],
      fertilidade: m.fertilidade[i],
      pedregosidade: m.pedregosidade[i],
      fluxo: m.fluxo[i],
    };
  }

  private posicionarDestaque(mesh: THREE.LineSegments, gx: number, gz: number): void {
    const m = this.mapaAtual;
    if (!m || gx < 0 || gz < 0 || gx >= m.tamanho || gz >= m.tamanho) {
      mesh.visible = false;
      return;
    }
    const metade = m.tamanho * 0.5;
    const cob =
      this.modo === ModoVisualizacao.TilesFinais && this.cameraCtrl.zoomAtual >= 0.56
        ? alturaCoberturaGramaTile(m, gx, gz)
        : 0;
    const offset = cob > 0 ? cob + 0.04 : 0.05;
    const g = obterGeometriaTopTileMapa(m, gx, gz, this.auxGeoDestaque);
    const yNW = Math.max(ALTURA_AGUA_MAR, g.yNW) + offset;
    const ySW = Math.max(ALTURA_AGUA_MAR, g.ySW) + offset;
    const ySE = Math.max(ALTURA_AGUA_MAR, g.ySE) + offset;
    const yNE = Math.max(ALTURA_AGUA_MAR, g.yNE) + offset;
    const midN = Math.max(ALTURA_AGUA_MAR, g.midN) + offset;
    const midW = Math.max(ALTURA_AGUA_MAR, g.midW) + offset;
    const midS = Math.max(ALTURA_AGUA_MAR, g.midS) + offset;
    const midE = Math.max(ALTURA_AGUA_MAR, g.midE) + offset;

    const posAttr = mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
    posAttr.setY(0, yNW); posAttr.setY(1, midN);
    posAttr.setY(2, midN); posAttr.setY(3, yNE);
    posAttr.setY(4, yNE); posAttr.setY(5, midE);
    posAttr.setY(6, midE); posAttr.setY(7, ySE);
    posAttr.setY(8, ySE); posAttr.setY(9, midS);
    posAttr.setY(10, midS); posAttr.setY(11, ySW);
    posAttr.setY(12, ySW); posAttr.setY(13, midW);
    posAttr.setY(14, midW); posAttr.setY(15, yNW);
    posAttr.needsUpdate = true;

    mesh.position.set(gx - metade + 0.5, 0, gz - metade + 0.5);
    mesh.visible = true;
  }

  private tratarHover(gx: number, gz: number): void {
    const key = gx < 0 ? -1 : gz * 1024 + gx;
    if (key === this.ultimoHoverKey) return;
    this.ultimoHoverKey = key;
    this.posicionarDestaque(this.destaqueHover, gx, gz);
    this.callbacks.onHoverTile(this.montarInfoTile(gx, gz));
  }

  private tratarClique(gx: number, gz: number): void {
    if (gx < 0) {
      this.limparSelecao();
      return;
    }
    if (!this.modoJogo) {
      this.tileFixo = [gx, gz];
      this.posicionarDestaque(this.destaqueFixo, gx, gz);
    }
    this.callbacks.onCliqueTile(this.montarInfoTile(gx, gz));
  }

  limparSelecao(): void {
    this.tileFixo = null;
    this.destaqueFixo.visible = false;
    this.callbacks.onCliqueTile(null);
  }

  private limparGrupo(grupo: THREE.Group): void {
    while (grupo.children.length > 0) {
      const obj = grupo.children[grupo.children.length - 1];
      grupo.remove(obj);
      if (obj instanceof THREE.Mesh) {
        obj.geometry.dispose();
      }
    }
  }

  /** Carrega na GPU os chunks 32×32, água, props e texturas retornados pelo Web Worker. */
  carregarMapa(resultado: ResultadoGeracaoWorker, centralizarCamera = true): void {
    this.mapaAtual = resultado;
    this.tileFixo = null;
    this.destaqueFixo.visible = false;
    this.destaqueHover.visible = false;
    this.ultimoHoverKey = -1;

    const tam = resultado.tamanho;
    const metade = tam * 0.5;
    const rad = (resultado.parametros.direcaoVento * Math.PI) / 180;
    this.ventoX = Math.cos(rad);
    this.ventoZ = Math.sin(rad);

    // Recria textura de metadados para partículas e névoa do pântano
    this.mapaMetaTex.dispose();
    this.mapaMetaTex = new THREE.DataTexture(resultado.metaShaderRgba, tam, tam, THREE.RGBAFormat);
    this.mapaMetaTex.magFilter = THREE.NearestFilter;
    this.mapaMetaTex.minFilter = THREE.NearestFilter;
    this.mapaMetaTex.needsUpdate = true;

    // Recria textura de cores de depuração / LOD
    this.mapaDebugTex.dispose();
    this.mapaDebugBuf = new Uint8Array(tam * tam * 4);
    this.mapaDebugTex = new THREE.DataTexture(this.mapaDebugBuf, tam, tam, THREE.RGBAFormat);
    this.mapaDebugTex.magFilter = THREE.NearestFilter;
    this.mapaDebugTex.minFilter = THREE.LinearFilter;
    this.uniformsTerreno.uMapaDebug.value = this.mapaDebugTex;
    this.uniformsTerreno.uTamanhoMapa.value = tam;
    this.uniformsAgua.uMapaDebug.value = this.mapaDebugTex;
    this.uniformsAgua.uTamanhoMapa.value = tam;
    this.atualizarTexturaDebug();

    // Reconstrói oceano infinito se o tamanho mudou
    this.scene.remove(this.oceanoInfinito);
    this.oceanoInfinito.geometry.dispose();
    this.oceanoInfinito = criarOceanoInfinito(tam, this.matAgua);
    this.scene.add(this.oceanoInfinito);

    // Monta malhas dos chunks 32×32 de terreno com bounding box para frustum culling
    this.limparGrupo(this.grupoTerreno);
    const usarSombras = !this.isSoftwareGl && this.qualidade !== 'baixa';
    for (const c of resultado.chunksTerreno) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(c.positions, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(c.normals, 3));
      geo.setAttribute('uv', new THREE.BufferAttribute(c.uvs, 2));
      geo.setAttribute('color', new THREE.BufferAttribute(c.colors, 3));
      geo.setIndex(new THREE.BufferAttribute(c.indices, 1));

      const x0 = c.cx * TAMANHO_CHUNK - metade;
      const z0 = c.cz * TAMANHO_CHUNK - metade;
      geo.boundingBox = new THREE.Box3(
        new THREE.Vector3(x0, c.minY, z0),
        new THREE.Vector3(x0 + TAMANHO_CHUNK, c.maxY, z0 + TAMANHO_CHUNK),
      );
      geo.boundingSphere = geo.boundingBox.getBoundingSphere(new THREE.Sphere());

      const mesh = new THREE.Mesh(geo, this.matTerreno);
      mesh.castShadow = usarSombras;
      mesh.receiveShadow = true;
      mesh.frustumCulled = true;
      this.grupoTerreno.add(mesh);
    }

    // Monta malhas dos chunks 32×32 de água
    this.limparGrupo(this.grupoAgua);
    for (const w of resultado.chunksAgua) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(w.positions, 3));
      geo.setAttribute('aTipo', new THREE.BufferAttribute(w.tipos, 1));
      geo.setAttribute('aProfundidade', new THREE.BufferAttribute(w.profundidades, 1));
      geo.setAttribute('aFluxo', new THREE.BufferAttribute(w.fluxos, 2));
      geo.setAttribute('aEspuma', new THREE.BufferAttribute(w.espumas, 1));
      geo.setIndex(new THREE.BufferAttribute(w.indices, 1));

      const x0 = w.cx * TAMANHO_CHUNK - metade;
      const z0 = w.cz * TAMANHO_CHUNK - metade;
      geo.boundingBox = new THREE.Box3(
        new THREE.Vector3(x0, w.minY - 0.2, z0),
        new THREE.Vector3(x0 + TAMANHO_CHUNK, w.maxY + 0.2, z0 + TAMANHO_CHUNK),
      );
      geo.boundingSphere = geo.boundingBox.getBoundingSphere(new THREE.Sphere());

      const mesh = new THREE.Mesh(geo, this.matAgua);
      mesh.renderOrder = 1;
      mesh.frustumCulled = true;
      this.grupoAgua.add(mesh);
    }

    // Carrega props instanciados, cobertura 3D de grama e reinicia entidades de jogo
    this.props.carregarLotes(resultado.lotesProps, usarSombras, tam, resultado.parametros.seed);
    this.coberturaGrama.carregarMapa(resultado);
    this.entidades.definirMapa(resultado);
    this.entidades.definirSombras(usarSombras);
    this.fauna.definirMapa(resultado);
    this.fauna.definirSombras(usarSombras);
    this.tribos.definirMapa(resultado);
    this.tribos.definirSombras(usarSombras);

    // Atualiza névoa do pântano, chuva e partículas
    this.neblinaPantano.atualizarTamanho(tam, this.mapaMetaTex);
    this.particulas.atualizarMapa(tam, this.mapaMetaTex);
    this.chuva.atualizarMapa(tam, this.mapaMetaTex);

    // Configura câmera
    this.cameraCtrl.configurarMapa(tam, resultado.centroIlha, resultado.elevacao, centralizarCamera, resultado);

    // Pré-aquecimento de shaders em GPU real (ignorado em software WebGL)
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.cameraCtrl.camera);
    }
  }

  private atualizarTexturaDebug(): void {
    const m = this.mapaAtual;
    if (!m) return;
    // No modo 1 (Tiles finais), preenche com cores médias de tile para o LOD de zoom distante
    preencherMapaCoresModo(m, this.modo, this.mapaDebugBuf);
    this.mapaDebugTex.needsUpdate = true;
    const usarDbg = this.modo === ModoVisualizacao.TilesFinais ? 0 : 1;
    this.uniformsTerreno.uUsarDebug.value = usarDbg;
    this.uniformsAgua.uUsarDebug.value = usarDbg;
  }

  definirModo(modo: ModoVisualizacao): void {
    if (this.modo === modo) return;
    this.modo = modo;
    this.atualizarTexturaDebug();
  }

  definirQualidade(qualidade: QualidadeGrafica): void {
    this.qualidade = qualidade;
    const prMax = qualidade === 'alta' ? 2 : qualidade === 'media' ? 1.5 : 1;
    const pr = this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, prMax);
    this.renderer.setPixelRatio(pr);

    const sombras = !this.isSoftwareGl && qualidade !== 'baixa';
    this.renderer.shadowMap.enabled = sombras;
    this.ceu.sol.castShadow = sombras;
    for (const c of this.grupoTerreno.children) {
      if (c instanceof THREE.Mesh) c.castShadow = sombras;
    }
    this.props.definirSombras(sombras);
    this.entidades.definirSombras(sombras);
    this.fauna.definirSombras(sombras);
    this.tribos.definirSombras(sombras);
    this.posProc.configurarQualidade(qualidade);

    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.posProc.redimensionar(w, h, pr);
  }

  definirMargemEsquerda(px: number): void {
    this.cameraCtrl.margemEsquerdaPx = px;
  }

  definirHora(hora: number): void {
    this.hora = ((hora % 24) + 24) % 24;
  }

  definirCicloAutomatico(ativo: boolean): void {
    this.cicloAutomatico = ativo;
  }

  definirEdgeScrolling(ativo: boolean): void {
    this.cameraCtrl.edgeScrolling = ativo;
  }

  definirModoJogo(ativo: boolean): void {
    this.modoJogo = ativo;
    this.cameraCtrl.modoJogo = ativo;
    if (ativo) {
      this.tileFixo = null;
      this.destaqueFixo.visible = false;
    }
  }

  sincronizarEntidades(
    modoJogo: boolean,
    jogadorTile: CoordTile,
    barcoTile: CoordTile,
    rotacaoBarco: number,
    pois: PontoInteresse[],
    estruturas: EstruturaConstruida[],
    ferimento = 0,
    ferimentosRegioes?: FerimentosRegioes,
    missao: MissaoResgate | null = null,
    marcosPreview: { torre: CoordTile; aviao: CoordTile; rotacaoAviao: number } | null = null,
  ): void {
    this.entidades.sincronizar(
      modoJogo,
      jogadorTile,
      barcoTile,
      rotacaoBarco,
      pois,
      estruturas,
      ferimento,
      ferimentosRegioes,
      missao,
      marcosPreview,
    );
  }

  definirCallbacksResgate(callbacks: CallbacksResgateEngine): void {
    this.entidades.definirCallbacksResgate(callbacks);
  }

  sincronizarFauna(
    fauna: EntidadeFauna[],
    esgotados: Record<string, RegistroEsgotamento>,
    horaTotal: number,
  ): void {
    this.fauna.sincronizar(fauna, esgotados, horaTotal);
  }

  sincronizarPropsEsgotados(esgotados: Record<string, RegistroEsgotamento>): void {
    this.props.sincronizarEsgotados(this.mapaAtual, esgotados);
  }

  sincronizarTribos(tribos: TriboIndigena[], canibais: CanibalTribal[]): void {
    this.tribos.sincronizar(tribos, canibais);
  }

  definirZonasChuva(zonas: ZonaChuva[]): void {
    const tam = this.mapaAtual?.tamanho ?? 256;
    const metade = tam * 0.5;
    const n = Math.min(MAX_ZONAS_CHUVA, zonas.length);
    this.uniformsTerreno.uNumZonasChuva.value = n;
    for (let i = 0; i < MAX_ZONAS_CHUVA; i++) {
      if (i < n) {
        const z = zonas[i];
        this.uniformsTerreno.uZonasChuva.value[i].set(
          z.x - metade + 0.5,
          z.y - metade + 0.5,
          z.raio,
          z.intensidade,
        );
      } else {
        this.uniformsTerreno.uZonasChuva.value[i].set(0, 0, 0, 0);
      }
    }
    this.chuva.definirZonas(zonas, tam);
  }

  definirPreviewCaminho(caminho: PassoCaminho[]): void {
    this.entidades.definirPreviewCaminho(caminho);
  }

  definirTrajetoriaJogador(caminho: CoordTile[], visivel: boolean): void {
    this.entidades.definirTrajetoriaJogador(caminho, visivel);
  }

  notificarPasso(tipo: TipoCustoPasso): void {
    this.entidades.notificarPasso(tipo);
  }

  iniciarAnimacaoAcao(tipo: TipoAnimacaoAcao, alvoTile?: CoordTile, duracao?: number): void {
    this.entidades.iniciarAnimacaoAcao(tipo, alvoTile, duracao);
  }

  definirPreviewConstrucao(cursor: CoordTile | null, valido: boolean, validosAlcance: CoordTile[]): void {
    this.entidades.definirPreviewConstrucao(cursor, valido, validosAlcance);
  }

  redimensionar(): void {
    if (this.destruido) return;
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.cameraCtrl.redimensionar(w, h);
    this.renderer.setSize(w, h);
    this.posProc.redimensionar(w, h, this.renderer.getPixelRatio());
  }

  private iniciarLoop(): void {
    this.agendarProximoFrame();
  }

  private agendarProximoFrame(): void {
    if (this.destruido || this.contextoPerdido) return;
    if (this.isSoftwareGl) {
      this.afterDraw(() => this.tick());
    } else {
      this.frameId = requestAnimationFrame(() => this.tick());
    }
  }

  /**
   * Em software WebGL (SwiftShader/llvmpipe), aguarda a conclusão real dos comandos GL
   * via fenceSync antes de pausar 80 ms para não travar a thread principal.
   */
  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    if (typeof gl.fenceSync !== 'function') {
      this.frameId = window.setTimeout(cb, 85);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (this.destruido) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const state = sync ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private tick(): void {
    if (this.destruido || this.contextoPerdido) return;

    const agora = performance.now();
    const dt = Math.min(0.1, Math.max(0.001, (agora - this.tempoAnteriorMs) / 1000));
    this.tempoAnteriorMs = agora;

    const animar = !this.reduzMovimento;
    if (animar) {
      this.tempoAcumulado += dt;
    }

    // Ciclo automático de dia e noite (somente no modo preparação; no jogo avança por ação)
    if (this.cicloAutomatico && !this.modoJogo && animar) {
      this.hora = (this.hora + dt * 0.42) % 24;
      if (agora - this.ultimoSyncHoraMs > 250) {
        this.ultimoSyncHoraMs = agora;
        this.callbacks.onHoraAuto?.(this.hora);
      }
    }

    // Atualiza câmera isométrica
    this.cameraCtrl.atualizar(dt, this.isSoftwareGl);
    const zoom = this.cameraCtrl.zoomAtual;
    const alvo = this.cameraCtrl.alvo;
    const modoNormal = this.modo === ModoVisualizacao.TilesFinais;

    // Atualiza iluminação e neblina (mantém frustum de sombra justo ao zoom atual)
    const raioSombra = (FRUSTUM_BASE / Math.max(0.25, zoom)) * 1.15;
    this.ceu.atualizarHora(this.hora, alvo.x, alvo.z, raioSombra);
    this.renderer.toneMappingExposure = this.ceu.estado.exposicao;

    // Sincroniza uniforms de água e terreno
    this.uniformsAgua.uTempo.value = this.tempoAcumulado;
    this.uniformsAgua.uAnimar.value = animar ? 1 : 0;
    this.uniformsAgua.uDirSol.value.copy(this.ceu.dirSol);
    this.uniformsAgua.uDirVisao.value.copy(this.cameraCtrl.dirParaCamera);
    this.uniformsAgua.uCorSol.value.copy(this.ceu.estado.corSol);
    this.uniformsAgua.uCorCeu.value.copy(this.ceu.estado.corCeu);
    this.uniformsAgua.uCorNeblina.value.copy(this.ceu.estado.corNeblina);
    this.uniformsAgua.uBrilhoSol.value = this.ceu.estado.brilhoAgua;

    // LOD distante no terreno (entre zoom 0.25 e 0.36)
    this.uniformsTerreno.uLodDistante.value = clamp((0.36 - zoom) / 0.11, 0, 1);

    // Atualiza vento, cristais e LOD dos props
    this.props.atualizar(
      this.tempoAcumulado,
      this.ventoX,
      this.ventoZ,
      this.ceu.estado.fatorNoite,
      zoom,
      modoNormal,
      animar,
    );

    this.coberturaGrama.atualizar(
      this.tempoAcumulado,
      this.ventoX,
      this.ventoZ,
      modoNormal && zoom >= 0.56,
      animar,
    );

    this.entidades.atualizar(
      dt,
      this.tempoAcumulado,
      this.ceu.estado.fatorNoite,
      modoNormal,
      animar,
    );

    this.fauna.atualizar(dt, this.tempoAcumulado, zoom, modoNormal, animar);
    this.tribos.atualizar(dt, this.tempoAcumulado, modoNormal, animar);

    // Névoa baixa do pântano, partículas e chuva localizada (desligadas na qualidade Baixa ou modos 2–8)
    const mostrarEfeitos = modoNormal && this.qualidade !== 'baixa';
    this.neblinaPantano.atualizar(
      this.tempoAcumulado,
      this.ventoX,
      this.ventoZ,
      this.ceu.estado.fatorNoite,
      mostrarEfeitos,
    );
    this.particulas.atualizar(
      this.tempoAcumulado,
      alvo.x,
      alvo.z,
      this.ventoX,
      this.ventoZ,
      this.cameraCtrl.dirParaCamera,
      this.ceu.estado.fatorNoite,
      zoom,
      this.renderer.getPixelRatio(),
      mostrarEfeitos && animar,
    );
    this.chuva.atualizar(
      this.tempoAcumulado,
      this.ventoX,
      this.ventoZ,
      zoom,
      this.renderer.getPixelRatio(),
      mostrarEfeitos && animar,
    );

    // Correção de cor sutil pelo bioma no centro da câmera
    let tintBioma: [number, number, number] = [1, 1, 1];
    if (this.mapaAtual) {
      const m = this.mapaAtual;
      const cx = clamp(Math.floor(alvo.x + m.tamanho * 0.5), 0, m.tamanho - 1);
      const cz = clamp(Math.floor(alvo.z + m.tamanho * 0.5), 0, m.tamanho - 1);
      const idx = cz * m.tamanho + cx;
      if (m.tipoAgua[idx] !== 1) {
        tintBioma = LISTA_BIOMAS[m.bioma[idx]].corCorrecao;
      }
      // Atualiza quadrilátero da área visível no minimapa
      this.callbacks.onCantosMinimap(this.cameraCtrl.obterCantosVisiveis());
    }

    // Renderização (pós-processamento apenas em GPU real e qualidade Média/Alta)
    const usarComposer = !this.isSoftwareGl && this.qualidade !== 'baixa';
    if (usarComposer) {
      this.posProc.atualizarTintBioma(tintBioma, dt, this.ceu.estado.fatorNoite, modoNormal);
      this.posProc.render();
    } else {
      this.renderer.render(this.scene, this.cameraCtrl.camera);
    }

    // Telemetria (FPS e coordenadas da câmera atualizados a cada 350 ms)
    this.framesJanela++;
    if (agora - this.inicioJanelaFps >= 350) {
      const fps = Math.round((this.framesJanela * 1000) / (agora - this.inicioJanelaFps));
      const metade = this.mapaAtual ? this.mapaAtual.tamanho * 0.5 : 128;
      this.callbacks.onTelemetria(
        fps,
        Math.round(alvo.x + metade),
        Math.round(alvo.z + metade),
        zoom,
      );
      this.framesJanela = 0;
      this.inicioJanelaFps = agora;
    }

    void this.tileFixo;
    this.agendarProximoFrame();
  }

  dispose(): void {
    this.destruido = true;
    cancelAnimationFrame(this.frameId);
    clearTimeout(this.frameId);
    this.resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLost);
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestored);

    this.cameraCtrl.dispose();
    this.limparGrupo(this.grupoTerreno);
    this.limparGrupo(this.grupoAgua);
    this.oceanoInfinito.geometry.dispose();
    this.props.dispose();
    this.coberturaGrama.dispose();
    this.entidades.dispose();
    this.fauna.dispose();
    this.tribos.dispose();
    this.particulas.dispose();
    this.chuva.dispose();
    this.neblinaPantano.dispose();
    this.posProc.dispose();
    this.destaqueHover.geometry.dispose();
    (this.destaqueHover.material as THREE.Material).dispose();
    this.destaqueFixo.geometry.dispose();
    (this.destaqueFixo.material as THREE.Material).dispose();
    this.atlas.dispose();
    this.mapaDebugTex.dispose();
    this.mapaMetaTex.dispose();
    this.matTerreno.dispose();
    this.matAgua.dispose();
    this.envRT.dispose();
    this.renderer.dispose();

    if (this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
