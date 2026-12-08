//! The Rex control WebSocket: one hello, then requests and events. Every message is one
//! JSON object in one text frame (rex.control.v1).

import {
  API_REVISION,
  CONTROL_SUBPROTOCOL,
  type EventPayload,
  type ResponseError,
  type Welcome,
} from './types';

export class RexError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'RexError';
  }
}

interface Pending {
  resolve(value: unknown): void;
  reject(error: Error): void;
  timer: number;
}

export interface ControlOptions {
  /** Client name shown to people on the server. */
  name: string;
  version: string;
  /** The reconnect token this client kept from its last welcome. */
  reconnectToken?: string;
  label?: string;
}

/** What a locator turns into: the WebSocket URL and the subprotocols to offer. */
export function locatorToControl(address: string): { url: string; protocols: string[] } {
  const trimmed = address.trim();
  if (trimmed === '') throw new Error('서버 주소를 입력하세요');
  let raw = trimmed;
  if (!/^[a-z]+:\/\//i.test(raw)) raw = `https://${raw}`;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`주소를 해석할 수 없습니다: ${address}`);
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:' && url.protocol !== 'wss:' && url.protocol !== 'ws:') {
    throw new Error('http(s):// 또는 ws(s):// 주소만 사용할 수 있습니다');
  }
  const secure = url.protocol === 'https:' || url.protocol === 'wss:';
  const account = url.username ? decodeURIComponent(url.username) : '';
  url.username = '';
  url.password = '';
  url.protocol = secure ? 'wss:' : 'ws:';
  if (url.pathname === '' || url.pathname === '/') url.pathname = '/api/control';
  const protocols = [CONTROL_SUBPROTOCOL];
  if (account) {
    if (!/^[A-Za-z0-9._-]+$/.test(account) || account.startsWith('-')) throw new Error('계정 이름이 올바르지 않습니다');
    protocols.push(`rex.as.${account}`);
  }
  return { url: url.toString(), protocols };
}

/** The same server address as an http(s) origin, for the data socket. */
export function controlUrlToData(controlUrl: string): string {
  const url = new URL(controlUrl);
  url.pathname = '/api/data';
  return url.toString();
}

const WELCOME_TIMEOUT_MS = 6000;
const REQUEST_TIMEOUT_MS = 30_000;

export class RexControl {
  private ws: WebSocket | null = null;
  private nextId = 0;
  private pending = new Map<string, Pending>();
  private welcomeResolve: ((welcome: Welcome) => void) | null = null;
  private welcomeReject: ((error: Error) => void) | null = null;
  private welcomeTimer = 0;
  private closedByUs = false;

  clientId = '';
  reconnectToken: string | undefined;
  negotiatedRevision = 0;

  onEvent: ((event: EventPayload) => void) | null = null;
  onClose: ((reason: string) => void) | null = null;

  readonly dataUrl: string;
  private readonly protocols: string[];

  constructor(
    readonly address: string,
    controlUrl: string,
    protocols: string[],
  ) {
    this.dataUrl = controlUrlToData(controlUrl);
    this.protocols = protocols;
    this.controlUrl = controlUrl;
  }

  private readonly controlUrl: string;

  connect(options: ControlOptions): Promise<Welcome> {
    return new Promise((resolve, reject) => {
      this.welcomeResolve = resolve;
      this.welcomeReject = reject;
      this.welcomeTimer = window.setTimeout(() => {
        this.welcomeReject?.(new Error('서버가 6초 안에 welcome을 보내지 않았습니다'));
        this.close('welcome timeout');
      }, WELCOME_TIMEOUT_MS);

      const ws = new WebSocket(this.controlUrl, this.protocols);
      this.ws = ws;
      ws.addEventListener('open', () => {
        if (ws.protocol !== CONTROL_SUBPROTOCOL) {
          this.welcomeReject?.(new Error(`서버가 ${ws.protocol || '(없음)'} 하위 프로토콜을 골랐습니다`));
          this.close('wrong subprotocol');
          return;
        }
        const hello: Record<string, unknown> = {
          type: 'hello',
          api_revision: API_REVISION,
          client: {
            kind: 'app',
            platform: 'web',
            name: options.name,
            version: options.version,
            ...(options.label ? { label: options.label } : {}),
          },
        };
        if (options.reconnectToken) hello.reconnect_token = options.reconnectToken;
        ws.send(JSON.stringify(hello));
      });
      ws.addEventListener('message', (event) => this.receive(event));
      ws.addEventListener('close', (event) => {
        const reason = event.reason || `closed (${event.code})`;
        window.clearTimeout(this.welcomeTimer);
        this.welcomeReject?.(new Error(`연결이 닫혔습니다: ${reason}`));
        this.welcomeReject = null;
        this.welcomeResolve = null;
        for (const [id, entry] of this.pending) {
          window.clearTimeout(entry.timer);
          entry.reject(new Error(`연결이 닫혔습니다: ${reason}`));
          this.pending.delete(id);
        }
        if (!this.closedByUs) this.onClose?.(reason);
      });
      ws.addEventListener('error', () => {
        this.welcomeReject?.(new Error('WebSocket 연결에 실패했습니다'));
      });
    });
  }

  private receive(event: MessageEvent): void {
    if (typeof event.data !== 'string') return;
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(event.data) as Record<string, unknown>;
    } catch {
      return;
    }
    switch (message.type) {
      case 'welcome':
        this.acceptWelcome(message as unknown as Welcome);
        return;
      case 'response':
        this.acceptResponse(message);
        return;
      case 'event':
        this.onEvent?.(message.payload as EventPayload);
        return;
      default:
        return;
    }
  }

  private acceptWelcome(welcome: Welcome): void {
    window.clearTimeout(this.welcomeTimer);
    if (welcome.protocol !== CONTROL_SUBPROTOCOL) {
      this.welcomeReject?.(new Error(`서버가 ${String(welcome.protocol)} 프로토콜을 골랐습니다`));
      this.close('wrong protocol');
      return;
    }
    this.clientId = welcome.client?.id ?? '';
    if (welcome.client?.reconnect_token) this.reconnectToken = welcome.client.reconnect_token;
    this.negotiatedRevision = welcome.api_revision ?? 0;
    const resolve = this.welcomeResolve;
    this.welcomeResolve = null;
    this.welcomeReject = null;
    resolve?.(welcome);
  }

  private acceptResponse(message: Record<string, unknown>): void {
    const id = String(message.id ?? '');
    const entry = this.pending.get(id);
    if (!entry) return;
    this.pending.delete(id);
    window.clearTimeout(entry.timer);
    if (message.error) {
      const error = message.error as ResponseError;
      entry.reject(new RexError(error.code, error.message, error.status));
    } else {
      entry.resolve(message.payload);
    }
  }

  request<T = unknown>(method: string, payload?: Record<string, unknown>): Promise<T> {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error('서버에 연결되어 있지 않습니다'));
    }
    const id = String(++this.nextId);
    return new Promise<T>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${method} 응답이 30초 안에 오지 않았습니다`));
      }, REQUEST_TIMEOUT_MS);
      this.pending.set(id, {
        resolve: resolve as (value: unknown) => void,
        reject,
        timer,
      });
      ws.send(JSON.stringify({ type: 'request', id, method, payload }));
    });
  }

  close(reason = 'client closed'): void {
    this.closedByUs = true;
    this.ws?.close(1000, reason);
    this.ws = null;
  }
}
