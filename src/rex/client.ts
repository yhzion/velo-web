//! The browser Rex client: one control connection, the sessions it knows, and the terminal
//! streams and wasm panes it shows.

import type { Core, Pane } from '../core/loader';
import { RexControl, RexError, locatorToControl } from './control';
import type {
  ActivityPollKind,
  ActivityPollRequest,
  ActivitySnapshot,
  ProcessInfo,
  ProgramStatusRecord,
} from '../app/activity';
import type { Alert } from '../app/notify';
import { readPromptEvent, type PromptEvent } from '../app/prompts';
import type { KeymapChanged } from './keymap';
import { TerminalStream, type ThemeMessage } from './stream';
import {
  TERMINAL_CREATOR,
  TERMINAL_DATA_REF,
  TERMINAL_SUBPROTOCOL,
  type BlockInfo,
  type BootstrapResult,
  type EventPayload,
  type SessionEntry,
  type View,
  type Window,
} from './types';

export type ClientStatus = 'idle' | 'connecting' | 'ready' | 'error';

export interface PaneState {
  sessionId: string;
  blockId: string;
  /** The window the block was shown in when its stream opened; null when it left every window. */
  windowId: string | null;
  label: string;
  pane: Pane;
  stream: TerminalStream | null;
  owned: boolean;
  /** The size the server last reported for the terminal. */
  size: { cols: number; rows: number } | null;
  theme: ThemeMessage | null;
  exitCode: number | null;
  problem: string | null;
}

/** Removes a listener added through one of the `on…` hooks. */
export type Unsubscribe = () => void;

/** A `block_event`/`block_closed` forwarded from the control stream, for activity polling. */
export interface ClientBlockEvent {
  readonly sessionId: string;
  /** The event's name (`process_changed`, `program_status_changed`, `block_closed`, …). */
  readonly name: string;
  readonly blockId: string;
  /** The window that showed the block when the event arrived; null for another session's block. */
  readonly windowId: string | null;
}

/** One activity poll's answer: a snapshot, or the code the request failed with. */
export interface ActivityPollAnswer {
  readonly requestId: number;
  readonly kind: ActivityPollKind;
  readonly blockId: string;
  readonly snapshot: ActivitySnapshot | null;
  /** The server's error code, or `request_failed` when it never answered. */
  readonly error: string | null;
}

const TOKEN_PREFIX = 'velo-web:token:';
const LAST_ADDRESS = 'velo-web:address';

export function savedAddress(): string {
  try {
    return localStorage.getItem(LAST_ADDRESS) ?? '';

  } catch {
    return '';
  }
}
/** `session.attach` answers with `{ client_id, view }`; older shapes answer with the view itself. */
function isView(value: View | AttachEnvelope): value is View {
  return 'revision' in value;
}

interface AttachEnvelope {
  client_id?: string;
  view?: View;
}

/** The methods activity's polls call; each answer is the whole record set, process or text. */
const ACTIVITY_METHODS = {
  status: 'com.superlogical.terminal.program_status',
  process: 'com.superlogical.terminal.process',
  format: 'com.superlogical.terminal.format',
} as const;

function processInfo(value: unknown): ProcessInfo | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.name !== 'string') return null;
  return {
    name: record.name,
    cwd: typeof record.cwd === 'string' ? record.cwd : null,
    pid: typeof record.pid === 'number' ? record.pid : null,
  };
}

function activitySnapshot(
  kind: ActivityPollKind,
  blockId: string,
  answer: Record<string, unknown>,
): ActivitySnapshot {
  switch (kind) {
    case 'status': {
      const records = Array.isArray(answer.records) ? (answer.records as ProgramStatusRecord[]) : null;
      return { kind, blockId, records };
    }
    case 'process':
      return {
        kind,
        blockId,
        process: { foreground: processInfo(answer.foreground), child: processInfo(answer.child) },
      };
    case 'format':
      return { kind, blockId, content: typeof answer.content === 'string' ? answer.content : null };
  }
}

/** The pane key #33's notification rules use: `session/window/block`. */
function paneKey(state: PaneState): string {
  return `${state.sessionId}/${state.windowId ?? ''}/${state.blockId}`;
}

function loadToken(controlUrl: string): string | undefined {
  try {
    return localStorage.getItem(TOKEN_PREFIX + controlUrl) ?? undefined;
  } catch {
    return undefined;
  }
}

function saveToken(controlUrl: string, token: string): void {
  try {
    localStorage.setItem(TOKEN_PREFIX + controlUrl, token);
  } catch {
    // Private mode may refuse storage; the token only saves a reconnect then.
  }
}

export class RexClient {
  status: ClientStatus = 'idle';
  problem = '';
  address = '';
  clientId = '';
  sessions: SessionEntry[] = [];
  selectedSessionId: string | null = null;
  view: View | null = null;
  readonly panes = new Map<string, PaneState>();

  private control: RexControl | null = null;
  private attached = new Set<string>();
  private tickets = new Map<string, string>();
  private claimed = new Set<string>();
  private viewTimers = new Map<string, number>();
  private listeners = new Set<() => void>();
  private promptListeners = new Set<(event: PromptEvent) => void>();
  private keymapListeners = new Set<(change: KeymapChanged) => void>();
  private blockListeners = new Set<(event: ClientBlockEvent) => void>();
  private activityListeners = new Set<(answer: ActivityPollAnswer) => void>();
  private alertListeners = new Set<(alert: Alert) => void>();

  constructor(private readonly core: Core) { }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }

  /** The revision the welcome negotiated; 0 before one arrives. Satisfies `TerminalRequestAdapter`. */
  get negotiatedRevision(): number {
    return this.control?.negotiatedRevision ?? 0;
  }

  /** The data-stream endpoint the terminal streams attach to; empty while disconnected. */
  get dataUrl(): string {
    return this.control?.dataUrl ?? '';
  }

  /** True while a control socket is held (connecting, ready, or failed but not yet dropped). */
  get connected(): boolean {
    return this.control !== null;
  }

  /**
   * One control request. `RexClient` satisfies `KeymapControl`, `ActionControl` and
   * `TerminalRequestAdapter`, so keymap/action/prompt/activity wiring binds this directly.
   */
  request<T = unknown>(method: string, payload?: Record<string, unknown>): Promise<T> {
    const control = this.control;
    if (!control) return Promise.reject(new Error('서버에 연결되어 있지 않습니다'));
    return control.request<T>(method, payload);
  }

  /** A `client_prompt_requested` question or its `client_prompt_ended` end, as #34 reads it. */
  onPrompt(listener: (event: PromptEvent) => void): Unsubscribe {
    this.promptListeners.add(listener);
    return () => this.promptListeners.delete(listener);
  }

  /** A `keymap_changed` event; compare `hash` with the stored keymap before refreshing. */
  onKeymapChanged(listener: (change: KeymapChanged) => void): Unsubscribe {
    this.keymapListeners.add(listener);
    return () => this.keymapListeners.delete(listener);
  }

  /** Block events of every attached session, the facts activity polling turns into states. */
  onBlockEvent(listener: (event: ClientBlockEvent) => void): Unsubscribe {
    this.blockListeners.add(listener);
    return () => this.blockListeners.delete(listener);
  }

  /** Answers to `pollActivity`, in the shape `ActivityPoller.dispatch` takes. */
  onActivityPoll(listener: (answer: ActivityPollAnswer) => void): Unsubscribe {
    this.activityListeners.add(listener);
    return () => this.activityListeners.delete(listener);
  }

  /** A pane event worth a notification; #33's `NotificationCenter.notify` takes it. */
  onAlert(listener: (alert: Alert) => void): Unsubscribe {
    this.alertListeners.add(listener);
    return () => this.alertListeners.delete(listener);
  }

  async connect(address: string): Promise<void> {
    this.disconnect();
    this.status = 'connecting';
    this.problem = '';
    this.address = address;
    this.changed();
    try {
      const { url, protocols } = locatorToControl(address);
      const control = new RexControl(address, url, protocols);
      this.control = control;
      control.onEvent = (event) => this.handleEvent(event);
      control.onClose = (reason) => {
        this.status = 'error';
        this.problem = reason;
        this.changed();
      };
      await control.connect({
        name: 'Velo Web',
        version: '0.1.0',
        reconnectToken: loadToken(url),
      });
      if (control.reconnectToken) saveToken(url, control.reconnectToken);
      this.clientId = control.clientId;
      try {
        localStorage.setItem(LAST_ADDRESS, address);
      } catch {
        // Storage may be unavailable; the field keeps the address this session.
      }
      await this.bootstrap();
      this.status = 'ready';
      this.changed();
    } catch (cause) {
      this.status = 'error';
      this.problem = cause instanceof Error ? cause.message : String(cause);
      this.control?.close('connect failed');
      this.control = null;
      this.changed();
      throw cause;
    }
  }

  private async bootstrap(): Promise<void> {
    const control = this.requireControl();
    const result = await control.request<BootstrapResult>('session.bootstrap', {
      event_scope: 'all',
      data_tickets: [
        {
          creator_name: TERMINAL_CREATOR,
          data_ref_id: TERMINAL_DATA_REF,
          subprotocol: TERMINAL_SUBPROTOCOL,
        },
      ],
    });
    this.sessions = (result.attach_all.sessions ?? []).slice();
    this.tickets.clear();
    for (const ticket of result.data_tickets ?? []) this.tickets.set(ticket.block_id, ticket.ticket);
    if (result.selected_session) {
      this.attached.add(result.selected_session.session.session_id);
      this.selectedSessionId = result.selected_session.session.session_id;
      this.applyView(result.selected_session.view);
    } else {
      this.selectedSessionId = null;
      this.view = null;
    }
    this.reconcile();
  }

  private handleEvent(event: EventPayload): void {
    const payload = event.payload ?? {};
    if (event.type === 'session_event') {
      const sessionId = typeof payload.session_id === 'string' ? payload.session_id : '';
      const inner = payload.event as EventPayload | undefined;
      if (sessionId && inner) this.handleSessionEvent(sessionId, inner);
      return;
    }
    switch (event.type) {
      case 'client_prompt_requested':
      case 'client_prompt_ended':
        this.fanPrompt(readPromptEvent(event));
        return;
      case 'keymap_changed': {
        const generation = Number(payload.generation);
        const change: KeymapChanged = {
          generation: Number.isFinite(generation) ? generation : 0,
          hash: typeof payload.hash === 'string' ? payload.hash : '',
        };
        for (const listener of this.keymapListeners) listener(change);
        return;
      }
      case 'session_created': {
        const session = payload.session as SessionEntry | undefined;
        if (session && !this.sessions.some((entry) => entry.session_id === session.session_id)) {
          this.sessions = [...this.sessions, session];
          this.changed();
        }
        return;
      }
      case 'session_destroyed':
      case 'session_closed': {
        const sessionId = typeof payload.session_id === 'string' ? payload.session_id : '';
        if (sessionId) this.forgetSession(sessionId);
        return;
      }
      case 'session_label_changed': {
        const sessionId = typeof payload.session_id === 'string' ? payload.session_id : '';
        const label = typeof payload.label === 'string' ? payload.label : '';
        this.sessions = this.sessions.map((entry) =>
          entry.session_id === sessionId ? { ...entry, label } : entry,
        );
        this.changed();
        return;
      }
      default:
        return;
    }
  }

  private handleSessionEvent(sessionId: string, event: EventPayload): void {
    switch (event.type) {
      case 'block_event': {
        const blockPayload = event.payload ?? {};
        const blockId = typeof blockPayload.block_id === 'string' ? blockPayload.block_id : '';
        const name = typeof blockPayload.name === 'string' ? blockPayload.name : '';
        if (blockId && name) {
          this.fanBlockEvent({ sessionId, blockId, name, windowId: this.windowOf(blockId) });
        }
        return;
      }
      case 'block_closed': {
        const blockId = typeof event.payload?.block_id === 'string' ? event.payload.block_id : '';
        if (blockId) {
          this.fanBlockEvent({ sessionId, blockId, name: 'block_closed', windowId: this.windowOf(blockId) });
        }
        return;
      }
      case 'session_view_changed': {
        const revision = Number(event.payload?.revision ?? -1);
        if (!this.attached.has(sessionId)) return;
        const current = sessionId === this.selectedSessionId ? this.view?.revision ?? -1 : -1;
        if (revision > current) this.scheduleView(sessionId);
        return;
      }
      case 'session_destroyed': {
        this.forgetSession(sessionId);
        return;
      }
      case 'session_label_changed': {
        const label = typeof event.payload?.label === 'string' ? event.payload.label : '';
        this.sessions = this.sessions.map((entry) =>
          entry.session_id === sessionId ? { ...entry, label } : entry,
        );
        this.changed();
        return;
      }
      default:
        return;
    }
  }

  private scheduleView(sessionId: string): void {
    window.clearTimeout(this.viewTimers.get(sessionId));
    const timer = window.setTimeout(() => {
      this.viewTimers.delete(sessionId);
      void this.refreshView(sessionId);
    }, 60);
    this.viewTimers.set(sessionId, timer);
  }

  async refreshView(sessionId: string): Promise<void> {
    const control = this.control;
    if (!control || !this.attached.has(sessionId)) return;
    try {
      const view = await control.request<View>('session.view', { session_id: sessionId });
      if (sessionId === this.selectedSessionId) this.applyView(view);
    } catch {
      // A session that vanished answers session_not_found; the session list says so too.
    }
  }

  private applyView(view: View): void {
    const previous = this.view;
    if (previous && previous.session_id === view.session_id && view.revision < previous.revision) return;
    this.view = view;
    this.reconcile();
  }

  private forgetSession(sessionId: string): void {
    this.sessions = this.sessions.filter((entry) => entry.session_id !== sessionId);
    this.attached.delete(sessionId);
    if (this.selectedSessionId === sessionId) {
      this.selectedSessionId = null;
      this.view = null;
    }
    for (const [blockId, state] of this.panes) {
      if (state.sessionId === sessionId) this.disposePane(blockId);
    }
    this.changed();
  }

  async selectSession(sessionId: string): Promise<void> {
    if (this.selectedSessionId === sessionId) return;
    this.selectedSessionId = sessionId;
    this.view = null;
    this.changed();
    if (this.attached.has(sessionId)) {
      await this.refreshView(sessionId);
      return;
    }
    const control = this.requireControl();
    try {
      const attach = await control.request<View | { client_id?: string; view?: View }>('session.attach', {
        session_id: sessionId,
      });
      this.attached.add(sessionId);
      if (isView(attach)) this.applyView(attach);
      else if (attach.view) this.applyView(attach.view);
    } catch (cause) {
      this.problem = cause instanceof Error ? cause.message : String(cause);
      this.changed();
    }
  }

  /** The window the view shows: the session's active window, else its first. */
  activeWindow(): Window | null {
    const windows = this.view?.windows ?? [];
    if (windows.length === 0) return null;
    return windows.find((window) => window.window_id === this.view?.active_window_id) ?? windows[0];
  }

  /** Terminal blocks the active window shows, back to front. */
  visibleBlocks(): BlockInfo[] {
    const window = this.activeWindow();
    if (!window) return [];
    const blocks: BlockInfo[] = [];
    for (const layer of window.layers) {
      if (layer.state === 'minimized') continue;
      for (const block of layer.blocks) {
        if (block.block_id && block.creator_name === TERMINAL_CREATOR) blocks.push(block);
      }
    }
    return blocks;
  }

  /** Open streams for what the view shows and close what it no longer does. */
  private reconcile(): void {
    const sessionId = this.view?.session_id ?? this.selectedSessionId;
    if (!sessionId) {
      for (const blockId of [...this.panes.keys()]) this.disposePane(blockId);
      this.changed();
      return;
    }
    const visible = this.visibleBlocks();
    const visibleIds = new Set(visible.map((block) => block.block_id as string));
    for (const blockId of [...this.panes.keys()]) {
      const state = this.panes.get(blockId);
      if (state && (state.sessionId !== sessionId || !visibleIds.has(blockId))) this.disposePane(blockId);
    }
    for (const block of visible) {
      void this.ensureStream(sessionId, block);
    }
    this.changed();
  }

  private async ensureStream(sessionId: string, block: BlockInfo): Promise<void> {
    const blockId = block.block_id as string;
    if (this.panes.has(blockId)) return;
    const control = this.control;
    if (!control) return;

    const pane = this.core.createPane();
    const state: PaneState = {
      sessionId,
      blockId,
      windowId: this.windowOf(blockId),
      label: block.label || block.flavor || blockId,
      pane,
      stream: null,
      owned: false,
      size: null,
      theme: null,
      exitCode: null,
      problem: null,
    };
    this.panes.set(blockId, state);
    this.changed();

    void this.claim(sessionId, blockId).catch(() => {
      // Another client may hold the block; its terminal still streams.
    });

    try {
      let ticket: string | null = await this.freshTicket(sessionId, blockId);
      const stream = new TerminalStream(pane, control.dataUrl, ticket ?? '', {
        onResize: (cols, rows) => {
          pane.resize(cols, rows, 0, 0);
          const current = this.panes.get(blockId);
          if (current) {
            current.size = { cols, rows };
            this.changed();
          }
        },
        onTheme: (theme) => {
          pane.setTheme(theme.foreground, theme.background, theme.cursor, theme.palette);
          const current = this.panes.get(blockId);
          if (current) {
            current.theme = theme;
            this.changed();
          }
        },
        onChildExit: (code) => {
          const current = this.panes.get(blockId);
          if (current) {
            current.exitCode = code;
            this.changed();
            this.fanAlert({
              pane: paneKey(current),
              kind: 'terminal',
              body: `종료 코드 ${code}`,
              report: `${blockId}:exit:${code}`,
            });
          }
        },
        onEnd: (reason) => {
          const current = this.panes.get(blockId);
          if (current) {
            current.problem = reason;
            this.changed();
          }
        },
        onError: (error) => {
          const current = this.panes.get(blockId);
          if (current) {
            current.problem = error.message;
            this.changed();
            this.fanAlert({
              pane: paneKey(current),
              kind: 'error',
              body: error.message,
              report: `${blockId}:error:${error.message}`,
            });
          }
        },
      }, {
        // A stream that must send a new HELLO (its resume window lapsed or a RESUME was
        // refused) gets a fresh ticket; the first HELLO reuses the one fetched above.
        ticket: () => {
          if (ticket) {
            const held = ticket;
            ticket = null;
            return held;
          }
          return this.freshTicket(sessionId, blockId);
        },
      });
      state.stream = stream;
      stream.start();
    } catch (cause) {
      state.problem = cause instanceof Error ? cause.message : String(cause);
      this.changed();
    }
  }

  private async claim(sessionId: string, blockId: string): Promise<void> {
    if (this.claimed.has(blockId)) return;
    this.claimed.add(blockId);
    const control = this.control;
    if (!control) return;
    const result = await control.request<{ blocks: { block_id: string; owner?: string }[] }>(
      'session.own_block',
      { session_id: sessionId, block_ids: [blockId], mode: 'request' },
    );
    const state = this.panes.get(blockId);
    const owner = result.blocks.find((entry) => entry.block_id === blockId)?.owner;
    if (state) {
      state.owned = owner === this.clientId;
      this.changed();
    }
  }

  private disposePane(blockId: string): void {
    const state = this.panes.get(blockId);
    if (!state) return;
    state.stream?.close();
    state.pane.destroy();
    this.panes.delete(blockId);
    this.claimed.delete(blockId);
  }

  async focusWindow(windowId: string): Promise<void> {
    const sessionId = this.selectedSessionId;
    const control = this.control;
    if (!sessionId || !control) return;
    await control.request('session.focus_window', { session_id: sessionId, window_id: windowId });
  }

  async focusBlock(blockId: string): Promise<void> {
    const sessionId = this.selectedSessionId;
    const control = this.control;
    if (!sessionId || !control) return;
    await control.request('session.focus_block', { session_id: sessionId, block_id: blockId });
  }

  async newWindow(): Promise<void> {
    const sessionId = this.selectedSessionId;
    const control = this.control;
    if (!sessionId || !control) return;
    await control.request('session.new_window', {
      session_id: sessionId,
      focus: true,
      layout: { block: { flavor: 'com.superlogical.terminal.shell' } },
    });
  }

  async newSplit(blockId: string, direction: 'horizontal' | 'vertical'): Promise<void> {
    const sessionId = this.selectedSessionId;
    const control = this.control;
    if (!sessionId || !control) return;
    await control.request('session.new_split', {
      session_id: sessionId,
      anchor_id: blockId,
      direction,
      side: 'after',
      layout: { block: { flavor: 'com.superlogical.terminal.shell' } },
      focus: true,
    });
  }

  async closeBlock(blockId: string): Promise<void> {
    const sessionId = this.selectedSessionId;
    const control = this.control;
    if (!sessionId || !control) return;
    await control.request('block.close', { session_id: sessionId, block_id: blockId, undoable: true });
  }

  async createSession(): Promise<void> {
    const control = this.requireControl();
    const result = await control.request<{ session_id: string }>('session.create', {
      initial_windows: [{ layout: { block: { flavor: 'com.superlogical.terminal.shell' } } }],
    });
    if (!this.sessions.some((entry) => entry.session_id === result.session_id)) {
      this.sessions = [...this.sessions, { session_id: result.session_id, label: result.session_id }];
    }
    await this.selectSession(result.session_id);
  }

  writeTo(blockId: string, text: string): void {
    const sessionId = this.selectedSessionId;
    const control = this.control;
    if (!sessionId || !control || text === '') return;
    control
      .request('com.superlogical.terminal.write', {
        session_id: sessionId,
        block_id: blockId,
        args: { data: text },
      })
      .catch(() => {
        // The block may have closed; its pane shows the close reason.
      });
  }

  /** Ask the server to size the terminal to the pane the person sees. */
  requestResize(blockId: string, cols: number, rows: number, cellW: number, cellH: number): void {
    const state = this.panes.get(blockId);
    const sessionId = this.selectedSessionId;
    const control = this.control;
    if (!state || !sessionId || !control) return;
    state.pane.resize(cols, rows, Math.round(cellW), Math.round(cellH));
    if (!state.owned) return;
    control
      .request('com.superlogical.terminal.resize', {
        session_id: sessionId,
        block_id: blockId,
        args: {
          columns: cols,
          rows,
          cell_width_px: Math.max(1, Math.round(cellW)),
          cell_height_px: Math.max(1, Math.round(cellH)),
        },
      })
      .catch(() => {
        // A refused resize leaves the terminal at its own size.
      });
  }

  /**
   * Send one activity poll and fan its answer out through `onActivityPoll`. The answer arrives
   * in the shape `ActivityPoller.dispatch` takes: a snapshot, or the failure code.
   */
  async pollActivity(request: ActivityPollRequest): Promise<ActivityPollAnswer> {
    const base = { requestId: request.id, kind: request.kind, blockId: request.blockId };
    const control = this.control;
    if (!control) return this.fanActivity({ ...base, snapshot: null, error: 'request_failed' });
    try {
      const answer = await control.request<Record<string, unknown>>(ACTIVITY_METHODS[request.kind], {
        session_id: request.sessionId,
        block_id: request.blockId,
      });
      const snapshot = activitySnapshot(request.kind, request.blockId, answer ?? {});
      return this.fanActivity({ ...base, snapshot, error: null });
    } catch (cause) {
      const error = cause instanceof RexError ? cause.code : 'request_failed';
      return this.fanActivity({ ...base, snapshot: null, error });
    }
  }

  /** The ticket a stream's next HELLO offers: the cached bootstrap ticket, else a new one. */
  private async freshTicket(sessionId: string, blockId: string): Promise<string> {
    const held = this.tickets.get(blockId);
    if (held) {
      this.tickets.delete(blockId);
      return held;
    }
    const control = this.requireControl();
    const result = await control.request<{ ticket: string }>('data.connect', {
      session_id: sessionId,
      block_id: blockId,
      data_ref_id: TERMINAL_DATA_REF,
      subprotocol: TERMINAL_SUBPROTOCOL,
    });
    return result.ticket;
  }

  /** The window that shows `blockId` in the current view, when one does. */
  private windowOf(blockId: string): string | null {
    for (const window of this.view?.windows ?? []) {
      for (const layer of window.layers) {
        if (layer.blocks.some((block) => block.block_id === blockId)) return window.window_id;
      }
    }
    return null;
  }

  private fanPrompt(event: PromptEvent): void {
    for (const listener of this.promptListeners) listener(event);
  }

  private fanBlockEvent(event: ClientBlockEvent): void {
    for (const listener of this.blockListeners) listener(event);
  }

  private fanActivity(answer: ActivityPollAnswer): ActivityPollAnswer {
    for (const listener of this.activityListeners) listener(answer);
    return answer;
  }

  private fanAlert(alert: Alert): void {
    for (const listener of this.alertListeners) listener(alert);
  }
  disconnect(): void {
    for (const blockId of [...this.panes.keys()]) this.disposePane(blockId);
    this.control?.close();
    this.control = null;
    this.attached.clear();
    this.tickets.clear();
    this.claimed.clear();
    this.sessions = [];
    this.selectedSessionId = null;
    this.view = null;
    this.status = 'idle';
    this.changed();
  }

  private requireControl(): RexControl {
    if (!this.control) throw new Error('서버에 연결되어 있지 않습니다');
    return this.control;
  }
}
