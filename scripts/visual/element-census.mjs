#!/usr/bin/env node
//! Element-by-element visual gap census between velo-web and Velo for Android (dark chrome).
//!
//! One command measures every element in INVENTORY and writes the token and element tables into
//! docs/design/gap-matrix.md (between `<!-- census:*:start/end -->` markers) plus JSON on stdout.
//!
//!   node scripts/visual/element-census.mjs                 # fixture + Chrome, no server needed
//!   node scripts/visual/element-census.mjs --tokens-only   # colour tokens only, no Chrome
//!   node scripts/visual/element-census.mjs --url http://127.0.0.1:41731/   # an open dev surface
//!   node scripts/visual/element-census.mjs --json out.json --shots /tmp/shots
//!
//! Reference values come from Velo for Android (read-only): app/src/main/java/io/github/yhzion/velo/
//! ui/theme/Tokens.kt (VeloPalettes.dark) and Metrics.kt (veloSizes / veloRadii / VeloType at the
//! default Medium UI size). Web values come from src/style.css (`--*` custom properties and the
//! computed style of real DOM nodes). Colours are compared with CIE76 ΔE in Lab; the 2026-12 seeds
//! (chrome.surface 0.8, accent 39.2, overlay 12.1 …) are CIE76 values, so CIE76 is the matrix metric.
//!
//! The fixture is index.html plus representative dynamic nodes with the same classes the app builds
//! (sessions list, tabs, panes, pane menu, badges), so shell elements are measurable without a Rex
//! server. `--url` measures the actual dev surface instead; elements that only exist with a live
//! session report `unimplemented` there and in the JSON as `found: false`.
//!
//! Adding an element: append one row to INVENTORY (id, selector, reference token/value, checks),
//! rerun, commit the regenerated gap-matrix.md tables. Ids should match docs/design/elements.md
//! once #70 lands. An intentional deviation goes into ACCEPTED with a reason; the row's verdict is
//! then at most `acceptable`.

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const STYLE = path.join(ROOT, 'src/style.css');
const VIEW_STYLE = path.join(ROOT, 'src/term/view.css');
const INDEX = path.join(ROOT, 'index.html');
const MD = path.join(ROOT, 'docs/design/gap-matrix.md');
const METRIC = 'CIE76';

const VERDICTS = ['match', 'acceptable', 'mismatch', 'unimplemented'];
const RANK = { match: 0, acceptable: 1, mismatch: 2, unimplemented: 3 };

// ---------------------------------------------------------------------------------------------
// Reference: Velo for Android, dark palette, default Medium UI size (Tokens.kt / Metrics.kt).

/** Dark colours of the five Velo surface groups, as `#rrggbb`. */
const TOKENS = {
  'chrome.surface': { hex: '#0F1015', src: 'chrome.surface (D12 pane, key bar, rail)' },
  'chrome.text': { hex: '#F5F8FE', src: 'chrome.text (PK pane header title)' },
  'chrome.secondary': { hex: '#8C8F94', src: 'chrome.secondary (MB2 group header)' },
  'chrome.disabled': { hex: '#5F6064', src: 'chrome.disabled' },
  'chrome.glass': { hex: '#25282F', src: 'chrome.glass (D12 command disc, keyboard capsule)' },
  'chrome.onGlass': { hex: '#F5F8FE', src: 'chrome.onGlass (D12 key bar glyph)' },
  'chrome.glassEdge': { hex: '#424348', src: 'chrome.glassEdge (D12 disc top rim)' },
  'chrome.glassSelected': { hex: '#3A3D44', src: 'chrome.glassSelected (D12 tab capsule selected cell)' },
  'chrome.selected': { hex: '#1D1E23', src: 'chrome.selected (selected row pill)' },
  'chrome.divider': { hex: '#2B2C30', src: 'chrome.divider (hairline)' },
  'chrome.accent': { hex: '#7FA6F5', src: 'chrome.accent (CM selected cell)' },
  'sidebar.surface': { hex: '#0B0C11', src: 'sidebar.surface (D12)' },
  'sidebar.text': { hex: '#F3F4F9', src: 'sidebar.text (MB2 row title)' },
  'sidebar.secondary': { hex: '#8C8F94', src: 'sidebar.secondary (MB2 group header)' },
  'sidebar.glass': { hex: '#24262B', src: 'sidebar.glass (D12 search / eye / gear capsule)' },
  'sidebar.glassEdge': { hex: '#383C42', src: 'sidebar.glassEdge (D12 capsule top rim)' },
  'sidebar.selected': { hex: '#191A1F', src: 'sidebar.selected (D12 selected row pill)' },
  'sidebar.divider': { hex: '#2B2C30', src: 'sidebar.divider' },
  'sidebar.accent': { hex: '#63A2F6', src: 'sidebar.accent (MB2 activity dot)' },
  'overlay.surface': { hex: '#2E323E', src: 'overlay.surface (AK sheet)' },
  'overlay.text': { hex: '#FCFEFF', src: 'overlay.text (AK row text)' },
  'overlay.secondary': { hex: '#C2C3C9', src: 'overlay.secondary (AK chevron, lightened)' },
  'overlay.glass': { hex: '#393D49', src: 'overlay.glass (AK field and grouped card)' },
  'overlay.divider': { hex: '#444854', src: 'overlay.divider (AK hairline)' },
  'overlay.accent': { hex: '#7FA6F5', src: 'overlay.accent (CM, as chrome)' },
  'backdrop.surface': { hex: '#000000', src: 'backdrop.surface (L09 overview, L20 gutters)' },
  'backdrop.secondary': { hex: '#8C8F94', src: 'backdrop.secondary (derived from MB2)' },
  'raised.surface': { hex: '#15171D', src: 'raised (Tokens board)' },
  'textOnRaised': { hex: '#C2C3C9', src: 'textOnRaised (Tokens board)' },
  'paneFocus': { hex: '#B37FA6F5', src: 'paneFocus (chrome accent at 70%)' },
  danger: { hex: '#FF453A', src: 'danger (iOS dark system red)' },
  dangerText: { hex: '#FF6B61', src: 'dangerText (Controls board outlined destructive)' },
  ok: { hex: '#30D158', src: 'ok (iOS dark system green)' },
};

/** Sizes at the Medium UI size, in dp = CSS px at device-pixel-ratio 1. */
const SIZES = {
  sidebar: 320,
  tabRow: 56,
  tabTile: 30,
  tile: 8,
  pill: 24,
  field: 48,
  control: 48,
  menuItem: 48,
  menuMin: 170,
  menuPadding: 6.8,
  pane: 16,
  overlay: 32,
  badge: 11,
  edge: 1,
  paneFocus: 2,
  paneCaption: 40,
  gap: 8,
  s8: 8,
};

/** Type scale at the Medium UI size, sp = CSS px (web root is 16 px). */
const TYPE = {
  body: 16,
  header: 15,
  caption: 13,
};

const ref = (token, prop) => ({ prop, value: TOKENS[token].hex, token, kind: 'color' });
const len = (prop, value, token) => ({ prop, value, token, kind: 'length' });
const capsule = (prop = 'radius') => ({ prop, kind: 'capsule', token: 'Capsule (h/2)' });

// ---------------------------------------------------------------------------------------------
// Inventory. Every row is measured and emitted. `base` is the backdrop a translucent colour is
// composited over before ΔE is taken (default: black, the pane fill in Velo).

const INVENTORY = [
  // --- colour tokens read from src/style.css -------------------------------------------------
  { id: 'token.chrome.surface', element: '전역 배경', area: 'token', varName: '--bg', ref: [ref('chrome.surface', 'bg')], followUp: 54 },
  { id: 'token.chrome.selected', element: '선택 필(pill)', area: 'token', varName: '--v-selected', ref: [ref('chrome.selected', 'bg')], followUp: 54 },
  { id: 'token.chrome.divider', element: '구분선(hairline)', area: 'token', varName: '--border', ref: [ref('chrome.divider', 'bg')], followUp: 54 },
  { id: 'token.chrome.text', element: '기본 텍스트', area: 'token', varName: '--fg', ref: [ref('chrome.text', 'bg')], followUp: 54 },
  { id: 'token.chrome.secondary', element: '보조 텍스트', area: 'token', varName: '--muted', ref: [ref('chrome.secondary', 'bg')], followUp: 54 },
  { id: 'token.chrome.accent', element: '액센트', area: 'token', varName: '--accent', ref: [ref('chrome.accent', 'bg')], followUp: 54 },
  { id: 'token.sidebar.surface', element: '사이드바 배경', area: 'token', varName: '--v-sidebar', note: 'tokens.ts: sidebar.surface', ref: [ref('sidebar.surface', 'bg')], followUp: 54 },
  { id: 'token.overlay.surface', element: '오버레이 표면', area: 'token', varName: '--v-overlay', note: '오버레이 표면 토큰', ref: [ref('overlay.surface', 'bg')], followUp: 54 },
  { id: 'token.chrome.glass', element: '글래스 컨트롤 채움', area: 'token', varName: '--surface', ref: [ref('chrome.glass', 'bg')], followUp: 54 },
  { id: 'token.chrome.glassEdge', element: '글래스 테두리', area: 'token', varName: '--v-glass-edge', ref: [ref('chrome.glassEdge', 'bg')], followUp: 54 },
  { id: 'token.overlay.divider', element: '오버레이 구분선', area: 'token', varName: '--v-divider-overlay', ref: [ref('overlay.divider', 'bg')], followUp: 54 },
  { id: 'token.danger', element: '위험/오류', area: 'token', varName: '--v-danger', ref: [ref('danger', 'bg')], followUp: 54 },
  { id: 'token.field.surface', element: '입력 필드 채움', area: 'token', varName: '--v-glass', note: 'input/textarea는 chrome glass', ref: [ref('chrome.glass', 'bg')], followUp: 54 },

  // --- shell ---------------------------------------------------------------------------------
  {
    id: 'shell.body', element: '문서 배경', area: 'shell', selector: 'body',
    ref: [ref('chrome.surface', 'bg'), len('font-size', TYPE.caption, 'type.caption')], followUp: 54,
  },

  // --- sidebar -------------------------------------------------------------------------------
  {
    id: 'sidebar', element: '사이드바', area: 'sidebar', selector: '#sidebar',
    ref: [ref('sidebar.surface', 'bg'), len('width', SIZES.sidebar, 'sizes.sidebar'), ref('sidebar.divider', 'borderColor')],
    base: '#101014', followUp: 55,
  },
  {
    id: 'sidebar.address', element: '주소 입력', area: 'sidebar', selector: '#address',
    ref: [ref('chrome.text', 'color'), ref('chrome.glass', 'bg'), ref('chrome.glassEdge', 'borderColor'), len('radius', SIZES.pill, 'radii.pill'), len('height', SIZES.field, 'sizes.field'), len('font-size', TYPE.body, 'type.body')],
    followUp: 55,
  },
  {
    id: 'sidebar.connect', element: '연결 버튼', area: 'sidebar', selector: '#connect-button',
    ref: [ref('chrome.glass', 'bg'), ref('chrome.glassEdge', 'borderColor'), len('radius', SIZES.pill, 'radii.pill'), len('height', SIZES.control, 'sizes.control'), len('font-size', TYPE.body, 'type.body')],
    followUp: 55,
  },
  {
    id: 'sidebar.connection', element: '연결 상태 줄', area: 'sidebar', selector: '#connection',
    ref: [ref('sidebar.secondary', 'color'), len('font-size', TYPE.caption, 'type.caption')], followUp: 55,
  },
  {
    id: 'sidebar.sessions-head', element: '세션 머리글', area: 'sidebar', selector: '#sessions-head',
    ref: [ref('sidebar.secondary', 'color'), len('font-size', TYPE.header, 'type.header (sidebar section header)')],
    followUp: 55, note: '웹은 대문자·letter-spacing을 더한다',
  },
  {
    id: 'sidebar.new-session', element: '새 세션 버튼', area: 'sidebar', selector: '#new-session',
    ref: [ref('sidebar.glass', 'bg'), len('radius', SIZES.pill, 'radii.pill'), len('height', SIZES.control, 'sizes.control')],
    followUp: 55,
  },
  {
    id: 'sidebar.sessions', element: '세션 목록', area: 'sidebar', selector: '#sessions',
    ref: [len('gap', 0, 'list spacing 0 (LazyColumn; rows carry h8)')], followUp: 55,
  },
  {
    id: 'sidebar.session-row', element: '세션 행', area: 'sidebar', selector: '#sessions button:not(.selected)',
    ref: [ref('sidebar.text', 'color'), len('height', SIZES.tabRow, 'sizes.tabRow'), capsule(), len('font-size', TYPE.body, 'type.body')], followUp: 55,
    note: 'Android 행은 30dp 타일·상태 점·부제를 포함하고 최소 56dp',
  },
  {
    id: 'sidebar.session-row.selected', element: '선택된 세션 행', area: 'sidebar', selector: '#sessions button.selected',
    ref: [ref('sidebar.selected', 'bg'), ref('sidebar.text', 'color')], followUp: 55,
    note: 'Android는 선택 필만 바꾸고 제목 색은 text 유지',
  },
  {
    id: 'sidebar.foot', element: '사이드바 하단', area: 'sidebar', selector: '#sidebar-foot',
    ref: [ref('sidebar.secondary', 'color'), ref('sidebar.divider', 'borderColor'), len('font-size', TYPE.caption, 'type.caption')],
    followUp: 55,
  },

  // --- tabs and toolbar ----------------------------------------------------------------------
  {
    id: 'tabs', element: '탭 스트립', area: 'tabs', selector: '#tabs', base: '#101014',
    ref: [len('min-height', SIZES.tabTile, 'sizes.tabTile (tab capsule)')], followUp: 55,
  },
  {
    id: 'tabs.tab', element: '탭(비활성)', area: 'tabs', selector: '#tabs button:not(.active)', base: '#101014',
    ref: [ref('chrome.glass', 'bg'), len('height', SIZES.tabTile, 'sizes.tabTile'), len('radius', SIZES.tile, 'radii.tile'), len('font-size', TYPE.body, 'type.body')],
    followUp: 55, note: '웹 탭은 배경 없이 지면 위에 얹고 선택 시에만 필; 아래 모서리 직각은 툴바 부착 의도',
  },
  {
    id: 'tabs.tab.active', element: '탭(활성)', area: 'tabs', selector: '#tabs button.active',
    ref: [ref('chrome.glassSelected', 'bg'), ref('chrome.onGlass', 'color')],
    followUp: 55,
  },
  {
    id: 'toolbar', element: '툴바', area: 'tabs', selector: '#toolbar',
    ref: [ref('chrome.divider', 'borderColor'), len('gap', SIZES.s8, 'space.s8')], followUp: 55,
  },
  {
    id: 'toolbar.button', element: '툴바 버튼', area: 'tabs', selector: '#toolbar button',
    ref: [ref('chrome.glass', 'bg'), ref('chrome.glassEdge', 'borderColor'), len('radius', SIZES.pill, 'radii.pill'), len('height', SIZES.control, 'sizes.control'), len('font-size', TYPE.body, 'type.body')],
    followUp: 55,
  },

  // --- panes ---------------------------------------------------------------------------------
  {
    id: 'panes', element: '패널 영역', area: 'panes', selector: '#panes',
    ref: [ref('backdrop.surface', 'bg')], base: '#101014', followUp: 57,
  },
  {
    id: 'pane.slot', element: '패널 슬롯 여백', area: 'panes', selector: '.pane-slot',
    ref: [len('padding', SIZES.gap, 'sizes.gap')], followUp: 57,
  },
  {
    id: 'pane', element: '패널 카드', area: 'panes', selector: '#panes .pane:not(.focused)',
    ref: [ref('chrome.surface', 'bg'), ref('chrome.divider', 'borderColor'), len('border-width', SIZES.edge, 'sizes.edge'), len('radius', SIZES.pane, 'radii.pane')],
    followUp: 57,
  },
  {
    id: 'pane.focused', element: '포커스 패널', area: 'panes', selector: '#panes .pane.focused',
    ref: [{ prop: 'borderColor', value: '#5975ac', token: 'paneFocus over pane fill', kind: 'color' }, len('border-width', SIZES.paneFocus, 'sizes.paneFocus')],
    followUp: 57,
  },
  {
    id: 'pane.title', element: '패널 제목 줄', area: 'panes', selector: '.pane-title',
    ref: [ref('backdrop.surface', 'bg'), ref('textOnRaised', 'color'), len('height', SIZES.paneCaption, 'pane caption 40'), len('font-size', TYPE.caption, 'type.caption')],
    followUp: 57,
  },
  {
    id: 'pane.status', element: '패널 오류 배지', area: 'panes', selector: '.pane-status',
    ref: [ref('danger', 'color'), ref('danger', 'borderColor'), len('radius', SIZES.badge, 'radii.badge'), len('font-size', TYPE.caption, 'type.caption')],
    followUp: 57, note: '기본 display:none; 오류 시에만 보임',
  },
  {
    id: 'pane.scroll', element: '스크롤백 배지', area: 'panes', selector: '.pane-scroll',
    ref: [ref('chrome.accent', 'color'), ref('overlay.glass', 'bg'), len('radius', SIZES.badge, 'radii.badge'), len('font-size', TYPE.caption, 'type.caption')],
    base: '#000000', followUp: 57,
  },
  {
    id: 'pane.copy-hint', element: '복사 모드 힌트', area: 'panes', selector: '.copy-hint',
    ref: [ref('overlay.text', 'color'), ref('overlay.glass', 'bg'), ref('overlay.accent', 'borderColor'), len('radius', SIZES.pill, 'radii.pill'), len('font-size', TYPE.caption, 'type.caption')],
    base: '#000000', followUp: 57, note: '청록 배경 rgba(20,40,48,.92)는 기준에 없는 색',
  },
  {
    id: 'pane.menu', element: '패널 컨텍스트 메뉴', area: 'panes', selector: '.pane-menu',
    ref: [ref('overlay.surface', 'bg'), ref('overlay.divider', 'borderColor'), len('radius', SIZES.overlay, 'radii.overlay'), len('gap', SIZES.menuPadding, 'sizes.menuPadding'), len('min-width', SIZES.menuMin, 'sizes.menuMinWidth')],
    followUp: 57,
  },
  {
    id: 'pane.menu-item', element: '메뉴 항목', area: 'panes', selector: '.pane-menu button',
    ref: [ref('overlay.text', 'color'), len('height', SIZES.menuItem, 'sizes.menuItem'), len('radius', SIZES.pill, 'radii.pill'), len('font-size', TYPE.body, 'type.body')],
    followUp: 57,
  },
  {
    id: 'empty', element: '빈 상태 안내', area: 'panes', selector: '#empty',
    ref: [ref('chrome.secondary', 'color'), len('font-size', TYPE.caption, 'type.caption')], followUp: 57,
  },
];

/** Deviations explicitly accepted at review: id -> reason. The verdict is capped at `acceptable`. */
const ACCEPTED = {
  'pane.title': '웹 제목 줄은 21px 단일 행이고 배경을 띄운다(Android 캡션 40dp는 타일·미니맵 포함, 지면은 검정); 재설계는 #57',
};

// ---------------------------------------------------------------------------------------------
// Colour and size maths.

const clamp01 = (n) => Math.min(1, Math.max(0, n));

function parseColor(value) {
  const text = String(value ?? '').trim();
  if (text === '' || text === 'transparent' || text === 'none') return { hex: '#000000', a: 0 };
  const hex = /^#([0-9a-f]{3,8})$/i.exec(text);
  if (hex) {
    let digits = hex[1];
    if (digits.length === 3 || digits.length === 4) digits = digits.split('').map((d) => d + d).join('');
    const r = parseInt(digits.slice(0, 2), 16);
    const g = parseInt(digits.slice(2, 4), 16);
    const b = parseInt(digits.slice(4, 6), 16);
    const a = digits.length === 8 ? parseInt(digits.slice(6, 8), 16) / 255 : 1;
    return { hex: `#${[r, g, b].map((n) => n.toString(16).padStart(2, '0')).join('')}`, a };
  }
  const rgb = /^rgba?\(([^)]+)\)$/i.exec(text);
  if (!rgb) return { hex: '#000000', a: 0 };
  const parts = rgb[1].split(/[\s,/]+/).filter(Boolean);
  const channel = (raw) => (raw.endsWith('%') ? Math.round((parseFloat(raw) / 100) * 255) : parseFloat(raw));
  const [r, g, b] = parts.slice(0, 3).map((part) => clamp01(channel(part) / 255));
  const a = parts.length > 3 ? clamp01(channel(parts[3]) / (parts[3].endsWith('%') ? 100 : 1)) : 1;
  return { hex: `#${[r, g, b].map((n) => Math.round(n * 255).toString(16).padStart(2, '0')).join('')}`, a };
}

/** Composite a possibly translucent colour over `base`. */
function over(color, base) {
  const top = parseColor(color);
  const bottom = parseColor(base);
  if (top.a >= 1) return top.hex;
  const mix = (i) => {
    const [hi, lo] = [top.hex, bottom.hex].map((h) => parseInt(h.slice(1 + i * 2, 3 + i * 2), 16));
    return Math.round(hi * top.a + lo * (1 - top.a));
  };
  return `#${[0, 1, 2].map((i) => mix(i).toString(16).padStart(2, '0')).join('')}`;
}

function lab(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [R, G, B] = [r, g, b].map(lin);
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  return [116 * f(y) - 16, 500 * (f(x) - f(y)), 200 * (f(y) - f(z))];
}

function deltaE(a, b) {
  const [l1, a1, b1] = lab(a);
  const [l2, a2, b2] = lab(b);
  return Math.hypot(l1 - l2, a1 - a2, b1 - b2);
}

function px(value) {
  const n = parseFloat(String(value));
  return Number.isFinite(n) ? n : 0;
}

/** Bands: colour ΔE 2 / 4, length 1 / 2 px, capsule 1 px. */
function checkVerdict(check, web, measured) {
  if (check.kind === 'capsule') {
    const radius = px(web);
    const half = (measured?.rect?.height ?? 0) / 2;
    const diff = Math.abs(radius - half);
    return { verdict: diff <= 1 ? 'match' : 'mismatch', delta: { kind: 'capsule', radius, half, diff } };
  }
  if (check.kind === 'color') {
    const base = measured?.base ?? '#000000';
    const color = over(web, base);
    const de = deltaE(color, check.value);
    return {
      verdict: de <= 2 ? 'match' : de <= 4 ? 'acceptable' : 'mismatch',
      delta: { kind: 'color', de, web: color, ref: check.value, alpha: parseColor(web).a, base },
    };
  }
  const value = px(web);
  const diff = value - check.value;
  return {
    verdict: Math.abs(diff) <= 1 ? 'match' : Math.abs(diff) <= 2 ? 'acceptable' : 'mismatch',
    delta: { kind: 'length', web: value, ref: check.value, diff },
  };
}

const worst = (verdicts) => verdicts.reduce((a, b) => (RANK[b] > RANK[a] ? b : a), 'match');

// ---------------------------------------------------------------------------------------------
// src/style.css tokens (token-diff mode needs nothing else).

async function readTokens() {
  const css = await readFile(STYLE, 'utf8');
  const root = /:root\s*\{([\s\S]*?)\}/.exec(css);
  const scope = root ? root[1] : css;
  const raw = new Map();
  for (const match of scope.matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/g)) {
    if (!raw.has(match[1])) raw.set(match[1], match[2].trim());
  }
  // Resolve `var(--v-*)` alias chains so the token table measures the drawn colour.
  const resolve = (name, depth = 0) => {
    const value = raw.get(name);
    if (!value || depth > 8) return null;
    const alias = /^var\(\s*--([a-z0-9-]+)\s*\)$/.exec(value);
    if (alias) return resolve(alias[1], depth + 1);
    return /^#[0-9a-fA-F]{3,8}$/.test(value) ? value : null;
  };
  const tokens = new Map();
  for (const name of raw.keys()) {
    const value = resolve(name);
    if (value) tokens.set(name, value);
  }
  return { css, tokens };
}

function tokenRows(tokens) {
  return INVENTORY.filter((row) => row.area === 'token').map((row) => {
    const web = row.literal ?? (row.varName ? tokens.get(row.varName.replace(/^--/, '')) : null) ?? null;
    const checks = row.ref.map((check) => ({ check, ...checkVerdict(check, web ?? '#000000', { base: '#000000' }) }));
    return { row, web, checks, verdict: web ? worst(checks.map((c) => c.verdict)) : 'unimplemented' };
  });
}

// ---------------------------------------------------------------------------------------------
// Fixture: index.html + the dynamic nodes the app builds, with real classes.

const SESSION_ROWS = [
  '<li><button type="button" title="s1">빌드 로그</button></li>',
  '<li><button type="button" title="s2">vim · src/app</button></li>',
  '<li><button type="button" class="selected" title="s3">Rex</button></li>',
].join('');

const TAB_ROWS = [
  '<button type="button" role="tab" title="w1">빌드</button>',
  '<button type="button" role="tab" class="active" title="w2">배포</button>',
].join('');

const PANES = `
<div class="layer" style="left:0;top:0;width:100%;height:100%">
  <div class="pane-slot" style="left:0;top:0;width:50%;height:100%">
    <div class="pane" data-block-id="b1">
      <div class="pane-title">dev · 빌드</div>
      <canvas class="pane-canvas" width="600" height="800"></canvas>
      <div class="pane-status" style="display:block">연결 오류 · 재시도 중</div>
      <button type="button" class="pane-scroll">↑ 120줄</button>
      <div class="copy-hint">COPY MODE · 방향키 이동 · Shift 확장 · Esc 종료</div>
      <div class="pane-menu"><button type="button">복사</button><button type="button">붙여넣기</button></div>
      <textarea class="pane-ime" aria-label="터미널 입력"></textarea>
    </div>
  </div>
  <div class="pane-slot" style="left:50%;top:0;width:50%;height:100%">
    <div class="pane focused" data-block-id="b2">
      <div class="pane-title">dev · 배포</div>
      <canvas class="pane-canvas" width="600" height="800"></canvas>
    </div>
  </div>
</div>`;

async function buildFixture() {
  const html = await readFile(INDEX, 'utf8');
  const app = /<div id="app">([\s\S]*)<\/div>\s*<script/.exec(html);
  if (!app) throw new Error('index.html: #app block not found');
  const body = app[0]
    .replace(/<\/div>\s*<script[\s\S]*$/, '</div>')
    .replace('<ul id="sessions"></ul>', `<ul id="sessions">${SESSION_ROWS}</ul>`)
    .replace('<div id="tabs" role="tablist"></div>', `<div id="tabs" role="tablist">${TAB_ROWS}</div>`)
    .replace('<div id="panes"></div>', `<div id="panes">${PANES}</div>`);
  return `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<title>velo-web element census fixture</title>
<link rel="stylesheet" href="${pathToFileUrl(STYLE)}">
<link rel="stylesheet" href="${pathToFileUrl(VIEW_STYLE)}">
</head>
<body>
${body}
</body>
</html>`;
}

function pathToFileUrl(file) {
  return new URL(`file://${path.resolve(file)}`).href;
}

// ---------------------------------------------------------------------------------------------
// Chrome over CDP (no dependencies: global fetch + WebSocket in Node >= 22).

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

function findChrome() {
  const candidates = [
    process.env.CHROME_PATH,
    process.env.CHROME,
    '/usr/bin/google-chrome',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ].filter(Boolean);
  return candidates.find((candidate) => existsSync(candidate)) ?? null;
}

async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} -> ${response.status}`);
  return response.json();
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(fn, { timeout = 15000, interval = 100, what = 'condition' } = {}) {
  const until = Date.now() + timeout;
  let lastError = null;
  while (Date.now() < until) {
    try {
      const value = await fn();
      if (value) return value;
    } catch (error) {
      lastError = error;
    }
    await sleep(interval);
  }
  throw new Error(`timed out waiting for ${what}${lastError ? ` (${lastError.message})` : ''}`);
}

class Cdp {
  constructor(socket) {
    this.socket = socket;
    this.nextId = 0;
    this.pending = new Map();
    socket.addEventListener('message', (event) => {
      const message = JSON.parse(typeof event.data === 'string' ? event.data : String(event.data));
      const entry = this.pending.get(message.id);
      if (!entry) return;
      this.pending.delete(message.id);
      if (message.error) entry.reject(new Error(`${entry.method}: ${message.error.message}`));
      else entry.resolve(message.result);
    });
  }

  static async connect(url) {
    const socket = new WebSocket(url);
    await new Promise((resolve, reject) => {
      socket.addEventListener('open', resolve, { once: true });
      socket.addEventListener('error', () => reject(new Error(`WebSocket ${url} failed`)), { once: true });
    });
    return new Cdp(socket);
  }

  send(method, params = {}) {
    const id = ++this.nextId;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject, method }));
  }

  close() {
    try {
      this.socket.close();
    } catch {
      /* already closed */
    }
  }
}

async function startChrome(url, viewport) {
  const chrome = findChrome();
  if (!chrome) {
    throw new Error(
      'Chrome/Chromium not found. Set CHROME_PATH, or use --tokens-only for the colour-token diff.',
    );
  }
  const port = await freePort();
  const profile = await mkdtemp(path.join(tmpdir(), 'velo-census-profile-'));
  const args = [
    '--headless=new',
    '--disable-gpu',
    '--hide-scrollbars',
    '--no-sandbox',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-extensions',
    '--disable-background-networking',
    '--force-device-scale-factor=1',
    `--window-size=${viewport.width},${viewport.height}`,
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${port}`,
    url,
  ];
  const child = spawn(chrome, args, { stdio: ['ignore', 'ignore', 'pipe'] });
  let stderr = '';
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  const stop = async () => {
    if (!child.killed) child.kill('SIGKILL');
    await rm(profile, { recursive: true, force: true }).catch(() => { });
  };
  try {
    const version = await waitFor(() => fetchJson(`http://127.0.0.1:${port}/json/version`), {
      what: `Chrome devtools on ${port}`,
      timeout: 20000,
      interval: 150,
    }).catch((error) => {
      throw new Error(`${error.message}; chrome stderr: ${stderr.slice(-500)}`);
    });
    const pages = await waitFor(
      async () => {
        const list = await fetchJson(`http://127.0.0.1:${port}/json/list`);
        return list.find((target) => target.type === 'page' && target.url.startsWith('file:')) ??
          list.find((target) => target.type === 'page');
      },
      { what: 'a page target', timeout: 10000 },
    );
    const cdp = await Cdp.connect(pages.webSocketDebuggerUrl);
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await cdp.send('Page.navigate', { url });
    await waitFor(
      async () => {
        const result = await cdp.send('Runtime.evaluate', {
          expression:
            "document.readyState === 'complete' && !!document.querySelector('#sidebar') && getComputedStyle(document.body).backgroundColor !== 'rgba(0, 0, 0, 0)'",
          returnByValue: true,
        });
        return result.result?.value === true;
      },
      { what: 'the fixture document and its stylesheet', timeout: 15000 },
    );
    return { cdp, version, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------
// DOM measurement.

const PROPS = [
  'color',
  'backgroundColor',
  'borderTopColor',
  'borderRightColor',
  'borderBottomColor',
  'borderLeftColor',
  'borderTopWidth',
  'borderRightWidth',
  'borderBottomWidth',
  'borderLeftWidth',
  'borderTopLeftRadius',
  'borderBottomLeftRadius',
  'fontSize',
  'fontWeight',
  'letterSpacing',
  'lineHeight',
  'paddingTop',
  'paddingLeft',
  'rowGap',
  'columnGap',
  'gap',
  'display',
  'visibility',
  'opacity',
  'minWidth',
  'minHeight',
];

const ACCESSOR = {
  bg: 'backgroundColor',
  color: 'color',
  borderColor: 'borderTopColor',
  borderWidth: 'borderTopWidth',
  radius: 'borderTopLeftRadius',
  fontSize: 'fontSize',
  letterSpacing: 'letterSpacing',
  gap: 'gap',
  padding: 'paddingTop',
  minWidth: 'minWidth',
  minHeight: 'minHeight',
};

async function measure(cdp, rows, viewport) {
  const selectors = rows.map((row) => ({ id: row.id, selector: row.selector }));
  const expression = `
(() => {
  const selectors = ${JSON.stringify(selectors)};
  const props = ${JSON.stringify(PROPS)};
  return selectors.map(({ id, selector }) => {
    const el = document.querySelector(selector);
    if (!el) return { id, found: false };
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const computed = {};
    for (const prop of props) computed[prop] = style[prop];
    return {
      id,
      found: true,
      rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
      computed,
      inViewport:
        rect.width > 0 && rect.height > 0 && rect.x < ${viewport.width} && rect.y < ${viewport.height} &&
        rect.x + rect.width > 0 && rect.y + rect.height > 0,
    };
  });
})()`;
  const result = await cdp.send('Runtime.evaluate', { expression, returnByValue: true });
  if (result.exceptionDetails) {
    throw new Error(`measurement failed: ${result.exceptionDetails.text ?? 'unknown'}`);
  }
  return result.result.value;
}

/** Read a measured property, falling back to the edge that is actually drawn (top/right/bottom/left). */
function resolved(measured, prop) {
  const key = prop.replace(/-([a-z])/g, (_, letter) => letter.toUpperCase());
  if (key === 'width') return `${measured.rect.width}px`;
  if (key === 'height') return `${measured.rect.height}px`;
  const computed = measured.computed;
  if (key === 'borderColor') {
    for (const edge of ['Top', 'Right', 'Bottom', 'Left']) {
      const width = px(computed[`border${edge}Width`]);
      const color = computed[`border${edge}Color`];
      if (width > 0 && parseColor(color).a > 0) return color;
    }
    return computed.borderTopColor;
  }
  if (key === 'borderWidth') {
    const widths = ['borderTopWidth', 'borderRightWidth', 'borderBottomWidth', 'borderLeftWidth'].map((key) => px(computed[key]));
    return `${Math.max(...widths)}px`;
  }
  if (key === 'gap') {
    const value = computed.gap;
    return value && value !== 'normal' ? value : computed.rowGap;
  }
  return computed[ACCESSOR[key] ?? key];
}

function elementRow(row, measured) {
  if (!measured || !measured.found) {
    return { row, found: false, checks: [], verdict: 'unimplemented', note: row.note ?? 'selector not found in the measured surface' };
  }
  const base = row.base ?? '#000000';
  const checks = row.ref.map((check) => {
    const web = resolved(measured, check.prop);
    const result = checkVerdict(check, web, { rect: measured.rect, base });
    return { check, verdict: result.verdict, delta: result.delta, web };
  });
  let verdict = worst(checks.map((check) => check.verdict));
  const accepted = ACCEPTED[row.id];
  if (accepted && verdict === 'mismatch') verdict = 'acceptable';
  return { row, found: true, measured, checks, verdict, accepted };
}

// ---------------------------------------------------------------------------------------------
// Screenshots.

async function captureShots(cdp, results, dir, viewport) {
  await mkdir(dir, { recursive: true });
  const written = [];
  for (const item of results) {
    if (!item.found || !item.measured?.inViewport) continue;
    const clip = {
      x: Math.max(0, Math.floor(item.measured.rect.x)),
      y: Math.max(0, Math.floor(item.measured.rect.y)),
      width: Math.min(viewport.width, Math.ceil(item.measured.rect.width)),
      height: Math.min(viewport.height, Math.ceil(item.measured.rect.height)),
      scale: 1,
    };
    clip.width = Math.min(clip.width, viewport.width - clip.x);
    clip.height = Math.min(clip.height, viewport.height - clip.y);
    if (clip.width < 1 || clip.height < 1) continue;
    const shot = await cdp.send('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: false,
      clip,
    });
    const file = path.join(dir, `${item.row.id}.png`);
    await writeFile(file, Buffer.from(shot.data, 'base64'));
    written.push({ id: item.row.id, file, width: clip.width, height: clip.height });
  }
  return written;
}

// ---------------------------------------------------------------------------------------------
// Output: JSON rows and the Markdown tables.

function fmtCheck({ check, delta }) {
  const label = check.kind === 'color' ? check.token ?? 'colour' : check.token ?? check.prop;
  if (delta.kind === 'color') {
    const alpha = delta.alpha < 1 ? ` a${delta.alpha.toFixed(2)}→${delta.base}` : '';
    return `${label} ΔE ${delta.de.toFixed(2)} (web ${delta.web}${alpha} / ref ${delta.ref})`;
  }
  if (delta.kind === 'capsule') {
    return `${label} r${delta.radius.toFixed(1)}/h2 ${delta.half.toFixed(1)}`;
  }
  const sign = delta.diff > 0 ? '+' : '';
  return `${check.prop} ${sign}${delta.diff.toFixed(1)}px (${delta.web} / ${delta.ref})`;
}

const esc = (text) => String(text).replace(/\|/g, '\\|');
const verdictCell = (verdict) => `\`${verdict}\``;

function inventoryTable(rows) {
  const head = [
    '| element | id | area | selector | reference | follow-up |',
    '|---|---|---|---|---|---|',
  ];
  const body = rows.map((row) => {
    const selector = row.area === 'token' ? `\`${row.literal ?? `var(${row.varName})`}\`` : `\`${esc(row.selector)}\``;
    const reference = row.ref
      .map((check) => (check.kind === 'capsule' ? `${check.token ?? check.prop}` : `${check.token ?? check.prop} ${check.kind === 'color' ? check.value : `${check.value}px`}`))
      .join(', ');
    return `| ${esc(row.element)} | \`${row.id}\` | ${row.area} | ${selector} | ${esc(reference)} | #${row.followUp} |`;
  });
  return [...head, ...body].join('\n');
}

function tokensTable(tokenResults) {
  const head = ['| token | web | reference | ΔE | verdict | follow-up |', '|---|---|---|---|---|---|'];
  const body = tokenResults.map((result) => {
    const web = result.web ? `${result.web}${result.row.literal ? ' (literal)' : ` (var(${result.row.varName}))`}` : '—';
    const check = result.row.ref[0];
    const de = result.checks[0]?.delta?.de;
    const reference = `${check.token} ${check.value}`;
    const note = result.row.note ? ` — ${result.row.note}` : '';
    return `| \`${result.row.id}\` | ${web}${note} | ${reference} | ${Number.isFinite(de) ? de.toFixed(2) : '—'} | ${verdictCell(result.verdict)} | #${result.row.followUp} |`;
  });
  return [...head, ...body].join('\n');
}

function elementsTable(elementResults) {
  const head = ['| element | id | measured | verdict | Δ (web / reference) | follow-up |', '|---|---|---|---|---|---|'];
  const body = elementResults.map((result) => {
    const measured = result.found
      ? `${Math.round(result.measured.rect.width)}×${Math.round(result.measured.rect.height)} @ ${Math.round(result.measured.rect.x)},${Math.round(result.measured.rect.y)}`
      : 'not found';
    const deltas = result.checks.map(fmtCheck).join('; ') || '—';
    const accepted = result.accepted ? ` — accepted: ${result.accepted}` : '';
    const note = result.note ? ` — ${result.note}` : '';
    return `| ${esc(result.row.element)} | \`${result.row.id}\` | ${measured} | ${verdictCell(result.verdict)} | ${esc(deltas)}${esc(accepted)}${esc(note)} | #${result.row.followUp} |`;
  });
  return [...head, ...body].join('\n');
}

function countsTable(tokenResults, elementResults) {
  const all = [...tokenResults, ...elementResults];
  const count = (verdict) => all.filter((result) => result.verdict === verdict).length;
  return [
    `| rows | match | acceptable | mismatch | unimplemented |`,
    `|---|---|---|---|---|`,
    `| ${all.length} | ${count('match')} | ${count('acceptable')} | ${count('mismatch')} | ${count('unimplemented')} |`,
  ].join('\n');
}

const START = (name) => `<!-- census:${name}:start -->`;
const END = (name) => `<!-- census:${name}:end -->`;

function replaceBlock(doc, name, body) {
  const start = START(name);
  const end = END(name);
  const from = doc.indexOf(start);
  const to = doc.indexOf(end);
  if (from < 0 || to < from) throw new Error(`gap-matrix.md: ${start} / ${end} markers missing`);
  return `${doc.slice(0, from + start.length)}\n${body.trimEnd()}\n${doc.slice(to)}`;
}

function defaultDoc() {
  return `# Velo 웹 비주얼 갭 매트릭스

이 문서는 Velo for Android(다크 크롬)를 기준으로 현재 웹 구현의 요소별 차이를 수치로 기록한다.
표는 하네스가 생성한다. 산문은 사람이 고친다.

## 기준과 지표

- 기준 SSoT: \`velo-android/app/src/main/java/io/github/yhzion/velo/ui/theme/Tokens.kt\`의
  \`VeloPalettes.dark\`(색)와 \`Metrics.kt\`의 \`veloSizes\`/\`veloRadii\`/\`VeloType\`을 **기본 Medium UI
  크기**로 읽은 값이다. Medium에서는 \`medium()\` 변환이 상쇄되어 값이 보드의 dp와 같다.
- 색 차이는 CIE76 ΔE(Lab)다. 2026-12 시드(chrome.surface 0.8, accent 39.2, overlay 12.1 …)가
  CIE76로 계산돼 있어 지표를 하나로 고정했다. 반투명 색은 행의 \`base\`(기본 검정) 위에
  합성한 뒤 비교한다.
- 배율: CSS px = dp(device-pixel-ratio 1). Android dp와 웹 px를 그대로 비교한다.

## 판정 어휘와 임계값

| verdict | 규칙 | 의미 |
|---|---|---|
| \`match\` | ΔE ≤ 2, 길이/폰트 차 ≤ 1 px | 눈에 띄지 않는 차이 |
| \`acceptable\` | ΔE ≤ 4, 길이/폰트 차 ≤ 2 px, 또는 \`ACCEPTED\`에 사유가 있는 행 | 명시적으로 수용한 차이(사유 필수) |
| \`mismatch\` | ΔE > 4 또는 길이/폰트 차 > 2 px | 고치거나 사유를 남겨야 함 |
| \`unimplemented\` | 선택자가 측정 표면에 없음 | 웹에 아직 없는 요소 |

AGENTS.md의 "ΔE > 2 또는 1 px 초과는 고치거나 매트릭스에 사유와 함께 명시적으로 수용"을
그대로 옮겼다. 즉 \`mismatch\`는 후속 이슈가 소유하고, 수용은 \`acceptable\` + 사유로만 인정한다.
한 행의 판정은 검사 항목 중 가장 나쁜 값이다.

## 사용법 (1커맨드)

\`\`\`sh
node scripts/visual/element-census.mjs                 # fixture + headless Chrome, 서버 불필요
node scripts/visual/element-census.mjs --json /tmp/gap.json --shots /tmp/gap-shots
node scripts/visual/element-census.mjs --tokens-only   # 색 토큰만, Chrome 없이
node scripts/visual/element-census.mjs --url http://127.0.0.1:41731/   # 열린 dev 표면 실측
node scripts/visual/element-census.mjs --check         # 표/어휘 완전성 검사, 실패 시 exit 1
\`\`\`

기본 실행은 \`index.html\`과 \`src/style.css\`로 fixture를 만들고(연결 없이도 존재하는 셸 요소와
앱이 만드는 동적 클래스의 대표 노드), 고정 뷰포트 1440×900에서 DOM rect별 PNG를 캡처하고
computed style을 읽는다. \`--url\`은 실제 dev 표면을 잰다. 세션이 연결돼야 생기는 요소는 그
모드에서 \`unimplemented\`로 남는다. \`--tokens-only\`는 \`src/style.css\`의 \`--*\` 값만 읽어 색
토큰 표를 갱신한다(서버·브라우저 불필요). JSON은 stdout으로 나가고, 표는 이 문서의
\`census:*\` 마커 사이만 다시 쓴다. 스크린샷 경로는 실행 블록에 적힌다.

## UI PR이 행을 추가하는 방법

1. \`docs/design/elements.md\`(#70)의 요소 id를 쓴다. 아직 없으면 새 id를 만들고 이 문서의
   인벤토리에 적는다.
2. \`scripts/visual/element-census.mjs\`의 \`INVENTORY\`에 한 행을 추가한다:
   \`id\`, \`element\`, \`area\`, \`selector\`(또는 토큰 \`varName\`/\`literal\`), \`ref\` 검사 목록
   (색 토큰 또는 Medium 기준 수치), \`followUp\` 이슈 번호.
3. 의도적 차이는 \`ACCEPTED\`에 \`id: 사유\`를 넣는다. 사유 없는 \`mismatch\`는 병합하지 않는다.
4. \`node scripts/visual/element-census.mjs\`를 실행해 표를 갱신하고, PNG와 함께 PR에 첨부한다.
5. 표에서 \`mismatch\`인 행은 \`followUp\` 이슈가 소유한다.

## 토큰 차이 (현재 웹 \`src/style.css\` vs Velo dark)

${START('tokens')}
${END('tokens')}

## 요소별 실측 (fixture, 1440×900)

${START('elements')}
${END('elements')}

## 인벤토리 (최소본, #70 대기)

#70(\`docs/design/elements.md\`)이 병합되면 id를 그 문서에 맞춘다. 현재는 \`index.html\`,
\`src/style.css\`, \`src/term/view.ts\`가 만드는 셸 요소만 담는다. 팔레트·QR·설정·리모트·메뉴
화면은 각 모듈이 주입하는 CSS라 이 인벤토리 밖이며 #70/#60이 정의한 뒤 행을 추가한다.

${START('inventory')}
${END('inventory')}

## 요약

${START('counts')}
${END('counts')}

## 후속 이슈

| 이슈 | 범위 |
|---|---|
| #54 | 디자인 토큰·전역 크롬(색 ΔE) |
| #55 | 사이드바·탭·툴바 시각 골격(치수·반경·행 높이) |
| #57 | 패널 크롬·복사 모드·메뉴 |
| #59 | 안드로이드 실기 캡처와 대조 |
| #60 | 웹 비주얼 비교 하네스 |
| #70 | UI 요소 전수 인벤토리(id SSoT) |

## 실행 기록

${START('run')}
${END('run')}
`;
}

// ---------------------------------------------------------------------------------------------
// CLI.

function parseArgs(argv) {
  const options = {
    url: null,
    tokensOnly: false,
    json: null,
    shots: null,
    noShots: false,
    md: MD,
    viewport: { width: 1440, height: 900 },
    quiet: false,
    check: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => {
      const next = argv[i + 1];
      if (!next || next.startsWith('--')) throw new Error(`${arg} needs a value`);
      i += 1;
      return next;
    };
    switch (arg) {
      case '--url': options.url = value(); break;
      case '--tokens-only': options.tokensOnly = true; break;
      case '--json': options.json = value(); break;
      case '--shots': options.shots = value(); break;
      case '--no-shots': options.noShots = true; break;
      case '--md': options.md = path.resolve(value()); break;
      case '--quiet': options.quiet = true; break;
      case '--check': options.check = true; break;
      case '--viewport': {
        const match = /^(\d+)x(\d+)$/.exec(value());
        if (!match) throw new Error('--viewport expects WIDTHxHEIGHT');
        options.viewport = { width: Number(match[1]), height: Number(match[2]) };
        break;
      }
      case '--help':
      case '-h':
        printsHelp();
        process.exit(0);
      default:
        throw new Error(`unknown option ${arg} (try --help)`);
    }
  }
  return options;
}

function printsHelp() {
  process.stdout.write(`element-census: measure velo-web against Velo dark references

  --tokens-only        colour-token diff from src/style.css (no Chrome, no server)
  --url <url>          measure this dev surface instead of the fixture
  --json <path>        also write the JSON report to <path>
  --shots <dir>        screenshot directory (default: a temp dir)
  --no-shots           skip per-element PNGs
  --md <path>          gap-matrix path (default: docs/design/gap-matrix.md)
  --viewport <WxH>     fixed viewport (default: 1440x900)
  --check              fail when tables/verdicts are incomplete
  --quiet              no JSON on stdout
`);
}

async function writeMarkdown(file, blocks) {
  await mkdir(path.dirname(file), { recursive: true });
  let doc = existsSync(file) ? await readFile(file, 'utf8') : defaultDoc();
  for (const [name, body] of Object.entries(blocks)) {
    if (!body && !doc.includes(START(name))) continue;
    doc = replaceBlock(doc, name, body);
  }
  await writeFile(file, doc);
}

function runBlock({ options, source, shots, tokenResults, elementResults, startedAt, chrome }) {
  const shotDir = shots.length > 0 ? path.dirname(shots[0].file) : null;
  const lines = [
    `- 실행: \`${new Date().toISOString()}\` (${((Date.now() - startedAt) / 1000).toFixed(1)}s)`,
    `- 소스: ${source}`,
    `- 뷰포트: ${options.viewport.width}×${options.viewport.height}, devicePixelRatio 1`,
    `- 지표: ${METRIC} ΔE; 임계값 ΔE 2/4, 길이 1/2 px`,
    `- Chrome: ${chrome ?? 'n/a'}`,
    `- 스크린샷: ${shots.length > 0 ? `${shots.length}개 · \`${shotDir}\`` : '생략'}`,
    `- 커맨드: \`node scripts/visual/element-census.mjs${options.url ? ` --url ${options.url}` : ''}${options.tokensOnly ? ' --tokens-only' : ''}\``,
  ];
  return `<!-- ${tokenResults.length} token rows, ${elementResults.length} element rows -->\n${lines.join('\n')}`;
}

function completeness({ tokenResults, elementResults, options, markdown, jsonText }) {
  const problems = [];
  const ids = INVENTORY.map((row) => row.id);
  if (new Set(ids).size !== ids.length) problems.push('INVENTORY has duplicate ids');
  const verdicts = [...tokenResults, ...elementResults].map((result) => result.verdict);
  for (const verdict of verdicts) {
    if (!VERDICTS.includes(verdict)) problems.push(`verdict outside vocabulary: ${verdict}`);
  }
  for (const row of INVENTORY) {
    const measured = [...tokenResults, ...elementResults].find((result) => result.row.id === row.id);
    if (!measured) problems.push(`row missing from results: ${row.id}`);
    if (row.area === 'token' && !tokenResults.some((result) => result.row.id === row.id)) {
      problems.push(`token row missing from token table: ${row.id}`);
    }
    if (row.area !== 'token' && !options.tokensOnly && !elementResults.some((result) => result.row.id === row.id)) {
      problems.push(`element row missing from element table: ${row.id}`);
    }
  }
  for (const row of tokenResults) {
    if (!markdown.includes(`\`${row.row.id}\``)) problems.push(`token id absent from Markdown: ${row.row.id}`);
  }
  for (const row of elementResults) {
    if (!markdown.includes(`\`${row.row.id}\``)) problems.push(`element id absent from Markdown: ${row.row.id}`);
  }
  const report = JSON.parse(jsonText);
  if (report.metric !== METRIC) problems.push(`JSON metric is ${report.metric}`);
  return problems;
}

async function main() {
  const startedAt = Date.now();
  const options = parseArgs(process.argv.slice(2));
  const { tokens } = await readTokens();
  const tokensResult = tokenRows(tokens);

  let elementResults = [];
  let shots = [];
  let chromeLabel = null;
  let source = 'fixture: index.html + src/style.css + src/term/view.css';
  let cdp = null;
  let stopChrome = null;

  if (!options.tokensOnly) {
    const fixture = options.url ? null : await buildFixture();
    let url = options.url;
    if (fixture) {
      const dir = await mkdtemp(path.join(tmpdir(), 'velo-census-fixture-'));
      const file = path.join(dir, 'fixture.html');
      await writeFile(file, fixture);
      url = pathToFileUrl(file);
    }
    const started = await startChrome(url, options.viewport);
    cdp = started.cdp;
    stopChrome = started.stop;
    chromeLabel = started.version['Browser'] ?? 'chrome';
    source = options.url ? `dev surface: ${options.url}` : 'fixture: index.html + src/style.css + src/term/view.css';
    try {
      const rows = INVENTORY.filter((row) => row.area !== 'token');
      const measured = await measure(cdp, rows, options.viewport);
      const byId = new Map(measured.map((item) => [item.id, item]));
      elementResults = rows.map((row) => elementRow(row, byId.get(row.id)));
      if (!options.noShots) {
        const dir = options.shots ?? path.join(await mkdtemp(path.join(tmpdir(), 'velo-census-shots-')), 'shots');
        shots = await captureShots(cdp, elementResults, dir, options.viewport);
      }
    } finally {
      cdp.close();
      await stopChrome();
    }
  }

  const all = [...tokensResult, ...elementResults];
  const counts = Object.fromEntries(VERDICTS.map((verdict) => [verdict, all.filter((result) => result.verdict === verdict).length]));
  const report = {
    generatedAt: new Date().toISOString(),
    metric: METRIC,
    thresholds: { deltaE: { match: 2, acceptable: 4 }, lengthPx: { match: 1, acceptable: 2 } },
    source,
    viewport: { ...options.viewport, deviceScaleFactor: 1 },
    chrome: chromeLabel,
    shots,
    counts,
    rows: all.map((result) => ({
      id: result.row.id,
      element: result.row.element,
      area: result.row.area,
      selector: result.row.selector ?? null,
      token: result.row.varName ?? result.row.literal ?? null,
      followUp: result.row.followUp,
      note: result.row.note ?? null,
      accepted: result.accepted ?? null,
      verdict: result.verdict,
      found: result.found ?? true,
      web: result.area === 'token' || result.row.area === 'token' ? result.web : null,
      rect: result.measured?.rect ?? null,
      checks: result.checks.map(({ check, delta, verdict }) => ({
        prop: check.prop,
        token: check.token ?? null,
        reference: check.value,
        kind: check.kind,
        delta,
        verdict,
      })),
    })),
  };
  const jsonText = JSON.stringify(report, null, 2);

  const blocks = {
    tokens: tokensTable(tokensResult),
    inventory: inventoryTable(INVENTORY),
    run: runBlock({ options, source, shots, tokenResults: tokensResult, elementResults, startedAt, chrome: chromeLabel }),
  };
  if (!options.tokensOnly) {
    blocks.elements = elementsTable(elementResults);
    blocks.counts = countsTable(tokensResult, elementResults);
  }
  await writeMarkdown(options.md, blocks);
  if (options.json) {
    await mkdir(path.dirname(path.resolve(options.json)), { recursive: true });
    await writeFile(path.resolve(options.json), `${jsonText}\n`);
  }
  if (!options.quiet) process.stdout.write(`${jsonText}\n`);

  if (options.check) {
    const markdown = await readFile(options.md, 'utf8');
    const problems = completeness({ tokenResults: tokensResult, elementResults, options, markdown, jsonText });
    if (problems.length > 0) {
      process.stderr.write(`element-census --check failed:\n${problems.map((p) => `  - ${p}`).join('\n')}\n`);
      process.exitCode = 1;
    } else {
      process.stderr.write(`element-census --check ok: ${all.length} rows, ${options.tokensOnly ? 'tokens only' : 'fixture'}.\n`);
    }
  }

  const summary = `${all.length} rows (match ${counts.match}, acceptable ${counts.acceptable}, mismatch ${counts.mismatch}, unimplemented ${counts.unimplemented}); ${shots.length} shots; md ${path.relative(ROOT, options.md)}`;
  process.stderr.write(`element-census: ${summary}\n`);
}

main().catch((error) => {
  process.stderr.write(`element-census failed: ${error.stack ?? error.message}\n`);
  process.exitCode = 1;
});
