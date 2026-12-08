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
/** Pause before retrying a stream that just ended (a refused RESUME starts over). */
const QUICK_RETRY_MS = 250;
/** REJECT reason: this client already holds the block's data connection. */
const REJECT_BUSY = 0x02;

/** Reconnect delay: 1 s doubling to a 15 s cap. */
function backoffMs(attempt: number): number {
  if (attempt >= 4) return 15_000;
  return Math.min(1_000 * 2 ** attempt, 15_000);
}

/** Delay after a busy REJECT: capped so the stream resumes soon after the server lets go. */
function busyBackoffMs(attempt: number): number {
  return Math.min(backoffMs(attempt), 4_000);
}

export interface StreamOptions {
  /**
   * A fresh data ticket for a new HELLO, used when the resume window has passed or the
   * server refused a RESUME. Without it a new HELLO re-offers the original ticket.
   */
  ticket?(): string | Promise<string>;
}

export class TerminalStream {
  private ws: WebSocket | null = null;
  /** WELCOME received on the current connection. */
  private welcomed = false;
  /** A stream was established at least once; failures after that reconnect. */
  private everWelcomed = false;
  /** The current connection sent a RESUME, not a HELLO. */
  private resumeAttempt = false;
  /** Latest reconnect token from WELCOME. */
  private token: Uint8Array | null = null;
  /** Server's resume window in ms; 0 means a dropped stream is not resumable. */
  private resumeMs = 0;
  private nonce = 0n;
  private snapshot = new Uint8Array(64 * 1024);
  private snapshotLen = 0;
  private framing = new Framing();
  private restored = false;
  private carry = '';
  private ticket: string;
  /** Last time the current stream was known alive (WELCOME or data). */
  private lastAlive = 0;
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private connectionId = 0;
  private closed = false;
  /** Stream bytes received so far, for RESUME. */
  consumed = 0;

  constructor(
    private readonly pane: Pane,
    private readonly dataUrl: string,
    ticket: string,
    private readonly callbacks: StreamCallbacks,
    private readonly options?: StreamOptions,
  ) {
    this.ticket = ticket;
  }

  start(): void {
    if (this.closed) return;
    this.connect();
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.cancelRetry();
    this.dropCurrent(1000, 'client closed');
  }

  private connect(): void {
    this.retryTimer = null;
    if (this.closed) return;
    const id = ++this.connectionId;
    const ws = new WebSocket(this.dataUrl, ['rex.data.terminal.v1']);
    this.ws = ws;
    this.welcomed = false;
    this.resumeAttempt = false;
    ws.binaryType = 'arraybuffer';
    ws.addEventListener('open', () => {
      if (id !== this.connectionId || this.closed) return;
      this.sendHandshake(ws);
    });
    ws.addEventListener('message', (event) => {
      if (id !== this.connectionId || this.closed) return;
      if (typeof event.data === 'string') return;
      this.receive(new Uint8Array(event.data as ArrayBuffer));
    });
    ws.addEventListener('close', (event) => {
      if (id !== this.connectionId) return;
      this.ws = null;
      this.onClose(event.code, event.reason);
    });
    ws.addEventListener('error', () => {
      // The close event that follows carries the failure.
    });
  }

  /** RESUME inside the server's window, otherwise a new HELLO with a fresh ticket. */
  private sendHandshake(ws: WebSocket): void {
    if (this.token !== null && Date.now() - this.lastAlive < this.resumeMs) {
      const resume = new Uint8Array(25);
      resume[0] = 0x02;
      resume.set(this.token, 1);
      new DataView(resume.buffer).setBigUint64(17, BigInt(this.consumed), true);
      this.resumeAttempt = true;
      ws.send(resume);
      return;
    }
    // No resumable stream: the pane gets a fresh snapshot from a new stream.
    this.token = null;
    this.resumeAttempt = false;
    void this.sendHello(ws);
  }

  private async sendHello(ws: WebSocket): Promise<void> {
    let ticket = this.ticket;
    const provider = this.options?.ticket;
    if (provider) {
      try {
        const fresh = await provider();
        if (typeof fresh === 'string' && fresh.length > 0) {
          this.ticket = fresh;
          ticket = fresh;
        }
      } catch {
        // Fall back to the last ticket we had.
      }
    }
    if (this.closed || this.ws !== ws) return;
    let bytes: Uint8Array;
    try {
      bytes = decodeTicket(ticket);
    } catch {
      this.fail('데이터 티켓을 해석할 수 없습니다');
      return;
    }
    if (bytes.length < 16) {
      this.fail('데이터 티켓이 잘렸습니다');
      return;
    }
    const hello = new Uint8Array(17);
    hello[0] = 0x01;
    hello.set(bytes.subarray(0, 16), 1);
    if (ws.readyState === WebSocket.OPEN) ws.send(hello);
  }

  private receive(bytes: Uint8Array): void {
    if (!this.welcomed) {
      this.handshake(bytes);
      return;
    }
    this.lastAlive = Date.now();
    this.consumed += bytes.length;
    this.receiveStream(bytes);
  }

  private receiveStream(bytes: Uint8Array): void {
    if (!this.restored) {
      this.collectSnapshot(bytes);
      return;
    }
    this.feedProgram(bytes);
  }

  private handshake(bytes: Uint8Array): void {
    if (bytes.length < 2) return;
    if (bytes[0] === 0x82) {
      this.onReject(bytes[1]);
      return;
    }
    if (bytes[0] !== 0x81) {
      this.fail(`알 수 없는 데이터 핸드셰이크 응답 0x${bytes[0].toString(16)}`);
      return;
    }
    if (bytes.length < 32) {
      this.fail('데이터 WELCOME이 잘렸습니다');
      return;
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const token = bytes.slice(1, 17);
    const resumeMs = view.getUint32(20, true);
    const nonce = view.getBigUint64(24, true);
    if (nonce === 0n) {
      this.fail('데이터 WELCOME에 채널 식별자가 없습니다');
      return;
    }
    const resuming = this.resumeAttempt;
    this.resumeAttempt = false;
    if (resuming && nonce !== this.nonce) {
      // Not the stream we were reading: start over with a new HELLO.
      this.token = null;
      this.dropCurrent();
      this.retryBackoff();
      return;
    }
    this.token = token;
    this.resumeMs = resumeMs;
    this.welcomed = true;
    this.everWelcomed = true;
    this.lastAlive = Date.now();
    const rest = bytes.subarray(32);
    if (!resuming) {
      this.nonce = nonce;
      this.beginStream();
      this.consumed = 0;
    }
    this.consumed += rest.length;
    if (rest.length > 0) this.receiveStream(rest);
  }

  /** A new stream after HELLO: its snapshot replaces what the last one left. */
  private beginStream(): void {
    this.snapshotLen = 0;
    this.framing = new Framing();
    this.restored = false;
    this.carry = '';
  }

  private onReject(reason: number): void {
    const resuming = this.resumeAttempt;
    this.resumeAttempt = false;
    if (resuming) {
      // A refused RESUME ends that stream: start over with a new ticket at once.
      this.token = null;
      this.dropCurrent();
      this.retrySoon();
      return;
    }
    if (!this.everWelcomed) {
      this.fail(`데이터 핸드셰이크 거절 (사유 0x${reason.toString(16)})`);
      return;
    }
    this.dropCurrent();
    if (reason === REJECT_BUSY) {
      this.retryBusy();
    } else if (this.options?.ticket) {
      this.retryBackoff();
    } else {
      // Without a ticket provider a new HELLO can only re-offer a spent ticket.
      this.fail(`데이터 핸드셰이크 거절 (사유 0x${reason.toString(16)})`);
    }
  }

  private onClose(code: number, reason: string): void {
    if (this.closed) return;
    this.welcomed = false;
    this.resumeAttempt = false;
    const established = this.everWelcomed;
    // Block closed, stream ended, or the block has no terminal data.
    if (code === 4000 || code === 1008) {
      this.finish(reason || `데이터 연결 종료 (${code})`);
      return;
    }
    if (!established) {
      this.fail(reason ? `데이터 연결이 거절되었습니다: ${reason}` : `데이터 연결이 거절되었습니다: ${code}`);
      return;
    }
    if (code === 1000) {
      this.finish(reason || `데이터 연결 종료 (${code})`);
      return;
    }
    // The server wants a new stream, not a continuation.
    if (code === 1011 || code === 1013) this.token = null;
    this.retryBackoff();
  }

  private retrySoon(): void {
    this.attempt = 0;
    this.schedule(QUICK_RETRY_MS);
  }

  private retryBackoff(): void {
    const delay = backoffMs(this.attempt);
    this.attempt = Math.min(this.attempt + 1, 31);
    this.schedule(delay);
  }

  private retryBusy(): void {
    const delay = busyBackoffMs(this.attempt);
    this.attempt = Math.min(this.attempt + 1, 31);
    this.schedule(delay);
  }

  private schedule(delayMs: number): void {
    if (this.closed || this.retryTimer !== null) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      this.connect();
    }, delayMs);
  }

  private cancelRetry(): void {
    if (this.retryTimer === null) return;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private dropCurrent(code = 1000, reason = ''): void {
    this.connectionId++;
    const ws = this.ws;
    this.ws = null;
    this.welcomed = false;
    ws?.close(code, reason);
  }

  private fail(message: string): void {
    if (this.closed) return;
    this.closed = true;
    this.cancelRetry();
    this.dropCurrent();
    this.callbacks.onError(new Error(message));
  }

  private finish(reason: string): void {
    if (this.closed) return;
    this.closed = true;
    this.cancelRetry();
    this.dropCurrent();
    this.callbacks.onEnd(reason);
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
