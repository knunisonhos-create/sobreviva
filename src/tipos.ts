/**
 * Tipos, enums e constantes compartilhadas entre o pipeline de geração,
 * Web Worker, renderizador Three.js e interface de usuário.
 */

export type TamanhoMapa = 128 | 256 | 512;

export type FormatoIlha = 'unica' | 'duas' | 'arquipelago';

export type QualidadeGrafica = 'baixa' | 'media' | 'alta';

export enum ModoVisualizacao {
  TilesFinais = 1,
  Altitude = 2,
  Temperatura = 3,
  Umidade = 4,
  Biomas = 5,
  Vegetacao = 6,
  Fertilidade = 7,
  RiosEFluxo = 8,
}

export const ROTULOS_MODOS: Array<{ modo: ModoVisualizacao; tecla: string; curto: string; nome: string }> = [
  { modo: ModoVisualizacao.TilesFinais, tecla: '1', curto: 'Tiles', nome: 'Tiles finais' },
  { modo: ModoVisualizacao.Altitude, tecla: '2', curto: 'Altitude', nome: 'Altitude' },
  { modo: ModoVisualizacao.Temperatura, tecla: '3', curto: 'Temp', nome: 'Temperatura' },
  { modo: ModoVisualizacao.Umidade, tecla: '4', curto: 'Umidade', nome: 'Umidade' },
  { modo: ModoVisualizacao.Biomas, tecla: '5', curto: 'Biomas', nome: 'Biomas' },
  { modo: ModoVisualizacao.Vegetacao, tecla: '6', curto: 'Veg', nome: 'Vegetação' },
  { modo: ModoVisualizacao.Fertilidade, tecla: '7', curto: 'Fert', nome: 'Fertilidade' },
  { modo: ModoVisualizacao.RiosEFluxo, tecla: '8', curto: 'Fluxo', nome: 'Rios e fluxo' },
];

export type TipoDetalhe =
  | 'liso'
  | 'grao'
  | 'grama'
  | 'grama_alta'
  | 'flores'
  | 'flores_tropicais'
  | 'flores_secas'
  | 'samambaias'
  | 'trevo'
  | 'duna_ondas'
  | 'areia_conchas'
  | 'algas'
  | 'rachaduras'
  | 'sal'
  | 'musgo'
  | 'liquen'
  | 'cogumelos'
  | 'mirtilos'
  | 'agulhas'
  | 'neve'
  | 'gelo'
  | 'lama'
  | 'pocas'
  | 'pedras'
  | 'cascalho'
  | 'rocha_veios'
  | 'cristal'
  | 'minerio'
  | 'trilha'
  | 'vitorias_regias'
  | 'juncos'
  | 'espuma'
  | 'recife'
  | 'raizes'
  | 'folhagem'
  | 'trepadeiras'
  | 'tronco'
  | 'osso'
  | 'ruina'
  | 'toca'
  | 'formigueiro'
  | 'ninho'
  | 'caverna'
  | 'arado'
  | 'agua'
  | 'neblina';

export type TipoProp =
  | 'arvore_temperada'
  | 'arvore_carvalho'
  | 'pinheiro'
  | 'pinheiro_neve'
  | 'betula'
  | 'arvore_tropical'
  | 'palmeira'
  | 'bambu'
  | 'acacia'
  | 'baoba'
  | 'cipreste'
  | 'arvore_morta'
  | 'arbusto'
  | 'arbusto_frutas'
  | 'cacto'
  | 'pedra'
  | 'pedra_grande'
  | 'mesa_rocha'
  | 'cristal'
  | 'cogumelo'
  | 'junco'
  | 'tronco'
  | 'ruina'
  | 'vitoria_regia'
  | 'conchas'
  | 'banco_argila'
  | 'erva_medicinal'
  | 'veio_minerio';

export type CamadaAgua =
  | 'mar_profundo'
  | 'mar'
  | 'mar_raso'
  | 'rio_raso'
  | 'rio_fundo'
  | 'corredeira'
  | 'lagoa_rasa'
  | 'lagoa_funda'
  | 'foz'
  | 'cachoeira'
  | 'gelo'
  | 'pantano'
  | 'oasis';

export interface DefinicaoTileBase {
  id: string;
  nome: string;
  cor: string;
  corLateral?: string;
  altura: number;
  andavel: boolean;
  detalhe: TipoDetalhe;
  categoria: string;
  prop?: TipoProp;
  densidadeProp?: number;
  corProp?: string;
  escalaProp?: number;
  qtdPorTile?: number;
  ehAgua?: boolean;
  camadaAgua?: CamadaAgua;
}

export interface DefinicaoTile extends DefinicaoTileBase {
  indice: number;
  corBorda: string;
  corLateralFinal: string;
}

export interface RegraTile {
  id: string;
  prioridade: number;
  peso: number;
  veg?: [number, number];
  fert?: [number, number];
  pedra?: [number, number];
  umid?: [number, number];
  alt?: [number, number];
  inclinacao?: [number, number];
  temp?: [number, number];
  distAguaMax?: number;
  distRioMax?: number;
  distMarMax?: number;
  /** Permite o tile em faixa de transição entre biomas. */
  transicao?: boolean;
}

export type TipoParticulaBioma = 'nenhuma' | 'folhas' | 'poeira' | 'neve' | 'vagalumes' | 'espuma';

export interface DefinicaoBioma {
  id: string;
  indice: number;
  nome: string;
  corMapa: string;
  corLateral: string;
  corCorrecao: [number, number, number];
  ventoIntensidade: number;
  particula: TipoParticulaBioma;
  temp: [number, number];
  umid: [number, number];
  alt: [number, number];
  vegBase: number;
  ehCosteiro?: boolean;
  ehMontanha?: boolean;
  ehPantano?: boolean;
  tiles: RegraTile[];
}

export interface ParametrosGeracao {
  seed: string;
  tamanho: TamanhoMapa;
  formato: FormatoIlha;
  nivelMar: number;         // Padrão 0.20 (faixa 0.10 – 0.36)
  escalaRuido: number;      // Padrão 1.0 (faixa 0.5 – 2.2)
  tamanhoPlanicies: number; // Padrão 0.35 (0 = elevação suave, 1 = grandes planícies, mesas e montanhas altas)
  numRios: number;          // Padrão 7 (faixa 3 – 12)
  direcaoVento: number;     // Graus 0 – 360 (0 = leste, 90 = sul, etc.)
  temperaturaGlobal: number; // Deslocamento -0.30 a +0.30
  umidadeGlobal: number;     // Deslocamento -0.30 a +0.30
}

export const PARAMETROS_PADRAO: ParametrosGeracao = {
  seed: 'tropico-415',
  tamanho: 256,
  formato: 'unica',
  nivelMar: 0.20,
  escalaRuido: 1.0,
  tamanhoPlanicies: 0.35,
  numRios: 7,
  direcaoVento: 40,
  temperaturaGlobal: 0.0,
  umidadeGlobal: 0.0,
};

/** Limiares padrão de altitude (deslocados dinamicamente pelo slider nível do mar). */
export const LIMIARES_ALTITUDE = {
  marProfundo: 0.05,
  mar: 0.15,
  aguaRasa: 0.20,
  praia: 0.24,
  planicie: 0.45,
  colinas: 0.65,
} as const;

export const TAMANHO_CHUNK = 32;
export const DEGRAUS_TERRENO = 14;
export const ALTURA_DEGRAU = 0.68;
export const ALTURA_AGUA_MAR = 0.0;
/** Temperatura máxima normalizada (40%) em que neve e gelo podem ocorrer. */
export const TEMP_MAX_NEVE = 0.40;
/** Elevação máxima (em unidades de mundo) codificada no canal A de metaShaderRgba. */
export const ELEV_MAX_META = 18.0;

export interface PerfilRelevo {
  degraus: number;
  alturaDegrau: number;
  expoente: number;
}

/**
 * Calcula a quantização vertical em função de `tamanhoPlanicies` (0..1):
 * - 0.0: elevação suave e contínua (20 degraus baixos de 0.42 u)
 * - 0.35: equilíbrio padrão (14 degraus de 0.68 u)
 * - 1.0: grandes planícies, mesas planas e montanhas altas (10 patamares altos de 1.58 u)
 */
export function obterPerfilRelevo(tamanhoPlanicies = PARAMETROS_PADRAO.tamanhoPlanicies): PerfilRelevo {
  const p = Math.max(0, Math.min(1, tamanhoPlanicies));
  if (p <= 0.35) {
    const u = p / 0.35;
    return {
      degraus: Math.round(20 + (DEGRAUS_TERRENO - 20) * u),
      alturaDegrau: 0.42 + (ALTURA_DEGRAU - 0.42) * u,
      expoente: 1.04 + (1.38 - 1.04) * u,
    };
  }
  const u = (p - 0.35) / 0.65;
  return {
    degraus: Math.round(DEGRAUS_TERRENO + (10 - DEGRAUS_TERRENO) * u),
    alturaDegrau: ALTURA_DEGRAU + (1.58 - ALTURA_DEGRAU) * u,
    expoente: 1.38 + (1.18 - 1.38) * u,
  };
}

/** Retorna o degrau discreto de altitude (fonte única para terreno 3D e traçado de rios). */
export function calcularDegrauAltitude(
  altitude: number,
  nivelMar: number,
  tamanhoPlanicies = PARAMETROS_PADRAO.tamanhoPlanicies,
): number {
  const rel = altitude - nivelMar;
  if (rel <= 0) return -1;
  const { degraus, expoente } = obterPerfilRelevo(tamanhoPlanicies);
  const norm = Math.min(1, rel / Math.max(0.15, 1 - nivelMar));
  const curva = Math.pow(norm, expoente);
  return Math.min(degraus - 1, Math.floor(curva * degraus));
}

/** Quantiza a altitude normalizada [0, 1] em altura de mundo 3D (unidades). */
export function calcularElevacaoMundo(
  altitude: number,
  nivelMar: number,
  microAlturaTile = 0,
  tamanhoPlanicies = PARAMETROS_PADRAO.tamanhoPlanicies,
): number {
  const rel = altitude - nivelMar;
  if (rel <= 0) {
    // Fundo do mar suave sob a superfície da água (para gradiente de profundidade e recifes)
    const t = Math.max(-1, rel / Math.max(0.08, nivelMar));
    return -0.22 + t * 3.1 + microAlturaTile * 0.08;
  }
  const { alturaDegrau } = obterPerfilRelevo(tamanhoPlanicies);
  const degrau = calcularDegrauAltitude(altitude, nivelMar, tamanhoPlanicies);
  return 0.16 + degrau * alturaDegrau + microAlturaTile * 0.08;
}

export interface BufferChunkTerreno {
  cx: number;
  cz: number;
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  minY: number;
  maxY: number;
}

export interface BufferChunkAgua {
  cx: number;
  cz: number;
  positions: Float32Array;
  tipos: Float32Array;
  profundidades: Float32Array;
  fluxos: Float32Array;
  espumas: Float32Array;
  indices: Uint32Array;
  minY: number;
  maxY: number;
}

export interface LotePropInstancias {
  tipo: TipoProp;
  quantidade: number;
  /** [x, y, z, escala, rotY, r, g, b, vento] por instância (stride = 9). */
  dados: Float32Array;
}

export interface EstatisticasMapa {
  porBioma: Record<string, { total: number; tiposDistintos: number; definidos: number }>;
  porTile: Record<string, number>;
  porBiomaETile: Record<string, Record<string, number>>;
  aguaTotal: number;
  terraTotal: number;
  tempoMs: number;
}

export interface ResultadoGeracaoWorker {
  tamanho: number;
  parametros: ParametrosGeracao;
  altitude: Float32Array;
  elevacao: Float32Array;
  inclinacao: Float32Array;
  temperatura: Float32Array;
  umidade: Float32Array;
  bioma: Uint8Array;
  vegetacaoPot: Float32Array;
  fertilidade: Float32Array;
  vegetacao: Float32Array;
  pedregosidade: Float32Array;
  fluxo: Float32Array;
  tipoAgua: Uint8Array;
  tile: Uint16Array;
  minimapRgba: Uint8ClampedArray;
  /** Textura auxiliar (R=bioma|128*neve, G=temperatura, B=pantano, A=0 água ou 1..255 elevação). */
  metaShaderRgba: Uint8Array;
  chunksTerreno: BufferChunkTerreno[];
  chunksAgua: BufferChunkAgua[];
  lotesProps: LotePropInstancias[];
  estatisticas: EstatisticasMapa;
  centroIlha: [number, number];
}

export interface InfoTileInspecionado {
  x: number;
  y: number;
  tileId: string;
  tileNome: string;
  tileCor: string;
  andavel: boolean;
  ehAgua: boolean;
  biomaId: string;
  biomaNome: string;
  biomaCor: string;
  altitude: number;
  inclinacao: number;
  temperatura: number;
  umidade: number;
  vegetacao: number;
  fertilidade: number;
  pedregosidade: number;
  fluxo: number;
}

export interface MensagemParaWorker {
  tipo: 'gerar';
  idRequisicao: number;
  parametros: ParametrosGeracao;
}

export type MensagemDoWorker =
  | {
      tipo: 'progresso';
      idRequisicao: number;
      fracao: number;
      etapa: string;
    }
  | {
      tipo: 'concluido';
      idRequisicao: number;
      resultado: ResultadoGeracaoWorker;
    }
  | {
      tipo: 'erro';
      idRequisicao: number;
      mensagem: string;
    };
