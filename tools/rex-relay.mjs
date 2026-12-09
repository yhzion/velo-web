#!/usr/bin/env node
//! Rex relay — a browser-reachable WebSocket endpoint in front of a Rex server that only
//! speaks TCP or a Unix socket. The relay terminates TLS (or sits behind a TLS proxy),
//! checks a shared token, and byte-pipes WebSocket upgrades for `/api/control` and
//! `/api/data` to the upstream. Node.js standard library only: no dependencies, no build.
//!
//! `node tools/rex-relay.mjs --help` prints the contract; docs/relay.md has the
//! deployment and security notes.

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { pathToFileURL } from 'node:url';

const VERSION = '1.0.0';

/** The only upstream paths a browser client needs (control + terminal data sockets). */
const API_PATHS = new Set(['/api/control', '/api/data']);

const DEFAULT_LISTEN = '127.0.0.1:47800';
const DEFAULT_CONNECT_TIMEOUT_MS = 10_000;
const DEFAULT_SHUTDOWN_GRACE_MS = 1_000;
const MIN_RECOMMENDED_TOKEN_LENGTH = 16;

const HELP = `Rex relay ${VERSION} — wss -> TCP/Unix WebSocket bridge for the Velo browser client.

Usage:
  node tools/rex-relay.mjs --target <spec> [options]

Required:
  --target <spec>          Rex server endpoint: tcp:HOST:PORT, HOST:PORT, or unix:/PATH.
  --token <token>          Shared token. Clients append ?token=... to the relay URL.
                           Alternatives: --token-file <path>, REX_RELAY_TOKEN,
                           REX_RELAY_TOKEN_FILE.
  --cert <path> --key <path>
                           PEM TLS material for wss. Or pass --plaintext when a TLS
                           proxy (tailscale serve, nginx) terminates TLS in front.

Options:
  --listen <host:port>     Bind address (default ${DEFAULT_LISTEN}; port 0 picks one).
  --plaintext              Serve plain ws:// (loopback or TLS-terminating proxy only).
  --origin <value>         Replace the Origin header Rex sees (default: pass through).
  --upstream-host <name>   Replace the Host header Rex sees (default: pass through).
  --allow-origin <list>    Comma-separated page origins allowed to connect ('*' = any).
  --connect-timeout <ms>   Upstream connect timeout (default ${DEFAULT_CONNECT_TIMEOUT_MS}).
  --shutdown-grace <ms>    Socket drain time on SIGTERM/SIGINT (default ${DEFAULT_SHUTDOWN_GRACE_MS}).
  -h, --help               Show this help and exit.  --version  Print the version.

Contract:
  WS  /api/control         proxied to the upstream (token required)
  WS  /api/data            proxied to the upstream (token required)
  GET /healthz             {"ok":true,...} for deployment checks (no token, no details)
  Any other path           404. A non-upgrade request to an API path           426.
  Missing/wrong token      403 before any upstream connection is opened.

Environment: REX_RELAY_TARGET, REX_RELAY_LISTEN, REX_RELAY_TOKEN, REX_RELAY_TOKEN_FILE,
  REX_RELAY_CERT, REX_RELAY_KEY, REX_RELAY_ORIGIN, REX_RELAY_UPSTREAM_HOST,
  REX_RELAY_ALLOW_ORIGIN.

Example:
  token=$(openssl rand -hex 32)
  node tools/rex-relay.mjs --listen 100.101.102.103:47800 \\
    --target unix:/home/rex/.rex/rex.sock \\
    --cert relay.tailnet.ts.net.crt --key relay.tailnet.ts.net.key --token "$token"
  # Velo address field: https://relay.tailnet.ts.net:47800/?token=$token

See docs/relay.md for tailnet deployment, systemd, and security notes.
`;

export class UsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UsageError';
  }
}

function log(message) {
  console.log(`[rex-relay] ${message}`);
}

function warn(message) {
  console.error(`[rex-relay] warning: ${message}`);
}

/**
 * Parse CLI arguments into a raw options record. Does not read files or environment.
 * @param {string[]} argv
 */
export function parseArgs(argv) {
  const options = {
    listen: '',
    target: '',
    token: '',
    tokenFile: '',
    cert: '',
    key: '',
    origin: '',
    upstreamHost: '',
    allowOrigins: [],
    plaintext: false,
    connectTimeout: DEFAULT_CONNECT_TIMEOUT_MS,
    shutdownGrace: DEFAULT_SHUTDOWN_GRACE_MS,
    help: false,
    version: false,
  };

  for (let index = 0; index < argv.length; index++) {
    const argument = argv[index];
    if (argument === '-h') {
      options.help = true;
      continue;
    }
    if (!argument.startsWith('--')) {
      throw new UsageError(`unexpected argument: ${argument}`);
    }
    let name = argument;
    let inline;
    const equals = argument.indexOf('=');
    if (equals > 0) {
      name = argument.slice(0, equals);
      inline = argument.slice(equals + 1);
    }
    const value = () => {
      if (inline !== undefined) return inline;
      if (index + 1 >= argv.length) throw new UsageError(`${name} requires a value`);
      index += 1;
      return argv[index];
    };
    const flag = () => {
      if (inline !== undefined) throw new UsageError(`${name} does not take a value`);
      return true;
    };

    switch (name) {
      case '--help':
        options.help = flag();
        break;
      case '--version':
        options.version = flag();
        break;
      case '--listen':
        options.listen = value();
        break;
      case '--target':
        options.target = value();
        break;
      case '--token':
        options.token = value();
        break;
      case '--token-file':
        options.tokenFile = value();
        break;
      case '--cert':
        options.cert = value();
        break;
      case '--key':
        options.key = value();
        break;
      case '--origin':
        options.origin = value();
        break;
      case '--upstream-host':
        options.upstreamHost = value();
        break;
      case '--allow-origin':
        options.allowOrigins.push(...splitList(value()));
        break;
      case '--connect-timeout':
        options.connectTimeout = parseMilliseconds(name, value(), 100);
        break;
      case '--shutdown-grace':
        options.shutdownGrace = parseMilliseconds(name, value(), 0);
        break;
      case '--plaintext':
        options.plaintext = flag();
        break;
      default:
        throw new UsageError(`unknown option: ${name}`);
    }
  }

  return options;
}

function splitList(value) {
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '');
}

function parseMilliseconds(name, value, minimum) {
  if (!/^-?\d+$/.test(value)) throw new UsageError(`${name} must be an integer number of milliseconds`);
  const milliseconds = Number(value);
  if (!Number.isSafeInteger(milliseconds) || milliseconds < minimum) {
    throw new UsageError(`${name} must be at least ${minimum} ms`);
  }
  return milliseconds;
}

/**
 * Resolve raw options, environment and files into a validated relay configuration.
 * Fails closed: no token means no start.
 * @param {ReturnType<typeof parseArgs>} options
 * @param {NodeJS.ProcessEnv} [environment]
 */
export function resolveConfig(options, environment = process.env) {
  const targetSpec = (options.target || environment.REX_RELAY_TARGET || '').trim();
  if (targetSpec === '') {
    throw new UsageError('--target is required (tcp:HOST:PORT, HOST:PORT, or unix:/PATH)');
  }
  const target = parseTarget(targetSpec);

  const listenSpec = (options.listen || environment.REX_RELAY_LISTEN || DEFAULT_LISTEN).trim();
  const listen = parseListen(listenSpec);

  let token = options.token || environment.REX_RELAY_TOKEN || '';
  if (token === '') {
    const tokenFile = options.tokenFile || environment.REX_RELAY_TOKEN_FILE || '';
    if (tokenFile !== '') token = readTextTokenFile(tokenFile);
  }
  token = token.trim();
  if (token === '') {
    throw new UsageError(
      'a relay token is required: --token, --token-file, REX_RELAY_TOKEN, or REX_RELAY_TOKEN_FILE',
    );
  }

  const origin = (options.origin || environment.REX_RELAY_ORIGIN || '').trim() || null;
  const upstreamHost = (options.upstreamHost || environment.REX_RELAY_UPSTREAM_HOST || '').trim() || null;
  const allowOrigins = options.allowOrigins.length > 0
    ? options.allowOrigins
    : splitList(environment.REX_RELAY_ALLOW_ORIGIN || '');

  let tls = null;
  if (!options.plaintext) {
    const certPath = (options.cert || environment.REX_RELAY_CERT || '').trim();
    const keyPath = (options.key || environment.REX_RELAY_KEY || '').trim();
    if (certPath === '' || keyPath === '') {
      throw new UsageError(
        'wss needs --cert and --key (PEM); use --plaintext only behind a TLS-terminating proxy',
      );
    }
    tls = {
      cert: readTlsFile('--cert', certPath),
      key: readTlsFile('--key', keyPath),
      certPath,
      keyPath,
    };
  } else if (options.cert || options.key || environment.REX_RELAY_CERT || environment.REX_RELAY_KEY) {
    warn('--plaintext ignores --cert/--key');
  }

  return {
    listen,
    target,
    token,
    tls,
    origin,
    upstreamHost,
    allowOrigins: allowOrigins.length > 0 ? allowOrigins : null,
    connectTimeout: options.connectTimeout,
    shutdownGrace: options.shutdownGrace,
  };
}

function readTextTokenFile(path) {
  try {
    return fs.readFileSync(path, 'utf8').trim();
  } catch (error) {
    throw new UsageError(`cannot read token file ${path}: ${errorMessage(error)}`);
  }
}

function readTlsFile(name, path) {
  try {
    return fs.readFileSync(path);
  } catch (error) {
    throw new UsageError(`cannot read ${name} ${path}: ${errorMessage(error)}`);
  }
}

function errorMessage(error) {
  return error instanceof Error ? error.message : String(error);
}

/** `tcp:host:port`, `host:port`, `unix:/path`, or a bare absolute path. */
export function parseTarget(spec) {
  const trimmed = spec.trim();
  if (trimmed.startsWith('unix:')) {
    const path = trimmed.slice('unix:'.length);
    if (path === '') throw new UsageError('unix target needs a socket path: unix:/path/to.sock');
    return { kind: 'unix', path };
  }
  if (trimmed.startsWith('tcp:')) {
    return { kind: 'tcp', ...parseHostPort(trimmed.slice('tcp:'.length), '--target') };
  }
  if (trimmed.startsWith('/') || trimmed.startsWith('./') || trimmed.startsWith('../')) {
    return { kind: 'unix', path: trimmed };
  }
  return { kind: 'tcp', ...parseHostPort(trimmed, '--target') };
}

function parseListen(spec) {
  if (/^\d+$/.test(spec)) {
    return { host: '127.0.0.1', port: parsePort(spec, '--listen', 0) };
  }
  return parseHostPort(spec, '--listen', 0);
}

function parseHostPort(spec, label, minimumPort = 1) {
  const trimmed = spec.trim();
  let host;
  let portText;
  if (trimmed.startsWith('[')) {
    const close = trimmed.indexOf(']');
    if (close < 0) throw new UsageError(`${label} needs [IPv6]:port, got ${spec}`);
    host = trimmed.slice(1, close);
    const rest = trimmed.slice(close + 1);
    if (!rest.startsWith(':')) throw new UsageError(`${label} needs [IPv6]:port, got ${spec}`);
    portText = rest.slice(1);
  } else {
    const colon = trimmed.lastIndexOf(':');
    if (colon <= 0) throw new UsageError(`${label} needs HOST:PORT, got ${spec}`);
    host = trimmed.slice(0, colon);
    portText = trimmed.slice(colon + 1);
  }
  if (host === '') throw new UsageError(`${label} needs a host, got ${spec}`);
  return { host, port: parsePort(portText, label, minimumPort) };
}

function parsePort(text, label, minimumPort = 1) {
  if (!/^\d+$/.test(text)) throw new UsageError(`${label} needs a numeric port, got ${text}`);
  const port = Number(text);
  if (!Number.isInteger(port) || port < minimumPort || port > 65535) {
    throw new UsageError(`${label} port must be ${minimumPort}-65535, got ${text}`);
  }
  return port;
}

/**
 * Create the relay without binding it. `listen()` and `close()` drive its lifecycle.
 * @param {ReturnType<typeof resolveConfig>} config
 */
export function createRelay(config) {
  /** @type {Set<{client: net.Socket, upstream: net.Socket, path: string, remote: string}>} */
  const sessions = new Set();
  let closing = false;
  const startedAt = Date.now();

  const requestHandler = (request, response) => {
    if (closing) {
      sendResponse(response, 503, 'relay is shutting down');
      return;
    }
    let url;
    try {
      url = new URL(request.url ?? '/', 'http://relay.local');
    } catch {
      sendResponse(response, 400, 'bad request');
      return;
    }
    const pathname = url.pathname;
    if (pathname === '/healthz') {
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        response.setHeader('Allow', 'GET, HEAD');
        sendResponse(response, 405, 'method not allowed');
        return;
      }
      const body = JSON.stringify({
        ok: true,
        service: 'rex-relay',
        version: VERSION,
        uptimeSec: Math.floor((Date.now() - startedAt) / 1000),
      });
      response.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(body),
        'Cache-Control': 'no-store',
      });
      response.end(request.method === 'HEAD' ? undefined : body);
      return;
    }
    if (API_PATHS.has(pathname) && isAuthorized(config, request, url)) {
      response.writeHead(426, {
        'Content-Type': 'text/plain; charset=utf-8',
        Upgrade: 'websocket',
        Connection: 'Upgrade',
      });
      response.end('WebSocket upgrade required\n');
      return;
    }
    if (API_PATHS.has(pathname)) {
      sendResponse(response, 403, 'forbidden');
      return;
    }
    sendResponse(response, 404, 'not found');
  };

  const server = config.tls
    ? https.createServer(
      { cert: config.tls.cert, key: config.tls.key, minVersion: 'TLSv1.2' },
      requestHandler,
    )
    : http.createServer(requestHandler);

  server.on('upgrade', (request, client, head) => {
    handleUpgrade(config, sessions, () => closing, request, client, head);
  });

  server.on('clientError', (_error, socket) => {
    if (!socket.writable || socket.destroyed) {
      socket.destroy();
      return;
    }
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  });

  return {
    server,
    /** Bind and resolve with the actual address (port 0 becomes the chosen port). */
    listen() {
      return new Promise((resolve, reject) => {
        const onError = (error) => {
          server.off('listening', onListening);
          reject(error);
        };
        const onListening = () => {
          server.off('error', onError);
          server.on('error', (error) => log(`server error: ${errorMessage(error)}`));
          const address = server.address();
          const bound = typeof address === 'object' && address !== null ? address : null;
          resolve({
            host: bound && typeof bound.address === 'string' ? bound.address : config.listen.host,
            port: bound && typeof bound.port === 'number' ? bound.port : config.listen.port,
          });
        };
        server.once('error', onError);
        server.once('listening', onListening);
        server.listen(config.listen.port, config.listen.host);
      });
    },
    /**
     * Stop accepting, end both sides of every live session, then force-destroy whatever
     * is left after the grace period. Always resolves so the caller can exit.
     */
    close() {
      if (closing) return Promise.resolve();
      closing = true;
      return new Promise((resolve) => {
        let finished = false;
        const finish = () => {
          if (finished) return;
          finished = true;
          clearTimeout(forceTimer);
          resolve();
        };
        const forceTimer = setTimeout(() => {
          for (const session of sessions) {
            session.client.destroy();
            session.upstream.destroy();
          }
          sessions.clear();
          finish();
        }, config.shutdownGrace);
        forceTimer.unref?.();

        try {
          server.close(() => finish());
        } catch {
          finish();
        }
        if (typeof server.closeIdleConnections === 'function') server.closeIdleConnections();
        for (const session of sessions) {
          if (!session.client.destroyed) session.client.end();
          if (!session.upstream.destroyed) session.upstream.end();
        }
      });
    },
  };
}

function sendResponse(response, status, message) {
  const body = `${message}\n`;
  response.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  response.end(body);
}

/**
 * Accept a WebSocket upgrade, authorize it, and splice the client socket to a fresh
 * upstream connection. The relay never parses frames; it forwards the HTTP handshake with
 * the relay token removed and then pipes bytes both ways.
 */
function handleUpgrade(config, sessions, isClosing, request, client, head) {
  const remote = client.remoteAddress ?? 'unknown';

  if (isClosing()) {
    rejectUpgrade(client, 503, 'relay is shutting down');
    return;
  }

  let url;
  try {
    url = new URL(request.url ?? '/', 'http://relay.local');
  } catch {
    rejectUpgrade(client, 400, 'bad request');
    return;
  }
  if (!API_PATHS.has(url.pathname)) {
    rejectUpgrade(client, 404, 'unknown relay path');
    return;
  }
  if (!isAuthorized(config, request, url)) {
    log(`denied ${url.pathname} from ${remote}: missing or invalid token`);
    rejectUpgrade(client, 403, 'forbidden');
    return;
  }
  if (!isOriginAllowed(config, request)) {
    log(`denied ${url.pathname} from ${remote}: origin ${request.headers.origin ?? '(none)'}`);
    rejectUpgrade(client, 403, 'forbidden origin');
    return;
  }
  if (String(request.headers.upgrade ?? '').toLowerCase() !== 'websocket') {
    rejectUpgrade(client, 426, 'WebSocket upgrade required');
    return;
  }

  const upstream = config.target.kind === 'unix'
    ? net.connect({ path: config.target.path })
    : net.connect({ host: config.target.host, port: config.target.port });

  /** @type {{client: net.Socket, upstream: net.Socket, path: string, remote: string}} */
  const session = { client, upstream, path: url.pathname, remote };
  sessions.add(session);

  client.setNoDelay(true);
  client.setKeepAlive(true, 30_000);
  upstream.setNoDelay(true);
  upstream.setKeepAlive(true, 30_000);

  let connected = false;
  let opened = false;
  let settled = false;

  const timer = setTimeout(() => {
    if (!connected) {
      rejectUpgrade(client, 504, 'upstream connect timed out');
      cleanup();
    }
  }, config.connectTimeout);
  timer.unref?.();

  function cleanup() {
    if (settled) return;
    settled = true;
    clearTimeout(timer);
    sessions.delete(session);
    if (!client.destroyed) client.destroy();
    if (!upstream.destroyed) upstream.destroy();
    if (opened) log(`close ${session.path} ${remote}`);
  }

  upstream.once('connect', () => {
    if (settled) return;
    connected = true;
    clearTimeout(timer);

    const requestHead = buildUpstreamHead(config, request, upstreamPath(url));
    upstream.write(requestHead);
    if (head.length > 0) upstream.write(head);
    client.pipe(upstream);
    upstream.pipe(client);

    opened = true;
    log(`open ${session.path} ${remote} -> ${targetLabel(config.target)}`);
  });

  upstream.on('error', (error) => {
    if (!connected) {
      rejectUpgrade(client, 502, 'upstream unavailable');
      log(`upstream connect failed for ${session.path}: ${errorMessage(error)}`);
    } else {
      log(`upstream error on ${session.path}: ${errorMessage(error)}`);
    }
    cleanup();
  });
  client.on('error', () => cleanup());
  client.on('close', () => cleanup());
  upstream.on('close', () => cleanup());
}

function isAuthorized(config, request, url) {
  const fromQuery = url.searchParams.get('token') ?? '';
  const authorization = request.headers.authorization;
  const fromHeader = typeof authorization === 'string' && /^Bearer\s+/i.test(authorization)
    ? authorization.replace(/^Bearer\s+/i, '').trim()
    : '';
  return [fromQuery, fromHeader]
    .filter((candidate) => candidate !== '')
    .some((candidate) => tokensEqual(candidate, config.token));
}

function tokensEqual(provided, expected) {
  const left = Buffer.from(provided, 'utf8');
  const right = Buffer.from(expected, 'utf8');
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function isOriginAllowed(config, request) {
  if (!config.allowOrigins) return true;
  const origin = request.headers.origin ?? '';
  return config.allowOrigins.some((allowed) => (allowed === '*' ? true : allowed === origin));
}

/** The upstream request line path with the relay's `token` parameter removed. */
function upstreamPath(url) {
  if (url.search === '' || url.search === '?') return url.pathname;
  const kept = url.search
    .slice(1)
    .split('&')
    .filter((part) => part !== '' && part.split('=')[0] !== 'token');
  return kept.length > 0 ? `${url.pathname}?${kept.join('&')}` : url.pathname;
}

/**
 * Rewrite the browser's handshake for the upstream: keep the WebSocket headers and the
 * page Origin, drop relay credentials, pin Host when configured, and add forwarding info.
 */
function buildUpstreamHead(config, request, requestPath) {
  const lines = [`${request.method ?? 'GET'} ${requestPath} HTTP/1.1`];
  const raw = request.rawHeaders ?? [];
  let hostWritten = false;

  for (let index = 0; index + 1 < raw.length; index += 2) {
    const name = raw[index];
    const lower = name.toLowerCase();
    const value = raw[index + 1];
    if (lower === 'authorization' || lower === 'proxy-authorization') continue;
    if (lower === 'x-forwarded-for') continue;
    if (lower === 'host') {
      hostWritten = true;
      lines.push(`Host: ${config.upstreamHost ?? value}`);
      continue;
    }
    if (lower === 'origin' && config.origin) continue;
    lines.push(`${name}: ${value}`);
  }

  if (!hostWritten) lines.push(`Host: ${config.upstreamHost ?? defaultUpstreamHost(config.target)}`);
  if (config.origin) lines.push(`Origin: ${config.origin}`);

  const prior = request.headers['x-forwarded-for'];
  const remote = request.socket?.remoteAddress ?? '';
  lines.push(`X-Forwarded-For: ${[prior, remote].filter(Boolean).join(', ') || 'unknown'}`);
  lines.push(`X-Forwarded-Proto: ${config.tls ? 'https' : 'http'}`);
  if (request.headers.host) lines.push(`X-Forwarded-Host: ${request.headers.host}`);

  return `${lines.join('\r\n')}\r\n\r\n`;
}

function defaultUpstreamHost(target) {
  return target.kind === 'unix' ? 'localhost' : `${target.host}:${target.port}`;
}

function targetLabel(target) {
  return target.kind === 'unix' ? `unix:${target.path}` : `tcp:${target.host}:${target.port}`;
}

function rejectUpgrade(client, status, message) {
  if (client.destroyed || !client.writable) {
    client.destroy();
    return;
  }
  const body = `${message}\n`;
  const response = [
    `HTTP/1.1 ${status} ${http.STATUS_CODES[status] ?? ''}`,
    'Connection: close',
    'Content-Type: text/plain; charset=utf-8',
    `Content-Length: ${Buffer.byteLength(body)}`,
    'Cache-Control: no-store',
    '',
    body,
  ].join('\r\n');
  client.end(response);
  const timer = setTimeout(() => client.destroy(), 2_000);
  timer.unref?.();
}

/**
 * CLI entry point. Returns after `--help`, `--version`, or a startup failure; with a
 * bound server it keeps running until SIGINT/SIGTERM.
 */
export async function main(argv) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`${error.message}\n\n${HELP}`);
      process.exitCode = 2;
      return;
    }
    throw error;
  }

  if (options.help) {
    process.stdout.write(HELP);
    return;
  }
  if (options.version) {
    process.stdout.write(`${VERSION}\n`);
    return;
  }

  let config;
  try {
    config = resolveConfig(options);
  } catch (error) {
    if (error instanceof UsageError) {
      process.stderr.write(`[rex-relay] ${error.message}\n\n${HELP}`);
      process.exitCode = 2;
      return;
    }
    throw error;
  }

  const relay = createRelay(config);
  let address;
  try {
    address = await relay.listen();
  } catch (error) {
    process.stderr.write(
      `[rex-relay] cannot listen on ${config.listen.host}:${config.listen.port}: ${errorMessage(error)}\n`,
    );
    process.exitCode = 1;
    return;
  }

  const scheme = config.tls ? 'wss' : 'ws';
  log(`listening ${scheme}://${address.host}:${address.port} -> ${targetLabel(config.target)}`);
  if (config.token.length < MIN_RECOMMENDED_TOKEN_LENGTH) {
    warn(`token is shorter than ${MIN_RECOMMENDED_TOKEN_LENGTH} characters; use e.g. openssl rand -hex 32`);
  }

  let stopping = false;
  const stop = (signal) => {
    if (stopping) {
      log(`${signal} again: exiting immediately`);
      process.exit(1);
    }
    stopping = true;
    log(`${signal}: closing listener and sockets`);
    const deadline = setTimeout(() => {
      log('shutdown deadline passed');
      process.exit(1);
    }, config.shutdownGrace + 2_000);
    deadline.unref?.();
    relay.close().then(
      () => process.exit(0),
      () => process.exit(1),
    );
  };
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
}

const entry = process.argv[1] ? pathToFileURL(process.argv[1]).href : '';
if (import.meta.url === entry) {
  main(process.argv.slice(2)).catch((error) => {
    process.stderr.write(`[rex-relay] ${error instanceof Error && error.stack ? error.stack : error}\n`);
    process.exit(1);
  });
}
