//! One terminal data stream: a Rex data WebSocket (rex.data.terminal.v1) feeding a wasm
//! Pane. The stream opens with a Ghostty snapshot, then program bytes with Rex's messages
//! (APC `rex1;<nonce>;<json>`) placed in them.

import type { Pane } from '../core/loader';

export interface ThemeMessage {
  foreground: number;
  background: number;
  cursor: number;
  palette: Uint32Array;
}

export interface StreamCallbacks {
  onResize(cols: number, rows: number, cellW: number, cellH: number, owner: string | null): void;
  onTheme(theme: ThemeMessage): void;
  onChildExit(code: number): void;
  onEnd(reason: string): void;
  onError(error: Error): void;
}

/** The record framing of a Ghostty snapshot, format version 1. */
class Framing {
  private next = 0;
  private unknown = false;

  get isUnknown(): boolean {
    return this.unknown;
  }

  /** Whether `buf` may hold a whole snapshot: true once FINISH is in. */
  complete(buf: Uint8Array): boolean {
    if (this.unknown) return true;
    if (this.next === 0) {
      if (buf.length < 10) return false;
      let magic = '';
      for (let i = 0; i < 8; i++) magic += String.fromCharCode(buf[i]);
      const version = buf[8] | (buf[9] << 8);
      if (magic !== 'GHOSTSNP' || version !== 1) {
        this.unknown = true;
        return true;
      }
      this.next = 10;
    }
    while (buf.length - this.next >= 10) {
      const at = this.next;
      const tag = buf[at] | (buf[at + 1] << 8);
      const length = ((buf[at + 2] | (buf[at + 3] << 8) | (buf[at + 4] << 16) | (buf[at + 5] << 24)) >>> 0);
      const end = at + 10 + length;
      if (buf.length < end) return false;
      if (tag === 6) return true;
      this.next = end;
    }
    return false;
  }
}

function decodeTicket(ticket: string): Uint8Array {
  const normalized = ticket.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function hexColor(value: unknown): number {
  if (typeof value !== 'string' || value === '') return -1;
  const text = value.startsWith('#') ? value.slice(1) : value;
  const parsed = Number.parseInt(text, 16);
  return Number.isFinite(parsed) ? parsed & 0xffffff : -1;
}

type RexMessage = { type: string } & Record<string, unknown>;

/** Rex places its own messages in the terminal stream as APC escapes carrying a nonce. */
function parseRexMessage(json: string): RexMessage | null {
  try {
    const value: unknown = JSON.parse(json);
    if (typeof value === 'object' && value !== null && 'type' in value && typeof value.type === 'string') {
      // The guard above proves `type`; the rest of the object is the message's own fields.
      return value as RexMessage;
    }
  } catch {
    // A program may print a look-alike; ignore it.
  }
  return null;
}

const MAX_SNAPSHOT_BYTES = 256 * 1024 * 1024;

export class TerminalStream {
  private ws: WebSocket | null = null;
  private welcomed = false;
  private nonce = 0n;
  private reconnectToken = '';
  private snapshot = new Uint8Array(64 * 1024);
  private snapshotLen = 0;
  private readonly framing = new Framing();
  private restored = false;
  private carry = '';
  /** Stream bytes received so far, for RESUME. */
  consumed = 0;

  constructor(
    private readonly pane: Pane,
    private readonly dataUrl: string,
    private readonly ticket: string,
    private readonly callbacks: StreamCallbacks,
  ) { }

  start(): void {
    const ws = new WebSocket(this.dataUrl, ['rex.data.terminal.v1']);
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    ws.addEventListener('open', () => {
      const ticket = decodeTicket(this.ticket);
      const hello = new Uint8Array(17);
      hello[0] = 0x01;
      hello.set(ticket.subarray(0, 16), 1);
      ws.send(hello);
    });
    ws.addEventListener('message', (event) => {
      if (typeof event.data === 'string') return;
      this.receive(new Uint8Array(event.data as ArrayBuffer));
    });
    ws.addEventListener('close', (event) => {
      if (!this.welcomed) {
        this.callbacks.onError(new Error(`데이터 연결이 거절되었습니다: ${event.reason || event.code}`));
      } else {
        this.callbacks.onEnd(event.reason || `데이터 연결 종료 (${event.code})`);
      }
    });
    ws.addEventListener('error', () => {
      if (!this.welcomed) this.callbacks.onError(new Error('데이터 WebSocket 연결에 실패했습니다'));
    });
  }

  close(): void {
    this.ws?.close(1000, 'client closed');
    this.ws = null;
  }

  private receive(bytes: Uint8Array): void {
    if (!this.welcomed) {
      this.handshake(bytes);
      return;
    }
    this.consumed += bytes.length;
    if (!this.restored) {
      this.collectSnapshot(bytes);
      return;
    }
    this.feedProgram(bytes);
  }

  private handshake(bytes: Uint8Array): void {
    if (bytes.length < 2) return;
    if (bytes[0] === 0x82) {
      this.callbacks.onError(new Error(`데이터 핸드셰이크 거절 (사유 0x${bytes[1].toString(16)})`));
      this.ws?.close();
      return;
    }
    if (bytes[0] !== 0x81) {
      this.callbacks.onError(new Error(`알 수 없는 데이터 핸드셰이크 응답 0x${bytes[0].toString(16)}`));
      this.ws?.close();
      return;
    }
    if (bytes.length < 32) {
      this.callbacks.onError(new Error('데이터 WELCOME이 잘렸습니다'));
      return;
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    this.reconnectToken = btoa(String.fromCharCode(...bytes.subarray(1, 17)));
    this.nonce = view.getBigUint64(24, true);
    this.welcomed = true;
    if (bytes.length > 32) {
      this.consumed += bytes.length - 32;
      this.collectSnapshot(bytes.subarray(32));
    }
  }

  private collectSnapshot(bytes: Uint8Array): void {
    this.appendSnapshot(bytes);
    if (this.snapshotLen > MAX_SNAPSHOT_BYTES) {
      this.callbacks.onError(new Error('스냅샷이 너무 큽니다'));
      this.ws?.close(1000, 'snapshot too large');
      return;
    }
    const buffer = this.snapshot.subarray(0, this.snapshotLen);
    if (!this.framing.complete(buffer)) return;
    if (!this.framing.isUnknown) {
      this.restore();
      return;
    }
    // An envelope this client does not know: only the decoder can say when it ends.
    const used = this.pane.restoreSnapshot(buffer);
    if (used === -1) return;
    if (used < 0) {
      this.callbacks.onError(new Error('터미널 스냅샷을 해석할 수 없습니다'));
      this.ws?.close(1000, 'bad snapshot');
      return;
    }
    this.finishRestore(used);
  }

  private restore(): void {
    const used = this.pane.restoreSnapshot(this.snapshot.subarray(0, this.snapshotLen));
    if (used < 0) {
      this.callbacks.onError(new Error('터미널 스냅샷을 해석할 수 없습니다'));
      this.ws?.close(1000, 'bad snapshot');
      return;
    }
    this.finishRestore(used);
  }

  private finishRestore(used: number): void {
    this.restored = true;
    const rest = this.snapshot.slice(used, this.snapshotLen);
    this.snapshotLen = 0;
    if (rest.length > 0) this.feedProgram(rest);
  }

  private appendSnapshot(bytes: Uint8Array): void {
    if (this.snapshotLen + bytes.length > this.snapshot.length) {
      let capacity = this.snapshot.length;
      while (capacity < this.snapshotLen + bytes.length) capacity *= 2;
      const grown = new Uint8Array(capacity);
      grown.set(this.snapshot.subarray(0, this.snapshotLen));
      this.snapshot = grown;
    }
    this.snapshot.set(bytes, this.snapshotLen);
    this.snapshotLen += bytes.length;
  }

  private feedProgram(bytes: Uint8Array): void {
    this.scanRexMessages(bytes);
    this.pane.writeBytes(bytes);
  }

  /** Pick Rex's messages out of the raw bytes without changing what the terminal sees. */
  private scanRexMessages(bytes: Uint8Array): void {
    let text = this.carry;
    for (let i = 0; i < bytes.length; i++) text += String.fromCharCode(bytes[i]);
    const pattern = /\x1b_rex1;(\d+);([\s\S]*?)\x1b\\/g;
    const nonce = this.nonce.toString();
    for (const match of text.matchAll(pattern)) {
      if (match[1] !== nonce) continue;
      const message = parseRexMessage(match[2]);
      if (message) this.dispatch(message);
    }
    const lastStart = text.lastIndexOf('\x1b_rex1;');
    if (lastStart < 0) {
      this.carry = '';
      return;
    }
    const tail = text.slice(lastStart);
    const complete = /\x1b_rex1;\d+;[\s\S]*?\x1b\\/.test(tail);
    this.carry = complete || tail.length > 64 * 1024 ? '' : tail;
  }

  private dispatch(message: RexMessage): void {
    switch (message.type) {
      case 'resize': {
        const cols = Number(message.cols ?? 0);
        const rows = Number(message.rows ?? 0);
        if (cols <= 0 || rows <= 0) return;
        this.callbacks.onResize(
          cols,
          rows,
          Number(message.cell_width_px ?? 0),
          Number(message.cell_height_px ?? 0),
          typeof message.owner === 'string' ? message.owner : null,
        );
        return;
      }
      case 'theme': {
        const paletteSource = Array.isArray(message.palette) ? (message.palette as string[]) : [];
        const palette = new Uint32Array(paletteSource.length);
        for (let i = 0; i < paletteSource.length; i++) {
          const [indexText, colorText] = paletteSource[i].split('=');
          const index = Number.parseInt(indexText, 10);
          const color = hexColor(colorText);
          palette[i] = ((index & 0xff) << 24) | (color & 0xffffff);
        }
        this.callbacks.onTheme({
          foreground: hexColor(message.foreground),
          background: hexColor(message.background),
          cursor: hexColor(message.cursor),
          palette,
        });
        return;
      }
      case 'child_exited':
        this.callbacks.onChildExit(Number(message.exit_code ?? 0));
        return;
      default:
        return;
    }
  }
}
