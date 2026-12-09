//! Questions a Rex action asks the person (parity row 28, E7): the `client_prompt_requested`
//! and `client_prompt_ended` events, the `client.reply` answer, and the palette-shaped overlay
//! that shows one question at a time.
//!
//! Sources of truth: Velo for Android's `ui/ScriptPrompts.kt` (copy, layout, answer rules),
//! `native/src/rex/Prompt.zig` (what the core accepts) and `native/src/rex/protocol.zig`
//! (`clientPromptReply` for the wire shape). The answer is checked here exactly as the core
//! checks it before sending: exactly one of `{"text"}`, `{"ids"}`, `{"cancelled":true}`; text
//! only for an input (or a pick that allows other text); ids for a pick, each offered once, in
//! the question's order; a single pick takes exactly one id.
//!
//! As on Android the question comes up uninvited, so the overlay does **not** take focus or the
//! keyboard: keys typed into the terminal neither fill its field nor answer it. The person has
//! to click it first. Escape cancels only while focus is inside the question (the terminal keeps
//! its own Escape); the dimmed area behind it cancels too, as Android's Back does.
//!
//! The server asks one question at a time, but this client keeps a bounded queue: a question
//! that arrives while another is on screen waits instead of replacing it, and the oldest first
//! is shown when the one before it is answered, cancelled or ended. Past the queue limit a new
//! question is refused `not_supported`, which takes only this client out of it.

import type { EventPayload } from '../rex/types';

export type PromptKind = 'input' | 'pick';

/** One choice of a pick question, as `prompt.items[]` carries it. */
export interface PromptItem {
  readonly id: string;
  readonly title: string;
  readonly subtitle: string | null;
  readonly icon: string | null;
  readonly detail: string | null;
  /** Ticked when the question opens (a multiple pick). */
  readonly selected: boolean;
}

/** A `client_prompt_requested` question, kept as much of it as an answer is checked against. */
export interface PromptRequest {
  /** The event's `call_id`, carried back by `client.reply`. */
  readonly callId: string;
  /** The configured Rex action that asks, when it named itself. */
  readonly action: string | null;
  readonly kind: PromptKind;
  readonly title: string;
  readonly placeholder: string | null;
  /** The input field's starting text (an input question). */
  readonly value: string | null;
  /** The confirming row's word; absent means the default. */
  readonly confirm: string | null;
  readonly multiple: boolean;
  readonly allowOther: boolean;
  readonly items: readonly PromptItem[];
  /** How long the server waits after the question came; null means it does not time out. */
  readonly timeoutMs: number | null;
}

/** The person's answer: typed text, chosen item ids, or closing the question. */
export type PromptAnswer =
  | { readonly text: string }
  | { readonly ids: readonly string[] }
  | { readonly cancelled: true };

/** What `client.reply`'s `result` holds for an answer. */
export interface PromptReplyResult {
  text?: string;
  ids?: string[];
  cancelled?: true;
}

/** The `client.reply` request body (the method's parameters), as the server reads it. */
export interface PromptClientReply {
  call_id: string;
  result?: PromptReplyResult;
  error?: { code: string; message: string };
}

/** What a prompt event turned into. */
export type PromptEvent =
  | { readonly type: 'request'; readonly request: PromptRequest }
  | { readonly type: 'ended'; readonly callId: string }
  | { readonly type: 'refused'; readonly callId: string; readonly message: string }
  | { readonly type: 'ignored' };

/** Reasons this client refuses a question, worded as Velo's core words them. */
export const PROMPT_UNREADABLE = 'Velo could not read the question.';
export const PROMPT_UNKNOWN_KIND = 'Velo does not show this kind of question.';
export const PROMPT_BUSY = 'Velo Web is showing another question from Rex. Answer it, then ask again.';

export const NOT_SUPPORTED = 'not_supported';

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function asBoolean(value: unknown): boolean {
  return value === true;
}

function asCount(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : null;
}

/**
 * Reads one control event: a question, the end of one, a refusal for one this client cannot
 * show, or nothing. The rules are the core's `Prompt.read`: a call id is needed, an unknown or
 * unreadable question is answered `not_supported` at once so the server stops waiting on this
 * client.
 */
export function readPromptEvent(event: EventPayload): PromptEvent {
  const payload = asRecord(event.payload);
  if (event.type === 'client_prompt_ended') {
    const callId = payload ? asString(payload.call_id) : null;
    return callId ? { type: 'ended', callId } : { type: 'ignored' };
  }
  if (event.type !== 'client_prompt_requested') return { type: 'ignored' };
  const callId = payload ? asString(payload.call_id) : null;
  if (!callId) return { type: 'ignored' };
  const prompt = payload ? asRecord(payload.prompt) : null;
  if (!prompt) return { type: 'refused', callId, message: PROMPT_UNREADABLE };
  const kindText = asString(prompt.kind);
  if (kindText !== 'input' && kindText !== 'pick') {
    return { type: 'refused', callId, message: PROMPT_UNKNOWN_KIND };
  }
  const kind: PromptKind = kindText;
  const title = asString(prompt.title);
  if (title === null) return { type: 'refused', callId, message: PROMPT_UNREADABLE };
  const multiple = kind === 'pick' && asBoolean(prompt.multiple);
  const allowOther = kind === 'pick' && !multiple && asBoolean(prompt.allow_other);
  const items: PromptItem[] = [];
  if (kind === 'pick') {
    const listed = prompt.items;
    if (listed !== undefined && listed !== null) {
      if (!Array.isArray(listed)) return { type: 'refused', callId, message: PROMPT_UNREADABLE };
      for (const raw of listed) {
        const item = asRecord(raw);
        const id = item ? asString(item.id) : null;
        const itemTitle = item ? asString(item.title) : null;
        if (!item || id === null || itemTitle === null) {
          return { type: 'refused', callId, message: PROMPT_UNREADABLE };
        }
        items.push({
          id,
          title: itemTitle,
          subtitle: asString(item.subtitle),
          icon: asString(item.icon),
          detail: asString(item.detail),
          selected: multiple && asBoolean(item.selected),
        });
      }
    }
  }
  return {
    type: 'request',
    request: {
      callId,
      action: asString(payload?.action),
      kind,
      title,
      placeholder: asString(prompt.placeholder),
      value: asString(prompt.value),
      confirm: asString(prompt.confirm),
      multiple,
      allowOther,
      items,
      timeoutMs: asCount(payload?.timeout_ms),
    },
  };
}

/**
 * The answer normalized for `client.reply`, or null when the question does not take it (the
 * core's `Prompt.reply`). Ids come back in the question's order, as the server expects.
 */
export function promptResultPayload(request: PromptRequest, answer: PromptAnswer): PromptReplyResult | null {
  const given = asRecord(answer);
  if (!given) return null;
  const givenKeys = ['text', 'ids', 'cancelled'].filter((key) => given[key] !== undefined);
  if (givenKeys.length !== 1) return null;

  if (givenKeys[0] === 'cancelled') {
    return given.cancelled === true ? { cancelled: true } : null;
  }

  if (givenKeys[0] === 'text') {
    const text = given.text;
    if (typeof text !== 'string') return null;
    if (!(request.kind === 'input' || request.allowOther)) return null;
    return { text };
  }

  const chosen = given.ids;
  if (request.kind !== 'pick' || !Array.isArray(chosen)) return null;
  if (chosen.some((id) => typeof id !== 'string')) return null;
  const offered = new Map(request.items.map((item, index) => [item.id, index] as const));
  const marks = new Set<string>();
  for (const id of chosen as string[]) {
    if (!offered.has(id) || marks.has(id)) return null;
    marks.add(id);
  }
  if (!request.multiple && chosen.length !== 1) return null;
  const ordered = request.items.filter((item) => marks.has(item.id)).map((item) => item.id);
  return { ids: ordered };
}

/** The whole `client.reply` body for an answer, or null when the question does not take it. */
export function promptReplyPayload(request: PromptRequest, answer: PromptAnswer): PromptClientReply | null {
  const result = promptResultPayload(request, answer);
  return result ? { call_id: request.callId, result } : null;
}

/** The `client.reply` body that takes this client out of a question it cannot show. */
export function promptRefusalPayload(
  callId: string,
  message: string,
  code: string = NOT_SUPPORTED,
): PromptClientReply {
  return { call_id: callId, error: { code, message } };
}

// --- queue -------------------------------------------------------------------------------------

export interface PromptQueueEntry {
  readonly request: PromptRequest;
  /** When the question arrived. */
  readonly at: number;
  /** When the server stops waiting; null for a question without a time. */
  readonly due: number | null;
}

export type PromptQueueOutcome = 'shown' | 'queued' | 'busy' | 'duplicate';

/**
 * The questions waiting for the person, oldest first. Pure bookkeeping: no timer, no DOM and no
 * socket; `PromptCenter` drives it. Expiry is checked on every change and when `expire` is
 * called, so a late-arriving change cannot sit behind a question whose time is already over.
 */
export class PromptQueue {
  private currentEntry: PromptQueueEntry | null = null;
  private waiting: PromptQueueEntry[] = [];
  private readonly listeners = new Set<() => void>();

  private readonly now: () => number;
  /** Questions kept behind the one on screen; past it a question is refused. */
  private readonly limit: number;

  constructor(now: () => number = () => Date.now(), limit = 8) {
    this.now = now;
    this.limit = limit;
  }

  get current(): PromptRequest | null {
    return this.currentEntry?.request ?? null;
  }

  /** The nearest time a question's server stops waiting, for the caller's timer. */
  nextDue(): number | null {
    let due: number | null = null;
    for (const entry of [this.currentEntry, ...this.waiting]) {
      if (!entry || entry.due === null) continue;
      if (due === null || entry.due < due) due = entry.due;
    }
    return due;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }

  /** Adds a question; it is shown when nothing else is. */
  add(request: PromptRequest): PromptQueueOutcome {
    this.sweep(this.now());
    if (this.has(request.callId)) return 'duplicate';
    const at = this.now();
    const entry: PromptQueueEntry = {
      request,
      at,
      due: request.timeoutMs === null ? null : at + request.timeoutMs,
    };
    if (!this.currentEntry) {
      this.currentEntry = entry;
    } else {
      if (this.waiting.length >= this.limit) return 'busy';
      this.waiting.push(entry);
    }
    this.changed();
    return this.currentEntry === entry ? 'shown' : 'queued';
  }

  /** Drops the question on screen and shows the next waiting one; returns what was dropped. */
  finishCurrent(): PromptRequest | null {
    const entry = this.currentEntry;
    if (!entry) return null;
    this.currentEntry = this.waiting.shift() ?? null;
    this.changed();
    return entry.request;
  }

  /** Ends one question wherever it waits; returns whether it was still there. */
  remove(callId: string): boolean {
    if (this.currentEntry?.request.callId === callId) {
      this.currentEntry = this.waiting.shift() ?? null;
      this.changed();
      return true;
    }
    const index = this.waiting.findIndex((entry) => entry.request.callId === callId);
    if (index < 0) return false;
    this.waiting.splice(index, 1);
    this.changed();
    return true;
  }

  /**
   * Drops every question whose time is over; the server ended those itself, so nothing is sent
   * back. Returns the dropped questions.
   */
  expire(at: number = this.now()): PromptRequest[] {
    return this.sweep(at);
  }

  private sweep(at: number): PromptRequest[] {
    const expired: PromptRequest[] = [];
    if (this.currentEntry && this.currentEntry.due !== null && this.currentEntry.due <= at) {
      expired.push(this.currentEntry.request);
      this.currentEntry = null;
    }
    const kept: PromptQueueEntry[] = [];
    for (const entry of this.waiting) {
      if (entry.due !== null && entry.due <= at) expired.push(entry.request);
      else kept.push(entry);
    }
    this.waiting = kept;
    if (this.currentEntry === null) this.currentEntry = this.waiting.shift() ?? null;
    if (expired.length > 0) this.changed();
    return expired;
  }

  private has(callId: string): boolean {
    return (
      this.currentEntry?.request.callId === callId ||
      this.waiting.some((entry) => entry.request.callId === callId)
    );
  }

  /** Discards everything without a reply (the connection went away). */
  clear(): void {
    const had = this.currentEntry !== null || this.waiting.length > 0;
    this.currentEntry = null;
    this.waiting = [];
    if (had) this.changed();
  }
}

// --- overlay -----------------------------------------------------------------------------------

export interface PromptOverlayOptions {
  /** Where the overlay mounts; `document.body` by default. */
  readonly parent?: HTMLElement;
}

export interface PromptShowOptions {
  /** The remote that asks, shown when more than one is connected (as Android names it). */
  readonly remote?: string | null;
  readonly onAnswer: (answer: PromptAnswer) => void;
}

const STYLE_ID = 'velo-prompt-style';

const PROMPT_CSS = `
.velo-prompt {
  position: fixed;
  inset: 0;
  z-index: 1100;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding: 8px;
}
.velo-prompt[hidden] { display: none; }
.velo-prompt-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.45);
}
.velo-prompt-panel {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 8px;
  box-sizing: border-box;
  width: min(420px, 100%);
  max-height: min(520px, calc(100dvh - 16px));
  margin-top: 4vh;
  padding: 14px;
  overflow: hidden;
  background: var(--surface, #191921);
  color: var(--fg, #e6e6ea);
  border: 1px solid var(--border, #2a2a33);
  border-radius: 32px;
  box-shadow: 0 12px 12px rgba(0, 0, 0, 0.45);
  font: 16px/1.19 ui-sans-serif, system-ui, sans-serif;
}
.velo-prompt-head {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}
.velo-prompt-heading {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
  flex: 1;
}
.velo-prompt-title {
  margin: 0;
  color: var(--muted, #9a9aa6);
  font-size: 16px;
  font-weight: 400;
  overflow-wrap: anywhere;
}
.velo-prompt-caption {
  color: var(--muted, #9a9aa6);
  font-size: 13px;
  line-height: 1.15;
}
.velo-prompt-cancel {
  flex: none;
  min-width: 48px;
  min-height: 48px;
  margin: -8px -8px 0 0;
  border: 0;
  border-radius: 24px;
  background: transparent;
  color: var(--muted, #9a9aa6);
  font: inherit;
  font-size: 15px;
  cursor: pointer;
}
.velo-prompt-cancel:hover { color: var(--fg, #e6e6ea); }
.velo-prompt-field {
  box-sizing: border-box;
  width: 100%;
  min-height: 44px;
  padding: 10px 12px;
  border: 1px solid var(--border, #2a2a33);
  border-radius: 12px;
  background: var(--bg, #101014);
  color: var(--fg, #e6e6ea);
  font: inherit;
  font-size: 16px;
}
.velo-prompt-field::placeholder { color: var(--muted, #9a9aa6); }
.velo-prompt-panel :focus-visible {
  outline: 1px solid var(--accent, #58c4dc);
  outline-offset: 1px;
}
.velo-prompt-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-height: 0;
  overflow-y: auto;
}
.velo-prompt-row {
  display: flex;
  align-items: center;
  gap: 12px;
  box-sizing: border-box;
  width: 100%;
  min-height: 48px;
  padding: 6px 17px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--fg, #e6e6ea);
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.velo-prompt-row:hover,
.velo-prompt-row.velo-prompt-active { background: var(--border, #2a2a33); }
.velo-prompt-row[aria-selected="true"] {
  background: color-mix(in srgb, var(--accent, #58c4dc) 16%, transparent);
}
.velo-prompt-row-text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}
.velo-prompt-row-title { overflow-wrap: anywhere; }
.velo-prompt-row-note {
  color: var(--muted, #9a9aa6);
  font-size: 13px;
  line-height: 1.15;
  overflow-wrap: anywhere;
}
.velo-prompt-check {
  flex: none;
  width: 20px;
  height: 20px;
  border: 1px solid var(--muted, #9a9aa6);
  border-radius: 5px;
}
.velo-prompt-row[aria-checked="true"] .velo-prompt-check {
  border-color: var(--accent, #58c4dc);
  background: var(--accent, #58c4dc);
}
.velo-prompt-empty {
  margin: 0;
  padding: 8px 17px;
  color: var(--muted, #9a9aa6);
  font-size: 16px;
}
.velo-prompt-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 24px;
  color: var(--muted, #9a9aa6);
  font-size: 13px;
}
`;

let styleInstalled = false;

function installStyle(): void {
  if (styleInstalled) return;
  styleInstalled = true;
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = PROMPT_CSS;
  document.head.append(style);
}

let overlayCount = 0;

/**
 * The question on screen, drawn in the command palette's shape from Velo's baseline: the title
 * (with the remote and the action that asks), a field, then the rows; an input or multiple
 * pick ends with the confirming row. It never takes focus when it opens (Android keeps the
 * terminal's keys), cancels on Escape only while focus is inside, and on a tap behind it.
 */
export class PromptOverlay {
  private readonly root: HTMLDivElement;
  private readonly panel: HTMLDivElement;
  private readonly titleEl: HTMLHeadingElement;
  private readonly caption: HTMLDivElement;
  private readonly field: HTMLInputElement;
  private readonly list: HTMLDivElement;
  private readonly empty: HTMLParagraphElement;
  private readonly foot: HTMLDivElement;
  private readonly uid = `velo-prompt-${(overlayCount += 1)}`;
  private readonly parent: HTMLElement;
  private open = false;
  private request: PromptRequest | null = null;
  private onAnswer: ((answer: PromptAnswer) => void) | null = null;
  private chosen = new Set<string>();
  private matches: PromptItem[] = [];
  private rows: HTMLButtonElement[] = [];
  /** What Enter does on each row, in the same order as `rows`. */
  private actions: (() => void)[] = [];
  private activeIndex = -1;
  private focusBefore: HTMLElement | null = null;
  private destroyed = false;

  constructor(options: PromptOverlayOptions = {}) {
    installStyle();
    this.parent = options.parent ?? document.body;

    this.root = document.createElement('div');
    this.root.className = 'velo-prompt';
    this.root.hidden = true;

    const backdrop = document.createElement('div');
    backdrop.className = 'velo-prompt-backdrop';
    backdrop.addEventListener('pointerdown', () => this.cancel());

    this.panel = document.createElement('div');
    this.panel.className = 'velo-prompt-panel';
    this.panel.setAttribute('role', 'dialog');
    this.panel.setAttribute('aria-modal', 'true');
    this.panel.setAttribute('aria-labelledby', `${this.uid}-title`);
    this.panel.addEventListener('keydown', (event) => this.handleKey(event));

    const heading = document.createElement('div');
    heading.className = 'velo-prompt-head';
    this.titleEl = document.createElement('h2');
    this.titleEl.className = 'velo-prompt-title';
    this.titleEl.id = `${this.uid}-title`;
    this.caption = document.createElement('div');
    this.caption.className = 'velo-prompt-caption';
    this.caption.hidden = true;
    const text = document.createElement('div');
    text.className = 'velo-prompt-heading';
    text.append(this.titleEl, this.caption);

    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'velo-prompt-cancel';
    cancel.textContent = '취소';
    cancel.setAttribute('aria-label', '질문 닫기');
    cancel.addEventListener('click', () => this.cancel());
    heading.append(text, cancel);

    this.field = document.createElement('input');
    this.field.className = 'velo-prompt-field';
    this.field.type = 'text';
    this.field.autocomplete = 'off';
    this.field.spellcheck = false;
    this.field.setAttribute('aria-controls', `${this.uid}-list`);
    this.field.addEventListener('input', () => this.renderRows());
    this.field.addEventListener('keydown', (event) => this.handleFieldKey(event));

    this.list = document.createElement('div');
    this.list.className = 'velo-prompt-list';
    this.list.id = `${this.uid}-list`;
    this.list.setAttribute('role', 'listbox');
    this.list.setAttribute('aria-label', '항목');

    this.empty = document.createElement('p');
    this.empty.className = 'velo-prompt-empty';
    this.empty.hidden = true;
    this.empty.textContent = '일치하는 항목 없음';

    this.foot = document.createElement('div');
    this.foot.className = 'velo-prompt-foot';
    this.foot.setAttribute('role', 'status');

    this.panel.append(heading, this.field, this.list, this.empty, this.foot);
    this.root.append(backdrop, this.panel);
  }

  get isOpen(): boolean {
    return this.open;
  }

  show(request: PromptRequest, options: PromptShowOptions): void {
    if (this.destroyed) return;
    if (!this.open) {
      const focused = document.activeElement;
      this.focusBefore = focused instanceof HTMLElement && focused !== document.body ? focused : null;
    }
    this.request = request;
    this.onAnswer = options.onAnswer;
    this.open = true;
    this.chosen = new Set(request.items.filter((item) => item.selected).map((item) => item.id));
    // As Android, one first line: the remote's name and the title ("remote · title").
    const remote = options.remote?.trim() || null;
    this.titleEl.textContent = remote ? `${remote} · ${request.title}` : request.title;
    // The caption is the action that asks it ("Asked by <action>").
    this.caption.textContent = request.action ? `보낸 액션: ${request.action}` : '';
    this.caption.hidden = !request.action;

    this.field.value = request.kind === 'input' ? request.value ?? '' : '';
    this.field.placeholder = request.kind === 'input'
      ? request.placeholder ?? ''
      : request.placeholder ?? '필터';
    this.field.setAttribute('aria-label', request.kind === 'input' ? request.title : '항목 필터');
    if (request.kind === 'pick') {
      this.field.setAttribute('role', 'combobox');
      this.field.setAttribute('aria-expanded', 'true');
      this.field.setAttribute('aria-autocomplete', 'list');
    } else {
      this.field.removeAttribute('role');
      this.field.removeAttribute('aria-expanded');
      this.field.removeAttribute('aria-autocomplete');
    }

    this.foot.textContent = request.kind === 'input'
      ? 'Enter 완료 · Esc 취소'
      : '↑↓ 이동 · Enter 선택 · Esc 취소';

    this.root.hidden = false;
    this.parent.append(this.root);
    this.renderRows();
    // Deliberately no focus(): Android keeps the terminal's keys until the person touches it.
  }

  close(): void {
    if (!this.open) return;
    this.open = false;
    this.request = null;
    this.onAnswer = null;
    this.rows = [];
    this.matches = [];
    this.activeIndex = -1;
    this.root.hidden = true;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && this.root.contains(focused)) {
      const back = this.focusBefore;
      this.focusBefore = null;
      if (back && back.isConnected) back.focus();
    }
    this.list.replaceChildren();
    this.field.removeAttribute('aria-activedescendant');
  }

  destroy(): void {
    this.destroyed = true;
    this.close();
    this.root.remove();
  }

  private cancel(): void {
    const answer = this.onAnswer;
    answer?.({ cancelled: true });
  }

  private answerWith(answer: PromptAnswer): void {
    const handler = this.onAnswer;
    if (!handler) return;
    handler(answer);
  }

  private typed(): string {
    return this.field.value;
  }

  private filtered(): PromptItem[] {
    const request = this.request;
    if (!request || request.kind !== 'pick') return [];
    const needle = this.typed().trim().toLowerCase();
    if (needle === '') return [...request.items];
    return request.items.filter((item) =>
      item.title.toLowerCase().includes(needle) ||
      (item.subtitle?.toLowerCase().includes(needle) ?? false),
    );
  }

  /** As Android's `onGo`: the keyboard's Go answers what the question takes. */
  private go(): void {
    const request = this.request;
    if (!request) return;
    if (request.kind === 'input') {
      this.answerWith({ text: this.typed() });
      return;
    }
    if (request.multiple) {
      const ids = request.items.map((item) => item.id).filter((id) => this.chosen.has(id));
      this.answerWith({ ids });
      return;
    }
    const first = this.matches[0];
    if (first) this.answerWith({ ids: [first.id] });
    else if (this.allowOther() && this.typed().trim() !== '') this.answerWith({ text: this.typed().trim() });
  }

  private allowOther(): boolean {
    return this.request?.allowOther === true;
  }

  private pickItem(item: PromptItem): void {
    const request = this.request;
    if (!request) return;
    if (!request.multiple) {
      this.answerWith({ ids: [item.id] });
      return;
    }
    if (this.chosen.has(item.id)) this.chosen.delete(item.id);
    else this.chosen.add(item.id);
    this.renderRows();
  }

  private renderRows(): void {
    const request = this.request;
    this.matches = this.filtered();
    this.list.replaceChildren();
    this.rows = [];
    this.actions = [];
    this.activeIndex = -1;
    this.field.removeAttribute('aria-activedescendant');
    if (!request) return;

    if (request.kind === 'input') {
      this.empty.hidden = true;
      this.renderConfirmRow(request);
      return;
    }

    for (const item of this.matches) {
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'velo-prompt-row';
      row.id = `${this.uid}-row-${this.rows.length}`;
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(request.multiple && this.chosen.has(item.id)));
      if (request.multiple) {
        row.setAttribute('aria-checked', String(this.chosen.has(item.id)));
        const check = document.createElement('span');
        check.className = 'velo-prompt-check';
        check.setAttribute('aria-hidden', 'true');
        row.append(check);
      }
      const text = document.createElement('span');
      text.className = 'velo-prompt-row-text';
      const title = document.createElement('span');
      title.className = 'velo-prompt-row-title';
      title.textContent = item.title;
      text.append(title);
      const note = [item.subtitle, item.detail].filter((line): line is string => !!line && line !== '').join(' · ');
      if (note !== '') {
        const detail = document.createElement('span');
        detail.className = 'velo-prompt-row-note';
        detail.textContent = note;
        text.append(detail);
      }
      row.append(text);
      row.addEventListener('click', () => this.pickItem(item));
      this.list.append(row);
      this.rows.push(row);
      this.actions.push(() => this.pickItem(item));
    }

    const typed = this.typed().trim();
    if (this.allowOther() && typed !== '') {
      this.list.append(this.otherRow(typed));
    }

    this.empty.hidden = this.matches.length > 0 || (this.allowOther() && typed !== '');
    if (request.multiple) this.renderConfirmRow(request);
  }

  private otherRow(typed: string): HTMLButtonElement {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'velo-prompt-row';
    row.appendChild(document.createTextNode(`“${typed}” 사용`));
    row.addEventListener('click', () => this.answerWith({ text: typed }));
    this.rows.push(row);
    this.actions.push(() => this.answerWith({ text: typed }));
    return row;
  }

  private renderConfirmRow(request: PromptRequest): void {
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'velo-prompt-row';
    row.textContent = request.confirm?.trim() || '완료';
    row.addEventListener('click', () => this.go());
    this.list.append(row);
    this.rows.push(row);
    this.actions.push(() => this.go());
  }

  private handleFieldKey(event: KeyboardEvent): void {
    const request = this.request;
    if (!request) return;
    if (event.key === 'Enter' || event.key === 'NumpadEnter') {
      if (event.isComposing) return;
      event.preventDefault();
      const active = this.activeIndex >= 0 ? this.actions[this.activeIndex] : null;
      if (active) active();
      else this.go();
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.cancel();
      return;
    }
    if (request.kind === 'pick' && this.rows.length > 0) {
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        const delta = event.key === 'ArrowDown' ? 1 : -1;
        this.setActive(this.activeIndex < 0 ? 0 : this.activeIndex + delta);
      } else if (event.key === 'Home') {
        event.preventDefault();
        this.setActive(0);
      } else if (event.key === 'End') {
        event.preventDefault();
        this.setActive(this.rows.length - 1);
      }
    }
  }

  private handleKey(event: KeyboardEvent): void {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    event.stopPropagation();
    this.cancel();
  }

  private setActive(index: number): void {
    if (this.rows.length === 0) return;
    const next = ((index % this.rows.length) + this.rows.length) % this.rows.length;
    const previous = this.rows[this.activeIndex];
    if (previous) this.unhighlight(previous);
    this.activeIndex = next;
    const row = this.rows[next];
    if (!row) return;
    row.classList.add('velo-prompt-active');
    if (row.getAttribute('role') === 'option' && this.request?.multiple !== true) {
      row.setAttribute('aria-selected', 'true');
    }
    this.field.setAttribute('aria-activedescendant', row.id);
    row.scrollIntoView({ block: 'nearest' });
  }

  private unhighlight(row: HTMLButtonElement): void {
    row.classList.remove('velo-prompt-active');
    if (row.getAttribute('role') === 'option' && this.request?.multiple !== true) {
      row.setAttribute('aria-selected', 'false');
    }
  }
}

// --- center ------------------------------------------------------------------------------------

export type PromptStep = 'shown' | 'queued' | 'busy' | 'ended' | 'ignored' | 'refused';

export interface PromptCenterOptions {
  /**
   * Sends the `client.reply` body: the integration calls
   * `control.request('client.reply', payload)`. Failures are reported to `onError`.
   */
  readonly reply: (payload: PromptClientReply) => void | Promise<void>;
  /** Mount point of the overlay; omit for no UI (headless wiring or tests). */
  readonly parent?: HTMLElement | null;
  /** The connected remote's label, shown when it asks (Android names it with >1 remote). */
  readonly remote?: () => string | null;
  /** Injected clock for expiry; `Date.now` by default. */
  readonly now?: () => number;
  /** Questions kept behind the one on screen; default 8, as `PromptQueue`. */
  readonly queueLimit?: number;
  readonly onError?: (payload: PromptClientReply, error: unknown) => void;
}

/**
 * The whole answer path: questions in (`receive`), the current one on screen, the person's
 * answer or cancellation out (`client.reply`), the queue behind it, and the server's or the
 * passage of time's end. The caller forwards control events and disposes it with the connection.
 */
export class PromptCenter {
  readonly queue: PromptQueue;
  private readonly overlay: PromptOverlay | null;
  private readonly reply: (payload: PromptClientReply) => void | Promise<void>;
  private readonly remote: () => string | null;
  private readonly onError: (payload: PromptClientReply, error: unknown) => void;
  private readonly now: () => number;
  private readonly unsubscribe: () => void;
  private timer: number | null = null;
  private shownCall: string | null = null;
  private destroyed = false;

  constructor(options: PromptCenterOptions) {
    this.now = options.now ?? (() => Date.now());
    this.reply = options.reply;
    this.remote = options.remote ?? (() => null);
    this.onError = options.onError ?? ((payload, error) => {
      console.error(`prompt ${payload.call_id}: reply failed`, error);
    });
    this.queue = new PromptQueue(this.now, options.queueLimit);
    this.overlay = options.parent === null || typeof document === 'undefined'
      ? null
      : new PromptOverlay({ parent: options.parent ?? undefined });
    this.unsubscribe = this.queue.subscribe(() => this.sync());
  }

  /** The question on screen, or null. */
  get current(): PromptRequest | null {
    return this.queue.current;
  }

  /** Handles one control event; returns what the client did. */
  receive(event: EventPayload): PromptStep {
    if (this.destroyed) return 'ignored';
    const read = readPromptEvent(event);
    switch (read.type) {
      case 'ended':
        if (!this.queue.remove(read.callId)) return 'ignored';
        this.sync();
        return 'ended';
      case 'refused':
        this.send(promptRefusalPayload(read.callId, read.message));
        return 'refused';
      case 'request': {
        const outcome = this.queue.add(read.request);
        if (outcome === 'busy') this.send(promptRefusalPayload(read.request.callId, PROMPT_BUSY));
        this.sync();
        return outcome === 'duplicate' ? 'ignored' : outcome;
      }
      default:
        return 'ignored';
    }
  }

  /**
   * The person's answer to the question on screen; false when it does not fit (it stays open)
   * or when `callId` names a question that is no longer the one shown.
   */
  answer(answer: PromptAnswer, callId?: string): boolean {
    if (this.destroyed) return false;
    const request = this.queue.current;
    if (!request || (callId !== undefined && callId !== request.callId)) return false;
    const payload = promptReplyPayload(request, answer);
    if (!payload) return false;
    this.queue.finishCurrent();
    this.send(payload);
    this.sync();
    return true;
  }

  /** Closes the question on screen as cancelled. */
  cancel(): boolean {
    return this.answer({ cancelled: true });
  }

  /** Drops every question without a reply (the connection went away). */
  clear(): void {
    this.clearTimer();
    this.queue.clear();
    this.overlay?.close();
    this.shownCall = null;
  }

  destroy(): void {
    this.destroyed = true;
    this.unsubscribe();
    this.clear();
    this.overlay?.destroy();
  }

  private send(payload: PromptClientReply): void {
    try {
      const result = this.reply(payload);
      if (result instanceof Promise) result.catch((error: unknown) => this.onError(payload, error));
    } catch (error) {
      this.onError(payload, error);
    }
  }

  private sync(): void {
    if (this.destroyed) return;
    const current = this.queue.current;
    if (!current) {
      this.shownCall = null;
      this.overlay?.close();
      this.clearTimer();
      return;
    }
    if (this.shownCall !== current.callId) {
      this.shownCall = current.callId;
      this.overlay?.show(current, {
        remote: this.remote(),
        onAnswer: (answer) => {
          this.answer(answer, current.callId);
        },
      });
    }
    this.schedule();
  }

  private schedule(): void {
    this.clearTimer();
    const due = this.queue.nextDue();
    if (due === null) return;
    const delay = Math.min(Math.max(0, due - this.now()), 2 ** 31 - 1);
    this.timer = window.setTimeout(() => {
      this.timer = null;
      this.queue.expire(this.now());
      this.sync();
    }, delay);
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    window.clearTimeout(this.timer);
    this.timer = null;
  }
}
