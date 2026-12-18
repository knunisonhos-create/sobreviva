/**
 * Web Worker responsável por executar o pipeline completo de geração da ilha
 * e a montagem dos buffers de chunks 32×32 fora da thread principal,
 * devolvendo todos os TypedArrays via Transferables (zero-copy).
 */

/// <reference lib="webworker" />

import type { MensagemDoWorker, MensagemParaWorker } from '../tipos';
import { gerarIlhaCompleta } from './geracao';

const ctx = self as DedicatedWorkerGlobalScope;

ctx.onmessage = (evento: MessageEvent<MensagemParaWorker>) => {
  const msg = evento.data;
  if (msg.tipo !== 'gerar') return;

  try {
    const resultado = gerarIlhaCompleta(msg.parametros, (fracao, etapa) => {
      const resposta: MensagemDoWorker = {
        tipo: 'progresso',
        idRequisicao: msg.idRequisicao,
        fracao,
        etapa,
      };
      ctx.postMessage(resposta);
    });

    const transferiveis: Transferable[] = [
      resultado.altitude.buffer,
      resultado.elevacao.buffer,
      resultado.inclinacao.buffer,
      resultado.temperatura.buffer,
      resultado.umidade.buffer,
      resultado.bioma.buffer,
      resultado.vegetacaoPot.buffer,
      resultado.fertilidade.buffer,
      resultado.vegetacao.buffer,
      resultado.pedregosidade.buffer,
      resultado.fluxo.buffer,
      resultado.tipoAgua.buffer,
      resultado.tile.buffer,
      resultado.minimapRgba.buffer,
      resultado.metaShaderRgba.buffer,
    ];

    for (const c of resultado.chunksTerreno) {
      transferiveis.push(
        c.positions.buffer,
        c.normals.buffer,
        c.uvs.buffer,
        c.colors.buffer,
        c.indices.buffer,
      );
    }
    for (const w of resultado.chunksAgua) {
      transferiveis.push(
        w.positions.buffer,
        w.tipos.buffer,
        w.profundidades.buffer,
        w.fluxos.buffer,
        w.espumas.buffer,
        w.indices.buffer,
      );
    }
    for (const p of resultado.lotesProps) {
      transferiveis.push(p.dados.buffer);
    }

    const resposta: MensagemDoWorker = {
      tipo: 'concluido',
      idRequisicao: msg.idRequisicao,
      resultado,
    };
    ctx.postMessage(resposta, transferiveis);
  } catch (err) {
    const resposta: MensagemDoWorker = {
      tipo: 'erro',
      idRequisicao: msg.idRequisicao,
      mensagem: err instanceof Error ? err.message : 'Erro inesperado ao gerar a ilha.',
    };
    ctx.postMessage(resposta);
  }
};
