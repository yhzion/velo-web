//! One file from a terminal's machine as a browser download: `terminal.download_begin` opens
//! it, a `rex.data.bytes.v1` data stream carries its bytes, and the page saves them as a Blob.
//!
//! The stream contract follows Rex's data connection docs and Velo's native client
//! (velo-android `native/src/rex/Download.zig`): HELLO with the 16-byte ticket, a 32-byte
//! WELCOME, then binary chunks until an empty frame; a normal close after it means the file is
//! whole. Any other end leaves the file incomplete.

export const MAX_DOWNLOAD_BYTES = 256 * 1024 * 1024;

/** The control connection a download asks. `RexControl` satisfies this. */
export interface DownloadControl {
  request<T = unknown>(method: string, payload?: Record<string, unknown>): Promise<T>;
  /** The server's data socket origin, `wss://…/api/data`. */
  readonly dataUrl: string;
}

/** Opens the data WebSocket. Inject one to test the stream without a server. */
export type DataSocketFactory = (url: string, protocols: readonly string[]) => WebSocket;

export interface DownloadCallbacks {
  /** Receives bytes so far; fires at 0 and after every chunk. */
  onProgress?(progress: DownloadProgress): void;
  /** The download was stopped; no bytes were kept. Fires once. */
  onCancel?(): void;
  /** The download failed; the result promise rejects with the same error. */
  onError?(error: DownloadError): void;
}

export interface DownloadProgress {
  received: number;
  /** The size the server announced when it opened the file, or null when it did not say. */
  total: number | null;
  /** `received` over `total`, from 0 to 1, or null when the total is unknown. */
  ratio: number | null;
}

export interface DownloadOptions {
  control: DownloadControl;
  /** Defaults to `new WebSocket(url, protocols)`. */
  socketFactory?: DataSocketFactory;
  sessionId: string;
  blockId: string;
  /** A path (`~` or relative to the terminal's working directory) or a `file:` URL. */
  path: string;
  /**
   * The `version` of the copy this client already has. When the file still has it, the result
   * is `not_modified` and no stream opens.
   */
  ifNoneMatch?: string;
  callbacks?: DownloadCallbacks;
  /** Give up when the stream sends nothing for this long. Default 60 s. */
  idleMs?: number;
  /** The largest file this call accepts. Defaults to, and never exceeds, 256 MiB. */
  maxBytes?: number;
}

/** What the server says about a file, without its bytes. */
export interface DownloadRemote {
  /** The absolute path on the terminal's machine, with symlinks left as they are. */
  path: string;
  /** The last element of `path`. */
  name: string;
  /** The size when the server opened the file; for progress only. */
  size: number;
  /**
   * An opaque version for caching: the same path with the same version has the same contents.
   * Null when the server could not tell, and then the file must not be cached.
   */
  version: string | null;
  /** The file's modification time when it was opened, as an RFC 3339 timestamp. */
  modifiedAt: string;
}

export interface DownloadedFile extends DownloadRemote {
  blob: Blob;
  /** Bytes received; the file grew or shrank if it differs from `size`. */
  received: number;
}

export type DownloadOutcome =
  | { state: 'file'; file: DownloadedFile }
  | { state: 'not_modified'; remote: DownloadRemote }
  | { state: 'canceled' };

export interface DownloadHandle {
  /** Stop the download: the stream closes and the result resolves `canceled`. Idempotent. */
  cancel(): void;
  /** Resolves when the file arrived, was current, or was canceled; rejects with `DownloadError`. */
  readonly result: Promise<DownloadOutcome>;
}

export type DownloadErrorCode =
  | 'request'
  | 'no_file'
  | 'refused'
  | 'ticket'
  | 'handshake'
  | 'unexpected'
  | 'too_large'
  | 'incomplete'
  | 'idle'
  | 'expired'
  | 'socket';

export class DownloadError extends Error {
  constructor(
    readonly code: DownloadErrorCode,
    message: string,
    /** The control API's own code, when the request was refused. */
    readonly serverCode: string | null = null,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'DownloadError';
  }

  /** The path is no file on the remote (missing, a directory, or unreadable): the tap was an ordinary tap. */
  get noFile(): boolean {
    return this.code === 'no_file';
  }
}

const STREAM_SUBPROTOCOL = 'rex.data.bytes.v1';
const HELLO = 0x01;
const WELCOME = 0x81;
const REJECT = 0x82;
const TICKET_BYTES = 16;
const WELCOME_BYTES = 32;
const OPEN_TIMEOUT_MS = 30_000;
const RELEASE_TIMEOUT_MS = 10_000;
const DEFAULT_IDLE_MS = 60_000;
const REVOKE_DELAY_MS = 60_000;
const MAX_NAME_CHARS = 120;

const defaultSocketFactory: DataSocketFactory = (url, protocols) =>
  new WebSocket(url, [...protocols]);

/** Start one file download; the callbacks show it while the result promise settles. */
export function downloadFile(options: DownloadOptions): DownloadHandle {
  const session = new DownloadSession(options);
  return {
    cancel: () => session.cancel(),
    result: session.start(),
  };
}

/** A server name as one a browser may save: no separators, no control bytes, bounded with its extension kept. */
export function safeFileName(name: string | null | undefined): string {
  const cleaned = (name ?? '').replace(/[/\\\u0000-\u001f]/g, '_').trim();
  if (cleaned === '' || cleaned === '.' || cleaned === '..') return 'file';
  if (cleaned.length <= MAX_NAME_CHARS) return cleaned;
  const dot = cleaned.lastIndexOf('.');
  const extension = dot > 0 ? cleaned.slice(dot + 1) : '';
  if (extension === '' || extension.length >= 16) return cleaned.slice(0, MAX_NAME_CHARS);
  return `${cleaned.slice(0, MAX_NAME_CHARS - extension.length - 1)}.${extension}`;
}

/** Offer `blob` to the person as a browser download named `name`. */
export function saveBlob(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = safeFileName(name);
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  // Firefox starts the download only for an anchor in the document.
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  // Revoking at once can cancel the download in some browsers; the click reads the object URL for a while.
  window.setTimeout(() => URL.revokeObjectURL(url), REVOKE_DELAY_MS);
}

/** Save a file the download produced. */
export function saveDownloaded(file: DownloadedFile): void {
  saveBlob(file.blob, file.name);
}

interface DownloadBeginResult {
  ticket?: string;
  expires_in_ms?: number;
  not_modified?: boolean;
  path: string;
  name: string;
  size: number;
  modified_at: string;
  version?: string;
}

class DownloadSession {
  private readonly options: DownloadOptions;
  private readonly control: DownloadControl;
  private readonly socketFactory: DataSocketFactory;
  private readonly callbacks: DownloadCallbacks;
  private readonly idleMs: number;
  private readonly maxBytes: number;

  private resolveResult: ((outcome: DownloadOutcome) => void) | null = null;
  private rejectResult: ((error: DownloadError) => void) | null = null;
  private settled = false;

  private ws: WebSocket | null = null;
  private welcomed = false;
  private ended = false;
  private received = 0;
  private limit = MAX_DOWNLOAD_BYTES;
  private remote: DownloadRemote | null = null;
  private parts: Uint8Array<ArrayBuffer>[] = [];
  private openTimer = 0;
  private idleTimer = 0;

  constructor(options: DownloadOptions) {
    this.options = options;
    this.control = options.control;
    this.socketFactory = options.socketFactory ?? defaultSocketFactory;
    this.callbacks = options.callbacks ?? {};
    this.idleMs = Math.max(1, options.idleMs ?? DEFAULT_IDLE_MS);
    this.maxBytes = Math.min(options.maxBytes ?? MAX_DOWNLOAD_BYTES, MAX_DOWNLOAD_BYTES);
  }

  start(): Promise<DownloadOutcome> {
    const result = new Promise<DownloadOutcome>((resolve, reject) => {
      this.resolveResult = resolve;
      this.rejectResult = reject;
    });
    void this.run();
    return result;
  }

  cancel(): void {
    if (this.settled) return;
    this.settle();
    this.closeSocket('canceled');
    this.resolveResult?.({ state: 'canceled' });
    this.notify(() => this.callbacks.onCancel?.());
  }

  private async run(): Promise<void> {
    let begin: DownloadBeginResult;
    try {
      begin = await this.control.request<DownloadBeginResult>(
        'com.superlogical.terminal.download_begin',
        {
          session_id: this.options.sessionId,
          block_id: this.options.blockId,
          args: {
            ref: downloadRef(),
            path: this.options.path,
            ...(this.options.ifNoneMatch ? { if_none_match: this.options.ifNoneMatch } : {}),
          },
        },
      );
    } catch (cause) {
      if (!this.settled) this.fail(requestError(cause));
      return;
    }
    if (this.settled) {
      // Canceled while the server was opening the file: an unused ticket would keep it open there.
      if (begin.ticket) void this.release(begin.ticket);
      return;
    }
    const remote = remoteOf(begin);
    if (begin.not_modified) {
      this.remote = remote;
      this.settle();
      this.resolveResult?.({ state: 'not_modified', remote });
      return;
    }
    if (!begin.ticket) {
      this.fail(new DownloadError('refused', '서버가 다운로드 스트림 티켓을 주지 않았습니다'));
      return;
    }
    if (remote.size > this.maxBytes) {
      void this.release(begin.ticket);
      this.fail(
        new DownloadError(
          'too_large',
          `파일이 내려받을 수 있는 크기(${formatMiB(this.maxBytes)})를 넘습니다`,
        ),
      );
      return;
    }
    this.remote = remote;
    // The announced size bounds the stream, as Velo's client does: a larger stream is a changed file.
    this.limit = Math.min(remote.size, this.maxBytes);
    this.emitProgress(0);
    this.open(begin.ticket, begin.expires_in_ms);
  }

  private open(ticket: string, expiresInMs: number | undefined): void {
    let hello: Uint8Array<ArrayBuffer>;
    try {
      hello = helloFor(ticket);
    } catch (cause) {
      this.fail(new DownloadError('ticket', '다운로드 티켓을 해석할 수 없습니다', null, { cause }));
      return;
    }
    let ws: WebSocket;
    try {
      ws = this.socketFactory(this.control.dataUrl, [STREAM_SUBPROTOCOL]);
    } catch (cause) {
      this.fail(new DownloadError('socket', '데이터 연결을 열 수 없습니다', null, { cause }));
      return;
    }
    this.ws = ws;
    ws.binaryType = 'arraybuffer';
    this.openTimer = window.setTimeout(() => {
      this.fail(new DownloadError('expired', '다운로드 티켓이 만료되었습니다'));
    }, Math.max(1_000, expiresInMs ?? OPEN_TIMEOUT_MS));
    ws.addEventListener('open', () => {
      if (this.settled) return;
      try {
        ws.send(hello);
      } catch (cause) {
        this.fail(new DownloadError('socket', '데이터 핸드셰이크를 보내지 못했습니다', null, { cause }));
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
    if (typeof event.data === 'string') {
      this.fail(new DownloadError('handshake', '데이터 스트림이 텍스트를 보냈습니다'));
      return;
    }
    if (this.welcomed) this.armIdle();
    // `binaryType` is 'arraybuffer', so a binary message arrives as an ArrayBuffer.
    const data = event.data as ArrayBuffer;
    const bytes = new Uint8Array(data);
    if (!this.welcomed) {
      this.handshake(bytes);
      return;
    }
    this.chunk(bytes);
  }

  private handshake(bytes: Uint8Array<ArrayBuffer>): void {
    if (bytes.length < 2) {
      this.fail(new DownloadError('handshake', '데이터 핸드셰이크 응답이 잘렸습니다'));
      return;
    }
    if (bytes[0] === REJECT) {
      this.fail(new DownloadError('ticket', rejectMessage(bytes[1])));
      return;
    }
    if (bytes[0] !== WELCOME || bytes.length < WELCOME_BYTES) {
      this.fail(new DownloadError('handshake', '알 수 없는 데이터 핸드셰이크 응답입니다'));
      return;
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    if (view.getBigUint64(24, true) === 0n) {
      this.fail(new DownloadError('handshake', '데이터 핸드셰이크 응답에 채널 번호가 없습니다'));
      return;
    }
    this.welcomed = true;
    window.clearTimeout(this.openTimer);
    this.openTimer = 0;
    this.armIdle();
    if (bytes.length > WELCOME_BYTES) this.chunk(bytes.subarray(WELCOME_BYTES));
  }

  private chunk(bytes: Uint8Array<ArrayBuffer>): void {
    if (this.ended) {
      this.fail(new DownloadError('unexpected', '파일이 끝난 뒤에 데이터가 더 왔습니다'));
      return;
    }
    // The empty frame is the stream's half-close; a normal close after it means the file is whole.
    if (bytes.length === 0) {
      this.ended = true;
      return;
    }
    if (this.received + bytes.length > this.limit) {
      this.fail(
        new DownloadError(
          'too_large',
          `파일이 시작할 때 알린 크기(${formatMiB(this.limit)})보다 큽니다`,
        ),
      );
      return;
    }
    this.parts.push(bytes);
    this.received += bytes.length;
    this.emitProgress(this.received);
  }

  private closed(event: CloseEvent): void {
    if (this.settled) return;
    if (!this.welcomed) {
      this.fail(
        new DownloadError(
          'incomplete',
          `데이터 연결이 닫혔습니다 (${event.code}${event.reason ? `: ${event.reason}` : ''})`,
        ),
      );
      return;
    }
    if (this.ended && event.code === 1000) {
      this.finish();
      return;
    }
    this.fail(
      new DownloadError(
        'incomplete',
        `파일이 완전히 오기 전에 데이터 연결이 끊겼습니다 (${event.code}${event.reason ? `: ${event.reason}` : ''})`,
      ),
    );
  }

  private finish(): void {
    const remote = this.remote;
    if (this.settled) return;
    if (!remote) {
      this.fail(new DownloadError('incomplete', '내려받은 파일의 정보가 없습니다'));
      return;
    }
    // Build the Blob before settling, which drops the chunks.
    const blob = new Blob(this.parts, { type: 'application/octet-stream' });
    this.settle();
    this.resolveResult?.({ state: 'file', file: { ...remote, blob, received: this.received } });
  }

  private emitProgress(received: number): void {
    const total = this.remote?.size ?? null;
    const ratio = total !== null && total > 0 ? Math.min(received / total, 1) : null;
    this.notify(() => this.callbacks.onProgress?.({ received, total, ratio }));
  }

  private fail(error: DownloadError): void {
    if (this.settled) return;
    this.settle();
    this.closeSocket('failed');
    this.notify(() => this.callbacks.onError?.(error));
    this.rejectResult?.(error);
  }

  /** Mark the outcome settled and drop what the stream held. */
  private settle(): void {
    this.settled = true;
    window.clearTimeout(this.openTimer);
    window.clearTimeout(this.idleTimer);
    this.openTimer = 0;
    this.idleTimer = 0;
    this.parts = [];
  }

  private armIdle(): void {
    window.clearTimeout(this.idleTimer);
    this.idleTimer = window.setTimeout(() => {
      this.fail(new DownloadError('idle', '데이터 스트림이 오랫동안 아무것도 보내지 않았습니다'));
    }, this.idleMs);
  }

  private closeSocket(reason: string): void {
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    try {
      // A normal close ends the stream on the server, so the file is let go.
      ws.close(1000, reason);
    } catch {
      // A socket still connecting refuses some closes; the server expires the ticket on its own.
    }
  }

  /** End a ticket's stream without reading its file, so the server does not hold the file open. */
  private async release(ticket: string): Promise<void> {
    let hello: Uint8Array<ArrayBuffer>;
    try {
      hello = helloFor(ticket);
    } catch {
      return;
    }
    let ws: WebSocket;
    try {
      ws = this.socketFactory(this.control.dataUrl, [STREAM_SUBPROTOCOL]);
    } catch {
      return;
    }
    await new Promise<void>((resolve) => {
      let done = false;
      const finish = (): void => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        try {
          ws.close(1000, 'released');
        } catch {
          // The socket may already be gone.
        }
        resolve();
      };
      const timer = window.setTimeout(finish, RELEASE_TIMEOUT_MS);
      ws.binaryType = 'arraybuffer';
      ws.addEventListener('open', () => {
        try {
          ws.send(hello);
        } catch {
          finish();
        }
      });
      // The WELCOME (or a REJECT) means the handshake went through: close normally to release it.
      ws.addEventListener('message', finish);
      ws.addEventListener('close', finish);
      ws.addEventListener('error', finish);
    });
  }

  private notify(run: () => void): void {
    try {
      run();
    } catch {
      // A view's failure must not end the stream or drop the file.
    }
  }
}

function remoteOf(begin: DownloadBeginResult): DownloadRemote {
  return {
    path: begin.path,
    name: begin.name,
    size: Number.isFinite(begin.size) && begin.size >= 0 ? begin.size : 0,
    version: typeof begin.version === 'string' ? begin.version : null,
    modifiedAt: begin.modified_at,
  };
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

/** `download:` and a new lower-case UUID, the ref `download_begin` wants. */
function downloadRef(): string {
  return `download:${newUuid()}`;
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

function requestError(cause: unknown): DownloadError {
  let serverCode: string | null = null;
  if (typeof cause === 'object' && cause !== null && 'code' in cause && typeof cause.code === 'string') {
    serverCode = cause.code;
  }
  if (serverCode === 'not_found' || serverCode === 'bad_request' || serverCode === 'method_not_found') {
    return new DownloadError('no_file', '원격에 그 파일이 없습니다', serverCode, { cause });
  }
  const message = cause instanceof Error ? cause.message : String(cause);
  return new DownloadError(
    'request',
    `다운로드를 시작하지 못했습니다: ${message}`,
    serverCode,
    { cause },
  );
}

function rejectMessage(reason: number): string {
  switch (reason) {
    case 0x01:
      return '다운로드 티켓이 만료되었거나 이미 사용되었습니다';
    case 0x02:
      return '이 터미널에 이미 다른 데이터 연결이 있습니다';
    case 0x03:
      return '이 터미널의 다운로드 스트림을 열 수 없습니다';
    case 0x05:
      return '데이터 핸드셰이크가 거절되었습니다';
    case 0x06:
      return '서버가 다운로드 스트림을 열지 못했습니다';
    case 0x07:
      return '티켓이 다른 하위 프로토콜용입니다';
    default:
      return `데이터 연결이 거절되었습니다 (사유 0x${reason.toString(16)})`;
  }
}

function formatMiB(bytes: number): string {
  const mib = bytes / (1024 * 1024);
  return `${Number.isInteger(mib) ? mib : mib.toFixed(1)} MB`;
}
