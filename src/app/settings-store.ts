//! One versioned localStorage document for every user setting (#113).
//!
//! Before this module the page kept appearance under `velo-web:font*`, keyboard macros and
//! order under `velo-web:key-macros`/`velo-web:keybar`, notification rules under
//! `velo-web:notifications`, remotes under `velo-web:remotes`, the connect address under
//! `velo-web:address`, and the settings modal's own copy under `velo-web.settings.v1`. Every
//! module read and sanitized its own keys.
//!
//! Now there is one entry, `velo-web:settings` (schema version 2), with the sections
//! `appearance`, `keyboard`, `notifications`, `remotes` and `ui`. On the first read the store
//! migrates the legacy keys listed in {@link LEGACY_KEYS} into it, deletes them after the
//! write succeeds, and from then on is the only writer. Values are sanitized per leaf, so
//! truncated JSON, missing sections, wrong types and out-of-range numbers fall back to the
//! defaults instead of throwing. When `localStorage` is missing, refuses a read, or refuses a
//! write (private mode, a full quota), the document lives in memory for the page's life.
//!
//! Modules that already speak a string `Storage` key (`notify.ts`, `keybar.ts`, `remotes.ts`)
//! keep their own schema and defensive parsing inside one store field by binding their legacy
//! key to that field with {@link bindSettingsStorage}; strings that are not JSON stay strings,
//! everything else is stored as the parsed value and serialized back on read.

export const SETTINGS_STORE_KEY = 'velo-web:settings';
export const SETTINGS_STORE_VERSION = 2;

/** The one-time sources this store reads and then deletes. Also the modules' public key names. */
export const LEGACY_KEYS = {
  /** The settings modal's schema version 1 document: appearance, keyboard, notifications. */
  settingsV1: 'velo-web.settings.v1',
  /** `fonts.ts`: a `FontFamily.id`. */
  fontFamily: 'velo-web:font',
  /** `fonts.ts`/`view.ts`: an integer px value. */
  fontSizePx: 'velo-web:font-size',
  /** `fonts.ts`: `block` | `bar` | `underline`. */
  cursorStyle: 'velo-web:cursor-style',
  /** `fonts.ts`: `1` or `0`. */
  forceCursorStyle: 'velo-web:force-cursor-style',
  /** `fonts.ts`: `1` or `0`. */
  textContrast: 'velo-web:text-contrast',
  /** `keybar.ts`: the comma-separated key order. */
  keyOrder: 'velo-web:keybar',
  /** `keybar.ts`: the JSON macro array. */
  keyMacros: 'velo-web:key-macros',
  /** `notify.ts`: the `{ version, panes }` rule envelope. */
  notifications: 'velo-web:notifications',
  /** `remotes.ts`: the `{ version, remotes }` (or legacy bare array) list. */
  remotes: 'velo-web:remotes',
  /** `remotes.ts`/`client.ts`: the last address the connect form used. */
  address: 'velo-web:address',
} as const;

/** How a program that asks for no cursor shape draws it (Android's `CursorStyle`). */
export type CursorShape = 'block' | 'bar' | 'underline';

/** How the touch key bar lays its keys out. */
export type KeyBarRows = 'one-row' | 'two-rows';

export interface AppearanceSection {
  /** A `FontFamily.id`; `fonts.ts` drops an id this page does not offer. */
  fontFamily: string;
  /** Cell font size in CSS px, 8–28. */
  fontSizePx: number;
  cursorStyle: CursorShape;
  /** Keep `cursorStyle` even when a program asks for another shape. */
  forceCursorStyle: boolean;
  /** Lighten or darken text that is too close to its background. */
  textContrast: boolean;
}

export interface KeyboardSection {
  /** Show the touch key bar over the terminal. */
  keyBar: boolean;
  keyBarLayout: KeyBarRows;
  /** Double/triple tap gestures on the terminal. */
  tapGestures: boolean;
  /** The comma-separated key order `keybar.ts` wrote; empty means the default bar. */
  order: string;
  /** The macro definitions `keybar.ts` wrote, kept opaque; that module validates each one. */
  macros: unknown[];
}

export interface NotificationsSection {
  /** Show program-activity notifications. */
  enabled: boolean;
  /** Play a sound when a program starts, finishes or needs an answer. */
  sounds: boolean;
  /** Sound volume, 0–200 % (100 % is the recorded volume). */
  volume: number;
  /** The per-pane rule envelope of `notify.ts` (`{ version, panes }`), kept opaque. */
  rules: unknown;
}

export interface RemotesSection {
  /** The `remotes.ts` envelope (`{ version, remotes }`), kept opaque. */
  list: unknown;
}

export interface UiSection {
  /** The address the connect form last used (`client.ts` `savedAddress`). */
  lastAddress: string;
}

/**
 * The whole persisted document. `remotes` is absent until something wrote one, so
 * `remotes.ts` can still seed its first entry from the migrated address.
 */
export interface SettingsDocument {
  appearance: AppearanceSection;
  keyboard: KeyboardSection;
  notifications: NotificationsSection;
  remotes?: RemotesSection;
  ui: UiSection;
}

export type SettingsSection = keyof SettingsDocument;

/** A section-wise merge; every field is optional and a missing section is left alone. */
export type SettingsPatch = {
  [K in SettingsSection]?: Partial<NonNullable<SettingsDocument[K]>>;
};

/** The part of `Storage` the bound modules use, so they can keep their own types. */
export interface SettingsStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** One legacy `Storage` key served from one field of this document. */
export interface StorageBinding {
  /** The key a module asks its storage for. */
  key: string;
  section: SettingsSection;
  /** The field inside that section; sections are flat. */
  field: string;
}

export type SettingsDocumentListener = (doc: SettingsDocument) => void;

const CURSOR_SHAPES: readonly CursorShape[] = ['block', 'bar', 'underline'];
const KEY_BAR_ROWS: readonly KeyBarRows[] = ['one-row', 'two-rows'];

const FONT_SIZE_MIN = 8;
const FONT_SIZE_MAX = 28;
const DEFAULT_FONT_SIZE = 13;
const VOLUME_MIN = 0;
const VOLUME_MAX = 200;
const MAX_ORDER_LENGTH = 4096;
const MAX_ADDRESS_LENGTH = 2048;
const MAX_MACROS = 32;

/** The product's default font family (`fonts.ts` `DEFAULT_FONT_FAMILY_ID`). */
const DEFAULT_FONT_FAMILY = 'openmono-nerd';

// --- sanitizing --------------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}

function readBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function readNumber(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function readEnum<T extends string>(value: unknown, allowed: readonly T[], fallback: T): T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

function defaultAppearance(): AppearanceSection {
  return {
    fontFamily: DEFAULT_FONT_FAMILY,
    fontSizePx: DEFAULT_FONT_SIZE,
    cursorStyle: 'block',
    forceCursorStyle: false,
    textContrast: true,
  };
}

function defaultKeyboard(): KeyboardSection {
  return { keyBar: true, keyBarLayout: 'one-row', tapGestures: false, order: '', macros: [] };
}

function defaultNotifications(): NotificationsSection {
  return { enabled: true, sounds: true, volume: 100, rules: { version: 1, panes: {} } };
}

function defaultUi(): UiSection {
  return { lastAddress: '' };
}

function defaultDocument(): SettingsDocument {
  return {
    appearance: defaultAppearance(),
    keyboard: defaultKeyboard(),
    notifications: defaultNotifications(),
    ui: defaultUi(),
  };
}

function sanitizeAppearance(raw: unknown): AppearanceSection {
  const record = asRecord(raw);
  const family = typeof record.fontFamily === 'string' ? record.fontFamily.trim() : '';
  return {
    fontFamily: family === '' ? DEFAULT_FONT_FAMILY : family,
    fontSizePx: readNumber(record.fontSizePx, FONT_SIZE_MIN, FONT_SIZE_MAX, DEFAULT_FONT_SIZE),
    cursorStyle: readEnum(record.cursorStyle, CURSOR_SHAPES, 'block'),
    forceCursorStyle: readBoolean(record.forceCursorStyle, false),
    textContrast: readBoolean(record.textContrast, true),
  };
}

function sanitizeKeyboard(raw: unknown): KeyboardSection {
  const record = asRecord(raw);
  return {
    keyBar: readBoolean(record.keyBar, true),
    keyBarLayout: readEnum(record.keyBarLayout, KEY_BAR_ROWS, 'one-row'),
    tapGestures: readBoolean(record.tapGestures, false),
    order: typeof record.order === 'string' ? record.order.slice(0, MAX_ORDER_LENGTH) : '',
    macros: Array.isArray(record.macros) ? record.macros.slice(0, MAX_MACROS) : [],
  };
}

/** `notify.ts`'s `{ version, panes }` envelope, or the empty one when the shape is wrong. */
function sanitizeRules(raw: unknown): unknown {
  const record = asRecord(raw);
  if (typeof record.version === 'number' && Number.isFinite(record.version) && isRecord(record.panes)) {
    return { version: record.version, panes: record.panes };
  }
  return { version: 1, panes: {} };
}

function sanitizeNotifications(raw: unknown): NotificationsSection {
  const record = asRecord(raw);
  return {
    enabled: readBoolean(record.enabled, true),
    sounds: readBoolean(record.sounds, true),
    volume: readNumber(record.volume, VOLUME_MIN, VOLUME_MAX, 100),
    rules: sanitizeRules(record.rules),
  };
}

function sanitizeRemotes(raw: unknown): RemotesSection | undefined {
  if (raw === undefined || raw === null) return undefined;
  const record = asRecord(raw);
  // The persisted section is `{ list: envelope }`; a migrated legacy document is the
  // envelope (or a bare array) itself.
  const list = isRecord(raw) && 'list' in record ? record.list : raw;
  if (Array.isArray(list)) return { list: { version: 1, remotes: list.slice(0, 256) } };
  const envelope = asRecord(list);
  if (!Array.isArray(envelope.remotes)) return undefined;
  return {
    list: {
      version: typeof envelope.version === 'number' ? envelope.version : 1,
      remotes: envelope.remotes.slice(0, 256),
    },
  };
}

function sanitizeUi(raw: unknown): UiSection {
  const record = asRecord(raw);
  return {
    lastAddress:
      typeof record.lastAddress === 'string' ? record.lastAddress.slice(0, MAX_ADDRESS_LENGTH) : '',
  };
}

/** Turn anything read back from storage into a complete document, defaults filling the gaps. */
function sanitizeDocument(raw: unknown): SettingsDocument {
  const root = asRecord(raw);
  const document: SettingsDocument = {
    appearance: sanitizeAppearance(root.appearance),
    keyboard: sanitizeKeyboard(root.keyboard),
    notifications: sanitizeNotifications(root.notifications),
    ui: sanitizeUi(root.ui),
  };
  const remotes = sanitizeRemotes(root.remotes);
  if (remotes !== undefined) document.remotes = remotes;
  return document;
}

function cloneDocument(document: SettingsDocument): SettingsDocument {
  return JSON.parse(JSON.stringify(document)) as SettingsDocument;
}

// --- storage -----------------------------------------------------------------------------------

/** The page's `localStorage`, or null where reading it throws (private mode, disabled). */
function browserStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The document this page holds when storage cannot be read or written. */
let memory: SettingsDocument | null = null;
/** False once a write failed: reads then serve {@link memory}, not the stale entry. */
let writable = true;
let migrated = false;
const listeners = new Set<SettingsDocumentListener>();
let storageBound = false;

interface StoredState {
  document: SettingsDocument | null;
  /** The entry exists but is not the JSON object this store writes. */
  corrupt: boolean;
}

function loadStored(storage: Storage): StoredState {
  let raw: string | null;
  try {
    raw = storage.getItem(SETTINGS_STORE_KEY);
  } catch {
    writable = false;
    return { document: null, corrupt: false };
  }
  if (raw === null) return { document: null, corrupt: false };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return { document: null, corrupt: true };
    return { document: sanitizeDocument(parsed), corrupt: false };
  } catch {
    return { document: null, corrupt: true };
  }
}

function persist(storage: Storage, document: SettingsDocument): boolean {
  try {
    storage.setItem(
      SETTINGS_STORE_KEY,
      JSON.stringify({ version: SETTINGS_STORE_VERSION, ...document }),
    );
    writable = true;
    return true;
  } catch {
    writable = false;
    return false;
  }
}

function parseJson(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

function readLegacyBoolean(text: string | null, fallback: boolean): boolean {
  if (text === '1' || text === 'true') return true;
  if (text === '0' || text === 'false') return false;
  return fallback;
}

/**
 * Read every legacy key into one document. The modal's version 1 document comes first; the
 * dedicated appearance keys (`velo-web:font*`), which `view.ts` and `fonts.ts` wrote last,
 * win over it. Returns the defaults when nothing was stored.
 */
function migrateLegacy(storage: Storage): SettingsDocument {
  const document = defaultDocument();
  const read = (key: string): string | null => {
    try {
      return storage.getItem(key);
    } catch {
      return null;
    }
  };

  const legacySettings = asRecord(parseJson(read(LEGACY_KEYS.settingsV1)));
  const appearance = asRecord(legacySettings.appearance);
  document.appearance.fontSizePx = readNumber(
    appearance.fontSize,
    FONT_SIZE_MIN,
    FONT_SIZE_MAX,
    document.appearance.fontSizePx,
  );
  document.appearance.cursorStyle = readEnum(appearance.cursorStyle, CURSOR_SHAPES, 'block');
  document.appearance.textContrast = readBoolean(appearance.textContrast, true);
  const keyboard = asRecord(legacySettings.keyboard);
  document.keyboard.keyBar = readBoolean(keyboard.keyBar, true);
  document.keyboard.keyBarLayout = readEnum(keyboard.keyBarLayout, KEY_BAR_ROWS, 'one-row');
  document.keyboard.tapGestures = readBoolean(keyboard.tapGestures, false);
  const notifications = asRecord(legacySettings.notifications);
  document.notifications.enabled = readBoolean(notifications.enabled, true);
  document.notifications.sounds = readBoolean(notifications.sounds, true);
  document.notifications.volume = readNumber(notifications.volume, VOLUME_MIN, VOLUME_MAX, 100);

  const family = read(LEGACY_KEYS.fontFamily);
  if (family !== null && family.trim() !== '') document.appearance.fontFamily = family.trim();
  const size = read(LEGACY_KEYS.fontSizePx);
  if (size !== null) {
    document.appearance.fontSizePx = readNumber(
      Number(size),
      FONT_SIZE_MIN,
      FONT_SIZE_MAX,
      document.appearance.fontSizePx,
    );
  }
  const cursor = read(LEGACY_KEYS.cursorStyle);
  if (cursor !== null) {
    document.appearance.cursorStyle = readEnum(cursor, CURSOR_SHAPES, document.appearance.cursorStyle);
  }
  const forceCursor = read(LEGACY_KEYS.forceCursorStyle);
  if (forceCursor !== null) {
    document.appearance.forceCursorStyle = readLegacyBoolean(forceCursor, false);
  }
  const contrast = read(LEGACY_KEYS.textContrast);
  if (contrast !== null) document.appearance.textContrast = readLegacyBoolean(contrast, true);

  const order = read(LEGACY_KEYS.keyOrder);
  if (order !== null) document.keyboard.order = order.slice(0, MAX_ORDER_LENGTH);
  const macros = parseJson(read(LEGACY_KEYS.keyMacros));
  if (Array.isArray(macros)) document.keyboard.macros = macros.slice(0, MAX_MACROS);

  const rules = parseJson(read(LEGACY_KEYS.notifications));
  if (rules !== null) document.notifications.rules = sanitizeRules(rules);

  const remotes = parseJson(read(LEGACY_KEYS.remotes));
  if (remotes !== null) {
    const normalized = sanitizeRemotes(remotes);
    if (normalized !== undefined) document.remotes = normalized;
  }

  const address = read(LEGACY_KEYS.address);
  if (address !== null) document.ui.lastAddress = address.slice(0, MAX_ADDRESS_LENGTH);

  return document;
}

function removeLegacyKeys(storage: Storage): void {
  for (const key of Object.values(LEGACY_KEYS)) {
    try {
      storage.removeItem(key);
    } catch {
      // Leaving a migrated key behind is harmless: the store wins from now on.
    }
  }
}

function emit(document: SettingsDocument): void {
  for (const listener of [...listeners]) {
    try {
      listener(cloneDocument(document));
    } catch (error) {
      console.error('velo-web: settings listener failed', error);
    }
  }
}

function bindStorageEvents(): void {
  if (storageBound || typeof window === 'undefined') return;
  storageBound = true;
  window.addEventListener('storage', (event) => {
    if (event.key !== null && event.key !== SETTINGS_STORE_KEY) return;
    const storage = browserStorage();
    if (!storage) return;
    if (event.key === null) {
      memory = defaultDocument();
      emit(memory);
      return;
    }
    const stored = loadStored(storage);
    if (!stored.document) return;
    memory = stored.document;
    emit(stored.document);
  });
}

// --- public API --------------------------------------------------------------------------------

/**
 * The saved document, sanitized and with defaults for anything missing or invalid. The first
 * call migrates the legacy keys; a corrupt or emptied entry is repaired from this page's
 * in-memory document (or the defaults).
 */
export function readSettingsDocument(): SettingsDocument {
  const storage = browserStorage();
  if (!storage || !writable) {
    memory ??= defaultDocument();
    return cloneDocument(memory);
  }

  const stored = loadStored(storage);
  if (stored.document) {
    memory = stored.document;
    migrated = true;
    return cloneDocument(stored.document);
  }

  if (!migrated) {
    migrated = true;
    // Another tab may have migrated between the read above and this point.
    const raced = loadStored(storage);
    if (raced.document) {
      memory = raced.document;
      return cloneDocument(raced.document);
    }
    const migratedDocument = migrateLegacy(storage);
    memory = migratedDocument;
    if (persist(storage, migratedDocument)) removeLegacyKeys(storage);
    return cloneDocument(migratedDocument);
  }

  // The entry vanished or was corrupted after boot: keep what this page knows, and repair
  // genuinely corrupt text. A cleared entry stays cleared for the next page load.
  const repaired = memory ?? defaultDocument();
  memory = repaired;
  if (stored.corrupt) persist(storage, repaired);
  return cloneDocument(repaired);
}

/** Merge `patch` into the document, persist it, and notify subscribers when a value moved. */
export function updateSettingsDocument(patch: SettingsPatch): SettingsDocument {
  const before = readSettingsDocument();
  const next = sanitizeDocument(mergeDocument(before, patch));
  if (JSON.stringify(before) === JSON.stringify(next)) return before;

  memory = next;
  const storage = browserStorage();
  if (storage && writable) persist(storage, next);
  else writable = false;
  emit(next);
  return cloneDocument(next);
}

/** `setItem(key, value)` for one legacy key; a value that is not JSON stays a string. */
function decodeStored(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}

function encodeStored(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return typeof value === 'string' ? value : JSON.stringify(value);
}

function mergeDocument(before: SettingsDocument, patch: SettingsPatch): SettingsDocument {
  const next: SettingsDocument = {
    appearance: { ...before.appearance, ...patch.appearance },
    keyboard: { ...before.keyboard, ...patch.keyboard },
    notifications: { ...before.notifications, ...patch.notifications },
    ui: { ...before.ui, ...patch.ui },
  };
  if (patch.remotes !== undefined) {
    next.remotes = { ...(before.remotes ?? { list: undefined }), ...patch.remotes };
  } else if (before.remotes !== undefined) {
    next.remotes = before.remotes;
  }
  return next;
}

/** Replace a single section field; `null` puts the field back to its default. */
function updateField(section: SettingsSection, field: string, value: unknown): void {
  const before = readSettingsDocument();
  const current = before[section] as Record<string, unknown> | undefined;
  const next = sanitizeDocument({
    ...before,
    [section]: { ...(current ?? {}), [field]: value },
  });
  if (JSON.stringify(before) === JSON.stringify(next)) return;

  memory = next;
  const storage = browserStorage();
  if (storage && writable) persist(storage, next);
  else writable = false;
  emit(next);
}

/**
 * A `Storage`-shaped view of this document: `getItem`/`setItem` for each of `bindings`'
 * legacy keys read and write the bound field. Modules keep their own serialization and
 * defensive parsing; they only stop owning their own `localStorage` keys.
 */
export function bindSettingsStorage(bindings: readonly StorageBinding[]): SettingsStorage {
  const byKey = new Map(bindings.map((binding) => [binding.key, binding]));
  return {
    getItem(key: string): string | null {
      const binding = byKey.get(key);
      if (!binding) return null;
      const document = readSettingsDocument();
      const section = document[binding.section] as Record<string, unknown> | undefined;
      return encodeStored(section?.[binding.field]);
    },
    setItem(key: string, value: string): void {
      const binding = byKey.get(key);
      if (binding) updateField(binding.section, binding.field, decodeStored(value));
    },
    removeItem(key: string): void {
      const binding = byKey.get(key);
      if (binding) updateField(binding.section, binding.field, null);
    },
  };
}

/** Watch every change this store makes, including another tab's. Returns an unsubscribe. */
export function subscribeSettingsDocument(listener: SettingsDocumentListener): () => void {
  bindStorageEvents();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
