//! The DOM key bar (#24): sticky modifiers with a double-tap lock, repeating edit keys, an arrow
//! stick, macro keys kept in the settings store, and a paste key. Everything it sends goes through the
//! injected {@link KeyBarHost}, as Android key events, so the terminal view owns none of this.

import { META_ALT, META_CTRL, META_SHIFT, type KeyInput } from './keys';
import { LEGACY_KEYS, bindSettingsStorage } from '../app/settings-store';

/** Where the bar sends what it makes: Android-encoded key events, and literal text for macros/paste. */
export interface KeyBarHost {
  /** One Android key event: 0 is a press, 1 a release, 2 an auto-repeat. */
  key(input: KeyInput): void;
  /** Literal terminal input for a macro's text steps and the paste key. */
  text(text: string): void;
}

/** The storage the bar reads and writes; the shared settings store unless one is given, `null` for memory only. */
export type KeyBarStorage = Pick<Storage, 'getItem' | 'setItem'>;

export interface KeyBarOptions {
  /** Keys in bar order, overriding the saved order. */
  keys?: readonly string[];
  /** Storage override; omit for the settings store, pass `null` to keep macros in memory. */
  storage?: KeyBarStorage | null;
  /** A second tap on a modifier locks it when it comes down this soon after the first left (300 ms, Android's). */
  doubleTapMs?: number;
  /** How long a repeating key is held before it repeats (500 ms, Android's long-press timeout). */
  repeatDelayMs?: number;
  /** How often a held key repeats (60 ms, as the native key bar's beat). */
  repeatIntervalMs?: number;
  /** How far the arrow stick's finger must travel before it sends an arrow. */
  slopPx?: number;
  /** Clock in milliseconds; `performance.now()` unless given. */
  now?: () => number;
  /** Document the bar builds in; the ambient one unless given. */
  document?: Document;
  /** Reads the clipboard for the paste key; defaults to the async Clipboard API. */
  readClipboard?: () => Promise<string>;
}

/** One step of a macro: literal text, or a key sent as a press and a release. */
export type MacroStep =
  | { kind: 'text'; text: string }
  | { kind: 'key'; keyCode: number; meta: number; unicode: number };

/** A macro on the bar. Its `id` is the key's name in the layout, so renaming never moves it. */
export interface KeyMacro {
  id: string;
  label: string;
  source: string;
}

export const MACRO_STORAGE_KEY = LEGACY_KEYS.keyMacros;
export const KEY_ORDER_STORAGE_KEY = LEGACY_KEYS.keyOrder;

export const MAX_MACROS = 32;
export const MAX_MACRO_STEPS = 32;
export const MAX_MACRO_LABEL_LENGTH = 24;
export const MAX_MACRO_SOURCE_LENGTH = 2048;

type Modifier = 'Ctrl' | 'Alt' | 'Shift';

interface KeySpec {
  id: string;
  label: string;
  spoken: string;
  keyCode: number;
  meta?: number;
  unicode?: number;
  repeat?: boolean;
}

interface ModifierState {
  hold: 'idle' | 'armed' | 'locked';
  /** When the last tap that armed this modifier left; a second tap soon after locks it. */
  lastUp: number | null;
}

interface PressState {
  down: number;
  repeats: number;
}

const MODIFIERS: readonly Modifier[] = ['Ctrl', 'Alt', 'Shift'];

/** Android key codes for the keys the bar draws. */
const KEY_SPECS: Record<string, KeySpec> = {
  Esc: { id: 'Esc', label: 'Esc', spoken: '이스케이프', keyCode: 111 },
  Tab: { id: 'Tab', label: 'Tab', spoken: '탭', keyCode: 61 },
  BackTab: { id: 'BackTab', label: '⇧Tab', spoken: '시프트 탭', keyCode: 61, meta: META_SHIFT },
  Left: { id: 'Left', label: '←', spoken: '왼쪽 화살표', keyCode: 21, repeat: true },
  Up: { id: 'Up', label: '↑', spoken: '위쪽 화살표', keyCode: 19, repeat: true },
  Down: { id: 'Down', label: '↓', spoken: '아래쪽 화살표', keyCode: 20, repeat: true },
  Right: { id: 'Right', label: '→', spoken: '오른쪽 화살표', keyCode: 22, repeat: true },
  Space: { id: 'Space', label: 'Space', spoken: '스페이스', keyCode: 62, unicode: 0x20 },
  Backspace: { id: 'Backspace', label: '⌫', spoken: '백스페이스', keyCode: 67, repeat: true },
  Delete: { id: 'Delete', label: 'Del', spoken: '삭제', keyCode: 112, repeat: true },
};


/** The bar's default order: modifiers, navigation, editing, then paste and the macro editor. */
export const DEFAULT_KEY_BAR: readonly string[] = [
  'Ctrl',
  'Alt',
  'Shift',
  'Esc',
  'Tab',
  'BackTab',
  'Arrows',
  'Left',
  'Up',
  'Down',
  'Right',
  'Space',
  'Backspace',
  'Delete',
  'Paste',
  'Macros',
];

const ARROWS_KEY = 'Arrows';
const PASTE_KEY = 'Paste';
const MACROS_KEY = 'Macros';

const MACRO_ID = /^Macro\.[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const NAMED_KEYS: Record<string, number> = {
  esc: 111,
  escape: 111,
  tab: 61,
  backtab: 61,
  enter: 66,
  left: 21,
  right: 22,
  up: 19,
  down: 20,
  home: 122,
  end: 123,
  pgup: 92,
  pgdn: 93,
  space: 62,
  backspace: 67,
  delete: 112,
  del: 112,
};

/** No terminal controls, line separators, lone surrogates or characters invalid in storage. */
function printableLine(text: string): boolean {
  for (const char of text) {
    const cp = char.codePointAt(0) ?? 0;
    if (cp < 0x20 || (cp >= 0x7f && cp <= 0x9f) || (cp >= 0xd800 && cp <= 0xdfff)) return false;
    if (cp === 0x2028 || cp === 0x2029 || cp >= 0xfffe) return false;
  }
  return true;
}

/** Whether [label] can name a macro: 1 to 24 printable characters. */
export function validMacroLabel(label: string): boolean {
  return label.length > 0 && label.length <= MAX_MACRO_LABEL_LENGTH && label.trim() !== '' && printableLine(label);
}

function parseChord(chord: string): MacroStep | null {
  // Key names are ASCII: never case-fold a Unicode letter into an ASCII key.
  if (!/^[A-Za-z0-9+]+$/.test(chord)) return null;
  const parts = chord.toLowerCase().split('+');
  if (parts.length > 4 || parts.some((part) => part === '')) return null;
  let meta = 0;
  for (let i = 0; i < parts.length - 1; i += 1) {
    const bit = parts[i] === 'ctrl' ? META_CTRL : parts[i] === 'alt' ? META_ALT : parts[i] === 'shift' ? META_SHIFT : 0;
    if (bit === 0 || (meta & bit) !== 0) return null;
    meta |= bit;
  }
  const base = parts[parts.length - 1];
  const ctrl = (meta & META_CTRL) !== 0;
  const shifted = (meta & META_SHIFT) !== 0;
  if (base.length === 1 && base >= 'a' && base <= 'z') {
    const unicode = ctrl ? 0 : shifted ? base.toUpperCase().charCodeAt(0) : base.charCodeAt(0);
    return { kind: 'key', keyCode: 29 + (base.charCodeAt(0) - 97), meta, unicode };
  }
  if (base.length === 1 && base >= '0' && base <= '9') {
    const digit = base.charCodeAt(0) - 48;
    const shiftedDigits = ')!@#$%^&*(';
    const unicode = ctrl ? 0 : shifted ? shiftedDigits.charCodeAt(digit) : base.charCodeAt(0);
    return { kind: 'key', keyCode: 7 + digit, meta, unicode };
  }
  const fn = /^f([1-9]|1[0-2])$/.exec(base);
  if (fn) return { kind: 'key', keyCode: 131 + Number(fn[1]) - 1, meta, unicode: 0 };
  const code = NAMED_KEYS[base];
  if (code === undefined) return null;
  if (base === 'backtab') meta |= META_SHIFT;
  return { kind: 'key', keyCode: code, meta, unicode: base === 'space' ? 0x20 : 0 };
}

/**
 * One LF-separated `key <chord>` or `text <literal>` per line, with `key LF` and `key CR` sending one
 * byte. Nothing is trimmed, expanded or sent implicitly; `null` when any line is not a valid step.
 */
export function parseMacro(source: string): MacroStep[] | null {
  if (source.length === 0 || source.length > MAX_MACRO_SOURCE_LENGTH) return null;
  const steps: MacroStep[] = [];
  for (const line of source.split('\n')) {
    if (steps.length === MAX_MACRO_STEPS) return null;
    if (line === 'key LF') {
      steps.push({ kind: 'text', text: '\n' });
    } else if (line === 'key CR') {
      steps.push({ kind: 'text', text: '\r' });
    } else if (line.startsWith('key ')) {
      const step = parseChord(line.slice(4));
      if (!step) return null;
      steps.push(step);
    } else if (line.startsWith('text ')) {
      const text = line.slice(5);
      if (text.length === 0 || !printableLine(text)) return null;
      steps.push({ kind: 'text', text });
    } else {
      return null;
    }
  }
  return steps;
}

function newMacroId(): string {
  const cryptoApi = globalThis.crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') return `Macro.${cryptoApi.randomUUID()}`;
  const bytes = new Uint8Array(16);
  cryptoApi?.getRandomValues(bytes);
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `Macro.${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function safeGet(storage: KeyBarStorage | null, key: string): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(key);
  } catch {
    return null;
  }
}

/**
 * The macros a storage holds. A malformed set is read as none: a definition that does not fully
 * decode must never acquire a meaning from the parts that do.
 */
export function readMacros(storage: KeyBarStorage | null): KeyMacro[] {
  const raw = safeGet(storage, MACRO_STORAGE_KEY);
  if (raw === null || raw.length > 160 * 1024) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed) || parsed.length > MAX_MACROS) return [];
  const ids = new Set<string>();
  const macros: KeyMacro[] = [];
  for (const entry of parsed) {
    if (typeof entry !== 'object' || entry === null) return [];
    const { id, label, source } = entry as Record<string, unknown>;
    if (typeof id !== 'string' || typeof label !== 'string' || typeof source !== 'string') return [];
    if (!MACRO_ID.test(id) || ids.has(id) || !validMacroLabel(label) || parseMacro(source) === null) return [];
    ids.add(id);
    macros.push({ id, label, source });
  }
  return macros;
}

/** Save [macros] into [storage]; a full or blocked storage keeps them unsaved, never half-saved. */
export function writeMacros(storage: KeyBarStorage | null, macros: readonly KeyMacro[]): boolean {
  if (!storage) return false;
  try {
    storage.setItem(MACRO_STORAGE_KEY, JSON.stringify(macros));
    return true;
  } catch {
    return false;
  }
}

/** The bar's storage over the shared settings store; a detached document keeps macros in memory. */
function defaultStorage(doc: Document): KeyBarStorage | null {
  if (!doc.defaultView) return null;
  return bindSettingsStorage([
    { key: MACRO_STORAGE_KEY, section: 'keyboard', field: 'macros' },
    { key: KEY_ORDER_STORAGE_KEY, section: 'keyboard', field: 'order' },
  ]);
}

const STYLE_ID = 'velo-keybar-style';

const STYLE = `
.velo-keybar { display: flex; gap: 4px; align-items: stretch; padding: 4px;
  background: var(--surface, #191921); border-top: 1px solid var(--border, #2a2a33);
  overflow-x: auto; overflow-y: hidden; scrollbar-width: thin; }
.velo-keybar[data-disabled='true'] { opacity: .45; }
.velo-keybar[data-disabled='true'] button { pointer-events: none; }
.velo-keybar button { flex: 0 0 auto; min-width: 44px; height: 40px; padding: 0 10px;
  font: inherit; font-size: 13px; line-height: 1; border-radius: 6px; white-space: nowrap;
  -webkit-user-select: none; user-select: none; touch-action: none; }
.velo-keybar button.latched { border-color: var(--accent, #58c4dc); color: var(--accent, #58c4dc);
  background: var(--surface, #191921); }
.velo-keybar button.locked { box-shadow: inset 0 0 0 2px var(--accent, #58c4dc); }
.velo-keybar-overlay { position: fixed; inset: 0; z-index: 50; display: flex;
  align-items: center; justify-content: center; background: rgb(0 0 0 / 55%); }
.velo-keybar-overlay[hidden] { display: none; }
.velo-keybar-editor { width: min(440px, calc(100vw - 32px)); max-height: min(560px, calc(100vh - 32px));
  display: flex; flex-direction: column; gap: 10px; padding: 14px; border-radius: 10px;
  border: 1px solid var(--border, #2a2a33); background: var(--bg, #101014); color: var(--fg, #e6e6ea);
  box-shadow: 0 18px 48px rgb(0 0 0 / 55%); }
.velo-keybar-editor header { display: flex; align-items: center; justify-content: space-between; }
.velo-keybar-editor h2 { margin: 0; font-size: 15px; }
.velo-keybar-list { flex: 1 1 auto; margin: 0; padding: 0; list-style: none; overflow-y: auto;
  display: flex; flex-direction: column; gap: 6px; }
.velo-keybar-row { display: flex; align-items: center; gap: 6px; padding: 6px;
  border: 1px solid var(--border, #2a2a33); border-radius: 6px; }
.velo-keybar-row-main { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; }
.velo-keybar-row-label { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.velo-keybar-row-source { color: var(--muted, #9a9aa6); font-size: 11px; overflow: hidden;
  text-overflow: ellipsis; white-space: nowrap; }
.velo-keybar-empty { color: var(--muted, #9a9aa6); font-size: 12px; }
.velo-keybar-editor form { display: flex; flex-direction: column; gap: 6px;
  border-top: 1px solid var(--border, #2a2a33); padding-top: 10px; }
.velo-keybar-editor input, .velo-keybar-editor textarea { width: 100%; box-sizing: border-box;
  font: inherit; font-size: 13px; color: var(--fg, #e6e6ea); background: var(--surface, #191921);
  border: 1px solid var(--border, #2a2a33); border-radius: 6px; padding: 6px 8px; }
.velo-keybar-editor textarea { resize: vertical; min-height: 64px; }
.velo-keybar-editor .velo-keybar-hint { margin: 0; color: var(--muted, #9a9aa6); font-size: 11px;
  white-space: pre-line; }
.velo-keybar-editor .velo-keybar-status { margin: 0; min-height: 14px; font-size: 12px;
  color: var(--danger, #e06c75); }
.velo-keybar-actions { display: flex; gap: 6px; justify-content: flex-end; }
`;

function ensureStyle(doc: Document): void {
  if (doc.getElementById(STYLE_ID)) return;
  const style = doc.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLE;
  (doc.head ?? doc.documentElement).append(style);
}

/**
 * The key bar: a toolbar of keys that sends Android key events through [host]. Modifier taps arm the
 * next key and a double tap locks them; held edit keys repeat; the arrow key is a stick that sends
 * the arrow the finger points at; macro keys are kept in the settings store and edited in a dialog.
 */
export class KeyBar {
  readonly root: HTMLDivElement;

  private host: KeyBarHost;
  private readonly doc: Document;
  private readonly storage: KeyBarStorage | null;
  private readonly now: () => number;
  private readonly doubleTapMs: number;
  private readonly repeatDelayMs: number;
  private readonly repeatIntervalMs: number;
  private readonly slopPx: number;
  private readonly readClipboard: () => Promise<string>;

  private readonly bar: HTMLDivElement;
  private readonly modifierButtons = new Map<Modifier, HTMLButtonElement>();
  private readonly modifierStates: Record<Modifier, ModifierState> = {
    Ctrl: { hold: 'idle', lastUp: null },
    Alt: { hold: 'idle', lastUp: null },
    Shift: { hold: 'idle', lastUp: null },
  };
  private readonly presses = new WeakMap<HTMLButtonElement, PressState>();
  private repeatTimer: number | null = null;
  private stickTimer: number | null = null;
  private stick: { pointerId: number; x: number; y: number; arrow: string | null } | null = null;

  private keys: string[];
  private macros: KeyMacro[];

  private readonly overlay: HTMLDivElement;
  private readonly list: HTMLUListElement;
  private readonly labelInput: HTMLInputElement;
  private readonly sourceInput: HTMLTextAreaElement;
  private readonly status: HTMLParagraphElement;
  private readonly saveButton: HTMLButtonElement;
  private editingId: string | null = null;

  constructor(host: KeyBarHost, options: KeyBarOptions = {}) {
    this.host = host;
    this.doc = options.document ?? document;
    this.storage = options.storage === undefined ? defaultStorage(this.doc) : options.storage;
    const view = this.doc.defaultView;
    this.now = options.now ?? (() => view?.performance.now() ?? Date.now());
    this.doubleTapMs = options.doubleTapMs ?? 300;
    this.repeatDelayMs = options.repeatDelayMs ?? 500;
    this.repeatIntervalMs = options.repeatIntervalMs ?? 60;
    this.slopPx = options.slopPx ?? 14;
    this.readClipboard =
      options.readClipboard ?? (() => this.doc.defaultView?.navigator.clipboard.readText() ?? Promise.reject(new Error('no clipboard')));

    ensureStyle(this.doc);
    this.macros = readMacros(this.storage);
    this.keys = options.keys ? sanitizeOrder(options.keys, this.macros) : this.readOrder();

    this.root = this.doc.createElement('div');
    this.root.className = 'velo-keybar';
    this.root.setAttribute('role', 'toolbar');
    this.root.setAttribute('aria-label', '키 바');

    this.bar = this.doc.createElement('div');
    this.bar.className = 'velo-keybar-keys';
    this.bar.style.display = 'contents';
    this.root.append(this.bar);

    const editor = this.buildEditor();
    this.overlay = editor.overlay;
    this.list = editor.list;
    this.labelInput = editor.label;
    this.sourceInput = editor.source;
    this.status = editor.status;
    this.saveButton = editor.save;
    this.root.append(this.overlay);

    this.renderKeys();
  }

  /** Swap where the bar sends keys, when another pane takes the keys. */
  setHost(host: KeyBarHost): void {
    this.host = host;
  }

  /** Pause every key; the macro dialog stays reachable only when the bar is enabled again. */
  setEnabled(enabled: boolean): void {
    this.root.dataset.disabled = enabled ? 'false' : 'true';
    this.root.setAttribute('aria-disabled', enabled ? 'false' : 'true');
  }

  /** The macros the bar knows now. */
  listMacros(): KeyMacro[] {
    return this.macros.map((macro) => ({ ...macro }));
  }

  /** Re-read macros from storage, e.g. after another view edited them. */
  reload(): void {
    this.macros = readMacros(this.storage);
    this.renderKeys();
  }

  destroy(): void {
    this.stopRepeat();
    this.stopStick();
    this.root.remove();
  }

  private readOrder(): string[] {
    const raw = safeGet(this.storage, KEY_ORDER_STORAGE_KEY);
    if (raw === null || raw.trim() === '') return [...DEFAULT_KEY_BAR];
    return sanitizeOrder(raw.split(','), this.macros);
  }

  private saveOrder(): void {
    if (!this.storage) return;
    try {
      this.storage.setItem(KEY_ORDER_STORAGE_KEY, this.keys.join(','));
    } catch {
      // A full storage keeps the bar's order for this session only.
    }
  }

  private renderKeys(): void {
    this.stopRepeat();
    this.stopStick();
    this.bar.textContent = '';
    this.modifierButtons.clear();
    for (const id of this.keys) this.bar.append(this.createKey(id));
    this.renderModifiers();
  }

  private createKey(id: string): HTMLButtonElement {
    const button = this.doc.createElement('button');
    button.type = 'button';
    button.dataset.key = id;
    if (id === ARROWS_KEY) {
      button.textContent = '✛';
      button.setAttribute('aria-label', '화살표 스틱: 끌어서 방향키를 보냅니다');
      this.bindStick(button);
      return button;
    }
    if (id === PASTE_KEY) {
      button.textContent = 'Paste';
      button.setAttribute('aria-label', '붙여넣기');
      button.addEventListener('click', () => void this.paste());
      return button;
    }
    if (id === MACROS_KEY) {
      button.textContent = '매크로';
      button.setAttribute('aria-label', '매크로 편집');
      button.addEventListener('click', () => this.openEditor());
      return button;
    }
    if (id.startsWith('Macro.')) {
      const macro = this.macros.find((entry) => entry.id === id);
      button.textContent = macro?.label ?? '없는 매크로';
      button.setAttribute('aria-label', macro ? `매크로 ${macro.label}` : '없는 매크로');
      button.addEventListener('click', () => {
        if (macro) this.runMacro(macro.source);
      });
      return button;
    }
    const modifier = MODIFIERS.find((name) => name === id);
    if (modifier) {
      button.textContent = modifier === 'Ctrl' ? 'CTL' : modifier.toUpperCase();
      button.setAttribute('aria-label', modifier === 'Ctrl' ? '컨트롤' : modifier === 'Alt' ? '알트' : '시프트');
      this.modifierButtons.set(modifier, button);
      this.bindModifier(button, modifier);
      return button;
    }
    const spec = KEY_SPECS[id];
    if (!spec) {
      button.textContent = id;
      button.setAttribute('aria-label', id);
      return button;
    }
    button.textContent = spec.label;
    button.setAttribute('aria-label', spec.spoken);
    this.bindKey(button, spec);
    return button;
  }

  private bindKey(button: HTMLButtonElement, spec: KeySpec): void {
    button.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      this.stopRepeat();
      this.presses.set(button, { down: this.now(), repeats: 0 });
      if (spec.repeat) {
        try {
          button.setPointerCapture(event.pointerId);
        } catch {
          // A pointer that already ended needs no capture.
        }
        this.startRepeat(button, spec);
      }
    });
    button.addEventListener('pointerup', () => this.stopRepeat());
    button.addEventListener('pointercancel', () => {
      this.stopRepeat();
      this.presses.delete(button);
    });
    button.addEventListener('click', (event) => {
      const state = this.presses.get(button);
      this.presses.delete(button);
      if (event.detail === 0) {
        // A keyboard's click: no finger came down, so it is a plain tap.
        this.emitKey(spec);
        return;
      }
      if (state && state.repeats > 0) return;
      this.emitKey(spec);
    });
  }

  private startRepeat(button: HTMLButtonElement, spec: KeySpec): void {
    this.repeatTimer = this.doc.defaultView?.setTimeout(() => {
      const state = this.presses.get(button);
      if (!state) return;
      state.repeats += 1;
      this.emitKey(spec);
      this.repeatTimer = this.doc.defaultView?.setInterval(() => {
        const live = this.presses.get(button);
        if (!live) {
          this.stopRepeat();
          return;
        }
        live.repeats += 1;
        this.emitKey(spec);
      }, this.repeatIntervalMs) ?? null;
    }, this.repeatDelayMs) ?? null;
  }

  private stopRepeat(): void {
    if (this.repeatTimer === null) return;
    this.doc.defaultView?.clearTimeout(this.repeatTimer);
    this.doc.defaultView?.clearInterval(this.repeatTimer);
    this.repeatTimer = null;
  }

  private bindModifier(button: HTMLButtonElement, modifier: Modifier): void {
    button.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      this.presses.set(button, { down: this.now(), repeats: 0 });
    });
    button.addEventListener('click', () => {
      const state = this.presses.get(button);
      this.presses.delete(button);
      this.tapModifier(modifier, state?.down ?? this.now(), this.now());
    });
  }

  private tapModifier(modifier: Modifier, down: number, up: number): void {
    const state = this.modifierStates[modifier];
    if (state.hold === 'locked') {
      this.modifierStates[modifier] = { hold: 'idle', lastUp: up };
    } else if (state.hold === 'armed' && state.lastUp !== null && down - state.lastUp <= this.doubleTapMs) {
      this.modifierStates[modifier] = { hold: 'locked', lastUp: null };
    } else {
      this.modifierStates[modifier] = {
        hold: state.hold === 'armed' ? 'idle' : 'armed',
        lastUp: up,
      };
    }
    this.renderModifiers();
  }

  /** The meta state the next key carries: armed and locked modifiers alike. */
  private stickyMeta(): number {
    let meta = 0;
    for (const modifier of MODIFIERS) {
      const state = this.modifierStates[modifier];
      if (state.hold !== 'idle') {
        meta |= modifier === 'Ctrl' ? META_CTRL : modifier === 'Alt' ? META_ALT : META_SHIFT;
      }
    }
    return meta;
  }

  /** A key used the modifiers: armed ones let go, locked ones stay, and the double-tap window ends. */
  private useModifiers(): void {
    for (const modifier of MODIFIERS) {
      const state = this.modifierStates[modifier];
      this.modifierStates[modifier] = {
        hold: state.hold === 'locked' ? 'locked' : 'idle',
        lastUp: null,
      };
    }
    this.renderModifiers();
  }

  /** A macro or a key with its own modifiers: keep the holds, end the double tap. */
  private interveneModifiers(): void {
    for (const modifier of MODIFIERS) {
      this.modifierStates[modifier] = { ...this.modifierStates[modifier], lastUp: null };
    }
    this.renderModifiers();
  }

  private renderModifiers(): void {
    for (const [modifier, button] of this.modifierButtons) {
      const state = this.modifierStates[modifier];
      const latched = state.hold !== 'idle';
      button.classList.toggle('latched', latched);
      button.classList.toggle('locked', state.hold === 'locked');
      button.setAttribute('aria-pressed', latched ? 'true' : 'false');
      button.setAttribute('aria-label', `${modifier === 'Ctrl' ? '컨트롤' : modifier === 'Alt' ? '알트' : '시프트'}${state.hold === 'locked' ? ' 잠금' : state.hold === 'armed' ? ' 대기' : ''
        }`);
    }
  }

  private emitKey(spec: KeySpec): void {
    const meta = (spec.meta ?? 0) | this.stickyMeta();
    const input = {
      keyCode: spec.keyCode,
      meta,
      unicode: spec.unicode ?? 0,
    };
    this.host.key({ ...input, action: 0 });
    this.host.key({ ...input, action: 1 });
    this.useModifiers();
  }

  private runMacro(source: string): void {
    const steps = parseMacro(source);
    if (!steps) return;
    for (const step of steps) {
      if (step.kind === 'text') {
        this.host.text(step.text);
      } else {
        this.host.key({ keyCode: step.keyCode, meta: step.meta, unicode: step.unicode, action: 0 });
        this.host.key({ keyCode: step.keyCode, meta: step.meta, unicode: step.unicode, action: 1 });
      }
    }
    this.interveneModifiers();
  }

  private async paste(): Promise<void> {
    let text: string;
    try {
      text = await this.readClipboard();
    } catch {
      return;
    }
    if (!text) return;
    this.host.text(text.replace(/\r?\n/g, '\r'));
  }

  private bindStick(button: HTMLButtonElement): void {
    button.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      this.stopStick();
      this.stick = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, arrow: null };
      try {
        button.setPointerCapture(event.pointerId);
      } catch {
        // The pointer already ended; no arrow will be sent from it.
      }
    });
    button.addEventListener('pointermove', (event) => {
      const stick = this.stick;
      if (!stick || stick.pointerId !== event.pointerId) return;
      this.stickTo(stick, event.clientX, event.clientY);
    });
    const end = (event: PointerEvent): void => {
      if (!this.stick || this.stick.pointerId !== event.pointerId) return;
      this.stopStick();
    };
    button.addEventListener('pointerup', end);
    button.addEventListener('pointercancel', end);
  }

  private stickTo(stick: { x: number; y: number; arrow: string | null }, x: number, y: number): void {
    const dx = x - stick.x;
    const dy = y - stick.y;
    let arrow: string | null = null;
    if (Math.abs(dx) >= this.slopPx || Math.abs(dy) >= this.slopPx) {
      arrow = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 'Right' : 'Left') : dy >= 0 ? 'Down' : 'Up';
    }
    if (arrow === stick.arrow) return;
    stick.arrow = arrow;
    this.stopStickTimer();
    if (!arrow) return;
    this.emitArrow(arrow);
    this.stickTimer = this.doc.defaultView?.setInterval(() => this.emitArrow(arrow), this.repeatIntervalMs) ?? null;
  }

  private emitArrow(id: string): void {
    const spec = KEY_SPECS[id];
    if (spec) this.emitKey(spec);
  }

  private stopStickTimer(): void {
    if (this.stickTimer === null) return;
    this.doc.defaultView?.clearInterval(this.stickTimer);
    this.stickTimer = null;
  }

  private stopStick(): void {
    this.stopStickTimer();
    this.stick = null;
  }

  private buildEditor(): {
    overlay: HTMLDivElement;
    list: HTMLUListElement;
    label: HTMLInputElement;
    source: HTMLTextAreaElement;
    status: HTMLParagraphElement;
    save: HTMLButtonElement;
  } {
    const overlay = this.doc.createElement('div');
    overlay.className = 'velo-keybar-overlay';
    overlay.hidden = true;

    const dialog = this.doc.createElement('div');
    dialog.className = 'velo-keybar-editor';
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.setAttribute('aria-label', '매크로 편집');

    const header = this.doc.createElement('header');
    const title = this.doc.createElement('h2');
    title.textContent = '매크로';
    const close = this.doc.createElement('button');
    close.type = 'button';
    close.textContent = '닫기';
    close.addEventListener('click', () => this.closeEditor());
    header.append(title, close);

    const list = this.doc.createElement('ul');
    list.className = 'velo-keybar-list';

    const form = this.doc.createElement('form');
    const label = this.doc.createElement('input');
    label.type = 'text';
    label.maxLength = MAX_MACRO_LABEL_LENGTH;
    label.placeholder = '이름';
    label.setAttribute('aria-label', '매크로 이름');
    const source = this.doc.createElement('textarea');
    source.placeholder = 'key Ctrl+C\nkey Esc\ntext 안녕\nkey LF';
    source.setAttribute('aria-label', '매크로 단계');
    source.spellcheck = false;

    const hint = this.doc.createElement('p');
    hint.className = 'velo-keybar-hint';
    hint.textContent =
      '한 줄에 단계 하나: key <조합>, text <문자>, key LF, key CR.\n조합은 Ctrl/Alt/Shift와 키 이름 또는 한 글자입니다.';

    const status = this.doc.createElement('p');
    status.className = 'velo-keybar-status';
    status.setAttribute('role', 'status');

    const actions = this.doc.createElement('div');
    actions.className = 'velo-keybar-actions';
    const save = this.doc.createElement('button');
    save.type = 'submit';
    save.textContent = '추가';
    const cancel = this.doc.createElement('button');
    cancel.type = 'button';
    cancel.textContent = '취소';
    cancel.addEventListener('click', () => this.resetEditor());
    actions.append(save, cancel);

    form.append(label, source, hint, status, actions);
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.saveMacro();
    });
    dialog.append(header, list, form);
    overlay.append(dialog);
    overlay.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        this.closeEditor();
      }
    });
    return { overlay, list, label, source, status, save };
  }

  private openEditor(): void {
    this.overlay.hidden = false;
    this.renderMacroList();
    this.labelInput.focus();
  }

  private closeEditor(): void {
    this.overlay.hidden = true;
    this.resetEditor();
  }

  private resetEditor(): void {
    this.editingId = null;
    this.labelInput.value = '';
    this.sourceInput.value = '';
    this.status.textContent = '';
    this.saveButton.textContent = '추가';
  }

  private renderMacroList(): void {
    this.list.textContent = '';
    if (this.macros.length === 0) {
      const empty = this.doc.createElement('li');
      empty.className = 'velo-keybar-empty';
      empty.textContent = '저장된 매크로가 없습니다.';
      this.list.append(empty);
      return;
    }
    for (const macro of this.macros) {
      const row = this.doc.createElement('li');
      row.className = 'velo-keybar-row';

      const main = this.doc.createElement('div');
      main.className = 'velo-keybar-row-main';
      const label = this.doc.createElement('span');
      label.className = 'velo-keybar-row-label';
      label.textContent = macro.label;
      const preview = this.doc.createElement('span');
      preview.className = 'velo-keybar-row-source';
      preview.textContent = macro.source.replace(/\n/g, ' ⏎ ');
      main.append(label, preview);

      const edit = this.doc.createElement('button');
      edit.type = 'button';
      edit.textContent = '수정';
      edit.addEventListener('click', () => this.editMacro(macro));

      const remove = this.doc.createElement('button');
      remove.type = 'button';
      remove.textContent = '삭제';
      remove.addEventListener('click', () => this.deleteMacro(macro.id));

      const toggle = this.doc.createElement('button');
      toggle.type = 'button';
      const onBar = this.keys.includes(macro.id);
      toggle.textContent = onBar ? '바에서 빼기' : '바에 추가';
      toggle.addEventListener('click', () => this.toggleMacroKey(macro.id));

      row.append(main, edit, remove, toggle);
      this.list.append(row);
    }
  }

  private editMacro(macro: KeyMacro): void {
    this.editingId = macro.id;
    this.labelInput.value = macro.label;
    this.sourceInput.value = macro.source;
    this.status.textContent = '';
    this.saveButton.textContent = '저장';
    this.labelInput.focus();
  }

  private saveMacro(): void {
    const label = this.labelInput.value;
    const source = this.sourceInput.value;
    if (!validMacroLabel(label)) {
      this.status.textContent = `이름은 1~${MAX_MACRO_LABEL_LENGTH}자의 출력 가능한 문자여야 합니다.`;
      return;
    }
    if (parseMacro(source) === null) {
      this.status.textContent = '단계 형식이 올바르지 않습니다.';
      return;
    }
    if (this.editingId) {
      const index = this.macros.findIndex((macro) => macro.id === this.editingId);
      if (index >= 0) this.macros[index] = { id: this.editingId, label, source };
    } else {
      if (this.macros.length >= MAX_MACROS) {
        this.status.textContent = `매크로는 ${MAX_MACROS}개까지 저장할 수 있습니다.`;
        return;
      }
      this.macros.push({ id: newMacroId(), label, source });
    }
    if (!writeMacros(this.storage, this.macros)) this.status.textContent = '저장하지 못했습니다.';
    this.resetEditor();
    this.renderMacroList();
    this.renderKeys();
  }

  private deleteMacro(id: string): void {
    this.macros = this.macros.filter((macro) => macro.id !== id);
    this.keys = this.keys.filter((key) => key !== id);
    writeMacros(this.storage, this.macros);
    this.saveOrder();
    this.renderMacroList();
    this.renderKeys();
    if (this.editingId === id) this.resetEditor();
  }

  private toggleMacroKey(id: string): void {
    if (this.keys.includes(id)) {
      this.keys = this.keys.filter((key) => key !== id);
    } else {
      this.keys.push(id);
    }
    this.saveOrder();
    this.renderMacroList();
    this.renderKeys();
  }
}

/** Keep known keys and macros, drop repeats and unknown names, and always leave the editor reachable. */
function sanitizeOrder(order: readonly string[], macros: readonly KeyMacro[]): string[] {
  const known = new Set<string>([...Object.keys(KEY_SPECS), ...MODIFIERS, ARROWS_KEY, PASTE_KEY, MACROS_KEY]);
  const macroIds = new Set(macros.map((macro) => macro.id));
  const keys: string[] = [];
  for (const id of order) {
    const name = id.trim();
    if (name === '' || keys.includes(name)) continue;
    if (!known.has(name) && !macroIds.has(name)) continue;
    keys.push(name);
  }
  if (!keys.includes(MACROS_KEY)) keys.push(MACROS_KEY);
  return keys;
}
