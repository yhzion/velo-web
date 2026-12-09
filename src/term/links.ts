//! Link detection over a pane frame: URLs, bare `localhost:port` targets, file paths and
//! e-mail addresses, returned with the cell ranges they cover so a click can hit-test them.
//!
//! Wide glyphs occupy two columns: the base cell reports `span === 2` and the next cell is
//! its continuation. Scanned text treats the glyph as one unit whose cell range advances by
//! its display width, so a link containing a wide glyph covers both halves and a click on
//! either half hits it. A wide glyph is never split by a match.
//!
//! Soft wraps are ambiguous in the frame protocol: a frame has no per-row wrap flag. We
//! join a row that fills the last column with a following row that starts at column 0 —
//! a URL split by the terminal is the common case — but a hard newline that happens to
//! fill the row looks identical and would be joined too. Pass `joinWrapped: false` when
//! the caller knows newlines are meaningful.
//!
//! Matches are de-duplicated per logical line: the longest match wins and a shorter one
//! overlapping it is dropped (ties favour the more specific kind). This keeps an address
//! inside a URL path, for example, from being reported as separate links.

import type { Frame } from '../core/loader';

export type LinkKind = 'url' | 'localhost' | 'file' | 'email';

/** What activating a link should do. Execution/UI belongs to the integration layer. */
export type LinkAction =
  | { type: 'open-url'; url: string }
  | { type: 'forward-port'; host: string; port: number; path: string }
  | { type: 'download-file'; path: string }
  | { type: 'compose-mail'; address: string };

/** A half-open column range `[start, end)` on one frame row. */
export interface LinkCellRange {
  row: number;
  start: number;
  end: number;
}

export interface FrameLink {
  kind: LinkKind;
  /** The matched text as it appears in the frame, without trailing punctuation. */
  text: string;
  action: LinkAction;
  /** Cell footprint, in reading order; more than one range when the link wrapped. */
  ranges: LinkCellRange[];
}

export interface LinkScanOptions {
  /** Join soft-wrapped rows (default true). See the module comment on ambiguity. */
  joinWrapped?: boolean;
}

export interface CellPoint {
  row: number;
  col: number;
}

/** How a click position maps onto the frame grid, in CSS pixels. */
export interface LinkGeometry {
  cellW: number;
  cellH: number;
  /** Canvas origin of column 0 / row 0; omit for an un-padded canvas. */
  originX?: number;
  originY?: number;
}

/** Classification of one already-extracted token, without a cell footprint. */
export interface LinkMatch {
  kind: LinkKind;
  text: string;
  action: LinkAction;
}

interface GlyphPosition {
  row: number;
  col: number;
  width: number;
}

interface RowData {
  text: string;
  positions: GlyphPosition[];
  /** First non-blank column, or -1 for a blank row. */
  firstCol: number;
  /** Column after the last non-blank glyph, i.e. the row's used width. */
  lastEnd: number;
}

interface LogicalLine {
  text: string;
  positions: GlyphPosition[];
}

interface LinkPattern {
  kind: LinkKind;
  priority: number;
  regex: RegExp;
}

interface Classified {
  kind: LinkKind;
  action: LinkAction;
}

interface RawMatch extends Classified {
  lineIndex: number;
  start: number;
  end: number;
  priority: number;
}

const decoder = new TextDecoder();

const EMAIL_PATTERN = /(?<![\w.%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}(?![\w-])/g;
const LOCALHOST_PATTERN = /(?<![\w@.-])(?:localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1\]):\d{1,5}(?:\/[^\s<>"'`]*)?/gi;
const URL_PATTERN = /(?<![\w@])(?:https?:\/\/|www\.)[^\s<>"'`]+/gi;
const WINDOWS_PATH_PATTERN = /(?<![\w])(?:[A-Za-z]:[\\/]|\\\\)[^\s<>"'`|?*]+/g;
const POSIX_PATH_PATTERN = /(?<![\w.~/-])(?:~|\.{1,2})?\/[^\s<>"'`|?*]+/g;
const RELATIVE_PATH_PATTERN = /(?<![\w.~/-])(?:[A-Za-z0-9._-]+\/){2,}[A-Za-z0-9._-]+/g;
const RELATIVE_FILE_PATTERN = /(?<![\w.~/-])[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\.[A-Za-z0-9]+/g;

// Longest match wins regardless of order; priority breaks equal-length overlaps.
const PATTERNS: readonly LinkPattern[] = [
  { kind: 'email', priority: 5, regex: EMAIL_PATTERN },
  { kind: 'localhost', priority: 6, regex: LOCALHOST_PATTERN },
  { kind: 'url', priority: 4, regex: URL_PATTERN },
  { kind: 'file', priority: 3, regex: WINDOWS_PATH_PATTERN },
  { kind: 'file', priority: 3, regex: POSIX_PATH_PATTERN },
  { kind: 'file', priority: 2, regex: RELATIVE_PATH_PATTERN },
  { kind: 'file', priority: 2, regex: RELATIVE_FILE_PATTERN },
];

const EMAIL_TOKEN = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}$/;
const WEB_URL_TOKEN = /^(https?):\/\/(\[[^\]]+\]|[^/?#:]+)(?::(\d{1,5}))?([/?#].*)?$/i;
const BARE_LOCALHOST_TOKEN = /^(localhost|127(?:\.\d{1,3}){3}|0\.0\.0\.0|\[::1\]):(\d{1,5})([/?#].*)?$/i;

/** Characters trimmed from the end of a token: sentence punctuation and quotes. */
const TRAILING_PUNCTUATION = /[.,;:!?'"]+$/;

function trimTrailing(text: string): string {
  let end = text.length;
  for (;;) {
    if (end === 0) return '';
    const ch = text[end - 1];
    if (TRAILING_PUNCTUATION.test(ch)) {
      end--;
      continue;
    }
    if (ch === ')' && (text.slice(0, end).match(/\(/g)?.length ?? 0) < (text.slice(0, end).match(/\)/g)?.length ?? 0)) {
      end--;
      continue;
    }
    if (ch === ']' && (text.slice(0, end).match(/\[/g)?.length ?? 0) < (text.slice(0, end).match(/\]/g)?.length ?? 0)) {
      end--;
      continue;
    }
    if (ch === '}' && (text.slice(0, end).match(/\{/g)?.length ?? 0) < (text.slice(0, end).match(/\}/g)?.length ?? 0)) {
      end--;
      continue;
    }
    return text.slice(0, end);
  }
}

function isValidPort(port: number): boolean {
  return Number.isInteger(port) && port >= 1 && port <= 65535;
}

function isLoopbackHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return host === 'localhost' || host === '::1' || host === '0.0.0.0' || host.startsWith('127.');
}

function normalizeHost(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, '');
}

function forwardPath(url: URL): string {
  return `${url.pathname}${url.search}${url.hash}`;
}

function classifyUrl(text: string): Classified | null {
  const candidate = /^www\./i.test(text) ? `https://${text}` : text;
  const parsed = WEB_URL_TOKEN.exec(candidate);
  if (!parsed) return null;
  let url: URL;
  try {
    url = new URL(candidate);
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  const host = parsed[2];
  const explicitPort = parsed[3] ? Number(parsed[3]) : 0;
  if (isLoopbackHost(host)) {
    // A loopback URL points at the remote host's port, not the browser's machine: route it
    // through the port-forwarding proxy instead of opening it locally.
    const port = explicitPort || (url.protocol === 'https:' ? 443 : 80);
    if (!isValidPort(port)) return null;
    return {
      kind: 'localhost',
      action: { type: 'forward-port', host: normalizeHost(host), port, path: forwardPath(url) },
    };
  }
  return { kind: 'url', action: { type: 'open-url', url: candidate } };
}

function classifyBareLocalhost(text: string): Classified | null {
  const parsed = BARE_LOCALHOST_TOKEN.exec(text);
  if (!parsed) return null;
  const port = Number(parsed[2]);
  if (!isValidPort(port)) return null;
  const path = parsed[3] || '/';
  return {
    kind: 'localhost',
    action: { type: 'forward-port', host: normalizeHost(parsed[1]), port, path },
  };
}

function classifyEmail(text: string): Classified | null {
  if (!EMAIL_TOKEN.test(text)) return null;
  return { kind: 'email', action: { type: 'compose-mail', address: text } };
}

function isBareRelativePath(text: string): boolean {
  const segments = text.split('/');
  if (segments.length < 2) return false;
  // Dates, version numbers and other all-numeric spans are not paths.
  if (segments.every((segment) => /^\d+$/.test(segment))) return false;
  // Require either a dotted file name or a directory depth of at least two, so that
  // prose such as "and/or" is not mistaken for a path.
  return segments[segments.length - 1].includes('.') || segments.length >= 3;
}

function classifyFile(text: string): Classified | null {
  const valid =
    (/^[A-Za-z]:[\\/]/.test(text) && text.length > 3) ||
    (text.startsWith('\\\\') && text.length > 3) ||
    (/^(?:~\/|\.\.?\/|\/)/.test(text) && !/^(?:\/|\.\.?\/|~\/)$/.test(text)) ||
    isBareRelativePath(text);
  if (!valid) return null;
  return { kind: 'file', action: { type: 'download-file', path: text } };
}

function classifyToken(kind: LinkKind, text: string): Classified | null {
  switch (kind) {
    case 'email':
      return classifyEmail(text);
    case 'localhost':
      return classifyBareLocalhost(text);
    case 'url':
      return classifyUrl(text);
    case 'file':
      return classifyFile(text);
  }
}

/**
 * Classify one token that is expected to be exactly one link. Returns null when the whole
 * string is not a link (trailing punctuation included means it is not exact).
 */
export function classifyLink(text: string): LinkMatch | null {
  for (const pattern of PATTERNS) {
    pattern.regex.lastIndex = 0;
    const match = pattern.regex.exec(text);
    if (!match || match.index !== 0) continue;
    const token = trimTrailing(match[0]);
    if (token !== text) continue;
    const classified = classifyToken(pattern.kind, token);
    if (classified) return { kind: classified.kind, text: token, action: classified.action };
  }
  return null;
}

function readRow(cells: Frame['cells'], row: number): RowData {
  const { cols, view, text } = cells;
  let line = '';
  const positions: GlyphPosition[] = [];
  let firstCol = -1;
  let lastEnd = 0;
  let continuationUntil = 0;

  for (let col = 0; col < cols; col++) {
    if (col < continuationUntil) continue;
    const base = (row * cols + col) * 24;
    const span = view.getUint8(base + 12);
    const textLen = view.getUint32(base + 20, true);
    if (span === 0 || textLen === 0) {
      line += ' ';
      positions.push({ row, col, width: 1 });
      continue;
    }
    const textOff = view.getUint32(base + 16, true);
    const glyph = decoder.decode(text.subarray(textOff, textOff + textLen));
    if (glyph.length === 0) {
      line += ' ';
      positions.push({ row, col, width: 1 });
      continue;
    }
    const width = span === 2 ? 2 : 1;
    if (span === 2) continuationUntil = col + 2;
    for (let i = 0; i < glyph.length; i++) positions.push({ row, col, width });
    line += glyph;
    if (glyph.trim().length > 0) {
      if (firstCol < 0) firstCol = col;
      lastEnd = Math.max(lastEnd, col + width);
    }
  }

  return { text: line, positions, firstCol, lastEnd };
}

function rangesFor(line: LogicalLine, start: number, end: number): LinkCellRange[] {
  const ranges: LinkCellRange[] = [];
  for (let i = start; i < end; i++) {
    const position = line.positions[i];
    const last = ranges[ranges.length - 1];
    if (last && last.row === position.row && position.col <= last.end) {
      last.end = Math.max(last.end, position.col + position.width);
    } else {
      ranges.push({ row: position.row, start: position.col, end: position.col + position.width });
    }
  }
  return ranges;
}

function overlaps(a: RawMatch, b: RawMatch): boolean {
  return a.lineIndex === b.lineIndex && a.start < b.end && b.start < a.end;
}

/**
 * Find links in a frame's visible grid. Rows the terminal soft-wrapped are joined (unless
 * `joinWrapped` is false) so a token split across rows is returned whole.
 */
export function scanLinks(frame: Frame, options: LinkScanOptions = {}): FrameLink[] {
  const joinWrapped = options.joinWrapped !== false;
  const { rows } = frame.cells;
  const logical: LogicalLine[] = [];
  let current: LogicalLine | null = null;
  let previous: RowData | null = null;

  for (let row = 0; row < rows; row++) {
    const data = readRow(frame.cells, row);
    const joins = joinWrapped && previous !== null && previous.lastEnd === frame.cells.cols && data.firstCol === 0;
    if (current && joins) {
      current.text += data.text;
      for (const position of data.positions) current.positions.push(position);
    } else {
      if (current) logical.push(current);
      current = { text: data.text, positions: data.positions };
    }
    previous = data;
  }
  if (current) logical.push(current);

  const raw: RawMatch[] = [];
  for (let lineIndex = 0; lineIndex < logical.length; lineIndex++) {
    const line = logical[lineIndex];
    for (const pattern of PATTERNS) {
      pattern.regex.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.regex.exec(line.text)) !== null) {
        if (match[0].length === 0) {
          pattern.regex.lastIndex++;
          continue;
        }
        const token = trimTrailing(match[0]);
        if (token.length === 0) continue;
        const classified = classifyToken(pattern.kind, token);
        if (!classified) continue;
        raw.push({
          ...classified,
          lineIndex,
          start: match.index,
          end: match.index + token.length,
          priority: pattern.priority,
        });
      }
    }
  }

  raw.sort(
    (a, b) =>
      b.end - b.start - (a.end - a.start) ||
      b.priority - a.priority ||
      a.lineIndex - b.lineIndex ||
      a.start - b.start,
  );

  const accepted: RawMatch[] = [];
  for (const candidate of raw) {
    if (!accepted.some((existing) => overlaps(existing, candidate))) accepted.push(candidate);
  }
  accepted.sort((a, b) => a.lineIndex - b.lineIndex || a.start - b.start);

  return accepted.map((match) => ({
    kind: match.kind,
    text: logical[match.lineIndex].text.slice(match.start, match.end),
    action: match.action,
    ranges: rangesFor(logical[match.lineIndex], match.start, match.end),
  }));
}

/** The frame cell under a canvas point (CSS pixels). */
export function cellAtPoint(x: number, y: number, geometry: LinkGeometry): CellPoint {
  return {
    row: Math.floor((y - (geometry.originY ?? 0)) / geometry.cellH),
    col: Math.floor((x - (geometry.originX ?? 0)) / geometry.cellW),
  };
}

/** The link covering a frame cell, or null. Wide glyphs cover both of their columns. */
export function linkAtCell(links: readonly FrameLink[], row: number, col: number): FrameLink | null {
  if (row < 0 || col < 0) return null;
  for (const link of links) {
    for (const range of link.ranges) {
      if (range.row === row && col >= range.start && col < range.end) return link;
    }
  }
  return null;
}

/** The link under a canvas point, or null. */
export function linkAtPoint(
  links: readonly FrameLink[],
  x: number,
  y: number,
  geometry: LinkGeometry,
): FrameLink | null {
  const cell = cellAtPoint(x, y, geometry);
  return linkAtCell(links, cell.row, cell.col);
}
