//! Session, window and block actions over the Rex control API (revision 31).
//!
//! The layer is deliberately narrow: every payload is built by a pure function below, and
//! `SessionActions` sends them through a single injected `request` (the shape `RexControl`
//! already has). It reads no client state, keeps no view and never opens a socket, so the
//! app can wire it onto whatever connection it holds, and a test can inject a recorder.
//!
//! What each action sends, as the revision-31 Method Reference names it:
//!
//! | Action | Method | Payload |
//! | --- | --- | --- |
//! | new session | `session.create` | `{ label?, initial_windows: [{ layout }] }` |
//! | new tab | `session.new_window` | `{ session_id, layout, focus }` |
//! | rename session | `session.set_label` | `{ session_id, label }` |
//! | rename tab | `session.set_window_label` | `{ session_id, window_id, label }` |
//! | rename pane | `session.set_block_label` | `{ session_id, block_id, label }` |
//! | move session | `session.move` | `{ session_id, before_session_id? }` |
//! | move tab | `session.move_window` | `{ session_id, window_id, before_window_id? }` |
//! | move pane | `session.move_block` | `{ session_id, block_id, anchor_block_id, direction, side, ratio? }` |
//! | close pane | `block.close` | `{ session_id, block_id, keep_last, undoable: true }` |
//! | close tab | `session.close_window` | `{ session_id, window_id, undoable: true }` |
//! | close session | `session.destroy` | `{ session_id, undoable: true }` |
//! | undo a close | `client.undo_close` | `{}` |
//!
//! The close hold is the boolean `undoable: true` of revisions 20 to 32. This client's hello
//! announces revision 31 (`API_REVISION` in `types.ts`), so a newer server lowers the
//! connection to 31 and honours the same field; `undoable_for_secs` (revision 33+) is never
//! sent. The server keeps the programs of a held close running outside the view, and only the
//! connection that sent the close can undo it. A rename with an empty label restores the
//! server's own name.
//!
//! "Close other tabs/panes" is not a method: the server has no call that closes several, so
//! each other tab gets a `session.close_window` (each other pane a `block.close`) with the
//! same hold, all sent at once. One refusal neither cancels nor holds back the rest, so the
//! batch resolves with a typed failure per target instead of rejecting as a whole. The server
//! holds only the last close for an undo, so a batch of more than one leaves only that one
//! restorable — the copy says so at the call site.
//!
//! A new pane is not created here: a pane is made by a split (`session.new_split`), which the
//! split layer owns. This module creates sessions and tabs, and renames, moves, closes and
//! restores the panes that already exist.
//!
//! Example: create a session and rename its tab.
//!
//! ```ts
//! const actions = new SessionActions(control);
//! const { session_id } = await actions.createSession({ label: '빌드' });
//! await actions.renameWindow(session_id, windowId, '로그');
//! await actions.closeSession(session_id);
//! const restored = await actions.undoClose(); // { session_id, window_id, block_id }
//! ```

import type { Window } from './types';

/** The block flavor a new tab or session starts a shell in. */
export const SHELL_FLAVOR = 'com.superlogical.terminal.shell';

/** The methods this module sends, one constant per payload builder below. */
export const ACTION_METHODS = {
  createSession: 'session.create',
  newWindow: 'session.new_window',
  renameSession: 'session.set_label',
  renameWindow: 'session.set_window_label',
  renameBlock: 'session.set_block_label',
  moveSession: 'session.move',
  moveWindow: 'session.move_window',
  moveBlock: 'session.move_block',
  closeBlock: 'block.close',
  closeWindow: 'session.close_window',
  closeSession: 'session.destroy',
  undoClose: 'client.undo_close',
} as const;

export type ActionMethod = (typeof ACTION_METHODS)[keyof typeof ACTION_METHODS];

/**
 * The one thing this layer needs from a connection: `request`. `RexControl` satisfies it
 * structurally, and a test double can record the methods and payloads without a socket.
 */
export interface ActionControl {
  request<T = unknown>(method: string, payload?: Record<string, unknown>): Promise<T>;
}

/**
 * A refused action, with the server's error intact.
 *
 * `code` and `status` are the server's (`not_found`, `bad_request`, …). A failure that never
 * reached the server uses `request_failed` (the socket was down, a timeout, an exception) or
 * `invalid_response` (the answer lacked an id this layer needs), both with `status` 0.
 */
export class ActionError extends Error {
  constructor(
    /** The control method whose call failed. */
    readonly method: string,
    /** The server's machine-readable code, or a local `request_failed`/`invalid_response`. */
    readonly code: string,
    message: string,
    /** The server's HTTP-like status; 0 for a local failure. */
    readonly status: number,
    /** The session the request was scoped to, when it had one. */
    readonly sessionId?: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'ActionError';
  }
}

/** What a new tab or session starts in: one shell block, optionally in an absolute directory. */
export interface ShellLayout {
  readonly block: {
    readonly flavor: string;
    readonly options?: { readonly cwd: string };
  };
}

function shellLayout(cwd?: string): ShellLayout {
  if (cwd === undefined || cwd === '') return { block: { flavor: SHELL_FLAVOR } };
  return { block: { flavor: SHELL_FLAVOR, options: { cwd } } };
}

export interface CreateSessionOptions {
  /** The name a person sees; left out (or empty) lets the server name the session. */
  readonly label?: string;
}

export type CreateSessionRequest = {
  readonly label?: string;
  readonly initial_windows: readonly { readonly layout: ShellLayout }[];
};

/** `session.create`: a session with one shell tab, so it is usable at once. */
export function createSessionRequest(options: CreateSessionOptions = {}): CreateSessionRequest {
  return {
    ...(options.label ? { label: options.label } : {}),
    initial_windows: [{ layout: shellLayout() }],
  };
}

export interface NewWindowOptions {
  /** An absolute directory the shell starts in; the server does not expand `~`. */
  readonly cwd?: string;
  /** Whether the new tab takes focus; defaults to true. */
  readonly focus?: boolean;
}

export type NewWindowRequest = {
  readonly session_id: string;
  readonly layout: ShellLayout;
  readonly focus: boolean;
};

/** `session.new_window`: one shell tab in `sessionId`, focused by default. */
export function newWindowRequest(sessionId: string, options: NewWindowOptions = {}): NewWindowRequest {
  return {
    session_id: sessionId,
    layout: shellLayout(options.cwd),
    focus: options.focus ?? true,
  };
}

export type SessionLabelRequest = {
  readonly session_id: string;
  readonly label: string;
};

/** `session.set_label`: an empty label restores the server's name for the session. */
export function renameSessionRequest(sessionId: string, label: string): SessionLabelRequest {
  return { session_id: sessionId, label };
}

export type WindowLabelRequest = {
  readonly session_id: string;
  readonly window_id: string;
  readonly label: string;
};

/** `session.set_window_label`: an empty label restores the server's name for the tab. */
export function renameWindowRequest(sessionId: string, windowId: string, label: string): WindowLabelRequest {
  return { session_id: sessionId, window_id: windowId, label };
}

export type BlockLabelRequest = {
  readonly session_id: string;
  readonly block_id: string;
  readonly label: string;
};

/** `session.set_block_label`: an empty label restores the server's name for the pane. */
export function renameBlockRequest(sessionId: string, blockId: string, label: string): BlockLabelRequest {
  return { session_id: sessionId, block_id: blockId, label };
}

export type MoveSessionRequest = {
  readonly session_id: string;
  readonly before_session_id?: string;
};

/**
 * `session.move`: put the session before `beforeSessionId` in the order every client lists.
 * Left out (or null) puts it at the end.
 */
export function moveSessionRequest(sessionId: string, beforeSessionId?: string | null): MoveSessionRequest {
  return {
    session_id: sessionId,
    ...(beforeSessionId ? { before_session_id: beforeSessionId } : {}),
  };
}

export type MoveWindowRequest = {
  readonly session_id: string;
  readonly window_id: string;
  readonly before_window_id?: string;
};

/**
 * `session.move_window`: put the tab before `beforeWindowId`; left out (or null) puts it at
 * the end of the session.
 */
export function moveWindowRequest(
  sessionId: string,
  windowId: string,
  beforeWindowId?: string | null,
): MoveWindowRequest {
  return {
    session_id: sessionId,
    window_id: windowId,
    ...(beforeWindowId ? { before_window_id: beforeWindowId } : {}),
  };
}

/** The axis `session.move_block` splits on, as the Method Reference names it. */
export type SplitDirection = 'horizontal' | 'vertical';

/** The side of the anchor the moved pane lands on. */
export type SplitSide = 'before' | 'after';

export interface MoveBlockOptions {
  /** The tiled pane the moved pane lands beside. */
  readonly anchorBlockId: string;
  /** Defaults to `horizontal`. */
  readonly direction?: SplitDirection;
  /** Defaults to `after`: dock to the right of (or below) the anchor. */
  readonly side?: SplitSide;
  /** The share of the before part of the new split, 0 to 1; left out splits evenly. */
  readonly ratio?: number;
}

export type MoveBlockRequest = {
  readonly session_id: string;
  readonly block_id: string;
  readonly anchor_block_id: string;
  readonly direction: SplitDirection;
  readonly side: SplitSide;
  readonly ratio?: number;
};

/**
 * `session.move_block`: move a pane beside the tiled `anchorBlockId`. The defaults dock it to
 * the right of the anchor, as the Android client's plain pane move does.
 */
export function moveBlockRequest(
  sessionId: string,
  blockId: string,
  options: MoveBlockOptions,
): MoveBlockRequest {
  return {
    session_id: sessionId,
    block_id: blockId,
    anchor_block_id: options.anchorBlockId,
    direction: options.direction ?? 'horizontal',
    side: options.side ?? 'after',
    ...(options.ratio !== undefined && Number.isFinite(options.ratio) ? { ratio: options.ratio } : {}),
  };
}

export type CloseSessionRequest = {
  readonly session_id: string;
  readonly undoable: true;
};

/** `session.destroy`, held for an undo on this connection. */
export function closeSessionRequest(sessionId: string): CloseSessionRequest {
  return { session_id: sessionId, undoable: true };
}

export type CloseWindowRequest = {
  readonly session_id: string;
  readonly window_id: string;
  readonly undoable: true;
};

/** `session.close_window`: the tab and every block in it, held for an undo. */
export function closeWindowRequest(sessionId: string, windowId: string): CloseWindowRequest {
  return { session_id: sessionId, window_id: windowId, undoable: true };
}

export interface CloseBlockOptions {
  /** Whether closing the tab's last pane is allowed; defaults to false. */
  readonly allowLast?: boolean;
}

export type CloseBlockRequest = {
  readonly session_id: string;
  readonly block_id: string;
  readonly keep_last: boolean;
  readonly undoable: true;
};

/**
 * `block.close`, held for an undo. `keep_last` is true unless the caller allows closing the
 * tab's last pane, which is the server's own guard against an empty tab.
 */
export function closeBlockRequest(
  sessionId: string,
  blockId: string,
  options: CloseBlockOptions = {},
): CloseBlockRequest {
  return {
    session_id: sessionId,
    block_id: blockId,
    keep_last: options.allowLast !== true,
    undoable: true,
  };
}

/** `client.undo_close` takes no fields; the connection's close history supplies the rest. */
export type UndoCloseRequest = Record<string, never>;

export function undoCloseRequest(): UndoCloseRequest {
  return {};
}

/** What a `session.create` answer names. */
export interface CreatedSession {
  readonly session_id: string;
}

/** What a `session.new_window` answer names; `block_id` is passed through when the server gives one. */
export interface CreatedWindow {
  readonly window_id: string;
  readonly block_id?: string;
}

/** What `client.undo_close` brought back: the same ids the close took. */
export interface RestoredClose {
  readonly session_id: string;
  readonly window_id: string;
  readonly block_id: string;
}

/** One target of a close-others batch that the server refused or could not be reached. */
export interface CloseFailure {
  readonly targetId: string;
  readonly error: ActionError;
}

/** The outcome of "close other tabs/panes": per-target, never all-or-nothing. */
export interface CloseBatch {
  /** How many close requests went out. */
  readonly requested: number;
  /** Targets the server accepted, in view order. */
  readonly closed: readonly string[];
  /** Targets the server refused or the request failed for, in view order. */
  readonly failures: readonly CloseFailure[];
}

type ClosePayload = (targetId: string) => Record<string, unknown>;

/**
 * Session, window and block actions over one control connection.
 *
 * Every method builds its payload with the function of the same name and rejects with an
 * [ActionError] that keeps the server's `code` and `status`. The close-others methods resolve
 * with a [CloseBatch] instead, because the server closes each target independently.
 */
export class SessionActions {
  constructor(private readonly control: ActionControl) { }

  /** `session.create`; resolves with the new session's id. */
  async createSession(options: CreateSessionOptions = {}): Promise<CreatedSession> {
    const method = ACTION_METHODS.createSession;
    const answer = await this.send<unknown>(method, undefined, createSessionRequest(options));
    const sessionId = idField(answer, 'session_id');
    if (!sessionId) throw invalidResponse(method, undefined, 'session_id');
    return { session_id: sessionId };
  }

  /** `session.new_window`; resolves with the new tab (and pane, when named). */
  async newWindow(sessionId: string, options: NewWindowOptions = {}): Promise<CreatedWindow> {
    const method = ACTION_METHODS.newWindow;
    const answer = await this.send<unknown>(method, sessionId, newWindowRequest(sessionId, options));
    const windowId = idField(answer, 'window_id');
    if (!windowId) throw invalidResponse(method, sessionId, 'window_id');
    const blockId = idField(answer, 'block_id');
    return blockId ? { window_id: windowId, block_id: blockId } : { window_id: windowId };
  }

  /** `session.set_label`; an empty label restores the server's name. */
  async renameSession(sessionId: string, label: string): Promise<void> {
    await this.send(ACTION_METHODS.renameSession, sessionId, renameSessionRequest(sessionId, label));
  }

  /** `session.set_window_label`; an empty label restores the server's name. */
  async renameWindow(sessionId: string, windowId: string, label: string): Promise<void> {
    await this.send(
      ACTION_METHODS.renameWindow,
      sessionId,
      renameWindowRequest(sessionId, windowId, label),
    );
  }

  /** `session.set_block_label`; an empty label restores the server's name. */
  async renameBlock(sessionId: string, blockId: string, label: string): Promise<void> {
    await this.send(ACTION_METHODS.renameBlock, sessionId, renameBlockRequest(sessionId, blockId, label));
  }

  /** `session.move`; `beforeSessionId` null or left out moves the session to the end. */
  async moveSession(sessionId: string, beforeSessionId?: string | null): Promise<void> {
    await this.send(
      ACTION_METHODS.moveSession,
      sessionId,
      moveSessionRequest(sessionId, beforeSessionId),
    );
  }

  /** `session.move_window`; `beforeWindowId` null or left out moves the tab to the end. */
  async moveWindow(
    sessionId: string,
    windowId: string,
    beforeWindowId?: string | null,
  ): Promise<void> {
    await this.send(
      ACTION_METHODS.moveWindow,
      sessionId,
      moveWindowRequest(sessionId, windowId, beforeWindowId),
    );
  }

  /** `session.move_block`: move a pane beside another, docking right by default. */
  async moveBlock(sessionId: string, blockId: string, options: MoveBlockOptions): Promise<void> {
    await this.send(ACTION_METHODS.moveBlock, sessionId, moveBlockRequest(sessionId, blockId, options));
  }

  /** `block.close`, held for an undo; the tab's last pane is kept unless `allowLast`. */
  async closeBlock(sessionId: string, blockId: string, options: CloseBlockOptions = {}): Promise<void> {
    await this.send(
      ACTION_METHODS.closeBlock,
      sessionId,
      closeBlockRequest(sessionId, blockId, options),
    );
  }

  /** `session.close_window`, held for an undo. */
  async closeWindow(sessionId: string, windowId: string): Promise<void> {
    await this.send(ACTION_METHODS.closeWindow, sessionId, closeWindowRequest(sessionId, windowId));
  }

  /** `session.destroy`, held for an undo. */
  async closeSession(sessionId: string): Promise<void> {
    await this.send(ACTION_METHODS.closeSession, sessionId, closeSessionRequest(sessionId));
  }

  /**
   * Close every tab of `windows` but `keepWindowId`, in view order. `windows` is the view's
   * window list; when it does not hold the kept tab nothing is sent and the call rejects with
   * a local `not_found`, as the Android client sends nothing in that case.
   */
  async closeOtherWindows(
    sessionId: string,
    keepWindowId: string,
    windows: readonly Window[],
  ): Promise<CloseBatch> {
    if (!windows.some((window) => window.window_id === keepWindowId)) {
      throw new ActionError(
        ACTION_METHODS.closeWindow,
        'not_found',
        '유지할 탭이 현재 화면에 없습니다',
        0,
        sessionId,
      );
    }
    const targets = [
      ...new Set(
        windows
          .map((window) => window.window_id)
          .filter((id): id is string => id !== null && id !== '' && id !== keepWindowId),
      ),
    ];
    return this.closeAll(sessionId, ACTION_METHODS.closeWindow, targets, (windowId) =>
      closeWindowRequest(sessionId, windowId),
    );
  }

  /**
   * Close every pane of `window` but `keepBlockId`, drawn or minimized, in view order. When
   * the kept pane is not in the tab nothing is sent and the call rejects with a local
   * `not_found`.
   */
  async closeOtherBlocks(
    sessionId: string,
    keepBlockId: string,
    window: Window,
  ): Promise<CloseBatch> {
    const blocks = window.layers.flatMap((layer) => layer.blocks);
    if (!blocks.some((block) => block.block_id === keepBlockId)) {
      throw new ActionError(
        ACTION_METHODS.closeBlock,
        'not_found',
        '유지할 블록이 현재 탭에 없습니다',
        0,
        sessionId,
      );
    }
    const targets = [
      ...new Set(
        blocks
          .map((block) => block.block_id)
          .filter((id): id is string => id !== null && id !== '' && id !== keepBlockId),
      ),
    ];
    return this.closeAll(sessionId, ACTION_METHODS.closeBlock, targets, (blockId) =>
      closeBlockRequest(sessionId, blockId),
    );
  }

  /**
   * `client.undo_close`: bring back what this connection closed last, with the same ids.
   * With nothing held the server answers `not_found`, which arrives as an [ActionError].
   */
  async undoClose(): Promise<RestoredClose> {
    const method = ACTION_METHODS.undoClose;
    const answer = await this.send<unknown>(method, undefined, undoCloseRequest());
    const sessionId = idField(answer, 'session_id');
    const windowId = idField(answer, 'window_id');
    const blockId = idField(answer, 'block_id');
    if (!sessionId || !windowId || !blockId) {
      throw invalidResponse(method, sessionId ?? undefined, 'session_id, window_id or block_id');
    }
    return { session_id: sessionId, window_id: windowId, block_id: blockId };
  }

  private async send<T>(
    method: string,
    sessionId: string | undefined,
    payload: Record<string, unknown>,
  ): Promise<T> {
    try {
      return await this.control.request<T>(method, payload);
    } catch (cause) {
      throw actionError(method, sessionId, cause);
    }
  }

  private async closeAll(
    sessionId: string,
    method: string,
    targets: readonly string[],
    payload: ClosePayload,
  ): Promise<CloseBatch> {
    const settled = await Promise.allSettled(
      targets.map((target) => this.send<unknown>(method, sessionId, payload(target))),
    );
    const closed: string[] = [];
    const failures: CloseFailure[] = [];
    settled.forEach((outcome, index) => {
      const targetId = targets[index] as string;
      if (outcome.status === 'fulfilled') closed.push(targetId);
      else failures.push({ targetId, error: actionError(method, sessionId, outcome.reason) });
    });
    return { requested: targets.length, closed, failures };
  }
}

function idField(answer: unknown, key: string): string | null {
  if (typeof answer !== 'object' || answer === null) return null;
  const value = (answer as Record<string, unknown>)[key];
  return typeof value === 'string' && value !== '' ? value : null;
}

/** Turn a rejection from the injected request into the typed error this layer reports. */
function actionError(method: string, sessionId: string | undefined, cause: unknown): ActionError {
  if (cause instanceof ActionError) return cause;
  let code = 'request_failed';
  let status = 0;
  let message = cause instanceof Error ? cause.message : String(cause);
  if (typeof cause === 'object' && cause !== null) {
    const record = cause as { code?: unknown; message?: unknown; status?: unknown };
    if (typeof record.code === 'string' && record.code !== '') code = record.code;
    if (typeof record.status === 'number') status = record.status;
    if (typeof record.message === 'string' && record.message !== '') message = record.message;
  }
  return new ActionError(method, code, message, status, sessionId, { cause });
}

function invalidResponse(method: string, sessionId: string | undefined, field: string): ActionError {
  return new ActionError(
    method,
    'invalid_response',
    `${method} 응답에 ${field}가 없습니다`,
    0,
    sessionId,
  );
}
