//! Port forwarding for a page that cannot listen on a socket. Velo for Android forwards a
//! remote's loopback port to `127.0.0.1` on the phone; a browser page cannot, so two routes
//! replace it: a same-origin proxy under `/forward/<port>`, and a relay daemon on the tailnet
//! that answers the same path. The relay may dial the remote's loopback directly or through a
//! Rex tunnel block (`com.superlogical.tunnel.dial`, `rex.data.bytes.v1`); its block info is
//! read here with [readTunnelBlock].
//!
//! This module is the contract and the confirmation model only: names, validation, URL shapes,
//! Korean copy and warnings. It is pure — no DOM, no fetch, no storage. The screen decides when
//! to ask, the proxy/relay decides what a forwarded request reaches, and `docs/forwarding.md`
//! states what either must do.

import type { BlockInfo } from '../rex/types';
import type { LinkAction } from '../term/links';

/** The same-origin path prefix a proxy and a relay both answer. */
export const FORWARD_PREFIX = '/forward';

/** The `session.new_block` flavor of a tunnel that relays each stream to one host and port. */
export const TUNNEL_FLAVOR = 'com.superlogical.tunnel.dial';
/** The name of the block creator that makes tunnel blocks. */
export const TUNNEL_CREATOR = 'com.superlogical.tunnel';
/** The data subprotocol of one connection through a tunnel block. */
export const TUNNEL_SUBPROTOCOL = 'rex.data.bytes.v1';
/** The Rex control API revision that first has tunnel blocks. */
export const TUNNEL_API_REVISION = 14;

/** One address a forward can open: a loopback link with its port, path, query and fragment. */
export interface ForwardTarget {
  /** The link host, lowercase without brackets: `localhost`, `127.0.0.1`, `[::1]`, `0.0.0.0`. */
  host: string;
  /** The remote's port, 1–65535. */
  port: number;
  /** The path and query as written, always starting with `/`; never the fragment. */
  path: string;
  /** The fragment without `#`, or `''`. The browser keeps it; the proxy never receives it. */
  hash: string;
  /** The scheme of the link, not of the proxy. `https` targets need the proxy to trust the target. */
  scheme: 'http' | 'https';
}

/** Which route a prompt will use; `relay-tunnel` dials through a Rex tunnel block. */
export type ForwardRoute = 'proxy' | 'relay-direct' | 'relay-tunnel';

/** A proxy served by the page's own origin (the usual `npm run dev` on the Rex host). */
export interface ProxyForwarder {
  kind: 'proxy';
  /**
   * The proxy's base, `''` for the page's own origin or an absolute `http(s)://host[:port]`
   * prefix the page can reach. Cross-origin fetches need the proxy's CORS headers; opening a
   * new tab needs none.
   */
  base?: string;
}

/** A relay daemon that answers `/forward/<port>` and dials the target itself or through Rex. */
export interface RelayForwarder {
  kind: 'relay';
  /** Absolute `http(s)://host[:port]` of the relay, without a trailing slash. */
  base: string;
  /**
   * The relay's shared token. Cross-origin tabs cannot set an `Authorization` header, so the
   * token is appended as `?token=`; the relay strips it before the target sees the request.
   * Omit it only for a relay bound to loopback or to the page's own origin.
   */
  token?: string;
  /** The Rex session the relay dials tunnel blocks in; absent for a direct loopback relay. */
  session?: string;
  /** The Rex connection's control API revision; a tunnel needs [TUNNEL_API_REVISION]. */
  apiRevision?: number;
  /** Tunnel blocks the relay reports and reuses, one per host and port. */
  tunnels?: readonly TunnelBlockInfo[];
}

/** Everything the screen may be offered; `null` means only the copy fallback is possible. */
export type Forwarder = ProxyForwarder | RelayForwarder;

/**
 * The contract of a tunnel block, as `session.list_blocks` and `com.superlogical.tunnel.info`
 * answer it. The relay owns the block; the page only reads it to show and reuse a forward.
 */
export interface TunnelBlockInfo {
  /** `block_id` of the tunnel block. */
  block_id: string;
  /** The creator, `com.superlogical.tunnel`; kept as the server wrote it. */
  creator_name: string;
  /** Always [TUNNEL_FLAVOR]. */
  flavor: typeof TUNNEL_FLAVOR;
  /** The client the server allows to open streams (`last_owner`); `null` when unknown. */
  last_owner: string | null;
}

/** A block record as the control API sends it, plus the `last_owner` a tunnel.info adds. */
export interface TunnelBlockRecord extends Partial<BlockInfo> {
  last_owner?: string | null;
}

/** A warning the confirmation must show, with its stable key for tests and styling. */
export interface ForwardWarning {
  code:
  | 'same-origin'
  | 'all-ports'
  | 'relay-origin'
  | 'relay-token'
  | 'remote-loopback'
  | 'copy-only';
  text: string;
}

/** What the screen renders before a forward is made. */
export interface ForwardPrompt {
  target: ForwardTarget;
  /** The route the confirm button will use; `null` in the copy-only fallback. */
  route: ForwardRoute | null;
  /** Where the page opens once forwarded; `null` in the copy-only fallback. */
  url: string | null;
  /** The address the copy button places on the clipboard. */
  copyText: string;
  title: string;
  body: string;
  confirmLabel: string;
  cancelLabel: string;
  copyLabel: string;
  /** Every warning that applies, most severe first; never empty. */
  warnings: ForwardWarning[];
}

/** Why a forward could not be made, as the failure notice words it. */
export type ForwardFailureCode =
  | 'unavailable'
  | 'refused'
  | 'timeout'
  | 'upstream'
  | 'too-old'
  | 'unknown';

/** What a failed forward offers instead: the address, and where to open it. */
export interface ForwardFallback {
  target: ForwardTarget;
  copyText: string;
  copyLabel: string;
  title: string;
  message: string;
}

export interface ForwardPromptOptions {
  /** The saved remote's display name, used in copy only. */
  remote?: string;
  /** Why no transport is offered; shown in the copy-only body. */
  unavailableReason?: string;
}

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;
const LOOPBACK_V4 = /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const UNSAFE_PATH = /%(?:0[0-9a-f]|1[0-9a-f]|5c|7f)/i;
const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

/** Whether a host names the remote's own loopback, as the terminal's link scanner reads it. */
export function isLoopbackHost(raw: string): boolean {
  return normalizeLoopbackHost(raw) !== null;
}

/**
 * A loopback host in the form a forward keeps it, or `null` for anything else. `localhost`,
 * `*.localhost`, `127.0.0.0/8`, `0.0.0.0` and `::1` are the remote's own loopback; a name
 * that is only the phone's (such as `10.0.0.5`) is not. Brackets are stripped and the result
 * is lowercase; `0.0.0.0` and `::1` stay as written because a tunnel dials them verbatim.
 */
export function normalizeLoopbackHost(raw: string): string | null {
  let host = raw.trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  if (host === '') return null;
  if (host === 'localhost' || host === '::1' || host === '0.0.0.0') return host;
  if (host.length > '.localhost'.length && host.endsWith('.localhost')) return host;
  if (LOOPBACK_V4.test(host)) {
    const octets = host.split('.').slice(1);
    return octets.every((part) => Number(part) <= 255) ? host : null;
  }
  return null;
}

function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

/**
 * A target from its parts, or `null` when the host is not loopback, the port is out of range,
 * or the path/query contains a control character or a backslash. An absent path becomes `/`.
 */
export function loopbackTarget(
  host: string,
  port: number,
  path = '/',
  hash = '',
  scheme: 'http' | 'https' = 'http',
): ForwardTarget | null {
  const normalized = normalizeLoopbackHost(host);
  if (normalized === null || !isValidPort(port)) return null;
  if (
    CONTROL_CHARACTERS.test(path) ||
    path.includes('\\') ||
    path.includes('#') ||
    UNSAFE_PATH.test(path)
  ) {
    return null;
  }
  if (CONTROL_CHARACTERS.test(hash)) return null;
  return {
    host: normalized,
    port,
    path: path === '' ? '/' : path.startsWith('/') ? path : `/${path}`,
    hash: hash.replace(/^#/, ''),
    scheme,
  };
}

/**
 * A loopback link as a forward target, or `null` for another host, a scheme other than
 * `http(s)`, a credential in the address, a control character or a backslash. A bare
 * `localhost:5173/path` is read as `http`; an explicit port wins over the scheme's default.
 */
export function parseLoopbackTarget(input: string): ForwardTarget | null {
  const text = input.trim();
  if (text === '' || CONTROL_CHARACTERS.test(text) || text.includes('\\')) return null;
  const hasScheme = SCHEME.test(text);
  if (hasScheme && !/^https?:\/\//i.test(text)) return null;
  let url: URL;
  try {
    url = new URL(hasScheme ? text : `http://${text}`);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  const host = normalizeLoopbackHost(url.hostname);
  if (host === null) return null;
  const port = url.port === '' ? (url.protocol === 'https:' ? 443 : 80) : Number(url.port);
  if (!isValidPort(port)) return null;
  const scheme = url.protocol === 'https:' ? 'https' : 'http';
  const path = `${url.pathname || '/'}${url.search}`;
  return loopbackTarget(host, port, path, url.hash, scheme);
}

/**
 * The target of a terminal link action, or `null` for an action that opens nothing locally.
 * The link scanner keeps the fragment inside `path`; it is split out here.
 */
export function targetFromLinkAction(action: LinkAction): ForwardTarget | null {
  if (action.type !== 'forward-port') return null;
  const fragment = action.path.indexOf('#');
  const path = fragment >= 0 ? action.path.slice(0, fragment) : action.path;
  const hash = fragment >= 0 ? action.path.slice(fragment + 1) : '';
  return loopbackTarget(action.host, action.port, path || '/', hash);
}

/** The address as the person reads it: scheme, bracketed IPv6, port and fragment. */
export function targetUrl(target: ForwardTarget): string {
  const host = target.host.includes(':') ? `[${target.host}]` : target.host;
  const hash = target.hash === '' ? '' : `#${target.hash}`;
  return `${target.scheme}://${host}:${target.port}${target.path}${hash}`;
}

/**
 * The proxy path for a target: `/forward/<port><path>[#hash]`. The fragment stays in the
 * browser and never reaches the proxy; the path and query are the target's own.
 */
export function forwardPath(target: ForwardTarget): string {
  const hash = target.hash === '' ? '' : `#${target.hash}`;
  return `${FORWARD_PREFIX}/${target.port}${target.path}${hash}`;
}

/**
 * The URL a forward opens: [forwardPath] under `base`, `''` for the page's own origin or an
 * absolute `http(s)://host[:port]` prefix. A trailing slash on `base` is not doubled.
 */
export function forwardUrl(target: ForwardTarget, base = ''): string {
  return `${trimBase(base)}${forwardPath(target)}`;
}

/**
 * The relay URL for a target, with the relay token as a query parameter. The relay strips it
 * before the target sees it; the target's own query is kept and the fragment stays last.
 */
export function relayForwardUrl(target: ForwardTarget, relay: RelayForwarder): string | null {
  const base = trimBase(relay.base);
  if (!isAbsoluteBase(base)) return null;
  let path = forwardPath(target);
  if (relay.token && relay.token !== '') {
    path = appendQuery(path, 'token', relay.token);
  }
  return `${base}${path}`;
}

/** Whether a block record is a tunnel block `com.superlogical.tunnel.dial` made. */
export function isTunnelBlock(record: TunnelBlockRecord | null | undefined): boolean {
  return readTunnelBlock(record) !== null;
}

/**
 * The tunnel block info a control API record carries, or `null` for another block. `flavor`
 * alone decides (a server may omit `creator_name`); `last_owner` is the client allowed to
 * open the block's streams, and `null` when the record does not say.
 */
export function readTunnelBlock(
  record: TunnelBlockRecord | null | undefined,
): TunnelBlockInfo | null {
  if (!record || record.flavor !== TUNNEL_FLAVOR) return null;
  const id = record.block_id;
  if (typeof id !== 'string' || id === '') return null;
  return {
    block_id: id,
    creator_name: record.creator_name ?? TUNNEL_CREATOR,
    flavor: TUNNEL_FLAVOR,
    last_owner: record.last_owner ?? null,
  };
}

/**
 * The forwarder to offer: a relay when one is usable (it keeps the forwarded page off this
 * page's origin), else the same-origin proxy when the deployment has one, else `null` for the
 * copy fallback. A relay whose tunnel cannot work (a session below [TUNNEL_API_REVISION]) is
 * not offered; one with an unusable base is ignored.
 */
export function chooseForwarder(
  relay: RelayForwarder | null | undefined,
  proxy: ProxyForwarder | null | undefined,
): Forwarder | null {
  if (relay && relayUsable(relay)) return relay;
  if (proxy && proxyUsable(proxy)) return proxy;
  return null;
}

/** Whether the relay and its Rex connection (when it dials through one) can forward a port. */
export function relayUsable(relay: RelayForwarder): boolean {
  if (!isAbsoluteBase(trimBase(relay.base))) return false;
  if (relay.session !== undefined && (relay.apiRevision ?? 0) < TUNNEL_API_REVISION) return false;
  return true;
}

/** Whether the proxy is the page's own origin or an absolute base the page can reach. */
export function proxyUsable(proxy: ProxyForwarder): boolean {
  const base = trimBase(proxy.base ?? '');
  return base === '' || isAbsoluteBase(base);
}

/**
 * The confirmation model for [target]. A usable forwarder fills [ForwardPrompt.url] with the
 * page to open after confirming; without one the prompt is the copy fallback: it names the
 * address, explains that this browser cannot open it, and offers [ForwardPrompt.copyLabel].
 * Every prompt carries the warnings the route needs, never an empty list.
 */
export function buildForwardPrompt(
  target: ForwardTarget,
  forwarder: Forwarder | null,
  options: ForwardPromptOptions = {},
): ForwardPrompt {
  const address = targetUrl(target);
  const warnings = forwardWarnings(target, forwarder);
  if (forwarder === null) {
    const reason = options.unavailableReason?.trim();
    return {
      target,
      route: null,
      url: null,
      copyText: address,
      title: `포트 ${target.port} 포워딩`,
      body:
        `${address}\n\n` +
        (reason ? `${reason}\n\n` : '') +
        '이 브라우저에는 포트 프록시나 릴레이가 없습니다. 주소를 복사해 원격 호스트에서 여세요.',
      confirmLabel: '포워딩',
      cancelLabel: '취소',
      copyLabel: '주소 복사',
      warnings,
    };
  }
  const route: ForwardRoute =
    forwarder.kind === 'proxy'
      ? 'proxy'
      : forwarder.session === undefined
        ? 'relay-direct'
        : 'relay-tunnel';
  let url: string | null;
  if (forwarder.kind === 'proxy') {
    const base = trimBase(forwarder.base ?? '');
    url = base === '' || isAbsoluteBase(base) ? forwardUrl(target, base) : null;
  } else {
    url = relayForwardUrl(target, forwarder);
  }
  if (url === null) {
    // A relay with an unusable base is filtered by [chooseForwarder]; this keeps the prompt
    // honest when a caller builds one by hand.
    return buildForwardPrompt(target, null, options);
  }
  return {
    target,
    route,
    url,
    copyText: address,
    title: `포트 ${target.port} 포워딩`,
    body: `${address}\n\n${routeSentence(target, route, options.remote)}`,
    confirmLabel: '포워딩',
    cancelLabel: '취소',
    copyLabel: '주소 복사',
    warnings,
  };
}

/**
 * The notice for a forward that was attempted and failed. It always offers the address, since
 * the failure may be this browser's proxy rather than the target: copying it opens the page
 * from the remote host.
 */
export function forwardFailure(
  target: ForwardTarget,
  code: ForwardFailureCode,
  detail = '',
): ForwardFallback {
  const message = failureMessage(target, code, detail.trim());
  return {
    target,
    copyText: targetUrl(target),
    copyLabel: '주소 복사',
    title: '포워딩 실패',
    message,
  };
}

function routeSentence(target: ForwardTarget, route: ForwardRoute, remote?: string): string {
  if (route === 'proxy') {
    return (
      `이 페이지와 같은 오리진의 프록시가 이 기기의 127.0.0.1:${target.port}로 연결합니다. ` +
      '프록시는 요청마다 대상을 새로 연결하며, 설정에서 끌 수 있습니다.'
    );
  }
  if (route === 'relay-tunnel') {
    const name = remote ? `'${remote}' 원격의 ` : '원격의 ';
    return (
      `릴레이가 Rex 세션을 통해 ${name}127.0.0.1:${target.port}로 연결합니다. ` +
      '릴레이에서 중지할 때까지 유지됩니다.'
    );
  }
  return (
    `릴레이가 이 기기의 127.0.0.1:${target.port}로 연결합니다. ` +
    '릴레이에서 중지할 때까지 유지됩니다.'
  );
}

function forwardWarnings(target: ForwardTarget, forwarder: Forwarder | null): ForwardWarning[] {
  const warnings: ForwardWarning[] = [];
  if (forwarder?.kind === 'proxy') {
    warnings.push({
      code: 'same-origin',
      text:
        '포워딩된 페이지는 이 사이트와 같은 오리진에서 실행됩니다. Velo에 저장된 원격 주소와 ' +
        '재연결 토큰을 읽을 수 있으니 신뢰하는 서버만 포워딩하세요.',
    });
    warnings.push({
      code: 'all-ports',
      text:
        '포워딩된 페이지는 /forward/를 통해 이 기기의 다른 루프백 포트에도 요청할 수 있습니다. ' +
        '프록시가 허용 목록으로 막지 않는 한 그 포트들도 열립니다.',
    });
  } else if (forwarder?.kind === 'relay') {
    warnings.push({
      code: 'relay-origin',
      text:
        '릴레이에서 포워딩한 모든 포트는 같은 릴레이 오리진을 공유합니다. 한 포트의 페이지가 ' +
        '다른 포트의 쿠키와 저장소를 읽을 수 있습니다.',
    });
    if (forwarder.token) {
      warnings.push({
        code: 'relay-token',
        text:
          '릴레이 토큰이 주소에 포함되면 포워딩된 페이지와 브라우저 기록에서 보일 수 있습니다. ' +
          '토큰은 짧게 유지하고 릴레이의 포트 허용 목록을 좁히세요.',
      });
    }
  }
  if (forwarder === null) {
    warnings.push({
      code: 'copy-only',
      text:
        '주소를 복사해도 이 브라우저에서는 열리지 않습니다. 원격 호스트나 포워딩을 지원하는 ' +
        '기기에서 여세요.',
    });
  } else {
    warnings.push({
      code: 'remote-loopback',
      text:
        `원격 호스트의 루프백 서비스 127.0.0.1:${target.port}를 이 브라우저에 노출합니다. ` +
        '그 서비스에 인증이 없다면 같은 네트워크의 다른 사람도 접근할 수 있습니다.',
    });
  }
  return warnings;
}

function failureMessage(target: ForwardTarget, code: ForwardFailureCode, detail: string): string {
  const address = targetUrl(target);
  const tail = `주소를 복사해 원격 호스트에서 여세요: ${address}`;
  switch (code) {
    case 'unavailable':
      return `이 브라우저에 포트 프록시나 릴레이가 없습니다. ${tail}`;
    case 'refused':
      return `릴레이가 포트 ${target.port} 포워딩을 거부했습니다. ${tail}`;
    case 'timeout':
      return `포워딩 대상 127.0.0.1:${target.port}이 응답하지 않습니다. ${tail}`;
    case 'upstream':
      return `대상 127.0.0.1:${target.port}에 연결할 수 없습니다. ${tail}`;
    case 'too-old':
      return (
        `Rex 서버가 터널 블록을 지원하지 않습니다 (제어 API r${TUNNEL_API_REVISION} 이상 필요). ${tail}`
      );
    default:
      return detail !== '' ? `${detail} ${tail}` : `포워딩하지 못했습니다. ${tail}`;
  }
}

function trimBase(base: string): string {
  return base.trim().replace(/\/+$/, '');
}

function isAbsoluteBase(base: string): boolean {
  if (base === '') return false;
  if (CONTROL_CHARACTERS.test(base) || base.includes('\\')) return false;
  let url: URL;
  try {
    url = new URL(base);
  } catch {
    return false;
  }
  return (
    (url.protocol === 'http:' || url.protocol === 'https:') &&
    url.username === '' &&
    url.password === '' &&
    url.search === '' &&
    url.hash === ''
  );
}

/** Adds `name=value` to a path's query, keeping its fragment last and its own query as written. */
function appendQuery(path: string, name: string, value: string): string {
  const fragment = path.indexOf('#');
  const head = fragment >= 0 ? path.slice(0, fragment) : path;
  const tail = fragment >= 0 ? path.slice(fragment) : '';
  const question = head.indexOf('?');
  const base = question >= 0 ? head.slice(0, question) : head;
  const query = question >= 0 ? head.slice(question + 1) : '';
  const pair = `${encodeURIComponent(name)}=${encodeURIComponent(value)}`;
  return `${base}?${query === '' ? pair : `${query}&${pair}`}${tail}`;
}
