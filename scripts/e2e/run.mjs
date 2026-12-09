#!/usr/bin/env node
//! Velo web end-to-end runner: one command drives the real page in headless Chrome over the
//! Chrome DevTools Protocol against a sandbox Rex server. Node.js standard library only
//! (`fetch`, `WebSocket`), no test framework, no new dependencies.
//!
//! What it starts (and what it assumes)
//! ------------------------------------
//! - Rex sandbox: reuses a server already answering at `--rex` (default
//!   http://127.0.0.1:47311). When nothing answers there it spawns
//!   `rex server run --listen <rex> --allow-anonymous --restore=false
//!    --websocket-origin-pattern '*' --state-dir <tmp>` and stops it on exit.
//!   A reused server must accept the page's Origin; the dev server proxies `/api`, so Rex
//!   sees `Origin: <dev origin>` (the `*` origin pattern above, as in the documented sandbox).
//! - Dev server: starts Vite from this checkout on the first free port at or after
//!   `--dev-port` (default 41731) and reuses it; `vite.config.ts` proxies `/api` and
//!   `/llms.txt` to http://127.0.0.1:47311, so the page and Rex share one origin. Pass
//!   `--dev http://127.0.0.1:PORT` to reuse a server someone else already runs (its proxy
//!   target is then that server's business).
//! - Chrome: `$CHROME`, else google-chrome / chromium / chromium-browser on PATH. Fresh
//!   `--user-data-dir` under a temp directory (no saved address or reconnect token), headless
//!   by default, `--remote-debugging-port=0` so parallel runs do not collide.
//! - `public/velocore.wasm` is gitignored and required; when missing the runner invokes
//!   `scripts/sync-core.sh` (needs a velo-android checkout, `$VELO_ANDROID`, and zig).
//!
//! Cases live in `cases.mjs`; on failure a PNG screenshot, the client state and the captured
//! console lines are written to the artifact directory.
//!
//! Usage:
//!   node scripts/e2e/run.mjs [--only connect,terminal] [--out DIR]
//! `node scripts/e2e/run.mjs --help` prints every option. The first failing case stops the
//! run (`--keep-going` continues) and the process exits 1, so CI needs no extra wrapper:
//!
//!   # CI doc: build the wasm core once, then run headless; upload the artifact directory.
//!   VELO_ANDROID=$PWD/../velo-android npm run sync:core
//!   node scripts/e2e/run.mjs --out "$PWD/e2e-artifacts"
//!
//! Exit codes: 0 all cases passed, 1 a case or the harness setup failed, 2 bad usage.

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { cases } from './cases.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '../..');
const VERSION = '1.0.0';
const DEFAULT_REX = 'http://127.0.0.1:47311';
const DEFAULT_DEV_PORT = 41731;

const HELP = `Velo web e2e ${VERSION} — headless Chrome over CDP against a sandbox Rex.

Usage:
  node scripts/e2e/run.mjs [options]

Options:
  --rex URL          Rex origin to reuse or start (default ${DEFAULT_REX}).
                     The bundled dev server proxies /api there (vite.config.ts).
  --dev URL          Reuse a running dev server instead of starting one.
  --dev-port N       First port to try for the dev server (default ${DEFAULT_DEV_PORT}).
  --chrome PATH      Chrome/Chromium binary (default $CHROME, then google-chrome,
                     chromium, chromium-browser).
  --out DIR          Artifact directory for failure screenshots and reports
                     (default <tmp>/velo-web-e2e/<timestamp>).
  --only LIST        Comma-separated case names (see --list).
  --case-timeout MS  Per-case timeout (default 90000).
  --keep-going       Continue after the first failing case.
  --keep             Keep the Chrome profile and server logs after the run.
  --strict-console   Fail a case when the page logs an error while it runs.
  --headed           Show a browser window (needs a display).
  --list             List the cases and exit.
  --help             Print this text and exit.

Cases (in order): ${cases.map((entry) => entry.name).join(', ')}

Startup assumptions:
  * Node.js 22+ (global fetch and WebSocket; no packages).
  * Rex on --rex allows the dev origin (--websocket-origin-pattern '*' for a sandbox).
  * vite.config.ts proxies /api to http://127.0.0.1:47311; use --dev when pointing
    elsewhere.
  * public/velocore.wasm exists; when missing, scripts/sync-core.sh runs.

Known client gap (logged, not hidden):
  * session.attach answers {client_id, view} but client.selectSession() applies the whole
    envelope as a View, so a newly created/selected session shows no window until a view
    event arrives. The session case logs WARN and calls client.refreshView() so the later
    cases still exercise the real UI; drop that fallback once client.ts unwraps the view.

CI:
  VELO_ANDROID=$PWD/../velo-android npm run sync:core
  node scripts/e2e/run.mjs --out "$PWD/e2e-artifacts"
  Upload e2e-artifacts/ on failure (<NN>-<case>.png, .json, console.txt).
`;

function parseArgs(argv) {
  const options = {
    rex: DEFAULT_REX,
    dev: '',
    devPort: DEFAULT_DEV_PORT,
    chrome: '',
    out: '',
    only: [],
    caseTimeout: 90_000,
    keepGoing: false,
    keep: false,
    strictConsole: false,
    headed: false,
    list: false,
    help: false,
  };
  const takesValue = new Set(['rex', 'dev', 'dev-port', 'chrome', 'out', 'only', 'case-timeout']);
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) throw new UsageError(`unexpected argument: ${arg}`);
    let [flag, inline] = arg.slice(2).split(/=(.*)/s);
    const value = () => {
      if (inline !== undefined) return inline;
      const next = argv[i + 1];
      if (next === undefined || next.startsWith('--')) throw new UsageError(`--${flag} needs a value`);
      i += 1;
      return next;
    };
    if (takesValue.has(flag)) {
      const got = value();
      switch (flag) {
        case 'rex': options.rex = got; break;
        case 'dev': options.dev = got; break;
        case 'dev-port': options.devPort = Number(got); break;
        case 'chrome': options.chrome = got; break;
        case 'out': options.out = got; break;
        case 'only': options.only = got.split(',').map((name) => name.trim()).filter(Boolean); break;
        case 'case-timeout': options.caseTimeout = Number(got); break;
      }
      continue;
    }
    switch (flag) {
      case 'keep-going': options.keepGoing = true; break;
      case 'keep': options.keep = true; break;
      case 'strict-console': options.strictConsole = true; break;
      case 'headed': options.headed = true; break;
      case 'list': options.list = true; break;
      case 'help': options.help = true; break;
      default: throw new UsageError(`unknown option: --${flag}`);
    }
  }
  if (!Number.isFinite(options.devPort) || options.devPort <= 0) throw new UsageError('--dev-port must be a port number');
  if (!Number.isFinite(options.caseTimeout) || options.caseTimeout <= 0) throw new UsageError('--case-timeout must be milliseconds');
  const known = new Set(cases.map((entry) => entry.name));
  for (const name of options.only) {
    if (!known.has(name)) throw new UsageError(`--only names an unknown case: ${name}`);
  }
  return options;
}

class UsageError extends Error { }

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').replace('Z', '');
const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/* ------------------------------------------------------------------ process helpers */

const children = [];

function owned(name, command, args, extra = {}) {
  const child = spawn(command, args, {
    cwd: REPO_ROOT,
    env: { ...process.env, BROWSER: 'none', ...(extra.env ?? {}) },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  });
  child.veloE2eName = name;
  child.veloE2eLog = '';
  const collect = (chunk) => {
    child.veloE2eLog = (child.veloE2eLog + chunk.toString('utf8')).slice(-32_000);
  };
  child.stdout?.on('data', collect);
  child.stderr?.on('data', collect);
  child.once('exit', (code, signal) => {
    child.veloE2eExit = { code, signal };
  });
  children.push(child);
  return child;
}

async function stopChild(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        // already gone
      }
      resolve();
    }, 3000);
    child.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      if (process.platform === 'win32') child.kill('SIGTERM');
      else process.kill(-child.pid, 'SIGTERM');
    } catch {
      try {
        child.kill('SIGTERM');
      } catch {
        // already gone
      }
    }
  });
}

function logTail(child, lines = 40) {
  if (!child?.veloE2eLog) return '';
  return child.veloE2eLog.trimEnd().split('\n').slice(-lines).join('\n');
}

async function stopAll() {
  await Promise.all(children.map((child) => stopChild(child)));
}

/* ------------------------------------------------------------------ startup helpers */

function ensureCore() {
  const wasm = path.join(REPO_ROOT, 'public', 'velocore.wasm');
  if (fs.existsSync(wasm)) return;
  // A linked worktree has no public/velocore.wasm (gitignored). Reuse the artifact a
  // sibling velo-android checkout already built, then fall back to sync-core.sh.
  const candidates = [
    process.env.VELO_ANDROID,
    path.resolve(REPO_ROOT, '..', 'velo-android'),
    path.resolve(REPO_ROOT, '..', '..', 'velo-android'),
  ].filter(Boolean);
  const checkout = candidates.find((candidate) => fs.existsSync(path.join(candidate, 'native')));
  const built = checkout && path.join(checkout, 'native', 'zig-out', 'wasm', 'velocore.wasm');
  if (built && fs.existsSync(built)) {
    fs.copyFileSync(built, wasm);
    console.error(`[e2e] public/velocore.wasm is missing; copied ${built}`);
    return;
  }
  const script = path.join(REPO_ROOT, 'scripts', 'sync-core.sh');
  if (!fs.existsSync(script)) throw new Error(`public/velocore.wasm is missing and ${script} does not exist`);
  console.error('[e2e] public/velocore.wasm is missing; running scripts/sync-core.sh');
  try {
    execFileSync('sh', [script], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
      timeout: 300_000,
      env: { ...process.env, ...(checkout ? { VELO_ANDROID: checkout } : {}) },
    });
  } catch (error) {
    throw new Error(`could not build public/velocore.wasm (${error.message}); run \`npm run sync:core\` with VELO_ANDROID and zig`);
  }
  if (!fs.existsSync(wasm)) throw new Error('scripts/sync-core.sh finished but public/velocore.wasm is still missing');
}

async function reachable(url, timeoutMs = 1500) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
    return response.status > 0;
  } catch {
    return false;
  }
}

async function waitForHttp(url, timeoutMs, label, child) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    if (await reachable(url)) return;
    if (child && child.exitCode !== null) {
      throw new Error(`${label} exited before answering ${url}\n${logTail(child)}`);
    }
    await sleep(200);
  }
  throw new Error(`timed out waiting for ${label} at ${url}${child ? `\n${logTail(child)}` : ''}`);
}

async function portFree(port) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.once('listening', () => server.close(() => resolve(true)));
    server.listen(port, '127.0.0.1');
  });
}

async function pickPort(preferred) {
  for (let port = preferred; port < preferred + 40; port += 1) {
    if (await portFree(port)) return port;
  }
  throw new Error(`no free port near ${preferred}`);
}

function findChrome(explicit) {
  const candidates = explicit ? [explicit] : [process.env.CHROME, 'google-chrome', 'chromium', 'chromium-browser', 'google-chrome-stable'].filter(Boolean);
  for (const candidate of candidates) {
    if (candidate.includes(path.sep) || candidate.includes('/')) {
      if (fs.existsSync(candidate)) return candidate;
      continue;
    }
    try {
      const found = execFileSync('which', [candidate], { encoding: 'utf8' }).trim();
      if (found) return found;
    } catch {
      // try the next candidate
    }
  }
  throw new Error(`no Chrome/Chromium found (set --chrome or $CHROME); tried: ${candidates.join(', ')}`);
}

function startChrome(chrome, profileDir, headed) {
  const args = [
    ...(headed ? [] : ['--headless=new']),
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--force-device-scale-factor=1',
    '--window-size=1440,900',
    '--remote-debugging-port=0',
    `--user-data-dir=${profileDir}`,
    'about:blank',
  ];
  return owned('chrome', chrome, args);
}

async function waitForDevTools(profileDir, child) {
  const file = path.join(profileDir, 'DevToolsActivePort');
  const started = Date.now();
  while (Date.now() - started < 20_000) {
    if (fs.existsSync(file)) {
      const [port, browserPath] = fs.readFileSync(file, 'utf8').split('\n');
      if (port && browserPath) return { port: Number(port), browserPath: browserPath.trim() };
    }
    if (child.exitCode !== null) throw new Error(`Chrome exited before opening DevTools\n${logTail(child)}`);
    await sleep(100);
  }
  throw new Error(`Chrome did not write DevToolsActivePort\n${logTail(child)}`);
}

/* ------------------------------------------------------------------ CDP */

class Cdp {
  constructor(url) {
    this.url = url;
    this.nextId = 1;
    this.pending = new Map();
    this.handlers = new Map();
  }

  async open() {
    const socket = new WebSocket(this.url);
    this.socket = socket;
    socket.addEventListener('message', (event) => this.dispatch(event.data));
    socket.addEventListener('close', () => {
      for (const entry of this.pending.values()) entry.reject(new Error('CDP connection closed'));
      this.pending.clear();
    });
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', () => resolve(), { once: true });
      socket.addEventListener('error', () => reject(new Error(`cannot connect to ${this.url}`)), { once: true });
    });
  }

  dispatch(raw) {
    let message;
    try {
      message = JSON.parse(typeof raw === 'string' ? raw : Buffer.from(raw).toString('utf8'));
    } catch {
      return;
    }
    if (message.id) {
      const entry = this.pending.get(message.id);
      if (!entry) return;
      this.pending.delete(message.id);
      if (message.error) entry.reject(new Error(`${entry.method}: ${message.error.message}`));
      else entry.resolve(message.result);
      return;
    }
    if (!message.method) return;
    for (const handler of this.handlers.get(message.method) ?? []) handler(message.params ?? {}, message.sessionId);
  }

  send(method, params = {}, sessionId) {
    const id = this.nextId++;
    const message = { id, method, params };
    if (sessionId) message.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      try {
        this.socket.send(JSON.stringify(message));
      } catch (error) {
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  on(method, handler) {
    const list = this.handlers.get(method) ?? [];
    list.push(handler);
    this.handlers.set(method, list);
  }

  close() {
    try {
      this.socket?.close();
    } catch {
      // already closed
    }
  }
}

/* ------------------------------------------------------------------ page context */

function makeContext({ cdp, sessionId, devOrigin, artifacts, strictConsole }) {
  const consoleLines = [];

  const send = (method, params) => cdp.send(method, params, sessionId);

  const ctx = {
    devOrigin,
    strictConsole,
    get console() {
      return consoleLines;
    },
    log(message) {
      console.log(`[e2e]   ${message}`);
    },

    async eval(expression) {
      const result = await send('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
        userGesture: true,
        timeout: 20_000,
      });
      if (result.exceptionDetails) {
        const details = result.exceptionDetails;
        const description = details.exception?.description ?? details.text ?? 'unknown exception';
        throw new Error(`page eval failed: ${String(description).split('\n')[0]}\n  expression: ${expression.replace(/\s+/g, ' ').slice(0, 200)}`);
      }
      return result.result?.value;
    },

    async waitFor(expressionOrFunction, label, timeoutMs = 15_000) {
      const started = Date.now();
      let lastError;
      while (Date.now() - started < timeoutMs) {
        try {
          const value = typeof expressionOrFunction === 'function'
            ? await expressionOrFunction()
            : await ctx.eval(expressionOrFunction);
          if (value) return value;
        } catch (error) {
          lastError = error;
        }
        await sleep(120);
      }
      const hint = lastError ? `: ${String(lastError.message).split('\n')[0]}` : '';
      throw new Error(`timed out after ${timeoutMs}ms waiting for ${label}${hint}`);
    },

    assert(condition, message) {
      if (!condition) throw new Error(message);
    },

    async click(selector) {
      const clicked = await ctx.eval(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return false;
        el.click();
        return true;
      })()`);
      if (!clicked) throw new Error(`click: no element matches ${selector}`);
    },

    async setValue(selector, value) {
      return ctx.eval(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) throw new Error('no element matches ' + ${JSON.stringify(selector)});
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(el, ${JSON.stringify(value)});
        el.dispatchEvent(new Event('input', { bubbles: true }));
        return el.value;
      })()`);
    },

    async type(text) {
      await send('Input.insertText', { text });
    },

    async press(key, { code = key, vk = 0, modifiers = 0 } = {}) {
      const base = { key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
      await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...base });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', ...base });
    },

    async centreOf(selector) {
      const box = await ctx.eval(`(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return null;
        const rect = el.getBoundingClientRect();
        return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, width: rect.width, height: rect.height };
      })()`);
      if (!box || box.width < 2 || box.height < 2) throw new Error(`no sized element matches ${selector}`);
      return box;
    },

    async clickAt(selector) {
      const box = await ctx.centreOf(selector);
      const point = { x: box.x, y: box.y, button: 'left', clickCount: 1 };
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', ...point });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', ...point });
    },

    async wheel(selector, deltaY) {
      const box = await ctx.centreOf(selector);
      await send('Input.dispatchMouseEvent', {
        type: 'mouseWheel',
        x: box.x,
        y: box.y,
        deltaX: 0,
        deltaY,
        button: 'none',
        clickCount: 0,
      });
    },

    async screenshot(name) {
      const result = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
      const file = path.join(artifacts, name);
      fs.writeFileSync(file, Buffer.from(result.data, 'base64'));
      return file;
    },

    async state() {
      return ctx.eval(`(() => {
        const client = window.veloWeb && window.veloWeb.client;
        if (!client) return { missing: true };
        const panes = [...client.panes.entries()].map(([id, state]) => ({
          id,
          label: state.label,
          owned: state.owned,
          size: state.size,
          exitCode: state.exitCode,
          problem: state.problem,
          scrollbar: state.pane ? state.pane.scrollbar() : null,
          text: state.pane ? state.pane.text().slice(-4000) : '',
        }));
        const view = client.view;
        return {
          status: client.status,
          problem: client.problem,
          address: client.address,
          clientId: client.clientId,
          sessions: (client.sessions || []).map((session) => ({ id: session.session_id, label: session.label })),
          selected: client.selectedSessionId,
          panes,
          windows: view
            ? (view.windows || []).map((window) => ({
                id: window.window_id,
                label: window.label,
                focused: window.focused_block_id,
                active: window.window_id === view.active_window_id,
              }))
            : [],
        };
      })()`);
    },
  };

  return { ctx, consoleLines };
}

/* ------------------------------------------------------------------ run */

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(`[e2e] ${error.message}\n`);
    console.error(HELP);
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log(HELP);
    return;
  }
  if (options.list) {
    for (const entry of cases) console.log(`${entry.name}\t${entry.description}`);
    return;
  }

  const selected = options.only.length > 0 ? cases.filter((entry) => options.only.includes(entry.name)) : cases;
  const startedAt = Date.now();
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'velo-web-e2e-'));
  const artifacts = options.out ? path.resolve(options.out, stamp()) : path.join(tmpRoot, 'artifacts');
  fs.mkdirSync(artifacts, { recursive: true });

  let rexProc = null;
  let devProc = null;
  let chromeProc = null;
  let cdp = null;
  const failures = [];
  const passed = [];

  const cleanup = async () => {
    cdp?.close();
    await stopAll();
    if (!options.keep) {
      try {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      } catch {
        // best effort
      }
    } else {
      console.error(`[e2e] kept ${tmpRoot}`);
    }
  };

  const onSignal = () => {
    void cleanup().finally(() => process.exit(130));
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  try {
    ensureCore();

    const rexOrigin = options.rex.replace(/\/+$/, '');
    if (await reachable(`${rexOrigin}/llms.txt`)) {
      console.error(`[e2e] reusing the Rex server at ${rexOrigin}`);
    } else {
      console.error(`[e2e] starting a Rex sandbox at ${rexOrigin}`);
      rexProc = owned('rex', 'rex', [
        'server', 'run',
        '--listen', rexOrigin,
        '--allow-anonymous',
        '--restore=false',
        '--websocket-origin-pattern', '*',
        '--state-dir', path.join(tmpRoot, 'rex-state'),
        '--log-format', 'text',
      ]);
      await waitForHttp(`${rexOrigin}/llms.txt`, 30_000, 'Rex sandbox', rexProc);
    }

    let devOrigin = options.dev.replace(/\/+$/, '');
    if (devOrigin) {
      await waitForHttp(`${devOrigin}/`, 10_000, 'dev server');
      console.error(`[e2e] reusing the dev server at ${devOrigin}`);
    } else {
      const port = await pickPort(options.devPort);
      devOrigin = `http://127.0.0.1:${port}`;
      console.error(`[e2e] starting the Vite dev server at ${devOrigin}`);
      devProc = owned('vite', 'npm', ['run', 'dev', '--', '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--bypass-lock']);
      await waitForHttp(`${devOrigin}/`, 60_000, 'Vite dev server', devProc);
    }

    const chrome = findChrome(options.chrome);
    const profileDir = path.join(tmpRoot, 'chrome-profile');
    fs.mkdirSync(profileDir, { recursive: true });
    console.error(`[e2e] launching ${chrome} (${options.headed ? 'headed' : 'headless'})`);
    chromeProc = startChrome(chrome, profileDir, options.headed);
    const { port: devtoolsPort, browserPath } = await waitForDevTools(profileDir, chromeProc);

    cdp = new Cdp(`ws://127.0.0.1:${devtoolsPort}${browserPath}`);
    await cdp.open();
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const attached = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const sessionId = attached.sessionId;

    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Log.enable', {}, sessionId).catch(() => { });
    await cdp.send('Browser.grantPermissions', {
      origin: devOrigin,
      permissions: ['clipboardReadWrite', 'clipboardSanitizedWrite'],
    }).catch(() => {
      console.error('[e2e] clipboard permission was not granted; the copy case asserts its UI result');
    });

    const { ctx, consoleLines } = makeContext({ cdp, sessionId, devOrigin, artifacts, strictConsole: options.strictConsole });
    const protocolErrors = [];
    cdp.on('Runtime.consoleAPICalled', (params, eventSession) => {
      if (eventSession !== sessionId) return;
      const text = (params.args ?? [])
        .map((arg) => arg.value ?? arg.description ?? arg.type ?? '')
        .join(' ');
      consoleLines.push(`${params.type}: ${text}`);
      if (params.type === 'error' || params.type === 'assert') protocolErrors.push(text);
    });
    cdp.on('Runtime.exceptionThrown', (params, eventSession) => {
      if (eventSession !== sessionId) return;
      const details = params.exceptionDetails ?? {};
      const text = details.exception?.description ?? details.text ?? 'exception';
      consoleLines.push(`exception: ${text}`);
      protocolErrors.push(text);
    });
    cdp.on('Log.entryAdded', (params, eventSession) => {
      if (eventSession !== sessionId) return;
      const entry = params.entry ?? {};
      consoleLines.push(`log ${entry.level}: ${entry.text}`);
      if (entry.level === 'error') protocolErrors.push(entry.text);
    });

    await cdp.send('Page.navigate', { url: `${devOrigin}/` }, sessionId);
    await ctx.waitFor(`document.readyState === 'complete'`, 'page load', 30_000);
    await ctx.waitFor(`typeof window.veloWeb === 'object' && window.veloWeb !== null`, 'app boot (velocore.wasm)', 40_000);

    console.error(`[e2e] running ${selected.length} case${selected.length === 1 ? '' : 's'}`);

    for (let index = 0; index < selected.length; index += 1) {
      const entry = selected[index];
      const label = `${String(index + 1).padStart(2, '0')}-${slug(entry.name)}`;
      const errorsBefore = protocolErrors.length;
      const caseStarted = Date.now();
      let timer;
      try {
        await Promise.race([
          entry.run(ctx),
          new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error(`case ${entry.name} exceeded ${options.caseTimeout}ms`)), options.caseTimeout);
          }),
        ]);
        if (options.strictConsole && protocolErrors.length > errorsBefore) {
          throw new Error(`the page logged ${protocolErrors.length - errorsBefore} error(s): ${protocolErrors.slice(errorsBefore).join(' | ').slice(0, 500)}`);
        }
        passed.push(entry.name);
        console.log(`ok   ${entry.name} (${Date.now() - caseStarted}ms)`);
      } catch (error) {
        clearTimeout(timer);
        const message = error instanceof Error ? error.message : String(error);
        failures.push({ name: entry.name, message });
        console.log(`FAIL ${entry.name} (${Date.now() - caseStarted}ms): ${message}`);
        const base = path.join(artifacts, label);
        try {
          const shot = await ctx.screenshot(`${label}.png`);
          console.error(`[e2e] screenshot: ${shot}`);
        } catch (shotError) {
          console.error(`[e2e] screenshot failed: ${shotError.message}`);
          try {
            chromeProc.kill('SIGTERM');
          } catch {
            // best effort
          }
        }
        let state = null;
        try {
          state = await ctx.state();
        } catch {
          // page may be gone
        }
        const report = {
          case: entry.name,
          description: entry.description,
          error: message,
          stack: error instanceof Error ? error.stack : null,
          url: `${devOrigin}/`,
          devOrigin,
          rexOrigin,
          state,
          console: consoleLines.slice(-200),
          devServer: logTail(devProc, 60),
          rexServer: logTail(rexProc, 60),
          artifacts,
          when: new Date().toISOString(),
        };
        fs.writeFileSync(`${base}.json`, `${JSON.stringify(report, null, 2)}\n`);
        fs.writeFileSync(`${base}.console.txt`, `${consoleLines.join('\n')}\n`);
        if (!options.keepGoing) break;
      } finally {
        clearTimeout(timer);
      }
    }

    const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1);
    const total = passed.length + failures.length;
    console.log('');
    console.log(`velo-web e2e: ${passed.length}/${total} passed in ${elapsed}s`);
    if (failures.length > 0) {
      for (const failure of failures) console.log(`  FAIL ${failure.name}: ${failure.message}`);
      console.log(`artifacts: ${artifacts}`);
      process.exitCode = 1;
    } else if (selected.length === cases.length) {
      console.log(`artifacts: ${artifacts}`);
    }
  } catch (error) {
    console.error(`[e2e] harness error: ${error instanceof Error ? error.message : String(error)}`);
    if (error instanceof Error && error.stack) console.error(error.stack.split('\n').slice(0, 6).join('\n'));
    console.error(`[e2e] dev server log:\n${logTail(devProc)}`);
    console.error(`[e2e] Rex log:\n${logTail(rexProc)}`);
    console.error(`[e2e] Chrome log:\n${logTail(chromeProc)}`);
    process.exitCode = 1;
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    await cleanup();
  }
}

await main();
