//! The Rex keymap for a browser client (#41): `keymap_changed` state, browser keys to
//! `client.key`, and `client.action` calls, following the Rex control API (revision 31).
//!
//! | Method / event | What it does here |
//! | --- | --- |
//! | `client.keymap` | `fetchKeymap` / `RexKeymap.refresh` ask for the resolved bindings, plus the server's actions so a binding to one can be checked before it runs |
//! | `keymap_changed` | `RexKeymap.handleChanged` compares the new `hash` with the one the stored result came from; a different hash means `refresh` |
//! | `client.key` | `sendKey` / `RexKeymap.handleKeyDown`: a browser `KeyboardEvent` becomes the `key` object (physical `code`, `mods`, `text`, `unshifted_codepoint`, `composing`) and goes to the block, with the keys of a sequence in `prefix` |
//! | `client.action` | `performAction` sends `action`/`args`/`origin`/`session_id`/`block_id`; the reply's `client_actions` are handed to the client's own action handler in order |
//!
//! ## Key spellings, measured against Rex 1.0.1 (API 31)
//!
//! Bindings are spelled two ways and the server keeps them distinct (`cmd+d` follows the
//! keyboard layout; `cmd+[KeyD]` names the physical W3C key). This module builds both from
//! `KeyboardEvent.code` and derives the layout one from `unshifted_codepoint`, never from
//! `event.key` alone. Probed against a throwaway Rex 1.0.1 server:
//!
//! | Case | Binding that matches | Binding that does not |
//! | --- | --- | --- |
//! | shift + Equal (`text` is `+`) | `ctrl+shift+=`, `ctrl+shift+[Equal]` | `ctrl+shift++` |
//! | shift + Digit1 (`text` is `!`) | `ctrl+shift+1`, `ctrl+shift+[Digit1]` | `ctrl+shift+!` (not a key the server reads) |
//! | shift + KeyK | `ctrl+shift+k`, `ctrl+shift+[KeyK]` | — |
//! | `KeyN` on a Hebrew layout (`text` is `נ`, codepoint 1504) | `ctrl+[KeyN]` | `ctrl+n` |
//! | ArrowUp / PageUp / Escape | `ctrl+up`, `ctrl+pageup`, `ctrl+esc` | `ctrl+arrow_up`, `ctrl+escape` |
//! | Super/Command | `cmd+a` (`super+a`, `meta+a` normalize to it) | — |
//! | Caps Lock held | `ctrl+a` (locks never enter a binding) | `ctrl+caps_lock+a` (not a key) |
//!
//! Modifier order inside a spelling is `ctrl+alt+shift+cmd`; the `mods` field of `client.key`
//! keeps the API's own order (`shift+ctrl+alt+super+caps_lock+num_lock+…_side`).
//!
//! ## Test table
//!
//! | # | Case | Expected |
//! | --- | --- | --- |
//! | 1 | two bindings share one key, the first names a client action this client does not declare | the second runs; if none can run the key goes to the block |
//! | 2 | `client.key.forward` is the top binding | `client.key` is sent and lower bindings never run, even when `handled` is false |
//! | 3 | focus is in `input`/`textarea`/`select`/`contenteditable` (or `[role=textbox]`) | nothing is claimed; the field keeps the key |
//! | 4 | `event.isComposing`, `keyCode` 229, `Dead` or `Process` | nothing is claimed; the IME/dead key keeps the key |
//! | 5 | a Hebrew or other non-Latin letter with Ctrl held | only a physical `[Key…]` binding matches; no Latin layout binding fires |
//! | 6 | Ctrl+b then c with `ctrl+b>c` bound | `client.key` for c with `prefix: ['ctrl+b']` |
//! | 7 | Ctrl+b then x with no `ctrl+b>…` binding | only x goes to the block; the prefix never types |
//! | 8 | prefix typed, nothing follows for `sequenceTimeoutMs` | the last key goes to the block alone |
//! | 9 | top binding's action is unknown/unavailable | it is skipped; the next binding on the key is tried; otherwise the block gets the key |
//! | 10 | active mode is `exclusive` and does not bind the key | the key is claimed and ignored |
//! | 11 | `keymap_changed` with the stored `hash` | no refresh needed; a different hash means refresh |
//! | 12 | `client.set_script` ran | `invalidate()`; the keymap is stale until `refresh` answers |
//!
//! This leaf exports the API only: `src/app/app.ts`, `src/rex/client.ts` and `src/term/view.ts`
//! are owned by their integration issues. A caller wires it as
//! `const out = keymap.handleKeyDown(event, dispatch); if (out.claimed) event.preventDefault();`
//! so the default action is cancelled synchronously, before the request's answer arrives.

/** `client.keymap`: the keymap a client gets from the server. */
export const KEYMAP_METHOD = 'client.keymap';
/** `client.key`: a key to a block, with Lua bindings first. */
export const CLIENT_KEY_METHOD = 'client.key';
/** `client.action`: perform an action from the configuration file or a block. */
export const CLIENT_ACTION_METHOD = 'client.action';
/** The action name a Lua binding carries; always available (it *is* the server call). */
export const FORWARD_ACTION = 'client.key.forward';

/** The control connection the keymap needs. `RexControl` satisfies it. */
export interface KeymapControl {
  request<T = unknown>(method: string, payload?: Record<string, unknown>): Promise<T>;
}

export type KeyAction = 'press' | 'release' | 'repeat';
export type ActionOrigin = 'key' | 'palette' | 'api';

/** One key event exactly as `client.key` takes it (API field names). */
export interface RexKey {
  /** The physical key, W3C `code` in snake_case, e.g. `key_a`; `unidentified` otherwise. */
  key: string;
  /** Held modifiers in the API's order, e.g. `shift+ctrl+alt+super+caps_lock`. */
  mods: string;
  /** The modifiers the keyboard layout used to make text, e.g. `shift` for a capital. */
  consumed_mods: string;
  /** The text the key typed; empty for keys that type nothing. */
  text: string;
  /** The code point without shift, so `ctrl+n` bindings follow the layout. 0 if none. */
  unshifted_codepoint: number;
  /** True while a dead key or input method has the key. */
  composing: boolean;
  action: KeyAction;
}

/** A browser event turned into what `client.key` and the keymap need. */
export interface BrowserKey {
  key: RexKey;
  /** The W3C `KeyboardEvent.code`, which the physical spelling wraps in brackets. */
  code: string;
  spellings: KeySpellings;
}

/** Both spellings a binding may use for this key. */
export interface KeySpellings {
  /** Follows the keyboard layout: `ctrl+shift+k`, `ctrl+shift+=`, `ctrl+up`. */
  layout: string;
  /** Names the physical key: `ctrl+shift+[KeyK]`, or `ctrl+[ArrowUp]` for the `ctrl+up` key. */
  physical: string;
}

export interface KeyBinding {
  keys: readonly string[];
  action: string;
  args?: unknown;
  source?: string;
  mode?: string;
}

export interface KeymapDiagnostic {
  severity: 'warning' | 'error' | string;
  source?: string;
  message: string;
  action?: string;
  key?: string;
  mode?: string;
}

export interface KeymapAction {
  name: string;
  kind?: 'client' | 'lua' | 'block' | string;
  title?: string;
  description?: string;
  category?: string;
  keywords?: string;
  args?: unknown;
  repeats?: boolean;
  source?: string;
}

export interface KeymapRemoval {
  keys: readonly string[];
  action?: string;
  mode?: string;
}

/** A layer of shortcuts: the client's `defaults` or a person's `overrides`. */
export interface KeymapLayer {
  name: string;
  bindings?: readonly KeyBinding[] | null;
  removals?: readonly KeymapRemoval[] | null;
}

export interface KeymapMode {
  name: string;
  exclusive: boolean;
  blocked?: readonly (readonly string[])[] | null;
}

export interface KeymapConfig {
  path: string;
  exists: boolean;
  generation: number;
  instance_id: string;
  hash: string;
}

/** The `client.keymap` answer this module keeps. */
export interface KeymapResult {
  bindings?: readonly KeyBinding[] | null;
  diagnostics?: readonly KeymapDiagnostic[] | null;
  actions?: readonly KeymapAction[] | null;
  modes?: readonly KeymapMode[] | null;
  config: KeymapConfig;
}

/** The `keymap_changed` event's fields. */
export interface KeymapChanged {
  generation: number;
  hash: string;
}

export interface KeymapRequestOptions {
  /** Actions this client performs itself; sent so bindings to them are checked. */
  actions?: readonly KeymapAction[] | null;
  defaults?: readonly KeymapLayer[] | null;
  overrides?: readonly KeymapLayer[] | null;
  serverActions?: 'all' | 'configured' | 'none';
}

export interface ClientActionCall {
  action: string;
  args?: unknown;
}

/** What `client.action` answers. */
export interface ActionReply {
  result?: unknown;
  client_actions?: readonly ClientActionCall[] | null;
  ordered_after?: string;
}

export interface ActionRequest {
  action: string;
  args?: unknown;
  origin?: ActionOrigin;
  sessionId?: string | null;
  blockId?: string | null;
  servers?: readonly { name: string; id: string }[] | null;
  server?: string | null;
}

export interface ActionOptions {
  /** Runs the actions a configuration-file action asked this client to perform, in order. */
  performClientAction?: (action: string, args: unknown) => void | Promise<void>;
}

export interface KeyRequest {
  sessionId: string;
  key: RexKey;
  blockId?: string | null;
  /** The keys pressed before `key` for a sequence, in order. */
  prefix?: readonly string[];
}

export interface KeyReply {
  handled: boolean;
}

/** Where a browser key went. */
export interface KeyOutcome {
  /** The page must call `preventDefault()` now. */
  claimed: boolean;
  outcome: 'none' | 'action' | 'pending' | 'key' | 'ignored';
  /** The binding that ran or is being waited on. */
  binding?: KeyBinding;
  /** The prefix a sequence binding received. */
  prefix?: readonly string[];
  /** Completes when the request the key sent is answered; never rejects (see `onError`). */
  settled?: Promise<KeyReply | null>;
}

export interface KeyDispatch {
  /** The session the key is typed in; the caller attaches it. Empty means no dispatch. */
  sessionId: string;
  /** The block the key goes to; omit for the session's focused block. */
  blockId?: string | null;
  /** The mode the client is in, if any. */
  mode?: string | null;
  /** Send keys no binding takes to the block with `client.key` (default true). */
  delegate?: boolean;
  /** Runs an action this browser client performs itself. */
  perform?: (action: string, args: unknown, origin: ActionOrigin) => void | Promise<void>;
  /** More action names this client can run, beyond its declared actions. */
  available?: (action: string) => boolean;
  /** Input-field exception; true when the key belongs to a text field. Defaults to `isEditableTarget`. */
  editable?: (target: EventTarget | null) => boolean;
  /** Receives transport failures from the requests a key sends. */
  onError?: (error: unknown) => void;
}

export interface RexKeymapOptions {
  /** How long a sequence prefix waits for the next key (1000 ms). */
  sequenceTimeoutMs?: number;
  defaults?: readonly KeymapLayer[] | null;
  overrides?: readonly KeymapLayer[] | null;
  serverActions?: 'all' | 'configured' | 'none';
}

interface KeyPlan {
  claimed: boolean;
  outcome: KeyOutcome['outcome'];
  binding?: KeyBinding;
  prefix?: readonly string[];
  request?: () => Promise<KeyReply | null>;
}

const DEFAULT_SEQUENCE_TIMEOUT_MS = 1000;

/** Every key name `client.key` accepts (API 31 enum). Anything else is `unidentified`. */
const REX_KEY_NAMES: ReadonlySet<string> = new Set([
  'unidentified', 'backquote', 'backslash', 'bracket_left', 'bracket_right', 'comma', 'digit_0', 'digit_1', 'digit_2', 'digit_3',
  'digit_4', 'digit_5', 'digit_6', 'digit_7', 'digit_8', 'digit_9', 'equal', 'intl_backslash', 'intl_ro', 'intl_yen',
  'key_a', 'key_b', 'key_c', 'key_d', 'key_e', 'key_f', 'key_g', 'key_h', 'key_i', 'key_j',
  'key_k', 'key_l', 'key_m', 'key_n', 'key_o', 'key_p', 'key_q', 'key_r', 'key_s', 'key_t',
  'key_u', 'key_v', 'key_w', 'key_x', 'key_y', 'key_z', 'minus', 'period', 'quote', 'semicolon',
  'slash', 'alt_left', 'alt_right', 'backspace', 'caps_lock', 'context_menu', 'control_left', 'control_right', 'enter', 'meta_left',
  'meta_right', 'shift_left', 'shift_right', 'space', 'tab', 'convert', 'kana_mode', 'non_convert', 'delete', 'end',
  'help', 'home', 'insert', 'page_down', 'page_up', 'arrow_down', 'arrow_left', 'arrow_right', 'arrow_up', 'num_lock',
  'numpad_0', 'numpad_1', 'numpad_2', 'numpad_3', 'numpad_4', 'numpad_5', 'numpad_6', 'numpad_7', 'numpad_8', 'numpad_9',
  'numpad_add', 'numpad_backspace', 'numpad_clear', 'numpad_clear_entry', 'numpad_comma', 'numpad_decimal', 'numpad_divide', 'numpad_enter',
  'numpad_equal', 'numpad_memory_add', 'numpad_memory_clear', 'numpad_memory_recall', 'numpad_memory_store', 'numpad_memory_subtract',
  'numpad_multiply', 'numpad_paren_left', 'numpad_paren_right', 'numpad_subtract', 'numpad_separator', 'numpad_up', 'numpad_down',
  'numpad_right', 'numpad_left', 'numpad_begin', 'numpad_home', 'numpad_end', 'numpad_insert', 'numpad_delete', 'numpad_page_up',
  'numpad_page_down', 'escape', 'f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7', 'f8', 'f9', 'f10', 'f11', 'f12', 'f13', 'f14',
  'f15', 'f16', 'f17', 'f18', 'f19', 'f20', 'f21', 'f22', 'f23', 'f24', 'f25', 'fn', 'fn_lock', 'print_screen', 'scroll_lock',
  'pause', 'browser_back', 'browser_favorites', 'browser_forward', 'browser_home', 'browser_refresh', 'browser_search', 'browser_stop',
  'eject', 'launch_app_1', 'launch_app_2', 'launch_mail', 'media_play_pause', 'media_select', 'media_stop', 'media_track_next',
  'media_track_previous', 'power', 'sleep', 'audio_volume_down', 'audio_volume_mute', 'audio_volume_up', 'wake_up', 'copy', 'cut', 'paste',
]);

/** W3C codes that are only modifiers; a keymap never dispatches one. */
const MODIFIER_CODES: Readonly<Record<string, true>> = {
  ShiftLeft: true, ShiftRight: true, ControlLeft: true, ControlRight: true, AltLeft: true, AltRight: true,
  MetaLeft: true, MetaRight: true, CapsLock: true, NumLock: true, ScrollLock: true, Fn: true, FnLock: true,
};

/** The unshifted character of the US layout, by W3C code (the browser exposes no other datum). */
const US_UNSHIFTED: Readonly<Record<string, string>> = {
  Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
  Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Space: ' ',
};

const US_SHIFTED: Readonly<Record<string, string>> = {
  Backquote: '~', Digit1: '!', Digit2: '@', Digit3: '#', Digit4: '$', Digit5: '%', Digit6: '^',
  Digit7: '&', Digit8: '*', Digit9: '(', Digit0: ')', Minus: '_', Equal: '+', BracketLeft: '{',
  BracketRight: '}', Backslash: '|', Semicolon: ':', Quote: '"', Comma: '<', Period: '>', Slash: '?',
};

/** The name a layout binding uses for a key that types nothing printable. */
const LAYOUT_NAMES: Readonly<Record<string, string>> = {
  Escape: 'esc', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right',
  PageUp: 'pageup', PageDown: 'pagedown', Home: 'home', End: 'end', Insert: 'insert', Delete: 'delete',
  Backspace: 'backspace', Enter: 'enter', NumpadEnter: 'enter', Tab: 'tab', Space: 'space',
  NumpadAdd: '+', NumpadSubtract: '-', NumpadMultiply: '*', NumpadDivide: '/', NumpadDecimal: '.',
  NumpadComma: ',', NumpadEqual: '=',
};

const NON_TEXT_INPUTS: Readonly<Record<string, true>> = {
  button: true, checkbox: true, color: true, file: true, hidden: true, image: true, radio: true, range: true,
  reset: true, submit: true,
};

/** The order modifiers are written in inside a binding spelling (measured: ctrl+alt+shift+cmd). */
const SPELLING_MODIFIER_ORDER = ['ctrl', 'alt', 'shift', 'cmd'] as const;

/** The W3C `KeyboardEvent.code` as a `client.key` name, or `unidentified`. */
export function codeToRexKeyName(code: string): string {
  if (code === '') return 'unidentified';
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return `key_${letter[1].toLowerCase()}`;
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit) return `digit_${digit[1]}`;
  const numpad = /^Numpad([0-9])$/.exec(code);
  if (numpad) return `numpad_${numpad[1]}`;
  const snake = code.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
  return REX_KEY_NAMES.has(snake) ? snake : 'unidentified';
}

function modifierState(event: KeyboardEvent, name: string): boolean {
  try {
    return typeof event.getModifierState === 'function' && event.getModifierState(name);
  } catch {
    return false;
  }
}

/** The `mods` string in the API's own order, side bits included. */
function modsOf(event: KeyboardEvent): string {
  const mods: string[] = [];
  if (event.shiftKey) mods.push('shift');
  if (event.ctrlKey) mods.push('ctrl');
  if (event.altKey) mods.push('alt');
  if (event.metaKey) mods.push('super');
  if (modifierState(event, 'CapsLock')) mods.push('caps_lock');
  if (modifierState(event, 'NumLock')) mods.push('num_lock');
  if (event.shiftKey && event.code === 'ShiftRight') mods.push('shift_side');
  if (event.ctrlKey && event.code === 'ControlRight') mods.push('ctrl_side');
  if (event.altKey && event.code === 'AltRight') mods.push('alt_side');
  if (event.metaKey && event.code === 'MetaRight') mods.push('super_side');
  return mods.join('+');
}

/** The unshifted code point, so layout bindings follow the keyboard (Hebrew stays Hebrew). */
function unshiftedCodepointOf(event: KeyboardEvent, composing: boolean): number {
  if (composing) return 0;
  const key = event.key;
  if (key.length === 1) {
    const point = key.codePointAt(0) ?? 0;
    if (point >= 0x41 && point <= 0x5a) return point + 0x20;
    if (event.shiftKey && US_SHIFTED[event.code] === key) {
      const unshifted = usUnshiftedOf(event.code);
      if (unshifted !== 0) return unshifted;
    }
    if (point < 0x20 || point === 0x7f) return usUnshiftedOf(event.code);
    return point;
  }
  return usUnshiftedOf(event.code);
}

function usUnshiftedOf(code: string): number {
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return 0x61 + letter[1].charCodeAt(0) - 0x41;
  const digit = /^Digit([0-9])$/.exec(code);
  if (digit) return 0x30 + Number(digit[1]);
  const numpad = /^Numpad([0-9])$/.exec(code);
  if (numpad) return 0x30 + Number(numpad[1]);
  const char = US_UNSHIFTED[code];
  return char === undefined ? 0 : (char.codePointAt(0) ?? 0);
}

/** The text the key typed; empty for keys that type nothing and while composing. */
function textOf(event: KeyboardEvent, composing: boolean): string {
  if (composing) return '';
  if (event.key === 'Dead' || event.key === 'Process' || event.key === 'Unidentified') return '';
  if (event.ctrlKey || event.metaKey) return '';
  if (event.altKey && !modifierState(event, 'AltGraph')) return '';
  return event.key.length === 1 ? event.key : '';
}

/** The modifiers the layout used to make `text`, as `consumed_mods`. */
function consumedModsOf(event: KeyboardEvent, text: string, unshifted: number): string {
  if (text === '' || unshifted === 0 || !event.shiftKey) return '';
  const point = text.codePointAt(0) ?? 0;
  return point !== unshifted ? 'shift' : '';
}

function actionOf(event: KeyboardEvent): KeyAction {
  if (event.type === 'keyup') return 'release';
  return event.repeat ? 'repeat' : 'press';
}

/** The layout spelling of a key that types no printable character. */
function layoutNameOf(code: string): string {
  const named = LAYOUT_NAMES[code];
  if (named !== undefined) return named;
  if (/^F([1-9]|1[0-9]|2[0-5])$/.test(code)) return code.toLowerCase();
  return '';
}

/** Both spellings for a key, from its mods and unshifted code point (see the header table). */
export function keySpellings(key: RexKey, code: string): KeySpellings {
  const held = new Set(key.mods.split('+').map((mod) => (mod === 'super' ? 'cmd' : mod)));
  const prefix = SPELLING_MODIFIER_ORDER.filter((mod) => held.has(mod)).join('+');
  let layout = layoutNameOf(code);
  if (layout === '') {
    const point = key.unshifted_codepoint;
    layout = point !== 0 && point !== 0x20 ? String.fromCodePoint(point) : key.key;
  }
  const physical = code === '' ? layout : `[${code}]`;
  return {
    layout: prefix === '' ? layout : `${prefix}+${layout}`,
    physical: prefix === '' ? physical : `${prefix}+${physical}`,
  };
}

/** The browser event as `client.key` takes it, plus the spellings bindings use. */
export function browserKeyFromEvent(event: KeyboardEvent): BrowserKey {
  const composing = event.isComposing || event.keyCode === 229 || event.key === 'Dead' || event.key === 'Process';
  const code = event.code;
  const key: RexKey = {
    key: codeToRexKeyName(code),
    mods: modsOf(event),
    consumed_mods: '',
    text: textOf(event, composing),
    unshifted_codepoint: 0,
    composing,
    action: actionOf(event),
  };
  key.unshifted_codepoint = unshiftedCodepointOf(event, composing);
  key.consumed_mods = consumedModsOf(event, key.text, key.unshifted_codepoint);
  return { key, code, spellings: keySpellings(key, code) };
}

/** True when a key belongs to a text field, which keeps it (input-field exception). */
export function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (tag === 'INPUT') {
    const type = (target as HTMLInputElement).type;
    return NON_TEXT_INPUTS[type] !== true;
  }
  return target.closest('[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], [role="textbox"]') !== null;
}

function matchesSpelling(spelling: string | undefined, spellings: KeySpellings): boolean {
  return spelling !== undefined && (spelling === spellings.layout || spelling === spellings.physical);
}

/** Ask for the keymap. Declared client actions make the server check bindings to them. */
export function fetchKeymap(control: KeymapControl, options: KeymapRequestOptions = {}): Promise<KeymapResult> {
  const payload: Record<string, unknown> = {};
  if (options.actions && options.actions.length > 0) payload.actions = options.actions;
  if (options.defaults && options.defaults.length > 0) payload.defaults = options.defaults;
  if (options.overrides && options.overrides.length > 0) payload.overrides = options.overrides;
  if (options.serverActions) payload.server_actions = options.serverActions;
  return control.request<KeymapResult>(KEYMAP_METHOD, payload);
}

/** Send one key (and a sequence's prefix) to a block; Lua bindings get it first. */
export async function sendKey(control: KeymapControl, request: KeyRequest): Promise<KeyReply> {
  const payload: Record<string, unknown> = {
    session_id: request.sessionId,
    key: request.key,
  };
  if (request.blockId) payload.block_id = request.blockId;
  if (request.prefix && request.prefix.length > 0) payload.prefix = [...request.prefix];
  return control.request<KeyReply>(CLIENT_KEY_METHOD, payload);
}

/** Perform an action, then let the client perform the actions the call queued for it. */
export async function performAction(
  control: KeymapControl,
  request: ActionRequest,
  options: ActionOptions = {},
): Promise<ActionReply> {
  const payload: Record<string, unknown> = { action: request.action };
  if (request.args !== undefined) payload.args = request.args;
  if (request.origin) payload.origin = request.origin;
  if (request.sessionId) payload.session_id = request.sessionId;
  if (request.blockId && request.sessionId) payload.block_id = request.blockId;
  if (request.servers && request.servers.length > 0) {
    payload.servers = request.servers.map((server) => ({ name: server.name, id: server.id }));
  }
  if (request.server) payload.server = request.server;
  const reply = await control.request<ActionReply>(CLIENT_ACTION_METHOD, payload);
  for (const call of reply.client_actions ?? []) {
    await options.performClientAction?.(call.action, call.args);
  }
  return reply;
}

/**
 * The client's keymap: the `client.keymap` result, `keymap_changed` staleness, sequence state,
 * and the decision for each browser key. One instance per control connection.
 */
export class RexKeymap {
  private result: KeymapResult | null = null;
  private serverActions = new Set<string>();
  private stale = false;
  private pendingKeys: string[] | null = null;
  private pendingKey: RexKey | null = null;
  private pendingTimer: number | undefined;

  constructor(
    private readonly control: KeymapControl,
    /** The actions this browser client performs itself. */
    private readonly declared: readonly KeymapAction[] = [],
    private readonly options: RexKeymapOptions = {},
  ) { }

  get keymap(): KeymapResult | null {
    return this.result;
  }

  get bindings(): readonly KeyBinding[] {
    return this.result?.bindings ?? [];
  }

  get modes(): readonly KeymapMode[] {
    return this.result?.modes ?? [];
  }

  get diagnostics(): readonly KeymapDiagnostic[] {
    return this.result?.diagnostics ?? [];
  }

  get config(): KeymapConfig | null {
    return this.result?.config ?? null;
  }

  get actions(): readonly KeymapAction[] {
    return this.declared;
  }

  /** True until a keymap arrives, and after one went stale. */
  get needsRefresh(): boolean {
    return this.result === null || this.stale;
  }

  get isStale(): boolean {
    return this.stale;
  }

  apply(result: KeymapResult): void {
    this.result = result;
    this.serverActions = new Set((result.actions ?? []).map((action) => action.name).filter((name) => name !== ''));
    this.stale = false;
  }

  /** Forget the keymap: the connection ended, a new one starts with its own maps. */
  reset(): void {
    this.result = null;
    this.serverActions = new Set();
    this.stale = false;
    this.clearPending();
  }

  /**
   * A script was loaded (or unloaded): the keymap changed without a `keymap_changed` event.
   * The next `refresh` is required; until then the last bindings are still served.
   */
  invalidate(): void {
    this.stale = true;
  }

  /**
   * Take a `keymap_changed` payload. True means its hash differs from the stored result's and
   * `refresh` should run; false means the stored keymap is still the one the server has.
   * A server restart is a new connection: call `reset()` then.
   */
  handleChanged(change: { generation?: unknown; hash?: unknown }): boolean {
    const hash = typeof change.hash === 'string' ? change.hash : '';
    if (this.result !== null && hash !== '' && this.result.config.hash === hash) return false;
    this.stale = true;
    return true;
  }

  /** Fetch the keymap again, with this client's declared actions and layers. */
  async refresh(options: KeymapRequestOptions = {}): Promise<KeymapResult> {
    const result = await fetchKeymap(this.control, {
      actions: this.declared,
      defaults: this.options.defaults,
      overrides: this.options.overrides,
      ...options,
    });
    this.apply(result);
    return result;
  }

  /** True when a binding to `action` can run: this client's, the server's, or forward. */
  isAvailable(action: string): boolean {
    if (action === FORWARD_ACTION) return true;
    if (this.declared.some((declared) => declared.name === action)) return true;
    return this.serverActions.has(action);
  }

  /**
   * Decide what a browser key does, synchronously: the caller cancels the page's default when
   * `claimed`, then ignores the returned `settled` or reports its failure to `onError`.
   * Key-up events and modifier keys are left to the caller's own input path.
   */
  handleKeyDown(event: KeyboardEvent, dispatch: KeyDispatch): KeyOutcome {
    if (event.type === 'keyup' || dispatch.sessionId === '') return { claimed: false, outcome: 'none' };
    if (MODIFIER_CODES[event.code] === true) return { claimed: false, outcome: 'none' };
    const browser = browserKeyFromEvent(event);
    if (browser.key.composing) return { claimed: false, outcome: 'none' };
    const editable = dispatch.editable ? dispatch.editable(event.target) : isEditableTarget(event.target);
    if (editable) return { claimed: false, outcome: 'none' };
    if (this.result === null) return { claimed: false, outcome: 'none' };
    const plan = this.plan(browser, dispatch);
    return {
      claimed: plan.claimed,
      outcome: plan.outcome,
      binding: plan.binding,
      prefix: plan.prefix,
      settled: plan.request?.(),
    };
  }

  /** The keymap mode with this name, if any. */
  mode(name: string | null | undefined): KeymapMode | null {
    if (!name) return null;
    return this.modes.find((mode) => mode.name === name) ?? null;
  }

  private plan(browser: BrowserKey, dispatch: KeyDispatch): KeyPlan {
    const active = dispatch.mode ?? null;
    const pending = this.pendingKeys;
    if (pending) {
      const continuation = this.findSequence(pending, browser, active, dispatch);
      if (continuation) {
        const prefix = [...pending];
        this.clearPending();
        if (continuation.keys.length === prefix.length + 1) return this.runPlan(continuation, browser, prefix, dispatch);
        this.startPending(continuation.keys[prefix.length], browser.key, dispatch);
        return { claimed: true, outcome: 'pending', binding: continuation, prefix };
      }
      // The sequence was abandoned. Its prefix never types; the new key is read on its own.
      this.clearPending();
    }
    const binding = this.topBinding(browser, active, dispatch);
    if (binding === null) return this.fallthrough(browser, dispatch, active);
    if (binding.keys.length > 1) {
      this.startPending(binding.keys[0], browser.key, dispatch);
      return { claimed: true, outcome: 'pending', binding };
    }
    return this.runPlan(binding, browser, [], dispatch);
  }

  /** The top binding for this key whose action can run, in the result's own order. */
  private topBinding(browser: BrowserKey, active: string | null, dispatch: KeyDispatch): KeyBinding | null {
    const mode = this.mode(active);
    const blocked = mode !== null && this.modeBlocks(mode, browser.spellings);
    for (const binding of this.bindings) {
      if (binding.mode !== undefined && binding.mode !== active) continue;
      if (binding.mode === undefined && blocked) continue;
      if (binding.keys.length === 0) continue;
      if (!matchesSpelling(binding.keys[0], browser.spellings)) continue;
      if (!this.canRun(binding.action, dispatch)) continue;
      return binding;
    }
    return null;
  }

  /** The binding that continues a waiting sequence, or null when nothing does. */
  private findSequence(
    prefix: readonly string[],
    browser: BrowserKey,
    active: string | null,
    dispatch: KeyDispatch,
  ): KeyBinding | null {
    const mode = this.mode(active);
    const blocked = mode !== null && this.modeBlocks(mode, browser.spellings);
    for (const binding of this.bindings) {
      if (binding.mode !== undefined && binding.mode !== active) continue;
      if (binding.mode === undefined && blocked) continue;
      if (binding.keys.length <= prefix.length) continue;
      if (!prefix.every((key, index) => binding.keys[index] === key)) continue;
      if (!matchesSpelling(binding.keys[prefix.length], browser.spellings)) continue;
      if (!this.canRun(binding.action, dispatch)) continue;
      return binding;
    }
    return null;
  }

  private canRun(action: string, dispatch: KeyDispatch): boolean {
    if (action === '') return false;
    if (action === FORWARD_ACTION) return true;
    if (this.declared.some((declared) => declared.name === action)) return dispatch.perform !== undefined;
    if (this.serverActions.has(action)) return true;
    return dispatch.available?.(action) ?? false;
  }

  /** Keys a mode keeps from the bindings outside it. A sequence blocks on its first key. */
  private modeBlocks(mode: KeymapMode, spellings: KeySpellings): boolean {
    for (const blocked of mode.blocked ?? []) {
      if (blocked.length > 0 && matchesSpelling(blocked[0], spellings)) return true;
    }
    return false;
  }

  private fallthrough(browser: BrowserKey, dispatch: KeyDispatch, active: string | null): KeyPlan {
    const mode = this.mode(active);
    if (mode?.exclusive) return { claimed: true, outcome: 'ignored' };
    if (dispatch.delegate === false) return { claimed: false, outcome: 'none' };
    return {
      claimed: true,
      outcome: 'key',
      request: () => this.send(browser.key, [], dispatch),
    };
  }

  private runPlan(binding: KeyBinding, browser: BrowserKey, prefix: readonly string[], dispatch: KeyDispatch): KeyPlan {
    const action = binding.action;
    if (action === FORWARD_ACTION) {
      return { claimed: true, outcome: 'action', binding, prefix, request: () => this.send(browser.key, prefix, dispatch) };
    }
    if (this.declared.some((declared) => declared.name === action)) {
      return {
        claimed: true,
        outcome: 'action',
        binding,
        prefix,
        request: () => this.runClientAction(action, binding.args, dispatch),
      };
    }
    return { claimed: true, outcome: 'action', binding, prefix, request: () => this.runServerAction(binding, dispatch) };
  }

  private async runClientAction(action: string, args: unknown, dispatch: KeyDispatch): Promise<null> {
    try {
      await dispatch.perform?.(action, args, 'key');
    } catch (error) {
      dispatch.onError?.(error);
    }
    return null;
  }

  private async runServerAction(binding: KeyBinding, dispatch: KeyDispatch): Promise<null> {
    try {
      await performAction(
        this.control,
        {
          action: binding.action,
          args: binding.args,
          origin: 'key',
          sessionId: dispatch.sessionId,
          blockId: dispatch.blockId ?? null,
        },
        {
          performClientAction: async (action, args) => {
            if (!this.declared.some((declared) => declared.name === action)) return;
            await dispatch.perform?.(action, args, 'key');
          },
        },
      );
    } catch (error) {
      dispatch.onError?.(error);
    }
    return null;
  }

  private async send(key: RexKey, prefix: readonly string[], dispatch: KeyDispatch): Promise<KeyReply | null> {
    try {
      return await sendKey(this.control, {
        sessionId: dispatch.sessionId,
        key,
        blockId: dispatch.blockId ?? null,
        prefix,
      });
    } catch (error) {
      dispatch.onError?.(error);
      return null;
    }
  }

  private startPending(spelling: string, key: RexKey, dispatch: KeyDispatch): void {
    this.pendingKeys = [spelling];
    this.pendingKey = key;
    this.armTimer(dispatch);
  }

  private armTimer(dispatch: KeyDispatch): void {
    clearTimeout(this.pendingTimer);
    const timeout = this.options.sequenceTimeoutMs ?? DEFAULT_SEQUENCE_TIMEOUT_MS;
    this.pendingTimer = setTimeout(() => this.flushPending(dispatch), timeout);
  }

  /** The sequence never completed: only its last key goes to the block, alone. */
  private flushPending(dispatch: KeyDispatch): void {
    const key = this.pendingKey;
    this.clearPending();
    if (key === null || dispatch.delegate === false) return;
    void this.send(key, [], dispatch);
  }

  private clearPending(): void {
    clearTimeout(this.pendingTimer);
    this.pendingTimer = undefined;
    this.pendingKeys = null;
    this.pendingKey = null;
  }
}
