/**
 * Painel compacto de inspeção do tile sob o cursor (ou fixado ao clicar).
 * Exibe coordenadas, bioma, tile e todos os valores causais para validação.
 */

import { Lock, X } from 'lucide-react';
import { RECURSOS } from '../jogo/dadosJogo';
import type { IdRecurso } from '../jogo/tiposJogo';
import type { InfoTileInspecionado } from '../tipos';
import { IconeRecurso } from './IconesJogo';

export interface RecursoTileInspecionado {
  id: IdRecurso;
  bloqueado: boolean;
  ferramentaNome?: string;
}

interface PropsInspetorTile {
  info: InfoTileInspecionado | null;
  fixado: boolean;
  onDesafixar: () => void;
  mostrarTelemetria: boolean;
  recursos?: RecursoTileInspecionado[] | null;
}

function LinhaMetrica({ rotulo, valor, cor }: { rotulo: string; valor: number; cor: string }) {
  const pct = Math.round(Math.max(0, Math.min(1, valor)) * 100);
  return (
    <div className="flex items-center gap-2.5 text-xs">
      <span className="w-24 shrink-0 text-slate-400">{rotulo}</span>
      <div className="h-1.5 flex-1 overflow-hidden rounded-sm bg-[#1c2a38]">
        <div className="h-full rounded-sm" style={{ width: `${pct}%`, backgroundColor: cor }} />
      </div>
      <span className="w-9 shrink-0 text-right font-mono text-[11px] tabular-nums text-slate-200">
        {pct}%
      </span>
    </div>
  );
}

export function InspetorTile({ info, fixado, onDesafixar, mostrarTelemetria, recursos }: PropsInspetorTile) {
  if (!info) return null;

  return (
    <aside
      aria-label="Inspeção do tile"
      className={`pointer-events-auto fixed right-4 z-20 w-64 rounded-lg border border-slate-200/12 bg-[#0e161e]/95 p-3.5 text-slate-100 shadow-xl ${
        mostrarTelemetria ? 'top-14' : 'top-4'
      }`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span
              className="h-3 w-3 shrink-0 rounded-xs border border-white/20"
              style={{ backgroundColor: info.tileCor }}
            />
            <h3 className="truncate text-sm font-semibold text-white">{info.tileNome}</h3>
          </div>
          <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-400">
            <span className="truncate">{info.biomaNome}</span>
            <span aria-hidden="true">·</span>
            <span className="shrink-0 font-mono tabular-nums text-slate-300">
              {info.x}, {info.y}
            </span>
          </p>
        </div>
        {fixado && (
          <button
            type="button"
            onClick={onDesafixar}
            aria-label="Fechar inspeção fixada"
            className="shrink-0 rounded p-1 text-slate-400 hover:bg-[#1b2937] hover:text-white focus-visible:outline-2 focus-visible:outline-[#e7b963]"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="mt-3 space-y-1.5 border-t border-slate-200/10 pt-2.5">
        <LinhaMetrica rotulo="Altitude" valor={info.altitude} cor="#94a3b8" />
        <LinhaMetrica rotulo="Temperatura" valor={info.temperatura} cor="#e08a4b" />
        <LinhaMetrica rotulo="Umidade" valor={info.umidade} cor="#4aa3ba" />
        <LinhaMetrica rotulo="Vegetação" valor={info.vegetacao} cor="#62a452" />
        <LinhaMetrica rotulo="Fertilidade" valor={info.fertilidade} cor="#8ec44d" />
        <LinhaMetrica rotulo="Pedregosidade" valor={info.pedregosidade} cor="#937ca8" />
        <LinhaMetrica rotulo="Inclinação" valor={info.inclinacao} cor="#c4a26a" />
      </div>

      {recursos !== undefined && recursos !== null && (
        <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-slate-200/10 pt-2">
          <span className="shrink-0 text-[11px] text-slate-400">Recursos</span>
          {recursos.length > 0 ? (
            <div className="flex flex-wrap items-center justify-end gap-1">
              {recursos.map((r) => {
                const nome = RECURSOS[r.id].nome;
                const titulo = r.bloqueado && r.ferramentaNome ? `${nome} (requer ${r.ferramentaNome})` : nome;
                return (
                  <span
                    key={r.id}
                    title={titulo}
                    aria-label={titulo}
                    className={`relative flex h-6 w-6 items-center justify-center rounded border ${
                      r.bloqueado
                        ? 'border-slate-200/10 bg-[#121c26]'
                        : 'border-slate-200/16 bg-[#172432]'
                    }`}
                  >
                    <IconeRecurso id={r.id} className={`h-4.5 w-4.5 ${r.bloqueado ? 'opacity-45' : ''}`} />
                    {r.bloqueado && (
                      <Lock className="pointer-events-none absolute right-0.5 bottom-0.5 h-2.5 w-2.5 text-slate-300" />
                    )}
                  </span>
                );
              })}
            </div>
          ) : (
            <span className="text-[11px] text-slate-500">Nenhum</span>
          )}
        </div>
      )}

      <div className="mt-2.5 flex items-center justify-between border-t border-slate-200/10 pt-2 text-[11px] text-slate-400">
        <span>
          {info.andavel
            ? 'Terreno livre'
            : info.ehAgua
              ? 'Água (custo/risco)'
              : 'Terreno difícil (custo/risco)'}
        </span>
        <span>
          {fixado ? 'Fixado' : 'Passe ou clique'}
          {info.fluxo > 0.08 ? ` · Fluxo ${Math.round(info.fluxo * 100)}%` : ''}
        </span>
      </div>
    </aside>
  );
}
