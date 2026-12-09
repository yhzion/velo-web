#!/usr/bin/env node
//! Velo web terminal performance harness: frame time for full, dirty and blink frames,
//! the 60 fps frame budget, canvas pixel sampling and a 200x60 grid scenario, measured on
//! the live dev surface. Node.js standard library + Chrome DevTools Protocol only.
//!
//! What it measures
//! ----------------
//! The terminal renderer is the product's per-frame cost: every frame a pane draws runs
//! `drawFrameTo` (src/term/render.ts), which hashes the rows, repaints changed rows and,
//! on a full frame, paints the whole grid cell by cell. This harness drives that exact
//! function in the live page against the live wasm pane and the live view's metrics:
//!
//!   full   A frame with no usable render cache: every row is painted. Sampled on a fresh
//!          canvas (the cache key includes the canvas width), so each sample pays the real
//!          full-repaint cost.
//!   dirty  A frame after a few rows changed: `drawFrameTo` hashes every row and repaints
//!          only the changed ones. The harness snapshots the live frame, recolours
//!          `--dirty-rows` rows between samples (a hash change, the same path program
//!          output takes) and draws again on the warm cache.
//!   blink  The cursor phase flips with the grid otherwise unchanged: the renderer
//!          repaints the rows the cursor sits on. The harness snapshots the live frame,
//!          forces a visible block cursor and toggles `cursorShown` per sample.
//!   idle   (diagnostic, not a gate) The same frame twice: the hash pass runs and the
//!          draw returns early. This is what the pane's 530 ms loop pays while nothing
//!          changes.
//!
//! The 200x60 scenario resizes the sandbox pane's wasm grid to exactly 200x60, writes a
//! deterministic 60-row coloured screen through the terminal core (`Pane.write`), measures
//! the same frame kinds at that size, checks that a second full render is pixel-identical
//! and that a dirty row repaints itself without touching other rows, then restores the
//! original grid. The PTY on the Rex side is not resized: frame time is a renderer
//! property of the grid, and this keeps the scenario deterministic.
//!
//! Canvas pixel sampling reads back the live pane canvas and reports the inked fraction,
//! distinct colours and a checksum, so a blank or unpainted surface cannot pass silently.
//!
//! What it starts (and what it assumes)
//! ------------------------------------
//! - Rex sandbox: reuses a server answering at `--rex` (default http://127.0.0.1:47311).
//!   When nothing answers it spawns `rex server run --listen <rex> --allow-anonymous
//!   --restore=false --websocket-origin-pattern '*' --state-dir <tmp>` and stops it.
//! - Dev server: starts `npm run dev` from this checkout on the first free port at or
//!   after `--dev-port` (default 41733), or reuses `--dev URL`. The page imports
//!   `/src/term/render.ts`, so the surface must be the Vite dev server, not a build.
//! - Chrome: `$CHROME`, else google-chrome / chromium / chromium-browser. A fresh
//!   `--user-data-dir`; headless unless `--headed`; `--remote-debugging-port=0`.
//! - `public/velocore.wasm` is gitignored and required; when missing the harness reuses a
//!   sibling velo-android build or runs `scripts/sync-core.sh` (needs zig).
//!
//! Usage
//! -----
//!   node scripts/perf.mjs                         human table, JSON on --json PATH
//!   node scripts/perf.mjs --json perf.json        write the full report
//!   node scripts/perf.mjs --json -                JSON on stdout instead of the table
//!   node scripts/perf.mjs --samples 60 --dirty-rows 8
//!   node scripts/perf.mjs --dev http://127.0.0.1:41733 --rex http://127.0.0.1:47311
//!   node scripts/perf.mjs --help
//!
//! Exit codes: 0 every threshold passed, 1 a threshold regressed, 2 bad usage or the
//! harness could not start (Rex, dev server, Chrome, page boot, measurement).

import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');
const VERSION = '1.0.0';
const DEFAULT_REX = 'http://127.0.0.1:47311';
const DEFAULT_DEV_PORT = 41733;
const DEFAULT_GRID = { cols: 200, rows: 60 };
const DEFAULT_BUDGET_MS = 1000 / 60;
const DEFAULT_SAMPLES = 40;
const DEFAULT_WARMUP = 5;
const DEFAULT_DIRTY_ROWS = 4;

const HELP = `Velo web perf ${VERSION} — terminal frame-time harness over Chrome DevTools Protocol.

Usage:
  node scripts/perf.mjs [options]

Options:
  --rex URL            Rex origin to reuse or start (default ${DEFAULT_REX}).
                       The dev server proxies /api there (vite.config.ts).
  --dev URL            Reuse a running Vite dev server instead of starting one.
  --dev-port N         First port to try for the dev server (default ${DEFAULT_DEV_PORT}).
  --chrome PATH        Chrome/Chromium binary (default $CHROME, then google-chrome,
                       chromium, chromium-browser).
  --samples N          Timed samples per frame kind (default ${DEFAULT_SAMPLES}).
  --warmup N           Discarded samples before timing (default ${DEFAULT_WARMUP}).
  --dirty-rows N       Rows recoloured between dirty samples (default ${DEFAULT_DIRTY_ROWS}).
  --grid WxH           Large-grid scenario size (default ${DEFAULT_GRID.cols}x${DEFAULT_GRID.rows}).
  --budget MS          One 60 fps frame (default ${DEFAULT_BUDGET_MS.toFixed(3)} ms;
                       overriding it changes the thresholds, not the measurement).
  --json PATH          Write the JSON report to PATH; '-' prints JSON on stdout instead
                       of the human table.
  --out DIR            Artifact directory for a failure screenshot and the raw report
                       (default <tmp>/velo-web-perf/artifacts).
  --timeout MS         Page/session readiness timeout (default 120000).
  --headed             Show a browser window (needs a display).
  --keep               Keep the Chrome profile and server logs.
  --help               Print this text and exit.

Thresholds (ms, against the p95):
  full  <= 1.00 x budget      one full repaint per 60 Hz tick
  dirty <= 0.50 x budget      a burst of changed rows inside half a tick
  blink <= 0.25 x budget      a cursor repaint inside a quarter tick
  A ${DEFAULT_GRID.cols}x${DEFAULT_GRID.rows} grid uses the same limits; its exact grid size, a
  pixel-identical repeat full render and an isolated dirty-row repaint are gated too.
  Pixel sampling must show ink and at least two distinct colours on the live canvas.

Startup assumptions:
  * Node.js 22+ (global fetch and WebSocket; no packages).
  * Rex on --rex allows the dev origin (--websocket-origin-pattern '*' for a sandbox).
  * The surface is the Vite dev server (the page imports /src/term/render.ts).
  * public/velocore.wasm exists; when missing the harness reuses a sibling build or
    runs scripts/sync-core.sh.

Exit codes: 0 pass, 1 threshold regression, 2 usage/harness failure.
`;

class UsageError extends Error { }

function parseGrid(text) {
  const match = /^(\d+)\s*[x,]\s*(\d+)$/.exec(String(text).trim());
  if (!match) throw new UsageError(`--grid must look like 200x60, got ${JSON.stringify(text)}`);
  const cols = Number(match[1]);
  const rows = Number(match[2]);
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 2 || rows < 2) {
    throw new UsageError('--grid dimensions must be integers of at least 2');
  }
  return { cols, rows };
}

function parseArgs(argv) {
  const options = {
    rex: DEFAULT_REX,
    dev: '',
    devPort: DEFAULT_DEV_PORT,
    chrome: '',
    samples: DEFAULT_SAMPLES,
    warmup: DEFAULT_WARMUP,
    dirtyRows: DEFAULT_DIRTY_ROWS,
    grid: { ...DEFAULT_GRID },
    budget: DEFAULT_BUDGET_MS,
    json: '',
    out: '',
    timeout: 120_000,
    headed: false,
    keep: false,
    help: false,
  };
  const takesValue = new Set([
    'rex', 'dev', 'dev-port', 'chrome', 'samples', 'warmup', 'dirty-rows',
    'grid', 'budget', 'json', 'out', 'timeout',
  ]);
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
        case 'samples': options.samples = Number(got); break;
        case 'warmup': options.warmup = Number(got); break;
        case 'dirty-rows': options.dirtyRows = Number(got); break;
        case 'grid': options.grid = parseGrid(got); break;
        case 'budget': options.budget = Number(got); break;
        case 'json': options.json = got; break;
        case 'out': options.out = got; break;
        case 'timeout': options.timeout = Number(got); break;
      }
      continue;
    }
    switch (flag) {
      case 'headed': options.headed = true; break;
      case 'keep': options.keep = true; break;
      case 'help': options.help = true; break;
      default: throw new UsageError(`unknown option: --${flag}`);
    }
  }
  if (!Number.isFinite(options.devPort) || options.devPort <= 0) throw new UsageError('--dev-port must be a port number');
  if (!Number.isInteger(options.samples) || options.samples < 1) throw new UsageError('--samples must be a positive integer');
  if (!Number.isInteger(options.warmup) || options.warmup < 0) throw new UsageError('--warmup must be zero or a positive integer');
  if (!Number.isInteger(options.dirtyRows) || options.dirtyRows < 1) throw new UsageError('--dirty-rows must be a positive integer');
  if (!Number.isFinite(options.budget) || options.budget < 1) throw new UsageError('--budget must be milliseconds of at least 1');
  if (!Number.isFinite(options.timeout) || options.timeout < 5000) throw new UsageError('--timeout must be milliseconds of at least 5000');
  return options;
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const round = (value, places = 3) => (value === null || value === undefined ? null : Number(value.toFixed(places)));

/* ------------------------------------------------------------------ processes */

const children = [];

function owned(name, command, args, extra = {}) {
  const child = spawn(command, args, {
    cwd: REPO_ROOT,
    env: { ...process.env, BROWSER: 'none', ...(extra.env ?? {}) },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  });
  child.veloPerfName = name;
  child.veloPerfLog = '';
  const collect = (chunk) => {
    child.veloPerfLog = (child.veloPerfLog + chunk.toString('utf8')).slice(-32_000);
  };
  child.stdout?.on('data', collect);
  child.stderr?.on('data', collect);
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
  if (!child?.veloPerfLog) return '';
  return child.veloPerfLog.trimEnd().split('\n').slice(-lines).join('\n');
}

async function stopAll() {
  await Promise.all(children.map((child) => stopChild(child)));
}

/* ------------------------------------------------------------------ startup */

function ensureCore() {
  const wasm = path.join(REPO_ROOT, 'public', 'velocore.wasm');
  if (fs.existsSync(wasm)) return;
  const candidates = [
    process.env.VELO_ANDROID,
    path.resolve(REPO_ROOT, '..', 'velo-android'),
    path.resolve(REPO_ROOT, '..', '..', 'velo-android'),
  ].filter(Boolean);
  const checkout = candidates.find((candidate) => fs.existsSync(path.join(candidate, 'native')));
  const built = checkout && path.join(checkout, 'native', 'zig-out', 'wasm', 'velocore.wasm');
  if (built && fs.existsSync(built)) {
    fs.copyFileSync(built, wasm);
    console.error(`[perf] public/velocore.wasm is missing; copied ${built}`);
    return;
  }
  const script = path.join(REPO_ROOT, 'scripts', 'sync-core.sh');
  if (!fs.existsSync(script)) throw new Error(`public/velocore.wasm is missing and ${script} does not exist`);
  console.error('[perf] public/velocore.wasm is missing; running scripts/sync-core.sh');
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
  const candidates = explicit
    ? [explicit]
    : [process.env.CHROME, 'google-chrome', 'chromium', 'chromium-browser', 'google-chrome-stable'].filter(Boolean);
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

/* ------------------------------------------------------------------ page helpers */

function makePage(cdp, sessionId, artifacts) {
  const consoleLines = [];
  const send = (method, params) => cdp.send(method, params, sessionId);

  const ctx = {
    get console() {
      return consoleLines;
    },
    log(message) {
      console.error(`[perf]   ${message}`);
    },
    async eval(expression) {
      const result = await send('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
        userGesture: true,
        timeout: 120_000,
      });
      if (result.exceptionDetails) {
        const details = result.exceptionDetails;
        const description = details.exception?.description ?? details.text ?? 'unknown exception';
        throw new Error(`page eval failed: ${String(description)}`);
      }
      return result.result?.value;
    },
    async waitFor(expression, label, timeoutMs = 30_000) {
      const started = Date.now();
      let lastError;
      while (Date.now() - started < timeoutMs) {
        try {
          if (await ctx.eval(expression)) return true;
        } catch (error) {
          lastError = error;
        }
        await sleep(120);
      }
      const hint = lastError ? `: ${String(lastError.message).split('\n')[0]}` : '';
      throw new Error(`timed out after ${timeoutMs}ms waiting for ${label}${hint}`);
    },
    async screenshot(name) {
      const result = await send('Page.captureScreenshot', { format: 'png', fromSurface: true });
      const file = path.join(artifacts, name);
      fs.writeFileSync(file, Buffer.from(result.data, 'base64'));
      return file;
    },
  };

  return { ctx, consoleLines };
}

/* ------------------------------------------------------------------ in-page measurement */

// Everything inside this function runs in the page (its source is serialized into an
// evaluate call), so it must not reference anything from this module. It resolves the
// product renderer through Vite, measures the live pane, and returns raw arrays; the
// statistics, thresholds and exit code live in Node.
async function measureInPage(args) {
  const render = await import('/src/term/render.ts');
  const drawFrameTo = render.drawFrameTo;
  if (typeof drawFrameTo !== 'function') throw new Error('the dev surface did not export drawFrameTo');

  const app = window.veloWeb;
  if (!app || !app.client) throw new Error('window.veloWeb is not booted');
  const client = app.client;
  if (!client.panes || client.panes.size === 0) throw new Error('the client has no terminal pane');
  const win = typeof client.activeWindow === 'function' ? client.activeWindow() : null;
  const ids = [...client.panes.keys()];
  const blockId = win && win.focused_block_id && client.panes.has(win.focused_block_id)
    ? win.focused_block_id
    : ids[0];
  const state = client.panes.get(blockId);
  const pane = state && state.pane;
  if (!pane) throw new Error('the pane has no wasm terminal');

  const views = app.views instanceof Map ? [...app.views.values()] : [];
  const view = views.find((candidate) => candidate && candidate.state && candidate.state.blockId === blockId)
    || views[0]
    || null;
  if (!view || !view.metrics) throw new Error('the pane has no mounted TerminalView');
  const metrics = view.metrics;
  const dpr = view.dpr || Math.min(window.devicePixelRatio || 1, 2);
  const fontPx = view.fontPx;

  const samples = args.samples;
  const warmup = args.warmup;
  const dirtyRows = args.dirtyRows;
  const grid = args.grid;
  const CELL = 24;
  const PALETTE = [0x7fa6f5, 0x30d158, 0xff9f0a, 0xff453a, 0xf5f8fe, 0x63a2f6, 0xc2c3c9, 0x7fa6f5];

  // --- frame helpers ---------------------------------------------------------------

  function cloneFrame(frame) {
    const bytes = new Uint8Array(
      frame.cells.view.buffer,
      frame.cells.view.byteOffset,
      frame.cells.view.byteLength,
    ).slice();
    const clone = {
      summary: { ...frame.summary },
      cells: {
        cols: frame.cells.cols,
        rows: frame.cells.rows,
        view: new DataView(bytes.buffer),
        text: frame.cells.text.slice(),
      },
    };
    // drawFrameTo takes a pane, not a frame: the snapshot answers with itself.
    clone.frame = () => clone;
    return clone;
  }

  function cellBase(frame, row, col) {
    return (row * frame.cells.cols + col) * CELL;
  }

  function rowHasText(frame, row) {
    const view = frame.cells.view;
    for (let col = 0; col < frame.cells.cols; col += 1) {
      const base = cellBase(frame, row, col);
      if (view.getUint8(base + 12) === 0) continue;
      if (view.getUint32(base + 20, true) > 0) return true;
    }
    return false;
  }

  function pickRows(frame, count) {
    const rows = [];
    for (let row = 1; row < frame.cells.rows && rows.length < count; row += 1) {
      if (rowHasText(frame, row)) rows.push(row);
    }
    for (let row = 1; row < frame.cells.rows && rows.length < count; row += 1) {
      if (!rows.includes(row)) rows.push(row);
    }
    return rows.slice(0, count);
  }

  function recolorRows(frame, rows, seed) {
    const view = frame.cells.view;
    for (const row of rows) {
      for (let col = 0; col < frame.cells.cols; col += 1) {
        const base = cellBase(frame, row, col);
        view.setUint32(base, PALETTE[(seed + row + col) % PALETTE.length], true);
      }
    }
  }

  function makeSurface(cols, rows, cellW, cellH) {
    const width = Math.max(1, Math.round(cols * cellW * dpr));
    const height = Math.max(1, Math.round(rows * cellH * dpr));
    let canvas;
    if (typeof OffscreenCanvas === 'function') {
      canvas = new OffscreenCanvas(width, height);
    } else {
      canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
    }
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('no 2d context for the measurement surface');
    context.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { canvas, ctx: context };
  }


  // --- frame kinds -----------------------------------------------------------------

  function measureFull(target, cols, rows) {
    const surface = makeSurface(cols, rows, metrics.cellW, metrics.cellH);
    const baseWidth = surface.canvas.width;
    const times = [];
    for (let index = 0; index < samples + warmup; index += 1) {
      // The render cache is keyed on the canvas size: alternating by one pixel makes every
      // sample a full repaint, the cost of a first draw, a resize or a new metrics object.
      surface.canvas.width = baseWidth + (index % 2);
      surface.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const started = performance.now();
      drawFrameTo(surface.ctx, target, metrics, { cursorShown: false });
      const elapsed = performance.now() - started;
      if (index >= warmup) times.push(elapsed);
    }
    return times;
  }

  function measureDirty(frame, rows) {
    const surface = makeSurface(frame.cells.cols, frame.cells.rows, metrics.cellW, metrics.cellH);
    const working = cloneFrame(frame);
    const targets = pickRows(working, rows);
    drawFrameTo(surface.ctx, working, metrics, { cursorShown: false });
    for (let index = 0; index < warmup; index += 1) {
      recolorRows(working, targets, index * PALETTE.length + index);
      drawFrameTo(surface.ctx, working, metrics, { cursorShown: false });
    }
    const times = [];
    for (let index = 0; index < samples; index += 1) {
      recolorRows(working, targets, warmup + index + 1);
      const started = performance.now();
      drawFrameTo(surface.ctx, working, metrics, { cursorShown: false });
      times.push(performance.now() - started);
    }
    return { times, rows: targets };
  }

  function measureBlink(frame) {
    const working = cloneFrame(frame);
    const cursorRow = pickRows(working, 1)[0] ?? 0;
    working.summary.cursorVisible = true;
    working.summary.cursorBlink = true;
    working.summary.cursorShape = 0;
    working.summary.cursorColor = 0xf5f8fe;
    working.summary.cursorX = Math.min(5, working.cells.cols - 1);
    working.summary.cursorY = cursorRow;
    const surface = makeSurface(working.cells.cols, working.cells.rows, metrics.cellW, metrics.cellH);
    let shown = true;
    drawFrameTo(surface.ctx, working, metrics, { cursorShown: shown });
    for (let index = 0; index < warmup; index += 1) {
      shown = !shown;
      drawFrameTo(surface.ctx, working, metrics, { cursorShown: shown });
    }
    const times = [];
    for (let index = 0; index < samples; index += 1) {
      shown = !shown;
      const started = performance.now();
      drawFrameTo(surface.ctx, working, metrics, { cursorShown: shown });
      times.push(performance.now() - started);
    }
    return { times, row: cursorRow };
  }

  function measureIdle(frame) {
    const surface = makeSurface(frame.cells.cols, frame.cells.rows, metrics.cellW, metrics.cellH);
    const working = cloneFrame(frame);
    drawFrameTo(surface.ctx, working, metrics, { cursorShown: false });
    for (let index = 0; index < warmup; index += 1) {
      drawFrameTo(surface.ctx, working, metrics, { cursorShown: false });
    }
    const times = [];
    for (let index = 0; index < samples; index += 1) {
      const started = performance.now();
      drawFrameTo(surface.ctx, working, metrics, { cursorShown: false });
      times.push(performance.now() - started);
    }
    return times;
  }

  // --- pixel sampling --------------------------------------------------------------

  function samplePixels(ctx, width, height, background) {
    const image = ctx.getImageData(0, 0, width, height).data;
    const bgR = (background >>> 16) & 0xff;
    const bgG = (background >>> 8) & 0xff;
    const bgB = background & 0xff;
    const stepX = Math.max(1, Math.floor(width / 480));
    const stepY = Math.max(1, Math.floor(height / 480));
    let total = 0;
    let ink = 0;
    let checksum = 0x811c9dc5;
    const colors = new Set();
    for (let y = 0; y < height; y += stepY) {
      for (let x = 0; x < width; x += stepX) {
        const offset = (y * width + x) * 4;
        const r = image[offset];
        const g = image[offset + 1];
        const b = image[offset + 2];
        colors.add(((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3));
        if (Math.abs(r - bgR) + Math.abs(g - bgG) + Math.abs(b - bgB) > 24) ink += 1;
        checksum = Math.imul(checksum ^ ((r << 16) | (g << 8) | b), 0x01000193) >>> 0;
        total += 1;
      }
    }
    return {
      sampled: total,
      paintedFraction: total === 0 ? 0 : ink / total,
      distinctColors: colors.size,
      checksum: `0x${checksum.toString(16).padStart(8, '0')}`,
      width,
      height,
    };
  }

  function sampleLiveCanvas() {
    if (!view.canvas || view.canvas.width < 8 || view.canvas.height < 8) {
      throw new Error('the live pane canvas has no size');
    }
    if (typeof view.draw === 'function') {
      try {
        view.draw();
      } catch {
        // Read what the app has already painted.
      }
    }
    const context = view.canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('the live pane canvas has no 2d context');
    return samplePixels(context, view.canvas.width, view.canvas.height, frameBackground);
  }

  function pixelCorrectness(frame, row) {
    const cols = frame.cells.cols;
    const rows = frame.cells.rows;
    const source = typeof frame.frame === 'function' ? frame : { frame: () => frame };
    const first = makeSurface(cols, rows, metrics.cellW, metrics.cellH);
    drawFrameTo(first.ctx, source, metrics, { cursorShown: false });
    const a = first.ctx.getImageData(0, 0, first.canvas.width, first.canvas.height);
    const second = makeSurface(cols, rows, metrics.cellW, metrics.cellH);
    drawFrameTo(second.ctx, source, metrics, { cursorShown: false });
    const b = second.ctx.getImageData(0, 0, second.canvas.width, second.canvas.height);

    let repeatDiff = 0;
    for (let index = 0; index < a.data.length; index += 4) {
      if (a.data[index] !== b.data[index]
        || a.data[index + 1] !== b.data[index + 1]
        || a.data[index + 2] !== b.data[index + 2]) repeatDiff += 1;
    }

    const working = cloneFrame(frame);
    recolorRows(working, [row], 3);
    drawFrameTo(first.ctx, working, metrics, { cursorShown: false });
    const c = first.ctx.getImageData(0, 0, first.canvas.width, first.canvas.height);

    const width = first.canvas.width;
    const y0 = Math.max(0, Math.floor(row * metrics.cellH * dpr));
    const y1 = Math.min(first.canvas.height, Math.ceil((row + 1) * metrics.cellH * dpr));
    let changedRowDiff = 0;
    let untouchedDiff = 0;
    for (let y = 0; y < first.canvas.height; y += 1) {
      const inRow = y >= y0 && y < y1;
      for (let x = 0; x < width; x += 1) {
        const offset = (y * width + x) * 4;
        const differs = a.data[offset] !== c.data[offset]
          || a.data[offset + 1] !== c.data[offset + 1]
          || a.data[offset + 2] !== c.data[offset + 2];
        if (!differs) continue;
        if (inRow) changedRowDiff += 1;
        else untouchedDiff += 1;
      }
    }

    return {
      repeatDiff,
      changedRowDiff,
      untouchedDiff,
      row,
      band: [y0, y1],
      width,
      height: first.canvas.height,
    };
  }

  // --- the 200x60 screen -----------------------------------------------------------

  function fillGrid(cols, rows) {
    const esc = '\x1b[';
    const palette = [33, 39, 45, 51, 75, 81, 87, 111, 117, 123, 147, 153, 159, 183, 189, 195];
    let script = `${esc}2J${esc}H${esc}?25l`;
    for (let row = 0; row < rows; row += 1) {
      script += `${esc}${row + 1};1H`;
      script += `${esc}38;5;${palette[row % palette.length]}m`;
      if (row % 3 === 1) script += `${esc}1m`;
      if (row % 7 === 2) script += `${esc}3m`;
      const unit = `VELO-PERF ${row % 10}`;
      let line = `row ${String(row).padStart(2, '0')} `;
      while (line.length + unit.length + 1 < cols) line += unit;
      script += line;
      script += `${esc}0m`;
    }
    script += `${esc}${Math.max(1, Math.floor(rows / 2))};5H${esc}?25h`;
    pane.write(script);
  }

  // --- run -------------------------------------------------------------------------

  pane.write('\r\nVELO-PERF live frame\r\n');
  const liveFrame = pane.frame();
  const liveGrid = { cols: liveFrame.summary.cols, rows: liveFrame.summary.rows };
  const frameBackground = liveFrame.summary.defaultBg;
  const livePixels = sampleLiveCanvas();
  const liveFull = measureFull(pane, liveGrid.cols, liveGrid.rows);
  const liveDirty = measureDirty(liveFrame, dirtyRows);
  const liveBlink = measureBlink(liveFrame);
  const liveIdle = measureIdle(liveFrame);
  const live = {
    grid: liveGrid,
    colspan: 'live',
    frames: {
      full: liveFull,
      dirty: liveDirty.times,
      blink: liveBlink.times,
      idle: liveIdle,
    },
    dirtyRows: liveDirty.rows,
    blinkRow: liveBlink.row,
    pixels: livePixels,
  };

  // Large grid: resize the sandbox pane's wasm grid, fill it through the terminal core,
  // and measure the same frame kinds at exactly `grid.cols` x `grid.rows`.
  const original = { cols: liveGrid.cols, rows: liveGrid.rows };
  let large;
  try {
    pane.resize(grid.cols, grid.rows, Math.round(metrics.cellW), Math.round(metrics.cellH));
    pane.setSurface(grid.cols * metrics.cellW, grid.rows * metrics.cellH);
    fillGrid(grid.cols, grid.rows);
    const bigFrame = pane.frame();
    const bigGrid = { cols: bigFrame.summary.cols, rows: bigFrame.summary.rows };
    const bigFull = measureFull(pane, bigGrid.cols, bigGrid.rows);
    const bigDirty = measureDirty(bigFrame, dirtyRows);
    const bigBlink = measureBlink(bigFrame);
    const bigIdle = measureIdle(bigFrame);
    const dirtyRow = bigDirty.rows[0] ?? 1;
    const correctness = pixelCorrectness(bigFrame, dirtyRow);
    large = {
      expected: { ...grid },
      grid: bigGrid,
      frames: {
        full: bigFull,
        dirty: bigDirty.times,
        blink: bigBlink.times,
        idle: bigIdle,
      },
      dirtyRows: bigDirty.rows,
      blinkRow: bigBlink.row,
      correctness,
    };
  } finally {
    pane.resize(original.cols, original.rows, Math.round(metrics.cellW), Math.round(metrics.cellH));
    pane.setSurface(original.cols * metrics.cellW, original.rows * metrics.cellH);
  }

  return {
    fontPx,
    cellW: metrics.cellW,
    cellH: metrics.cellH,
    dpr,
    blockId,
    live,
    large,
    liveCanvas: {
      width: view.canvas ? view.canvas.width : 0,
      height: view.canvas ? view.canvas.height : 0,
    },
    samples,
    warmup,
    dirtyRows,
    grid,
  };
}

/* ------------------------------------------------------------------ statistics */

function summarize(values) {
  if (!Array.isArray(values) || values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const count = sorted.length;
  const percentile = (p) => {
    const rank = Math.min(count - 1, Math.max(0, Math.ceil(p * count) - 1));
    return sorted[rank];
  };
  const mean = sorted.reduce((sum, value) => sum + value, 0) / count;
  return {
    count,
    min: round(sorted[0]),
    median: round(percentile(0.5)),
    mean: round(mean),
    p95: round(percentile(0.95)),
    max: round(sorted[count - 1]),
  };
}

function check(id, group, metric, value, limit, op, unit, note = '') {
  let ok;
  switch (op) {
    case '<=': ok = Number(value) <= Number(limit); break;
    case '>=': ok = Number(value) >= Number(limit); break;
    case '===': ok = Number(value) === Number(limit); break;
    default: throw new Error(`unknown check operator ${op}`);
  }
  return { id, group, metric, value, limit, op, unit, ok, note };
}

/* ------------------------------------------------------------------ report */

function buildReport({ options, raw, environment, startedAt, finishedAt }) {
  const budget = options.budget;
  const live = raw.live;
  const large = raw.large;
  const liveFrames = {
    full: summarize(live.frames.full),
    dirty: summarize(live.frames.dirty),
    blink: summarize(live.frames.blink),
    idle: summarize(live.frames.idle),
  };
  const largeFrames = {
    full: summarize(large.frames.full),
    dirty: summarize(large.frames.dirty),
    blink: summarize(large.frames.blink),
    idle: summarize(large.frames.idle),
  };

  const checks = [
    check('live.full.p95', 'live', 'p95 full frame', liveFrames.full?.p95, round(budget, 3), '<=', 'ms', 'one 60 Hz tick'),
    check('live.dirty.p95', 'live', 'p95 dirty frame', liveFrames.dirty?.p95, round(budget * 0.5, 3), '<=', 'ms', 'half a tick'),
    check('live.blink.p95', 'live', 'p95 blink frame', liveFrames.blink?.p95, round(budget * 0.25, 3), '<=', 'ms', 'quarter tick'),
    {
      id: 'large.grid.exact',
      group: 'large',
      metric: 'measured grid',
      value: `${large.grid.cols}x${large.grid.rows}`,
      limit: `${large.expected.cols}x${large.expected.rows}`,
      op: '===',
      unit: 'cells',
      ok: large.grid.cols === large.expected.cols && large.grid.rows === large.expected.rows,
      note: 'the pane must resize to the requested grid',
    },
    check('large.full.p95', 'large', 'p95 full frame', largeFrames.full?.p95, round(budget, 3), '<=', 'ms', 'one 60 Hz tick'),
    check('large.dirty.p95', 'large', 'p95 dirty frame', largeFrames.dirty?.p95, round(budget * 0.5, 3), '<=', 'ms', 'half a tick'),
    check('large.blink.p95', 'large', 'p95 blink frame', largeFrames.blink?.p95, round(budget * 0.25, 3), '<=', 'ms', 'quarter tick'),
    check('live.pixels.painted', 'pixels', 'inked fraction', round(live.pixels.paintedFraction, 4), 0.001, '>=', 'fraction', 'the live canvas must show terminal ink'),
    check('live.pixels.colors', 'pixels', 'distinct colours', live.pixels.distinctColors, 3, '>=', 'colours', 'the live canvas must not be monochrome'),
    check('large.pixels.repeat', 'pixels', 'repeat full-frame diff', large.correctness.repeatDiff, 0, '===', 'pixels', 'two fresh full renders must match'),
    check('large.pixels.changedRow', 'pixels', 'changed-row diff', large.correctness.changedRowDiff, 1, '>=', 'pixels', 'a dirty row must repaint'),
    check('large.pixels.untouched', 'pixels', 'untouched-rows diff', large.correctness.untouchedDiff, 0, '===', 'pixels', 'a dirty row must not repaint other rows'),
  ];


  const verdict = checks.every((entry) => entry.ok) ? 'pass' : 'fail';
  return {
    version: VERSION,
    tool: 'velo-web-perf',
    startedAt,
    finishedAt,
    environment,
    surface: {
      blockId: raw.blockId,
      fontPx: round(raw.fontPx, 2),
      cellW: round(raw.cellW, 3),
      cellH: round(raw.cellH, 3),
      dpr: raw.dpr,
      canvas: raw.liveCanvas,
      grid: raw.live.grid,
      samples: raw.samples,
      warmup: raw.warmup,
      dirtyRows: raw.dirtyRows,
    },
    budget: {
      frameMs: round(budget, 3),
      fullLimitMs: round(budget, 3),
      dirtyLimitMs: round(budget * 0.5, 3),
      blinkLimitMs: round(budget * 0.25, 3),
    },
    scenarios: {
      live: {
        grid: live.grid,
        frames: liveFrames,
        dirtyRows: live.dirtyRows,
        blinkRow: live.blinkRow,
        pixels: live.pixels,
      },
      large: {
        expected: large.expected,
        grid: large.grid,
        frames: largeFrames,
        dirtyRows: large.dirtyRows,
        blinkRow: large.blinkRow,
        correctness: large.correctness,
      },
    },
    checks,
    verdict,
  };
}

function formatMs(value) {
  if (value === null || value === undefined) return '-';
  return `${Number(value).toFixed(2)}ms`;
}

function printTable(report) {
  const { environment, surface } = report;
  console.log(`velo-web perf ${report.version}  (dev ${environment.devOrigin}, chrome ${environment.chrome || '?'}, node ${environment.node})`);
  console.log(`surface pane ${surface.blockId}  grid ${surface.grid.cols}x${surface.grid.rows}  cell ${surface.cellW.toFixed(2)}x${surface.cellH.toFixed(2)}px  font ${surface.fontPx}px  dpr ${surface.dpr}`);
  console.log('');
  const budgetLabel = `of ${report.budget.frameMs.toFixed(1)}ms`;
  const header = ['scenario', 'grid', 'frame', 'n', 'median', 'p95', 'max', budgetLabel, 'verdict'];
  const rows = [header];
  const scenarioRows = [
    ['live', report.scenarios.live.grid, report.scenarios.live.frames],
    ['large', report.scenarios.large.grid, report.scenarios.large.frames],
  ];
  for (const [name, grid, frames] of scenarioRows) {
    let first = true;
    for (const kind of ['full', 'dirty', 'blink', 'idle']) {
      const stats = frames[kind];
      if (!stats) continue;
      const limit = kind === 'idle' ? null : report.budget[`${kind}LimitMs`];
      const ok = limit === null ? null : stats.p95 <= limit;
      const share = kind === 'idle' ? '-' : `${((stats.p95 / report.budget.frameMs) * 100).toFixed(0)}%`;
      rows.push([
        first ? name : '',
        first ? `${grid.cols}x${grid.rows}` : '',
        kind,
        String(stats.count),
        formatMs(stats.median),
        formatMs(stats.p95),
        formatMs(stats.max),
        share,
        ok === null ? 'info' : ok ? 'PASS' : 'FAIL',
      ]);
      first = false;
    }
  }
  const widths = header.map((_, column) => Math.max(...rows.map((row) => row[column].length)));
  const right = new Set([3, 4, 5, 6, 7]);
  for (const row of rows) {
    console.log(row
      .map((cell, column) => (right.has(column) ? cell.padStart(widths[column]) : cell.padEnd(widths[column])))
      .join('  ')
      .trimEnd());
  }

  const pixels = report.scenarios.live.pixels;
  console.log('');
  console.log(`pixels   live  inked ${(pixels.paintedFraction * 100).toFixed(2)}%  colours ${pixels.distinctColors}  checksum ${pixels.checksum}  ${report.checks.find((entry) => entry.id === 'live.pixels.painted').ok ? 'PASS' : 'FAIL'}`);
  const correct = report.scenarios.large.correctness;
  console.log(`correct  large repeat ${correct.repeatDiff}px  changed row ${correct.changedRowDiff}px (row ${correct.row})  untouched ${correct.untouchedDiff}px  ${report.checks.filter((entry) => entry.group === 'pixels' && entry.id.startsWith('large.')).every((entry) => entry.ok) ? 'PASS' : 'FAIL'}`);
  console.log('');
  const failed = report.checks.filter((entry) => !entry.ok);
  for (const entry of failed) {
    console.log(`FAIL ${entry.id}: ${entry.metric} ${entry.value}${entry.unit === 'ms' ? 'ms' : ''} ${entry.op} ${entry.limit}${entry.unit === 'ms' ? 'ms' : ''}${entry.note ? ` (${entry.note})` : ''}`);
  }
  console.log(`verdict: ${report.verdict.toUpperCase()} (exit ${report.verdict === 'pass' ? 0 : 1})`);
}

/* ------------------------------------------------------------------ run */

async function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof UsageError)) throw error;
    console.error(`[perf] ${error.message}\n`);
    console.error(HELP);
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log(HELP);
    return;
  }

  const startedAt = new Date().toISOString();
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'velo-web-perf-'));
  const artifacts = options.out ? path.resolve(options.out) : path.join(tmpRoot, 'artifacts');
  fs.mkdirSync(artifacts, { recursive: true });

  let rexProc = null;
  let devProc = null;
  let chromeProc = null;
  let cdp = null;
  let page = null;
  let preserveArtifacts = false;

  const cleanup = async () => {
    cdp?.close();
    await stopAll();
    if (!options.keep && !preserveArtifacts) {
      try {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
      } catch {
        // best effort
      }
    } else {
      console.error(`[perf] kept ${tmpRoot}`);
    }
  };

  const onSignal = () => {
    void cleanup().finally(() => process.exit(130));
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  try {

    const rexOrigin = options.rex.replace(/\/+$/, '');
    if (await reachable(`${rexOrigin}/llms.txt`)) {
      console.error(`[perf] reusing the Rex server at ${rexOrigin}`);
    } else {
      console.error(`[perf] starting a Rex sandbox at ${rexOrigin}`);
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
      console.error(`[perf] reusing the dev server at ${devOrigin}`);
    } else {
      ensureCore();
      const port = await pickPort(options.devPort);
      devOrigin = `http://127.0.0.1:${port}`;
      console.error(`[perf] starting the Vite dev server at ${devOrigin}`);
      devProc = owned('vite', 'npm', ['run', 'dev', '--', '--host', '127.0.0.1', '--port', String(port), '--strictPort', '--bypass-lock']);
      await waitForHttp(`${devOrigin}/`, 60_000, 'Vite dev server', devProc);
    }

    const chrome = findChrome(options.chrome);
    const profileDir = path.join(tmpRoot, 'chrome-profile');
    fs.mkdirSync(profileDir, { recursive: true });
    console.error(`[perf] launching ${chrome} (${options.headed ? 'headed' : 'headless'})`);
    chromeProc = startChrome(chrome, profileDir, options.headed);
    const { port: devtoolsPort, browserPath } = await waitForDevTools(profileDir, chromeProc);

    cdp = new Cdp(`ws://127.0.0.1:${devtoolsPort}${browserPath}`);
    await cdp.open();
    const browser = await cdp.send('Browser.getVersion');
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    const attached = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
    const sessionId = attached.sessionId;
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Log.enable', {}, sessionId).catch(() => { });

    const made = makePage(cdp, sessionId, artifacts);
    page = made.ctx;
    cdp.on('Runtime.exceptionThrown', (params, eventSession) => {
      if (eventSession !== sessionId) return;
      const details = params.exceptionDetails ?? {};
      made.consoleLines.push(`exception: ${details.exception?.description ?? details.text ?? 'exception'}`);
    });
    cdp.on('Log.entryAdded', (params, eventSession) => {
      if (eventSession !== sessionId) return;
      const entry = params.entry ?? {};
      made.consoleLines.push(`log ${entry.level}: ${entry.text}`);
    });

    await cdp.send('Page.navigate', { url: `${devOrigin}/` }, sessionId);
    await page.waitFor(`document.readyState === 'complete'`, 'page load', 30_000);
    await page.waitFor(`typeof window.veloWeb === 'object' && window.veloWeb !== null`, 'app boot (velocore.wasm)', 60_000);
    await page.waitFor(`import('/src/term/render.ts').then((module) => typeof module.drawFrameTo === 'function').catch(() => false)`, 'the renderer module on the dev surface', 30_000);
    console.error('[perf] page booted; connecting to the Rex sandbox');

    // Connect and open one terminal session through the app's own controls.
    await page.eval(`(() => {
      const field = document.querySelector('#address');
      const button = document.querySelector('#connect-button');
      if (!field || !button) throw new Error('the connect form is missing');
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
      setter.call(field, ${JSON.stringify(devOrigin)});
      field.dispatchEvent(new Event('input', { bubbles: true }));
      button.click();
      return true;
    })()`);
    await page.waitFor(`window.veloWeb.client.status === 'ready'`, 'client ready', 30_000);

    const before = await page.eval(`window.veloWeb.client.sessions.length`);
    await page.eval(`document.querySelector('#new-session').click()`);
    await page.waitFor(`window.veloWeb.client.sessions.length >= ${before + 1}`, 'a new session', 20_000);
    await page.waitFor(`window.veloWeb.client.selectedSessionId !== null`, 'the session selected', 20_000);
    const viewReady = await page.eval(`Boolean(window.veloWeb.client.view) && (window.veloWeb.client.view.windows || []).length >= 1`).catch(() => false);
    if (!viewReady) {
      const selected = await page.eval(`window.veloWeb.client.selectedSessionId`);
      console.error('[perf] session.attach envelope not unwrapped by the app; calling client.refreshView()');
      await page.eval(`window.veloWeb.client.refreshView(${JSON.stringify(selected)})`);
    }
    await page.waitFor(`window.veloWeb.client.panes.size >= 1`, 'a terminal pane', 30_000);
    await page.waitFor(`document.querySelectorAll('.pane-canvas').length >= 1`, 'the pane canvas mounted', 30_000);
    await page.waitFor(`(() => {
      const views = window.veloWeb.views;
      if (!(views instanceof Map)) return false;
      return [...views.values()].some((view) => view && view.canvas && view.canvas.width > 8 && view.metrics);
    })()`, 'a measureable TerminalView', 30_000);
    await page.waitFor(`(() => {
      const client = window.veloWeb.client;
      const ids = [...client.panes.keys()];
      return ids.some((id) => client.panes.get(id).pane.text().length > 0);
    })()`, 'terminal text', 60_000);
    console.error('[perf] session ready; measuring');
    const raw = await page.eval(`(${measureInPage.toString()})(${JSON.stringify({
      samples: options.samples,
      warmup: options.warmup,
      dirtyRows: options.dirtyRows,
      grid: options.grid,
    })})`);
    if (!raw || !raw.live || !raw.large) throw new Error('the page returned no measurements');

    const environment = {
      node: process.version,
      platform: `${os.platform()} ${os.release()} (${process.arch})`,
      cpu: os.cpus()[0]?.model?.trim() ?? 'unknown',
      chrome: browser.product,
      devOrigin,
      rexOrigin,
      headed: options.headed,
    };
    const report = buildReport({
      options,
      raw,
      environment,
      startedAt,
      finishedAt: new Date().toISOString(),
    });
    const failed = report.checks.filter((entry) => !entry.ok);

    if (options.json === '-') {
      console.log(JSON.stringify(report, null, 2));
    } else {
      printTable(report);
    }

    fs.writeFileSync(path.join(artifacts, 'perf.json'), `${JSON.stringify(report, null, 2)}\n`);
    if (options.json && options.json !== '-') {
      fs.mkdirSync(path.dirname(path.resolve(options.json)), { recursive: true });
      fs.writeFileSync(path.resolve(options.json), `${JSON.stringify(report, null, 2)}\n`);
      console.error(`[perf] JSON written to ${path.resolve(options.json)}`);
    }
    if (options.keep || options.out) console.error(`[perf] artifacts: ${artifacts}`);

    if (failed.length > 0) {
      preserveArtifacts = true;
      try {
        const shot = await page.screenshot('perf-failure.png');
        console.error(`[perf] failure screenshot: ${shot}`);
      } catch {
        // The page may be gone; the JSON report is the primary evidence.
      }
      console.error(`[perf] failure artifacts: ${artifacts}`);
      process.exitCode = 1;
    } else {
      process.exitCode = 0;
    }
  } catch (error) {
    preserveArtifacts = true;
    console.error(`[perf] harness error: ${error instanceof Error ? error.message : String(error)}`);
    if (error instanceof Error && error.stack) console.error(error.stack.split('\n').slice(0, 8).join('\n'));
    if (page) {
      try {
        const shot = await page.screenshot('perf-failure.png');
        console.error(`[perf] screenshot: ${shot}`);
      } catch {
        // best effort
      }
    }
    console.error(`[perf] failure artifacts: ${artifacts}`);
    console.error(`[perf] dev server log:\n${logTail(devProc)}`);
    console.error(`[perf] Rex log:\n${logTail(rexProc)}`);
    console.error(`[perf] Chrome log:\n${logTail(chromeProc)}`);
    process.exitCode = 2;
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    await cleanup();
  }
}

await main();
