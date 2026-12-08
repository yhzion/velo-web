//! The places visited: the remote, session, window (tab) and block (pane) the person opened, in the
//! order they opened them, as a browser keeps its pages. Previous and Next walk the list; opening a
//! place after going back drops the entries that were ahead, and the same place is kept once.
//!
//! Pure and serializable: no DOM, no storage, no time. The screen decides when to call [Places.visit]
//! and when a step lands; this module only keeps the stack. `remote` is the key of a remote's address
//! (a host, not its title), and `window`/`block` are null when the place is only the session.

/** One place Velo can show: the block (pane) of the window (tab) of the session on the remote. */
export interface Place {
  /** The remote's address key (see `hostKey` in the Android client); not its display title. */
  remote: string;
  session: string;
  /** The window (tab) shown, or null for the session itself. */
  window: string | null;
  /** The focused block (pane), or null while the window shows no block. */
  block: string | null;
}

/** How many entries the stack keeps: more than a person tells apart, and few to look through. */
export const PLACES_MAX = 64;

/** The shape [Places.toJSON] writes and [Places.fromJSON] reads. */
export interface PlacesState {
  version: 1;
  max: number;
  cursor: number;
  entries: Place[];
}

const STATE_VERSION = 1;

/** A key that tells places apart: null, '', and a missing field never collide. */
export function placeKey(place: Place): string {
  return JSON.stringify([place.remote, place.session, place.window, place.block]);
}

/** Whether two places are the same place (same remote, session, window, and block). */
export function samePlace(a: Place | null, b: Place | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.remote === b.remote &&
    a.session === b.session &&
    a.window === b.window &&
    a.block === b.block
  );
}

function copy(place: Place): Place {
  return { remote: place.remote, session: place.session, window: place.window, block: place.block };
}

/**
 * The places visited, oldest first, with the entry the person is at. [visit] appends a place and drops
 * every entry ahead of the current one, so going back and then somewhere new loses the places that
 * were ahead; a place already kept is merged into the new visit rather than kept twice. At most
 * [max] entries are kept, the oldest dropped first. [back] and [forward] move the current entry and
 * leave the list alone.
 */
export class Places {
  private entries: Place[] = [];
  /** The entry the person is at; -1 while there is none. */
  private cursor = -1;
  private readonly max: number;

  constructor(max: number = PLACES_MAX) {
    this.max = Number.isFinite(max) ? Math.max(1, Math.floor(max)) : PLACES_MAX;
  }

  /** How many entries are kept before the oldest is dropped. */
  get bound(): number {
    return this.max;
  }

  /** How many entries the stack holds now. */
  get length(): number {
    return this.entries.length;
  }

  /** The entries, oldest first. Read-only: treat the places as immutable. */
  get all(): readonly Place[] {
    return this.entries;
  }

  /** The entry the person is at, or null while the stack is empty. */
  get current(): Place | null {
    return this.entries[this.cursor] ?? null;
  }

  /** Whether Previous place can go. */
  get canGoBack(): boolean {
    return this.cursor > 0;
  }

  /** Whether Next place can go. */
  get canGoForward(): boolean {
    return this.cursor >= 0 && this.cursor < this.entries.length - 1;
  }

  /**
   * The person came to [place] by opening it (not by a step). The entries ahead of the current one
   * go; if [place] is still kept behind it, that entry is merged into this visit; [place] is then the
   * current one, the oldest entry dropped when [max] is exceeded. Whether the stack changed: coming
   * to the place already shown changes nothing, so the entries ahead stay.
   */
  visit(place: Place): boolean {
    if (samePlace(place, this.current)) return false;
    this.entries.length = this.cursor + 1;
    const key = placeKey(place);
    const kept = this.entries.findIndex((entry) => placeKey(entry) === key);
    if (kept >= 0) this.entries.splice(kept, 1);
    this.entries.push(copy(place));
    this.cursor = this.entries.length - 1;
    while (this.entries.length > this.max) {
      this.entries.shift();
      this.cursor--;
    }
    return true;
  }

  /** Previous place: the entry before the current one, which becomes current. Null at the oldest. */
  back(): Place | null {
    if (!this.canGoBack) return null;
    this.cursor--;
    return this.current;
  }

  /** Next place: the entry after the current one, which becomes current. Null at the newest. */
  forward(): Place | null {
    if (!this.canGoForward) return null;
    this.cursor++;
    return this.current;
  }

  /** Drop every entry. */
  clear(): void {
    this.entries = [];
    this.cursor = -1;
  }

  /** The state written as plain JSON by `JSON.stringify(places)`. */
  toJSON(): PlacesState {
    return {
      version: STATE_VERSION,
      max: this.max,
      cursor: this.cursor,
      // Places are plain data, but copy so a caller cannot mutate the stack through the state.
      entries: this.entries.map(copy),
    };
  }

  /**
   * A stack from [toJSON]'s shape (or the parsed JSON text). Malformed entries are dropped, the
   * cursor is kept within the entries, and [max] overrides the stored bound when given.
   */
  static fromJSON(value: unknown, max?: number): Places {
    if (typeof value !== 'object' || value === null) return new Places(max);
    const state = value as Partial<PlacesState>;
    const stack = new Places(max ?? (typeof state.max === 'number' ? state.max : PLACES_MAX));
    const raw = Array.isArray(state.entries) ? state.entries : [];
    for (const entry of raw) {
      if (!isPlace(entry)) continue;
      stack.entries.push(copy(entry));
    }
    while (stack.entries.length > stack.max) stack.entries.shift();
    const stored =
      typeof state.cursor === 'number' && Number.isFinite(state.cursor) ? state.cursor : stack.entries.length - 1;
    stack.cursor = Math.min(Math.max(Math.trunc(stored), stack.entries.length === 0 ? -1 : 0), stack.entries.length - 1);
    return stack;
  }
}

function isPlace(value: unknown): value is Place {
  if (typeof value !== 'object' || value === null) return false;
  const place = value as Record<string, unknown>;
  return (
    typeof place.remote === 'string' &&
    typeof place.session === 'string' &&
    (place.window === null || typeof place.window === 'string') &&
    (place.block === null || typeof place.block === 'string')
  );
}
