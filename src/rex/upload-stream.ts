//! One file's bytes to a terminal's machine: `terminal.upload_begin` reserves the file and
//! a `rex.data.bytes.v1` data stream carries it there.
//!
//! The stream contract follows Rex's data connection docs and Velo's native client
//! (velo-android `native/src/rex/Upload.zig`): HELLO with the 16-byte ticket, a 32-byte
//! WELCOME, then binary chunks and exactly one empty binary frame as EOF, which commits the
//! file. The server then closes normally; any other end leaves the outcome unknown.
//!
//! The remote path is the server's: it types the path into the pane once the file has
//! arrived, as if the person had pasted it. This module never writes the terminal and never
//! types a path, so path type-in stays with the terminal action that owns it. Uploads are
//! not batched (Velo does not use Rex's `batch` arguments either): a caller that sends
//! several files issues one upload per file and keeps the order.

export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
/** One binary frame's size: small enough that a masked send buffer is reused. */
export const UPLOAD_CHUNK_BYTES = 32 * 1024;

const STREAM_SUBPROTOCOL = 'rex.data.bytes.v1';
const HELLO = 0x01;
const WELCOME = 0x81;
const REJECT = 0x82;
const TICKET_BYTES = 16;
const WELCOME_BYTES = 32;
const SOCKET_OPEN = 1;
const CLOSE_NORMAL = 1000;
const CLOSE_GOING_AWAY = 1001;
const DEFAULT_TIMEOUT_MS = 120_000;
const DEFAULT_HIGH_WATER_BYTES = 1024 * 1024;
const DRAIN_POLL_MS = 4;
const MAX_NAME_BYTES = 255;

/** The control connection an upload asks. `RexControl` satisfies this. */
export interface UploadControl {
  request<T = unknown>(method: string, payload?: Record<string, unknown>): Promise<T>;
  /** The server's data socket origin, `wss://…/api/data`. */
  readonly dataUrl: string;
}

/** Opens the data WebSocket. Inject one to test the stream without a server. */
export type UploadSocketFactory = (url: string, protocols: readonly string[]) => WebSocket;

/** The bytes to send: a `File` or other `Blob`, or bytes already in memory. */
export type UploadBytes = Blob | ArrayBuffer | Uint8Array<ArrayBuffer>;

export interface UploadProgress {
  /** Bytes handed to the socket so far. */
  sent: number;
  /** The exact size the ticket reserved. */
  total: number;
  /** `sent` over `total`, from 0 to 1; 1 for an empty file. */
  ratio: number;
}

export interface UploadCallbacks {
  /** Receives bytes so far; fires at 0 and after every chunk. */
  onProgress?(progress: UploadProgress): void;
  /** The upload was stopped; the remote file may or may not have been committed. Fires once. */
  onCancel?(): void;
  /** The upload failed; the result promise rejects with the same error. */
  onError?(error: UploadError): void;
}

export interface UploadOptions {
  control: UploadControl;
  /** Defaults to `new WebSocket(url, protocols)`. */
  socketFactory?: UploadSocketFactory;
  sessionId: string;
  blockId: string;
  /** The file's name; the server keeps only its last path component. */
  name: string;
  data: UploadBytes;
  callbacks?: UploadCallbacks;
  /** The whole upload must finish within this long. Default 120 s. */
  timeoutMs?: number;
  /**
   * Stop queueing chunks while the socket still holds more than this. Default 1 MiB;
   * backpressure keeps a large send from piling every byte into the browser's socket buffer.
   */
  highWaterMark?: number;
}

/** What the server says when it reserves a file. */
interface UploadBeginResult {
  ticket?: string;
  expires_in_ms?: number;
}

export type UploadOutcome =
  | {
    state: 'uploaded';
    /** The name the server used; the remote path is the server's to type, not this call's. */
    name: string;
    /** Bytes sent; always the reserved size. */
    bytes: number;
  }
  | { state: 'canceled' };

export interface UploadHandle {
  /** Stop the upload: the stream closes and the result resolves `canceled`. Idempotent. */
  cancel(): void;
  /** Resolves when the file arrived or was canceled; rejects with `UploadError`. */
  readonly result: Promise<UploadOutcome>;
}

export type UploadErrorCode =
  | 'request'
  | 'name'
  | 'too_large'
  | 'ticket'
  | 'handshake'
  | 'unexpected'
  | 'incomplete'
  | 'unconfirmed'
  | 'timeout'
  | 'socket';

export class UploadError extends Error {
  constructor(
    readonly code: UploadErrorCode,
    message: string,
    /** The control API's own code, when the request was refused. */
    readonly serverCode: string | null = null,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'UploadError';
  }

  /**
   * The bytes may have arrived and been committed, but the server's confirmation was lost:
   * the outcome is unknown, so the upload must never be retried automatically. A new attempt
   * needs a new `upload_begin`, and the caller decides whether the remote already has the file.
   */
  get unconfirmed(): boolean {
    return this.code === 'unconfirmed';
  }
}

const defaultSocketFactory: UploadSocketFactory = (url, protocols) =>
  new WebSocket(url, [...protocols]);

/** Start one file upload; the callbacks show it while the result promise settles. */
export function uploadFile(options: UploadOptions): UploadHandle {
  const session = new UploadSession(options);
  return {
    cancel: () => session.cancel(),
    result: session.start(),
  };
}

/**
 * Why `name` is not one the server accepts, or null when it is. Only the last path component
 * is used, without control characters and at most 255 UTF-8 bytes.
 */
export function uploadNameError(name: string): string | null {
  if (name.length === 0) return '파일 이름이 비어 있습니다';
  if (name === '.' || name === '..') return '파일 이름이 올바르지 않습니다';
  if (/[/\\]/.test(name)) return '파일 이름에 경로 구분자를 쓸 수 없습니다';
  if (utf8Bytes(name) > MAX_NAME_BYTES) return '파일 이름이 너무 깁니다';
  // A well-formed string has no lone surrogate, which the server would see as U+FFFD.
  if (!WELL_FORMED.test(name)) return '파일 이름이 올바른 UTF-8이 아닙니다';
  if (/[\u0000-\u001f\u007f-\u009f]/.test(name)) return '파일 이름에 제어 문자를 쓸 수 없습니다';
  return null;
}

const WELL_FORMED = /^(?:[^\uD800-\uDFFF]|[\uD800-\uDBFF][\uDC00-\uDFFF])*$/;

/** One byte source the chunk loop can read without holding a second copy. */
interface ByteSource {
  readonly size: number;
  read(offset: number, length: number): Promise<Uint8Array<ArrayBuffer>>;
}

class UploadSession {
  private readonly options: UploadOptions;
  private readonly control: UploadControl;
  private readonly socketFactory: UploadSocketFactory;
  private readonly callbacks: UploadCallbacks;
  private readonly timeoutMs: number;
  private readonly highWaterMark: number;

  private resolveResult: ((outcome: UploadOutcome) => void) | null = null;
  private rejectResult: ((error: UploadError) => void) | null = null;
  private settled = false;

  private source: ByteSource | null = null;
  private ws: WebSocket | null = null;
  private welcomed = false;
  private eofSent = false;
  private sent = 0;
  private deadTimer = 0;

  constructor(options: UploadOptions) {
    this.options = options;
    this.control = options.control;
    this.socketFactory = options.socketFactory ?? defaultSocketFactory;
    this.callbacks = options.callbacks ?? {};
    this.timeoutMs = Math.max(1_000, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
    this.highWaterMark = Math.max(
      UPLOAD_CHUNK_BYTES,
      options.highWaterMark ?? DEFAULT_HIGH_WATER_BYTES,
    );
  }

  start(): Promise<UploadOutcome> {
    const result = new Promise<UploadOutcome>((resolve, reject) => {
      this.resolveResult = resolve;
      this.rejectResult = reject;
    });
    this.deadTimer = window.setTimeout(() => this.expire(), this.timeoutMs);
    void this.run().catch((cause: unknown) => {
      this.fail(new UploadError('socket', '업로드를 진행하지 못했습니다', null, { cause }));
    });
    return result;
  }

  cancel(): void {
    if (this.settled) return;
    this.settle();
    this.closeSocket(CLOSE_GOING_AWAY, 'canceled');
    this.resolveResult?.({ state: 'canceled' });
    this.notify(() => this.callbacks.onCancel?.());
  }

  private async run(): Promise<void> {
    const nameError = uploadNameError(this.options.name);
    if (nameError !== null) {
      this.fail(new UploadError('name', nameError));
      return;
    }
    let source: ByteSource;
    try {
      source = byteSource(this.options.data);
    } catch (cause) {
      this.fail(new UploadError('socket', '업로드할 바이트를 읽을 수 없습니다', null, { cause }));
      return;
    }
    if (source.size > MAX_UPLOAD_BYTES) {
      this.fail(
        new UploadError('too_large', `파일이 업로드할 수 있는 크기(${formatMiB(MAX_UPLOAD_BYTES)})를 넘습니다`),
      );
      return;
    }
    this.source = source;

    let begin: UploadBeginResult;
    try {
      begin = await this.control.request<UploadBeginResult>(
        'com.superlogical.terminal.upload_begin',
        {
          session_id: this.options.sessionId,
          block_id: this.options.blockId,
          args: {
            ref: uploadRef(),
            name: this.options.name,
            size: source.size,
          },
        },
      );
    } catch (cause) {
      if (!this.settled) this.fail(requestError(cause));
      return;
    }
    if (this.settled) return;
    if (!begin || typeof begin.ticket !== 'string' || begin.ticket === '') {
      this.fail(new UploadError('request', '서버가 업로드 스트림 티켓을 주지 않았습니다'));
      return;
    }
    this.emitProgress(0);
    this.open(begin.ticket);
  }

  private open(ticket: string): void {
    let hello: Uint8Array<ArrayBuffer>;
    try {
      hello = helloFor(ticket);
    } catch (cause) {
      this.fail(new UploadError('ticket', '업로드 티켓을 해석할 수 없습니다', null, { cause }));
      return;
    }
    let ws: WebSocket;
    try {
      ws = this.socketFactory(this.control.dataUrl, [STREAM_SUBPROTOCOL]);
    } catch (cause) {
      this.fail(new UploadError('socket', '데이터 연결을 열 수 없습니다', null, { cause }));
      return;
    }
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    ws.addEventListener('open', () => {
      if (this.settled) return;
      if (ws.readyState !== SOCKET_OPEN) return;
      try {
        ws.send(hello);
      } catch (cause) {
        this.fail(new UploadError('socket', '데이터 핸드셰이크를 보내지 못했습니다', null, { cause }));
      }
    });
    ws.addEventListener('message', (event) => this.receive(event));
    ws.addEventListener('close', (event) => this.closed(event));
    ws.addEventListener('error', () => {
      // The browser follows an error with a close, which reports the reason.
    });
  }

  private receive(event: MessageEvent): void {
    if (this.settled) return;
    if (!this.welcomed) {
      if (typeof event.data === 'string') {
        this.fail(new UploadError('handshake', '데이터 스트림이 텍스트를 보냈습니다'));
        return;
      }
      // `binaryType` is 'arraybuffer', so a binary message arrives as an ArrayBuffer.
      this.handshake(new Uint8Array(event.data as ArrayBuffer));
      return;
    }
    if (this.eofSent) {
      this.fail(
        new UploadError('unconfirmed', '서버가 업로드 결과를 알리지 않고 응답했습니다; 파일이 저장되었는지 알 수 없습니다'),
      );
      return;
    }
    this.fail(new UploadError('unexpected', '업로드 스트림이 예상하지 않은 메시지를 보냈습니다'));
  }

  private handshake(bytes: Uint8Array<ArrayBuffer>): void {
    if (bytes.length < 2) {
      this.fail(new UploadError('handshake', '데이터 핸드셰이크 응답이 잘렸습니다'));
      return;
    }
    if (bytes[0] === REJECT) {
      this.fail(new UploadError('ticket', rejectMessage(bytes[1])));
      return;
    }
    if (bytes[0] !== WELCOME || bytes.length !== WELCOME_BYTES) {
      this.fail(new UploadError('handshake', '알 수 없는 데이터 핸드셰이크 응답입니다'));
      return;
    }
    // Token (16), the three reserved zero bytes, the resume window (u32 LE), then the
    // connection's nonzero nonce (u64 LE).
    if (bytes[17] !== 0 || bytes[18] !== 0 || bytes[19] !== 0) {
      this.fail(new UploadError('handshake', '데이터 핸드셰이크 응답의 예약 바이트가 0이 아닙니다'));
      return;
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getBigUint64(24, true) === 0n) {
      this.fail(new UploadError('handshake', '데이터 핸드셰이크 응답에 채널 번호가 없습니다'));
      return;
    }
    this.welcomed = true;
    void this.transfer().catch((cause: unknown) => {
      this.fail(new UploadError('socket', '업로드 스트림이 중단되었습니다', null, { cause }));
    });
  }

  private async transfer(): Promise<void> {
    const source = this.source;
    if (!source) {
      this.fail(new UploadError('socket', '업로드할 바이트가 없습니다'));
      return;
    }
    while (this.sent < source.size) {
      if (this.settled) return;
      if (!(await this.waitForCapacity())) return;
      const remaining = source.size - this.sent;
      const length = Math.min(UPLOAD_CHUNK_BYTES, remaining);
      const chunk = await source.read(this.sent, length);
      if (this.settled) return;
      if (chunk.length === 0) {
        this.fail(new UploadError('socket', '업로드할 바이트를 더 읽을 수 없습니다'));
        return;
      }
      this.send(chunk);
      this.sent += chunk.length;
      this.emitProgress(this.sent);
    }
    if (this.settled) return;
    // The empty binary frame is EOF; it commits the reserved file, a 0-byte one included.
    this.eofSent = true;
    this.send(new Uint8Array(0));
  }

  /** Backpressure: let the socket drain before queueing another chunk. */
  private async waitForCapacity(): Promise<boolean> {
    const ws = this.ws;
    if (!ws) return false;
    while (!this.settled && ws === this.ws && ws.bufferedAmount > this.highWaterMark) {
      await delay(DRAIN_POLL_MS);
    }
    return !this.settled;
  }

  private send(bytes: Uint8Array<ArrayBuffer>): void {
    const ws = this.ws;
    if (!ws || this.settled) return;
    if (ws.readyState !== SOCKET_OPEN) {
      this.fail(new UploadError('incomplete', '파일을 보내기 전에 데이터 연결이 닫혔습니다'));
      return;
    }
    try {
      // `Uint8Array` is an ArrayBufferView; the browser sends its bytes as one binary frame.
      ws.send(bytes);
    } catch (cause) {
      this.fail(new UploadError('socket', '업로드 바이트를 보내지 못했습니다', null, { cause }));
    }
  }

  private closed(event: CloseEvent): void {
    if (this.settled) return;
    if (!this.welcomed) {
      this.fail(
        new UploadError(
          'incomplete',
          `데이터 연결이 열리지 않고 닫혔습니다 (${event.code}${event.reason ? `: ${event.reason}` : ''})`,
        ),
      );
      return;
    }
    if (this.eofSent) {
      if (event.code === CLOSE_NORMAL) {
        this.finish();
        return;
      }
      // The bytes went out and EOF committed them, but the server did not confirm: the
      // outcome is unknown, and a retry could duplicate the file.
      this.fail(
        new UploadError(
          'unconfirmed',
          `파일이 저장되었는지 확인되지 않았습니다 (${event.code}${event.reason ? `: ${event.reason}` : ''})`,
        ),
      );
      return;
    }
    this.fail(
      new UploadError(
        'incomplete',
        `파일이 다 오르기 전에 데이터 연결이 끊겼습니다 (${event.code}${event.reason ? `: ${event.reason}` : ''})`,
      ),
    );
  }

  private finish(): void {
    if (this.settled) return;
    const bytes = this.sent;
    const name = this.options.name;
    this.settle();
    this.resolveResult?.({ state: 'uploaded', name, bytes });
  }

  private expire(): void {
    if (this.settled) return;
    if (this.eofSent) {
      this.fail(
        new UploadError('unconfirmed', '서버가 업로드를 확인하기 전에 시간이 다 되었습니다; 파일이 저장되었는지 알 수 없습니다'),
      );
      return;
    }
    this.fail(new UploadError('timeout', '업로드가 제한 시간 안에 끝나지 않았습니다'));
  }

  private emitProgress(sent: number): void {
    const total = this.source?.size ?? 0;
    const ratio = total > 0 ? Math.min(sent / total, 1) : 1;
    this.notify(() => this.callbacks.onProgress?.({ sent, total, ratio }));
  }

  private fail(error: UploadError): void {
    if (this.settled) return;
    this.settle();
    // Drop the transport rather than a success close: the server must not commit.
    this.closeSocket(CLOSE_GOING_AWAY, 'failed');
    this.notify(() => this.callbacks.onError?.(error));
    this.rejectResult?.(error);
  }

  /** Mark the outcome settled and drop what the stream held. */
  private settle(): void {
    this.settled = true;
    window.clearTimeout(this.deadTimer);
    this.deadTimer = 0;
    this.source = null;
  }

  private closeSocket(code: number, reason: string): void {
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    try {
      ws.close(code, reason);
    } catch {
      // A socket still connecting refuses some closes; the server expires the ticket on its own.
    }
  }

  private notify(run: () => void): void {
    try {
      run();
    } catch {
      // A view's failure must not end the upload.
    }
  }
}

function byteSource(data: UploadBytes): ByteSource {
  if (data instanceof Blob) {
    const blob = data;
    return {
      size: blob.size,
      async read(offset, length) {
        const part = blob.slice(offset, offset + length);
        return new Uint8Array(await part.arrayBuffer());
      },
    };
  }
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  return {
    size: bytes.byteLength,
    read(offset, length) {
      // A view, not a copy: the socket copies once, when the frame is built.
      return Promise.resolve(bytes.subarray(offset, offset + length));
    },
  };
}

function uploadRef(): string {
  return `upload:${newUuid()}`;
}

function helloFor(ticket: string): Uint8Array<ArrayBuffer> {
  const ticketBytes = decodeTicket(ticket);
  if (ticketBytes.length !== TICKET_BYTES) {
    throw new Error(`티켓은 ${TICKET_BYTES}바이트여야 합니다`);
  }
  const hello = new Uint8Array(1 + TICKET_BYTES);
  hello[0] = HELLO;
  hello.set(ticketBytes, 1);
  return hello;
}

/** Rex writes a 16-byte ticket as base64url without padding. */
function decodeTicket(ticket: string): Uint8Array<ArrayBuffer> {
  const normalized = ticket.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function newUuid(): string {
  const crypto = globalThis.crypto;
  if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (typeof crypto?.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function requestError(cause: unknown): UploadError {
  let serverCode: string | null = null;
  if (typeof cause === 'object' && cause !== null && 'code' in cause && typeof cause.code === 'string') {
    serverCode = cause.code;
  }
  const message = cause instanceof Error ? cause.message : String(cause);
  return new UploadError('request', `업로드를 시작하지 못했습니다: ${message}`, serverCode, { cause });
}

function rejectMessage(reason: number): string {
  switch (reason) {
    case 0x01:
      return '업로드 티켓이 만료되었거나 이미 사용되었습니다';
    case 0x02:
      return '이 터미널에 이미 다른 데이터 연결이 있습니다';
    case 0x03:
      return '이 터미널의 업로드 스트림을 열 수 없습니다';
    case 0x05:
      return '데이터 핸드셰이크가 거절되었습니다';
    case 0x06:
      return '서버가 업로드 스트림을 열지 못했습니다';
    case 0x07:
      return '티켓이 다른 하위 프로토콜용입니다';
    default:
      return `데이터 연결이 거절되었습니다 (사유 0x${reason.toString(16)})`;
  }
}

function utf8Bytes(text: string): number {
  // The endpoint takes at most 255 bytes; counting bytes, not UTF-16 units, matches it.
  return new TextEncoder().encode(text).length;
}

function delay(ms: number): Promise<void> {
  // `Promise.withResolvers` needs lib ES2024; this project's lib is ES2022.
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

function formatMiB(bytes: number): string {
  const mib = bytes / (1024 * 1024);
  return `${Number.isInteger(mib) ? mib : mib.toFixed(1)} MB`;
}
