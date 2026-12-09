//! Drawing a Pane's frame on a canvas: a fixed monospace grid whose cell size the pane
//! reports sizes for, with the terminal's own colors.
//!
//! A frame is painted cell by cell in row order. A glyph may overhang its cell and the
//! next cell's background paints over that overhang, so rects stay per cell: merging them
//! would change antialiased pixels. Runs of cells that share a fill, font or alpha still
//! set that state once, and rows whose cells did not change keep the pixels they already
//! have, so a pane that changes a line or blinks its cursor repaints only what moved.
//! A canvas the caller resized, a new metrics object, or a freshly loaded font
//! invalidates the kept pixels. `drawFrameTo` renders the same frame into an offscreen
//! canvas, and both paths honour the caller's device-pixel scale.
//! Selected cells invert like Velo for Android (native/src/term/Renderer.zig): the ABI-2
//! selected bit swaps the cell's fg/bg before its paint state is chosen, so a selected cell
//! recolors or breaks a run instead of taking a tint.

import type { Pane } from '../core/loader';

const FONT_STACK = '"JetBrains Mono", "D2Coding", "OpenMono Nerd", "SFMono-Regular", ui-monospace, Menlo, Consolas, "Liberation Mono", monospace';
const CELL_BYTES = 24;
/** Bit 16 of a cell's flags is the core's selected cell (ABI 2). */
const FLAG_SELECTED = 0x10000;
/** Android's faint alpha (Renderer.zig: `fg_a = 140`). */
const FAINT_ALPHA = 140 / 255;

export interface Metrics {
  cellW: number;
  cellH: number;
  fontPx: number;
  baseline: number;
}

/** A 2D target: the pane's canvas, or an OffscreenCanvas the caller drives. */
export type FrameContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

const decoder = new TextDecoder();

/** Glyph availability changes without the frame changing, so a font load invalidates rows. */
let fontEpoch = 0;
if (typeof document !== 'undefined') {
  document.fonts?.addEventListener?.('loadingdone', () => {
    fontEpoch++;
  });
}

export function measureMetrics(ctx: FrameContext, fontPx: number): Metrics {
  ctx.save();
  // Font metrics are CSS px. A device-pixel scale on the context (view.ts sets
  // devicePixelRatio) must not change how wide a cell is.
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.font = `400 ${fontPx}px ${FONT_STACK}`;
  const cellW = Math.max(1, ctx.measureText('MMMMMMMMMM').width / 10);
  ctx.restore();
  const cellH = Math.round(fontPx * 1.32);
  return { cellW, cellH, fontPx, baseline: Math.round(cellH * 0.78) };
}

/** An offscreen target the same size as a pane canvas, or null where OffscreenCanvas is missing. */
export function createOffscreenSurface(
  cssWidth: number,
  cssHeight: number,
  dpr = 1,
): { canvas: OffscreenCanvas; ctx: OffscreenCanvasRenderingContext2D } | null {
  if (typeof OffscreenCanvas === 'undefined') return null;
  const canvas = new OffscreenCanvas(
    Math.max(1, Math.round(cssWidth * dpr)),
    Math.max(1, Math.round(cssHeight * dpr)),
  );
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return null;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return { canvas, ctx };
}

function css(color: number): string {
  return `#${(color & 0xffffff).toString(16).padStart(6, '0')}`;
}

export interface DrawOptions {
  /** Cursor blink phase: false hides a blinking cursor. */
  cursorShown: boolean;
  /**
   * No longer painted: a selected cell inverts its own fg/bg instead of taking a tint.
   * Kept for callers that still pass it until the integration issue drops it.
   */
  selectionColor?: string;
}

/** What the canvas already shows, kept per context. */
interface RenderCache {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  width: number;
  height: number;
  scaleX: number;
  scaleY: number;
  metrics: Metrics;
  cols: number;
  rows: number;
  defaultBg: number;
  defaultFg: number;
  selectionColor: string | undefined;
  fontEpoch: number;
  rowHash: Uint32Array;
  /** Per row: did its double underline paint a line below the cell box? */
  cross: Uint8Array;
  cursorShown: boolean;
  cursorX: number;
  cursorY: number;
  cursorShape: number;
  cursorColor: number;
}

const caches = new WeakMap<FrameContext, RenderCache>();

/** Paint state carried across a frame so equal values do not re-enter the context. */
interface Paint {
  font: string;
  style: string;
  /** The colour `style` came from. */
  color: number;
  alpha: number;
}

function fillColor(ctx: FrameContext, paint: Paint, color: number): void {
  if (paint.color === color) return;
  paint.color = color;
  paint.style = css(color);
  ctx.fillStyle = paint.style;
}

/** One row's cells, hashed so an unchanged row skips its pixels. Text is included: the
 *  core may rewrite a string at the same cell offset without the cell record changing. */
function hashRow(
  view: DataView,
  bytes: Uint8Array,
  text: Uint8Array,
  cols: number,
  row: number,
): number {
  let hash = 0x811c9dc5;
  const start = row * cols * CELL_BYTES;
  const end = start + cols * CELL_BYTES;
  for (let i = start; i < end; i++) hash = Math.imul(hash ^ bytes[i], 0x01000193);
  for (let x = 0; x < cols; x++) {
    const base = start + x * CELL_BYTES;
    const len = view.getUint32(base + 20, true);
    if (len === 0) continue;
    const off = view.getUint32(base + 16, true);
    if (off >= text.length) continue;
    const stop = Math.min(off + len, text.length);
    for (let i = off; i < stop; i++) hash = Math.imul(hash ^ text[i], 0x01000193);
  }
  return hash >>> 0;
}

/** Draw the pane's current frame into a canvas already sized for the grid. */
export function drawFrame(
  ctx: CanvasRenderingContext2D,
  pane: Pane,
  metrics: Metrics,
  options: DrawOptions,
): { cols: number; rows: number } {
  return drawFrameTo(ctx, pane, metrics, options);
}

/** `drawFrame` for any 2D target, including an OffscreenCanvas context. */
export function drawFrameTo(
  ctx: FrameContext,
  pane: Pane,
  metrics: Metrics,
  options: DrawOptions,
): { cols: number; rows: number } {
  const frame = pane.frame();
  const { cols, rows } = frame.summary;
  const cellW = metrics.cellW;
  const cellH = metrics.cellH;
  const view = frame.cells.view;
  const text = frame.cells.text;
  const bytes = new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  const defaultBg = frame.summary.defaultBg;
  const width = cols * cellW;
  const height = rows * cellH;
  const summary = frame.summary;
  const cursorX = summary.cursorX;
  const cursorY = summary.cursorY;
  const cursorShown =
    summary.cursorVisible &&
    options.cursorShown &&
    cursorX >= 0 &&
    cursorY >= 0 &&
    cursorX < cols &&
    cursorY < rows;

  // Keep the caller's device-pixel scale; translations are dropped so the grid starts at
  // the canvas origin.
  const transform = ctx.getTransform();
  const scaleX = transform.a || 1;
  const scaleY = transform.d || 1;

  ctx.save();
  ctx.setTransform(scaleX, 0, 0, scaleY, 0, 0);
  ctx.textBaseline = 'alphabetic';

  const fontPx = metrics.fontPx;
  const fonts: readonly [string, string, string, string] = [
    `400 ${fontPx}px ${FONT_STACK}`,
    `700 ${fontPx}px ${FONT_STACK}`,
    `italic 400 ${fontPx}px ${FONT_STACK}`,
    `italic 700 ${fontPx}px ${FONT_STACK}`,
  ];
  const paint: Paint = { font: '', style: '', color: -2, alpha: 1 };

  // Cells paint strictly in row order: a glyph may overhang its cell, and the next cell's
  // background paints over that overhang. Merging their rects into one fill would change
  // those antialiased pixels and the sub-pixel edge between abutting fills, so only the
  // paint state is batched: consecutive cells that share a fill, font or alpha reuse it.
  const paintRow = (row: number): void => {
    const rowY = row * cellH;
    for (let col = 0; col < cols; col++) {
      const base = row * cols * CELL_BYTES + col * CELL_BYTES;
      let fg = view.getUint32(base, true);
      let bg = view.getUint32(base + 4, true);
      const flags = view.getUint32(base + 8, true);
      const span = view.getUint8(base + 12);
      const textOff = view.getUint32(base + 16, true);
      const textLen = view.getUint32(base + 20, true);
      const px = col * cellW;
      const wide = span === 2 ? 2 : 1;
      if ((flags & FLAG_SELECTED) !== 0) {
        const ink = fg;
        fg = bg;
        bg = ink;
      }
      if (bg !== defaultBg) {
        fillColor(ctx, paint, bg);
        ctx.fillRect(px, rowY, cellW * wide, cellH);
      }
      if (span === 0 || textLen === 0) continue;
      if ((flags & 32) !== 0) continue;
      const chars = decoder.decode(text.subarray(textOff, textOff + textLen));
      const bold = (flags & 1) !== 0;
      const italic = (flags & 2) !== 0;
      const font = fonts[(italic ? 2 : 0) + (bold ? 1 : 0)];
      if (paint.font !== font) { ctx.font = font; paint.font = font; }
      fillColor(ctx, paint, fg);
      if ((flags & 4) !== 0 ? paint.alpha !== FAINT_ALPHA : paint.alpha !== 1) {
        paint.alpha = (flags & 4) !== 0 ? FAINT_ALPHA : 1;
        ctx.globalAlpha = paint.alpha;
      }
      ctx.fillText(chars, px, rowY + metrics.baseline);
      if (paint.alpha !== 1) { ctx.globalAlpha = 1; paint.alpha = 1; }
      const underline = (flags >>> 8) & 0x7;
      if (underline !== 0) {
        fillColor(ctx, paint, fg);
        const underlineY = rowY + metrics.baseline + 2;
        if (underline === 2) ctx.fillRect(px, underlineY, cellW, 2);
        else if (underline === 3) { ctx.fillRect(px, underlineY, cellW, 1); ctx.fillRect(px, underlineY + 2, cellW, 1); }
        else if (underline === 4) { ctx.fillRect(px, underlineY - 1, cellW, 1); ctx.fillRect(px, underlineY + 1, cellW, 1); }
        else ctx.fillRect(px, underlineY, cellW, 1);
      }
      if ((flags & 64) !== 0) { fillColor(ctx, paint, fg); ctx.fillRect(px, rowY + Math.round(cellH * 0.5), cellW, 1); }
      if ((flags & 128) !== 0) { fillColor(ctx, paint, fg); ctx.fillRect(px, rowY + 1, cellW, 1); }
    }
  };

  // Repainting a row must start from the canvas's own base: the background fill is
  // antialiased at the right edge (the grid width is rarely an integer), so a second
  // fill over leftover pixels would accumulate coverage there.
  const clearRow = (row: number): void => {
    ctx.clearRect(0, row * cellH, ctx.canvas.width, cellH);
  };

  // A double underline's second line sits at baseline+4. On a tight grid that line lands
  // in the next row's first pixels, so it belongs to the pixels below its own row: a row
  // repaint re-creates the line from the row above and refills the band it lands in.
  const bandH = Math.max(0, metrics.baseline + 4 - cellH + 1);

  const crossesRow = (row: number): boolean => {
    if (bandH === 0) return false;
    const rowStart = row * cols * CELL_BYTES;
    for (let col = 0; col < cols; col++) {
      const base = rowStart + col * CELL_BYTES;
      if (view.getUint8(base + 12) === 0) continue;
      if (view.getUint32(base + 20, true) === 0) continue;
      const flags = view.getUint32(base + 8, true);
      if ((flags & 32) !== 0) continue;
      if (((flags >>> 8) & 0x7) === 3) return true;
    }
    return false;
  };

  const paintCrossing = (row: number): void => {
    const rowStart = row * cols * CELL_BYTES;
    const y = row * cellH + metrics.baseline + 4;
    for (let col = 0; col < cols; col++) {
      const base = rowStart + col * CELL_BYTES;
      if (view.getUint8(base + 12) === 0) continue;
      if (view.getUint32(base + 20, true) === 0) continue;
      const flags = view.getUint32(base + 8, true);
      if ((flags & 32) !== 0) continue;
      if (((flags >>> 8) & 0x7) !== 3) continue;
      fillColor(ctx, paint, view.getUint32(base + ((flags & FLAG_SELECTED) !== 0 ? 4 : 0), true));
      ctx.fillRect(col * cellW, y, cellW, 1);
    }
  };

  /** A row's (possibly inverted) background over a pixel band, as a full draw would paint
   *  it after the row above. */
  const overlayBand = (row: number, y0: number, y1: number): void => {
    if (y0 >= y1) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, y0, ctx.canvas.width, y1 - y0);
    ctx.clip();
    const rowStart = row * cols * CELL_BYTES;
    for (let col = 0; col < cols; col++) {
      const base = rowStart + col * CELL_BYTES;
      let bg = view.getUint32(base + 4, true);
      if ((view.getUint32(base + 8, true) & FLAG_SELECTED) !== 0) bg = view.getUint32(base, true);
      const span = view.getUint8(base + 12);
      const w = (span === 2 ? 2 : 1) * cellW;
      const px = col * cellW;
      if (bg !== defaultBg) {
        ctx.fillStyle = css(bg);
        ctx.fillRect(px, row * cellH, w, cellH);
      }
    }
    ctx.restore();
    // The clip's save/restore took the context's paint state back with it.
    paint.font = '';
    paint.color = -2;
    paint.style = '';
    paint.alpha = 1;
  };

  const repaintRow = (row: number): void => {
    const crosses = crossesRow(row);
    clearRow(row);
    fillColor(ctx, paint, defaultBg);
    ctx.fillRect(0, row * cellH, width, cellH);
    if (row > 0 && crossesRow(row - 1)) paintCrossing(row - 1);
    paintRow(row);
    if (bandH > 0 && (crosses || cache.cross[row] !== 0)) {
      const y0 = (row + 1) * cellH;
      if (y0 < height) {
        const y1 = Math.min(y0 + bandH, height);
        // A repeated fill at the canvas's fractional right edge would accumulate
        // coverage, so the band is reset to the canvas base first.
        ctx.clearRect(0, y0, ctx.canvas.width, y1 - y0);
        fillColor(ctx, paint, defaultBg);
        ctx.fillRect(0, y0, width, y1 - y0);
        paintCrossing(row);
        if (row + 1 < rows) overlayBand(row + 1, y0, y1);
      }
    }
    cache.cross[row] = crosses ? 1 : 0;
  };

  const previous = caches.get(ctx);
  const reusable =
    previous !== undefined &&
    previous.canvas === ctx.canvas &&
    previous.width === ctx.canvas.width &&
    previous.height === ctx.canvas.height &&
    previous.scaleX === scaleX &&
    previous.scaleY === scaleY &&
    previous.metrics === metrics &&
    previous.cols === cols &&
    previous.rows === rows &&
    previous.defaultBg === defaultBg &&
    previous.defaultFg === summary.defaultFg &&
    previous.selectionColor === options.selectionColor &&
    previous.fontEpoch === fontEpoch &&
    previous.rowHash.length === rows;

  let cache: RenderCache;
  if (previous === undefined || !reusable) {
    cache = {
      canvas: ctx.canvas,
      width: ctx.canvas.width,
      height: ctx.canvas.height,
      scaleX,
      scaleY,
      metrics,
      cols,
      rows,
      defaultBg,
      defaultFg: summary.defaultFg,
      selectionColor: options.selectionColor,
      fontEpoch,
      rowHash: new Uint32Array(rows),
      cross: new Uint8Array(rows),
      cursorShown: false,
      cursorX: -1,
      cursorY: -1,
      cursorShape: -1,
      cursorColor: -1,
    };
    caches.set(ctx, cache);
    fillColor(ctx, paint, defaultBg);
    ctx.fillRect(0, 0, width, height);
    for (let row = 0; row < rows; row++) paintRow(row);
    for (let row = 0; row < rows; row++) {
      cache.rowHash[row] = hashRow(view, bytes, text, cols, row);
      cache.cross[row] = crossesRow(row) ? 1 : 0;
    }
  } else {
    cache = previous;
    let dirty = 0;
    let cursorRepaint = false;
    for (let row = 0; row < rows; row++) {
      const hash = hashRow(view, bytes, text, cols, row);
      if (hash === cache.rowHash[row]) continue;
      cache.rowHash[row] = hash;
      repaintRow(row);
      dirty++;
      if (cursorShown && row === cursorY) cursorRepaint = true;
    }
    // The cursor sits on top of cells: repaint the rows it left and entered.
    if (
      cache.cursorShown !== cursorShown ||
      cache.cursorX !== cursorX ||
      cache.cursorY !== cursorY ||
      cache.cursorShape !== summary.cursorShape ||
      cache.cursorColor !== summary.cursorColor
    ) {
      cursorRepaint = true;
      if (cache.cursorShown && cache.cursorY >= 0 && cache.cursorY < rows) {
        repaintRow(cache.cursorY);
        dirty++;
      }
      if (cursorShown && cursorY !== cache.cursorY) {
        repaintRow(cursorY);
        dirty++;
      }
    }
    if (dirty === 0) {
      ctx.restore();
      return { cols, rows };
    }
    if (cursorShown && !cursorRepaint) {
      // The cells under the cursor are unchanged and the cursor is already on the canvas.
      cache.cursorShown = cursorShown;
      cache.cursorX = cursorX;
      cache.cursorY = cursorY;
      cache.cursorShape = summary.cursorShape;
      cache.cursorColor = summary.cursorColor;
      ctx.restore();
      return { cols, rows };
    }
  }

  if (cursorShown) {
    const px = cursorX * cellW;
    const py = cursorY * cellH;
    fillColor(ctx, paint, summary.cursorColor || summary.defaultFg);
    switch (summary.cursorShape) {
      case 0:
        ctx.fillRect(px, py, 2, cellH);
        break;
      case 2:
        ctx.fillRect(px, py + cellH - 2, cellW, 2);
        break;
      case 3:
        ctx.strokeStyle = css(summary.cursorColor || summary.defaultFg);
        ctx.lineWidth = 1;
        ctx.strokeRect(px + 0.5, py + 0.5, cellW - 1, cellH - 1);
        break;
      default:
        ctx.fillRect(px, py, cellW, cellH);
        break;
    }
  }
  cache.cursorShown = cursorShown;
  cache.cursorX = cursorX;
  cache.cursorY = cursorY;
  cache.cursorShape = summary.cursorShape;
  cache.cursorColor = summary.cursorColor;

  ctx.restore();
  return { cols, rows };
}
