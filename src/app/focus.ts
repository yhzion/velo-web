//! Focus navigation, pane zoom and full-screen state over the Rex control API. The builders return the
//! payload each method takes; the controller sends them through a callback. Nothing here touches the
//! DOM, and nothing keeps a view of its own: the page passes the session and the window it holds.

import type { Window } from '../rex/types';

/** Which way `session.focus_direction` moves focus from the focused pane. */
export type FocusDirection = 'left' | 'right' | 'up' | 'down';

/** Sends one control request and resolves with the method's payload. */
export type SendRequest = (method: string, payload: Record<string, unknown>) => Promise<unknown>;

/** A pane or window move scoped to one session. `wrap` is left out when false, the server's default. */
export type WrapRequest = {
  session_id: string;
  wrap?: boolean;
};

export type FocusDirectionRequest = WrapRequest & {
  direction: FocusDirection;
};

export type FocusBlockRequest = {
  session_id: string;
  block_id: string;
};

export type FocusWindowRequest = {
  session_id: string;
  window_id: string;
};

/** Which pane `session.zoom_block` acts on: one by ID, the focused pane of a window, or of the active window. */
export type ZoomTarget =
  | { readonly blockId: string; readonly windowId?: never }
  | { readonly windowId: string; readonly blockId?: never }
  | { readonly blockId?: never; readonly windowId?: never };

/** A zoom request's target and, when the caller knows it, whether to zoom or restore; left out to toggle. */
export type ZoomOptions = ZoomTarget & { readonly zoom?: boolean };

export type ZoomBlockRequest = {
  session_id: string;
  block_id?: string;
  window_id?: string;
  zoom?: boolean;
};

/** `session.focus_direction`: move focus to the nearest pane in `direction`. */
export function focusDirectionRequest(
  sessionId: string,
  direction: FocusDirection,
  wrap = false,
): FocusDirectionRequest {
  return { session_id: sessionId, direction, ...(wrap ? { wrap: true } : {}) };
}

/** `session.focus_next_pane`: focus the next pane of the active window, in layout order. */
export function focusNextPaneRequest(sessionId: string, wrap = false): WrapRequest {
  return { session_id: sessionId, ...(wrap ? { wrap: true } : {}) };
}

/** `session.focus_previous_pane`: focus the previous pane of the active window, in layout order. */
export function focusPreviousPaneRequest(sessionId: string, wrap = false): WrapRequest {
  return { session_id: sessionId, ...(wrap ? { wrap: true } : {}) };
}

/** `session.focus_next_window`: make the next window the active one. */
export function focusNextWindowRequest(sessionId: string, wrap = false): WrapRequest {
  return { session_id: sessionId, ...(wrap ? { wrap: true } : {}) };
}

/** `session.focus_previous_window`: make the previous window the active one. */
export function focusPreviousWindowRequest(sessionId: string, wrap = false): WrapRequest {
  return { session_id: sessionId, ...(wrap ? { wrap: true } : {}) };
}

/** `session.focus_block`: focus a pane, making its window the active window. */
export function focusBlockRequest(sessionId: string, blockId: string): FocusBlockRequest {
  return { session_id: sessionId, block_id: blockId };
}

/** `session.focus_window`: make a window the active window, focusing the pane it last had focused. */
export function focusWindowRequest(sessionId: string, windowId: string): FocusWindowRequest {
  return { session_id: sessionId, window_id: windowId };
}

/**
 * `session.zoom_block`: zoom a pane to fill its window, or restore the layout. `zoom` is left out to
 * toggle, which the server decides from the state it holds now.
 */
export function zoomBlockRequest(sessionId: string, options: ZoomOptions = {}): ZoomBlockRequest {
  const request: ZoomBlockRequest = { session_id: sessionId };
  if (options.blockId !== undefined) request.block_id = options.blockId;
  else if (options.windowId !== undefined) request.window_id = options.windowId;
  if (options.zoom !== undefined) request.zoom = options.zoom;
  return request;
}

/** The panes a window draws full screen. */
export type FullScreenState = {
  readonly windowId: string | null;
  /** The pane the window draws over the whole window, in front of every layer. */
  readonly blockId: string;
  /** A tiled pane still zoomed behind a floating full-screen one; null when the two are the same pane. */
  readonly tiledBlockId: string | null;
};

/**
 * What `window` draws full screen, or null when it is not zoomed. The focused zoomed pane (`zoomed_block_id`)
 * is drawn in front of every layer; a tiled pane (`tiled_zoomed_block_id`) can stay zoomed behind it.
 */
export function fullScreenState(window: Window | null | undefined): FullScreenState | null {
  if (!window) return null;
  const tiled = window.tiled_zoomed_block_id ?? null;
  const blockId = window.zoomed_block_id ?? tiled;
  if (!blockId) return null;
  return {
    windowId: window.window_id ?? null,
    blockId,
    tiledBlockId: tiled !== null && tiled !== blockId ? tiled : null,
  };
}

/** Sends focus and zoom requests through one control connection. */
export class FocusControl {
  constructor(private readonly send: SendRequest) { }

  /** `session.focus_direction`. */
  focusDirection(sessionId: string, direction: FocusDirection, wrap = false): Promise<unknown> {
    return this.send('session.focus_direction', focusDirectionRequest(sessionId, direction, wrap));
  }

  /** `session.focus_next_pane`. */
  focusNextPane(sessionId: string, wrap = false): Promise<unknown> {
    return this.send('session.focus_next_pane', focusNextPaneRequest(sessionId, wrap));
  }

  /** `session.focus_previous_pane`. */
  focusPreviousPane(sessionId: string, wrap = false): Promise<unknown> {
    return this.send('session.focus_previous_pane', focusPreviousPaneRequest(sessionId, wrap));
  }

  /** `session.focus_next_window`. */
  focusNextWindow(sessionId: string, wrap = false): Promise<unknown> {
    return this.send('session.focus_next_window', focusNextWindowRequest(sessionId, wrap));
  }

  /** `session.focus_previous_window`. */
  focusPreviousWindow(sessionId: string, wrap = false): Promise<unknown> {
    return this.send('session.focus_previous_window', focusPreviousWindowRequest(sessionId, wrap));
  }

  /** `session.focus_block`. */
  focusBlock(sessionId: string, blockId: string): Promise<unknown> {
    return this.send('session.focus_block', focusBlockRequest(sessionId, blockId));
  }

  /** `session.focus_window`. */
  focusWindow(sessionId: string, windowId: string): Promise<unknown> {
    return this.send('session.focus_window', focusWindowRequest(sessionId, windowId));
  }

  /** `session.zoom_block`, zooming or restoring the pane `options` names. */
  zoom(sessionId: string, options: ZoomOptions = {}): Promise<unknown> {
    return this.send('session.zoom_block', zoomBlockRequest(sessionId, options));
  }

  /** Zoom or restore the focused pane of the active window, or `blockId` when given. */
  toggleZoom(sessionId: string, blockId?: string): Promise<unknown> {
    return this.zoom(sessionId, blockId === undefined ? {} : { blockId });
  }
}
