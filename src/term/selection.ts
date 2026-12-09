//! A pane's selection as the user's finger sees it: the two grips over the range the core
//! holds, the tap count that makes one cell a word or a line, and the pane steps that drag a
//! grip. The geometry and the rules are velo-android's (ui/SelectionHandles.kt and
//! ui/TerminalViews.kt): anchors are cell edges in pane-local px, a grip is a 8 dp knob with a
//! 48 dp grab target, and a double or triple tap is counted here because a touch's PointerEvent
//! always reports detail 1.

import type { Frame, Pane } from '../core/loader';
import type { Metrics } from './render';

export type SelectionEnd = 'start' | 'end';

/** The ordered range's visible endpoints in pane-local CSS px: cell edges, not a rectangle
 *  (on a soft wrap the end can sit left of the start). */
export interface SelectionBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** velo-web's renderer marks a selected cell in the frame's flags (`render.ts`). */
const SELECTED = 0x10000;

/**
 * The range the core's frame marks, or null when nothing on screen is selected. The start is
 * the topmost selected row's first selected cell; the end the bottommost row's last, whose
 * soft-wrapped tail counts to its glyph's edge.
 */
export function selectionBounds(frame: Frame, metrics: Metrics): SelectionBounds | null {
  const { cols, rows, view } = frame.cells;
  const cellW = metrics.cellW;
  const cellH = metrics.cellH;
  const selected = (x: number, y: number): boolean => view.getUint32((y * cols + x) * 24 + 8, true) & SELECTED ? true : false;
  const span = (x: number, y: number): number => view.getUint8((y * cols + x) * 24 + 12);

  let firstRow = -1;
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      if (!selected(x, y)) continue;
      firstRow = y;
      break;
    }
    if (firstRow >= 0) break;
  }
  if (firstRow < 0) return null;

  let lastRow = firstRow;
  for (let y = rows - 1; y >= firstRow; y--) {
    let any = false;
    for (let x = 0; x < cols; x++) {
      if (!selected(x, y)) continue;
      any = true;
      break;
    }
    if (any) {
      lastRow = y;
      break;
    }
  }

  let firstCol = -1;
  for (let x = 0; x < cols; x++) {
    if (selected(x, firstRow)) {
      firstCol = x;
      break;
    }
  }
  let lastCol = -1;
  for (let x = cols - 1; x >= 0; x--) {
    if (selected(x, lastRow)) {
      lastCol = x;
      break;
    }
  }
  if (firstCol < 0 || lastCol < 0) return null;

  // A wide glyph's spacer tail is selected with its owner: the range ends past the tail.
  const tail = span(lastCol, lastRow);
  const right = (lastCol + (tail === 0 ? 1 : tail === 2 ? 2 : 1)) * cellW;
  return {
    left: firstCol * cellW,
    top: (firstRow + 1) * cellH,
    right,
    bottom: (lastRow + 1) * cellH,
  };
}

/**
 * One press's place in a run of taps: a second and third press within the double tap timeout
 * and slop selects a word and then a line, as Android's ClickCount does. A touch's
 * PointerEvent carries no count, so the pane counts here.
 */
export class ClickCount {
  private count = 0;
  private lastAt = 0;
  private lastX = 0;
  private lastY = 0;

  constructor(private readonly timeoutMs = 300, private readonly slopPx = 24) { }

  press(at: number, x: number, y: number): number {
    const dx = x - this.lastX;
    const dy = y - this.lastY;
    const next = this.count > 0 && at - this.lastAt >= 0 && at - this.lastAt <= this.timeoutMs
      && dx * dx + dy * dy <= this.slopPx * this.slopPx;
    this.count = next ? Math.min(this.count + 1, 3) : 1;
    this.lastAt = at;
    this.lastX = x;
    this.lastY = y;
    return this.count;
  }

  reset(): void {
    this.count = 0;
  }
}

/**
 * The two grips over a range, in pane-local px: a knob at the start's bottom-left cell edge
 * moved out by the radius, and one at the end's bottom-right. A grab can start anywhere in a
 * 48 dp target and keeps its offset, so a drag reports a point just inside the same cell.
 */
export class SelectionHandles {
  private bounds: SelectionBounds | null = null;
  private width = 0;
  private height = 0;
  private dx = 0;
  private dy = 0;
  /** 8 dp, the knob's radius on Android. */
  readonly radius = 8;

  place(bounds: SelectionBounds, width: number, height: number): void {
    this.bounds = bounds;
    this.width = width;
    this.height = height;
  }

  clear(): void {
    this.bounds = null;
  }

  get placed(): boolean {
    return this.bounds !== null;
  }

  edgeX(end: SelectionEnd): number {
    if (!this.bounds) return 0;
    return end === 'start' ? this.bounds.left : this.bounds.right;
  }

  edgeY(end: SelectionEnd): number {
    if (!this.bounds) return 0;
    return end === 'start' ? this.bounds.top : this.bounds.bottom;
  }

  private inside(value: number, extent: number): number {
    const inset = Math.min(this.radius, extent / 2);
    return Math.max(inset, Math.min(extent - inset, value));
  }

  knobX(end: SelectionEnd): number {
    return this.inside(this.edgeX(end) + (end === 'start' ? -this.radius : this.radius), this.width);
  }

  knobY(end: SelectionEnd): number {
    // Both knobs hang below their row's edge, as the Android grips do.
    return this.inside(this.edgeY(end) + this.radius, this.height);
  }

  /** The grip within three radii of (x, y), or null. */
  hit(x: number, y: number): SelectionEnd | null {
    if (!this.bounds) return null;
    const distance = (end: SelectionEnd): number => {
      const xd = x - this.knobX(end);
      const yd = y - this.knobY(end);
      return xd * xd + yd * yd;
    };
    const start = distance('start');
    const end = distance('end');
    if (Math.min(start, end) > this.radius * this.radius * 9) return null;
    return start <= end ? 'start' : 'end';
  }

  grab(end: SelectionEnd, x: number, y: number): void {
    this.dx = this.edgeX(end) - x + (end === 'start' ? 1 : -1);
    this.dy = this.edgeY(end) - y - 1;
  }

  cellX(x: number): number {
    return x + this.dx;
  }

  cellY(y: number): number {
    return y + this.dy;
  }
}

/**
 * Drag one grip to pane-local core point (x, y), keeping the other end where it is. The wasm
 * ABI has no per-handle export (velo-android's is JNI-only), so the range is rebuilt from the
 * kept end: a press there and a drag to the point. A point on the kept end's own cell selects
 * that cell with the press alone; pressing and dragging back onto a press's cell selects
 * nothing, which would end the range instead of shrinking it to one cell.
 */
export function moveSelectionHandle(
  pane: Pane,
  end: SelectionEnd,
  x: number,
  y: number,
  otherX: number,
  otherY: number,
  cellW: number,
  cellH: number,
): void {
  const sameCell = Math.floor(x / cellW) === Math.floor(otherX / cellW)
    && Math.floor(y / cellH) === Math.floor(otherY / cellH);
  if (sameCell) {
    pane.pointerSelect(0, x, y, 1, false);
    return;
  }
  if (end === 'start') {
    pane.pointerSelect(0, x, y, 1, false);
    pane.pointerSelect(1, otherX, otherY, 1, false);
  } else {
    pane.pointerSelect(0, otherX, otherY, 1, false);
    pane.pointerSelect(1, x, y, 1, false);
  }
}
