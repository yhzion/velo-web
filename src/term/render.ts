//! Drawing a Pane's frame on a canvas: a fixed monospace grid whose cell size the pane
//! reports sizes for, with the terminal's own colors.

import type { Pane } from '../core/loader';

const FONT_STACK = '"JetBrains Mono", "SFMono-Regular", ui-monospace, Menlo, Consolas, "Liberation Mono", monospace';

export interface Metrics {
  cellW: number;
  cellH: number;
  fontPx: number;
  baseline: number;
}

const decoder = new TextDecoder();

export function measureMetrics(ctx: CanvasRenderingContext2D, fontPx: number): Metrics {
  ctx.font = `${fontPx}px ${FONT_STACK}`;
  const cellW = Math.max(1, ctx.measureText('MMMMMMMMMM').width / 10);
  const cellH = Math.round(fontPx * 1.32);
  return { cellW, cellH, fontPx, baseline: Math.round(cellH * 0.78) };
}

function css(color: number): string {
  return `#${(color & 0xffffff).toString(16).padStart(6, '0')}`;
}

export interface DrawOptions {
  /** Cursor blink phase: false hides a blinking cursor. */
  cursorShown: boolean;
  selectionColor: string;
}

/** Draw the pane's current frame into a canvas already sized for the grid. */
export function drawFrame(
  ctx: CanvasRenderingContext2D,
  pane: Pane,
  metrics: Metrics,
  options: DrawOptions,
): { cols: number; rows: number } {
  const frame = pane.frame();
  const { cols, rows } = frame.summary;
  const cell = { w: metrics.cellW, h: metrics.cellH };
  const width = cols * cell.w;
  const height = rows * cell.h;

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = css(frame.summary.defaultBg);
  ctx.fillRect(0, 0, width, height);
  ctx.textBaseline = 'alphabetic';

  const view = frame.cells.view;
  const text = frame.cells.text;
  const defaultFg = frame.summary.defaultFg;
  const defaultBg = frame.summary.defaultBg;

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const base = (y * cols + x) * 24;
      const fg = view.getUint32(base, true);
      const bg = view.getUint32(base + 4, true);
      const flags = view.getUint32(base + 8, true);
      const span = view.getUint8(base + 12);
      const textOff = view.getUint32(base + 16, true);
      const textLen = view.getUint32(base + 20, true);
      const px = x * cell.w;
      const py = y * cell.h;
      const selected = (flags & 0x10000) !== 0;

      if (bg !== defaultBg) {
        ctx.fillStyle = css(bg);
        ctx.fillRect(px, py, cell.w * (span === 2 ? 2 : 1), cell.h);
      }
      if (selected) {
        ctx.fillStyle = options.selectionColor;
        ctx.fillRect(px, py, cell.w * (span === 2 ? 2 : 1), cell.h);
      }
      if (span === 0 || textLen === 0) continue;

      const bold = (flags & 1) !== 0;
      const italic = (flags & 2) !== 0;
      const faint = (flags & 4) !== 0;
      const invisible = (flags & 32) !== 0;
      if (invisible) continue;

      const chars = decoder.decode(text.subarray(textOff, textOff + textLen));
      ctx.font = `${italic ? 'italic ' : ''}${bold ? '700 ' : '400 '}${metrics.fontPx}px ${FONT_STACK}`;
      ctx.fillStyle = css(fg);
      ctx.globalAlpha = faint ? 0.55 : 1;
      ctx.fillText(chars, px, py + metrics.baseline);
      ctx.globalAlpha = 1;

      const underline = (flags >>> 8) & 0x7;
      if (underline !== 0) {
        ctx.fillStyle = css(fg);
        const underlineY = py + metrics.baseline + 2;
        if (underline === 2) {
          ctx.fillRect(px, underlineY, cell.w, 2);
        } else if (underline === 3) {
          ctx.fillRect(px, underlineY, cell.w, 1);
          ctx.fillRect(px, underlineY + 2, cell.w, 1);
        } else if (underline === 4) {
          ctx.fillRect(px, underlineY - 1, cell.w, 1);
          ctx.fillRect(px, underlineY + 1, cell.w, 1);
        } else {
          ctx.fillRect(px, underlineY, cell.w, 1);
        }
      }
      if ((flags & 64) !== 0) {
        ctx.fillStyle = css(fg);
        ctx.fillRect(px, py + Math.round(cell.h * 0.5), cell.w, 1);
      }
      if ((flags & 128) !== 0) {
        ctx.fillStyle = css(fg);
        ctx.fillRect(px, py + 1, cell.w, 1);
      }
    }
  }

  if (frame.summary.cursorVisible && options.cursorShown) {
    const cx = frame.summary.cursorX;
    const cy = frame.summary.cursorY;
    if (cx >= 0 && cy >= 0 && cx < cols && cy < rows) {
      const px = cx * cell.w;
      const py = cy * cell.h;
      ctx.fillStyle = css(frame.summary.cursorColor || defaultFg);
      switch (frame.summary.cursorShape) {
        case 0:
          ctx.fillRect(px, py, 2, cell.h);
          break;
        case 2:
          ctx.fillRect(px, py + cell.h - 2, cell.w, 2);
          break;
        case 3:
          ctx.strokeStyle = css(frame.summary.cursorColor || defaultFg);
          ctx.lineWidth = 1;
          ctx.strokeRect(px + 0.5, py + 0.5, cell.w - 1, cell.h - 1);
          break;
        default:
          ctx.fillRect(px, py, cell.w, cell.h);
          break;
      }
    }
  }

  ctx.restore();
  return { cols, rows };
}
