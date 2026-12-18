/**
 * Gerador procedural do atlas de texturas indexado pelo ID/índice de cada tile.
 * Cada célula tem 64×64 px (56×56 úteis + 4 px de sangria extrudada nas bordas
 * para eliminar vazamento de mipmap/filtragem linear).
 *
 * Para substituir por arte PNG final no futuro, basta carregar a imagem no mesmo
 * layout de grade (ATLAS_COLUNAS × ATLAS_COLUNAS) sem alterar nenhuma lógica.
 */

import * as THREE from 'three';
import {
  ATLAS_CELULA_PX,
  ATLAS_COLUNAS,
  ATLAS_SANGRIA_PX,
  INDICE_TEXTURA_PAREDE,
  LISTA_TILES,
} from '../dados/tiles';
import { ajustarLuminosidadeHex, hashSeed, mulberry32 } from '../gen/ruido';
import type { DefinicaoTile } from '../tipos';

function desenharDetalhe(
  ctx: CanvasRenderingContext2D,
  def: DefinicaoTile,
  ox: number,
  oy: number,
  tam: number,
  rng: () => number,
): void {
  const clara = ajustarLuminosidadeHex(def.cor, 1.16);
  const maisClara = ajustarLuminosidadeHex(def.cor, 1.28);
  const escura = ajustarLuminosidadeHex(def.cor, 0.82);
  const muitoEscura = ajustarLuminosidadeHex(def.cor, 0.66);

  const dot = (x: number, y: number, r: number, cor: string, alpha = 0.7) => {
    ctx.globalAlpha = alpha;
    ctx.fillStyle = cor;
    ctx.beginPath();
    ctx.arc(ox + x, oy + y, r, 0, Math.PI * 2);
    ctx.fill();
  };

  const linha = (x1: number, y1: number, x2: number, y2: number, cor: string, w = 1.2, alpha = 0.65) => {
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = cor;
    ctx.lineWidth = w;
    ctx.beginPath();
    ctx.moveTo(ox + x1, oy + y1);
    ctx.lineTo(ox + x2, oy + y2);
    ctx.stroke();
  };

  switch (def.detalhe) {
    case 'grama':
    case 'grama_alta': {
      const qtd = def.detalhe === 'grama_alta' ? 22 : 13;
      const altMax = def.detalhe === 'grama_alta' ? 8 : 5;
      for (let i = 0; i < qtd; i++) {
        const x = 4 + rng() * (tam - 8);
        const y = 7 + rng() * (tam - 10);
        const h = 3 + rng() * altMax;
        linha(x, y, x - 1.5 + rng() * 3, y - h, rng() > 0.4 ? clara : escura, 1.3, 0.55);
      }
      break;
    }
    case 'flores':
    case 'flores_tropicais':
    case 'flores_secas': {
      const paleta =
        def.detalhe === 'flores_tropicais'
          ? ['#ff6f61', '#ffd166', '#ff8fb1', '#fff3b0']
          : def.detalhe === 'flores_secas'
            ? ['#f2e2b6', '#e0a458', '#d97a54']
            : ['#fff7d6', '#ffd166', '#f4978e', '#a9def9', '#e4c1f9'];
      for (let i = 0; i < 10; i++) {
        const x = 5 + rng() * (tam - 10);
        const y = 5 + rng() * (tam - 10);
        linha(x, y + 3, x, y, escura, 1.0, 0.45);
        dot(x, y, 1.8 + rng() * 1.1, paleta[Math.floor(rng() * paleta.length)], 0.9);
      }
      break;
    }
    case 'samambaias':
    case 'folhagem': {
      for (let i = 0; i < 11; i++) {
        const x = 6 + rng() * (tam - 12);
        const y = 6 + rng() * (tam - 12);
        const ang = rng() * Math.PI * 2;
        ctx.save();
        ctx.translate(ox + x, oy + y);
        ctx.rotate(ang);
        ctx.globalAlpha = 0.52;
        ctx.fillStyle = rng() > 0.45 ? clara : escura;
        ctx.beginPath();
        ctx.ellipse(0, 0, 5 + rng() * 3, 2.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }
      break;
    }
    case 'trevo': {
      for (let i = 0; i < 14; i++) {
        const x = 6 + rng() * (tam - 12);
        const y = 6 + rng() * (tam - 12);
        dot(x - 1.4, y, 1.5, clara, 0.55);
        dot(x + 1.4, y, 1.5, clara, 0.55);
        dot(x, y - 1.4, 1.5, escura, 0.45);
      }
      break;
    }
    case 'duna_ondas': {
      ctx.lineCap = 'round';
      for (let y = 8; y < tam - 4; y += 11) {
        ctx.globalAlpha = 0.36;
        ctx.strokeStyle = clara;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(ox + 2, oy + y);
        ctx.quadraticCurveTo(ox + tam * 0.5, oy + y - 4, ox + tam - 2, oy + y + 1);
        ctx.stroke();

        ctx.strokeStyle = escura;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(ox + 2, oy + y + 2.4);
        ctx.quadraticCurveTo(ox + tam * 0.5, oy + y - 1.5, ox + tam - 2, oy + y + 3.4);
        ctx.stroke();
      }
      break;
    }
    case 'areia_conchas': {
      for (let i = 0; i < 8; i++) {
        const x = 6 + rng() * (tam - 12);
        const y = 6 + rng() * (tam - 12);
        dot(x, y, 1.6 + rng() * 1.2, rng() > 0.5 ? '#f7f1e3' : '#e8c4b8', 0.85);
      }
      break;
    }
    case 'algas': {
      for (let i = 0; i < 9; i++) {
        const x = 5 + rng() * (tam - 10);
        const y = 5 + rng() * (tam - 10);
        dot(x, y, 2.5 + rng() * 3, '#587842', 0.45);
      }
      break;
    }
    case 'rachaduras': {
      for (let i = 0; i < 6; i++) {
        let x = 6 + rng() * (tam - 12);
        let y = 6 + rng() * (tam - 12);
        ctx.globalAlpha = 0.5;
        ctx.strokeStyle = muitoEscura;
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(ox + x, oy + y);
        for (let s = 0; s < 3; s++) {
          x += (rng() - 0.5) * 14;
          y += (rng() - 0.5) * 14;
          ctx.lineTo(ox + x, oy + y);
        }
        ctx.stroke();
      }
      break;
    }
    case 'sal': {
      for (let i = 0; i < 20; i++) {
        dot(4 + rng() * (tam - 8), 4 + rng() * (tam - 8), 1.0 + rng() * 1.6, '#ffffff', 0.55);
      }
      break;
    }
    case 'musgo':
    case 'liquen': {
      for (let i = 0; i < 10; i++) {
        dot(6 + rng() * (tam - 12), 6 + rng() * (tam - 12), 2.5 + rng() * 3.8, rng() > 0.4 ? clara : escura, 0.42);
      }
      break;
    }
    case 'cogumelos': {
      for (let i = 0; i < 5; i++) {
        const x = 8 + rng() * (tam - 16);
        const y = 8 + rng() * (tam - 16);
        dot(x, y + 1.5, 1.2, '#ede0c8', 0.9);
        dot(x, y, 2.5, def.id.includes('gigantes') ? '#9e7bb0' : '#c95c48', 0.9);
      }
      break;
    }
    case 'mirtilos': {
      for (let i = 0; i < 12; i++) {
        dot(5 + rng() * (tam - 10), 5 + rng() * (tam - 10), 1.6, '#485994', 0.85);
      }
      break;
    }
    case 'agulhas': {
      for (let i = 0; i < 22; i++) {
        const x = 4 + rng() * (tam - 8);
        const y = 4 + rng() * (tam - 8);
        const a = rng() * Math.PI;
        linha(x - Math.cos(a) * 3, y - Math.sin(a) * 3, x + Math.cos(a) * 3, y + Math.sin(a) * 3, rng() > 0.5 ? '#6e5034' : escura, 1.0, 0.5);
      }
      break;
    }
    case 'neve': {
      for (let i = 0; i < 14; i++) {
        dot(5 + rng() * (tam - 10), 5 + rng() * (tam - 10), 2 + rng() * 4.5, '#ffffff', 0.45);
      }
      break;
    }
    case 'gelo': {
      for (let i = 0; i < 5; i++) {
        const x = 6 + rng() * (tam - 18);
        const y = 6 + rng() * (tam - 18);
        linha(x, y, x + 8 + rng() * 10, y + 6 + rng() * 8, '#eef9ff', 1.4, 0.7);
      }
      break;
    }
    case 'lama':
    case 'pocas': {
      for (let i = 0; i < 6; i++) {
        const x = 8 + rng() * (tam - 16);
        const y = 8 + rng() * (tam - 16);
        ctx.globalAlpha = def.detalhe === 'pocas' ? 0.55 : 0.32;
        ctx.fillStyle = def.detalhe === 'pocas' ? '#5c7c85' : muitoEscura;
        ctx.beginPath();
        ctx.ellipse(ox + x, oy + y, 4 + rng() * 5, 2.5 + rng() * 3, rng(), 0, Math.PI * 2);
        ctx.fill();
      }
      break;
    }
    case 'pedras':
    case 'cascalho': {
      const qtd = def.detalhe === 'cascalho' ? 24 : 10;
      const rMax = def.detalhe === 'cascalho' ? 2.0 : 4.2;
      for (let i = 0; i < qtd; i++) {
        const x = 5 + rng() * (tam - 10);
        const y = 5 + rng() * (tam - 10);
        const rad = 1.2 + rng() * rMax;
        dot(x + 0.7, y + 0.9, rad, muitoEscura, 0.45);
        dot(x, y, rad, rng() > 0.45 ? clara : escura, 0.8);
      }
      break;
    }
    case 'rocha_veios': {
      for (let i = 0; i < 4; i++) {
        const y = 6 + rng() * (tam - 12);
        linha(2, y, tam - 2, y + (rng() - 0.5) * 14, i % 2 === 0 ? maisClara : muitoEscura, 1.8, 0.42);
      }
      break;
    }
    case 'cristal': {
      for (let i = 0; i < 6; i++) {
        dot(8 + rng() * (tam - 16), 8 + rng() * (tam - 16), 2.5 + rng() * 2, '#d4a6ff', 0.85);
      }
      break;
    }
    case 'minerio': {
      for (let i = 0; i < 8; i++) {
        dot(6 + rng() * (tam - 12), 6 + rng() * (tam - 12), 2.0, rng() > 0.5 ? '#d9a441' : '#8fb7d6', 0.88);
      }
      break;
    }
    case 'trilha': {
      ctx.globalAlpha = 0.45;
      ctx.fillStyle = clara;
      ctx.fillRect(ox + 10, oy + 12, tam - 20, tam - 24);
      for (let i = 0; i < 10; i++) {
        dot(8 + rng() * (tam - 16), 8 + rng() * (tam - 16), 1.4, escura, 0.55);
      }
      break;
    }
    case 'arado': {
      for (let y = 6; y < tam - 4; y += 7) {
        linha(3, y, tam - 3, y, muitoEscura, 2.0, 0.4);
        linha(3, y + 2, tam - 3, y + 2, clara, 1.2, 0.35);
      }
      break;
    }
    case 'raizes':
    case 'trepadeiras': {
      for (let i = 0; i < 6; i++) {
        const x = 4 + rng() * (tam - 8);
        const y = 4 + rng() * (tam - 8);
        linha(x, y, x + (rng() - 0.5) * 20, y + (rng() - 0.5) * 20, def.detalhe === 'raizes' ? '#523b28' : '#2c6932', 1.8, 0.6);
      }
      break;
    }
    case 'tronco': {
      ctx.save();
      ctx.translate(ox + tam * 0.5, oy + tam * 0.5);
      ctx.rotate(0.45);
      ctx.globalAlpha = 0.72;
      ctx.fillStyle = '#5c432e';
      ctx.fillRect(-16, -4, 32, 8);
      ctx.restore();
      break;
    }
    case 'osso': {
      linha(tam * 0.35, tam * 0.45, tam * 0.65, tam * 0.55, '#f0ead8', 2.4, 0.9);
      dot(tam * 0.35, tam * 0.45, 2.2, '#f0ead8', 0.9);
      dot(tam * 0.65, tam * 0.55, 2.2, '#f0ead8', 0.9);
      break;
    }
    case 'ruina': {
      ctx.globalAlpha = 0.68;
      ctx.strokeStyle = '#9aa092';
      ctx.lineWidth = 3;
      ctx.strokeRect(ox + 12, oy + 12, tam - 24, tam - 24);
      break;
    }
    case 'toca':
    case 'caverna': {
      dot(tam * 0.5, tam * 0.52, def.detalhe === 'caverna' ? 11 : 7, '#221c18', 0.82);
      break;
    }
    case 'formigueiro': {
      dot(tam * 0.5, tam * 0.5, 11, '#9c5c34', 0.75);
      dot(tam * 0.5, tam * 0.5, 4, '#4d2b16', 0.8);
      break;
    }
    case 'ninho': {
      dot(tam * 0.5, tam * 0.5, 8, '#9c7e4c', 0.8);
      dot(tam * 0.46, tam * 0.48, 2, '#f4efe1', 0.95);
      dot(tam * 0.54, tam * 0.52, 2, '#f4efe1', 0.95);
      break;
    }
    case 'vitorias_regias': {
      for (let i = 0; i < 4; i++) {
        dot(10 + rng() * (tam - 20), 10 + rng() * (tam - 20), 4.5, '#55964e', 0.72);
      }
      break;
    }
    case 'juncos': {
      for (let i = 0; i < 12; i++) {
        const x = 6 + rng() * (tam - 12);
        const y = 12 + rng() * (tam - 16);
        linha(x, y, x + (rng() - 0.5) * 3, y - 9, '#5e7e46', 1.4, 0.7);
      }
      break;
    }
    case 'recife': {
      const corais = ['#e0897c', '#e6b873', '#8cd1b8', '#c496c9'];
      for (let i = 0; i < 10; i++) {
        dot(6 + rng() * (tam - 12), 6 + rng() * (tam - 12), 2.5 + rng() * 3, corais[i % corais.length], 0.6);
      }
      break;
    }
    case 'espuma': {
      for (let i = 0; i < 10; i++) {
        dot(5 + rng() * (tam - 10), 5 + rng() * (tam - 10), 2 + rng() * 2.5, clara, 0.30);
      }
      break;
    }
    case 'neblina': {
      for (let i = 0; i < 6; i++) {
        dot(8 + rng() * (tam - 16), 8 + rng() * (tam - 16), 6 + rng() * 6, '#d6e3db', 0.25);
      }
      break;
    }
    default:
      break;
  }
  ctx.globalAlpha = 1;
}

/** Copia os pixels da borda da área útil (56×56) para a sangria de 4px ao redor. */
function extrudarSangria(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  cel: number,
  pad: number,
): void {
  const inner = cel - pad * 2;
  const ix = cx + pad;
  const iy = cy + pad;
  // Topo e base
  ctx.drawImage(ctx.canvas, ix, iy, inner, 1, ix, cy, inner, pad);
  ctx.drawImage(ctx.canvas, ix, iy + inner - 1, inner, 1, ix, iy + inner, inner, pad);
  // Esquerda e direita (incluindo cantos)
  ctx.drawImage(ctx.canvas, ix, cy, 1, cel, cx, cy, pad, cel);
  ctx.drawImage(ctx.canvas, ix + inner - 1, cy, 1, cel, ix + inner, cy, pad, cel);
}

/** Cria e retorna a `THREE.CanvasTexture` do atlas completo de tiles. */
export function criarAtlasTexturas(anisotropiaMax: number): THREE.CanvasTexture {
  const cel = ATLAS_CELULA_PX;
  const pad = ATLAS_SANGRIA_PX;
  const inner = cel - pad * 2;
  const tamanhoPx = ATLAS_COLUNAS * cel;

  const canvas = document.createElement('canvas');
  canvas.width = tamanhoPx;
  canvas.height = tamanhoPx;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#14385c';
  ctx.fillRect(0, 0, tamanhoPx, tamanhoPx);

  for (const def of LISTA_TILES) {
    const col = def.indice % ATLAS_COLUNAS;
    const lin = (def.indice / ATLAS_COLUNAS) | 0;
    const cx = col * cel;
    const cy = lin * cel;
    const ix = cx + pad;
    const iy = cy + pad;
    const rng = mulberry32(hashSeed(def.id));

    // Cor base preenchida na célula inteira
    ctx.fillStyle = def.cor;
    ctx.fillRect(cx, cy, cel, cel);

    // Granulação pictórica sutil (quebra o aspecto plástico de cor chapada)
    const clara = ajustarLuminosidadeHex(def.cor, 1.07);
    const escura = ajustarLuminosidadeHex(def.cor, 0.93);
    for (let g = 0; g < 32; g++) {
      ctx.globalAlpha = 0.22;
      ctx.fillStyle = g % 2 === 0 ? clara : escura;
      const gx = ix + rng() * (inner - 4);
      const gy = iy + rng() * (inner - 4);
      const gw = 2 + rng() * 5;
      const gh = 2 + rng() * 5;
      ctx.fillRect(gx, gy, gw, gh);
    }
    ctx.globalAlpha = 1;

    // Detalhe característico do tile (flores, ondas de duna, rachaduras, conchas, etc.)
    ctx.save();
    ctx.beginPath();
    ctx.rect(ix, iy, inner, inner);
    ctx.clip();
    desenharDetalhe(ctx, def, ix, iy, inner, rng);

    // Chanfro isométrico ultra-discreto nas bordas do tile (realça o encaixe sem criar grade forte)
    if (!def.ehAgua) {
      ctx.globalAlpha = 0.14;
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(ix + 0.75, iy + inner - 0.75);
      ctx.lineTo(ix + 0.75, iy + 0.75);
      ctx.lineTo(ix + inner - 0.75, iy + 0.75);
      ctx.stroke();

      ctx.globalAlpha = 0.16;
      ctx.strokeStyle = def.corBorda;
      ctx.beginPath();
      ctx.moveTo(ix + inner - 0.75, iy + 0.75);
      ctx.lineTo(ix + inner - 0.75, iy + inner - 0.75);
      ctx.lineTo(ix + 0.75, iy + inner - 0.75);
      ctx.stroke();
    }
    ctx.restore();
    ctx.globalAlpha = 1;

    extrudarSangria(ctx, cx, cy, cel, pad);
  }

  // Célula extra: textura neutra estratificada (tons de branco/cinza claro) para paredes laterais
  {
    const col = INDICE_TEXTURA_PAREDE % ATLAS_COLUNAS;
    const lin = (INDICE_TEXTURA_PAREDE / ATLAS_COLUNAS) | 0;
    const cx = col * cel;
    const cy = lin * cel;
    const ix = cx + pad;
    const iy = cy + pad;
    const rng = mulberry32(99173);

    ctx.fillStyle = '#ececec';
    ctx.fillRect(cx, cy, cel, cel);

    // Faixas horizontais sutis simulando estratos de solo/rocha
    for (let y = 0; y < inner; y += 6) {
      const lum = Math.round(218 + (rng() - 0.5) * 32);
      ctx.fillStyle = `rgb(${lum},${lum},${lum})`;
      ctx.fillRect(ix, iy + y, inner, 6);
    }
    // Borda superior ligeiramente iluminada
    ctx.fillStyle = '#fafafa';
    ctx.fillRect(ix, iy, inner, 4);
    // Pequenas fissuras verticais
    ctx.globalAlpha = 0.16;
    ctx.fillStyle = '#808080';
    for (let i = 0; i < 12; i++) {
      ctx.fillRect(ix + rng() * (inner - 2), iy + rng() * (inner - 10), 1.5, 4 + rng() * 10);
    }
    ctx.globalAlpha = 1;
    extrudarSangria(ctx, cx, cy, cel, pad);
  }

  const textura = new THREE.CanvasTexture(canvas);
  textura.colorSpace = THREE.SRGBColorSpace;
  textura.generateMipmaps = true;
  textura.minFilter = THREE.LinearMipmapLinearFilter;
  textura.magFilter = THREE.LinearFilter;
  textura.wrapS = THREE.ClampToEdgeWrapping;
  textura.wrapT = THREE.ClampToEdgeWrapping;
  textura.anisotropy = Math.min(8, Math.max(1, anisotropiaMax));
  textura.needsUpdate = true;
  return textura;
}
