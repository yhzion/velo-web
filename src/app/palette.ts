//! The command palette: one search field over sessions, tabs, remotes and registered actions.
//!
//! Filtering is a deterministic subsequence score (see `fuzzyScore`) with multi-word AND terms.
//! The palette owns no Rex state; callers inject the four item sources and every item's `run`
//! callback, which keeps this component independent of `app.ts`, the Rex client and remotes.

export type PaletteSection = 'sessions' | 'tabs' | 'remotes' | 'actions';

/** One selectable row: a session, a tab, a remote, or a registered action. */
export interface PaletteEntry {
  /** Stable identity, unique inside its section. */
  id: string;
  /** Primary text shown and fuzzy-matched. */
  label: string;
  /** Secondary text shown muted on the right; also matched. */
  detail?: string;
  /** Extra search terms (addresses, ids, aliases) that are matched but not highlighted. */
  keywords?: readonly string[];
  /** Executes the item. Called after the palette closes; rejections go to `onError`. */
  run: () => void | Promise<void>;
}

/** The four item sources. Any omitted source is treated as empty. */
export interface PaletteSources {
  sessions?: () => readonly PaletteEntry[];
  tabs?: () => readonly PaletteEntry[];
  remotes?: () => readonly PaletteEntry[];
  actions?: () => readonly PaletteEntry[];
}

export interface PaletteOptions extends PaletteSources {
  /** Receives failures from an entry's `run`, and from a throwing source. */
  onError?: (entry: PaletteEntry | null, error: unknown) => void;
  /** Placeholder copy for the search field. */
  placeholder?: string;
}

/** Section order and headings, fixed so result ordering stays deterministic. */
export const PALETTE_SECTIONS: readonly { section: PaletteSection; title: string }[] = [
  { section: 'sessions', title: '세션' },
  { section: 'tabs', title: '탭' },
  { section: 'remotes', title: '원격' },
  { section: 'actions', title: '액션' },
];

export interface PaletteCandidate {
  section: PaletteSection;
  entry: PaletteEntry;
}

export interface PaletteMatch extends PaletteCandidate {
  /** Higher ranks first; matched entries always score at least 1. */
  score: number;
  /** Code-point indices in `label` that matched, sorted; empty when only detail/keywords matched. */
  indices: number[];
}

interface RawMatch {
  score: number;
  indices: number[];
}

const BOUNDARY = /[^\p{L}\p{N}]/u;

function isBoundary(source: readonly string[], index: number): boolean {
  if (index <= 0) return true;
  const previous = source[index - 1] ?? '';
  const current = source[index] ?? '';
  if (BOUNDARY.test(previous)) return true;
  // camelCase hump: a lower-case run ending where an upper-case letter starts.
  return previous !== previous.toUpperCase() && current === current.toUpperCase();
}

function wordPrefix(text: string, needle: string): boolean {
  let from = 0;
  while (from <= text.length - needle.length) {
    const at = text.indexOf(needle, from);
    if (at < 0) return false;
    if (at === 0 || BOUNDARY.test(text[at - 1] ?? '')) return true;
    from = at + 1;
  }
  return false;
}

/** Scores one search term against one text; null when the term is not a subsequence. */
function matchTerm(term: string, text: string): RawMatch | null {
  if (term === '') return null;
  const source = Array.from(text);
  const lowerSource = source.map((character) => character.toLowerCase());
  const query = Array.from(term.toLowerCase());
  const indices: number[] = [];
  let queryIndex = 0;
  for (let i = 0; i < lowerSource.length && queryIndex < query.length; i += 1) {
    if (lowerSource[i] === query[queryIndex]) {
      indices.push(i);
      queryIndex += 1;
    }
  }
  if (queryIndex < query.length) return null;

  let score = 0;
  let previous = -2;
  for (let k = 0; k < indices.length; k += 1) {
    const index = indices[k] ?? 0;
    score += 1;
    if (index === previous + 1) score += 3;
    if (isBoundary(source, index)) score += 4;
    if (k > 0) score -= Math.min(3, index - previous - 1);
    previous = index;
  }

  const whole = text.toLowerCase();
  const needle = term.toLowerCase();
  if (whole === needle) score += 1000;
  else if (whole.startsWith(needle)) score += 400;
  else if (wordPrefix(whole, needle)) score += 200;

  return { score: Math.max(1, score), indices };
}

/** Deterministic multi-word score: every whitespace-separated term must match `text`. */
export function fuzzyScore(query: string, text: string): number {
  const scored = scoreText(query, text);
  return scored ? scored.score : 0;
}

function scoreText(query: string, text: string): RawMatch | null {
  const terms = query.trim().split(/\s+/).filter((term) => term !== '');
  if (terms.length === 0) return { score: 0, indices: [] };
  let total = 0;
  const indices = new Set<number>();
  for (const term of terms) {
    const match = matchTerm(term, text);
    if (!match) return null;
    total += match.score;
    for (const index of match.indices) indices.add(index);
  }
  return { score: total, indices: [...indices].sort((a, b) => a - b) };
}

/** Best match for one term across the entry's label, detail and keywords. */
function scoreEntryTerm(entry: PaletteEntry, term: string): { score: number; indices: number[] } | null {
  let best: { score: number; indices: number[] } | null = null;
  const label = matchTerm(term, entry.label);
  if (label) best = { score: label.score, indices: label.indices };
  for (const text of [entry.detail, ...(entry.keywords ?? [])]) {
    if (!text) continue;
    const match = matchTerm(term, text);
    if (!match) continue;
    // Detail and keyword hits rank lower than a label hit of the same quality.
    const score = Math.max(1, match.score - 1);
    if (!best || score > best.score) best = { score, indices: [] };
  }
  return best;
}

function scoreEntry(entry: PaletteEntry, terms: readonly string[]): { score: number; indices: number[] } | null {
  let total = 0;
  const indices = new Set<number>();
  for (const term of terms) {
    const match = scoreEntryTerm(entry, term);
    if (!match) return null;
    total += match.score;
    for (const index of match.indices) indices.add(index);
  }
  return { score: total, indices: [...indices].sort((a, b) => a - b) };
}

/**
 * Filters and ranks candidates. An empty query keeps every item in source order; otherwise
 * matches sort by descending score and ties keep source order (the sort is stable).
 */
export function filterPalette(candidates: readonly PaletteCandidate[], query: string): PaletteMatch[] {
  const terms = query.trim().split(/\s+/).filter((term) => term !== '');
  if (terms.length === 0) {
    return candidates.map((candidate) => ({ ...candidate, score: 0, indices: [] }));
  }
  const matches: PaletteMatch[] = [];
  for (const candidate of candidates) {
    const scored = scoreEntry(candidate.entry, terms);
    if (!scored) continue;
    matches.push({ ...candidate, score: scored.score, indices: scored.indices });
  }
  return matches.sort((a, b) => b.score - a.score);
}

let paletteCount = 0;
let styleInstalled = false;

const STYLE_ID = 'velo-palette-style';
const STYLE_TEXT = `
.velo-palette {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  justify-content: center;
  align-items: flex-start;
  padding: 12vh 16px 16px;
}
.velo-palette[hidden] { display: none; }
.velo-palette-backdrop {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.5);
}
.velo-palette-panel {
  position: relative;
  width: min(560px, 100%);
  max-height: 70vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: var(--surface, #191921);
  color: var(--fg, #e6e6ea);
  border: 1px solid var(--border, #2a2a33);
  border-radius: 10px;
  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.45);
}
.velo-palette-input {
  border: 0;
  border-bottom: 1px solid var(--border, #2a2a33);
  border-radius: 0;
  padding: 12px 14px;
  font-size: 15px;
  background: transparent;
}
.velo-palette-input:focus { outline: none; }
.velo-palette-body {
  flex: 1;
  overflow-y: auto;
  padding: 6px 0;
}
.velo-palette-group-title {
  padding: 8px 14px 4px;
  color: var(--muted, #9a9aa6);
  font-size: 11px;
  font-weight: 600;
}
.velo-palette-option {
  display: flex;
  align-items: baseline;
  gap: 10px;
  padding: 6px 14px;
  cursor: pointer;
  border-left: 2px solid transparent;
}
.velo-palette-option[aria-selected='true'] {
  background: rgba(88, 196, 220, 0.16);
  border-left-color: var(--accent, #58c4dc);
}
.velo-palette-option mark {
  background: transparent;
  color: var(--accent, #58c4dc);
  font-weight: 600;
}
.velo-palette-detail {
  margin-left: auto;
  color: var(--muted, #9a9aa6);
  font-size: 12px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.velo-palette-empty {
  padding: 18px 14px;
  margin: 0;
  color: var(--muted, #9a9aa6);
}
.velo-palette-foot {
  display: flex;
  gap: 12px;
  padding: 6px 14px;
  border-top: 1px solid var(--border, #2a2a33);
  color: var(--muted, #9a9aa6);
  font-size: 11px;
}
.velo-palette-sr {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  margin: -1px;
  overflow: hidden;
  clip: rect(0, 0, 0, 0);
  white-space: nowrap;
  border: 0;
}
`;

function installStyle(): void {
  if (styleInstalled) return;
  styleInstalled = true;
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLE_TEXT;
  document.head.append(style);
}

function appendHighlighted(parent: HTMLElement, label: string, indices: readonly number[]): void {
  if (indices.length === 0) {
    parent.textContent = label;
    return;
  }
  const characters = Array.from(label);
  const marked = new Set(indices);
  let run = '';
  let inMark = false;
  const flush = (): void => {
    if (run === '') return;
    if (inMark) {
      const mark = document.createElement('mark');
      mark.textContent = run;
      parent.append(mark);
    } else {
      parent.append(document.createTextNode(run));
    }
    run = '';
  };
  for (let i = 0; i < characters.length; i += 1) {
    const hit = marked.has(i);
    if (hit !== inMark) {
      flush();
      inMark = hit;
    }
    run += characters[i] ?? '';
  }
  flush();
}

/**
 * A modal command palette. Construct once, then `open()` from a key binding; the caller owns
 * the shortcut. Sources are read on every open/refresh, so live Rex state stays current.
 */
export class CommandPalette {
  private readonly root: HTMLDivElement;
  private readonly panel: HTMLDivElement;
  private readonly input: HTMLInputElement;
  private readonly listbox: HTMLDivElement;
  private readonly empty: HTMLParagraphElement;
  private readonly status: HTMLDivElement;
  private readonly uid = `velo-palette-${(paletteCount += 1)}`;
  private readonly titleId: string;
  private readonly listboxId: string;
  private readonly sources: PaletteSources;
  private readonly onError: (entry: PaletteEntry | null, error: unknown) => void;
  private items: PaletteMatch[] = [];
  private options: HTMLElement[] = [];
  private activeIndex = -1;
  private previousFocus: HTMLElement | null = null;
  private openState = false;
  private destroyed = false;

  constructor(options: PaletteOptions = {}) {
    installStyle();
    this.sources = {
      sessions: options.sessions,
      tabs: options.tabs,
      remotes: options.remotes,
      actions: options.actions,
    };
    this.onError = options.onError ?? ((entry, error) => {
      if (entry) console.error(`palette: ${entry.id} failed`, error);
      else console.error('palette: item source failed', error);
    });
    this.titleId = `${this.uid}-title`;
    this.listboxId = `${this.uid}-list`;

    this.root = document.createElement('div');
    this.root.className = 'velo-palette';
    this.root.hidden = true;

    const backdrop = document.createElement('div');
    backdrop.className = 'velo-palette-backdrop';
    backdrop.addEventListener('click', () => this.close());

    this.panel = document.createElement('div');
    this.panel.className = 'velo-palette-panel';
    this.panel.setAttribute('role', 'dialog');
    this.panel.setAttribute('aria-modal', 'true');
    this.panel.setAttribute('aria-labelledby', this.titleId);

    const title = document.createElement('h2');
    title.id = this.titleId;
    title.className = 'velo-palette-sr';
    title.textContent = '커맨드 팔레트';

    this.input = document.createElement('input');
    this.input.className = 'velo-palette-input';
    this.input.type = 'text';
    this.input.autocomplete = 'off';
    this.input.spellcheck = false;
    this.input.placeholder = options.placeholder ?? '세션, 탭, 원격, 액션 검색…';
    this.input.setAttribute('role', 'combobox');
    this.input.setAttribute('aria-expanded', 'true');
    this.input.setAttribute('aria-autocomplete', 'list');
    this.input.setAttribute('aria-controls', this.listboxId);
    this.input.setAttribute('aria-label', '커맨드 팔레트 검색');
    this.input.addEventListener('input', () => this.render());
    this.input.addEventListener('keydown', (event) => this.handleKey(event));

    const body = document.createElement('div');
    body.className = 'velo-palette-body';

    this.listbox = document.createElement('div');
    this.listbox.id = this.listboxId;
    this.listbox.setAttribute('role', 'listbox');
    this.listbox.setAttribute('aria-label', '검색 결과');

    this.empty = document.createElement('p');
    this.empty.className = 'velo-palette-empty';
    this.empty.hidden = true;

    body.append(this.listbox, this.empty);

    this.status = document.createElement('div');
    this.status.className = 'velo-palette-foot';
    this.status.setAttribute('role', 'status');
    this.status.setAttribute('aria-live', 'polite');

    this.panel.append(title, this.input, body, this.status);
    this.root.append(backdrop, this.panel);
    this.panel.addEventListener('pointerdown', (event) => this.keepFocus(event));
    document.body.append(this.root);
  }

  get isOpen(): boolean {
    return this.openState;
  }

  /** Replaces injected sources (e.g. once the action registry is wired). */
  replaceSources(sources: PaletteSources): void {
    this.sources.sessions = sources.sessions;
    this.sources.tabs = sources.tabs;
    this.sources.remotes = sources.remotes;
    this.sources.actions = sources.actions;
    if (this.openState) this.render();
  }

  open(seed = ''): void {
    if (this.destroyed) return;
    if (this.openState) {
      this.input.focus();
      return;
    }
    const focused = document.activeElement;
    this.previousFocus = focused instanceof HTMLElement && focused !== this.input ? focused : null;
    this.openState = true;
    this.input.value = seed;
    this.root.hidden = false;
    this.render();
    this.input.focus();
    this.input.select();
  }

  close(): void {
    if (!this.openState) return;
    this.openState = false;
    this.root.hidden = true;
    this.input.value = '';
    this.items = [];
    this.options = [];
    this.activeIndex = -1;
    this.input.removeAttribute('aria-activedescendant');
    const previous = this.previousFocus;
    this.previousFocus = null;
    if (previous && previous.isConnected) previous.focus();
  }

  toggle(seed = ''): void {
    if (this.openState) this.close();
    else this.open(seed);
  }

  /** Re-reads the sources and re-renders while keeping the current query. */
  refresh(): void {
    if (this.openState) this.render();
  }

  destroy(): void {
    this.destroyed = true;
    this.close();
    this.root.remove();
  }

  private keepFocus(event: PointerEvent): void {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (target === this.input || target.closest('.velo-palette-option')) return;
    // Clicking chrome (group titles, padding) must not blur the search field.
    event.preventDefault();
  }

  private collect(): PaletteCandidate[] {
    const candidates: PaletteCandidate[] = [];
    const read = (section: PaletteSection, provider: (() => readonly PaletteEntry[]) | undefined): void => {
      if (!provider) return;
      let entries: readonly PaletteEntry[];
      try {
        entries = provider();
      } catch (error) {
        this.onError(null, error);
        return;
      }
      for (const entry of entries) candidates.push({ section, entry });
    };
    read('sessions', this.sources.sessions);
    read('tabs', this.sources.tabs);
    read('remotes', this.sources.remotes);
    read('actions', this.sources.actions);
    return candidates;
  }

  private render(): void {
    if (!this.openState) return;
    const candidates = this.collect();
    this.items = filterPalette(candidates, this.input.value);
    this.listbox.replaceChildren();
    this.options = [];
    this.activeIndex = -1;

    const bySection = new Map<PaletteSection, PaletteMatch[]>();
    for (const match of this.items) {
      const bucket = bySection.get(match.section);
      if (bucket) bucket.push(match);
      else bySection.set(match.section, [match]);
    }

    for (const { section, title } of PALETTE_SECTIONS) {
      const matches = bySection.get(section);
      if (!matches || matches.length === 0) continue;
      const group = document.createElement('div');
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', title);
      const heading = document.createElement('div');
      heading.className = 'velo-palette-group-title';
      heading.setAttribute('aria-hidden', 'true');
      heading.textContent = title;
      group.append(heading);
      for (const match of matches) group.append(this.buildOption(match));
      this.listbox.append(group);
    }

    if (this.options.length === 0) {
      this.empty.hidden = false;
      const query = this.input.value.trim();
      this.empty.textContent = candidates.length === 0
        ? '표시할 항목이 없습니다.'
        : `‘${query}’에 대한 결과가 없습니다.`;
    } else {
      this.empty.hidden = true;
    }

    this.status.textContent = this.items.length === 0
      ? '결과 없음'
      : `${this.items.length}개 항목 · ↑↓ 이동 · Enter 실행 · Esc 닫기`;

    if (this.options.length > 0) this.setActive(0, false);
    else this.input.removeAttribute('aria-activedescendant');
  }

  private buildOption(match: PaletteMatch): HTMLElement {
    const index = this.options.length;
    const option = document.createElement('div');
    option.className = 'velo-palette-option';
    option.id = `${this.uid}-opt-${index}`;
    option.setAttribute('role', 'option');
    option.setAttribute('aria-selected', 'false');
    option.title = match.entry.label;
    const label = document.createElement('span');
    label.className = 'velo-palette-label';
    appendHighlighted(label, match.entry.label, match.indices);
    option.append(label);
    if (match.entry.detail) {
      const detail = document.createElement('span');
      detail.className = 'velo-palette-detail';
      detail.textContent = match.entry.detail;
      option.append(detail);
    }
    option.addEventListener('click', () => void this.run(index));
    this.options.push(option);
    return option;
  }

  private setActive(index: number, scroll = true): void {
    if (this.options.length === 0) return;
    const count = this.options.length;
    const next = ((index % count) + count) % count;
    const previous = this.options[this.activeIndex];
    if (previous) previous.setAttribute('aria-selected', 'false');
    this.activeIndex = next;
    const current = this.options[next];
    if (!current) return;
    current.setAttribute('aria-selected', 'true');
    this.input.setAttribute('aria-activedescendant', current.id);
    if (scroll) current.scrollIntoView({ block: 'nearest' });
  }

  private move(delta: number): void {
    if (this.options.length === 0) return;
    this.setActive(this.activeIndex < 0 ? 0 : this.activeIndex + delta);
  }

  private sectionStart(sectionIndex: number): number {
    const section = PALETTE_SECTIONS[sectionIndex]?.section;
    if (!section) return -1;
    return this.items.findIndex((match) => match.section === section);
  }

  private handleKey(event: KeyboardEvent): void {
    switch (event.key) {
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        this.close();
        return;
      case 'ArrowDown':
        event.preventDefault();
        this.move(1);
        return;
      case 'ArrowUp':
        event.preventDefault();
        this.move(-1);
        return;
      case 'Home':
        event.preventDefault();
        this.setActive(0);
        return;
      case 'End':
        event.preventDefault();
        this.setActive(this.options.length - 1);
        return;
      case 'PageDown':
        event.preventDefault();
        this.move(8);
        return;
      case 'PageUp':
        event.preventDefault();
        this.move(-8);
        return;
      case 'Tab':
        event.preventDefault();
        this.move(event.shiftKey ? -1 : 1);
        return;
      case 'Enter':
      case 'NumpadEnter':
        if (event.isComposing) return;
        event.preventDefault();
        if (this.activeIndex >= 0) void this.run(this.activeIndex);
        return;
      default:
        break;
    }
    if (event.altKey && !event.ctrlKey && !event.metaKey && /^[1-4]$/.test(event.key)) {
      event.preventDefault();
      const start = this.sectionStart(Number(event.key) - 1);
      if (start >= 0) this.setActive(start);
      return;
    }
    if (event.ctrlKey && !event.altKey && !event.metaKey) {
      if (event.key === 'n' || event.key === 'j') {
        event.preventDefault();
        this.move(1);
      } else if (event.key === 'p' || event.key === 'k') {
        event.preventDefault();
        this.move(-1);
      }
    }
  }

  private async run(index: number): Promise<void> {
    const item = this.items[index];
    if (!item) return;
    this.close();
    try {
      await item.entry.run();
    } catch (error) {
      this.onError(item.entry, error);
    }
  }
}
