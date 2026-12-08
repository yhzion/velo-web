//! Split-tree geometry: the divider handles of a tiled layout, what a drag does to a
//! split's ratio, and the `session.resize_pane` request the drag leaves behind.
//!
//! The layout tree arrives in fractions of the layer's box (`LayoutNode.rect`); these
//! helpers turn it into the pixel box the panes are drawn in, so a pointer position
//! taken from the DOM can be compared with a handle and turned into a ratio directly.

import type { LayoutNode, SplitNode } from '../rex/types';

/** A split keeps each side at least this share of its axis (Velo's clamp). */
export const MIN_SPLIT_RATIO = 0.05;
/** The largest share one side of a split may take. */
export const MAX_SPLIT_RATIO = 0.95;
/** Default thickness, in px, of a divider's hit area, centered on the gap. */
export const DIVIDER_THICKNESS = 10;
/** Pointer travel, in px along the split's axis, before a press becomes a drag. */
export const DIVIDER_DRAG_THRESHOLD = 3;
/** A drag ending this close to its starting ratio sends no request. */
export const RATIO_EPSILON = 0.001;

/** A split's axis: `horizontal` puts the panes side by side, `vertical` stacks them. */
export type SplitDirection = SplitNode['direction'];

/** The pixel box a layout node is drawn in: a layer's bounds on screen. */
export interface LayoutBox {
  width: number;
  height: number;
}

/** A pointer position in the same space as `LayoutBox` (layer-relative px). */
export interface Point {
  x: number;
  y: number;
}

/** `[x, y, width, height]`, in layer-relative px. */
export type Rect = [number, number, number, number];

/** One split's drag handle: the two panes that meet at the gap and where the gap sits. */
export interface SplitDivider {
  /** The server's id for the split, when it sent one. */
  splitId: string | null;
  direction: SplitDirection;
  /** Last pane of the split's first side, as `session.resize_pane` names it. */
  beforeBlockId: string;
  /** First pane of the split's second side, as `session.resize_pane` names it. */
  afterBlockId: string;
  /** The split's server ratio, clamped to the allowed range. */
  ratio: number;
  /** Midpoint of the gap along the split's axis, in px. */
  position: number;
  /** The split's length along its axis, in px: the denominator while dragging. */
  extent: number;
  /** The handle's hit area, in px, centered on `position`. */
  rect: Rect;
}

/** `session.resize_pane` as Rex receives it. */
export interface ResizePanePayload {
  session_id: string;
  before_block_id: string;
  after_block_id: string;
  direction: SplitDirection;
  ratio: number;
}

/** Tuning for the divider walk. */
export interface DividerOptions {
  /** Hit-area thickness in px, centered on each gap; defaults to `DIVIDER_THICKNESS`. */
  thickness?: number;
}

/** Clamp a ratio to the range both sides allow. */
export function clampRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return MIN_SPLIT_RATIO;
  return Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, ratio));
}

function firstBlock(node: LayoutNode | null | undefined): string | null {
  if (!node) return null;
  if (node.block_id) return node.block_id;
  const split = node.split;
  if (!split) return null;
  return firstBlock(split.before) ?? firstBlock(split.after);
}

function lastBlock(node: LayoutNode | null | undefined): string | null {
  if (!node) return null;
  if (node.block_id) return node.block_id;
  const split = node.split;
  if (!split) return null;
  return lastBlock(split.after) ?? lastBlock(split.before);
}

function splitDivider(node: LayoutNode, split: SplitNode, box: LayoutBox, thickness: number): SplitDivider | null {
  const beforeBlockId = lastBlock(split.before);
  const afterBlockId = firstBlock(split.after);
  if (!beforeBlockId || !afterBlockId) return null;

  const horizontal = split.direction === 'horizontal';
  // The split's own box: its first side ends where the gap is.
  const left = node.rect[0] * box.width;
  const top = node.rect[1] * box.height;
  const width = node.rect[2] * box.width;
  const height = node.rect[3] * box.height;
  const axisStart = horizontal ? left : top;
  const axisEnd = horizontal ? left + width : top + height;
  const edge = horizontal
    ? (split.before.rect[0] + split.before.rect[2]) * box.width
    : (split.before.rect[1] + split.before.rect[3]) * box.height;
  const position = Math.min(Math.max(edge, axisStart), axisEnd);
  const extent = Math.max(0, axisEnd - axisStart);

  const hit = Math.min(thickness, Math.max(1, extent));
  const hitStart = Math.min(Math.max(position - hit / 2, axisStart), axisEnd - hit);
  const rect: Rect = horizontal
    ? [hitStart, top, hit, height]
    : [left, hitStart, width, hit];

  return {
    splitId: split.split_id,
    direction: split.direction,
    beforeBlockId,
    afterBlockId,
    ratio: clampRatio(split.ratio),
    position,
    extent,
    rect,
  };
}

/**
 * Every divider of `node`'s tree, parents before their children, in layer-relative px.
 * A split whose side holds no pane draws no handle and is left out; its children still
 * contribute their own dividers.
 */
export function layoutDividers(node: LayoutNode, box: LayoutBox, options: DividerOptions = {}): SplitDivider[] {
  const thickness = Math.max(1, options.thickness ?? DIVIDER_THICKNESS);
  const dividers: SplitDivider[] = [];
  const walk = (current: LayoutNode): void => {
    const split = current.split;
    if (!split) return;
    const divider = splitDivider(current, split, box, thickness);
    if (divider) dividers.push(divider);
    walk(split.before);
    walk(split.after);
  };
  walk(node);
  return dividers;
}

/** The divider whose hit area holds `point`, if any. */
export function dividerAt(dividers: readonly SplitDivider[], point: Point): SplitDivider | null {
  for (const divider of dividers) {
    const [x, y, width, height] = divider.rect;
    if (point.x >= x && point.x <= x + width && point.y >= y && point.y <= y + height) return divider;
  }
  return null;
}

/** How far a pointer moved along the split's axis: `x` when side by side, else `y`. */
export function dividerAxisDelta(divider: SplitDivider, from: Point, to: Point): number {
  return divider.direction === 'horizontal' ? to.x - from.x : to.y - from.y;
}

/** A split's new ratio for a drag of `delta` px along its axis, clamped to its range. */
export function ratioFromDrag(divider: SplitDivider, startRatio: number, delta: number): number {
  if (divider.extent <= 0) return clampRatio(startRatio);
  return clampRatio(startRatio + delta / divider.extent);
}

/** The `session.resize_pane` request that moves `divider`'s gap to `ratio`. */
export function resizePanePayload(sessionId: string, divider: SplitDivider, ratio: number): ResizePanePayload {
  return {
    session_id: sessionId,
    before_block_id: divider.beforeBlockId,
    after_block_id: divider.afterBlockId,
    direction: divider.direction,
    ratio: clampRatio(ratio),
  };
}

/** What a drag reports back: a new ratio to draw, and the request when it ends. */
export interface DividerDragOptions {
  /** Pointer travel along the split's axis before a press becomes a drag, in px. */
  threshold?: number;
  /** A drag that ends this close to its starting ratio sends nothing. */
  epsilon?: number;
  /** The drag counts: draw `divider`'s gap at `ratio` until it ends. */
  onPreview?: (divider: SplitDivider, ratio: number) => void;
  /** The drag ended on a new ratio: send it as `session.resize_pane`. */
  onResize: (payload: ResizePanePayload) => void;
}

interface ActiveDrag {
  sessionId: string;
  divider: SplitDivider;
  startRatio: number;
  start: Point;
  ratio: number;
  dragging: boolean;
}

/**
 * One divider drag, from the press to the release. The caller owns the DOM: it finds the
 * divider with `dividerAt` on pointerdown, feeds pointer positions in layer-relative px,
 * and calls `end` on pointerup (or `cancel` when the pointer leaves the surface). The
 * class itself only computes; `onPreview` and `onResize` carry the answers out.
 */
export class DividerDrag {
  private active: ActiveDrag | null = null;

  constructor(private readonly options: DividerDragOptions) { }

  /** True once the pointer travelled far enough to count as a drag. */
  get dragging(): boolean {
    return this.active?.dragging ?? false;
  }

  /** A press on `divider`'s handle. */
  begin(sessionId: string, divider: SplitDivider, pointer: Point): void {
    this.active = {
      sessionId,
      divider,
      startRatio: divider.ratio,
      start: { x: pointer.x, y: pointer.y },
      ratio: divider.ratio,
      dragging: false,
    };
  }

  /** A pointer move; returns the ratio to draw once the drag counts, else null. */
  move(pointer: Point): number | null {
    const active = this.active;
    if (!active) return null;
    const delta = dividerAxisDelta(active.divider, active.start, pointer);
    if (!active.dragging) {
      if (Math.abs(delta) < (this.options.threshold ?? DIVIDER_DRAG_THRESHOLD)) return null;
      active.dragging = true;
    }
    active.ratio = ratioFromDrag(active.divider, active.startRatio, delta);
    this.options.onPreview?.(active.divider, active.ratio);
    return active.ratio;
  }

  /** The pointer lifted: hand the new ratio to `onResize`, if the drag moved it. */
  end(): ResizePanePayload | null {
    const active = this.active;
    this.active = null;
    if (!active || !active.dragging) return null;
    if (Math.abs(active.ratio - active.startRatio) < (this.options.epsilon ?? RATIO_EPSILON)) return null;
    const payload = resizePanePayload(active.sessionId, active.divider, active.ratio);
    this.options.onResize(payload);
    return payload;
  }

  /** Drop the drag without reporting it (the pointer left, the layout changed). */
  cancel(): void {
    this.active = null;
  }
}
