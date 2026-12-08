//! Find in a pane: the query the copy-mode search keeps and the match it is on, over the
//! core's Pane.find. The core searches the screen and the kept history, moves the viewport
//! to each match, and in copy mode puts the selection on it (`pane.find` in velo-android);
//! this module owns only the bar's state — the query, the match count and position, the
//! pending search, and the Escape that closes the search before copy mode sees it.
//!
//! The wasm ABI exposes no find yet, so a pane is adapted to the one method this needs.
//! Nothing here imports the loader: a decoded answer and the packed Long velo-android's
//! Pane.find returns are both accepted, so an ABI binding can later pass one directly.

/** Pane.find's direction: 0 selects the query's match, 1 the next, -1 the previous. */
export type FindDirection = 0 | 1 | -1;

export interface FindResult {
  /** False when the core could not search (Pane.find answered -1). */
  available: boolean;
  /** Matches the core has found so far. */
  count: number;
  /** The selected match, one-based and newest first; 0 when none is selected. */
  position: number;
  /** The core is still walking the history; ask again until it clears. */
  pending: boolean;
}

/** What a Pane.find-style adapter answers: a decoded result, or the packed Long. */
export type FindAnswer = FindResult | bigint | number;

/** The one method find needs from a pane: its Pane.find. */
export interface FindPane {
  find(needle: string, direction: FindDirection): FindAnswer;
}

const PENDING_BIT = 1n << 62n;
const COUNT_MASK = (1n << 30n) - 1n;
const POSITION_MASK = 0xffffffffn;

const UNAVAILABLE: FindResult = Object.freeze({ available: false, count: 0, position: 0, pending: false });
const NO_MATCH: FindResult = Object.freeze({ available: true, count: 0, position: 0, pending: false });

/**
 * Decode the packed answer Pane.find gives (velo-android's HostConnection.find): negative
 * values mean unavailable; otherwise bits 0..31 hold the one-based position, bits 32..61
 * the count, and bit 62 says the search still has history to walk.
 */
export function decodeFindAnswer(packed: bigint | number): FindResult {
  const bits = typeof packed === 'bigint' ? packed : BigInt(Math.trunc(packed));
  if (bits < 0n) return { ...UNAVAILABLE };
  return {
    available: true,
    count: Number((bits >> 32n) & COUNT_MASK),
    position: Number(bits & POSITION_MASK),
    pending: (bits & PENDING_BIT) !== 0n,
  };
}

/** A decoded result, from an adapter that answers either shape. */
export function asFindResult(answer: FindAnswer): FindResult {
  if (typeof answer === 'bigint' || typeof answer === 'number') return decodeFindAnswer(answer);
  return {
    available: answer.available,
    count: answer.count,
    position: answer.position,
    pending: answer.pending,
  };
}

/** The bar's state: closed, open before a query, searching, no match, a match, or a refusal. */
export type FindPhase = 'closed' | 'idle' | 'unavailable' | 'searching' | 'empty' | 'match';

/**
 * The copy-mode search bar's state. `/` opens it; typing moves the core's search; Enter is
 * next, Shift+Enter previous; the first Escape closes the bar and only a second reaches
 * copy mode (Escape answers false once the search is closed).
 *
 * After output arrives, ask `refresh()` while `pending`; the core re-feeds its search when
 * the pane's generation moves. Closing frees the core's search, as an empty query does.
 */
export class FindState {
  private opened = false;
  private queryText = '';
  private answer: FindResult = NO_MATCH;

  constructor(private readonly pane: FindPane) { }

  /** Whether the search bar is showing. The core's search may still be running pending. */
  get active(): boolean {
    return this.opened;
  }

  get query(): string {
    return this.queryText;
  }

  get phase(): FindPhase {
    if (!this.opened) return 'closed';
    if (this.queryText === '') return 'idle';
    if (!this.answer.available) return 'unavailable';
    if (this.answer.pending) return 'searching';
    if (this.answer.count === 0) return 'empty';
    return 'match';
  }

  /** Matches found so far; 0 without a query. */
  get count(): number {
    return this.answer.count;
  }

  /** The selected match, one-based; 0 without one. */
  get position(): number {
    return this.answer.position;
  }

  /** The core is still walking the history: poll `refresh()` until it clears. */
  get pending(): boolean {
    return this.opened && this.queryText !== '' && this.answer.available && this.answer.pending;
  }

  /** Next and previous are worth offering: an open query with more than one match. */
  get canStep(): boolean {
    return this.opened && this.queryText !== '' && this.answer.available && this.answer.count > 1;
  }

  /** The bar's line under the field; empty before a query. */
  get status(): string {
    switch (this.phase) {
      case 'idle':
      case 'closed':
        return '';
      case 'unavailable':
        return '검색할 수 없습니다';
      case 'searching':
        return '검색 중…';
      case 'empty':
        return '일치하는 항목 없음';
      case 'match':
        return `${this.answer.count}개 중 ${this.answer.position}번째`;
    }
  }

  /** `/`: show the bar, clear any search the pane still holds, and optionally start a query. */
  open(text = ''): void {
    this.opened = true;
    this.setQuery(text);
  }

  /** Typing in the field: move the core's search and select its match. */
  setQuery(text: string): void {
    this.opened = true;
    this.queryText = text;
    this.answer = asFindResult(this.pane.find(text, 0));
  }

  /** Enter: the next match, newest first. False when there is none to move to. */
  next(): boolean {
    return this.step(1);
  }

  /** Shift+Enter: the previous match. False when there is none to move to. */
  previous(): boolean {
    return this.step(-1);
  }

  /**
   * Copy mode's Escape. True when it closed the search (the bar hides, the core's search is
   * freed, copy mode keeps its selection); false when the search is already closed and the
   * key belongs to copy mode.
   */
  escape(): boolean {
    if (!this.opened) return false;
    this.close();
    return true;
  }

  /** Hide the bar and free the core's search. */
  close(): void {
    if (!this.opened) return;
    this.opened = false;
    this.queryText = '';
    this.answer = asFindResult(this.pane.find('', 0));
  }

  /** Continue a search that is still pending, e.g. after new output reached the pane. */
  refresh(): void {
    if (!this.opened || this.queryText === '' || !this.answer.available || !this.answer.pending) return;
    this.answer = asFindResult(this.pane.find(this.queryText, 0));
  }

  private step(direction: 1 | -1): boolean {
    if (!this.opened || this.queryText === '' || !this.answer.available || this.answer.count === 0) return false;
    this.answer = asFindResult(this.pane.find(this.queryText, direction));
    return true;
  }
}

/** The search field's hint, naming the pane's label. */
export function findPlaceholder(label: string): string {
  return `${label}에서 찾기`;
}
