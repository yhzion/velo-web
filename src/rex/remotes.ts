//! Remotes kept in the settings store: the servers this browser remembers, their label and icon,
//! when each last connected, and whether the operator disconnected it on purpose.
//!
//! The file is versioned. Older shapes — a bare array, or the single address the connect form
//! remembered (`velo-web:address`) — are migrated on read. Address normalization reuses the
//! control locator, so a stored address is exactly what `RexClient.connect` accepts.

import { locatorToControl } from './control';
import { LEGACY_KEYS, bindSettingsStorage } from '../app/settings-store';

export const REMOTES_KEY = LEGACY_KEYS.remotes;
/** The address the connect form remembered before remotes were stored. */
export const LEGACY_ADDRESS_KEY = LEGACY_KEYS.address;
export const REMOTES_VERSION = 1;

export interface RemoteEntry {
  /** Stable key for DOM rows and callbacks; never the address, which can be edited. */
  id: string;
  /** Canonical `http(s)://[account@]host[:port]` origin: no path, no trailing slash. */
  address: string;
  /** Operator-chosen name; defaults to the canonical host when left empty. */
  label: string;
  /** One glyph shown before the label. Empty means "use the label's first letter". */
  icon: string;
  /** Epoch milliseconds of the last successful connection, or null if never connected. */
  lastConnected: number | null;
  /** The operator disconnected on purpose. The entry stays listed until removed. */
  disconnected: boolean;
}

/** What `add` needs. Label and icon fall back to the address when omitted. */
export interface RemoteDraft {
  address: string;
  label?: string;
  icon?: string | null;
}

/** Fields `update` may replace. `undefined` leaves a field alone; `null` resets it. */
export interface RemotePatch {
  address?: string;
  label?: string;
  icon?: string | null;
  lastConnected?: number | null;
  disconnected?: boolean;
}

/** The part of `Storage` this module uses, so tests can pass a plain object. */
export interface RemoteStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export type RemoteListener = (remotes: readonly RemoteEntry[]) => void;

const MAX_LABEL = 60;
const MAX_ICON = 2;

/** The canonical address form stored and handed back to `RexClient.connect`. */
export function normalizeRemoteAddress(input: string): string {
  const trimmed = input.trim();
  if (trimmed === '') throw new Error('원격 주소를 입력하세요');
  const { url } = locatorToControl(trimmed);
  const parsed = new URL(url);
  const account = typedAccount(trimmed);
  const secure = parsed.protocol === 'wss:';
  return `${secure ? 'https' : 'http'}://${account === '' ? '' : `${account}@`}${parsed.host}`;
}

/** The default label: the account and host the operator would type, without a path. */
export function defaultRemoteLabel(address: string): string {
  try {
    const parsed = new URL(address);
    const account = parsed.username === '' ? '' : `${decodeURIComponent(parsed.username)}@`;
    return `${account}${parsed.host}`;
  } catch {
    return address;
  }
}

/** Label cleanup shared by drafts, patches and migrated records. */
export function cleanRemoteLabel(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL);
}

/** The operator's account in the typed address, if any (`alice@host` → `alice`). */
function typedAccount(input: string): string {
  const raw = /^[a-z]+:\/\//i.test(input) ? input : `https://${input}`;
  try {
    return decodeURIComponent(new URL(raw).username);
  } catch {
    return '';
  }
}

function cleanIcon(value: unknown): string {
  if (typeof value !== 'string') return '';
  return Array.from(value.trim()).slice(0, MAX_ICON).join('');
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function timestamp(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.round(value) : null;
}

let idCounter = 0;

function nextId(taken: Set<string>): string {
  const cryptoApi = typeof crypto === 'undefined' ? undefined : crypto;
  if (cryptoApi && typeof cryptoApi.randomUUID === 'function') {
    const random = cryptoApi.randomUUID();
    if (!taken.has(random)) return random;
  }
  let candidate = '';
  do {
    idCounter += 1;
    candidate = `remote-${idCounter}-${Math.random().toString(36).slice(2, 8)}`;
  } while (taken.has(candidate));
  return candidate;
}

function parseEntry(raw: unknown, taken: Set<string>): RemoteEntry | null {
  const record = asRecord(raw);
  const typed = typeof raw === 'string' ? raw : null;
  const address = typed ?? (record ? text(record.address) ?? text(record.addr) ?? text(record.url) : null);
  if (address === null || address.trim() === '') return null;

  let normalized: string;
  try {
    normalized = normalizeRemoteAddress(address);
  } catch {
    return null;
  }

  const label = record ? cleanRemoteLabel(record.label ?? record.name) : '';
  const icon = record ? cleanIcon(record.icon) : '';
  const lastConnected = record ? timestamp(record.lastConnected) ?? timestamp(record.last_connected) : null;
  let id = record ? text(record.id) ?? text(record.remote_id) : null;
  if (id === null || id.trim() === '' || taken.has(id)) id = nextId(taken);
  taken.add(id);

  return {
    id,
    address: normalized,
    label: label === '' ? defaultRemoteLabel(normalized) : label,
    icon,
    lastConnected,
    disconnected: record ? record.disconnected === true : false,
  };
}

/** The same address twice keeps the first slot, the newest connection and the later label. */
function mergeEntries(entries: RemoteEntry[]): RemoteEntry[] {
  const byAddress = new Map<string, RemoteEntry>();
  for (const entry of entries) {
    const previous = byAddress.get(entry.address);
    if (!previous) {
      byAddress.set(entry.address, entry);
      continue;
    }
    const newest = (previous.lastConnected ?? 0) >= (entry.lastConnected ?? 0) ? previous : entry;
    byAddress.set(entry.address, {
      ...entry,
      id: previous.id,
      lastConnected: newest.lastConnected,
      disconnected: previous.disconnected && entry.disconnected,
    });
  }
  return [...byAddress.values()];
}

function legacyEntries(storage: RemoteStorage): RemoteEntry[] {
  let raw: string | null = null;
  try {
    raw = storage.getItem(LEGACY_ADDRESS_KEY);
  } catch {
    return [];
  }
  if (raw === null || raw.trim() === '') return [];
  const taken = new Set<string>();
  const entry = parseEntry(raw, taken);
  return entry === null ? [] : [entry];
}

function readEntries(storage: RemoteStorage): RemoteEntry[] {
  let raw: string | null = null;
  try {
    raw = storage.getItem(REMOTES_KEY);
  } catch {
    return [];
  }
  if (raw === null) return legacyEntries(storage);

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return legacyEntries(storage);
  }
  const envelope = asRecord(parsed);
  const records: unknown[] | null = Array.isArray(parsed)
    ? parsed
    : envelope && Array.isArray(envelope.remotes)
      ? envelope.remotes as unknown[]
      : null;
  if (records === null) return legacyEntries(storage);

  const taken = new Set<string>();
  const entries: RemoteEntry[] = [];
  for (const record of records) {
    const entry = parseEntry(record, taken);
    if (entry !== null) entries.push(entry);
  }
  return mergeEntries(entries);
}

function writeEntries(storage: RemoteStorage | null, entries: readonly RemoteEntry[]): void {
  if (storage === null) return;
  try {
    storage.setItem(REMOTES_KEY, JSON.stringify({ version: REMOTES_VERSION, remotes: entries }));
  } catch {
    // Private mode may refuse storage; the list still works for this page life.
  }
}

/** Read and migrate the stored list. Invalid records are dropped, addresses canonicalized. */
export function loadRemotes(storage: RemoteStorage | null): RemoteEntry[] {
  if (storage === null) return [];
  const entries = readEntries(storage);
  if (entries.length > 0) {
    const normalized = JSON.stringify({ version: REMOTES_VERSION, remotes: entries });
    try {
      if (storage.getItem(REMOTES_KEY) !== normalized) writeEntries(storage, entries);
    } catch {
      writeEntries(storage, entries);
    }
  }
  return entries;
}

function browserStorage(): RemoteStorage | null {
  if (typeof window === 'undefined') return null;
  return bindSettingsStorage([
    { key: REMOTES_KEY, section: 'remotes', field: 'list' },
    { key: LEGACY_ADDRESS_KEY, section: 'ui', field: 'lastAddress' },
  ]);
}

function clone(entry: RemoteEntry): RemoteEntry {
  return { ...entry };
}

/**
 * The remotes this browser remembers. Every mutation persists the whole list and notifies
 * subscribers with a fresh snapshot; callers only ever hold copies.
 */
export class RemoteStore {
  private entries: RemoteEntry[];
  private readonly listeners = new Set<RemoteListener>();
  private readonly storage: RemoteStorage | null;

  constructor(storage: RemoteStorage | null = browserStorage()) {
    this.storage = storage;
    this.entries = loadRemotes(storage);
  }

  list(): RemoteEntry[] {
    return this.entries.map(clone);
  }

  get(id: string): RemoteEntry | null {
    const entry = this.entries.find((candidate) => candidate.id === id);
    return entry ? clone(entry) : null;
  }

  /** Look up by address; a malformed address simply finds nothing. */
  find(address: string): RemoteEntry | null {
    let normalized: string;
    try {
      normalized = normalizeRemoteAddress(address);
    } catch {
      return null;
    }
    const entry = this.entries.find((candidate) => candidate.address === normalized);
    return entry ? clone(entry) : null;
  }

  /** Add a remote. An address already in the list is updated in place, never duplicated. */
  add(draft: RemoteDraft): RemoteEntry {
    const address = normalizeRemoteAddress(draft.address);
    const existing = this.entries.find((entry) => entry.address === address);
    if (existing) {
      const label = cleanRemoteLabel(draft.label);
      const icon = draft.icon === undefined ? existing.icon : cleanIcon(draft.icon);
      if ((label !== '' && label !== existing.label) || icon !== existing.icon) {
        existing.label = label === '' ? existing.label : label;
        existing.icon = icon;
        this.persist();
        this.changed();
      }
      return clone(existing);
    }

    const entry: RemoteEntry = {
      id: nextId(new Set(this.entries.map((candidate) => candidate.id))),
      address,
      label: cleanRemoteLabel(draft.label) || defaultRemoteLabel(address),
      icon: cleanIcon(draft.icon),
      lastConnected: null,
      disconnected: false,
    };
    this.entries.push(entry);
    this.persist();
    this.changed();
    return clone(entry);
  }

  /** Change one remote. Missing ids return null; an address owned by another entry throws. */
  update(id: string, patch: RemotePatch): RemoteEntry | null {
    const entry = this.entries.find((candidate) => candidate.id === id);
    if (!entry) return null;

    if (patch.address !== undefined) {
      const address = normalizeRemoteAddress(patch.address);
      const other = this.entries.find((candidate) => candidate.id !== id && candidate.address === address);
      if (other) throw new Error('이미 목록에 있는 주소입니다');
      entry.address = address;
    }
    if (patch.label !== undefined) {
      const label = cleanRemoteLabel(patch.label);
      entry.label = label === '' ? defaultRemoteLabel(entry.address) : label;
    }
    if (patch.icon !== undefined) entry.icon = cleanIcon(patch.icon);
    if (patch.lastConnected !== undefined) {
      entry.lastConnected = timestamp(patch.lastConnected);
    }
    if (patch.disconnected !== undefined) entry.disconnected = patch.disconnected;
    this.persist();
    this.changed();
    return clone(entry);
  }

  remove(id: string): boolean {
    const index = this.entries.findIndex((candidate) => candidate.id === id);
    if (index < 0) return false;
    this.entries.splice(index, 1);
    this.persist();
    this.changed();
    return true;
  }

  setDisconnected(id: string, disconnected: boolean): RemoteEntry | null {
    return this.update(id, { disconnected });
  }

  /** A successful connection clears the disconnect flag and stamps the time. */
  markConnected(id: string, at: number = Date.now()): RemoteEntry | null {
    return this.update(id, { lastConnected: timestamp(at), disconnected: false });
  }

  subscribe(listener: RemoteListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  clear(): void {
    this.entries = [];
    if (this.storage !== null) {
      try {
        this.storage.removeItem(REMOTES_KEY);
      } catch {
        // Nothing to recover: the list is empty either way.
      }
    }
    this.changed();
  }

  private persist(): void {
    writeEntries(this.storage, this.entries);
  }

  private changed(): void {
    const snapshot = this.list();
    for (const listener of this.listeners) listener(snapshot);
  }
}
