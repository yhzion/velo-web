//! Floating layer placement and state for the active window.
//!
//! `session.view` gives a window's layers from back to front. The first layer of kind `tiled`
//! fills the window; every other layer floats over it. A layer's `bounds` and every layout
//! node's `rect` are [x, y, w, h] fractions of the window, so the tiled layer and the floating
//! ones share one coordinate system. A layer with `state: "minimized"` keeps running on the
//! server but is not drawn; the Method Reference ("session.set_layer_state") forbids minimizing
//! the tiled layer and the window's last visible pane.
//!
//! Everything here is pure: `placeLayers` says what to draw and where, and `layerStateIntent` /
//! `layerStateIntents` build the `session.set_layer_state` params for a minimize or a dock. The
//! caller owns the DOM, the request, and the session id.
//!
//! Example: a window with a tiled split and two floating layers, the lower one minimized.
//!
//! ```ts
//! const placed = placeLayers(window);
//! placed.draw.map((layer) => layer.layerId);      // [tiled, shown]: back to front, hidden absent
//! placed.floats.map((layer) => layer.layerId);    // [shown]
//! placed.minimized.map((layer) => layer.layerId); // [hidden]
//! placed.floats[0].panes[0].rect;                 // [0.5, 0.5, 0.25, 0.25]: window fractions
//! placed.floats[0].panes[0].local;                // [0, 0, 1, 1]: inside the layer's own bounds
//! percentRect(placed.floats[0].bounds);           // { left: '50%', top: '50%', width: '25%', height: '25%' }
//!
//! layerStateIntent(window, 'layer:hidden', 'dock');
//! // -> { layer_id: 'layer:hidden', state: 'normal', focus: true }
//! layerStateIntent(window, 'layer:shown', 'minimize');
//! // -> { layer_id: 'layer:shown', state: 'minimized' }
//! layerStateIntent(window, 'layer:tiled', 'minimize');
//! // -> null: only a floating layer minimizes
//! layerStateIntent(window, 'layer:shown', 'dock');
//! // -> null: nothing to restore
//! ```

import type { BlockInfo, Layer, LayoutNode, Window } from '../rex/types';

/** [x, y, w, h] fractions of the window, as `session.view` states bounds and layout rects. */
export type WindowRect = readonly [number, number, number, number];

/** Where one block of a layer sits. */
export interface PaneSlot {
  blockId: string;
  /** The layout node's rect, in window fractions: the same space as the tiled layer's panes. */
  rect: WindowRect;
  /** The same place inside the layer's `bounds`, for a slot nested in the layer's element. */
  local: WindowRect;
}

export interface LayerPlacement {
  /** The server's id; null on a layer the server left unnamed. */
  layerId: string | null;
  /** The server's kind, verbatim: a kind this client does not know is drawn as floating. */
  kind: string;
  /** True for the window's first `tiled` layer, the one that fills the window. */
  tiled: boolean;
  /** True when `state` is `minimized`: not drawn, still running. */
  minimized: boolean;
  /**
   * A `minimize` would apply now: a shown floating layer whose window keeps at least one
   * visible pane, which is the server's own rule for accepting the request.
   */
  canMinimize: boolean;
  /** The layer's own box, in window fractions. */
  bounds: WindowRect;
  /** The layer's layout tree, for split dividers; null when the layer is empty. */
  layout: LayoutNode | null;
  /** The blocks the layer holds, in layout order. */
  blocks: BlockInfo[];
  /** One entry per block the layout places, in layout order. */
  panes: PaneSlot[];
}

export interface WindowPlacement {
  /** Layers to draw, back to front; minimized layers are absent. */
  draw: LayerPlacement[];
  /** The floating layers of `draw`, back to front. */
  floats: LayerPlacement[];
  /** The window's layout layer, when it has one. */
  tiled: LayerPlacement | null;
  /** Minimized layers, back to front: hidden, running, restorable with `dock`. */
  minimized: LayerPlacement[];
}

/**
 * Place a window's layers for drawing, back to front.
 *
 * Minimized layers are skipped: the server keeps their blocks running, and this client shows
 * them as capsules that a `dock` brings back. An unknown `kind` is drawn as floating and an
 * unknown `state` as normal, as the Method Reference asks. Only the window's first `tiled`
 * layer is the layout; a later one floats, matching the core's reading of the view.
 *
 * Example: layers [tiled, float a, hidden float b] place as
 *   draw -> [tiled, a], floats -> [a], minimized -> [b], tiled -> the tiled layer.
 * A tiled layer's panes keep their window rects; a float's panes also get `local` rects inside
 * its `bounds`. `canMinimize` is false for the only layer that would keep the window visible.
 */
export function placeLayers(window: Window): WindowPlacement {
  const draw: LayerPlacement[] = [];
  const floats: LayerPlacement[] = [];
  const minimized: LayerPlacement[] = [];
  let tiled: LayerPlacement | null = null;
  let haveTiled = false;

  for (const layer of window.layers) {
    const isTiled = !haveTiled && layer.kind === 'tiled';
    if (isTiled) haveTiled = true;
    const placement = placeLayer(layer, isTiled);
    if (placement.minimized) {
      minimized.push(placement);
      continue;
    }
    draw.push(placement);
    if (placement.tiled) tiled = placement;
    else floats.push(placement);
  }

  for (const layer of floats) {
    layer.canMinimize = draw.some((other) => other !== layer && other.panes.length > 0);
  }
  return { draw, floats, tiled, minimized };
}

/**
 * A rect as CSS percentages, for a layer box or a pane slot placed in window fractions.
 *
 * Example: percentRect([0.15, 0.15, 0.7, 0.7])
 *   -> { left: '15%', top: '15%', width: '70%', height: '70%' }
 * and the same call on a tiled pane's rect gives the same strings the tiled layer uses.
 */
export function percentRect(rect: WindowRect): { left: string; top: string; width: string; height: string } {
  return {
    left: percent(rect[0]),
    top: percent(rect[1]),
    width: percent(rect[2]),
    height: percent(rect[3]),
  };
}

/** The method these intents are the params of; add the selected session's id at the call site. */
export const LAYER_STATE_METHOD = 'session.set_layer_state';

export type LayerAction = 'minimize' | 'dock';

/** `session.set_layer_state` params for one layer. */
export interface LayerStateIntent {
  layer_id: string;
  state: 'minimized' | 'normal';
  /** Docking a layer with a block also raises it and focuses the block last focused in it. */
  focus?: boolean;
}

/**
 * The request that minimizes or docks one layer, or null when the action cannot apply: an
 * unknown or unnamed layer, a tiled layer for `minimize`, a shown layer for `dock`, the
 * window's last visible layer for `minimize`, or a layer that already has that state.
 *
 * Example: a shown float beside a tiled layer with panes
 *   layerStateIntent(window, 'layer:f', 'minimize') -> { layer_id: 'layer:f', state: 'minimized' }
 *   layerStateIntent(window, 'layer:f', 'dock')     -> null
 * The same float once minimized docks on top and focused, as Velo's capsule does:
 *   layerStateIntent(window, 'layer:f', 'dock')
 *     -> { layer_id: 'layer:f', state: 'normal', focus: true }
 */
export function layerStateIntent(window: Window, layerId: string, action: LayerAction): LayerStateIntent | null {
  const placement = placeLayers(window);
  const layer = [...placement.draw, ...placement.minimized].find((candidate) => candidate.layerId === layerId);
  if (!layer || layer.layerId === null) return null;
  if (action === 'minimize') {
    return layer.canMinimize ? { layer_id: layer.layerId, state: 'minimized' } : null;
  }
  if (!layer.minimized) return null;
  const hasBlock = layer.blocks.some((block) => block.block_id !== null);
  return hasBlock
    ? { layer_id: layer.layerId, state: 'normal', focus: true }
    : { layer_id: layer.layerId, state: 'normal' };
}

/**
 * Every applicable intent of one action, in stack order.
 *
 * `minimize` is the "Minimize Floating Windows" toggle: like Velo, it only acts when the
 * window has a tiled layout, since that layout keeps the visible pane the server requires and
 * a window of floating layers alone would lose its last one. `dock` restores every minimized
 * layer without taking focus, which Velo's bulk restore also leaves alone.
 *
 * Example: a tiled layer with a pane and floats f1, f2, f3
 *   layerStateIntents(window, 'minimize')
 *     -> f1, f2, f3, each { state: 'minimized' }
 * With a minimized layer m
 *   layerStateIntents(window, 'dock') -> { layer_id: 'm', state: 'normal' }
 */
export function layerStateIntents(window: Window, action: LayerAction): LayerStateIntent[] {
  const placement = placeLayers(window);
  if (action === 'dock') {
    return placement.minimized.flatMap((layer) =>
      layer.layerId === null ? [] : [{ layer_id: layer.layerId, state: 'normal' as const }],
    );
  }
  if (!placement.tiled || !placement.tiled.layout) return [];
  return placement.floats.flatMap((layer) =>
    layer.layerId === null ? [] : [{ layer_id: layer.layerId, state: 'minimized' as const }],
  );
}

function placeLayer(layer: Layer, tiled: boolean): LayerPlacement {
  const bounds = rectOf(layer.bounds) ?? [0, 0, 1, 1];
  const panes: PaneSlot[] = [];
  collectPanes(layer.layout, bounds, panes);
  return {
    layerId: layer.layer_id,
    kind: layer.kind,
    tiled,
    minimized: layer.state === 'minimized',
    canMinimize: false,
    bounds,
    layout: layer.layout,
    blocks: layer.blocks,
    panes,
  };
}

/** Walk a layout tree in order; a leaf without a rect uses its layer's box, as the core does. */
function collectPanes(node: LayoutNode | null, bounds: WindowRect, out: PaneSlot[]): void {
  if (!node) return;
  if (node.split) {
    collectPanes(node.split.before, bounds, out);
    collectPanes(node.split.after, bounds, out);
    return;
  }
  if (!node.block_id) return;
  const rect = rectOf(node.rect) ?? bounds;
  out.push({ blockId: node.block_id, rect, local: inside(rect, bounds) });
}

/** `rect` as fractions of `box`: what a pane slot nested inside the layer element needs. */
function inside(rect: WindowRect, box: WindowRect): WindowRect {
  const [x, y, w, h] = rect;
  const [bx, by, bw, bh] = box;
  if (!(bw > 0) || !(bh > 0)) return [0, 0, 0, 0];
  return [(x - bx) / bw, (y - by) / bh, w / bw, h / bh];
}

/** Four finite numbers, or null; the server's schema says four, a stale view may say less. */
function rectOf(value: unknown): WindowRect | null {
  if (!Array.isArray(value) || value.length !== 4) return null;
  const [x, y, w, h] = value.map(Number);
  return [x, y, w, h].every(Number.isFinite) ? [x, y, w, h] : null;
}

/** 0.15 -> "15%", 1/3 -> "33.3333%": four decimals keep CSS short without visible drift. */
function percent(fraction: number): string {
  return `${Math.round(fraction * 1e6) / 1e4}%`;
}
