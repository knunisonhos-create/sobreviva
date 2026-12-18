/**
 * Minimapa interativo em Canvas 2D (canto inferior direito).
 * Mostra o mapa por cores de bioma (ou modo atual) com o quadrilátero exato
 * da área visível na câmera isométrica. Clicar ou arrastar move a câmera.
 *
 * O desenho do retângulo da câmera é feito diretamente via ref imperativa
 * para evitar re-renders React a 60 FPS.
 */

import { Crosshair, Minus, Plus, RotateCcw, RotateCw, Route } from 'lucide-react';
import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';
import { clamp } from '../gen/ruido';
import type {
  CanibalTribal,
  CoordTile,
  EstruturaConstruida,
  PontoInteresse,
  TriboIndigena,
  ZonaChuva,
} from '../jogo/tiposJogo';

export interface HandleMinimapa {
  atualizarCantos: (cantos: Array<[number, number]>) => void;
  exportarPng: (seed: string) => void;
}

export interface MarcadoresMinimapa {
  modoJogo: boolean;
  spawn: CoordTile | null;
  jogador: CoordTile | null;
  pois: PontoInteresse[];
  estruturas: EstruturaConstruida[];
  aviao?: CoordTile | null;
  torre?: CoordTile | null;
  zonaResgate?: { centro: CoordTile; raio: number } | null;
  helicoptero?: CoordTile | null;
  trajetoria?: CoordTile[];
  zonasChuva?: ZonaChuva[];
  tribos?: TriboIndigena[];
  canibais?: CanibalTribal[];
}

interface PropsMinimapa {
  rgba: Uint8ClampedArray | null;
  tamanhoMapa: number;
  onIrParaTile: (gx: number, gz: number) => void;
  onCentralizar: () => void;
  onZoom: (fator: number) => void;
  onGirar: (deltaRad: number) => void;
  marcadores?: MarcadoresMinimapa;
  mostrarTrajetoria?: boolean;
  onAlternarTrajetoria?: () => void;
}

const LADO_PX = 168;

export const Minimapa = forwardRef<HandleMinimapa, PropsMinimapa>(function Minimapa(
  {
    rgba,
    tamanhoMapa,
    onIrParaTile,
    onCentralizar,
    onZoom,
    onGirar,
    marcadores,
    mostrarTrajetoria = false,
    onAlternarTrajetoria,
  },
  ref,
) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const cantosRef = useRef<Array<[number, number]> | null>(null);
  const marcadoresRef = useRef<MarcadoresMinimapa | undefined>(marcadores);
  marcadoresRef.current = marcadores;
  const mostrarTrajRef = useRef(mostrarTrajetoria);
  mostrarTrajRef.current = mostrarTrajetoria;
  const arrastandoRef = useRef(false);

  const redesenhar = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#0e2842';
    ctx.fillRect(0, 0, LADO_PX, LADO_PX);

    if (offscreenRef.current) {
      ctx.imageSmoothingEnabled = tamanhoMapa > LADO_PX;
      ctx.drawImage(offscreenRef.current, 0, 0, LADO_PX, LADO_PX);
    }

    // Quadrilátero da área visível da câmera isométrica
    const cantos = cantosRef.current;
    if (cantos && cantos.length === 4) {
      ctx.save();
      ctx.beginPath();
      ctx.moveTo(cantos[0][0] * LADO_PX, cantos[0][1] * LADO_PX);
      ctx.lineTo(cantos[1][0] * LADO_PX, cantos[1][1] * LADO_PX);
      ctx.lineTo(cantos[2][0] * LADO_PX, cantos[2][1] * LADO_PX);
      ctx.lineTo(cantos[3][0] * LADO_PX, cantos[3][1] * LADO_PX);
      ctx.closePath();
      ctx.fillStyle = 'rgba(231, 185, 99, 0.22)';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = '#f4cf7d';
      ctx.stroke();

      // Destaca a borda frontal (topo da tela) para indicar a direção da câmera ao girar
      ctx.beginPath();
      ctx.moveTo(cantos[0][0] * LADO_PX, cantos[0][1] * LADO_PX);
      ctx.lineTo(cantos[1][0] * LADO_PX, cantos[1][1] * LADO_PX);
      ctx.lineWidth = 2.4;
      ctx.strokeStyle = '#fff3cf';
      ctx.stroke();
      ctx.restore();
    }

    // Marcadores de sobrevivência (spawn, torre, avião, zona de resgate, estruturas, POIs e jogador)
    const marc = marcadoresRef.current;
    if (marc && tamanhoMapa > 0) {
      const esc = LADO_PX / tamanhoMapa;

      if (marc.zonasChuva && marc.zonasChuva.length > 0) {
        ctx.save();
        for (const z of marc.zonasChuva) {
          const cx = (z.x + 0.5) * esc;
          const cy = (z.y + 0.5) * esc;
          const r = Math.max(4, z.raio * esc);
          ctx.fillStyle = 'rgba(96, 165, 250, 0.22)';
          ctx.beginPath();
          ctx.arc(cx, cy, r, 0, Math.PI * 2);
          ctx.fill();
          ctx.setLineDash([3, 3]);
          ctx.strokeStyle = 'rgba(147, 197, 253, 0.72)';
          ctx.lineWidth = 1.1;
          ctx.stroke();
        }
        ctx.restore();
      }

      if (marc.tribos && marc.tribos.length > 0) {
        for (const t of marc.tribos) {
          if (marc.modoJogo && !t.descoberta) continue;
          const tx = (t.centro.x + 0.5) * esc;
          const ty = (t.centro.y + 0.5) * esc;
          ctx.save();
          ctx.translate(tx, ty);
          ctx.fillStyle = t.suprimentosColetados ? '#94a3b8' : '#e05a36';
          ctx.strokeStyle = '#0c1218';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(0, -4.2);
          ctx.lineTo(3.8, 3.2);
          ctx.lineTo(-3.8, 3.2);
          ctx.closePath();
          ctx.fill();
          ctx.stroke();
          ctx.restore();
        }
      }

      if (marc.zonaResgate) {
        const zx = (marc.zonaResgate.centro.x + 0.5) * esc;
        const zy = (marc.zonaResgate.centro.y + 0.5) * esc;
        const zr = Math.max(6, marc.zonaResgate.raio * esc);
        ctx.save();
        ctx.fillStyle = 'rgba(52, 232, 158, 0.18)';
        ctx.beginPath();
        ctx.arc(zx, zy, zr, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#34e89e';
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.restore();
      }

      if (marc.spawn) {
        const sx = (marc.spawn.x + 0.5) * esc;
        const sy = (marc.spawn.y + 0.5) * esc;
        ctx.fillStyle = '#0e161e';
        ctx.beginPath();
        ctx.arc(sx, sy, 4.2, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#e7b963';
        ctx.beginPath();
        ctx.arc(sx, sy, 2.8, 0, Math.PI * 2);
        ctx.fill();
      }

      if (marc.torre) {
        const tx = (marc.torre.x + 0.5) * esc;
        const ty = (marc.torre.y + 0.5) * esc;
        ctx.fillStyle = '#0c1218';
        ctx.beginPath();
        ctx.arc(tx, ty, 4.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ff4b3e';
        ctx.beginPath();
        ctx.arc(tx, ty, 3.0, 0, Math.PI * 2);
        ctx.fill();
      }

      if (marc.aviao) {
        const ax = (marc.aviao.x + 0.5) * esc;
        const ay = (marc.aviao.y + 0.5) * esc;
        ctx.save();
        ctx.translate(ax, ay);
        ctx.fillStyle = '#0c1218';
        ctx.fillRect(-4, -4, 8, 8);
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(-2.6, -2.6, 5.2, 5.2);
        ctx.restore();
      }

      if (marc.modoJogo) {
        if (mostrarTrajRef.current && marc.trajetoria && marc.trajetoria.length >= 2) {
          ctx.save();
          ctx.strokeStyle = '#22c55e';
          ctx.lineWidth = 1.6;
          ctx.lineJoin = 'round';
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo((marc.trajetoria[0].x + 0.5) * esc, (marc.trajetoria[0].y + 0.5) * esc);
          for (let i = 1; i < marc.trajetoria.length; i++) {
            ctx.lineTo((marc.trajetoria[i].x + 0.5) * esc, (marc.trajetoria[i].y + 0.5) * esc);
          }
          ctx.stroke();
          ctx.restore();
        }
        for (const e of marc.estruturas) {
          const ex = (e.x + 0.5) * esc;
          const ey = (e.y + 0.5) * esc;
          ctx.fillStyle =
            e.tipo === 'sinalizador'
              ? '#fff0b3'
              : e.tipo === 'jangada'
                ? '#38bdf8'
                : '#42c991';
          ctx.fillRect(ex - 2.2, ey - 2.2, 4.4, 4.4);
        }
        for (const p of marc.pois) {
          if (!p.descoberto || p.coletado) continue;
          const px = (p.x + 0.5) * esc;
          const py = (p.y + 0.5) * esc;
          ctx.save();
          ctx.translate(px, py);
          ctx.rotate(Math.PI / 4);
          ctx.fillStyle = p.tipo === 'cristal_raro' ? '#c992f5' : '#f4c867';
          ctx.fillRect(-2.6, -2.6, 5.2, 5.2);
          ctx.restore();
        }
        if (marc.helicoptero) {
          const hx = (marc.helicoptero.x + 0.5) * esc;
          const hy = (marc.helicoptero.y + 0.5) * esc;
          ctx.save();
          ctx.strokeStyle = '#6ee7b7';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.moveTo(hx - 4, hy);
          ctx.lineTo(hx + 4, hy);
          ctx.moveTo(hx, hy - 4);
          ctx.lineTo(hx, hy + 4);
          ctx.stroke();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(hx, hy, 2, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
        if (marc.canibais && marc.canibais.length > 0 && marc.jogador) {
          for (const c of marc.canibais) {
            if (c.derrotado || c.vida <= 0) continue;
            const dJog = Math.hypot(c.x - marc.jogador.x, c.y - marc.jogador.y);
            const triboDesc = marc.tribos?.some((t) => t.id === c.triboId && t.descoberta);
            if (!c.emPerseguicao && !triboDesc && dJog > 22) continue;
            const cx = (c.x + 0.5) * esc;
            const cy = (c.y + 0.5) * esc;
            ctx.fillStyle = '#0c1218';
            ctx.beginPath();
            ctx.arc(cx, cy, 3.1, 0, Math.PI * 2);
            ctx.fill();
            ctx.fillStyle = '#ef4444';
            ctx.beginPath();
            ctx.arc(cx, cy, 2.0, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        if (marc.jogador) {
          const jx = (marc.jogador.x + 0.5) * esc;
          const jy = (marc.jogador.y + 0.5) * esc;
          ctx.fillStyle = '#0c1218';
          ctx.beginPath();
          ctx.arc(jx, jy, 4.5, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#ffffff';
          ctx.beginPath();
          ctx.arc(jx, jy, 3.0, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Marcador discreto do norte visual isométrico (canto x=0, y=0)
    ctx.fillStyle = 'rgba(10, 16, 22, 0.72)';
    ctx.fillRect(5, 5, 16, 16);
    ctx.fillStyle = '#e7b963';
    ctx.font = '600 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('N', 13, 13.5);
  };

  useEffect(() => {
    if (!rgba || tamanhoMapa <= 0) return;
    const off = document.createElement('canvas');
    off.width = tamanhoMapa;
    off.height = tamanhoMapa;
    const octx = off.getContext('2d');
    if (!octx) return;
    const img = octx.createImageData(tamanhoMapa, tamanhoMapa);
    img.data.set(rgba);
    octx.putImageData(img, 0, 0);
    offscreenRef.current = off;
    redesenhar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rgba, tamanhoMapa]);

  useEffect(() => {
    redesenhar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marcadores, mostrarTrajetoria]);

  useImperativeHandle(ref, () => ({
    atualizarCantos(cantos) {
      cantosRef.current = cantos;
      redesenhar();
    },
    exportarPng(seed) {
      const src = offscreenRef.current;
      if (!src) return;
      const exp = document.createElement('canvas');
      exp.width = 512;
      exp.height = 512;
      const ectx = exp.getContext('2d');
      if (!ectx) return;
      ectx.imageSmoothingEnabled = tamanhoMapa > 512;
      ectx.drawImage(src, 0, 0, 512, 512);
      const url = exp.toDataURL('image/png');
      const a = document.createElement('a');
      const slug = (seed || 'ilha').replace(/[^a-zA-Z0-9_-]+/g, '_');
      a.href = url;
      a.download = `arquipelago-${slug}-minimapa.png`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
    },
  }));

  const moverPorEvento = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const u = clamp((e.clientX - rect.left) / rect.width, 0, 1);
    const v = clamp((e.clientY - rect.top) / rect.height, 0, 1);
    onIrParaTile(u * tamanhoMapa, v * tamanhoMapa);
  };

  return (
    <div className="pointer-events-auto fixed right-4 bottom-16 z-20 hidden flex-col overflow-hidden rounded-lg border border-slate-200/14 bg-[#0e161e]/96 shadow-xl sm:bottom-4 sm:flex">
      <canvas
        ref={canvasRef}
        width={LADO_PX}
        height={LADO_PX}
        aria-label="Minimapa interativo da ilha"
        className="block cursor-crosshair"
        onPointerDown={(e) => {
          arrastandoRef.current = true;
          e.currentTarget.setPointerCapture(e.pointerId);
          moverPorEvento(e);
        }}
        onPointerMove={(e) => {
          if (arrastandoRef.current) moverPorEvento(e);
        }}
        onPointerUp={(e) => {
          arrastandoRef.current = false;
          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        }}
      />
      <div
        className={`grid items-center border-t border-slate-200/10 bg-[#0b1219] px-1 py-1 ${
          marcadores?.modoJogo && onAlternarTrajetoria ? 'grid-cols-6' : 'grid-cols-5'
        }`}
      >
        <button
          type="button"
          onClick={() => onZoom(1 / 1.35)}
          aria-label="Afastar zoom"
          title="Afastar zoom (-)"
          className="flex items-center justify-center rounded p-1.5 text-slate-300 hover:bg-[#1b2937] hover:text-white focus-visible:outline-2 focus-visible:outline-[#e7b963]"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onGirar(-Math.PI / 4)}
          aria-label="Girar câmera à esquerda"
          title="Girar câmera (Q ou botão direito)"
          className="flex items-center justify-center rounded p-1.5 text-slate-300 hover:bg-[#1b2937] hover:text-white focus-visible:outline-2 focus-visible:outline-[#e7b963]"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={onCentralizar}
          aria-label="Centralizar no jogador"
          title="Centralizar no jogador com zoom (Espaço / Home)"
          className="flex items-center justify-center rounded p-1.5 text-slate-300 hover:bg-[#1b2937] hover:text-white focus-visible:outline-2 focus-visible:outline-[#e7b963]"
        >
          <Crosshair className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onGirar(Math.PI / 4)}
          aria-label="Girar câmera à direita"
          title={marcadores?.modoJogo ? 'Girar câmera (R ou botão direito)' : 'Girar câmera (E ou botão direito)'}
          className="flex items-center justify-center rounded p-1.5 text-slate-300 hover:bg-[#1b2937] hover:text-white focus-visible:outline-2 focus-visible:outline-[#e7b963]"
        >
          <RotateCw className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          onClick={() => onZoom(1.35)}
          aria-label="Aproximar zoom"
          title="Aproximar zoom (+)"
          className="flex items-center justify-center rounded p-1.5 text-slate-300 hover:bg-[#1b2937] hover:text-white focus-visible:outline-2 focus-visible:outline-[#e7b963]"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        {marcadores?.modoJogo && onAlternarTrajetoria && (
          <button
            type="button"
            onClick={onAlternarTrajetoria}
            aria-label={mostrarTrajetoria ? 'Ocultar trajetória do jogador' : 'Exibir trajetória do jogador'}
            aria-pressed={mostrarTrajetoria}
            title={mostrarTrajetoria ? 'Ocultar trajetória verde nos tiles' : 'Exibir trajetória verde nos tiles'}
            className={`flex items-center justify-center rounded p-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-[#e7b963] ${
              mostrarTrajetoria
                ? 'bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500/30'
                : 'text-slate-300 hover:bg-[#1b2937] hover:text-white'
            }`}
          >
            <Route className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
});
