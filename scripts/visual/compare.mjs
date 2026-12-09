#!/usr/bin/env node
//! Visual comparison harness: capture a web state over Chrome DevTools Protocol and
//! either pixel-diff it against the Android reference or, when no reference exists,
//! run the token/structural checklist fallback.
//!
//! Node stdlib only. Chrome is driven through CDP; PNGs are decoded/encoded with zlib.
//! See docs/visual/compare.md for the threshold policy, state presets and report schema.

import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync, inflateSync } from 'node:zlib';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const REPORT_VERSION = 1;

const DEFAULTS = {
  url: 'http://127.0.0.1:41731/',
  referenceDir: 'docs/visual/android',
  reportDir: 'docs/visual/report',
  checklistDir: 'docs/visual/checklists',
  tokens: 'docs/design/tokens.json',
  viewport: '412x915',
  dpr: 1,
  threshold: 0.005,
  regionThreshold: 0.02,
  channelTolerance: 0,
  regions: '4x8',
  settle: 250,
  timeout: 30000,
  mode: 'auto',
};

// States that exist in the static shell today. Unknown states are allowed; they get the
// generic shell checks and whatever selector the caller passes with --wait-for.
const STATE_PRESETS = {
  shell: {
    waitFor: ['#app', '#workspace'],
    elements: ['#sidebar', '#tabs', '#toolbar', '#panes'],
  },
  connect: {
    waitFor: ['#connect-form', '#connect-button'],
    elements: ['#address', '#connect-button', '#connection', '#sessions'],
  },
};

const BASE_CHECKS = [
  { id: 'shell.app', selector: '#app', visible: true },
  { id: 'shell.sidebar', selector: '#sidebar', visible: true, width: [196, 320] },
  { id: 'shell.workspace', selector: '#workspace', visible: true },
  { id: 'shell.tabs', selector: '#tabs', visible: true },
  { id: 'shell.toolbar', selector: '#toolbar', visible: true },
  { id: 'shell.panes', selector: '#panes', visible: true },
  { id: 'chrome.sidebar-border', selector: '#sidebar', property: 'borderRightWidth', equals: '1px' },
  { id: 'chrome.toolbar-border', selector: '#toolbar', property: 'borderBottomWidth', equals: '1px' },
  { id: 'chrome.body-font-size', selector: 'body', property: 'fontSize', between: [11, 14] },
  { id: 'chrome.toolbar-button-size', selector: '#toolbar button', property: 'fontSize', between: [10, 14] },
  { id: 'page.lang', attribute: 'html.lang', equals: 'ko' },
  { id: 'page.title', attribute: 'document.title', truthy: true },
  { id: 'page.background', selector: 'body', property: 'backgroundColor', opaque: true },
];

const CONTRAST_CHECKS = [
  { id: 'contrast.body-text', fg: ['--fg', '--foreground'], bg: ['--bg', '--background'], min: 4.5, fallbackBody: true },
  { id: 'contrast.muted', fg: ['--muted', '--muted-fg'], bg: ['--bg', '--background'], min: 3 },
  { id: 'contrast.accent', fg: ['--accent'], bg: ['--bg', '--background'], min: 3 },
  { id: 'contrast.danger', fg: ['--danger', '--error'], bg: ['--bg', '--background'], min: 3 },
  { id: 'contrast.border-surface', fg: ['--border'], bg: ['--surface'], min: 1.2, severity: 'warn' },
];

const HELP = `velo-web visual compare — Chrome CDP screenshot vs Android reference

Usage:
  node scripts/visual/compare.mjs [state] [options]

One command loads a web state, captures a screenshot at a fixed viewport and either
  (a) pixel-diffs it against docs/visual/android/<state>.png at identical size, with
      overall and per-region diff ratios, or
  (b) falls back to the token/structural checklist when no reference image exists.

Options:
  --state <name>            State id; also the default reference name (default: shell)
  --url <url>               Page to load (default: ${DEFAULTS.url})
  --viewport <WxH>          CSS viewport. Defaults to the reference's pixel size at dpr 1
                            when a reference exists, otherwise ${DEFAULTS.viewport}
  --dpr <n>                 Device scale factor (default: 1). Capture size = viewport * dpr
  --reference <path>        Reference PNG (default: docs/visual/android/<state>.png)
  --out <dir>               Report directory (default: docs/visual/report)
  --threshold <ratio>       Overall diff ratio that fails the run (default: ${DEFAULTS.threshold})
  --region-threshold <r>    Per-region diff ratio that fails the run (default: ${DEFAULTS.regionThreshold})
  --channel-tolerance <n>   Per-channel delta ignored as "same" (0-255, default: 0)
  --regions <CxR|file.json> Grid of regions, 'cols x rows', or a JSON region list
                            (default: ${DEFAULTS.regions}); see docs/visual/compare.md
  --wait-for <selector>     Extra selector that must be present and visible (repeatable,
                            comma-separated also accepted)
  --settle <ms>             Wait after load/script before capture (default: ${DEFAULTS.settle})
  --timeout <ms>            Navigation/selector timeout (default: ${DEFAULTS.timeout})
  --init <file.js>          Script injected before any document script (seed localStorage, mocks)
  --script <file.js>        Async script evaluated after load and before capture (drive the UI)
  --chrome <path>           Chrome binary (default: $CHROME_PATH or google-chrome)
  --mode <auto|pixels|checklist>
                            auto: pixels when the reference exists (default)
  --checklist               Force the checklist fallback even when a reference exists
  --require-reference       Fail (exit 2) when the reference is missing instead of falling back
  --dry-run                 Print the plan (mode, fallback reason, checks, outputs); no Chrome
  --json                    Print the report (or dry-run plan) as JSON to stdout
  --quiet                   Suppress the human summary
  --no-sandbox              Pass --no-sandbox to Chrome (automatic as root)

Exit codes:
  0  pass (diff within thresholds, or every required checklist item passed)
  1  regression (diff over threshold / a required checklist item failed)
  2  harness or usage error (bad arguments, missing Chrome, navigation failure,
     capture/reference size mismatch, unsupported PNG)

Examples:
  node scripts/visual/compare.mjs shell
  node scripts/visual/compare.mjs shell --dry-run
  node scripts/visual/compare.mjs connect --viewport 412x915 --dpr 2
  node scripts/visual/compare.mjs keybar --wait-for .velo-keybar \\
      --script docs/visual/scripts/open-keybar.mjs
  node scripts/visual/compare.mjs palette --checklist --json
`;

class UsageError extends Error { }
class HarnessError extends Error { }

main().catch((error) => {
  if (error instanceof UsageError) {
    process.stderr.write(`error: ${error.message}\n`);
  } else {
    process.stderr.write(`visual compare failed: ${error instanceof Error ? error.message : String(error)}\n`);
  }
  process.exit(2);
});

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    process.stdout.write(HELP);
    return;
  }

  const state = opts.state;
  const referencePath = path.resolve(ROOT, opts.reference ?? path.join(DEFAULTS.referenceDir, `${state}.png`));
  const referenceExists = isFile(referencePath);
  if (opts.requireReference && !referenceExists) {
    throw new UsageError(`reference image is required but missing: ${rel(referencePath)}`);
  }

  if (opts.mode === 'pixels' && !referenceExists) {
    throw new UsageError(
      `--mode pixels requires a reference image; missing ${rel(referencePath)}` +
      (opts.requireReference ? '' : ' (use --mode auto or --checklist for the fallback)'),
    );
  }
  const mode = opts.mode === 'checklist' || opts.checklist
    ? 'checklist'
    : opts.mode === 'pixels'
      ? 'pixels'
      : referenceExists
        ? 'pixels'
        : 'checklist';


  const preset = STATE_PRESETS[state] ?? { waitFor: [], elements: [] };
  const extraSelectors = [
    ...(opts.waitFor ?? []),
    ...preset.waitFor,
    ...preset.elements,
  ].filter((value, index, list) => value && list.indexOf(value) === index);
  const structuralChecks = [...BASE_CHECKS, ...stateChecks(state)];
  const checklistPath = path.resolve(ROOT, DEFAULTS.checklistDir, `${state}.json`);
  const checklistSelectors = isFile(checklistPath) ? readChecklistSelectors(checklistPath) : [];
  const probeSelectors = unique([
    ...structuralChecks.map((check) => check.selector).filter(Boolean),
    ...extraSelectors,
    ...checklistSelectors,
  ]);

  let reference = null;
  let referenceImage = null;
  if (referenceExists) {
    const bytes = fs.readFileSync(referencePath);
    referenceImage = decodePng(bytes);
    reference = { path: referencePath, bytes: bytes.length, width: referenceImage.width, height: referenceImage.height };
  }

  const viewport = resolveViewport(opts, reference);
  const reportDir = path.resolve(ROOT, opts.out);
  const outputBase = path.join(reportDir, state);
  const outputs = {
    json: `${outputBase}.json`,
    html: `${outputBase}.html`,
    capture: `${outputBase}.capture.png`,
    diff: mode === 'pixels' ? `${outputBase}.diff.png` : null,
  };

  const checklistSources = checklistSourcePaths(state);
  const plan = buildPlan({ opts, state, mode, reference, viewport, outputs, structuralChecks, checklistSources, preset, extraSelectors });

  if (opts.dryRun) {
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(plan, null, 2)}\n`);
    } else if (!opts.quiet) {
      process.stdout.write(renderDryRun(plan, referenceExists));
    }
    return;
  }


  const chrome = findChrome(opts.chrome);
  const initScript = opts.init ? fs.readFileSync(path.resolve(ROOT, opts.init), 'utf8') : null;
  const driveScript = opts.script ? fs.readFileSync(path.resolve(ROOT, opts.script), 'utf8') : null;

  const startedAt = Date.now();
  const session = await openPage({
    chrome,
    url: opts.url,
    viewport,
    dpr: opts.dpr,
    timeout: opts.timeout,
    initScript,
    driveScript,
    probeSelectors,
    waitFor: unique([...extraSelectors, ...(opts.waitFor ?? [])]),
    settle: opts.settle,
    noSandbox: opts.noSandbox,
  });

  let capture = null;
  let report;
  try {
    const captureBytes = session.screenshot;
    capture = decodePng(captureBytes);
    fs.mkdirSync(reportDir, { recursive: true });
    fs.writeFileSync(outputs.capture, captureBytes);

    if (capture.width !== viewport.captureWidth || capture.height !== viewport.captureHeight) {
      throw new HarnessError(
        `capture ${capture.width}x${capture.height} differs from requested viewport ` +
        `${viewport.width}x${viewport.height} @${opts.dpr}x (${viewport.captureWidth}x${viewport.captureHeight})`,
      );
    }

    if (mode === 'pixels') {
      report = await pixelReport({
        opts,
        state,
        referencePath,
        reference,
        viewport,
        capture,
        referenceImage,
        outputBase,
        session,
        startedAt,
      });
    } else {
      report = await checklistReport({
        state,
        referencePath,
        referenceExists,
        viewport,
        capture,
        outputBase,
        session,
        structuralChecks,
        checklistSources,
        startedAt,
      });
    }

    report.outputs = Object.fromEntries(
      Object.entries(outputs)
        .filter(([, value]) => value)
        .map(([key, value]) => [key, rel(value)]),
    );

    fs.writeFileSync(outputs.json, `${JSON.stringify(report, null, 2)}\n`);
    fs.writeFileSync(outputs.html, renderHtml(report));

    if (opts.json) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else if (!opts.quiet) {
      process.stdout.write(renderSummary(report));
    }
    process.exitCode = report.result.passed ? 0 : 1;
  } finally {
    await session.close();
  }
}

function parseArgs(argv) {
  const opts = {
    ...DEFAULTS,
    state: null,
    viewport: null,
    reference: null,
    out: DEFAULTS.reportDir,
    waitFor: [],
    init: null,
    script: null,
    chrome: process.env.CHROME_PATH || null,
    dryRun: false,
    json: false,
    quiet: false,
    help: false,
    checklist: false,
    requireReference: false,
    noSandbox: false,
    mode: 'auto',
  };
  const positional = [];
  for (let index = 0; index < argv.length; index += 1) {
    let arg = argv[index];
    let inline = null;
    if (arg.startsWith('--') && arg.includes('=')) {
      inline = arg.slice(arg.indexOf('=') + 1);
      arg = arg.slice(0, arg.indexOf('='));
    }
    const take = () => {
      if (inline !== null) return inline;
      index += 1;
      if (index >= argv.length) throw new UsageError(`${arg} needs a value`);
      return argv[index];
    };
    switch (arg) {
      case '-h':
      case '--help':
        opts.help = true;
        break;
      case '--state':
        opts.state = take();
        break;
      case '--url':
        opts.url = take();
        break;
      case '--viewport':
        opts.viewport = take();
        break;
      case '--dpr':
        opts.dpr = numberArg(arg, take(), { min: 0.5, max: 4 });
        break;
      case '--reference':
        opts.reference = take();
        break;
      case '--out':
        opts.out = take();
        break;
      case '--threshold':
        opts.threshold = numberArg(arg, take(), { min: 0, max: 1 });
        break;
      case '--region-threshold':
        opts.regionThreshold = numberArg(arg, take(), { min: 0, max: 1 });
        break;
      case '--channel-tolerance':
        opts.channelTolerance = numberArg(arg, take(), { min: 0, max: 255 });
        break;
      case '--regions':
        opts.regions = take();
        break;
      case '--wait-for':
        opts.waitFor.push(...String(take()).split(',').map((v) => v.trim()).filter(Boolean));
        break;
      case '--settle':
        opts.settle = numberArg(arg, take(), { min: 0, max: 60000 });
        break;
      case '--timeout':
        opts.timeout = numberArg(arg, take(), { min: 100, max: 120000 });
        break;
      case '--init':
        opts.init = take();
        break;
      case '--script':
        opts.script = take();
        break;
      case '--chrome':
        opts.chrome = take();
        break;
      case '--mode':
        opts.mode = take();
        if (!['auto', 'pixels', 'checklist'].includes(opts.mode)) {
          throw new UsageError(`--mode must be auto, pixels or checklist (got ${opts.mode})`);
        }
        break;
      case '--checklist':
        opts.checklist = true;
        break;
      case '--require-reference':
        opts.requireReference = true;
        break;
      case '--dry-run':
        opts.dryRun = true;
        break;
      case '--json':
        opts.json = true;
        break;
      case '--quiet':
        opts.quiet = true;
        break;
      case '--no-sandbox':
        opts.noSandbox = true;
        break;
      default:
        if (arg.startsWith('-')) throw new UsageError(`unknown option: ${arg}`);
        positional.push(arg);
    }
  }
  if (opts.help) return opts;
  if (positional.length > 1) throw new UsageError(`expected at most one state name (got: ${positional.join(' ')})`);
  opts.state = opts.state ?? positional[0] ?? 'shell';
  if (!/^[a-z0-9][a-z0-9._-]*$/i.test(opts.state)) {
    throw new UsageError(`invalid state name: ${opts.state}`);
  }
  if (opts.requireReference && opts.checklist) {
    throw new UsageError('--require-reference cannot be combined with --checklist');
  }
  return opts;
}

function numberArg(flag, raw, range) {
  const value = Number(raw);
  if (!Number.isFinite(value)) throw new UsageError(`${flag} expects a number (got ${raw})`);
  if (range.min !== undefined && value < range.min) throw new UsageError(`${flag} must be >= ${range.min}`);
  if (range.max !== undefined && value > range.max) throw new UsageError(`${flag} must be <= ${range.max}`);
  return value;
}

function stateChecks(state) {
  if (state === 'connect') {
    return [
      { id: 'connect.address', selector: '#address', visible: true, width: [80, 10000] },
      { id: 'connect.button', selector: '#connect-button', visible: true, width: [24, 200] },
      { id: 'connect.status', selector: '#connection', visible: true },
    ];
  }
  return [];
}

function resolveViewport(opts, reference) {
  let width;
  let height;
  let source;
  if (opts.viewport) {
    const match = /^(\d+)x(\d+)$/i.exec(opts.viewport);
    if (!match) throw new UsageError(`--viewport must look like 412x915 (got ${opts.viewport})`);
    width = Number(match[1]);
    height = Number(match[2]);
    source = 'argument';
  } else if (reference) {
    width = Math.round(reference.width / opts.dpr);
    height = Math.round(reference.height / opts.dpr);
    source = 'reference';
  } else {
    const match = /^(\d+)x(\d+)$/i.exec(DEFAULTS.viewport);
    width = Number(match[1]);
    height = Number(match[2]);
    source = 'default';
  }
  if (width < 64 || height < 64) throw new UsageError(`viewport is too small: ${width}x${height}`);
  return {
    width,
    height,
    dpr: opts.dpr,
    source,
    captureWidth: Math.round(width * opts.dpr),
    captureHeight: Math.round(height * opts.dpr),
  };
}

function buildPlan({ opts, state, mode, reference, viewport, outputs, structuralChecks, checklistSources, preset, extraSelectors }) {
  const regionSpec = describeRegions(opts.regions, viewport.captureWidth, viewport.captureHeight);
  const fallback = mode === 'checklist'
    ? {
      reason: reference ? 'forced-checklist' : 'missing-reference',
      referencePath: reference ? rel(reference.path) : rel(path.resolve(ROOT, opts.reference ?? path.join(DEFAULTS.referenceDir, `${state}.png`))),
      checks: checklistPlan(structuralChecks, checklistSources, viewport),
    }
    : null;
  return {
    dryRun: true,
    tool: 'velo-web visual compare',
    version: REPORT_VERSION,
    state,
    url: opts.url,
    mode,
    reference: reference ? { path: rel(reference.path), width: reference.width, height: reference.height } : null,
    viewport,
    thresholds: {
      overallRatio: opts.threshold,
      regionRatio: opts.regionThreshold,
      channelTolerance: opts.channelTolerance,
    },
    regions: regionSpec.summary,
    waits: unique([...preset.waitFor, ...extraSelectors, ...opts.waitFor]),
    fallback,
    outputs: Object.fromEntries(Object.entries(outputs).filter(([, value]) => value).map(([key, value]) => [key, rel(value)])),
    exitPolicy:
      mode === 'pixels'
        ? `exit 1 when overall ratio > ${opts.threshold} or any region ratio > ${opts.regionThreshold}; exit 0 otherwise`
        : 'exit 1 when any required checklist item fails; exit 0 otherwise',
  };
}

function checklistPlan(structuralChecks, sources, viewport) {
  return {
    structural: structuralChecks.map((check) => check.id),
    contrast: CONTRAST_CHECKS.map((check) => check.id),
    declaredTokens: {
      sources: sources.map((source) => ({ path: rel(source), exists: isFile(source) })),
      policy: 'declared color/size tokens are compared only when a live CSS custom property maps to them; unmatched tokens are skipped',
    },
    viewport: `${viewport.width}x${viewport.height} @${viewport.dpr}x`,
    images: 'capture is still saved for visual review; no pixel ratio gates the run',
  };
}

function describeRegions(spec, width, height) {
  const candidate = path.resolve(ROOT, spec);
  if (isFile(candidate)) {
    const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8'));
    const list = Array.isArray(parsed) ? parsed : parsed.regions;
    if (!Array.isArray(list) || list.length === 0) throw new UsageError(`region file ${spec} has no regions array`);
    const regions = list.map((region, index) => normalizeRegion(region, index, width, height));
    return {
      regions,
      summary: { kind: 'file', file: rel(candidate), count: regions.length },
      count: regions.length,
    };
  }
  const match = /^(\d+)x(\d+)$/i.exec(spec);
  if (!match) throw new UsageError(`--regions must be COLSxROWS or a JSON file (got ${spec})`);
  const cols = Number(match[1]);
  const rows = Number(match[2]);
  if (cols < 1 || rows < 1 || cols > 32 || rows > 64) throw new UsageError('region grid must be within 1..32 cols and 1..64 rows');
  const regions = [];
  for (let row = 0; row < rows; row += 1) {
    const y = Math.floor((row * height) / rows);
    const bottom = Math.floor(((row + 1) * height) / rows);
    for (let col = 0; col < cols; col += 1) {
      const x = Math.floor((col * width) / cols);
      const right = Math.floor(((col + 1) * width) / cols);
      regions.push({ name: `c${col + 1}r${row + 1}`, x, y, width: right - x, height: bottom - y });
    }
  }
  return {
    regions,
    summary: { kind: 'grid', cols, rows, count: regions.length, space: 'reference pixels' },
    count: regions.length,
  };
}

function normalizeRegion(region, index, imageWidth, imageHeight) {
  const x = Math.max(0, Math.round(Number(region.x ?? 0)));
  const y = Math.max(0, Math.round(Number(region.y ?? 0)));
  const width = Math.round(Number(region.width ?? region.w ?? 0));
  const height = Math.round(Number(region.height ?? region.h ?? 0));
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    throw new UsageError(`region #${index + 1} needs a positive x/y/width/height`);
  }
  if (x + width > imageWidth || y + height > imageHeight) {
    throw new UsageError(`region ${region.name ?? index + 1} exceeds the ${imageWidth}x${imageHeight} image`);
  }
  return { name: String(region.name ?? `region-${index + 1}`), x, y, width, height };
}

function findChrome(explicit) {
  const candidates = [
    explicit,
    process.env.CHROME_PATH,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (isFile(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  const pathDirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome'];
  for (const dir of pathDirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      if (isFile(candidate)) return candidate;
    }
  }
  throw new HarnessError('Chrome not found; pass --chrome <path> or set CHROME_PATH');
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => (port ? resolve(port) : reject(new Error('could not allocate a debugging port'))));
    });
  });
}

async function openPage({ chrome, url, viewport, dpr, timeout, initScript, driveScript, waitFor, probeSelectors, settle, noSandbox }) {
  const port = await getFreePort();
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'velo-web-visual-'));
  const args = [
    `--remote-debugging-port=${port}`,
    '--remote-allow-origins=*',
    `--user-data-dir=${userDataDir}`,
    '--headless=new',
    '--hide-scrollbars',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-sync',
    '--disable-default-apps',
    '--disable-background-networking',
    '--force-device-scale-factor=1',
    '--window-size=1280,960',
    '--mute-audio',
  ];
  if (noSandbox || (typeof process.getuid === 'function' && process.getuid() === 0)) {
    args.push('--no-sandbox', '--disable-dev-shm-usage');
  }
  const child = spawn(chrome, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  const pageErrors = [];
  let exited = false;
  child.on('exit', () => {
    exited = true;
  });
  const websocketUrl = await waitForDevtools(child, port, timeout).catch(async (error) => {
    child.kill('SIGKILL');
    removeDir(userDataDir);
    throw error;
  });

  const cdp = new Cdp(websocketUrl);
  await cdp.open();
  let sessionId = null;
  try {
    const { targetId } = await cdp.send('Target.createTarget', { url: 'about:blank' });
    ({ sessionId } = await cdp.send('Target.attachToTarget', { targetId, flatten: true }));
    await cdp.send('Page.enable', {}, sessionId);
    await cdp.send('Runtime.enable', {}, sessionId);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: dpr,
      mobile: false,
      screenWidth: viewport.width,
      screenHeight: viewport.height,
    }, sessionId);

    cdp.on('Runtime.exceptionThrown', (params, sid) => {
      if (sid !== sessionId || pageErrors.length >= 20) return;
      const details = params.exceptionDetails;
      pageErrors.push({
        kind: 'exception',
        text: details?.exception?.description ?? details?.text ?? 'uncaught exception',
      });
    });
    cdp.on('Runtime.consoleAPICalled', (params, sid) => {
      if (sid !== sessionId || params.type !== 'error' || pageErrors.length >= 20) return;
      const text = params.args
        .map((arg) => arg.value ?? arg.description ?? arg.unserializableValue ?? '')
        .filter(Boolean)
        .join(' ');
      if (text) pageErrors.push({ kind: 'console.error', text: text.slice(0, 500) });
    });

    if (initScript) {
      await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: initScript }, sessionId);
    }

    const loaded = cdp.waitFor('Page.loadEventFired', sessionId, timeout);
    await cdp.send('Page.navigate', { url }, sessionId);
    const loadFired = await loaded;
    if (!loadFired) {
      const deadline = Date.now() + timeout;
      let ready = await evaluate(cdp, sessionId, 'document.readyState');
      while (ready !== 'complete' && Date.now() < deadline) {
        await sleep(100);
        ready = await evaluate(cdp, sessionId, 'document.readyState');
      }
      if (ready === 'loading') {
        throw new HarnessError(`document never left the loading state within ${timeout} ms: ${url}`);
      }
    }

    await waitForSelectors(cdp, sessionId, waitFor, timeout);
    await evaluate(cdp, sessionId, '(async () => { if (document.fonts) { await document.fonts.ready; } return true; })()');
    if (driveScript) {
      await evaluate(cdp, sessionId, `(async () => {\n${driveScript}\n})()`);
    }
    await sleep(settle);

    const screenshotResult = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: false,
    }, sessionId);
    const screenshot = Buffer.from(screenshotResult.data, 'base64');
    const probe = await evaluate(cdp, sessionId, probeExpression(probeSelectors)).catch((error) => {
      if (error instanceof Error) throw new HarnessError(`probe evaluation failed: ${error.message}`);
      throw error;
    });
    const page = {
      url: probe?.url ?? url,
      title: probe?.title ?? '',
      pageErrors,
    };
    return {
      screenshot,
      probe,
      page,
      async close() {
        try {
          cdp.close();
        } catch {
          /* the socket may already be gone */
        }
        if (!exited) {
          await new Promise((resolve) => {
            const timer = setTimeout(() => {
              child.kill('SIGKILL');
              resolve();
            }, 1500);
            child.once('exit', () => {
              clearTimeout(timer);
              resolve();
            });
            child.kill('SIGTERM');
          });
        }
        removeDir(userDataDir);
      },
    };
  } catch (error) {
    cdp.close();
    if (!exited) child.kill('SIGKILL');
    removeDir(userDataDir);
    throw error;
  }
}

function waitForDevtools(child, port, timeout) {
  return new Promise((resolve, reject) => {
    let buffer = '';
    let done = false;
    let probe = null;
    const timer = setTimeout(() => finish(new HarnessError(`Chrome did not expose DevTools within ${timeout} ms`)), timeout);
    const finish = (error, url) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      clearInterval(probe);
      child.stderr?.removeListener('data', onData);
      child.removeListener('exit', onExit);
      if (error) reject(error);
      else resolve(url);
    };
    const onData = (chunk) => {
      buffer += chunk.toString('utf8');
      const match = /DevTools listening on (ws:\/\/\S+)/.exec(buffer);
      if (match) finish(null, match[1]);
    };
    const onExit = (code) => finish(new HarnessError(`Chrome exited before DevTools was ready (code ${code}): ${buffer.slice(-400)}`));
    child.stderr?.on('data', onData);
    child.once('exit', onExit);
    // Some builds keep the line buffered; probe the HTTP endpoint as a fallback.
    probe = setInterval(async () => {
      if (done) return;
      try {
        const version = await httpJson(`http://127.0.0.1:${port}/json/version`);
        if (version?.webSocketDebuggerUrl) finish(null, version.webSocketDebuggerUrl);
      } catch {
        /* not ready yet */
      }
    }, 150);
    probe.unref?.();
  });
}

function httpJson(url) {
  return new Promise((resolve, reject) => {
    const request = http.get(url, { timeout: 1000 }, (response) => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        body += chunk;
      });
      response.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (error) {
          reject(error);
        }
      });
    });
    request.on('error', reject);
    request.on('timeout', () => {
      request.destroy(new Error('timeout'));
    });
  });
}

class Cdp {
  constructor(url) {
    this.url = url;
    this.socket = null;
    this.nextId = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async open() {
    this.socket = new WebSocket(this.url);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new HarnessError('timed out opening the CDP WebSocket')), 10000);
      this.socket.addEventListener('open', () => {
        clearTimeout(timer);
        resolve();
      }, { once: true });
      this.socket.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new HarnessError('CDP WebSocket error'));
      }, { once: true });
    });
    this.socket.addEventListener('message', (event) => {
      let message;
      try {
        message = JSON.parse(typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8'));
      } catch {
        return;
      }
      if (typeof message.id === 'number') {
        const pending = this.pending.get(message.id);
        if (!pending) return;
        this.pending.delete(message.id);
        if (message.error) {
          pending.reject(new HarnessError(`${pending.method}: ${message.error.message ?? 'CDP error'}`));
        } else {
          pending.resolve(message.result ?? {});
        }
        return;
      }
      if (message.method) {
        for (const listener of this.listeners.get(message.method) ?? []) {
          try {
            listener(message.params ?? {}, message.sessionId);
          } catch {
            /* listener failures must not break the connection */
          }
        }
      }
    });
  }

  send(method, params = {}, sessionId) {
    if (!this.socket || this.socket.readyState !== 1) {
      return Promise.reject(new HarnessError(`CDP socket is not open (${method})`));
    }
    const id = this.nextId;
    this.nextId += 1;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject, method });
      this.socket.send(JSON.stringify(payload));
    });
  }

  on(method, listener) {
    if (!this.listeners.has(method)) this.listeners.set(method, new Set());
    this.listeners.get(method).add(listener);
    return () => this.listeners.get(method)?.delete(listener);
  }

  waitFor(method, sessionId, timeout) {
    return new Promise((resolve) => {
      let timer = null;
      const off = this.on(method, (params, sid) => {
        if (sessionId && sid !== sessionId) return;
        clearTimeout(timer);
        off();
        resolve(params);
      });
      timer = setTimeout(() => {
        off();
        resolve(null);
      }, timeout);
    });
  }

  close() {
    try {
      this.socket?.close();
    } catch {
      /* ignore */
    }
    this.socket = null;
    for (const pending of this.pending.values()) pending.reject(new HarnessError('CDP connection closed'));
    this.pending.clear();
  }
}

async function evaluate(cdp, sessionId, expression) {
  const result = await cdp.send('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
    userGesture: true,
  }, sessionId);
  if (result.exceptionDetails) {
    const details = result.exceptionDetails;
    throw new HarnessError(details.exception?.description ?? details.text ?? 'evaluation failed');
  }
  return result.result?.value;
}

async function waitForSelectors(cdp, sessionId, selectors, timeout) {
  if (!selectors.length) return;
  const deadline = Date.now() + timeout;
  const script = `(() => {
    const selectors = ${JSON.stringify(selectors)};
    const missing = [];
    for (const selector of selectors) {
      const el = document.querySelector(selector);
      if (!el) { missing.push(selector + ' (missing)'); continue; }
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0 || rect.width === 0 || rect.height === 0) {
        missing.push(selector + ' (not visible)');
      }
    }
    return missing;
  })()`;
  let lastMissing = null;
  while (Date.now() < deadline) {
    lastMissing = await evaluate(cdp, sessionId, script);
    if (Array.isArray(lastMissing) && lastMissing.length === 0) return;
    await sleep(100);
  }
  throw new HarnessError(`selectors not visible within ${timeout} ms: ${(lastMissing ?? []).join(', ')}`);
}

function probeExpression(selectors) {
  return `(() => {
    const selectors = ${JSON.stringify(selectors)};
    const snapshot = (el) => {
      const style = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      return {
        display: style.display,
        visibility: style.visibility,
        opacity: style.opacity,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        color: style.color,
        backgroundColor: style.backgroundColor,
        borderTopWidth: style.borderTopWidth,
        borderRightWidth: style.borderRightWidth,
        borderBottomWidth: style.borderBottomWidth,
        borderLeftWidth: style.borderLeftWidth,
        borderRadius: style.borderTopLeftRadius,
        fontSize: style.fontSize,
        fontFamily: style.fontFamily,
        lineHeight: style.lineHeight,
        fontWeight: style.fontWeight,
        paddingTop: style.paddingTop,
        text: (el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 200),
      };
    };
    const tokens = {};
    const rootStyle = getComputedStyle(document.documentElement);
    for (const name of rootStyle) {
      if (name.startsWith('--')) tokens[name] = rootStyle.getPropertyValue(name).trim();
    }
    const elements = {};
    for (const selector of selectors) {
      const el = document.querySelector(selector);
      elements[selector] = el ? snapshot(el) : null;
    }
    return {
      url: location.href,
      title: document.title,
      lang: document.documentElement.lang,
      ariaBusy: document.getElementById('app')?.getAttribute('aria-busy') ?? null,
      viewport: { innerWidth, innerHeight, dpr: devicePixelRatio },
      body: snapshot(document.body),
      tokens,
      elements,
    };
  })()`;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function pixelReport({ opts, state, referencePath, reference, viewport, capture, referenceImage, outputBase, session, startedAt }) {
  if (capture.width !== reference.width || capture.height !== reference.height) {
    throw new HarnessError(
      `reference ${reference.width}x${reference.height} and capture ${capture.width}x${capture.height} ` +
      'must be identical; recapture the reference at the same viewport/dpr or pass --viewport/--dpr that match it',
    );
  }
  const diff = diffImages(capture, referenceImage, opts.channelTolerance);
  const regionPlan = describeRegions(opts.regions, capture.width, capture.height);
  const regions = regionPlan.regions.map((region) => {
    let changed = 0;
    for (let y = region.y; y < region.y + region.height; y += 1) {
      const row = y * capture.width;
      for (let x = region.x; x < region.x + region.width; x += 1) {
        if (diff.mask[row + x]) changed += 1;
      }
    }
    const total = region.width * region.height;
    return {
      ...region,
      changedPixels: changed,
      totalPixels: total,
      ratio: total ? changed / total : 0,
    };
  });
  const worstRegion = regions.reduce((worst, region) => (region.ratio > (worst?.ratio ?? -1) ? region : worst), null);
  const regionFailure = regions.find((region) => region.ratio > opts.regionThreshold) ?? null;
  const passed = diff.ratio <= opts.threshold && !regionFailure;
  const diffPng = encodePng(capture.width, capture.height, buildDiffRgba(capture, diff.mask));
  fs.writeFileSync(`${outputBase}.diff.png`, diffPng);

  const report = {
    tool: 'velo-web visual compare',
    version: REPORT_VERSION,
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    state,
    mode: 'pixels',
    url: session.page.url,
    title: session.page.title,
    viewport,
    reference: { path: rel(referencePath), width: reference.width, height: reference.height },
    capture: { path: rel(`${outputBase}.capture.png`), width: capture.width, height: capture.height },
    thresholds: {
      overallRatio: opts.threshold,
      regionRatio: opts.regionThreshold,
      channelTolerance: opts.channelTolerance,
    },
    regions: { ...regionPlan.summary, items: regions },
    result: {
      passed,
      overallRatio: diff.ratio,
      changedPixels: diff.changed,
      totalPixels: diff.total,
      worstRegion,
      regionFailure,
    },
    pageErrors: session.page.pageErrors,
  };
  return report;
}


async function checklistReport({
  state,
  referencePath,
  referenceExists,
  viewport,
  capture,
  outputBase,
  session,
  structuralChecks,
  checklistSources,
  startedAt,
}) {
  const probe = session.probe ?? {};
  const items = [];

  items.push({
    id: 'source.reference',
    kind: 'source',
    severity: 'info',
    ok: true,
    expected: rel(referencePath),
    actual: referenceExists ? 'present' : 'missing',
    note: referenceExists
      ? 'reference image exists; checklist requested explicitly'
      : 'no reference PNG; pixel ratio is not measured for this state',
  });

  const structural = runStructuralChecks(structuralChecks, probe);
  items.push(...structural);

  if (probe.ariaBusy === null || probe.ariaBusy === undefined) {
    items.push({
      id: 'page.boot',
      kind: 'runtime',
      severity: 'warn',
      ok: true,
      expected: 'app aria-busy attribute',
      actual: 'absent',
      note: 'this page has no app shell marker',
    });
  } else if (probe.ariaBusy === 'false') {
    items.push({ id: 'page.boot', kind: 'runtime', severity: 'fail', ok: true, expected: 'aria-busy=false', actual: 'false' });
  } else {
    items.push({
      id: 'page.boot',
      kind: 'runtime',
      severity: 'warn',
      ok: true,
      expected: 'aria-busy=false',
      actual: String(probe.ariaBusy),
      note: 'the app shell has not finished booting (missing wasm or a boot error); checklist still inspects the static shell',
    });
  }

  items.push(...runContrastChecks(probe));

  const tokensPath = path.resolve(ROOT, DEFAULTS.tokens);
  if (isFile(tokensPath)) {
    const declared = readDeclaredTokens(tokensPath);
    const live = normalizeTokenNames(probe.tokens ?? {});
    const comparisons = compareDeclaredTokens(declared, live);
    items.push({
      id: 'source.tokens',
      kind: 'source',
      severity: 'info',
      ok: true,
      expected: rel(tokensPath),
      actual: `${declared.length} declared tokens`,
      note: `${comparisons.mapped} mapped to live CSS custom properties, ${comparisons.unmapped} skipped`,
    });
    items.push(...comparisons.items);
  } else {
    items.push({
      id: 'source.tokens',
      kind: 'source',
      severity: 'info',
      ok: true,
      expected: rel(tokensPath),
      actual: 'missing',
      note: 'declared-token comparison skipped; structural and contrast checks still run',
    });
  }

  const checklistPath = path.resolve(ROOT, DEFAULTS.checklistDir, `${state}.json`);
  if (isFile(checklistPath)) {
    try {
      const custom = readStateChecklist(checklistPath, probe);
      items.push({
        id: 'source.checklist',
        kind: 'source',
        severity: 'info',
        ok: true,
        expected: rel(checklistPath),
        actual: `${custom.length} custom checks`,
      });
      items.push(...custom);
    } catch (error) {
      items.push({
        id: 'source.checklist',
        kind: 'source',
        severity: 'fail',
        ok: false,
        expected: rel(checklistPath),
        actual: error instanceof Error ? error.message : String(error),
        note: 'state checklist is malformed',
      });
    }
  } else {
    items.push({
      id: 'source.checklist',
      kind: 'source',
      severity: 'info',
      ok: true,
      expected: rel(checklistPath),
      actual: 'missing',
      note: 'optional state checklist not present',
    });
  }

  // Keep sources at the top, then checks in a stable, readable order.
  const ordered = [
    ...items.filter((item) => item.kind === 'source'),
    ...items.filter((item) => item.kind !== 'source'),
  ];
  const failed = ordered.filter((item) => item.severity === 'fail' && item.ok === false);
  const warned = ordered.filter((item) => item.severity === 'warn' && item.ok === false);
  const skipped = ordered.filter((item) => item.ok === 'skip');
  const report = {
    tool: 'velo-web visual compare',
    version: REPORT_VERSION,
    generatedAt: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    state,
    mode: 'checklist',
    url: session.page.url,
    title: session.page.title,
    viewport,
    reference: {
      path: rel(referencePath),
      exists: referenceExists,
      width: null,
      height: null,
    },
    capture: { path: rel(`${outputBase}.capture.png`), width: capture.width, height: capture.height },
    fallback: {
      reason: referenceExists ? 'forced-checklist' : 'missing-reference',
      policy: 'no pixel ratio is measured without a reference image; every fail-severity checklist item must pass',
    },
    checklist: {
      sources: checklistSources.map((source) => ({ path: rel(source), exists: isFile(source) })),
      items: ordered,
      counts: {
        passed: ordered.filter((item) => item.ok === true).length,
        failed: failed.length,
        warned: warned.length,
        skipped: skipped.length,
      },
      tokens: probe.tokens ?? {},
      viewport: probe.viewport ?? null,
    },
    result: {
      passed: failed.length === 0,
      failed: failed.map((item) => item.id),
      warned: warned.map((item) => item.id),
    },
    pageErrors: session.page.pageErrors,
  };
  return report;
}

function runStructuralChecks(checks, probe) {
  const items = [];
  for (const check of checks) {
    if (check.attribute) {
      const actual = check.attribute === 'html.lang' ? probe.lang : check.attribute === 'document.title' ? probe.title : undefined;
      let ok = true;
      if (check.equals !== undefined) ok = actual === check.equals;
      if (check.truthy) ok = Boolean(actual);
      items.push({
        id: check.id,
        kind: 'structure',
        severity: 'fail',
        ok,
        expected: check.equals !== undefined ? String(check.equals) : 'present',
        actual: actual === undefined ? 'missing' : String(actual),
      });
      continue;
    }
    const element = probe.elements?.[check.selector] ?? null;
    if (!element) {
      items.push({
        id: check.id,
        kind: 'structure',
        severity: 'fail',
        ok: false,
        expected: `${check.selector} visible`,
        actual: 'missing',
      });
      continue;
    }
    const visible =
      element.display !== 'none' &&
      element.visibility !== 'hidden' &&
      Number(element.opacity) > 0 &&
      element.width > 0 &&
      element.height > 0;
    if (check.visible && !visible) {
      items.push({
        id: check.id,
        kind: 'structure',
        severity: 'fail',
        ok: false,
        expected: `${check.selector} visible`,
        actual: describeElement(element),
      });
      continue;
    }
    if (check.width && (element.width < check.width[0] || element.width > check.width[1])) {
      items.push({
        id: check.id,
        kind: 'structure',
        severity: 'fail',
        ok: false,
        expected: `width ${check.width[0]}..${check.width[1]} px`,
        actual: `${round(element.width)} px`,
      });
      continue;
    }
    if (check.property) {
      const actual = element[check.property];
      if (check.equals !== undefined && actual !== check.equals) {
        items.push({
          id: check.id,
          kind: 'style',
          severity: 'fail',
          ok: false,
          expected: `${check.property}=${check.equals}`,
          actual: String(actual),
        });
        continue;
      }
      if (check.between) {
        const numeric = Number.parseFloat(actual);
        if (!Number.isFinite(numeric) || numeric < check.between[0] || numeric > check.between[1]) {
          items.push({
            id: check.id,
            kind: 'style',
            severity: 'fail',
            ok: false,
            expected: `${check.property} ${check.between[0]}..${check.between[1]}`,
            actual: String(actual),
          });
          continue;
        }
      }
      if (check.opaque) {
        const color = parseColor(actual);
        if (!color || color.a < 1) {
          items.push({
            id: check.id,
            kind: 'style',
            severity: 'fail',
            ok: false,
            expected: 'opaque background',
            actual: String(actual),
          });
          continue;
        }
      }
    }
    items.push({
      id: check.id,
      kind: 'structure',
      severity: 'fail',
      ok: true,
      expected: `${check.selector} matches the shell contract`,
      actual: describeElement(element),
    });
  }
  return items;
}

function runContrastChecks(probe) {
  const tokens = probe.tokens ?? {};
  const items = [];
  for (const check of CONTRAST_CHECKS) {
    const fgRaw = check.fg.map((name) => tokens[name]).find((value) => value) ?? (check.fallbackBody ? probe.body?.color : undefined);
    const bgRaw = check.bg.map((name) => tokens[name]).find((value) => value) ?? (check.fallbackBody ? probe.body?.backgroundColor : undefined);
    const fg = parseColor(fgRaw);
    const bg = parseColor(bgRaw);
    if (!fg || !bg) {
      items.push({
        id: check.id,
        kind: 'contrast',
        severity: check.severity ?? 'fail',
        ok: 'skip',
        expected: `>= ${check.min}`,
        actual: 'tokens not available',
        note: `missing ${!fg ? 'foreground' : 'background'} token`,
      });
      continue;
    }
    const ratio = contrastRatio(fg, bg);
    const ok = ratio >= check.min;
    items.push({
      id: check.id,
      kind: 'contrast',
      severity: check.severity ?? 'fail',
      ok,
      expected: `>= ${check.min}`,
      actual: ratio.toFixed(2),
      note: `${fgRaw} on ${bgRaw}`,
    });
  }
  return items;
}

function describeElement(element) {
  return `${round(element.width)}x${round(element.height)} at ${round(element.x)},${round(element.y)}${element.fontSize ? ` font ${element.fontSize}` : ''}`;
}

function round(value) {
  return Math.round(Number(value) * 10) / 10;
}

function readDeclaredTokens(file) {
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`could not parse ${rel(file)}: ${error.message}`);
  }
  const entries = [];
  const walk = (value, trail) => {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const [key, child] of Object.entries(value)) walk(child, [...trail, key]);
      return;
    }
    if (value === null || value === undefined) return;
    entries.push({ path: trail, value: String(value) });
  };
  walk(parsed, []);
  return entries;
}

function normalizeTokenNames(tokens) {
  const normalized = {};
  for (const [name, value] of Object.entries(tokens)) {
    normalized[name] = value;
    normalized[name.replace(/^--/, '')] = value;
  }
  return normalized;
}

function tokenCandidates(entry) {
  const leaf = entry.path[entry.path.length - 1] ?? '';
  const clean = (value) =>
    String(value)
      .replace(/^--/, '')
      .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
      .replace(/[^a-zA-Z0-9]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '')
      .toLowerCase();
  const names = [
    entry.path[0] === '--' ? entry.path.join('') : null,
    `--${clean(entry.path.join('-'))}`,
    `--${clean(leaf)}`,
    `--velo-${clean(leaf)}`,
    `--color-${clean(leaf)}`,
    `--velo-color-${clean(leaf)}`,
    `--${clean(leaf)}-color`,
  ].filter(Boolean);
  return [...new Set(names)];
}

function compareDeclaredTokens(declared, liveTokens) {
  const items = [];
  let mapped = 0;
  let unmapped = 0;
  for (const entry of declared) {
    const value = entry.value.trim();
    const isColor = Boolean(parseColor(value));
    const isPx = /^-?\d+(?:\.\d+)?px$/i.test(value);
    if (!isColor && !isPx) {
      unmapped += 1;
      continue;
    }
    const candidates = tokenCandidates(entry);
    const name = candidates.find((candidate) => liveTokens[candidate] !== undefined);
    if (!name) {
      unmapped += 1;
      items.push({
        id: `token.${entry.path.join('.')}`,
        kind: 'token',
        severity: 'skip',
        ok: 'skip',
        expected: `${candidates[0] ?? entry.path.join('.')}=${value}`,
        actual: 'not exposed',
        note: 'declared token has no live CSS custom property candidate',
      });
      continue;
    }
    mapped += 1;
    const actualRaw = liveTokens[name];
    const actual = isColor ? parseColor(actualRaw) : Number.parseFloat(actualRaw);
    const expected = isColor ? parseColor(value) : Number.parseFloat(value);
    const ok = isColor
      ? Boolean(actual) && sameColor(actual, expected)
      : Number.isFinite(actual) && Number.isFinite(expected) && Math.abs(actual - expected) <= 0.5;
    items.push({
      id: `token.${entry.path.join('.')}`,
      kind: 'token',
      severity: 'fail',
      ok,
      expected: `${name}=${value}`,
      actual: `${name}=${actualRaw}`,
    });
  }
  return { items, mapped, unmapped };
}

function readStateChecklist(file, probe) {
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  const items = [];
  const tokens = probe.tokens ?? {};
  for (const [name, expectedRaw] of Object.entries(parsed.tokens ?? {})) {
    const actualRaw = tokens[name];
    if (actualRaw === undefined) {
      items.push({
        id: `checklist.token.${name}`,
        kind: 'token',
        severity: 'fail',
        ok: false,
        expected: expectedRaw,
        actual: 'missing',
      });
      continue;
    }
    const expected = parseColor(String(expectedRaw));
    const actual = parseColor(actualRaw);
    const ok = expected && actual ? sameColor(expected, actual) : String(expectedRaw) === String(actualRaw);
    items.push({
      id: `checklist.token.${name}`,
      kind: 'token',
      severity: 'fail',
      ok,
      expected: String(expectedRaw),
      actual: String(actualRaw),
    });
  }
  for (const [index, entry] of (parsed.elements ?? []).entries()) {
    const element = probe.elements?.[entry.selector] ?? null;
    const id = `checklist.element.${entry.selector || index + 1}`;
    if (!element) {
      items.push({ id, kind: 'structure', severity: 'fail', ok: false, expected: `${entry.selector} present`, actual: 'missing' });
      continue;
    }
    if (entry.visible && !(element.display !== 'none' && element.visibility !== 'hidden' && element.width > 0 && element.height > 0)) {
      items.push({ id, kind: 'structure', severity: 'fail', ok: false, expected: 'visible', actual: describeElement(element) });
      continue;
    }
    if (entry.width && (element.width < entry.width[0] || element.width > entry.width[1])) {
      items.push({ id, kind: 'structure', severity: 'fail', ok: false, expected: `width ${entry.width[0]}..${entry.width[1]}`, actual: `${round(element.width)} px` });
      continue;
    }
    if (entry.includes && !(element.text ?? '').includes(entry.includes)) {
      items.push({ id, kind: 'structure', severity: 'fail', ok: false, expected: `text includes ${JSON.stringify(entry.includes)}`, actual: String(element.text ?? '') });
      continue;
    }
    items.push({ id, kind: 'structure', severity: 'fail', ok: true, expected: 'checklist element', actual: describeElement(element) });
  }
  for (const [index, entry] of (parsed.contrast ?? []).entries()) {
    const fg = parseColor(tokens[entry.fg]);
    const bg = parseColor(tokens[entry.bg]);
    const id = `checklist.contrast.${entry.fg || index + 1}-${entry.bg || ''}`;
    if (!fg || !bg) {
      items.push({ id, kind: 'contrast', severity: 'fail', ok: 'skip', expected: `>= ${entry.min ?? 0}`, actual: 'tokens not available' });
      continue;
    }
    const ratio = contrastRatio(fg, bg);
    items.push({ id, kind: 'contrast', severity: 'fail', ok: ratio >= (entry.min ?? 0), expected: `>= ${entry.min ?? 0}`, actual: ratio.toFixed(2) });
  }
  return items;
}

// ---------------------------------------------------------------------------
// PNG

function readPngHeader(bytes) {
  if (bytes.length < 33 || bytes.readUInt32BE(0) !== 0x89504e47) throw new HarnessError('not a PNG file');
  return {
    width: bytes.readUInt32BE(16),
    height: bytes.readUInt32BE(20),
    bitDepth: bytes[24],
    colorType: bytes[25],
    interlace: bytes[28],
  };
}

function decodePng(bytes) {
  const header = readPngHeader(bytes);
  if (header.bitDepth !== 8) throw new HarnessError(`unsupported PNG bit depth ${header.bitDepth} (need 8)`);
  if (header.interlace !== 0) throw new HarnessError('interlaced PNGs are not supported');
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[header.colorType];
  if (!channels) throw new HarnessError(`unsupported PNG color type ${header.colorType}`);
  let palette = null;
  const idat = [];
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = bytes.readUInt32BE(offset);
    const type = bytes.toString('ascii', offset + 4, offset + 8);
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === 'PLTE') palette = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
  }
  if (!idat.length) throw new HarnessError('PNG has no IDAT data');
  const raw = inflateSync(Buffer.concat(idat));
  const stride = header.width * channels;
  const rows = Buffer.alloc(header.height * stride);
  let position = 0;
  for (let y = 0; y < header.height; y += 1) {
    if (position >= raw.length) throw new HarnessError('PNG data ended mid-scanline');
    const filter = raw[position];
    position += 1;
    const source = raw.subarray(position, position + stride);
    position += stride;
    const target = rows.subarray(y * stride, (y + 1) * stride);
    const previous = y > 0 ? rows.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? target[x - channels] : 0;
      const up = previous ? previous[x] : 0;
      const upLeft = previous && x >= channels ? previous[x - channels] : 0;
      let value = source[x];
      switch (filter) {
        case 0:
          break;
        case 1:
          value = (value + left) & 0xff;
          break;
        case 2:
          value = (value + up) & 0xff;
          break;
        case 3:
          value = (value + Math.floor((left + up) / 2)) & 0xff;
          break;
        case 4:
          value = (value + paeth(left, up, upLeft)) & 0xff;
          break;
        default:
          throw new HarnessError(`unknown PNG filter ${filter}`);
      }
      target[x] = value;
    }
  }
  const data = Buffer.alloc(header.width * header.height * 4);
  for (let y = 0; y < header.height; y += 1) {
    for (let x = 0; x < header.width; x += 1) {
      const pixel = y * header.width + x;
      const source = y * stride + x * channels;
      let r;
      let g;
      let b;
      let a = 255;
      if (header.colorType === 0) {
        r = g = b = rows[source];
      } else if (header.colorType === 2) {
        r = rows[source];
        g = rows[source + 1];
        b = rows[source + 2];
      } else if (header.colorType === 3) {
        if (!palette) throw new HarnessError('indexed PNG without a PLTE chunk');
        const index = rows[source] * 3;
        r = palette[index];
        g = palette[index + 1];
        b = palette[index + 2];
      } else if (header.colorType === 4) {
        r = g = b = rows[source];
        a = rows[source + 1];
      } else {
        r = rows[source];
        g = rows[source + 1];
        b = rows[source + 2];
        a = rows[source + 3];
      }
      const target = pixel * 4;
      data[target] = r;
      data[target + 1] = g;
      data[target + 2] = b;
      data[target + 3] = a;
    }
  }
  return { width: header.width, height: header.height, data };
}

function paeth(left, up, upLeft) {
  const estimate = left + up - upLeft;
  const distanceLeft = Math.abs(estimate - left);
  const distanceUp = Math.abs(estimate - up);
  const distanceUpLeft = Math.abs(estimate - upLeft);
  if (distanceLeft <= distanceUp && distanceLeft <= distanceUpLeft) return left;
  if (distanceUp <= distanceUpLeft) return up;
  return upLeft;
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const chunk = (type, data) => {
    const output = Buffer.alloc(12 + data.length);
    output.writeUInt32BE(data.length, 0);
    output.write(type, 4, 'ascii');
    data.copy(output, 8);
    output.writeUInt32BE(crc32(output.subarray(4, 8 + data.length)), 8 + data.length);
    return output;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function diffImages(capture, reference, tolerance) {
  if (capture.width !== reference.width || capture.height !== reference.height) {
    throw new HarnessError(`image sizes differ: ${capture.width}x${capture.height} vs ${reference.width}x${reference.height}`);
  }
  const total = capture.width * capture.height;
  const mask = new Uint8Array(total);
  let changed = 0;
  for (let pixel = 0; pixel < total; pixel += 1) {
    const index = pixel * 4;
    const delta = Math.max(
      Math.abs(capture.data[index] - reference.data[index]),
      Math.abs(capture.data[index + 1] - reference.data[index + 1]),
      Math.abs(capture.data[index + 2] - reference.data[index + 2]),
      Math.abs(capture.data[index + 3] - reference.data[index + 3]),
    );
    if (delta > tolerance) {
      mask[pixel] = 1;
      changed += 1;
    }
  }
  return { mask, changed, total, ratio: total ? changed / total : 0 };
}

function buildDiffRgba(capture, mask) {
  const rgba = Buffer.alloc(capture.width * capture.height * 4);
  for (let pixel = 0; pixel < mask.length; pixel += 1) {
    const index = pixel * 4;
    if (mask[pixel]) {
      rgba[index] = 255;
      rgba[index + 1] = 64;
      rgba[index + 2] = 64;
      rgba[index + 3] = 255;
    } else {
      const gray = Math.round((capture.data[index] * 0.3 + capture.data[index + 1] * 0.59 + capture.data[index + 2] * 0.11) * 0.35);
      rgba[index] = gray;
      rgba[index + 1] = gray;
      rgba[index + 2] = gray;
      rgba[index + 3] = 255;
    }
  }
  return rgba;
}

// ---------------------------------------------------------------------------
// Colors

function parseColor(raw) {
  if (!raw) return null;
  const value = String(raw).trim().toLowerCase();
  if (value === 'transparent') return { r: 0, g: 0, b: 0, a: 0 };
  const hex = /^#([0-9a-f]{3,8})$/i.exec(value);
  if (hex) {
    let digits = hex[1];
    if (digits.length === 3 || digits.length === 4) digits = digits.split('').map((d) => d + d).join('');
    if (digits.length !== 6 && digits.length !== 8) return null;
    return {
      r: parseInt(digits.slice(0, 2), 16),
      g: parseInt(digits.slice(2, 4), 16),
      b: parseInt(digits.slice(4, 6), 16),
      a: digits.length === 8 ? parseInt(digits.slice(6, 8), 16) / 255 : 1,
    };
  }
  const rgb = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(value);
  if (rgb) {
    const alpha = rgb[4] === undefined ? 1 : rgb[4].endsWith('%') ? Number(rgb[4].slice(0, -1)) / 100 : Number(rgb[4]);
    return { r: Number(rgb[1]), g: Number(rgb[2]), b: Number(rgb[3]), a: Number.isFinite(alpha) ? alpha : 1 };
  }
  return null;
}

function sameColor(a, b) {
  return a && b && Math.abs(a.r - b.r) <= 1 && Math.abs(a.g - b.g) <= 1 && Math.abs(a.b - b.b) <= 1 && Math.abs(a.a - b.a) <= 0.01;
}

function composite(color, background) {
  const alpha = color.a + background.a * (1 - color.a);
  if (alpha <= 0) return { r: 0, g: 0, b: 0, a: 0 };
  return {
    r: (color.r * color.a + background.r * background.a * (1 - color.a)) / alpha,
    g: (color.g * color.a + background.g * background.a * (1 - color.a)) / alpha,
    b: (color.b * color.a + background.b * background.a * (1 - color.a)) / alpha,
    a: alpha,
  };
}

function relativeLuminance(color) {
  const channel = (value) => {
    const v = value / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(color.r) + 0.7152 * channel(color.g) + 0.0722 * channel(color.b);
}

function contrastRatio(foreground, background) {
  const fg = composite(foreground, background);
  const lum1 = relativeLuminance(fg);
  const lum2 = relativeLuminance(background);
  const lighter = Math.max(lum1, lum2);
  const darker = Math.min(lum1, lum2);
  return (lighter + 0.05) / (darker + 0.05);
}

// ---------------------------------------------------------------------------
// Output

function renderDryRun(plan, referenceExists) {
  const lines = [];
  lines.push('velo-web visual compare — dry run');
  lines.push(`state: ${plan.state}`);
  lines.push(`url: ${plan.url}`);
  lines.push(`viewport: ${plan.viewport.width}x${plan.viewport.height} @${plan.viewport.dpr}x (${plan.viewport.source})`);
  if (plan.reference) {
    lines.push(`reference: ${plan.reference.path} (${plan.reference.width}x${plan.reference.height})`);
  } else {
    lines.push(`reference: ${plan.fallback?.referencePath ?? 'missing'}`);
  }
  lines.push(`mode: ${plan.mode === 'pixels' ? 'pixel comparison' : 'token checklist fallback'}`);
  if (plan.mode === 'pixels') {
    lines.push(`thresholds: overall ratio <= ${plan.thresholds.overallRatio}, per-region <= ${plan.thresholds.regionRatio}, channel tolerance ${plan.thresholds.channelTolerance}`);
    lines.push(`regions: ${plan.regions.kind} (${plan.regions.count} regions${plan.regions.cols ? `, ${plan.regions.cols}x${plan.regions.rows} grid` : ''})`);
  } else {
    lines.push('fallback: no reference PNG at the expected path, so pixels cannot be compared.');
    lines.push('  checklist: structural shell contract + contrast rules + declared tokens when mapped.');
    lines.push(`  structural checks (${plan.fallback.checks.structural.length}): ${plan.fallback.checks.structural.join(', ')}`);
    lines.push(`  contrast checks (${plan.fallback.checks.contrast.length}): ${plan.fallback.checks.contrast.join(', ')}`);
    for (const source of plan.fallback.checks.declaredTokens.sources) {
      lines.push(`  token source: ${source.path} (${source.exists ? 'present' : 'missing'})`);
    }
    lines.push('  verdict: pass only when every fail-severity checklist item passes; warnings do not fail.');
    lines.push('  capture: still saved for visual review; no pixel ratio gates the run.');
  }
  lines.push(`waits: ${plan.waits.length ? plan.waits.join(', ') : '(none)'}`);
  lines.push(`outputs: ${Object.values(plan.outputs).join(', ')}`);
  lines.push(`exit: ${plan.exitPolicy}`);
  if (!referenceExists && plan.mode === 'pixels') {
    lines.push('note: the reference is missing; use --mode auto/--checklist for the fallback or --require-reference to fail.');
  }
  return `${lines.join('\n')}\n`;
}

function renderSummary(report) {
  const lines = [];
  if (report.mode === 'pixels') {
    lines.push(`visual compare ${report.result.passed ? 'PASS' : 'FAIL'} — ${report.state}`);
    lines.push(`  overall diff: ${(report.result.overallRatio * 100).toFixed(3)}% (${report.result.changedPixels}/${report.result.totalPixels} px) threshold ${(report.thresholds.overallRatio * 100).toFixed(3)}%`);
    if (report.result.worstRegion) {
      const worst = report.result.worstRegion;
      lines.push(`  worst region: ${worst.name} ${(worst.ratio * 100).toFixed(2)}% (${worst.changedPixels}/${worst.totalPixels})`);
    }
    if (report.result.regionFailure) {
      lines.push(`  region over threshold: ${report.result.regionFailure.name} ${(report.result.regionFailure.ratio * 100).toFixed(2)}% > ${(report.thresholds.regionRatio * 100).toFixed(2)}%`);
    }
  } else {
    const counts = report.checklist.counts;
    lines.push(`visual compare checklist ${report.result.passed ? 'PASS' : 'FAIL'} — ${report.state} (no reference image)`);
    lines.push(`  checks: ${counts.passed} passed, ${counts.failed} failed, ${counts.warned} warned, ${counts.skipped} skipped`);
    if (report.result.failed.length) lines.push(`  failed: ${report.result.failed.join(', ')}`);
  }
  lines.push(`  report: ${report.outputs.html}`);
  if (report.pageErrors?.length) lines.push(`  page errors: ${report.pageErrors.length} (see JSON)`);
  return `${lines.join('\n')}\n`;
}

function renderHtml(report) {
  const dark = '#101014';
  const surface = '#191921';
  const border = '#2a2a33';
  const fg = '#e6e6ea';
  const muted = '#9a9aa6';
  const accent = '#58c4dc';
  const danger = '#e06c75';
  const okColor = '#7ec699';
  const esc = (value) =>
    String(value ?? '').replace(/[&<>"']/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
  const pct = (value) => `${(value * 100).toFixed(3)}%`;
  const images = [];
  if (report.mode === 'pixels') {
    images.push('<section class="pair">');
    images.push(`<figure><img alt="reference" src="data:image/png;base64,${fs.readFileSync(path.resolve(ROOT, report.reference.path)).toString('base64')}"><figcaption>reference · ${esc(report.reference.path)}</figcaption></figure>`);
    images.push(`<figure><img alt="capture" src="data:image/png;base64,${fs.readFileSync(path.resolve(ROOT, report.capture.path)).toString('base64')}"><figcaption>capture · ${esc(report.capture.path)}</figcaption></figure>`);
    if (report.outputs.diff) {
      images.push(`<figure><img alt="diff" src="data:image/png;base64,${fs.readFileSync(path.resolve(ROOT, report.outputs.diff)).toString('base64')}"><figcaption>diff · red = changed pixels</figcaption></figure>`);
    }
    images.push('</section>');
  } else {
    images.push(`<section class="pair"><figure><img alt="capture" src="data:image/png;base64,${fs.readFileSync(path.resolve(ROOT, report.capture.path)).toString('base64')}"><figcaption>capture · ${esc(report.capture.path)}</figcaption></figure></section>`);
  }

  let body = '';
  if (report.mode === 'pixels') {
    const rows = report.regions.items
      .map((region) => {
        const ratio = region.ratio;
        const bad = ratio > report.thresholds.regionRatio;
        const width = Math.min(100, (ratio / Math.max(report.thresholds.regionRatio, 0.0001)) * 100);
        return `<tr class="${bad ? 'bad' : ''}"><td>${esc(region.name)}</td><td>${region.x},${region.y}</td><td>${region.width}×${region.height}</td><td>${region.changedPixels}/${region.totalPixels}</td><td class="num">${pct(ratio)}<span class="bar"><span style="width:${width}%"></span></span></td></tr>`;
      })
      .join('\n');
    body = `
      <h2>결과</h2>
      <p class="verdict ${report.result.passed ? 'ok' : 'bad'}">${report.result.passed ? 'PASS' : 'FAIL'} · 전체 ${pct(report.result.overallRatio)} (임계값 ${pct(report.thresholds.overallRatio)})</p>
      <table>
        <thead><tr><th>영역</th><th>위치</th><th>크기</th><th>다른 픽셀</th><th>비율 (영역 임계값 ${pct(report.thresholds.regionRatio)})</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>`;
  } else {
    const counts = report.checklist.counts;
    const rows = report.checklist.items
      .map((item) => {
        const status = item.ok === 'skip' ? 'skip' : item.ok === true ? (item.severity === 'warn' ? 'warn' : 'ok') : item.severity;
        return `<tr class="${status}"><td>${esc(item.id)}</td><td>${esc(item.kind)}</td><td>${esc(status)}</td><td>${esc(item.expected)}</td><td>${esc(item.actual)}</td><td>${esc(item.note ?? '')}</td></tr>`;
      })
      .join('\n');
    body = `
      <h2>체크리스트 (기준 이미지 없음 → 토큰/구조 폴백)</h2>
      <p class="verdict ${report.result.passed ? 'ok' : 'bad'}">${report.result.passed ? 'PASS' : 'FAIL'} · ${counts.passed} passed / ${counts.failed} failed / ${counts.warned} warned / ${counts.skipped} skipped</p>
      <table>
        <thead><tr><th>항목</th><th>종류</th><th>상태</th><th>기대</th><th>실측</th><th>비고</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>`;
  }

  const errors = report.pageErrors?.length
    ? `<h2>페이지 오류</h2><ul>${report.pageErrors.map((error) => `<li>${esc(error.kind)}: ${esc(error.text)}</li>`).join('')}</ul>`
    : '';

  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>velo-web visual compare · ${esc(report.state)}</title>
<style>
  :root { color-scheme: dark; --bg: ${dark}; --surface: ${surface}; --border: ${border}; --fg: ${fg}; --muted: ${muted}; --accent: ${accent}; --danger: ${danger}; --ok: ${okColor}; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 20px; background: var(--bg); color: var(--fg); font: 13px/1.45 ui-sans-serif, system-ui, sans-serif; }
  h1 { font-size: 18px; margin: 0 0 4px; }
  h2 { font-size: 14px; margin: 24px 0 8px; color: var(--muted); text-transform: uppercase; letter-spacing: .04em; }
  .meta { color: var(--muted); font-size: 12px; }
  .meta code { color: var(--fg); }
  .pair { display: flex; flex-wrap: wrap; gap: 12px; align-items: flex-start; }
  figure { margin: 0; border: 1px solid var(--border); border-radius: 6px; background: var(--surface); padding: 8px; max-width: 100%; }
  img { display: block; max-width: min(100%, 900px); height: auto; border-radius: 3px; background: #000; }
  figcaption { margin-top: 6px; color: var(--muted); font-size: 11px; }
  .verdict { font-weight: 600; }
  .verdict.ok { color: var(--ok); }
  .verdict.bad { color: var(--danger); }
  table { width: 100%; border-collapse: collapse; background: var(--surface); border: 1px solid var(--border); border-radius: 6px; overflow: hidden; font-size: 12px; }
  th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--border); vertical-align: top; }
  th { color: var(--muted); font-weight: 500; }
  tr:last-child td { border-bottom: 0; }
  tr.bad td { color: var(--danger); }
  tr.warn td { color: #d6b36a; }
  tr.skip td { color: var(--muted); }
  .num .bar { display: inline-block; width: 90px; height: 5px; margin-left: 8px; border-radius: 3px; background: #242430; vertical-align: middle; overflow: hidden; }
  .num .bar span { display: block; height: 100%; background: var(--accent); }
  tr.bad .num .bar span { background: var(--danger); }
  code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
  ul { margin: 6px 0 0 18px; padding: 0; }
</style>
</head>
<body>
  <h1>velo-web visual compare · ${esc(report.state)}</h1>
  <p class="meta">mode <code>${esc(report.mode)}</code> · ${esc(report.url)} · viewport ${report.viewport.width}×${report.viewport.height} @${report.viewport.dpr}x · ${esc(report.tool)} v${report.version}</p>
  ${images.join('\n')}
  ${body}
  ${errors}
</body>
</html>
`;
}

// ---------------------------------------------------------------------------
// Utilities

function isFile(target) {
  try {
    return fs.statSync(target).isFile();
  } catch {
    return false;
  }
}

function rel(target) {
  const absolute = path.resolve(target);
  const relative = path.relative(ROOT, absolute);
  return relative.startsWith('..') ? absolute : relative;
}

function unique(list) {
  return [...new Set(list)];
}

function checklistSourcePaths(state) {
  return [path.resolve(ROOT, DEFAULTS.tokens), path.resolve(ROOT, DEFAULTS.checklistDir, `${state}.json`)];
}

function readChecklistSelectors(file) {
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return (parsed.elements ?? []).map((entry) => entry.selector).filter(Boolean);
  } catch {
    return [];
  }
}

function removeDir(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  } catch {
    /* Chrome may still be releasing profile files; the temp dir is disposable */
  }
}
