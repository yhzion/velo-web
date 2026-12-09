//! The connect form's address grammar, split out as one pure function so the form, the
//! Remote bookmarks and (later) the client can name a server the same way.
//!
//! Rex reaches a server over four shapes. A browser can open the first one directly; the
//! others name what the tailnet relay (parity row 3/4) has to bridge for us:
//!
//! | Input | kind | Structured fields |
//! | --- | --- | --- |
//! | `rex.tailnet.ts.net` | web | https default → `wss://rex.tailnet.ts.net/api/control`, port 443 |
//! | `http://127.0.0.1:47311` | web | `ws://127.0.0.1:47311/api/control`, explicitPort 47311 |
//! | `wss://rex.tailnet.ts.net/` | web | empty path becomes `/api/control`, port 443 |
//! | `alice@rex.tailnet.ts.net:8443` | web | account `alice` (protocol `rex.as.alice`), port 8443 |
//! | `https://alice@rex.tailnet.ts.net` | web | account `alice`, port 443 |
//! | `ssh://dev@air.local:2222` | ssh | account `dev`, port 2222 |
//! | `ssh://air.local` | ssh | port 22, explicitPort null |
//! | `unix:///run/rex.sock` | unix | socketPath `/run/rex.sock` |
//! | `relay://gw.tailnet.ts.net:8787/ssh/dev@air.local:2222` | relay | relay host/port, ssh target |
//! | `relay://relaybox/unix//run/rex.sock` | relay | relay host, unix target `/run/rex.sock` |
//!
//! Every rejection is a Korean sentence the form can show verbatim:
//!
//! | Input | code | Message |
//! | --- | --- | --- |
//! | `   ` | empty | 서버 주소를 입력하세요 |
//! | `ftp://host` | unsupported-scheme | 지원하지 않는 주소 형식입니다: ftp:// … |
//! | `ssh://host/repo` | invalid-path | ssh 주소에는 경로를 붙일 수 없습니다 … |
//! | `unix://host/sock` | invalid-socket | 유닉스 주소에는 호스트를 넣을 수 없습니다 … |
//! | `relay://host/` | invalid-target | 릴레이 대상이 없습니다 … |
//! | `https://a:b@host` | password-not-allowed | 주소에 비밀번호를 넣을 수 없습니다 … |
//!
//! The web lane delegates to `locatorToControl` and `controlUrlToData` in `control.ts`:
//! those two stay the one place that decides the control/data URLs and subprotocols, so
//! this module cannot drift from the socket the client actually opens. `control.ts` is
//! not modified by this leaf; an integration issue may later turn its parser into a
//! re-export.

import { controlUrlToData, locatorToControl } from './control';

const SCHEMES = ['http', 'https', 'ws', 'wss', 'ssh', 'unix', 'relay'] as const;

/** Every transport spelling the parser accepts in front of `://`. */
export type AddressScheme = (typeof SCHEMES)[number];

/** The spellings that carry the Rex WebSocket control connection. */
export type WebScheme = 'http' | 'https' | 'ws' | 'wss';

/** What a `relay://` address may bridge. */
export type RelayTargetKind = 'ssh' | 'unix';

const SCHEME_PATTERN = /^([A-Za-z][A-Za-z0-9+.-]*):\/\//;
const ACCOUNT_PROTOCOL_PREFIX = 'rex.as.';
const SSH_DEFAULT_PORT = 22;

export type AddressErrorCode =
  | 'empty'
  | 'unsupported-scheme'
  | 'malformed'
  | 'password-not-allowed'
  | 'invalid-account'
  | 'invalid-port'
  | 'missing-host'
  | 'invalid-path'
  | 'invalid-socket'
  | 'missing-socket'
  | 'invalid-target'
  | 'missing-target';

/** A rejection the connect form can show as-is. */
export interface AddressError {
  code: AddressErrorCode;
  message: string;
}

export interface AddressSuccess<T> {
  ok: true;
  address: T;
}

export interface AddressFailure {
  ok: false;
  error: AddressError;
}

export type AddressResult<T> = AddressSuccess<T> | AddressFailure;

export interface WebAddress {
  kind: 'web';
  scheme: WebScheme;
  /** True when the socket uses TLS (https or wss input). */
  secure: boolean;
  host: string;
  /** The port written in the address, or null when the form's default applies. */
  explicitPort: number | null;
  /** The port the socket dials (explicit port or the scheme's default). */
  port: number;
  /** The `rex.as.<account>` subprotocol account, when the address carried one. */
  account: string | null;
  /** The normalized control path, `/api/control` unless the address named another. */
  path: string;
  controlUrl: string;
  dataUrl: string;
  protocols: string[];
}

export interface SshAddress {
  kind: 'ssh';
  scheme: 'ssh';
  host: string;
  /** The port written in the address, or null when 22 applies. */
  explicitPort: number | null;
  port: number;
  /** The SSH login, decoded from the userinfo part. */
  account: string | null;
}

export interface UnixAddress {
  kind: 'unix';
  scheme: 'unix';
  /** Absolute socket path, e.g. `/run/rex.sock`. */
  socketPath: string;
}

export interface RelayEndpoint {
  host: string;
  /** The port written in the address, or null when the relay's own default applies. */
  explicitPort: number | null;
  /** Relay login or token from the userinfo part. */
  account: string | null;
}

export interface RelayAddress {
  kind: 'relay';
  scheme: 'relay';
  relay: RelayEndpoint;
  target: SshAddress | UnixAddress;
}

/** A parsed address, discriminated by `kind`. */
export type ParsedAddress = WebAddress | SshAddress | UnixAddress | RelayAddress;

export type AddressParseResult = AddressResult<ParsedAddress>;

function assertNever(value: never): never {
  throw new Error(`처리하지 못한 주소 형식: ${String(value)}`);
}

function fail(code: AddressErrorCode, message: string): AddressFailure {
  return { ok: false, error: { code, message } };
}

function success<T>(address: T): AddressSuccess<T> {
  return { ok: true, address };
}

function failure(input: string): AddressFailure {
  return fail('malformed', `주소를 해석할 수 없습니다: ${input.trim()}`);
}

function isAddressScheme(value: string): value is AddressScheme {
  return (SCHEMES as readonly string[]).includes(value);
}

function isRelayTargetKind(value: string): value is RelayTargetKind {
  return value === 'ssh' || value === 'unix';
}

interface PortScan {
  /** True when the authority wrote a colon and a non-empty port. */
  explicit: boolean;
  /** The numeric port, or null when the text is not all digits. */
  value: number | null;
  /** The port text, for the error message. */
  text: string;
}

/** The authority part of a URL-like string, before the path, query or fragment. */
function authorityOf(raw: string): string {
  const marker = raw.indexOf('://');
  const rest = marker === -1 ? raw : raw.slice(marker + 3);
  const end = rest.search(/[/?#]/);
  return end === -1 ? rest : rest.slice(0, end);
}

/**
 * Read the port from the authority textually, because `URL` elides a default port:
 * `wss://host:443` reports `port === ''`, but the operator did write 443.
 */
function scanPort(raw: string): PortScan {
  const authority = authorityOf(raw);
  const hostPort = authority.includes('@')
    ? authority.slice(authority.lastIndexOf('@') + 1)
    : authority;
  const bracket = hostPort.startsWith('[') ? hostPort.indexOf(']') : -1;
  const colon = bracket === -1 ? hostPort.lastIndexOf(':') : hostPort.indexOf(':', bracket + 1);
  if (colon === -1) return { explicit: false, value: null, text: '' };
  const text = hostPort.slice(colon + 1);
  if (text === '') return { explicit: false, value: null, text: '' };
  if (!/^\d+$/.test(text)) return { explicit: true, value: null, text };
  return { explicit: true, value: Number(text), text };
}

function portProblem(scan: PortScan): AddressError | null {
  if (!scan.explicit) return null;
  if (scan.value === null) {
    return { code: 'invalid-port', message: `포트 번호가 올바르지 않습니다: ${scan.text}` };
  }
  if (scan.value < 1 || scan.value > 65535) {
    return { code: 'invalid-port', message: `포트 번호는 1~65535 사이여야 합니다: ${scan.value}` };
  }
  return null;
}

/** The percent-decoded userinfo, or null when the address has none. */
function decodeUser(encoded: string): AddressResult<string | null> {
  if (encoded === '') return success(null);
  let account: string;
  try {
    account = decodeURIComponent(encoded);
  } catch {
    return fail('malformed', '계정 이름의 퍼센트 인코딩이 올바르지 않습니다');
  }
  if (account === '' || /[\u0000-\u001f\u007f]/.test(account)) {
    return fail('invalid-account', '계정 이름이 올바르지 않습니다');
  }
  return success(account);
}

function webDefaultPort(scheme: WebScheme): number {
  switch (scheme) {
    case 'http':
    case 'ws':
      return 80;
    case 'https':
    case 'wss':
      return 443;
    default:
      return assertNever(scheme);
  }
}

function controlFailure(cause: unknown, input: string): AddressFailure {
  if (!(cause instanceof Error)) return failure(input);
  const code: AddressErrorCode = cause.message.includes('계정') ? 'invalid-account' : 'malformed';
  return { ok: false, error: { code, message: cause.message } };
}

function parseWeb(scheme: WebScheme, raw: string, input: string): AddressParseResult {
  const scan = scanPort(raw);
  const issue = portProblem(scan);
  if (issue) return { ok: false, error: issue };

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return failure(input);
  }
  if (url.password !== '') {
    return fail('password-not-allowed', '주소에 비밀번호를 넣을 수 없습니다 (계정@호스트 형식으로 입력하세요)');
  }

  let control: { url: string; protocols: string[] };
  try {
    control = locatorToControl(raw);
  } catch (cause) {
    return controlFailure(cause, input);
  }

  const accountProtocol = control.protocols.find((protocol) =>
    protocol.startsWith(ACCOUNT_PROTOCOL_PREFIX),
  );
  const explicitPort = scan.explicit ? scan.value : null;

  return success({
    kind: 'web',
    scheme,
    secure: scheme === 'https' || scheme === 'wss',
    host: url.hostname,
    explicitPort,
    port: explicitPort ?? webDefaultPort(scheme),
    account: accountProtocol ? accountProtocol.slice(ACCOUNT_PROTOCOL_PREFIX.length) : null,
    path: new URL(control.url).pathname,
    controlUrl: control.url,
    dataUrl: controlUrlToData(control.url),
    protocols: control.protocols,
  });
}

function parseSsh(raw: string, input: string): AddressResult<SshAddress> {
  const scan = scanPort(raw);
  const issue = portProblem(scan);
  if (issue) return { ok: false, error: issue };

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return failure(input);
  }
  if (url.password !== '') {
    return fail('password-not-allowed', 'ssh 주소에 비밀번호를 넣을 수 없습니다 (계정@호스트 형식으로 입력하세요)');
  }
  if (url.hostname === '') {
    return fail('missing-host', 'ssh 주소에 호스트가 없습니다 (ssh://[계정@]호스트[:포트])');
  }
  if (url.search !== '' || url.hash !== '') {
    return fail('invalid-path', 'ssh 주소에는 ? 쿼리나 # 조각을 붙일 수 없습니다');
  }
  if (url.pathname !== '' && url.pathname !== '/') {
    return fail('invalid-path', 'ssh 주소에는 경로를 붙일 수 없습니다 (ssh://[계정@]호스트[:포트])');
  }

  const account = decodeUser(url.username);
  if (!account.ok) return account;
  const explicitPort = scan.explicit ? scan.value : null;

  return success({
    kind: 'ssh',
    scheme: 'ssh',
    host: url.hostname,
    explicitPort,
    port: explicitPort ?? SSH_DEFAULT_PORT,
    account: account.address,
  });
}

function parseUnix(raw: string, input: string): AddressResult<UnixAddress> {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return failure(input);
  }
  if (url.username !== '' || url.password !== '') {
    return fail('invalid-account', '유닉스 주소에는 사용자 정보를 넣을 수 없습니다 (unix:///절대/경로)');
  }
  if (url.hostname !== '') {
    return fail('invalid-socket', '유닉스 주소에는 호스트를 넣을 수 없습니다 (unix:///절대/경로)');
  }
  if (url.search !== '' || url.hash !== '') {
    return fail('invalid-path', '유닉스 주소에는 ? 쿼리나 # 조각을 붙일 수 없습니다');
  }
  if (url.pathname === '' || url.pathname === '/') {
    return fail('missing-socket', '유닉스 소켓 경로가 없습니다 (unix:///run/rex.sock)');
  }

  let socketPath: string;
  try {
    socketPath = decodeURIComponent(url.pathname);
  } catch {
    return fail('invalid-socket', `유닉스 소켓 경로의 퍼센트 인코딩이 올바르지 않습니다: ${input.trim()}`);
  }
  if (!socketPath.startsWith('/')) {
    return fail('invalid-socket', '유닉스 소켓 경로는 /로 시작하는 절대 경로여야 합니다');
  }

  return success({ kind: 'unix', scheme: 'unix', socketPath });
}

function parseRelay(raw: string, input: string): AddressResult<RelayAddress> {
  const scan = scanPort(raw);
  const issue = portProblem(scan);
  if (issue) return { ok: false, error: issue };

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return failure(input);
  }
  if (url.password !== '') {
    return fail('password-not-allowed', '릴레이 주소에 비밀번호를 넣을 수 없습니다 (계정@릴레이호스트 형식으로 입력하세요)');
  }
  if (url.hostname === '') {
    return fail('missing-host', '릴레이 주소에 호스트가 없습니다 (relay://릴레이호스트[:포트]/ssh|unix/대상)');
  }
  if (url.search !== '' || url.hash !== '') {
    return fail('invalid-path', '릴레이 주소에는 ? 쿼리나 # 조각을 붙일 수 없습니다');
  }

  const account = decodeUser(url.username);
  if (!account.ok) return account;

  const pathname = url.pathname;
  const cut = pathname.indexOf('/', 1);
  const targetKind = pathname.slice(1, cut === -1 ? pathname.length : cut);
  const targetRest = cut === -1 ? '' : pathname.slice(cut + 1);

  if (!isRelayTargetKind(targetKind)) {
    return fail(
      'invalid-target',
      targetKind === ''
        ? '릴레이 대상이 없습니다 (relay://릴레이호스트[:포트]/ssh/대상 또는 /unix/소켓)'
        : `릴레이 대상은 ssh 또는 unix여야 합니다: ${targetKind}`,
    );
  }

  const relay: RelayEndpoint = {
    host: url.hostname,
    explicitPort: scan.explicit ? scan.value : null,
    account: account.address,
  };

  switch (targetKind) {
    case 'ssh': {
      if (targetRest === '') {
        return fail('missing-target', '릴레이 ssh 대상이 없습니다 (relay://릴레이호스트[:포트]/ssh/[계정@]호스트[:포트])');
      }
      const target = parseSsh(`ssh://${targetRest}`, input);
      if (!target.ok) return target;
      return success({ kind: 'relay', scheme: 'relay', relay, target: target.address });
    }
    case 'unix': {
      if (targetRest === '') {
        return fail('missing-target', '릴레이 unix 대상이 없습니다 (relay://릴레이호스트[:포트]/unix//절대/경로)');
      }
      const target = parseUnix(`unix://${targetRest}`, input);
      if (!target.ok) return target;
      return success({ kind: 'relay', scheme: 'relay', relay, target: target.address });
    }
    default:
      return assertNever(targetKind);
  }
}

function parseKnownAddress(
  scheme: AddressScheme,
  raw: string,
  input: string,
): AddressParseResult {
  switch (scheme) {
    case 'http':
    case 'https':
    case 'ws':
    case 'wss':
      return parseWeb(scheme, raw, input);
    case 'ssh':
      return parseSsh(raw, input);
    case 'unix':
      return parseUnix(raw, input);
    case 'relay':
      return parseRelay(raw, input);
    default:
      return assertNever(scheme);
  }
}

/**
 * Parse and normalize a connect-form address. Never throws for bad input: the failure
 * carries a Korean message the form can display as the connection problem.
 */
export function parseAddress(input: string): AddressParseResult {
  const trimmed = input.trim();
  if (trimmed === '') return fail('empty', '서버 주소를 입력하세요');

  const match = SCHEME_PATTERN.exec(trimmed);
  if (!match) return parseWeb('https', `https://${trimmed}`, input);

  const scheme = match[1].toLowerCase();
  if (!isAddressScheme(scheme)) {
    return fail(
      'unsupported-scheme',
      `지원하지 않는 주소 형식입니다: ${scheme}:// (http, https, ws, wss, ssh, unix, relay만 사용할 수 있습니다)`,
    );
  }
  return parseKnownAddress(scheme, trimmed, input);
}

/**
 * A short label for Remote lists and status lines. Display only: the connect form's
 * stored value stays the operator's own text.
 */
export function describeAddress(address: ParsedAddress): string {
  switch (address.kind) {
    case 'web': {
      const account = address.account === null ? '' : `${address.account}@`;
      const port = address.explicitPort === null ? '' : `:${address.explicitPort}`;
      return `${address.secure ? 'wss' : 'ws'}://${account}${address.host}${port}`;
    }
    case 'ssh': {
      const account = address.account === null ? '' : `${address.account}@`;
      return `ssh://${account}${address.host}:${address.port}`;
    }
    case 'unix':
      return `unix://${address.socketPath}`;
    case 'relay': {
      const account = address.relay.account === null ? '' : `${address.relay.account}@`;
      const port = address.relay.explicitPort === null ? '' : `:${address.relay.explicitPort}`;
      return `relay://${account}${address.relay.host}${port} → ${describeAddress(address.target)}`;
    }
    default:
      return assertNever(address);
  }
}
