/**
 * Componente raiz do Arquipélago: integra o container isolado do canvas WebGL,
 * o ciclo de vida do Web Worker de geração, o modo de preparação/bloqueio da ilha
 * e o loop completo do jogo de sobrevivência de náufrago.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { preencherMapaCoresModo } from './gen/paletasDebug';
import { ESTRUTURAS, LISTA_RECEITAS, RECURSOS } from './jogo/dadosJogo';
import { gerarMundoJogo } from './jogo/gerarMundoJogo';
import {
  VERSAO_SAVE,
  abrirPoi,
  acionarChamadaTorre,
  aplicarReservaAcessoNoTrajeto,
  aplicarRiscoPasso,
  arredondarEnergia,
  autoConstruirAcessoNoPasso,
  avancarTempoMinutos,
  buscarCanibalAlvo,
  buscarEstruturasProximas,
  buscarPoisInteragiveis,
  buscarTriboParaSaquear,
  calcularCaminhoAStar,
  calcularCustoPasso,
  calcularPosicaoPatrulhaHelicoptero,
  calcularZonasChuva,
  carregarSave,
  coletarComunicadorAviao,
  coletarEstoqueEstrutura,
  coletarRecurso,
  coletarSuprimentosTribo,
  concluirExtracaoResgate,
  construirEstrutura,
  consumirRecurso,
  criarEstadoInicial,
  descartarDoSlot,
  descansar,
  desmontarBarraca,
  enfrentarCanibal,
  fabricarFerramenta,
  horasRestantesPeriodoChuva,
  iniciarExtracaoHelicoptero,
  limparSave,
  listarColetasNoEntorno,
  moverOuMesclarSlot,
  navegarJangadaNoPasso,
  organizarSlots,
  podeCaminharEntre,
  podeColocarEstrutura,
  prepararReceita,
  produzirEstruturaAcesso,
  resumirTrajeto,
  revelarPoisProximos,
  salvarPartida,
  zonaChuvaNoPonto,
} from './jogo/logicaJogo';
import {
  MINUTOS_POR_PASSO,
  type AbaMochila,
  type AvisoJogo,
  type CoordTile,
  type EstadoSobrevivencia,
  type FaseJogo,
  type IdEstrutura,
  type IdFerramenta,
  type IdRecurso,
  type MundoJogoGerado,
  type OpcaoColeta,
  type PassoCaminho,
  type ResumoTrajeto,
  type SavePartida,
  type TipoCustoPasso,
} from './jogo/tiposJogo';
import { EngineIlha } from './render/engine';
import {
  ModoVisualizacao,
  PARAMETROS_PADRAO,
  type EstatisticasMapa,
  type InfoTileInspecionado,
  type MensagemDoWorker,
  type MensagemParaWorker,
  type ParametrosGeracao,
  type QualidadeGrafica,
  type ResultadoGeracaoWorker,
} from './tipos';
import { BarraModos } from './ui/BarraModos';
import { BarraProgresso } from './ui/BarraProgresso';
import { HudSobrevivencia } from './ui/HudSobrevivencia';
import { InspetorTile } from './ui/InspetorTile';
import { Minimapa, type HandleMinimapa, type MarcadoresMinimapa } from './ui/Minimapa';
import { ModalFimJogo } from './ui/ModalFimJogo';
import { PainelControle } from './ui/PainelControle';
import { PainelMochila } from './ui/PainelMochila';

const PREFIXOS_SEED = [
  'arquipelago',
  'atol',
  'basalto',
  'bruma',
  'coral',
  'cume',
  'duna',
  'esmeralda',
  'fiorde',
  'laguna',
  'mare',
  'moncao',
  'neblina',
  'peninsula',
  'serra',
  'tropico',
];

const TECLAS_MOVIMENTO = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
]);

function gerarNovaSeed(): string {
  const pref = PREFIXOS_SEED[Math.floor(Math.random() * PREFIXOS_SEED.length)];
  const num = Math.floor(100 + Math.random() * 900);
  return `${pref}-${num}`;
}

function parametrosIguais(a: ParametrosGeracao, b: ParametrosGeracao): boolean {
  return (
    a.seed === b.seed &&
    a.tamanho === b.tamanho &&
    a.formato === b.formato &&
    a.nivelMar === b.nivelMar &&
    a.escalaRuido === b.escalaRuido &&
    a.tamanhoPlanicies === b.tamanhoPlanicies &&
    a.numRios === b.numRios &&
    a.direcaoVento === b.direcaoVento &&
    a.temperaturaGlobal === b.temperaturaGlobal &&
    a.umidadeGlobal === b.umidadeGlobal
  );
}

function elementoEhCampoTexto(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT' ||
    target.isContentEditable
  );
}

function classificarTomAlerta(msg: string): AvisoJogo['tom'] {
  if (
    msg.includes('Fome zerada') ||
    msg.includes('Perigo mortal') ||
    msg.includes('atacou você') ||
    msg.includes('acertou você') ||
    msg.includes('contra-atacou') ||
    msg.includes('sucumbiu') ||
    msg.includes('Perigo: um guerreiro canibal') ||
    msg.includes('Chuva fria')
  ) {
    return 'perigo';
  }
  if (
    msg.includes('48 horas completas') ||
    msg.includes('helicóptero de resgate chegou') ||
    msg.includes('Guerreiro canibal derrotado')
  ) {
    return 'sucesso';
  }
  return 'alerta';
}

function corrigirEstadoSave(
  estado: EstadoSobrevivencia,
  mapa: ResultadoGeracaoWorker,
  mundo: MundoJogoGerado,
): EstadoSobrevivencia {
  const comFauna =
    estado.fauna && estado.fauna.length > 0
      ? estado
      : { ...estado, fauna: mundo.fauna.map((f) => ({ ...f })) };
  const comTribos =
    comFauna.tribos && comFauna.tribos.length > 0
      ? comFauna
      : {
          ...comFauna,
          tribos: (mundo.tribos ?? []).map((t) => ({
            ...t,
            centro: { ...t.centro },
            fogueira: { ...t.fogueira },
            cabanas: t.cabanas.map((c) => ({ ...c })),
            totens: t.totens.map((tt) => ({ ...tt })),
          })),
          canibais: (mundo.canibais ?? []).map((c) => ({ ...c, casa: { ...c.casa } })),
        };
  const tam = mapa.tamanho;
  const ax = Math.max(0, Math.min(tam - 1, comTribos.missao.aviao.x));
  const ay = Math.max(0, Math.min(tam - 1, comTribos.missao.aviao.y));
  const tx = Math.max(0, Math.min(tam - 1, comTribos.missao.torre.x));
  const ty = Math.max(0, Math.min(tam - 1, comTribos.missao.torre.y));
  const aviaoNaAgua = mapa.tipoAgua[ay * tam + ax] !== 0;
  const torreNaAgua = mapa.tipoAgua[ty * tam + tx] !== 0;
  if (!aviaoNaAgua && !torreNaAgua) return comTribos;
  return {
    ...comTribos,
    missao: {
      ...comTribos.missao,
      aviao: aviaoNaAgua ? mundo.aviao : comTribos.missao.aviao,
      rotacaoAviao: aviaoNaAgua ? mundo.rotacaoAviao : comTribos.missao.rotacaoAviao,
      torre: torreNaAgua ? mundo.torre : comTribos.missao.torre,
    },
  };
}

function calcularTilesAlcance(
  mapa: ResultadoGeracaoWorker,
  estado: EstadoSobrevivencia,
  tipo: IdEstrutura,
): CoordTile[] {
  const lista: CoordTile[] = [];
  for (let dy = -2; dy <= 2; dy++) {
    for (let dx = -2; dx <= 2; dx++) {
      const x = estado.jogador.x + dx;
      const y = estado.jogador.y + dy;
      if (podeColocarEstrutura(mapa, estado, tipo, x, y).valido) {
        lista.push({ x, y });
      }
    }
  }
  return lista;
}

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<EngineIlha | null>(null);
  const workerRef = useRef<Worker | null>(null);
  const minimapRef = useRef<HandleMinimapa | null>(null);
  const mapaRef = useRef<ResultadoGeracaoWorker | null>(null);
  const reqIdRef = useRef(0);
  const debounceRef = useRef<number | null>(null);
  const tamanhoAnteriorRef = useRef<number>(PARAMETROS_PADRAO.tamanho);
  const formatoAnteriorRef = useRef<string>(PARAMETROS_PADRAO.formato);
  const seedAnteriorRef = useRef<string>(PARAMETROS_PADRAO.seed);
  const jaCarregouRef = useRef(false);
  const modoRef = useRef<ModoVisualizacao>(ModoVisualizacao.TilesFinais);
  const telemetriaRef = useRef<HTMLDivElement | null>(null);

  // Refs de sobrevivência para acesso síncrono dentro de callbacks WebGL e intervalos
  const faseRef = useRef<FaseJogo>('preparacao');
  const mundoPrepRef = useRef<MundoJogoGerado | null>(null);
  const estadoJogoRef = useRef<EstadoSobrevivencia | null>(null);
  const construindoRef = useRef<IdEstrutura | null>(null);
  const usandoItemEstruturaRef = useRef(false);
  const savePendenteRef = useRef<SavePartida | null>(null);
  const caminhoFilaRef = useRef<PassoCaminho[]>([]);
  const proximoPassoMsRef = useRef(0);
  const teclasMovRef = useRef<Set<string>>(new Set());
  const avisoSeqRef = useRef(0);
  const avisoTimerRef = useRef<number | null>(null);
  const ultimoAvisoExaustoRef = useRef(0);

  const onHoverTileRef = useRef<(info: InfoTileInspecionado | null) => void>(() => {});
  const onCliqueTileRef = useRef<(info: InfoTileInspecionado | null) => void>(() => {});
  const onDetectarHeliRef = useRef<(pos: { x: number; y: number; rotacao: number }) => void>(() => {});
  const onExtracaoConcluidaRef = useRef<() => void>(() => {});

  // Estado do gerador (modo preparação)
  const [painelAberto, setPainelAberto] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true,
  );
  const [parametros, setParametros] = useState<ParametrosGeracao>(PARAMETROS_PADRAO);
  const parametrosRef = useRef<ParametrosGeracao>(PARAMETROS_PADRAO);
  parametrosRef.current = parametros;

  const [modo, setModo] = useState<ModoVisualizacao>(ModoVisualizacao.TilesFinais);
  const [qualidade, setQualidade] = useState<QualidadeGrafica>('media');
  const [hora, setHora] = useState(10.5);
  const [cicloAutomatico, setCicloAutomatico] = useState(false);
  const [edgeScrolling, setEdgeScrolling] = useState(false);
  const [mostrarTelemetria, setMostrarTelemetria] = useState(false);

  const [progresso, setProgresso] = useState({ visivel: true, fracao: 0.05, etapa: 'Iniciando gerador...' });
  const [erroWorker, setErroWorker] = useState<string | null>(null);
  const [contextoPerdido, setContextoPerdido] = useState(false);

  const [estatisticas, setEstatisticas] = useState<EstatisticasMapa | null>(null);
  const [minimapDados, setMinimapDados] = useState<{ rgba: Uint8ClampedArray; tamanho: number } | null>(null);
  const [hoverInfo, setHoverInfo] = useState<InfoTileInspecionado | null>(null);
  const [fixoInfo, setFixoInfo] = useState<InfoTileInspecionado | null>(null);

  // Estado do jogo de sobrevivência
  const [fase, setFase] = useState<FaseJogo>('preparacao');
  const [mundoPrep, setMundoPrep] = useState<MundoJogoGerado | null>(null);
  const [estadoJogo, setEstadoJogo] = useState<EstadoSobrevivencia | null>(null);
  const [abaMochila, setAbaMochila] = useState<AbaMochila | null>('inventario');
  const [slotSelecionado, setSlotSelecionado] = useState<number | null>(null);
  const [mostrarTrajetoria, setMostrarTrajetoria] = useState(false);
  const [construindo, setConstruindo] = useState<IdEstrutura | null>(null);
  const [trajetoHover, setTrajetoHover] = useState<ResumoTrajeto | null>(null);
  const [aviso, setAviso] = useState<AvisoJogo | null>(null);
  const [mostrarModosDebug, setMostrarModosDebug] = useState(false);
  const [heliPatrulhaSec, setHeliPatrulhaSec] = useState(0);
  const [saveDisponivel, setSaveDisponivel] = useState<SavePartida | null>(() =>
    typeof window !== 'undefined' ? carregarSave() : null,
  );

  // Limpa seleção de slot se esvaziar ou sair dos limites
  useEffect(() => {
    if (slotSelecionado !== null && (!estadoJogo || !estadoJogo.slots[slotSelecionado])) {
      setSlotSelecionado(null);
    }
  }, [estadoJogo, slotSelecionado]);

  // Mantém a trajetória verde nos tiles 3D sincronizada com o botão do minimapa
  useEffect(() => {
    engineRef.current?.definirTrajetoriaJogador(
      estadoJogo?.trajetoriaJogador ?? [],
      fase !== 'preparacao' && mostrarTrajetoria,
    );
  }, [estadoJogo?.trajetoriaJogador, fase, mostrarTrajetoria]);

  const mostrarAviso = useCallback((texto: string, tom: AvisoJogo['tom'] = 'neutro') => {
    const id = ++avisoSeqRef.current;
    setAviso({ id, texto, tom });
    if (avisoTimerRef.current !== null) window.clearTimeout(avisoTimerRef.current);
    const duracao = tom === 'perigo' ? 5600 : tom === 'alerta' ? 4600 : 3800;
    avisoTimerRef.current = window.setTimeout(() => {
      setAviso((atual) => (atual?.id === id ? null : atual));
    }, duracao);
  }, []);

  const notificarComAlertas = useCallback(
    (textoBase: string, tomBase: AvisoJogo['tom'], alertas?: string[]) => {
      if (alertas && alertas.length > 0) {
        const ultimo = alertas[alertas.length - 1];
        mostrarAviso(ultimo, classificarTomAlerta(ultimo));
        return;
      }
      mostrarAviso(textoBase, tomBase);
    },
    [mostrarAviso],
  );

  const mudarModo = useCallback((novoModo: ModoVisualizacao) => {
    modoRef.current = novoModo;
    setModo(novoModo);
    engineRef.current?.definirModo(novoModo);
    const m = mapaRef.current;
    if (m) {
      const rgba = new Uint8ClampedArray(m.tamanho * m.tamanho * 4);
      const modoMini =
        novoModo === ModoVisualizacao.TilesFinais ? ModoVisualizacao.Biomas : novoModo;
      preencherMapaCoresModo(m, modoMini, rgba);
      setMinimapDados({ rgba, tamanho: m.tamanho });
    }
  }, []);

  const dispararGeracao = useCallback((params: ParametrosGeracao, permitirInterno = false) => {
    if (faseRef.current !== 'preparacao' && !permitirInterno) return;
    const worker = workerRef.current;
    if (!worker) return;
    const id = ++reqIdRef.current;
    setErroWorker(null);
    setProgresso({ visivel: true, fracao: 0.04, etapa: 'Preparando parâmetros...' });
    const msg: MensagemParaWorker = { tipo: 'gerar', idRequisicao: id, parametros: params };
    worker.postMessage(msg);
  }, []);

  const aplicarEstadoJogo = useCallback(
    (prox: EstadoSobrevivencia, venceuAgora = false) => {
      estadoJogoRef.current = prox;
      setEstadoJogo(prox);
      const engine = engineRef.current;
      if (engine) {
        engine.definirHora(prox.horaDia);
        engine.sincronizarEntidades(
          true,
          prox.jogador,
          prox.barco,
          prox.rotacaoBarco,
          prox.pois,
          prox.estruturas,
          prox.ferimento,
          prox.ferimentosRegioes,
          prox.missao,
        );
        engine.sincronizarFauna(prox.fauna, prox.esgotados, prox.horaTotal);
        engine.sincronizarPropsEsgotados(prox.esgotados);
        engine.sincronizarTribos(prox.tribos ?? [], prox.canibais ?? []);
        if (mapaRef.current) {
          engine.definirZonasChuva(calcularZonasChuva(mapaRef.current, prox.horaTotal));
        }
      }

      if (prox.morto) {
        caminhoFilaRef.current = [];
        teclasMovRef.current.clear();
        engine?.definirPreviewCaminho([]);
        engine?.definirPreviewConstrucao(null, false, []);
        construindoRef.current = null;
        setConstruindo(null);
        setTrajetoHover(null);
        setAbaMochila('inventario');
        faseRef.current = 'derrota';
        setFase('derrota');
      } else if (venceuAgora) {
        caminhoFilaRef.current = [];
        teclasMovRef.current.clear();
        engine?.definirPreviewCaminho([]);
        setTrajetoHover(null);
        faseRef.current = 'vitoria';
        setFase('vitoria');
      }
    },
    [],
  );

  const entrarNoJogo = useCallback(
    (estado: EstadoSobrevivencia, msgInicial?: string) => {
      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      // Invalida qualquer geração pendente: a ilha fica bloqueada para a partida
      reqIdRef.current++;
      caminhoFilaRef.current = [];
      teclasMovRef.current.clear();
      construindoRef.current = null;
      usandoItemEstruturaRef.current = false;
      setConstruindo(null);
      setTrajetoHover(null);
      setAbaMochila('inventario');
      setSlotSelecionado(null);
      setMostrarTrajetoria(false);
      setMostrarModosDebug(false);
      setFixoInfo(null);
      setHoverInfo(null);

      if (modoRef.current !== ModoVisualizacao.TilesFinais) {
        mudarModo(ModoVisualizacao.TilesFinais);
      }

      const proximaFase: FaseJogo = estado.morto ? 'derrota' : 'jogando';
      faseRef.current = proximaFase;
      setFase(proximaFase);
      estadoJogoRef.current = estado;
      setEstadoJogo(estado);

      const engine = engineRef.current;
      if (engine) {
        engine.definirModoJogo(true);
        engine.definirCicloAutomatico(false);
        engine.definirHora(estado.horaDia);
        engine.definirMargemEsquerda(window.innerWidth >= 1024 ? 260 : 0);
        engine.definirPreviewCaminho([]);
        engine.definirPreviewConstrucao(null, false, []);
        engine.sincronizarEntidades(
          true,
          estado.jogador,
          estado.barco,
          estado.rotacaoBarco,
          estado.pois,
          estado.estruturas,
          estado.ferimento,
          estado.ferimentosRegioes,
          estado.missao,
        );
        engine.sincronizarFauna(estado.fauna, estado.esgotados, estado.horaTotal);
        engine.sincronizarPropsEsgotados(estado.esgotados);
        engine.sincronizarTribos(estado.tribos ?? [], estado.canibais ?? []);
        if (mapaRef.current) {
          engine.definirZonasChuva(calcularZonasChuva(mapaRef.current, estado.horaTotal));
        }
        engine.cameraCtrl.onCentralizarCustom = () => {
          const est = estadoJogoRef.current;
          if (est) {
            engine.cameraCtrl.irParaTile(est.jogador.x, est.jogador.y, false, 4.6);
          } else if (mundoPrepRef.current) {
            const sp = mundoPrepRef.current.spawn;
            engine.cameraCtrl.irParaTile(sp.x, sp.y, false, 4.6);
          }
        };
        engine.cameraCtrl.irParaTile(estado.jogador.x, estado.jogador.y, false, 4.6);
      }

      if (msgInicial) {
        mostrarAviso(msgInicial, 'neutro');
      }
    },
    [mostrarAviso, mudarModo],
  );

  // Inicializa o motor Three.js e o Web Worker uma única vez
  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const engine = new EngineIlha(container, {
      onHoverTile: (info) => onHoverTileRef.current(info),
      onCliqueTile: (info) => onCliqueTileRef.current(info),
      onTelemetria: (fps, cx, cy, zoom) => {
        const el = telemetriaRef.current;
        if (el) {
          const zTxt = zoom >= 10 ? zoom.toFixed(1) : zoom.toFixed(2);
          el.textContent = `${fps} FPS · X ${cx} · Y ${cy} · ${zTxt}×`;
        }
      },
      onCantosMinimap: (cantos) => {
        minimapRef.current?.atualizarCantos(cantos);
      },
      onContextoPerdido: (perdido) => setContextoPerdido(perdido),
      onHoraAuto: (h) => setHora(h),
    });
    engine.definirCallbacksResgate({
      onDetectarJogadorHelicoptero: (pos) => onDetectarHeliRef.current(pos),
      onExtracaoConcluida: () => onExtracaoConcluidaRef.current(),
    });
    engine.definirMargemEsquerda(window.innerWidth >= 1024 ? 308 : 0);
    engine.cameraCtrl.onCentralizarCustom = () => {
      if (faseRef.current !== 'preparacao' && estadoJogoRef.current) {
        const est = estadoJogoRef.current;
        engine.cameraCtrl.irParaTile(est.jogador.x, est.jogador.y, false, 4.6);
      } else if (mundoPrepRef.current) {
        const sp = mundoPrepRef.current.spawn;
        engine.cameraCtrl.irParaTile(sp.x, sp.y, false, 4.6);
      }
    };
    engineRef.current = engine;

    const worker = new Worker(new URL('./gen/worker.ts', import.meta.url), { type: 'module' });
    workerRef.current = worker;

    worker.onmessage = (ev: MessageEvent<MensagemDoWorker>) => {
      const msg = ev.data;
      if (msg.idRequisicao !== reqIdRef.current) return;

      if (msg.tipo === 'progresso') {
        setProgresso({ visivel: true, fracao: msg.fracao, etapa: msg.etapa });
        return;
      }

      if (msg.tipo === 'erro') {
        savePendenteRef.current = null;
        setErroWorker(msg.mensagem);
        setProgresso((p) => ({ ...p, visivel: false }));
        return;
      }

      if (msg.tipo === 'concluido') {
        // Nunca sobrescreve a ilha durante uma partida em andamento
        if (faseRef.current !== 'preparacao' && !savePendenteRef.current) return;

        const res = msg.resultado;
        mapaRef.current = res;

        const mudouEstrutura =
          res.tamanho !== tamanhoAnteriorRef.current ||
          res.parametros.formato !== formatoAnteriorRef.current ||
          res.parametros.seed !== seedAnteriorRef.current ||
          !jaCarregouRef.current;
        jaCarregouRef.current = true;
        tamanhoAnteriorRef.current = res.tamanho;
        formatoAnteriorRef.current = res.parametros.formato;
        seedAnteriorRef.current = res.parametros.seed;

        engine.carregarMapa(res, mudouEstrutura);
        setEstatisticas(res.estatisticas);
        setFixoInfo(null);
        setHoverInfo(null);

        const mundo = gerarMundoJogo(res);
        mundoPrepRef.current = mundo;
        setMundoPrep(mundo);

        // Atualiza minimapa (no modo Biomas ou no modo de depuração ativo)
        const rgba = new Uint8ClampedArray(res.tamanho * res.tamanho * 4);
        const modoMini =
          modoRef.current === ModoVisualizacao.TilesFinais
            ? ModoVisualizacao.Biomas
            : modoRef.current;
        preencherMapaCoresModo(res, modoMini, rgba);
        setMinimapDados({ rgba, tamanho: res.tamanho });
        setProgresso({ visivel: false, fracao: 1, etapa: '' });

        const savePend = savePendenteRef.current;
        if (savePend && parametrosIguais(savePend.parametros, res.parametros)) {
          savePendenteRef.current = null;
          entrarNoJogo(corrigirEstadoSave(savePend.estado, res, mundo), 'Partida retomada.');
          return;
        }
        savePendenteRef.current = null;

        // Exibe barco naufragado, torre, avião acidentado, fauna, tribos e chuva inicial ainda na preparação
        engine.sincronizarEntidades(
          false,
          mundo.spawn,
          mundo.barco,
          mundo.rotacaoBarco,
          mundo.pois,
          [],
          0,
          undefined,
          null,
          { torre: mundo.torre, aviao: mundo.aviao, rotacaoAviao: mundo.rotacaoAviao },
        );
        engine.sincronizarFauna(mundo.fauna, {}, 0);
        engine.sincronizarPropsEsgotados({});
        engine.sincronizarTribos(mundo.tribos, mundo.canibais);
        engine.definirZonasChuva(calcularZonasChuva(res, 0));
      }
    };

    worker.onerror = (err) => {
      savePendenteRef.current = null;
      setErroWorker(err.message || 'Falha no Web Worker de geração.');
      setProgresso((p) => ({ ...p, visivel: false }));
    };

    dispararGeracao(PARAMETROS_PADRAO);

    return () => {
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
      if (avisoTimerRef.current !== null) window.clearTimeout(avisoTimerRef.current);
      worker.terminate();
      workerRef.current = null;
      engine.dispose();
      engineRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const largo = window.innerWidth >= 1024;
    const margem = !largo ? 0 : fase === 'preparacao' ? (painelAberto ? 308 : 0) : 260;
    engineRef.current?.definirMargemEsquerda(margem);
  }, [fase, painelAberto]);

  // Atualiza previews de hover (caminho ou posicionamento de estrutura)
  const atualizarPreviewHover = useCallback((info: InfoTileInspecionado | null) => {
    const engine = engineRef.current;
    const mapa = mapaRef.current;
    const estado = estadoJogoRef.current;
    if (!engine || !mapa || !estado || faseRef.current !== 'jogando') return;

    const tipoConst = construindoRef.current;
    if (tipoConst) {
      const alcance = calcularTilesAlcance(mapa, estado, tipoConst);
      if (info) {
        const check = podeColocarEstrutura(mapa, estado, tipoConst, info.x, info.y);
        engine.definirPreviewConstrucao({ x: info.x, y: info.y }, check.valido, alcance);
      } else {
        engine.definirPreviewConstrucao(null, false, alcance);
      }
      engine.definirPreviewCaminho([]);
      setTrajetoHover(null);
      return;
    }

    if (caminhoFilaRef.current.length > 0) return;
    if (!info || (info.x === estado.jogador.x && info.y === estado.jogador.y)) {
      engine.definirPreviewCaminho([]);
      setTrajetoHover(null);
      return;
    }
    const caminhoBruto = calcularCaminhoAStar(
      mapa,
      estado.jogador,
      { x: info.x, y: info.y },
      estado.estruturas,
      estado.ferramentas,
      96,
      estado.esgotados,
    );
    const caminho = aplicarReservaAcessoNoTrajeto(caminhoBruto, mapa, estado);
    engine.definirPreviewCaminho(caminho);
    setTrajetoHover(resumirTrajeto(caminho, estado.energia));
  }, []);

  onHoverTileRef.current = (info) => {
    setHoverInfo(info);
    if (faseRef.current === 'jogando') {
      atualizarPreviewHover(info);
    }
  };

  onDetectarHeliRef.current = (pos) => {
    if (faseRef.current !== 'jogando') return;
    const atual = estadoJogoRef.current;
    if (!atual || atual.morto || atual.venceu) return;
    if (atual.missao.etapa !== 4 || atual.missao.helicoptero.emExtracao) return;
    const prox = iniciarExtracaoHelicoptero(atual, pos);
    if (prox !== atual) {
      caminhoFilaRef.current = [];
      teclasMovRef.current.clear();
      engineRef.current?.definirPreviewCaminho([]);
      mostrarAviso('Helicóptero detectou você! Iniciando extração de resgate...', 'sucesso');
      aplicarEstadoJogo(prox);
      engineRef.current?.cameraCtrl.irParaTile(prox.jogador.x, prox.jogador.y, false);
    }
  };

  onExtracaoConcluidaRef.current = () => {
    const atual = estadoJogoRef.current;
    if (!atual || atual.morto || atual.venceu) return;
    const prox = concluirExtracaoResgate(atual);
    mostrarAviso('Extração concluída com sucesso!', 'sucesso');
    aplicarEstadoJogo(prox, true);
  };

  onCliqueTileRef.current = (info) => {
    if (faseRef.current === 'preparacao') {
      setFixoInfo(info);
      return;
    }
    if (faseRef.current !== 'jogando' || !info) return;
    const mapa = mapaRef.current;
    const estado = estadoJogoRef.current;
    if (!mapa || !estado || estado.morto || estado.missao.helicoptero.emExtracao) return;

    const tipoConst = construindoRef.current;
    if (tipoConst) {
      const res = construirEstrutura(
        estado,
        mapa,
        tipoConst,
        info.x,
        info.y,
        usandoItemEstruturaRef.current,
      );
      if (res.ok) {
        construindoRef.current = null;
        usandoItemEstruturaRef.current = false;
        setConstruindo(null);
        caminhoFilaRef.current = [];
        engineRef.current?.definirPreviewCaminho([]);
        engineRef.current?.definirPreviewConstrucao(null, false, []);
        engineRef.current?.iniciarAnimacaoAcao('fabricar', { x: info.x, y: info.y }, 1.0);
        notificarComAlertas(res.mensagem, 'sucesso', res.mensagensAlerta);
        aplicarEstadoJogo(res.estado, Boolean(res.venceuAgora));
      } else {
        mostrarAviso(res.mensagem, 'alerta');
      }
      return;
    }

    // Clique direto no avião acidentado ou torre de sinalização quando próximo
    const missao = estado.missao;
    if (
      !missao.comunicadorColetado &&
      Math.max(Math.abs(info.x - missao.aviao.x), Math.abs(info.y - missao.aviao.y)) <= 1 &&
      Math.max(Math.abs(estado.jogador.x - missao.aviao.x), Math.abs(estado.jogador.y - missao.aviao.y)) <= 2
    ) {
      handleColetarComunicador();
      return;
    }
    if (
      missao.comunicadorColetado &&
      missao.etapa === 2 &&
      Math.max(Math.abs(info.x - missao.torre.x), Math.abs(info.y - missao.torre.y)) <= 1 &&
      Math.max(Math.abs(estado.jogador.x - missao.torre.x), Math.abs(estado.jogador.y - missao.torre.y)) <= 2
    ) {
      handleAcionarTorre();
      return;
    }

    // Clique direto em guerreiro canibal adjacente (ou até 2 tiles com arco) inicia combate
    const canibalClicado = (estado.canibais ?? []).find(
      (c) => !c.derrotado && c.vida > 0 && c.x === info.x && c.y === info.y,
    );
    if (canibalClicado) {
      const temArco =
        estado.ferramentas.includes('arco_simples') || estado.ferramentas.includes('arco_melhorado');
      const dCanibal = Math.max(
        Math.abs(canibalClicado.x - estado.jogador.x),
        Math.abs(canibalClicado.y - estado.jogador.y),
      );
      if (dCanibal <= (temArco ? 2 : 1)) {
        const res = enfrentarCanibal(estado, mapa, canibalClicado.id);
        notificarComAlertas(res.mensagem, res.ok ? 'sucesso' : 'alerta', res.mensagensAlerta);
        if (res.ok) {
          caminhoFilaRef.current = [];
          engineRef.current?.definirPreviewCaminho([]);
          engineRef.current?.iniciarAnimacaoAcao('coletar', { x: canibalClicado.x, y: canibalClicado.y }, 0.85);
          aplicarEstadoJogo(res.estado);
        }
        return;
      }
    }

    // Clique direto na fogueira tribal quando próximo coleta suprimentos da aldeia
    const triboClicada = (estado.tribos ?? []).find(
      (t) =>
        !t.suprimentosColetados &&
        Math.max(Math.abs(info.x - t.fogueira.x), Math.abs(info.y - t.fogueira.y)) <= 1 &&
        Math.max(Math.abs(estado.jogador.x - t.fogueira.x), Math.abs(estado.jogador.y - t.fogueira.y)) <= 2,
    );
    if (triboClicada) {
      const res = coletarSuprimentosTribo(estado, mapa, triboClicada.id);
      notificarComAlertas(res.mensagem, res.ok ? 'sucesso' : 'alerta', res.mensagensAlerta);
      if (res.ok) {
        caminhoFilaRef.current = [];
        engineRef.current?.definirPreviewCaminho([]);
        engineRef.current?.iniciarAnimacaoAcao('coletar', triboClicada.fogueira, 0.92);
        aplicarEstadoJogo(res.estado);
      }
      return;
    }

    // Clique direto em POI adjacente abre imediatamente
    const poiClicado = estado.pois.find((p) => !p.coletado && p.x === info.x && p.y === info.y);
    if (
      poiClicado &&
      Math.max(Math.abs(poiClicado.x - estado.jogador.x), Math.abs(poiClicado.y - estado.jogador.y)) <= 1
    ) {
      const res = abrirPoi(estado, mapa, poiClicado.id);
      notificarComAlertas(res.mensagem, res.ok ? 'sucesso' : 'alerta', res.mensagensAlerta);
      if (res.ok) {
        caminhoFilaRef.current = [];
        engineRef.current?.definirPreviewCaminho([]);
        engineRef.current?.iniciarAnimacaoAcao('coletar', { x: poiClicado.x, y: poiClicado.y }, 0.94);
        aplicarEstadoJogo(res.estado);
      }
      return;
    }

    if (info.x === estado.jogador.x && info.y === estado.jogador.y) return;

    const caminhoBruto = calcularCaminhoAStar(
      mapa,
      estado.jogador,
      { x: info.x, y: info.y },
      estado.estruturas,
      estado.ferramentas,
      96,
      estado.esgotados,
    );
    const caminho = aplicarReservaAcessoNoTrajeto(caminhoBruto, mapa, estado);
    if (caminho.length === 0) {
      caminhoFilaRef.current = [];
      engineRef.current?.definirPreviewCaminho([]);
      setTrajetoHover(null);
      mostrarAviso('Destino muito distante (máx. 96 passos) ou ocupado por estrutura.', 'neutro');
      return;
    }
    if (estado.energia + 1e-6 < caminho[0].custo) {
      mostrarAviso(
        `Energia insuficiente para este passo (precisa de ${caminho[0].custo}). Descanse para recuperar.`,
        'alerta',
      );
      return;
    }
    setTrajetoHover(null);
    caminhoFilaRef.current = caminho;
    engineRef.current?.definirPreviewCaminho(caminho);
  };

  // Mantém a grade de alcance de construção sincronizada quando o jogador se move ou escolhe estrutura
  useEffect(() => {
    const engine = engineRef.current;
    const mapa = mapaRef.current;
    if (!engine) return;
    if (fase !== 'jogando' || !construindo || !estadoJogo || !mapa) {
      engine.definirPreviewConstrucao(null, false, []);
      return;
    }
    const alcance = calcularTilesAlcance(mapa, estadoJogo, construindo);
    if (hoverInfo) {
      const check = podeColocarEstrutura(mapa, estadoJogo, construindo, hoverInfo.x, hoverInfo.y);
      engine.definirPreviewConstrucao({ x: hoverInfo.x, y: hoverInfo.y }, check.valido, alcance);
    } else {
      engine.definirPreviewConstrucao(null, false, alcance);
    }
  }, [construindo, estadoJogo, fase, hoverInfo]);

  // Movimento passo a passo: 1 plano (branco), 3 floresta (amarelo; 1 com facão), 5 subida (vermelho; 1 com escada)
  const tentarPasso = useCallback(
    (dx: number, dy: number): TipoCustoPasso | null => {
      if (faseRef.current !== 'jogando') return null;
      const mapa = mapaRef.current;
      const estado = estadoJogoRef.current;
      if (!mapa || !estado || estado.morto || estado.missao.helicoptero.emExtracao) return null;

      const destino: CoordTile = { x: estado.jogador.x + dx, y: estado.jogador.y + dy };
      if (!podeCaminharEntre(mapa, estado.jogador, destino, estado.estruturas)) {
        return null;
      }

      const auto = autoConstruirAcessoNoPasso(estado, mapa, estado.jogador, destino);
      const estadoComAcesso = auto.estado;
      const passo = calcularCustoPasso(
        mapa,
        estado.jogador,
        destino,
        estadoComAcesso.estruturas,
        estadoComAcesso.ferramentas,
        false,
        estadoComAcesso.esgotados,
      );
      if (estado.energia + 1e-6 < passo.custo) {
        caminhoFilaRef.current = [];
        engineRef.current?.definirPreviewCaminho([]);
        const agora = performance.now();
        if (agora - ultimoAvisoExaustoRef.current > 2400) {
          ultimoAvisoExaustoRef.current = agora;
          mostrarAviso(
            `Energia insuficiente para este passo (precisa de ${passo.custo}). Descanse para recuperar.`,
            'alerta',
          );
        }
        return null;
      }

      const duracaoMs =
        passo.tipo === 'perigo'
          ? 440
          : passo.tipo === 'subida'
            ? 430
            : passo.tipo === 'floresta'
              ? 360
              : 300;
      proximoPassoMsRef.current = performance.now() + duracaoMs;

      const estadoMovido = navegarJangadaNoPasso(estadoComAcesso, mapa, estado.jogador, destino);
      const trajAtual = estadoMovido.trajetoriaJogador ?? [estado.jogador];
      const ultPt = trajAtual[trajAtual.length - 1];
      const novaTrajetoria =
        ultPt && ultPt.x === destino.x && ultPt.y === destino.y
          ? trajAtual
          : trajAtual.length >= 1600
            ? [...trajAtual.slice(-1599), destino]
            : [...trajAtual, destino];

      const aposPasso: EstadoSobrevivencia = {
        ...estadoMovido,
        jogador: destino,
        energia: arredondarEnergia(estado.energia - passo.custo),
        trajetoriaJogador: novaTrajetoria,
        estatisticas: {
          ...estadoMovido.estatisticas,
          passos: estadoMovido.estatisticas.passos + 1,
        },
      };

      const risco = aplicarRiscoPasso(aposPasso, { ...passo, x: destino.x, y: destino.y });
      const rev = revelarPoisProximos(risco.estado);
      const resTempo = avancarTempoMinutos(rev.estado, mapa, MINUTOS_POR_PASSO);

      if (resTempo.atacadoPorPredador || resTempo.estado.morto) {
        caminhoFilaRef.current = [];
        engineRef.current?.definirPreviewCaminho([]);
      }

      if (risco.sofreuDano && risco.mensagem && !resTempo.atacadoPorPredador) {
        mostrarAviso(risco.mensagem, 'perigo');
      } else if (resTempo.mensagens.length > 0) {
        const ultimo = resTempo.mensagens[resTempo.mensagens.length - 1];
        mostrarAviso(ultimo, classificarTomAlerta(ultimo));
      } else if (auto.mensagem) {
        mostrarAviso(auto.mensagem, 'sucesso');
      } else if (rev.novosMarcos.length > 0) {
        mostrarAviso(rev.novosMarcos[0], 'sucesso');
      } else if (rev.novos.length === 1) {
        mostrarAviso(`Descoberto: ${rev.novos[0].nome}.`, 'sucesso');
      } else if (rev.novos.length > 1) {
        mostrarAviso(`${rev.novos.length} pontos de interesse descobertos.`, 'sucesso');
      }

      engineRef.current?.notificarPasso(passo.tipo);
      aplicarEstadoJogo(resTempo.estado);
      engineRef.current?.cameraCtrl.irParaTile(destino.x, destino.y, false);
      return passo.tipo;
    },
    [aplicarEstadoJogo, mostrarAviso],
  );

  // Caminhada contínua com cadência suave por terreno (300 ms plano, 360 ms floresta, 430 ms subida)
  useEffect(() => {
    if (fase !== 'jogando') return;
    const id = window.setInterval(() => {
      if (faseRef.current !== 'jogando') return;
      if (performance.now() < proximoPassoMsRef.current) return;

      if (caminhoFilaRef.current.length > 0) {
        const estado = estadoJogoRef.current;
        if (!estado) {
          caminhoFilaRef.current = [];
          return;
        }
        const prox = caminhoFilaRef.current[0];
        const tipoPasso = tentarPasso(prox.x - estado.jogador.x, prox.y - estado.jogador.y);
        if (tipoPasso) {
          caminhoFilaRef.current = caminhoFilaRef.current.slice(1);
          engineRef.current?.definirPreviewCaminho(caminhoFilaRef.current);
        } else {
          caminhoFilaRef.current = [];
          engineRef.current?.definirPreviewCaminho([]);
        }
        return;
      }

      const teclas = teclasMovRef.current;
      if (teclas.size === 0) return;
      let dxTela = 0;
      let dyTela = 0;
      if (teclas.has('KeyA') || teclas.has('ArrowLeft')) dxTela -= 1;
      if (teclas.has('KeyD') || teclas.has('ArrowRight')) dxTela += 1;
      if (teclas.has('KeyW') || teclas.has('ArrowUp')) dyTela -= 1;
      if (teclas.has('KeyS') || teclas.has('ArrowDown')) dyTela += 1;
      if (dxTela === 0 && dyTela === 0) return;

      const engine = engineRef.current;
      if (!engine) return;
      const [gx, gy] = engine.cameraCtrl.direcaoTelaParaPasso(dxTela, dyTela);
      tentarPasso(gx, gy);
    }, 35);

    return () => window.clearInterval(id);
  }, [fase, tentarPasso]);

  // Salvamento automático local com debounce
  useEffect(() => {
    if ((fase !== 'jogando' && fase !== 'vitoria') || !estadoJogo || estadoJogo.morto) return;
    const timer = window.setTimeout(() => {
      salvarPartida(parametrosRef.current, estadoJogo);
    }, 800);
    return () => window.clearTimeout(timer);
  }, [estadoJogo, fase]);

  // Dados derivados do entorno para a HUD
  const coletas = useMemo(() => {
    const mapa = mapaRef.current;
    if (!estadoJogo || !mapa) return [];
    return listarColetasNoEntorno(
      mapa,
      estadoJogo.jogador,
      estadoJogo.ferramentas,
      estadoJogo.esgotados,
      estadoJogo.horaTotal,
      estadoJogo.fauna,
    );
  }, [estadoJogo]);

  const poisProximos = useMemo(() => {
    if (!estadoJogo) return [];
    return buscarPoisInteragiveis(estadoJogo);
  }, [estadoJogo]);

  const estruturasProximas = useMemo(() => {
    if (!estadoJogo) return [];
    return buscarEstruturasProximas(estadoJogo);
  }, [estadoJogo]);

  const zonasChuvaAtuais = useMemo(() => {
    const mapa = mapaRef.current;
    if (!mapa) return [];
    const h = fase === 'preparacao' ? 0 : (estadoJogo?.horaTotal ?? 0);
    return calcularZonasChuva(mapa, h);
  }, [estadoJogo?.horaTotal, fase, mundoPrep]);

  const zonaChuvaAtual = useMemo(() => {
    if (!estadoJogo) return null;
    return zonaChuvaNoPonto(zonasChuvaAtuais, estadoJogo.jogador.x, estadoJogo.jogador.y);
  }, [estadoJogo, zonasChuvaAtuais]);

  const horasChuvaRestantes = useMemo(
    () => horasRestantesPeriodoChuva(estadoJogo?.horaTotal ?? 0),
    [estadoJogo?.horaTotal],
  );

  const canibalAlvo = useMemo(
    () => (estadoJogo ? buscarCanibalAlvo(estadoJogo) : null),
    [estadoJogo],
  );

  const triboParaSaquear = useMemo(
    () => (estadoJogo ? buscarTriboParaSaquear(estadoJogo) : null),
    [estadoJogo],
  );

  // Atualiza posição do helicóptero no minimapa durante a Etapa 4
  useEffect(() => {
    if (
      fase !== 'jogando' ||
      !estadoJogo?.missao.helicoptero.ativo ||
      estadoJogo.missao.helicoptero.emExtracao ||
      estadoJogo.missao.helicoptero.extracaoConcluida
    ) {
      return;
    }
    const id = window.setInterval(() => {
      setHeliPatrulhaSec((t) => t + 0.35);
    }, 350);
    return () => window.clearInterval(id);
  }, [
    estadoJogo?.missao.helicoptero.ativo,
    estadoJogo?.missao.helicoptero.emExtracao,
    estadoJogo?.missao.helicoptero.extracaoConcluida,
    fase,
  ]);

  const marcadoresMinimap = useMemo<MarcadoresMinimapa>(() => {
    if (fase === 'preparacao') {
      return {
        modoJogo: false,
        spawn: mundoPrep?.spawn ?? null,
        jogador: null,
        pois: [],
        estruturas: [],
        aviao: mundoPrep?.aviao ?? null,
        torre: mundoPrep?.torre ?? null,
        zonaResgate: null,
        helicoptero: null,
        zonasChuva: zonasChuvaAtuais,
        tribos: mundoPrep?.tribos ?? [],
        canibais: [],
      };
    }
    const m = estadoJogo?.missao;
    const heliAtivo = Boolean(m?.helicoptero.ativo && !m.helicoptero.extracaoConcluida);
    let posHeli: CoordTile | null = null;
    if (heliAtivo && m) {
      if (m.helicoptero.emExtracao) {
        posHeli = estadoJogo?.jogador ?? m.helicoptero.posAtual;
      } else {
        const patr = calcularPosicaoPatrulhaHelicoptero(
          m.helicoptero.centroZona,
          m.helicoptero.raioZona,
          heliPatrulhaSec,
        );
        posHeli = { x: patr.x, y: patr.y };
      }
    }
    return {
      modoJogo: true,
      spawn: estadoJogo?.spawn ?? null,
      jogador: estadoJogo?.jogador ?? null,
      pois: estadoJogo?.pois ?? [],
      estruturas: estadoJogo?.estruturas ?? [],
      aviao: m && (m.aviaoDescoberto || m.comunicadorColetado) ? m.aviao : null,
      torre: m ? m.torre : null,
      zonaResgate:
        heliAtivo && m
          ? { centro: m.helicoptero.centroZona, raio: m.helicoptero.raioZona }
          : null,
      helicoptero: posHeli,
      trajetoria: estadoJogo?.trajetoriaJogador ?? [],
      zonasChuva: zonasChuvaAtuais,
      tribos: estadoJogo?.tribos ?? [],
      canibais: estadoJogo?.canibais ?? [],
    };
  }, [estadoJogo, fase, heliPatrulhaSec, mundoPrep, zonasChuvaAtuais]);

  // Ações do jogo de sobrevivência
  const handleColetar = useCallback(
    (opcao: OpcaoColeta) => {
      const mapa = mapaRef.current;
      const estado = estadoJogoRef.current;
      if (!mapa || !estado || faseRef.current !== 'jogando') return;
      const res = coletarRecurso(estado, mapa, opcao);
      notificarComAlertas(res.mensagem, res.ok ? 'sucesso' : 'alerta', res.mensagensAlerta);
      if (res.ok) {
        caminhoFilaRef.current = [];
        engineRef.current?.definirPreviewCaminho([]);
        engineRef.current?.iniciarAnimacaoAcao('coletar', opcao.origem, 0.90);
        aplicarEstadoJogo(res.estado);
      }
    },
    [aplicarEstadoJogo, notificarComAlertas],
  );

  const handleColetarComunicador = useCallback(() => {
    const mapa = mapaRef.current;
    const estado = estadoJogoRef.current;
    if (!mapa || !estado || faseRef.current !== 'jogando') return;
    const res = coletarComunicadorAviao(estado, mapa);
    notificarComAlertas(res.mensagem, res.ok ? 'sucesso' : 'alerta', res.mensagensAlerta);
    if (res.ok) {
      caminhoFilaRef.current = [];
      engineRef.current?.definirPreviewCaminho([]);
      engineRef.current?.iniciarAnimacaoAcao('coletar', estado.missao.aviao, 0.96);
      aplicarEstadoJogo(res.estado);
    }
  }, [aplicarEstadoJogo, notificarComAlertas]);

  const handleAcionarTorre = useCallback(() => {
    const mapa = mapaRef.current;
    const estado = estadoJogoRef.current;
    if (!mapa || !estado || faseRef.current !== 'jogando') return;
    const res = acionarChamadaTorre(estado, mapa);
    notificarComAlertas(res.mensagem, res.ok ? 'sucesso' : 'alerta', res.mensagensAlerta);
    if (res.ok) {
      caminhoFilaRef.current = [];
      engineRef.current?.definirPreviewCaminho([]);
      engineRef.current?.iniciarAnimacaoAcao('fabricar', estado.missao.torre, 1.0);
      aplicarEstadoJogo(res.estado);
    }
  }, [aplicarEstadoJogo, notificarComAlertas]);

  const handleAbrirPoi = useCallback(
    (poiId: string) => {
      const mapa = mapaRef.current;
      const estado = estadoJogoRef.current;
      if (!mapa || !estado || faseRef.current !== 'jogando') return;
      const poi = estado.pois.find((p) => p.id === poiId);
      const res = abrirPoi(estado, mapa, poiId);
      notificarComAlertas(res.mensagem, res.ok ? 'sucesso' : 'alerta', res.mensagensAlerta);
      if (res.ok) {
        caminhoFilaRef.current = [];
        engineRef.current?.definirPreviewCaminho([]);
        engineRef.current?.iniciarAnimacaoAcao(
          'coletar',
          poi ? { x: poi.x, y: poi.y } : undefined,
          0.94,
        );
        aplicarEstadoJogo(res.estado);
      }
    },
    [aplicarEstadoJogo, notificarComAlertas],
  );

  const handleColetarEstrutura = useCallback(
    (estruturaId: string) => {
      const mapa = mapaRef.current;
      const estado = estadoJogoRef.current;
      if (!mapa || !estado || faseRef.current !== 'jogando') return;
      const est = estado.estruturas.find((e) => e.id === estruturaId);
      const res = coletarEstoqueEstrutura(estado, mapa, estruturaId);
      notificarComAlertas(res.mensagem, res.ok ? 'sucesso' : 'alerta', res.mensagensAlerta);
      if (res.ok) {
        caminhoFilaRef.current = [];
        engineRef.current?.definirPreviewCaminho([]);
        engineRef.current?.iniciarAnimacaoAcao(
          'coletar',
          est ? { x: est.x, y: est.y } : undefined,
          0.88,
        );
        aplicarEstadoJogo(res.estado);
      }
    },
    [aplicarEstadoJogo, notificarComAlertas],
  );

  const handleEnfrentarCanibal = useCallback(
    (canibalId: string) => {
      const mapa = mapaRef.current;
      const estado = estadoJogoRef.current;
      if (!mapa || !estado || faseRef.current !== 'jogando') return;
      const alvo = (estado.canibais ?? []).find((c) => c.id === canibalId);
      const res = enfrentarCanibal(estado, mapa, canibalId);
      notificarComAlertas(res.mensagem, res.ok ? 'sucesso' : 'alerta', res.mensagensAlerta);
      if (res.ok) {
        caminhoFilaRef.current = [];
        engineRef.current?.definirPreviewCaminho([]);
        engineRef.current?.iniciarAnimacaoAcao(
          'coletar',
          alvo ? { x: alvo.x, y: alvo.y } : undefined,
          0.85,
        );
        aplicarEstadoJogo(res.estado);
      }
    },
    [aplicarEstadoJogo, notificarComAlertas],
  );

  const handleSaquearTribo = useCallback(
    (triboId: string) => {
      const mapa = mapaRef.current;
      const estado = estadoJogoRef.current;
      if (!mapa || !estado || faseRef.current !== 'jogando') return;
      const tribo = (estado.tribos ?? []).find((t) => t.id === triboId);
      const res = coletarSuprimentosTribo(estado, mapa, triboId);
      notificarComAlertas(res.mensagem, res.ok ? 'sucesso' : 'alerta', res.mensagensAlerta);
      if (res.ok) {
        caminhoFilaRef.current = [];
        engineRef.current?.definirPreviewCaminho([]);
        engineRef.current?.iniciarAnimacaoAcao(
          'coletar',
          tribo ? tribo.fogueira : undefined,
          0.92,
        );
        aplicarEstadoJogo(res.estado);
      }
    },
    [aplicarEstadoJogo, notificarComAlertas],
  );

  const handleDescansar = useCallback(
    (modoDesc: 'chao' | 'cama' | 'barraca') => {
      const mapa = mapaRef.current;
      const estado = estadoJogoRef.current;
      if (!mapa || !estado || faseRef.current !== 'jogando') return;
      caminhoFilaRef.current = [];
      engineRef.current?.definirPreviewCaminho([]);
      const res = descansar(estado, mapa, modoDesc);
      notificarComAlertas(
        res.mensagem,
        res.estado.fome === 0 ? 'perigo' : 'sucesso',
        res.mensagensAlerta,
      );
      aplicarEstadoJogo(res.estado);
    },
    [aplicarEstadoJogo, notificarComAlertas],
  );

  const handleDesmontarBarraca = useCallback(
    (estruturaId: string) => {
      const mapa = mapaRef.current;
      const estado = estadoJogoRef.current;
      if (!mapa || !estado || faseRef.current !== 'jogando') return;
      const est = estado.estruturas.find((e) => e.id === estruturaId);
      const res = desmontarBarraca(estado, mapa, estruturaId);
      notificarComAlertas(res.mensagem, res.ok ? 'sucesso' : 'alerta', res.mensagensAlerta);
      if (res.ok) {
        caminhoFilaRef.current = [];
        engineRef.current?.definirPreviewCaminho([]);
        engineRef.current?.iniciarAnimacaoAcao(
          'fabricar',
          est ? { x: est.x, y: est.y } : undefined,
          0.95,
        );
        aplicarEstadoJogo(res.estado);
      }
    },
    [aplicarEstadoJogo, notificarComAlertas],
  );

  const handleConsumir = useCallback(
    (recurso: IdRecurso, indiceSlot?: number) => {
      const estado = estadoJogoRef.current;
      if (!estado || faseRef.current !== 'jogando') return;
      const def = RECURSOS[recurso];
      if (def.usoEstrutura) {
        if ((estado.inventario[recurso] ?? 0) <= 0) {
          mostrarAviso(`Você não possui ${def.nome.toLowerCase()}.`, 'alerta');
          return;
        }
        usandoItemEstruturaRef.current = true;
        construindoRef.current = def.usoEstrutura;
        setConstruindo(def.usoEstrutura);
        caminhoFilaRef.current = [];
        engineRef.current?.definirPreviewCaminho([]);
        mostrarAviso(
          `Clique em um tile destacado para armar a ${ESTRUTURAS[def.usoEstrutura].nome.toLowerCase()}.`,
          'neutro',
        );
        return;
      }
      const res = consumirRecurso(estado, recurso, indiceSlot);
      mostrarAviso(res.mensagem, res.ok ? 'sucesso' : 'alerta');
      if (res.ok) aplicarEstadoJogo(res.estado);
    },
    [aplicarEstadoJogo, mostrarAviso],
  );

  const handleMoverSlot = useCallback(
    (origem: number, destino: number) => {
      const estado = estadoJogoRef.current;
      if (!estado || faseRef.current !== 'jogando') return;
      const prox = moverOuMesclarSlot(estado, origem, destino);
      if (prox !== estado) aplicarEstadoJogo(prox);
    },
    [aplicarEstadoJogo],
  );

  const handleDescartarSlot = useCallback(
    (indice: number, tudo = false) => {
      const estado = estadoJogoRef.current;
      if (!estado || faseRef.current !== 'jogando') return;
      const res = descartarDoSlot(estado, indice, tudo);
      mostrarAviso(res.mensagem, res.ok ? 'neutro' : 'alerta');
      if (res.ok) aplicarEstadoJogo(res.estado);
    },
    [aplicarEstadoJogo, mostrarAviso],
  );

  const handleOrganizarSlots = useCallback(() => {
    const estado = estadoJogoRef.current;
    if (!estado || faseRef.current !== 'jogando') return;
    aplicarEstadoJogo(organizarSlots(estado));
    mostrarAviso('Mochila organizada.', 'neutro');
  }, [aplicarEstadoJogo, mostrarAviso]);

  const handlePreparar = useCallback(
    (receitaId: string) => {
      const mapa = mapaRef.current;
      const estado = estadoJogoRef.current;
      if (!mapa || !estado || faseRef.current !== 'jogando') return;
      const rec = LISTA_RECEITAS.find((r) => r.id === receitaId);
      const res = prepararReceita(estado, mapa, receitaId);
      notificarComAlertas(res.mensagem, res.ok ? 'sucesso' : 'alerta', res.mensagensAlerta);
      if (res.ok) {
        caminhoFilaRef.current = [];
        engineRef.current?.definirPreviewCaminho([]);
        const estAlvo = rec?.requerEstrutura
          ? buscarEstruturasProximas(estado, 2).find((e) => rec.requerEstrutura!.includes(e.tipo))
          : undefined;
        engineRef.current?.iniciarAnimacaoAcao(
          'fabricar',
          estAlvo ? { x: estAlvo.x, y: estAlvo.y } : undefined,
          0.96,
        );
        aplicarEstadoJogo(res.estado);
      }
    },
    [aplicarEstadoJogo, notificarComAlertas],
  );

  const handleFabricarFerramenta = useCallback(
    (id: IdFerramenta) => {
      const mapa = mapaRef.current;
      const estado = estadoJogoRef.current;
      if (!mapa || !estado || faseRef.current !== 'jogando') return;
      const res = fabricarFerramenta(estado, mapa, id);
      notificarComAlertas(res.mensagem, res.ok ? 'sucesso' : 'alerta', res.mensagensAlerta);
      if (res.ok) {
        caminhoFilaRef.current = [];
        engineRef.current?.definirPreviewCaminho([]);
        engineRef.current?.iniciarAnimacaoAcao('fabricar', undefined, 0.98);
        aplicarEstadoJogo(res.estado);
      }
    },
    [aplicarEstadoJogo, notificarComAlertas],
  );

  const handleProduzirAcesso = useCallback(
    (tipo: 'escada' | 'ponte') => {
      const mapa = mapaRef.current;
      const estado = estadoJogoRef.current;
      if (!mapa || !estado || faseRef.current !== 'jogando') return;
      const res = produzirEstruturaAcesso(estado, mapa, tipo);
      notificarComAlertas(res.mensagem, res.ok ? 'sucesso' : 'alerta', res.mensagensAlerta);
      if (res.ok) {
        caminhoFilaRef.current = [];
        engineRef.current?.definirPreviewCaminho([]);
        engineRef.current?.iniciarAnimacaoAcao('fabricar', undefined, 0.94);
        aplicarEstadoJogo(res.estado);
      }
    },
    [aplicarEstadoJogo, notificarComAlertas],
  );

  const handleSelecionarEstrutura = useCallback(
    (id: IdEstrutura) => {
      if (faseRef.current !== 'jogando') return;
      usandoItemEstruturaRef.current = false;
      construindoRef.current = id;
      setConstruindo(id);
      caminhoFilaRef.current = [];
      engineRef.current?.definirPreviewCaminho([]);
      setAbaMochila('inventario');
      mostrarAviso(
        `Clique em um tile destacado para posicionar ${ESTRUTURAS[id].nome.toLowerCase()}.`,
        'neutro',
      );
    },
    [mostrarAviso],
  );

  const cancelarConstrucao = useCallback(() => {
    usandoItemEstruturaRef.current = false;
    construindoRef.current = null;
    setConstruindo(null);
    engineRef.current?.definirPreviewConstrucao(null, false, []);
  }, []);

  const alternarAbaMochila = useCallback((aba: AbaMochila) => {
    setAbaMochila((atual) => (atual === aba ? null : aba));
  }, []);

  // Atalhos globais de teclado (preparação + sobrevivência)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (elementoEhCampoTexto(e.target)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (faseRef.current === 'preparacao') {
        if (e.key >= '1' && e.key <= '8') {
          mudarModo(Number(e.key) as ModoVisualizacao);
        } else if (e.code === 'KeyH') {
          setPainelAberto((v) => !v);
        }
        return;
      }

      if (faseRef.current !== 'jogando') return;

      if (TECLAS_MOVIMENTO.has(e.code)) {
        e.preventDefault();
        caminhoFilaRef.current = [];
        engineRef.current?.definirPreviewCaminho([]);
        const eraNova = !teclasMovRef.current.has(e.code);
        teclasMovRef.current.add(e.code);
        if (eraNova && !e.repeat && performance.now() >= proximoPassoMsRef.current) {
          const dxTela =
            e.code === 'KeyA' || e.code === 'ArrowLeft'
              ? -1
              : e.code === 'KeyD' || e.code === 'ArrowRight'
                ? 1
                : 0;
          const dyTela =
            e.code === 'KeyW' || e.code === 'ArrowUp'
              ? -1
              : e.code === 'KeyS' || e.code === 'ArrowDown'
                ? 1
                : 0;
          const engine = engineRef.current;
          if (engine && (dxTela !== 0 || dyTela !== 0)) {
            const [gx, gy] = engine.cameraCtrl.direcaoTelaParaPasso(dxTela, dyTela);
            tentarPasso(gx, gy);
          }
        }
        return;
      }

      if (e.repeat) return;

      if (e.code === 'Escape') {
        if (construindoRef.current) {
          cancelarConstrucao();
        } else {
          setAbaMochila((atual) => (atual !== null ? null : atual));
        }
      } else if (e.code === 'KeyI') {
        alternarAbaMochila('inventario');
      } else if (e.code === 'KeyF') {
        alternarAbaMochila('ferramentas');
      } else if (e.code === 'KeyB') {
        alternarAbaMochila('construir');
      } else if (e.code === 'KeyZ') {
        const estado = estadoJogoRef.current;
        if (!estado) return;
        const prox = buscarEstruturasProximas(estado);
        const modoDesc = prox.some((s) => s.tipo === 'barraca')
          ? 'barraca'
          : prox.some((s) => s.tipo === 'cama')
            ? 'cama'
            : 'chao';
        handleDescansar(modoDesc);
      } else if (e.code === 'KeyE') {
        const estado = estadoJogoRef.current;
        const mapa = mapaRef.current;
        if (!estado || !mapa) return;
        const m = estado.missao;
        if (
          !m.comunicadorColetado &&
          Math.max(Math.abs(estado.jogador.x - m.aviao.x), Math.abs(estado.jogador.y - m.aviao.y)) <= 2
        ) {
          handleColetarComunicador();
          return;
        }
        if (
          m.comunicadorColetado &&
          m.etapa === 2 &&
          Math.max(Math.abs(estado.jogador.x - m.torre.x), Math.abs(estado.jogador.y - m.torre.y)) <= 2
        ) {
          handleAcionarTorre();
          return;
        }
        const alvoCanibal = buscarCanibalAlvo(estado);
        if (alvoCanibal) {
          handleEnfrentarCanibal(alvoCanibal.id);
          return;
        }
        const pois = buscarPoisInteragiveis(estado);
        if (pois.length > 0) {
          handleAbrirPoi(pois[0].id);
          return;
        }
        const estPronta = buscarEstruturasProximas(estado).find((s) => s.estoque.length > 0);
        if (estPronta) {
          handleColetarEstrutura(estPronta.id);
          return;
        }
        const lista = listarColetasNoEntorno(
          mapa,
          estado.jogador,
          estado.ferramentas,
          estado.esgotados,
          estado.horaTotal,
          estado.fauna,
        );
        if (lista.length > 0) {
          handleColetar(lista[0]);
        } else {
          mostrarAviso('Nada para coletar neste entorno.', 'neutro');
        }
      } else if (e.key >= '1' && e.key <= '8' && mostrarModosDebug) {
        mudarModo(Number(e.key) as ModoVisualizacao);
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (TECLAS_MOVIMENTO.has(e.code)) {
        teclasMovRef.current.delete(e.code);
      }
    };

    const onBlur = () => {
      teclasMovRef.current.clear();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [
    alternarAbaMochila,
    cancelarConstrucao,
    handleAbrirPoi,
    handleAcionarTorre,
    handleColetar,
    handleColetarComunicador,
    handleColetarEstrutura,
    handleDescansar,
    handleEnfrentarCanibal,
    mostrarAviso,
    mostrarModosDebug,
    mudarModo,
    tentarPasso,
  ]);

  // Transições preparação <-> sobrevivência
  const iniciarJogo = useCallback(() => {
    const mapa = mapaRef.current;
    const mundo = mundoPrepRef.current;
    if (!mapa || !mundo || progresso.visivel) return;
    const inicial = criarEstadoInicial(mapa, mundo);
    salvarPartida(parametrosRef.current, inicial);
    setSaveDisponivel({
      versao: VERSAO_SAVE,
      salvoEm: Date.now(),
      parametros: parametrosRef.current,
      estado: inicial,
    });
    entrarNoJogo(
      inicial,
      'Você chegou à costa. Encontre o avião acidentado no lado oposto da ilha para recuperar o comunicador.',
    );
  }, [entrarNoJogo, progresso.visivel]);

  const continuarSave = useCallback(() => {
    const save = saveDisponivel ?? carregarSave();
    if (!save) return;
    if (mapaRef.current && !progresso.visivel && parametrosIguais(parametrosRef.current, save.parametros)) {
      const mundo = mundoPrepRef.current ?? gerarMundoJogo(mapaRef.current);
      if (!mundoPrepRef.current) {
        mundoPrepRef.current = mundo;
        setMundoPrep(mundo);
      }
      entrarNoJogo(corrigirEstadoSave(save.estado, mapaRef.current, mundo), 'Partida retomada.');
      return;
    }
    savePendenteRef.current = save;
    setParametros(save.parametros);
    parametrosRef.current = save.parametros;
    dispararGeracao(save.parametros, true);
  }, [dispararGeracao, entrarNoJogo, progresso.visivel, saveDisponivel]);

  const reiniciarMesmaIlha = useCallback(() => {
    const mapa = mapaRef.current;
    if (!mapa) return;
    const mundo = mundoPrepRef.current ?? gerarMundoJogo(mapa);
    mundoPrepRef.current = mundo;
    setMundoPrep(mundo);
    const inicial = criarEstadoInicial(mapa, mundo);
    salvarPartida(parametrosRef.current, inicial);
    setSaveDisponivel({
      versao: VERSAO_SAVE,
      salvoEm: Date.now(),
      parametros: parametrosRef.current,
      estado: inicial,
    });
    entrarNoJogo(inicial, 'Nova tentativa na mesma ilha.');
  }, [entrarNoJogo]);

  const voltarGerador = useCallback(() => {
    caminhoFilaRef.current = [];
    teclasMovRef.current.clear();
    usandoItemEstruturaRef.current = false;
    construindoRef.current = null;
    setConstruindo(null);
    setTrajetoHover(null);
    setAbaMochila('inventario');
    setSlotSelecionado(null);
    setMostrarTrajetoria(false);
    setMostrarModosDebug(false);
    setAviso(null);
    limparSave();
    setSaveDisponivel(null);

    faseRef.current = 'preparacao';
    setFase('preparacao');
    estadoJogoRef.current = null;
    setEstadoJogo(null);

    const abrirPainel = window.innerWidth >= 1024;
    setPainelAberto(abrirPainel);

    const engine = engineRef.current;
    if (engine) {
      engine.definirModoJogo(false);
      engine.definirPreviewCaminho([]);
      engine.definirTrajetoriaJogador([], false);
      engine.definirPreviewConstrucao(null, false, []);
      engine.definirHora(hora);
      engine.definirCicloAutomatico(cicloAutomatico);
      engine.definirMargemEsquerda(abrirPainel ? 308 : 0);
      engine.cameraCtrl.onCentralizarCustom = () => {
        const sp = mundoPrepRef.current?.spawn;
        if (sp) {
          engine.cameraCtrl.irParaTile(sp.x, sp.y, false, 4.6);
        }
      };
      const mundo = mundoPrepRef.current;
      if (mundo) {
        engine.sincronizarEntidades(
          false,
          mundo.spawn,
          mundo.barco,
          mundo.rotacaoBarco,
          mundo.pois,
          [],
          0,
          undefined,
          null,
          { torre: mundo.torre, aviao: mundo.aviao, rotacaoAviao: mundo.rotacaoAviao },
        );
        engine.sincronizarFauna(mundo.fauna, {}, 0);
        engine.sincronizarPropsEsgotados({});
        engine.sincronizarTribos(mundo.tribos, mundo.canibais);
        if (mapaRef.current) {
          engine.definirZonasChuva(calcularZonasChuva(mapaRef.current, 0));
        }
      }
      engine.cameraCtrl.centralizarNaIlha(false);
    }
  }, [cicloAutomatico, hora]);

  const verSpawn = useCallback(() => {
    const mundo = mundoPrepRef.current;
    if (!mundo) return;
    engineRef.current?.cameraCtrl.irParaTile(mundo.spawn.x, mundo.spawn.y, false, 4.0);
  }, []);

  // Controles do gerador (bloqueados após iniciar a partida)
  const atualizarParametros = useCallback(
    (parcial: Partial<ParametrosGeracao>, imediato = false) => {
      if (faseRef.current !== 'preparacao') return;
      const proximo = { ...parametrosRef.current, ...parcial };
      setParametros(proximo);
      parametrosRef.current = proximo;

      if (debounceRef.current !== null) {
        window.clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }

      if (Object.keys(parcial).length === 1 && 'seed' in parcial && !imediato) {
        return;
      }

      if (imediato) {
        dispararGeracao(proximo);
      } else {
        debounceRef.current = window.setTimeout(() => {
          dispararGeracao(parametrosRef.current);
        }, 220);
      }
    },
    [dispararGeracao],
  );

  const novaSeed = useCallback(() => {
    if (faseRef.current !== 'preparacao') return;
    const seed = gerarNovaSeed();
    atualizarParametros({ seed }, true);
  }, [atualizarParametros]);

  const gerarAgora = useCallback(() => {
    if (faseRef.current !== 'preparacao') return;
    if (debounceRef.current !== null) {
      window.clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    dispararGeracao(parametrosRef.current);
  }, [dispararGeracao]);

  const mudarQualidade = useCallback((q: QualidadeGrafica) => {
    setQualidade(q);
    engineRef.current?.definirQualidade(q);
  }, []);

  const mudarHora = useCallback((h: number) => {
    if (faseRef.current !== 'preparacao') return;
    setHora(h);
    engineRef.current?.definirHora(h);
  }, []);

  const alternarCiclo = useCallback(() => {
    if (faseRef.current !== 'preparacao') return;
    setCicloAutomatico((v) => {
      const prox = !v;
      engineRef.current?.definirCicloAutomatico(prox);
      return prox;
    });
  }, []);

  const alternarEdgeScrolling = useCallback(() => {
    setEdgeScrolling((v) => {
      const prox = !v;
      engineRef.current?.definirEdgeScrolling(prox);
      return prox;
    });
  }, []);

  const exportarJson = useCallback(() => {
    const payload = {
      seed: parametrosRef.current.seed,
      parametros: parametrosRef.current,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const slug = (parametrosRef.current.seed || 'ilha').replace(/[^a-zA-Z0-9_-]+/g, '_');
    a.href = url;
    a.download = `arquipelago-${slug}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, []);

  const exportarPng = useCallback(() => {
    minimapRef.current?.exportarPng(parametrosRef.current.seed);
  }, []);

  const resumoSave = saveDisponivel
    ? `${saveDisponivel.parametros.seed} · Dia ${saveDisponivel.estado.dia}`
    : undefined;
  const exibirBarraModos = fase === 'preparacao' || mostrarModosDebug;

  return (
    <main className="relative h-screen w-screen overflow-hidden bg-[#0d141b]">
      {/* Container dedicado e isolado para o canvas WebGL */}
      <div ref={mountRef} className="absolute inset-0 h-full w-full" />

      {/* Painel do gerador (visível apenas antes de iniciar a partida) */}
      {fase === 'preparacao' && (
        <PainelControle
          aberto={painelAberto}
          onAlternar={() => setPainelAberto((v) => !v)}
          parametros={parametros}
          onAtualizarParametros={atualizarParametros}
          onNovaSeed={novaSeed}
          onGerarAgora={gerarAgora}
          gerando={progresso.visivel}
          qualidade={qualidade}
          onMudarQualidade={mudarQualidade}
          hora={hora}
          onMudarHora={mudarHora}
          cicloAutomatico={cicloAutomatico}
          onAlternarCiclo={alternarCiclo}
          edgeScrolling={edgeScrolling}
          onAlternarEdgeScrolling={alternarEdgeScrolling}
          mostrarTelemetria={mostrarTelemetria}
          onAlternarTelemetria={() => setMostrarTelemetria((v) => !v)}
          onExportarJson={exportarJson}
          onExportarPng={exportarPng}
          estatisticas={estatisticas}
          spawn={mundoPrep?.spawn ?? null}
          totalPois={mundoPrep?.pois.length ?? 0}
          onVerSpawn={verSpawn}
          onIniciarJogo={iniciarJogo}
          temSave={saveDisponivel !== null}
          resumoSave={resumoSave}
          onContinuarSave={continuarSave}
        />
      )}

      {/* HUD e inventário do modo de sobrevivência */}
      {fase !== 'preparacao' && estadoJogo !== null && (
        <HudSobrevivencia
          estado={estadoJogo}
          abaAberta={fase === 'jogando' ? abaMochila : null}
          onAlternarAba={alternarAbaMochila}
          slotSelecionado={slotSelecionado}
          onConsumir={handleConsumir}
          painelLateral={
            fase === 'jogando' && abaMochila ? (
              <PainelMochila
                aba={abaMochila}
                onMudarAba={setAbaMochila}
                onFechar={() => setAbaMochila(null)}
                estado={estadoJogo}
                slotSelecionado={slotSelecionado}
                onSelecionarSlot={setSlotSelecionado}
                onConsumir={handleConsumir}
                onMoverSlot={handleMoverSlot}
                onDescartarSlot={handleDescartarSlot}
                onOrganizarSlots={handleOrganizarSlots}
                onPreparar={handlePreparar}
                onFabricarFerramenta={handleFabricarFerramenta}
                onSelecionarEstrutura={handleSelecionarEstrutura}
                onProduzirAcesso={handleProduzirAcesso}
              />
            ) : undefined
          }
          coletas={coletas}
          poisProximos={poisProximos}
          estruturasProximas={estruturasProximas}
          zonaChuvaAtual={zonaChuvaAtual}
          horasChuvaRestantes={horasChuvaRestantes}
          canibalAlvo={canibalAlvo}
          triboParaSaquear={triboParaSaquear}
          onColetar={handleColetar}
          onAbrirPoi={handleAbrirPoi}
          onColetarEstrutura={handleColetarEstrutura}
          onDesmontarBarraca={handleDesmontarBarraca}
          onEnfrentarCanibal={handleEnfrentarCanibal}
          onSaquearTribo={handleSaquearTribo}
          onColetarComunicador={handleColetarComunicador}
          onAcionarTorre={handleAcionarTorre}
          onDescansar={handleDescansar}
          onAbrirFogueira={() => setAbaMochila('inventario')}
          construindo={construindo}
          onCancelarConstrucao={cancelarConstrucao}
          trajetoHover={trajetoHover}
          aviso={aviso}
          qualidade={qualidade}
          onMudarQualidade={mudarQualidade}
          mostrarModosDebug={mostrarModosDebug}
          onAlternarModosDebug={() => {
            setMostrarModosDebug((v) => {
              const prox = !v;
              if (!prox && modoRef.current !== ModoVisualizacao.TilesFinais) {
                mudarModo(ModoVisualizacao.TilesFinais);
              }
              return prox;
            });
          }}
          onReiniciarMesmaIlha={reiniciarMesmaIlha}
          onVoltarGerador={voltarGerador}
        />
      )}

      {/* Leitura opcional de FPS e coordenadas (apenas na preparação) */}
      {fase === 'preparacao' && mostrarTelemetria && (
        <div
          ref={telemetriaRef}
          aria-live="off"
          className="pointer-events-none fixed top-4 right-4 z-20 rounded-md border border-slate-200/12 bg-[#0e161e]/92 px-2.5 py-1 font-mono text-[11px] tabular-nums text-slate-300 shadow-lg"
        >
          -- FPS · X 128 · Y 128 · 0.50×
        </div>
      )}

      {/* Inspetor de tile/bioma (exibido apenas na preparação; oculto no modo jogo) */}
      {fase === 'preparacao' && (
        <InspetorTile
          info={fixoInfo ?? hoverInfo}
          fixado={fixoInfo !== null}
          onDesafixar={() => {
            setFixoInfo(null);
            engineRef.current?.limparSelecao();
          }}
          mostrarTelemetria={mostrarTelemetria}
          recursos={null}
        />
      )}

      {/* Barra de modos de visualização (1–8) */}
      {exibirBarraModos && (
        <BarraModos
          modo={modo}
          onMudarModo={mudarModo}
          painelAberto={fase === 'preparacao' ? painelAberto : fase === 'jogando' && abaMochila !== null}
          acimaDock={fase !== 'preparacao'}
        />
      )}

      {/* Minimapa interativo */}
      <Minimapa
        ref={minimapRef}
        rgba={minimapDados?.rgba ?? null}
        tamanhoMapa={minimapDados?.tamanho ?? 256}
        onIrParaTile={(gx, gz) => engineRef.current?.cameraCtrl.irParaTile(gx, gz, false)}
        onCentralizar={() => {
          if (faseRef.current !== 'preparacao' && estadoJogoRef.current) {
            const j = estadoJogoRef.current.jogador;
            engineRef.current?.cameraCtrl.irParaTile(j.x, j.y, false, 4.6);
          } else if (mundoPrepRef.current) {
            const sp = mundoPrepRef.current.spawn;
            engineRef.current?.cameraCtrl.irParaTile(sp.x, sp.y, false, 4.6);
          } else {
            engineRef.current?.cameraCtrl.centralizarNaIlha(false);
          }
        }}
        onZoom={(fator) => engineRef.current?.cameraCtrl.ajustarZoom(fator)}
        onGirar={(deltaRad) => engineRef.current?.cameraCtrl.girar(deltaRad)}
        marcadores={marcadoresMinimap}
        mostrarTrajetoria={mostrarTrajetoria}
        onAlternarTrajetoria={
          fase !== 'preparacao' ? () => setMostrarTrajetoria((v) => !v) : undefined
        }
      />

      {/* Modal de vitória ou derrota */}
      {(fase === 'vitoria' || fase === 'derrota') && estadoJogo !== null && (
        <ModalFimJogo
          tipo={fase}
          estado={estadoJogo}
          onContinuarExplorando={
            fase === 'vitoria'
              ? () => {
                  faseRef.current = 'jogando';
                  setFase('jogando');
                }
              : undefined
          }
          onTentarNovamente={reiniciarMesmaIlha}
          onNovaIlha={voltarGerador}
        />
      )}

      {/* Progresso da geração no Web Worker */}
      <BarraProgresso
        visivel={progresso.visivel}
        fracao={progresso.fracao}
        etapa={progresso.etapa}
      />

      {/* Aviso de erro ou perda de contexto WebGL */}
      {(erroWorker || contextoPerdido) && (
        <div
          role="alert"
          className="fixed inset-x-0 top-16 z-40 flex justify-center px-4"
        >
          <div className="flex items-center gap-3 rounded-lg border border-red-400/30 bg-[#1f1215]/95 px-4 py-2.5 text-xs text-red-100 shadow-xl">
            <span>
              {contextoPerdido
                ? 'O contexto WebGL foi interrompido. Aguardando recuperação do navegador.'
                : erroWorker}
            </span>
            {erroWorker && fase === 'preparacao' && (
              <button
                type="button"
                onClick={gerarAgora}
                className="rounded bg-red-500/20 px-2 py-1 font-medium text-red-100 hover:bg-red-500/30"
              >
                Tentar novamente
              </button>
            )}
          </div>
        </div>
      )}
    </main>
  );
}
