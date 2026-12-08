//! Browser key events to the core's key encoder. The encoder takes Android KeyEvent
//! numbers, so this maps `KeyboardEvent.code` and modifiers the same way the native app does.

/** Android KeyEvent META_* bits the encoder reads. */
export const META_SHIFT = 0x01;
export const META_ALT = 0x02;
export const META_CTRL = 0x1000;

const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const DIGITS = '0123456789';
const PUNCTUATION: Record<string, number> = {
  Minus: 69,
  Equal: 70,
  BracketLeft: 71,
  BracketRight: 72,
  Backslash: 73,
  Semicolon: 74,
  Quote: 75,
  Slash: 76,
  Comma: 55,
  Period: 56,
  Backquote: 68,
};
const SPECIAL: Record<string, number> = {
  Enter: 66,
  NumpadEnter: 66,
  Tab: 61,
  Space: 62,
  Backspace: 67,
  Escape: 111,
  ArrowUp: 19,
  ArrowDown: 20,
  ArrowLeft: 21,
  ArrowRight: 22,
  Home: 122,
  End: 123,
  PageUp: 92,
  PageDown: 93,
  Insert: 124,
  Delete: 112,
};

export interface KeyInput {
  keyCode: number;
  meta: number;
  unicode: number;
  action: number;
}

/** Android's key code for a browser event, or 0 when there is none. */
export function androidKeyCode(event: KeyboardEvent): number {
  const code = event.code;
  if (code.startsWith('Key') && code.length === 4) {
    const index = LETTERS.indexOf(code[3]);
    return index >= 0 ? 29 + index : 0;
  }
  if (code.startsWith('Digit') && code.length === 6) {
    const index = DIGITS.indexOf(code[5]);
    return index >= 0 ? 7 + index : 0;
  }
  if (/^F([1-9]|1[0-2])$/.test(code)) return 131 + Number(code.slice(1)) - 1;
  if (code in PUNCTUATION) return PUNCTUATION[code];
  if (code in SPECIAL) return SPECIAL[code];
  return 0;
}

export function metaState(event: KeyboardEvent): number {
  return (
    (event.shiftKey ? META_SHIFT : 0) |
    (event.altKey ? META_ALT : 0) |
    (event.ctrlKey ? META_CTRL : 0)
  );
}

/** Whether the terminal, not the page, should receive this key press. */
export function terminalKey(event: KeyboardEvent): KeyInput | null {
  const keyCode = androidKeyCode(event);
  if (keyCode === 0) return null;
  const meta = metaState(event);
  const modifierOnly = event.key === 'Shift' || event.key === 'Control' || event.key === 'Alt' || event.key === 'Meta';
  if (modifierOnly) return null;
  const printable = event.key.length === 1;
  if (printable && !event.ctrlKey && !event.altKey) {
    // Text goes through the composed input path so IMEs and mobile keyboards work.
    return null;
  }
  const unicode = printable ? (event.key.codePointAt(0) ?? 0) : 0;
  return { keyCode, meta, unicode, action: event.repeat ? 2 : 0 };
}
