//! The palette's action registry: the commands that act on remotes, panes and the local view.
//!
//! Every command is a `PaletteEntry` whose `run` reports failures through the injected toast port;
//! the palette itself only closes and calls `run`. Two adapters keep this module free of Rex and
//! DOM state:
//!
//! - `client` is the Rex side: a snapshot of what the palette may act on, plus the requests the
//!   commands send (`session.create`, `session.focus_block`, `session.zoom_block`,
//!   `session.resize_pane`, `terminal.clear`/`terminal.reset`).
//! - `ports` is the local side: copy mode lives in the pane view, the place history belongs to
//!   the workspace, and a failure needs a toast.
//!
//! Labels follow Velo for Android's commands (`New Session`, `Balance Splits`, `Clear Terminal`,
//! `Reset Terminal`, `Previous place`, `Next place`); the web chrome is Korean, so the labels are
//! Korean and each row carries the Android wording as a search keyword.

import type { LayoutNode } from '../rex/types';
import type { ResizePanePayload, SplitDirection } from './layout';
import type { PaletteEntry } from './palette';

/** The palette's action labels, in the one place every caller and test reads them. */
export const ACTION_LABELS = {
  newSession: '새 세션',
  focus: '포커스',
  fullScreen: '전체 화면',
  exitFullScreen: '전체 화면 종료',
  copyMode: '복사 모드',
  clearTerminal: '화면 지우기',
  resetTerminal: '터미널 초기화…',
  balanceSplits: '분할 균등',
  previousPlace: '이전 장소',
  nextPlace: '다음 장소',
} as const;

/** A command whose action is not reachable right now is omitted: `PaletteEntry` has no disabled state. */
export interface ActionRemote {
  /** The stable remote key the client creates a session by; never the address. */
  id: string;
  /** The sidebar's name for the remote. */
  label: string;
  /** The address, matched but not shown, so `host` searches find the remote. */
  address?: string;
  /** Only a connected remote can open a session; disconnected remotes are not listed. */
  connected: boolean;
}

/** One pane the active window draws now, in tab order (the zoomed and floating panes while full screen). */
export interface ActionPane {
  /** The block id every Rex pane method names. */
  id: string;
  /** What the pane shows: the view's label, or the block's label when it has none. */
  label?: string;
}

/** The active window's panes and layout. */
export interface ActionWindow {
  /** The window (tab), for the detail text. */
  label?: string;
  /** The panes the window draws, in tab order. */
  panes: readonly ActionPane[];
  /** The focused pane, or null while the window has none. */
  focusedPaneId: string | null;
  /** The pane drawn over the whole window, or null when the tab is not zoomed. */
  fullScreenPaneId: string | null;
  /** The tiled layout, which Balance Splits evens; null for a tab of floating panes only. */
  layout: LayoutNode | null;
}

/** The selected session's state. */
export interface ActionSession {
  /** The session every pane request is scoped to. */
  id: string;
  window: ActionWindow | null;
  /** What the connected terminal creator advertises (`block_creator.list`). */
  terminal: ActionTerminalCaps;
}

export interface ActionTerminalCaps {
  clear: boolean;
  reset: boolean;
}

export interface ActionPlaces {
  canGoBack: boolean;
  canGoForward: boolean;
}

/** What the actions may act on when the palette opens. */
export interface ActionSnapshot {
  /** Every remote that can open a session, the active one first; a closed form connection may be one. */
  remotes: readonly ActionRemote[];
  /** The selected session, or null without one. */
  session: ActionSession | null;
  places: ActionPlaces;
}

/** A border that Balance Splits moves, named as `session.resize_pane` names it. */
export interface BalanceBorder {
  beforeBlockId: string;
  afterBlockId: string;
  direction: SplitDirection;
  ratio: number;
}

/** The Rex side: state plus the requests the commands send. Every request may reject; the toast reports it. */
export interface ActionClient {
  snapshot(): ActionSnapshot;
  /** Open a session on `remoteId`, connecting it when the adapter must. */
  newSession(remoteId: string): void | Promise<void>;
  /** Focus a pane of the selected session's active window. */
  focusPane(paneId: string): void | Promise<void>;
  /** Zoom `paneId` over its window, or restore the layout when `fullScreen` is false. */
  setFullScreen(paneId: string, fullScreen: boolean): void | Promise<void>;
  /** One `session.resize_pane` request; Balance Splits sends them one at a time. */
  resizePane(payload: ResizePanePayload): void | Promise<void>;
  /** `terminal.clear` for the pane; the caller lists this only when the terminal advertises it. */
  clearTerminal(paneId: string): void | Promise<void>;
  /** `terminal.reset` for the pane, after any confirmation the client owns. */
  resetTerminal(paneId: string): void | Promise<void>;
}

/** Which way the place history walks. */
export type PlaceDirection = 'previous' | 'next';

/** The local side: the pane view, the place history, and the failure toast. */
export interface ActionPorts {
  /** Toggle the pane's copy mode in the view that draws it. */
  toggleCopyMode(paneId: string): void | Promise<void>;
  /** Step the workspace's place history. */
  goToPlace(direction: PlaceDirection): void | Promise<void>;
  /** Show a failure; defaults to the module's toast. */
  toast?: (message: string) => void;
}

export interface ActionAdapters {
  client: ActionClient;
  ports: ActionPorts;
}

/** A split this close to its equal-area ratio is left alone (Velo's `Balance.zig`). */
export const BALANCE_TOLERANCE = 0.001;

function leaves(node: LayoutNode | null | undefined): number {
  if (!node) return 0;
  if (node.split) return leaves(node.split.before) + leaves(node.split.after);
  return node.block_id ? 1 : 0;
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

/**
 * Every split whose ratio is more than [BALANCE_TOLERANCE] from the share that gives each tiled
 * pane the same area: `leaves(before) / (leaves(before) + leaves(second))`, parents before
 * children and first side before second, as Velo's `Balance.zig` lists them. An already balanced
 * tree lists nothing.
 */
export function balanceBorders(layout: LayoutNode | null | undefined): BalanceBorder[] {
  const borders: BalanceBorder[] = [];
  const walk = (node: LayoutNode): void => {
    const split = node.split;
    if (!split) return;
    const first = leaves(split.before);
    const second = leaves(split.after);
    if (first > 0 && second > 0) {
      const target = first / (first + second);
      const before = lastBlock(split.before);
      const after = firstBlock(split.after);
      if (before && after && Math.abs(split.ratio - target) > BALANCE_TOLERANCE) {
        borders.push({ beforeBlockId: before, afterBlockId: after, direction: split.direction, ratio: target });
      }
    }
    walk(split.before);
    walk(split.after);
  };
  if (layout) walk(layout);
  return borders;
}

function describeError(error: unknown): string {
  const text = error instanceof Error ? error.message : typeof error === 'string' ? error : String(error);
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine === '' ? '알 수 없는 오류' : oneLine;
}

let sharedToast: ActionToast | null = null;

/** The module's toast, shared by every registry that does not inject one. */
export function actionToast(): ActionToast {
  sharedToast ??= new ActionToast();
  return sharedToast;
}

function showToast(ports: ActionPorts, message: string): void {
  try {
    (ports.toast ?? ((text: string) => actionToast().show(text)))(message);
  } catch {
    // A toast must not break the palette or a command's report.
  }
}

function failure(ports: ActionPorts, label: string, error: unknown): void {
  showToast(ports, `${label} 실패: ${describeError(error)}`);
}

/** An entry's `run`: the command reports its own failure, so the palette's `onError` is not needed. */
function guarded(ports: ActionPorts, label: string, action: () => unknown): () => Promise<void> {
  return async () => {
    try {
      await action();
    } catch (error) {
      failure(ports, label, error);
    }
  };
}

function keywords(...values: (string | undefined)[]): string[] {
  return values.filter((value): value is string => value !== undefined && value !== '');
}

/** The palette's action rows for the state the adapters hold now. */
export function actionEntries(adapters: ActionAdapters): PaletteEntry[] {
  const { client, ports } = adapters;
  let snapshot: ActionSnapshot;
  try {
    snapshot = client.snapshot();
  } catch (error) {
    failure(ports, '액션 목록', error);
    return [];
  }

  const entries: PaletteEntry[] = [];

  for (const remote of snapshot.remotes) {
    if (!remote.connected) continue;
    const label = ACTION_LABELS.newSession;
    entries.push({
      id: `action:new-session:${remote.id}`,
      label,
      detail: remote.label,
      keywords: keywords('new session', 'session', remote.address),
      run: guarded(ports, `${label} · ${remote.label}`, () => client.newSession(remote.id)),
    });
  }

  const session = snapshot.session;
  const window = session?.window ?? null;
  const focusedPaneId = window?.focusedPaneId ?? null;

  if (session && window) {
    if (window.panes.length > 1) {
      for (const pane of window.panes) {
        if (pane.id === focusedPaneId) continue;
        const paneLabel = pane.label?.trim() || pane.id;
        const label = ACTION_LABELS.focus;
        entries.push({
          id: `action:focus:${pane.id}`,
          label: `${label}: ${paneLabel}`,
          detail: window.label,
          keywords: keywords('focus pane', 'focus', pane.id),
          run: guarded(ports, `${label} · ${paneLabel}`, () => client.focusPane(pane.id)),
        });
      }
    }

    const fullScreenPaneId = window.fullScreenPaneId;
    const fullScreenTarget = fullScreenPaneId ?? focusedPaneId;
    if (fullScreenTarget && (fullScreenPaneId !== null || window.panes.length > 1)) {
      const exit = fullScreenPaneId !== null;
      const label = exit ? ACTION_LABELS.exitFullScreen : ACTION_LABELS.fullScreen;
      entries.push({
        id: 'action:full-screen',
        label,
        detail:
          window.panes.find((pane) => pane.id === fullScreenTarget)?.label?.trim() || window.label,
        keywords: keywords(exit ? 'exit full screen' : 'zoom pane', 'fullscreen', 'zoom'),
        run: guarded(ports, label, () => client.setFullScreen(fullScreenTarget, !exit)),
      });
    }

    if (window.layout && fullScreenPaneId === null && leaves(window.layout) >= 2) {
      entries.push({
        id: 'action:balance-splits',
        label: ACTION_LABELS.balanceSplits,
        detail: window.label,
        keywords: keywords('balance splits', 'balance'),
        run: guarded(ports, ACTION_LABELS.balanceSplits, async () => {
          // Re-read the layout: the palette closes, and a pane may have opened or closed since it listed.
          const current = client.snapshot().session;
          const layout = current?.window?.layout;
          if (!current || !current.window || !layout || current.window.fullScreenPaneId !== null) return;
          for (const border of balanceBorders(layout)) {
            await client.resizePane({
              session_id: current.id,
              before_block_id: border.beforeBlockId,
              after_block_id: border.afterBlockId,
              direction: border.direction,
              ratio: border.ratio,
            });
          }
        }),
      });
    }

    if (focusedPaneId) {
      const details = window.panes.find((pane) => pane.id === focusedPaneId)?.label?.trim() || window.label;

      entries.push({
        id: 'action:copy-mode',
        label: ACTION_LABELS.copyMode,
        detail: details,
        keywords: keywords('copy mode', 'copy', 'select'),
        run: guarded(ports, ACTION_LABELS.copyMode, () => ports.toggleCopyMode(focusedPaneId)),
      });

      if (session.terminal.clear) {
        entries.push({
          id: 'action:clear-terminal',
          label: ACTION_LABELS.clearTerminal,
          detail: details,
          keywords: keywords('clear terminal', 'clear screen'),
          run: guarded(ports, ACTION_LABELS.clearTerminal, () => client.clearTerminal(focusedPaneId)),
        });
      }

      if (session.terminal.reset) {
        entries.push({
          id: 'action:reset-terminal',
          label: ACTION_LABELS.resetTerminal,
          detail: details,
          keywords: keywords('reset terminal', 'reset'),
          run: guarded(ports, ACTION_LABELS.resetTerminal, () => client.resetTerminal(focusedPaneId)),
        });
      }
    }
  }

  if (snapshot.places.canGoBack) {
    entries.push({
      id: 'action:previous-place',
      label: ACTION_LABELS.previousPlace,
      keywords: keywords('previous place', 'back'),
      run: guarded(ports, ACTION_LABELS.previousPlace, () => ports.goToPlace('previous')),
    });
  }

  if (snapshot.places.canGoForward) {
    entries.push({
      id: 'action:next-place',
      label: ACTION_LABELS.nextPlace,
      keywords: keywords('next place', 'forward'),
      run: guarded(ports, ACTION_LABELS.nextPlace, () => ports.goToPlace('next')),
    });
  }

  return entries;
}

/**
 * The palette's `actions` source: `new CommandPalette({ actions: actionSource(adapters), … })`.
 * The rows are rebuilt on every open, so each one sees the state of that moment.
 */
export function actionSource(adapters: ActionAdapters): () => readonly PaletteEntry[] {
  return () => actionEntries(adapters);
}

export interface ActionToastOptions {
  /** The document the toast lives in; defaults to the page's. */
  doc?: Document;
  /** How long a message stays up, in ms; defaults to 4 s. */
  durationMs?: number;
}

const TOAST_CLASS = 'velo-action-toast';
const TOAST_STYLE_ID = 'velo-action-toast-style';
const TOAST_CSS = `
.${TOAST_CLASS} {
  position: fixed;
  left: 50%;
  bottom: var(--v-s16, 16px);
  z-index: 1200;
  box-sizing: border-box;
  display: flex;
  align-items: center;
  min-height: 48px;
  max-width: min(624px, calc(100vw - 32px));
  padding: 0 var(--v-s8, 8px) 0 18px;
  transform: translateX(-50%);
  background: var(--v-overlay, #2e323e);
  color: var(--v-text-overlay, #fcfeff);
  border: var(--v-edge, 1px) solid var(--v-divider-overlay, #444854);
  border-radius: var(--v-r-pill, 24px);
  box-shadow: 0 12px 24px rgb(0 0 0 / 45%);
  font: 15px/18px ui-sans-serif, system-ui, sans-serif;
  overflow-wrap: anywhere;
  pointer-events: none;
}
.${TOAST_CLASS}[hidden] { display: none; }
`;

/**
 * The failure toast: one line above the status strip, read by a screen reader as it appears.
 * Velo for Android shows command failures in the pane column's error notice; this toast follows
 * the baseline's Toast (overlay surface, overlay divider rim, capsule, 48 min height, `type.value`)
 * and adds no UI to the page until a command fails. The page is not dimmed and the toast takes no
 * pointer, so an open palette stays usable while a report is up.
 */
export class ActionToast {
  private readonly doc: Document;
  private readonly durationMs: number;
  private root: HTMLDivElement | null = null;
  private timer: number | undefined;

  constructor(options: ActionToastOptions = {}) {
    this.doc = options.doc ?? document;
    this.durationMs = options.durationMs ?? 4000;
  }

  /** Show `message`, replacing any message already up and restarting the timer. */
  show(message: string): void {
    if (!this.root) this.mount();
    const root = this.root;
    if (!root) return;
    root.textContent = message;
    root.hidden = false;
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.hide(), this.durationMs);
  }

  hide(): void {
    window.clearTimeout(this.timer);
    this.timer = undefined;
    if (this.root) this.root.hidden = true;
  }

  destroy(): void {
    window.clearTimeout(this.timer);
    this.timer = undefined;
    this.root?.remove();
    this.root = null;
  }

  private mount(): void {
    if (!this.doc.getElementById(TOAST_STYLE_ID)) {
      const style = this.doc.createElement('style');
      style.id = TOAST_STYLE_ID;
      style.textContent = TOAST_CSS;
      this.doc.head.append(style);
    }
    const root = this.doc.createElement('div');
    root.className = TOAST_CLASS;
    root.hidden = true;
    root.setAttribute('role', 'status');
    root.setAttribute('aria-live', 'polite');
    root.setAttribute('aria-atomic', 'true');
    this.doc.body.append(root);
    this.root = root;
  }
}
