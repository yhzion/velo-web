//! Files from the browser to a terminal's machine. `com.superlogical.terminal.upload_begin`
//! reserves one file and answers with a ticket; a `rex.data.bytes.v1` data stream then carries
//! HELLO, the 32-byte welcome, the bytes in 32 KiB chunks, an empty frame as EOF, and a normal
//! close once the server has committed the file. The server types the committed file's path
//! into the terminal, followed by a space; several files sent with `batch`, `index` and `count`
//! get their paths typed together, in index order, once the last one arrives. This module never
//! writes a path or an Enter itself: that typing is the paste contract both clipboard paste and
//! a drop rely on.
//!
//! The contract matches Velo for Android: at most 8 MiB per file, the first clipboard file is
//! the one pasted, any file type is accepted (including `text/*`), and a file without a usable
//! name becomes `clipboard-yyyyMMdd-HHmmss.<ext>`. An upload is never retried automatically: a
//! lost close after EOF leaves the outcome unknown.

/** The most one upload may carry, as Velo for Android's clipboard paste and Compose allow. */
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

/** The control method that reserves a file and returns its stream ticket. */
export const UPLOAD_BEGIN_METHOD = 'com.superlogical.terminal.upload_begin';

/** The data stream's subprotocol. */
export const UPLOAD_SUBPROTOCOL = 'rex.data.bytes.v1';

/** Keeps one masked WebSocket send buffer reusable, as Velo's native client does. */
export const UPLOAD_CHUNK_BYTES = 32 * 1024;

/** The control connection an upload asks. `RexControl` satisfies this. */
export interface UploadControl {
  request<T = unknown>(method: string, payload?: Record<string, unknown>): Promise<T>;
  /** The server's data socket URL, `wss://…/api/data`. */
  readonly dataUrl: string;
}

/** Opens the data WebSocket. Inject one to test the stream without a server. */
export type UploadSocketFactory = (url: string, protocols: readonly string[]) => WebSocket;

/** The bytes to upload: a `File`/`Blob` (clipboard, drop, picker) or memory. */
export type UploadDataSource = Blob | Uint8Array | ArrayBuffer;

/** One file to send. `name` is the basename the server reserves. */
export interface UploadFile {
  name: string;
  data: UploadDataSource;
}

/** A file the server committed. The path itself is known only to the server, which typed it. */
export interface UploadedFile {
  name: string;
  size: number;
}

export interface UploadProgress {
  /** Zero-based position of the file in this call. */
  index: number;
  /** How many files this call sends; the server's `count` when a batch is used. */
  count: number;
  name: string;
  /** Bytes of this file handed to the socket so far. */
  sent: number;
  /** This file's size. */
  size: number;
  /** Bytes of every file handed to the socket so far. */
  totalSent: number;
  /** Every file in this call, summed. */
  totalBytes: number;
  /** `totalSent` over `totalBytes`, 0 to 1; 1 for an empty selection. */
  ratio: number;
}

export interface UploadCallbacks {
  /** Fires at 0 for each file and after every chunk. */
  onProgress?(progress: UploadProgress): void;
  /** The upload was stopped; the result resolves `canceled`. Fires once. */
  onCancel?(): void;
  /** One file was committed, in send order. */
  onFile?(file: UploadedFile, index: number): void;
  /** The upload failed; the result promise rejects with the same error. */
  onError?(error: UploadError): void;
}

export interface UploadOptions {
  control: UploadControl;
  /** Defaults to `new WebSocket(url, protocols)`. */
  socketFactory?: UploadSocketFactory;
  sessionId: string;
  blockId: string;
  /** One file is sent on its own; several are one batch. */
  files: readonly UploadFile[];
  callbacks?: UploadCallbacks;
  /** How long the server may take to close after EOF. Default 60 s. */
  closeTimeoutMs?: number;
}

export type UploadOutcome =
  | { state: 'done'; files: UploadedFile[] }
  /** `files` are the ones the server committed before the cancel. */
  | { state: 'canceled'; files: UploadedFile[] };

export interface UploadHandle {
  /** Stop sending: the stream closes without EOF and the result resolves `canceled`. Idempotent. */
  cancel(): void;
  /** Resolves when every file committed or the upload was canceled; rejects with `UploadError`. */
  readonly result: Promise<UploadOutcome>;
}

export type UploadErrorCode =
  | 'no_files'
  | 'too_large'
  | 'invalid_name'
  | 'request'
  | 'refused'
  | 'ticket'
  | 'handshake'
  | 'unexpected'
  | 'socket'
  | 'incomplete'
  | 'unconfirmed'
  | 'expired'
  | 'read';

export interface UploadErrorDetail {
  /** The file being sent when it failed. */
  fileName?: string;
  fileIndex?: number;
  /** The control API's own code, when a request was refused. */
  serverCode?: string | null;
  cause?: unknown;
}

export class UploadError extends Error {
  constructor(
    readonly code: UploadErrorCode,
    message: string,
    readonly fileName: string | null = null,
    readonly fileIndex: number | null = null,
    readonly serverCode: string | null = null,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'UploadError';
  }

  /** The server refused the upload itself (a policy or permission failure), not the stream. */
  get refused(): boolean {
    return this.code === 'refused';
  }
}

const HELLO = 0x01;
const WELCOME = 0x81;
const REJECT = 0x82;
const TICKET_BYTES = 16;
const WELCOME_BYTES = 32;
const DEFAULT_CLOSE_TIMEOUT_MS = 60_000;
const OPEN_TIMEOUT_MS = 30_000;
const RELEASE_TIMEOUT_MS = 10_000;
const DRAIN_BYTES = UPLOAD_CHUNK_BYTES * 8;
const MAX_NAME_CHARS = 120;

const defaultSocketFactory: UploadSocketFactory = (url, protocols) =>
  new WebSocket(url, [...protocols]);

/** Send every file in `options.files`; progress and cancel through the returned handle. */
export function uploadFiles(options: UploadOptions): UploadHandle {
  const run = new UploadRun(options);
  return { cancel: () => run.cancel(), result: run.start() };
}

/** A name the server may reserve: the last path element, no controls, bounded with its extension kept. */
export function uploadName(name: string | null | undefined): string {
  const base = (name ?? '').split(/[/\\]/).pop() ?? '';
  const cleaned = base.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (cleaned === '' || cleaned === '.' || cleaned === '..') return '';
  if (cleaned.length <= MAX_NAME_CHARS) return cleaned;
  const dot = cleaned.lastIndexOf('.');
  const extension = dot > 0 ? cleaned.slice(dot + 1) : '';
  if (extension === '' || extension.length >= 16) return cleaned.slice(0, MAX_NAME_CHARS);
  return `${cleaned.slice(0, MAX_NAME_CHARS - extension.length - 1)}.${extension}`;
}

const MIME_EXTENSIONS: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'image/svg+xml': 'svg',
  'image/tiff': 'tif',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/avif': 'avif',
  'text/plain': 'txt',
  'text/markdown': 'md',
  'text/csv': 'csv',
  'application/json': 'json',
  'application/pdf': 'pdf',
  'application/zip': 'zip',
};

/** The extension for a MIME type, or `''` when it maps to none (Android's clipboard naming). */
export function extensionForMime(mime: string | null | undefined): string {
  const type = (mime ?? '').split(';')[0].trim().toLowerCase();
  return MIME_EXTENSIONS[type] ?? '';
}

/** `clipboard-yyyyMMdd-HHmmss.<ext>` in local time, as Velo for Android names a nameless paste. */
export function clipboardFileName(mime: string | null | undefined, now: Date = new Date()): string {
  const pad = (value: number): string => String(value).padStart(2, '0');
  const stamp =
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const extension = extensionForMime(mime);
  return `clipboard-${stamp}${extension ? `.${extension}` : ''}`;
}

/** The provider's usable display name, or the clipboard fallback name. */
export function pasteFileName(
  name: string | null | undefined,
  mime: string | null | undefined,
  now: Date = new Date(),
): string {
  return uploadName(name) || clipboardFileName(mime, now);
}

/**
 * The file a paste sends, following Velo for Android: text in the clipboard wins and is left to
 * the text paste path; otherwise the first file item is the upload, whatever its type.
 */
export function fileFromPaste(
  data: DataTransfer | null | undefined,
  now: Date = new Date(),
): UploadFile | null {
  if (!data) return null;
  let text = '';
  try {
    text = data.getData('text/plain');
  } catch {
    // A protected drag has no readable data; a paste does.
  }
  if (text !== '') return null;
  const items = data.items ? Array.from(data.items) : [];
  for (const item of items) {
    if (item.kind !== 'file') continue;
    const file = item.getAsFile();
    if (file) return { name: pasteFileName(file.name, file.type, now), data: file };
  }
  const file = data.files && data.files.length > 0 ? data.files[0] : null;
  return file ? { name: pasteFileName(file.name, file.type, now), data: file } : null;
}

/**
 * The file in an asynchronously read clipboard item. The async Clipboard API does not say
 * whether a `text/plain` entry is text or a text file, so an item that carries text is left to
 * the text path; every other first type (images included) becomes the upload.
 */
export async function fileFromClipboardItem(
  item: ClipboardItem,
  now: Date = new Date(),
): Promise<UploadFile | null> {
  const types = item.types ? Array.from(item.types) : [];
  if (types.length === 0) return null;
  if (types.includes('text/plain') || types.includes('text/html')) return null;
  const type = types.find((mime) => mime.startsWith('image/')) ?? types[0];
  const blob = await item.getType(type);
  if (blob.size > MAX_UPLOAD_BYTES) {
    throw new UploadError(
      'too_large',
      `파일이 붙여넣을 수 있는 크기(${formatMiB(MAX_UPLOAD_BYTES)})를 넘습니다`,
      pasteFileName(blob instanceof File ? blob.name : undefined, blob.type || type, now),
    );
  }
  const name = blob instanceof File ? blob.name : undefined;
  return { name: pasteFileName(name, blob.type || type, now), data: blob };
}

/** Files from a picker or drop, each named the way the browser named it (fallback if nameless). */
export function uploadsFromFiles(
  files: FileList | readonly File[] | null | undefined,
  now: Date = new Date(),
): UploadFile[] {
  if (!files) return [];
  return Array.from(files, (file) => ({ name: pasteFileName(file.name, file.type, now), data: file }));
}

interface SourceReader {
  size: number;
  chunk(offset: number, length: number): Promise<Uint8Array<ArrayBuffer>>;
}

interface UploadBeginResult {
  ticket?: string;
  expires_in_ms?: number;
}

class UploadRun {
  private readonly control: UploadControl;
  private readonly socketFactory: UploadSocketFactory;
  private readonly callbacks: UploadCallbacks;
  private readonly closeTimeoutMs: number;

  private resolveResult: ((outcome: UploadOutcome) => void) | null = null;
  private rejectResult: ((error: UploadError) => void) | null = null;
  private settled = false;

  private ws: WebSocket | null = null;
  private welcomed = false;
  private eofSent = false;
  private committed: UploadedFile[] = [];
  private sentBefore = 0;
  private totalBytes = 0;
  private handshakeTimer = 0;
  private closeTimer = 0;
  /** The open stream promise's resolve, so a cancel ends it without waiting for a close. */
  private finishStream: (() => void) | null = null;

  constructor(private readonly options: UploadOptions) {
    this.control = options.control;
    this.socketFactory = options.socketFactory ?? defaultSocketFactory;
    this.callbacks = options.callbacks ?? {};
    this.closeTimeoutMs = Math.max(1_000, options.closeTimeoutMs ?? DEFAULT_CLOSE_TIMEOUT_MS);
  }

  start(): Promise<UploadOutcome> {
    const result = new Promise<UploadOutcome>((resolve, reject) => {
      this.resolveResult = resolve;
      this.rejectResult = reject;
    });
    void this.run();
    return result;
  }

  cancel(): void {
    if (this.settled) return;
    const finish = this.finishStream;
    this.finishStream = null;
    this.settle();
    this.closeSocket('canceled');
    finish?.();
    this.notify(() => this.callbacks.onCancel?.());
    this.resolveResult?.({ state: 'canceled', files: [...this.committed] });
  }

  private async run(): Promise<void> {
    const files = this.options.files;
    if (files.length === 0) {
      this.fail(new UploadError('no_files', '보낼 파일이 없습니다'));
      return;
    }
    const sources: SourceReader[] = [];
    let total = 0;
    for (const file of files) {
      const name = uploadName(file.name);
      if (!name) {
        this.fail(new UploadError('invalid_name', '파일 이름이 올바르지 않습니다', file.name));
        return;
      }
      const source = sourceReaderOf(file);
      if (source.size > MAX_UPLOAD_BYTES) {
        this.fail(
          new UploadError(
            'too_large',
            `파일이 보낼 수 있는 크기(${formatMiB(MAX_UPLOAD_BYTES)})를 넘습니다`,
            name,
          ),
        );
        return;
      }
      sources.push(source);
      total += source.size;
    }
    this.totalBytes = total;
    // One file is typed by the server on arrival; several are one batch and are typed together,
    // in index order, once the last arrives (the server's upload_begin contract).
    const batch = files.length > 1 ? `batch:${newUuid()}` : null;
    for (let index = 0; index < files.length; index++) {
      if (this.settled) return;
      const source = sources[index];
      const name = uploadName(files[index].name);
      this.reportProgress(index, name, 0, source.size);
      let begin: UploadBeginResult;
      try {
        begin = await this.control.request<UploadBeginResult>(UPLOAD_BEGIN_METHOD, {
          session_id: this.options.sessionId,
          block_id: this.options.blockId,
          args: {
            ref: `upload:${newUuid()}`,
            name,
            size: source.size,
            ...(batch ? { batch, index, count: files.length } : {}),
          },
        });
      } catch (cause) {
        if (this.settled) return;
        this.fail(requestError(cause, name, index));
        return;
      }
      if (this.settled) {
        // Canceled while the server was reserving the file: let the reservation go.
        if (begin.ticket) void this.release(begin.ticket);
        return;
      }
      if (!begin.ticket) {
        this.fail(new UploadError('refused', '서버가 업로드 티켓을 주지 않았습니다', name, index));
        return;
      }
      try {
        await this.stream(begin.ticket, begin.expires_in_ms, source, index, name);
      } catch (cause) {
        if (this.settled) return;
        const error = cause instanceof UploadError ? cause : new UploadError('read', String(cause), name, index, null, { cause });
        this.fail(error);
        return;
      }
      if (this.settled) return;
      const uploaded: UploadedFile = { name, size: source.size };
      this.committed.push(uploaded);
      this.sentBefore += source.size;
      this.notify(() => this.callbacks.onFile?.(uploaded, index));
    }
    if (this.settled) return;
    this.settle();
    this.resolveResult?.({ state: 'done', files: [...this.committed] });
  }

  private stream(
    ticket: string,
    expiresInMs: number | undefined,
    source: SourceReader,
    index: number,
    name: string,
  ): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      let done = false;
      const succeed = (): void => {
        if (done) return;
        done = true;
        this.finishStream = null;
        window.clearTimeout(this.handshakeTimer);
        window.clearTimeout(this.closeTimer);
        this.handshakeTimer = 0;
        this.closeTimer = 0;
        resolve();
      };
      const fail = (error: UploadError): void => {
        if (done) return;
        done = true;
        this.finishStream = null;
        window.clearTimeout(this.handshakeTimer);
        window.clearTimeout(this.closeTimer);
        this.handshakeTimer = 0;
        this.closeTimer = 0;
        this.closeSocket('failed');
        reject(error);
      };
      this.finishStream = succeed;
      this.welcomed = false;
      this.eofSent = false;

      let hello: Uint8Array<ArrayBuffer>;
      try {
        hello = helloFor(ticket);
      } catch (cause) {
        fail(new UploadError('ticket', '업로드 티켓을 해석할 수 없습니다', name, index, null, { cause }));
        return;
      }
      let ws: WebSocket;
      try {
        ws = this.socketFactory(this.control.dataUrl, [UPLOAD_SUBPROTOCOL]);
      } catch (cause) {
        fail(new UploadError('socket', '데이터 연결을 열 수 없습니다', name, index, null, { cause }));
        return;
      }
      this.ws = ws;
      ws.binaryType = 'arraybuffer';
      this.handshakeTimer = window.setTimeout(() => {
        fail(new UploadError('expired', '업로드 티켓이 만료되었습니다', name, index));
      }, Math.max(1_000, expiresInMs ?? OPEN_TIMEOUT_MS));

      ws.addEventListener('open', () => {
        if (done) return;
        try {
          ws.send(hello);
        } catch (cause) {
          fail(new UploadError('socket', '데이터 핸드셰이크를 보내지 못했습니다', name, index, null, { cause }));
        }
      });
      ws.addEventListener('message', (event) => {
        if (done) return;
        if (typeof event.data === 'string') {
          fail(new UploadError('handshake', '데이터 스트림이 텍스트를 보냈습니다', name, index));
          return;
        }
        const bytes = new Uint8Array(event.data as ArrayBuffer);
        if (!this.welcomed) {
          if (bytes.length < 2) {
            fail(new UploadError('handshake', '데이터 핸드셰이크 응답이 잘렸습니다', name, index));
            return;
          }
          if (bytes[0] === REJECT) {
            fail(new UploadError('ticket', rejectMessage(bytes[1]), name, index));
            return;
          }
          if (bytes[0] !== WELCOME || bytes.length < WELCOME_BYTES) {
            fail(new UploadError('handshake', '알 수 없는 데이터 핸드셰이크 응답입니다', name, index));
            return;
          }
          const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
          if (view.getBigUint64(24, true) === 0n) {
            fail(new UploadError('handshake', '데이터 핸드셰이크 응답에 채널 번호가 없습니다', name, index));
            return;
          }
          if (bytes.length > WELCOME_BYTES) {
            fail(new UploadError('unexpected', '업로드가 시작되기 전에 데이터가 더 왔습니다', name, index));
            return;
          }
          this.welcomed = true;
          window.clearTimeout(this.handshakeTimer);
          this.handshakeTimer = 0;
          void this.transfer(ws, source, index, name, fail);
          return;
        }
        fail(new UploadError('unexpected', '업로드가 시작된 뒤 서버가 추가 데이터를 보냈습니다', name, index));
      });
      ws.addEventListener('close', (event) => {
        if (done) return;
        if (this.settled) {
          succeed();
          return;
        }
        if (!this.welcomed) {
          fail(
            new UploadError(
              'incomplete',
              `데이터 연결이 닫혔습니다 (${event.code}${event.reason ? `: ${event.reason}` : ''})`,
              name,
              index,
            ),
          );
          return;
        }
        if (this.eofSent && event.code === 1000) {
          succeed();
          return;
        }
        if (this.eofSent) {
          fail(new UploadError('unconfirmed', '파일은 보냈지만 서버가 완료를 확인하지 않았습니다', name, index));
          return;
        }
        fail(
          new UploadError(
            'incomplete',
            `파일이 완전히 가기 전에 데이터 연결이 끊겼습니다 (${event.code}${event.reason ? `: ${event.reason}` : ''})`,
            name,
            index,
          ),
        );
      });
      ws.addEventListener('error', () => {
        // The browser follows an error with a close, which reports the reason.
      });
    });
  }

  private async transfer(
    ws: WebSocket,
    source: SourceReader,
    index: number,
    name: string,
    fail: (error: UploadError) => void,
  ): Promise<void> {
    try {
      let offset = 0;
      while (offset < source.size) {
        if (this.settled) return;
        const length = Math.min(UPLOAD_CHUNK_BYTES, source.size - offset);
        const chunk = await source.chunk(offset, length);
        if (this.settled) return;
        if (ws.readyState !== WebSocket.OPEN) {
          throw new UploadError('socket', '업로드 중 데이터 연결이 닫혔습니다', name, index);
        }
        ws.send(chunk);
        offset += chunk.byteLength;
        this.reportProgress(index, name, offset, source.size);
        await this.drain(ws, name, index);
      }
      if (this.settled) return;
      // The empty frame is the commit: the server types the path once it has the whole file.
      ws.send(new Uint8Array(0));
      this.eofSent = true;
      this.closeTimer = window.setTimeout(() => {
        fail(new UploadError('unconfirmed', '파일은 보냈지만 서버가 완료를 확인하지 않았습니다', name, index));
      }, this.closeTimeoutMs);
    } catch (cause) {
      if (this.settled) return;
      fail(
        cause instanceof UploadError
          ? cause
          : new UploadError('read', '파일을 읽지 못했습니다', name, index, null, { cause }),
      );
    }
  }

  /** Wait while the socket holds too much queued output, so a large file does not balloon memory. */
  private async drain(ws: WebSocket, name: string, index: number): Promise<void> {
    while (!this.settled && ws.readyState === WebSocket.OPEN && ws.bufferedAmount > DRAIN_BYTES) {
      await new Promise<void>((resolve) => window.setTimeout(resolve, 4));
    }
    if (!this.settled && ws.readyState !== WebSocket.OPEN) {
      throw new UploadError('socket', '업로드 중 데이터 연결이 닫혔습니다', name, index);
    }
  }

  private reportProgress(index: number, name: string, sent: number, size: number): void {
    const totalSent = this.sentBefore + sent;
    const ratio = this.totalBytes > 0 ? Math.min(totalSent / this.totalBytes, 1) : 1;
    const progress: UploadProgress = {
      index,
      count: this.options.files.length,
      name,
      sent,
      size,
      totalSent,
      totalBytes: this.totalBytes,
      ratio,
    };
    this.notify(() => this.callbacks.onProgress?.(progress));
  }

  private fail(error: UploadError): void {
    if (this.settled) return;
    this.settle();
    this.closeSocket('failed');
    this.notify(() => this.callbacks.onError?.(error));
    this.rejectResult?.(error);
  }

  private settle(): void {
    this.settled = true;
    window.clearTimeout(this.handshakeTimer);
    window.clearTimeout(this.closeTimer);
    this.handshakeTimer = 0;
    this.closeTimer = 0;
  }

  private closeSocket(reason: string): void {
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    try {
      // No EOF was sent, so the server drops the reservation instead of committing a partial file.
      ws.close(1000, reason);
    } catch {
      // A socket still connecting refuses some closes; the server expires the ticket on its own.
    }
  }

  /** Greet a ticket only to close it, so a canceled reservation is let go now. */
  private async release(ticket: string): Promise<void> {
    let hello: Uint8Array<ArrayBuffer>;
    try {
      hello = helloFor(ticket);
    } catch {
      return;
    }
    let ws: WebSocket;
    try {
      ws = this.socketFactory(this.control.dataUrl, [UPLOAD_SUBPROTOCOL]);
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
      ws.addEventListener('message', finish);
      ws.addEventListener('close', finish);
      ws.addEventListener('error', finish);
    });
  }

  private notify(run: () => void): void {
    try {
      run();
    } catch {
      // A view's failure must not end the upload.
    }
  }
}

function sourceReaderOf(file: UploadFile): SourceReader {
  const data = file.data;
  if (data instanceof Blob) {
    return {
      size: data.size,
      chunk: async (offset, length) =>
        new Uint8Array(await data.slice(offset, offset + length).arrayBuffer()),
    };
  }
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  return {
    size: bytes.byteLength,
    chunk: async (offset, length) =>
      bytes.subarray(offset, offset + length) as Uint8Array<ArrayBuffer>,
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

function requestError(cause: unknown, name: string, index: number): UploadError {
  let serverCode: string | null = null;
  if (typeof cause === 'object' && cause !== null && 'code' in cause && typeof cause.code === 'string') {
    serverCode = cause.code;
  }
  if (serverCode === 'permission_denied' || serverCode === 'forbidden' || serverCode === 'denied') {
    return new UploadError(
      'refused',
      '이 터미널에 파일을 보낼 권한이 없습니다',
      name,
      index,
      serverCode,
      { cause },
    );
  }
  const message = cause instanceof Error ? cause.message : String(cause);
  return new UploadError(
    'request',
    `업로드를 시작하지 못했습니다: ${message}`,
    name,
    index,
    serverCode,
    { cause },
  );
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

function formatMiB(bytes: number): string {
  const mib = bytes / (1024 * 1024);
  return `${Number.isInteger(mib) ? mib : mib.toFixed(1)} MB`;
}
