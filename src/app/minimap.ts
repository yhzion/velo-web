//! The tab-pane minimap model: where each pane of a zoomed window sits in the pane area, in layout order,
//! and which panes carry an unread mark. It reads a session view and returns data; the page draws it and
//! sends the taps. Nothing here touches the DOM or holds state of its own.

import type { LayoutNode, Window } from '../rex/types';
import { fullScreenState } from './focus';

/** A cell's place in the window, as fractions of its width and height. */
export type PaneRect = {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
};

/** One pane of a zoomed window, in layout order. */
export type MinimapCell<Mark = never> = {
  readonly blockId: string;
  readonly rect: PaneRect;
  /** The pane is in a floating layer, over the tiled layout. */
  readonly floating: boolean;
  /** The pane is in a minimized layer: the minimap lists it in the strip at its foot. */
  readonly minimized: boolean;
  /** The mark the lookup gave; null for the pane on screen and for a pane the lookup leaves unmarked. */
  readonly unread: Mark | null;
};

/** A zoomed window as its minimap shows it. */
export type Minimap<Mark = never> = {
  readonly windowId: string | null;
  /** The pane the window draws full screen. */
  readonly fullScreen: string;
  /** The panes in layout order: the tiled layout, the floating layers back to front, the minimized ones last. */
  readonly cells: readonly MinimapCell<Mark>[];
  /** The full-screen pane's number in that order, from 1, as the pane menu numbers panes. */
  readonly number: number;
  readonly count: number;
  /** The pane `by` steps from the full-screen one, around the end: 1 is the next, -1 the previous. */
  step(by: number): string;
  /** The pane a horizontal swipe of `dx` brings, as a page turns: leftward (negative) the next, rightward the previous. */
  swiped(dx: number): string;
};

export type MinimapOptions<Mark> = {
  /** The unread mark of a pane that is not on screen, or null. Not asked for the full-screen pane. */
  readonly unread?: (blockId: string) => Mark | null;
};

/** How much of the minimap's height the minimized panes' capsules take at its foot. */
const MINIMIZED_STRIP = 0.25;

type Placement = {
  blockId: string;
  rect: PaneRect;
  floating: boolean;
  minimized: boolean;
};

type Leaf = {
  blockId: string;
  rect: PaneRect;
};

/** A layout [rect] as fractions of the window, kept inside it. */
function clampRect(rect: readonly [number, number, number, number]): PaneRect {
  const left = Math.min(Math.max(rect[0], 0), 1);
  const top = Math.min(Math.max(rect[1], 0), 1);
  const right = Math.min(Math.max(left + Math.max(rect[2], 0), left), 1);
  const bottom = Math.min(Math.max(top + Math.max(rect[3], 0), top), 1);
  return { left, top, right, bottom };
}

/** The leaves of a layout tree, before side ahead of after side, as Rex orders panes. */
function leaves(node: LayoutNode, out: Leaf[]): void {
  if (node.split) {
    leaves(node.split.before, out);
    leaves(node.split.after, out);
  } else if (node.block_id) {
    out.push({ blockId: node.block_id, rect: clampRect(node.rect) });
  }
}

/**
 * The minimap of `window`, or null while it is not zoomed on one of its panes. Cells follow the order
 * `session.focus_next_pane` walks: the tiled layout first, then the floating layers back to front, then the
 * panes of the minimized layers, side by side in a strip at the foot. `options.unread` marks every pane but
 * the full-screen one, which is on screen.
 */
export function minimapOf<Mark = never>(
  window: Window | null | undefined,
  options: MinimapOptions<Mark> = {},
): Minimap<Mark> | null {
  if (!window) return null;
  const fullScreen = fullScreenState(window);
  if (!fullScreen) return null;

  const placements: Placement[] = [];
  const placed = new Set<string>();
  const stashed: Leaf[] = [];
  let tiledSeen = false;

  for (const layer of window.layers) {
    if (!layer.layout) continue;
    const found: Leaf[] = [];
    leaves(layer.layout, found);
    if (layer.state === 'minimized') {
      for (const leaf of found) {
        if (placed.has(leaf.blockId)) continue;
        placed.add(leaf.blockId);
        stashed.push(leaf);
      }
      continue;
    }
    const tiled = layer.kind === 'tiled' && !tiledSeen;
    if (tiled) tiledSeen = true;
    for (const leaf of found) {
      if (placed.has(leaf.blockId)) continue;
      placed.add(leaf.blockId);
      placements.push({ blockId: leaf.blockId, rect: leaf.rect, floating: !tiled, minimized: false });
    }
  }

  const across = stashed.length > 0 ? 1 / stashed.length : 0;
  for (const [index, leaf] of stashed.entries()) {
    const left = index * across;
    placements.push({
      blockId: leaf.blockId,
      rect: { left, top: 1 - MINIMIZED_STRIP, right: left + across, bottom: 1 },
      floating: false,
      minimized: true,
    });
  }

  const index = placements.findIndex((placement) => placement.blockId === fullScreen.blockId);
  if (index < 0) return null;

  const unread = options.unread;
  const cells: MinimapCell<Mark>[] = placements.map((placement) => ({
    blockId: placement.blockId,
    rect: placement.rect,
    floating: placement.floating,
    minimized: placement.minimized,
    unread: placement.blockId === fullScreen.blockId ? null : (unread?.(placement.blockId) ?? null),
  }));
  const count = cells.length;
  const number = index + 1;
  const step = (by: number): string => cells[((number - 1 + by) % count + count) % count].blockId;
  return {
    windowId: window.window_id ?? null,
    fullScreen: fullScreen.blockId,
    cells,
    number,
    count,
    step,
    swiped: (dx: number) => step(dx < 0 ? 1 : -1),
  };
}

/** The caption's short line beside the minimap, such as `전체 화면 2/3`. */
export function minimapLabel<Mark>(minimap: Minimap<Mark>): string {
  return `전체 화면 ${minimap.number}/${minimap.count}`;
}

/** What a screen reader says for the minimap, a button that shows the panes. */
export function minimapDescription<Mark>(minimap: Minimap<Mark>): string {
  return `전체 화면, ${minimap.count}개 중 ${minimap.number}번 패널. 패널 보기`;
}
