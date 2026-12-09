//! The settings modal: appearance (font size, cursor, contrast), keyboard, notifications and about.
//!
//! The modal is self-contained: `openSettings()` builds its own DOM, persists every change to
//! localStorage and reports it through `onApply`. Integration (a settings button in `app.ts`) only
//! needs to call `openSettings()`, or listen to `subscribeSettings` / the `velo:settings` event.

import {
  SETTINGS_STORE_KEY,
  readSettingsDocument,
  updateSettingsDocument,
  type SettingsDocument,
} from './settings-store';

/** The cursor shape a program that asks for none is drawn with. */
export type CursorStyle = 'block' | 'bar' | 'underline';

/** How the touch key bar lays its keys out. */
export type KeyBarLayout = 'one-row' | 'two-rows';

/** The settings pages, in tab order. */
export type SettingsTab = 'appearance' | 'keyboard' | 'notifications' | 'about';

export interface AppearanceSettings {
  /** Terminal text size in CSS pixels, 8–24. */
  fontSize: number;
  cursorStyle: CursorStyle;
  /** Lighten or darken text that sits too close to its background. */
  textContrast: boolean;
}

export interface KeyboardSettings {
  /** Show the touch key bar over the terminal. */
  keyBar: boolean;
  keyBarLayout: KeyBarLayout;
  /** Double/triple tap gestures on the terminal. */
  tapGestures: boolean;
}

export interface NotificationSettings {
  /** Show program-activity notifications. */
  enabled: boolean;
  /** Play a sound when a program starts, finishes or needs an answer. */
  sounds: boolean;
  /** Sound volume, 0–200 % (100 % is the recorded volume). */
  volume: number;
}

export interface SettingsValues {
  appearance: AppearanceSettings;
  keyboard: KeyboardSettings;
  notifications: NotificationSettings;
}

export type DeepPartial<T> = {
  [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K];
};

/** Every persisted leaf, as `section.key`. */
export type SettingsPath =
  | 'appearance.fontSize'
  | 'appearance.cursorStyle'
  | 'appearance.textContrast'
  | 'keyboard.keyBar'
  | 'keyboard.keyBarLayout'
  | 'keyboard.tapGestures'
  | 'notifications.enabled'
  | 'notifications.sounds'
  | 'notifications.volume';

/** One applied change: which leaves moved, and the whole settings after it. */
export interface SettingsChange {
  paths: SettingsPath[];
  values: SettingsValues;
}

export type SettingsListener = (values: SettingsValues) => void;

/** The one localStorage entry the settings are stored in (the shared store of #113). */
export const SETTINGS_STORAGE_KEY = SETTINGS_STORE_KEY;

/** Fired on `window` with the whole settings as `detail` after every applied change. */
export const SETTINGS_EVENT = 'velo:settings';

const CURSOR_STYLES: readonly CursorStyle[] = ['block', 'bar', 'underline'];
const KEY_BAR_LAYOUTS: readonly KeyBarLayout[] = ['one-row', 'two-rows'];

const FONT_SIZE_MIN = 8;
const FONT_SIZE_MAX = 24;
const VOLUME_MIN = 0;
const VOLUME_MAX = 200;

const SOURCE_URL = 'https://github.com/yhzion/velo-web';

const environment = import.meta.env as unknown as Record<string, unknown>;
const MODE = typeof environment.MODE === 'string' ? environment.MODE : 'production';

/** The version shown in About; set `VITE_APP_VERSION` at build time to override `dev`. */
export const APP_VERSION =
  typeof environment.VITE_APP_VERSION === 'string' ? environment.VITE_APP_VERSION : 'dev';

const TABS: readonly { id: SettingsTab; label: string }[] = [
  { id: 'appearance', label: '모양' },
  { id: 'keyboard', label: '키보드' },
  { id: 'notifications', label: '알림' },
  { id: 'about', label: '정보' },
];

// --- storage -----------------------------------------------------------------------------------

/** The settings with every default, and a fresh object on each call. */
function defaultSettings(): SettingsValues {
  return {
    appearance: { fontSize: 13, cursorStyle: 'block', textContrast: true },
    keyboard: { keyBar: true, keyBarLayout: 'one-row', tapGestures: false },
    notifications: { enabled: true, sounds: true, volume: 100 },
  };
}

/** A detached copy of the defaults; exported for callers that need the reference values. */
export const DEFAULT_SETTINGS: Readonly<SettingsValues> = Object.freeze(defaultSettings());

function asRecord(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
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

/** Turn anything read back from storage into complete, in-range settings. */
function sanitizeSettings(raw: unknown): SettingsValues {
  const root = asRecord(raw);
  const appearance = asRecord(root.appearance);
  const keyboard = asRecord(root.keyboard);
  const notifications = asRecord(root.notifications);
  return {
    appearance: {
      fontSize: readNumber(appearance.fontSize, FONT_SIZE_MIN, FONT_SIZE_MAX, 13),
      cursorStyle: readEnum(appearance.cursorStyle, CURSOR_STYLES, 'block'),
      textContrast: readBoolean(appearance.textContrast, true),
    },
    keyboard: {
      keyBar: readBoolean(keyboard.keyBar, true),
      keyBarLayout: readEnum(keyboard.keyBarLayout, KEY_BAR_LAYOUTS, 'one-row'),
      tapGestures: readBoolean(keyboard.tapGestures, false),
    },
    notifications: {
      enabled: readBoolean(notifications.enabled, true),
      sounds: readBoolean(notifications.sounds, true),
      volume: readNumber(notifications.volume, VOLUME_MIN, VOLUME_MAX, 100),
    },
  };
}

function mergeSettings(base: SettingsValues, patch: DeepPartial<SettingsValues>): SettingsValues {
  return {
    appearance: { ...base.appearance, ...(patch.appearance ?? {}) },
    keyboard: { ...base.keyboard, ...(patch.keyboard ?? {}) },
    notifications: { ...base.notifications, ...(patch.notifications ?? {}) },
  };
}

function diffSettings(before: SettingsValues, after: SettingsValues): SettingsPath[] {
  const paths: SettingsPath[] = [];
  if (before.appearance.fontSize !== after.appearance.fontSize) paths.push('appearance.fontSize');
  if (before.appearance.cursorStyle !== after.appearance.cursorStyle) paths.push('appearance.cursorStyle');
  if (before.appearance.textContrast !== after.appearance.textContrast) paths.push('appearance.textContrast');
  if (before.keyboard.keyBar !== after.keyboard.keyBar) paths.push('keyboard.keyBar');
  if (before.keyboard.keyBarLayout !== after.keyboard.keyBarLayout) paths.push('keyboard.keyBarLayout');
  if (before.keyboard.tapGestures !== after.keyboard.tapGestures) paths.push('keyboard.tapGestures');
  if (before.notifications.enabled !== after.notifications.enabled) paths.push('notifications.enabled');
  if (before.notifications.sounds !== after.notifications.sounds) paths.push('notifications.sounds');
  if (before.notifications.volume !== after.notifications.volume) paths.push('notifications.volume');
  return paths;
}

/** This module's settings as the shared document holds them. */
function settingsFromDocument(document: SettingsDocument): SettingsValues {
  return sanitizeSettings({
    appearance: {
      fontSize: document.appearance.fontSizePx,
      cursorStyle: document.appearance.cursorStyle,
      textContrast: document.appearance.textContrast,
    },
    keyboard: document.keyboard,
    notifications: document.notifications,
  });
}

/** Read the saved settings, filling gaps and out-of-range values with defaults. */
export function loadSettings(): SettingsValues {
  return settingsFromDocument(readSettingsDocument());
}

/** Persist the three settings sections; the store keeps remotes, macros and rules untouched. */
function writeSettings(values: SettingsValues): void {
  updateSettingsDocument({
    appearance: {
      fontSizePx: values.appearance.fontSize,
      cursorStyle: values.appearance.cursorStyle,
      textContrast: values.appearance.textContrast,
    },
    keyboard: values.keyboard,
    notifications: {
      enabled: values.notifications.enabled,
      sounds: values.notifications.sounds,
      volume: values.notifications.volume,
    },
  });
}

const listeners = new Set<SettingsListener>();
let storageBound = false;

function emitSettings(values: SettingsValues): void {
  for (const listener of [...listeners]) listener(values);
  window.dispatchEvent(new CustomEvent<SettingsValues>(SETTINGS_EVENT, { detail: values }));
}

function bindStorage(): void {
  if (storageBound) return;
  storageBound = true;
  window.addEventListener('storage', (event) => {
    if (event.key !== SETTINGS_STORAGE_KEY && event.key !== null) return;
    emitSettings(loadSettings());
  });
}

/** Watch every applied change, including the ones made in another tab. Returns an unsubscribe. */
export function subscribeSettings(listener: SettingsListener): () => void {
  bindStorage();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Merge `patch` into the saved settings, persist it, and report the leaves that moved.
 * Nothing is written or reported when the patch changes no value.
 */
export function updateSettings(patch: DeepPartial<SettingsValues>): SettingsChange {
  const before = loadSettings();
  const values = sanitizeSettings(mergeSettings(before, patch));
  const paths = diffSettings(before, values);
  if (paths.length > 0) {
    writeSettings(values);
    emitSettings(values);
  }
  return { paths, values };
}

/** Put every setting back to its default, persist it, and report what moved. */
export function resetSettings(): SettingsChange {
  const before = loadSettings();
  const values = defaultSettings();
  const paths = diffSettings(before, values);
  writeSettings(values);
  emitSettings(values);
  return { paths, values };
}

// --- style -------------------------------------------------------------------------------------

const STYLE_ID = 'velo-settings-styles';

const STYLES = `
.vs-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 16px;
  background: rgba(4, 4, 8, 0.62);
}
.vs-panel {
  display: flex;
  flex-direction: column;
  width: min(560px, 100%);
  max-height: min(640px, calc(100dvh - 32px));
  background: var(--surface, #191921);
  color: var(--fg, #e6e6ea);
  border: 1px solid var(--border, #2a2a33);
  border-radius: 10px;
  box-shadow: 0 16px 48px rgba(0, 0, 0, 0.5);
  overflow: hidden;
  font: 13px/1.4 ui-sans-serif, system-ui, sans-serif;
}
.vs-panel :focus-visible {
  outline: 1px solid var(--accent, #58c4dc);
  outline-offset: 1px;
}
.vs-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border, #2a2a33);
}
.vs-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
}
.vs-close {
  border: 1px solid transparent;
  background: transparent;
  color: var(--muted, #9a9aa6);
  border-radius: 6px;
  padding: 2px 8px;
  font-size: 16px;
  line-height: 1.2;
  cursor: pointer;
}
.vs-close:hover {
  color: var(--fg, #e6e6ea);
  border-color: var(--border, #2a2a33);
}
.vs-tabs {
  display: flex;
  gap: 2px;
  padding: 8px 12px 0;
  border-bottom: 1px solid var(--border, #2a2a33);
  overflow-x: auto;
  scrollbar-width: none;
}
.vs-tab {
  flex: none;
  padding: 5px 10px;
  border: 1px solid transparent;
  border-bottom: 0;
  border-radius: 6px 6px 0 0;
  background: transparent;
  color: var(--muted, #9a9aa6);
  font: inherit;
  cursor: pointer;
}
.vs-tab:hover {
  color: var(--fg, #e6e6ea);
}
.vs-tab[aria-selected="true"] {
  color: var(--accent, #58c4dc);
  background: var(--bg, #101014);
  border-color: var(--border, #2a2a33);
}
.vs-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px;
}
.vs-body [hidden] {
  display: none;
}
.vs-group {
  border: 1px solid var(--border, #2a2a33);
  border-radius: 8px;
  overflow: hidden;
  margin-bottom: 14px;
  background: var(--bg, #101014);
}
.vs-group-title {
  margin: 0 0 6px 2px;
  color: var(--muted, #9a9aa6);
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  text-transform: uppercase;
}
.vs-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 9px 12px;
  min-height: 36px;
}
.vs-row + .vs-row {
  border-top: 1px solid var(--border, #2a2a33);
}
label.vs-row {
  cursor: pointer;
}
.vs-row-text {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}
.vs-row-label {
  color: var(--fg, #e6e6ea);
}
.vs-hint {
  color: var(--muted, #9a9aa6);
  font-size: 11px;
}
.vs-disabled {
  opacity: 0.45;
}
.vs-switch {
  flex: none;
  width: 16px;
  height: 16px;
  accent-color: var(--accent, #58c4dc);
  cursor: pointer;
}
.vs-segment {
  display: flex;
  flex: none;
  gap: 4px;
}
.vs-option {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 3px 8px;
  border: 1px solid var(--border, #2a2a33);
  border-radius: 6px;
  color: var(--muted, #9a9aa6);
  font-size: 12px;
  cursor: pointer;
  white-space: nowrap;
}
.vs-option:hover {
  color: var(--fg, #e6e6ea);
}
.vs-option:has(input:checked) {
  color: var(--accent, #58c4dc);
  border-color: var(--accent, #58c4dc);
}
.vs-option:has(input:disabled) {
  cursor: default;
}
.vs-radio {
  margin: 0;
  accent-color: var(--accent, #58c4dc);
}
.vs-size {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}
.vs-range {
  width: 170px;
  accent-color: var(--accent, #58c4dc);
}
.vs-value {
  min-width: 44px;
  text-align: right;
  color: var(--muted, #9a9aa6);
  font-variant-numeric: tabular-nums;
}
.vs-card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 14px;
  margin-bottom: 14px;
  background: var(--bg, #101014);
  border: 1px solid var(--border, #2a2a33);
  border-radius: 8px;
}
.vs-app-name {
  font-size: 16px;
  font-weight: 600;
}
.vs-app-version {
  color: var(--muted, #9a9aa6);
}
a.vs-row {
  color: var(--accent, #58c4dc);
  text-decoration: none;
}
a.vs-row:hover .vs-row-label {
  text-decoration: underline;
}
.vs-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 10px 12px;
  border-top: 1px solid var(--border, #2a2a33);
  background: #131318;
}
.vs-footer button {
  font: inherit;
  color: var(--fg, #e6e6ea);
  background: var(--surface, #191921);
  border: 1px solid var(--border, #2a2a33);
  border-radius: 6px;
  padding: 4px 10px;
  cursor: pointer;
}
.vs-footer button:hover {
  border-color: var(--accent, #58c4dc);
}
.vs-status {
  color: var(--muted, #9a9aa6);
  font-size: 11px;
  min-height: 14px;
}
@media (max-width: 480px) {
  .vs-range {
    width: 120px;
  }
  .vs-row {
    gap: 8px;
  }
}
`;

function injectStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = STYLES;
  document.head.append(style);
}

// --- DOM helpers -------------------------------------------------------------------------------

function create<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== '') node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}


// --- the dialog ---------------------------------------------------------------------------------

export interface SettingsDialogOptions {
  /** The page to open; defaults to Appearance. */
  tab?: SettingsTab;
  /** The version About shows; defaults to `APP_VERSION`. */
  version?: string;
  /** Called after every change that moved at least one value. */
  onApply?: (change: SettingsChange) => void;
  /** Called once the dialog is gone. */
  onClose?: () => void;
}

let activeDialog: SettingsDialog | null = null;
let instanceCount = 0;

/**
 * Open the settings modal, or focus the one already open. Escape, the close button and a click on
 * the backdrop close it, and focus returns to the element that opened it.
 */
export function openSettings(options: SettingsDialogOptions = {}): SettingsDialog {
  if (activeDialog) {
    activeDialog.focus();
    return activeDialog;
  }
  const dialog = new SettingsDialog(options);
  dialog.open();
  return dialog;
}

export class SettingsDialog {
  private readonly options: SettingsDialogOptions;
  private readonly version: string;
  private readonly uid: string;
  private values: SettingsValues;
  private activeTab: SettingsTab;

  private dialog: HTMLDivElement | null = null;
  private panel: HTMLDivElement | null = null;
  private body: HTMLDivElement | null = null;
  private status: HTMLDivElement | null = null;
  private readonly tabs = new Map<SettingsTab, HTMLButtonElement>();
  private readonly pages = new Map<SettingsTab, HTMLElement>();

  private layoutRadios: HTMLInputElement[] = [];
  private layoutGroup: HTMLElement | null = null;
  private volumeInput: HTMLInputElement | null = null;
  private volumeRow: HTMLElement | null = null;

  private previousFocus: HTMLElement | null = null;
  private previousInert = false;
  private opened = false;

  constructor(options: SettingsDialogOptions = {}) {
    this.options = options;
    this.version = options.version ?? APP_VERSION;
    this.uid = `vs${++instanceCount}`;
    this.values = loadSettings();
    this.activeTab = options.tab ?? 'appearance';
  }

  /** The dialog element while it is open. */
  get element(): HTMLElement | null {
    return this.dialog;
  }

  /** The settings as last applied. */
  get settings(): SettingsValues {
    return this.values;
  }

  /** The page currently shown. */
  get tab(): SettingsTab {
    return this.activeTab;
  }

  open(): void {
    if (this.opened) {
      this.focus();
      return;
    }
    injectStyles();
    this.opened = true;
    this.values = loadSettings();
    this.previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const root = document.getElementById('app');
    this.previousInert = root !== null && root.hasAttribute('inert');
    root?.setAttribute('inert', '');

    const backdrop = create('div', 'vs-backdrop');
    const panel = create('div', 'vs-panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'true');
    panel.setAttribute('aria-labelledby', `${this.uid}-title`);
    panel.tabIndex = -1;

    const title = create('h2', 'vs-title', '설정');
    title.id = `${this.uid}-title`;
    const close = create('button', 'vs-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', '설정 닫기');
    close.title = '닫기 (Esc)';
    close.addEventListener('click', () => this.close());

    const head = create('div', 'vs-head');
    head.append(title, close);

    const tablist = create('div', 'vs-tabs');
    tablist.setAttribute('role', 'tablist');
    tablist.setAttribute('aria-label', '설정 항목');
    for (const tab of TABS) {
      const button = create('button', 'vs-tab', tab.label);
      button.type = 'button';
      button.id = `${this.uid}-tab-${tab.id}`;
      button.setAttribute('role', 'tab');
      button.setAttribute('aria-controls', `${this.uid}-panel-${tab.id}`);
      button.setAttribute('aria-selected', String(tab.id === this.activeTab));
      button.tabIndex = tab.id === this.activeTab ? 0 : -1;
      button.addEventListener('click', () => this.activateTab(tab.id, false));
      tablist.append(button);
      this.tabs.set(tab.id, button);
    }
    tablist.addEventListener('keydown', (event) => this.onTablistKey(event));

    const body = create('div', 'vs-body');
    const footer = create('div', 'vs-footer');
    const reset = create('button', '', '기본값으로');
    reset.type = 'button';
    reset.addEventListener('click', () => this.reset());
    const status = create('div', 'vs-status', '');
    status.setAttribute('role', 'status');
    status.setAttribute('aria-live', 'polite');
    const done = create('button', '', '닫기');
    done.type = 'button';
    done.addEventListener('click', () => this.close());
    const actions = create('div', 'vs-footer-actions');
    actions.append(reset, done);
    footer.append(status, actions);

    panel.append(head, tablist, body, footer);
    backdrop.append(panel);
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) this.close();
    });

    this.dialog = backdrop;
    this.panel = panel;
    this.body = body;
    this.status = status;

    this.buildPages();
    this.activateTab(this.activeTab, false);
    document.body.append(backdrop);

    activeDialog = this;
    document.addEventListener('keydown', this.onDocumentKey, true);
    document.addEventListener('focusin', this.onFocusIn, true);
    this.focus();
  }

  close(): void {
    if (!this.opened) return;
    this.opened = false;
    document.removeEventListener('keydown', this.onDocumentKey, true);
    document.removeEventListener('focusin', this.onFocusIn, true);
    this.dialog?.remove();
    this.dialog = null;
    this.panel = null;
    this.body = null;
    this.status = null;
    this.tabs.clear();
    this.pages.clear();
    this.layoutRadios = [];
    this.layoutGroup = null;
    this.volumeInput = null;
    this.volumeRow = null;

    if (!this.previousInert) document.getElementById('app')?.removeAttribute('inert');
    const previous = this.previousFocus;
    this.previousFocus = null;
    if (previous?.isConnected && !previous.closest('[inert]')) previous.focus();
    if (activeDialog === this) activeDialog = null;
    this.options.onClose?.();
  }

  /** Put keyboard focus back inside the dialog. */
  focus(): void {
    if (!this.panel) return;
    const current = document.activeElement;
    if (current instanceof Node && this.panel.contains(current)) return;
    const tab = this.tabs.get(this.activeTab);
    (tab ?? this.panel).focus();
  }

  // --- pages -----------------------------------------------------------------------------------

  private buildPages(): void {
    if (!this.body) return;
    this.body.replaceChildren();
    this.pages.clear();
    this.layoutRadios = [];
    this.layoutGroup = null;
    this.volumeInput = null;
    this.volumeRow = null;

    for (const tab of TABS) {
      const page = create('section', 'vs-page');
      page.id = `${this.uid}-panel-${tab.id}`;
      page.setAttribute('role', 'tabpanel');
      page.setAttribute('aria-labelledby', `${this.uid}-tab-${tab.id}`);
      switch (tab.id) {
        case 'appearance':
          this.buildAppearance(page);
          break;
        case 'keyboard':
          this.buildKeyboard(page);
          break;
        case 'notifications':
          this.buildNotifications(page);
          break;
        case 'about':
          this.buildAbout(page);
          break;
      }
      this.pages.set(tab.id, page);
      this.body.append(page);
    }
  }

  private group(title: string, rows: HTMLElement[], hint?: string): HTMLElement {
    const wrap = create('div');
    wrap.append(create('div', 'vs-group-title', title));
    const box = create('div', 'vs-group');
    box.append(...rows);
    wrap.append(box);
    if (hint) wrap.append(create('div', 'vs-hint', hint));
    return wrap;
  }

  private row(label: string, control: HTMLElement, hint?: string): HTMLDivElement {
    const row = create('div', 'vs-row');
    const text = create('span', 'vs-row-text');
    text.append(create('span', 'vs-row-label', label));
    if (hint) text.append(create('span', 'vs-hint', hint));
    row.append(text, control);
    if (control instanceof HTMLInputElement && control.disabled) row.classList.add('vs-disabled');
    return row;
  }

  private toggle(
    label: string,
    checked: boolean,
    onChange: (checked: boolean) => void,
    hint?: string,
  ): HTMLLabelElement {
    const row = create('label', 'vs-row');
    const text = create('span', 'vs-row-text');
    text.append(create('span', 'vs-row-label', label));
    if (hint) text.append(create('span', 'vs-hint', hint));
    const input = create('input', 'vs-switch');
    input.type = 'checkbox';
    input.checked = checked;
    input.addEventListener('change', () => onChange(input.checked));
    row.append(text, input);
    return row;
  }

  private segments(
    name: string,
    label: string,
    options: readonly { value: string; text: string }[],
    current: string,
    onChange: (value: string) => void,
  ): HTMLDivElement {
    const wrap = create('div', 'vs-segment');
    wrap.setAttribute('role', 'radiogroup');
    wrap.setAttribute('aria-label', label);
    const group = `${this.uid}-${name}`;
    for (const option of options) {
      const holder = create('label', 'vs-option');
      const input = create('input', 'vs-radio');
      input.type = 'radio';
      input.name = group;
      input.value = option.value;
      input.checked = option.value === current;
      input.addEventListener('change', () => {
        if (input.checked) onChange(option.value);
      });
      holder.append(input, create('span', '', option.text));
      wrap.append(holder);
    }
    return wrap;
  }

  private slider(
    label: string,
    value: number,
    min: number,
    max: number,
    step: number,
    format: (value: number) => string,
    onCommit: (value: number) => void,
  ): { input: HTMLInputElement; row: HTMLDivElement } {
    const range = create('input', 'vs-range');
    range.type = 'range';
    range.min = String(min);
    range.max = String(max);
    range.step = String(step);
    range.value = String(value);
    range.setAttribute('aria-label', label);
    const output = create('output', 'vs-value', format(value));
    output.setAttribute('for', range.id);
    range.addEventListener('input', () => {
      output.textContent = format(Number(range.value));
    });
    range.addEventListener('change', () => onCommit(Number(range.value)));
    const holder = create('div', 'vs-size');
    holder.append(range, output);
    const row = this.row(label, holder);
    return { input: range, row };
  }

  private buildAppearance(page: HTMLElement): void {
    const size = this.slider(
      '글자 크기',
      this.values.appearance.fontSize,
      FONT_SIZE_MIN,
      FONT_SIZE_MAX,
      1,
      (value) => `${value}px`,
      (value) => this.commit({ appearance: { fontSize: value } }),
    );

    const cursor = this.segments(
      'cursor',
      '커서 모양',
      [
        { value: 'block', text: '블록' },
        { value: 'bar', text: '막대' },
        { value: 'underline', text: '밑줄' },
      ],
      this.values.appearance.cursorStyle,
      (value) => this.commit({ appearance: { cursorStyle: value as CursorStyle } }),
    );

    const contrast = this.toggle(
      '텍스트 대비 개선',
      this.values.appearance.textContrast,
      (checked) => this.commit({ appearance: { textContrast: checked } }),
      '배경과 너무 가까운 글자를 읽히도록 보정합니다.',
    );

    page.append(
      this.group('터미널', [
        size.row,
        this.row('커서 모양', cursor, '프로그램이 커서를 지정하지 않을 때 쓸 모양입니다.'),
        contrast,
      ]),
    );
  }

  private buildKeyboard(page: HTMLElement): void {
    const layout = this.segments(
      'keybar',
      '키 바 배치',
      [
        { value: 'one-row', text: '한 줄' },
        { value: 'two-rows', text: '두 줄' },
      ],
      this.values.keyboard.keyBarLayout,
      (value) => this.commit({ keyboard: { keyBarLayout: value as KeyBarLayout } }),
    );
    this.layoutGroup = layout;
    this.layoutRadios = Array.from(layout.querySelectorAll('input'));

    const keyBar = this.toggle(
      '키 바 표시',
      this.values.keyboard.keyBar,
      (checked) => {
        this.commit({ keyboard: { keyBar: checked } });
        this.syncKeyBarLayout();
      },
      '터미널 위에 Ctrl·Esc·방향키 키 바를 표시합니다.',
    );

    const gestures = this.toggle(
      '탭 제스처',
      this.values.keyboard.tapGestures,
      (checked) => this.commit({ keyboard: { tapGestures: checked } }),
      '두 번/세 번 탭으로 정해진 키를 보냅니다.',
    );

    page.append(
      this.group('키 바', [keyBar, this.row('키 바 배치', layout)]),
      this.group('입력', [gestures]),
    );
    this.syncKeyBarLayout();
  }

  private buildNotifications(page: HTMLElement): void {
    const permission = this.permissionHint();
    const enabled = this.toggle(
      '프로그램 활동 알림',
      this.values.notifications.enabled,
      (checked) => this.commit({ notifications: { enabled: checked } }),
      permission,
    );
    const sounds = this.toggle(
      '활동 소리',
      this.values.notifications.sounds,
      (checked) => {
        this.commit({ notifications: { sounds: checked } });
        this.syncVolume();
      },
      '프로그램이 시작·완료·응답 대기 상태가 될 때 소리를 냅니다.',
    );
    const volume = this.slider(
      '활동 소리 볼륨',
      this.values.notifications.volume,
      VOLUME_MIN,
      VOLUME_MAX,
      10,
      (value) => `${value}%`,
      (value) => this.commit({ notifications: { volume: value } }),
    );
    this.volumeInput = volume.input;
    this.volumeRow = volume.row;

    page.append(
      this.group('프로그램 활동', [enabled, sounds, volume.row]),
      this.group('백그라운드', [
        create(
          'div',
          'vs-row vs-hint',
          '브라우저 탭이 열려 있는 동안에만 알림과 소리가 도착합니다. 탭을 닫으면 연결도 끝납니다.',
        ),
      ]),
    );
    this.syncVolume();
  }

  private buildAbout(page: HTMLElement): void {
    const card = create('div', 'vs-card');
    card.append(
      create('div', 'vs-app-name', 'Velo Web'),
      create('div', 'vs-app-version', `버전 ${this.version} (${MODE})`),
      create('div', 'vs-hint', 'Rex를 위한 비공식 웹 클라이언트 · MIT 라이선스'),
    );

    const source = create('a', 'vs-row');
    source.href = SOURCE_URL;
    source.target = '_blank';
    source.rel = 'noreferrer noopener';
    const sourceText = create('span', 'vs-row-text');
    sourceText.append(
      create('span', 'vs-row-label', '소스 코드'),
      create('span', 'vs-hint', SOURCE_URL),
    );
    source.append(sourceText, create('span', 'vs-hint', 'GitHub에서 열기 ↗'));

    const copyRow = create('div', 'vs-row');
    const copyText = create('span', 'vs-row-text');
    copyText.append(
      create('span', 'vs-row-label', '버전 정보 복사'),
      create('span', 'vs-hint', '클립보드에 앱과 브라우저 정보를 복사합니다.'),
    );
    const copy = create('button', '', '복사');
    copy.type = 'button';
    copy.addEventListener('click', () => void this.copyVersion());
    copyRow.append(copyText, copy);

    const storage = create('div', 'vs-row');
    const storageText = create('span', 'vs-row-text');
    storageText.append(
      create('span', 'vs-row-label', '설정 저장 위치'),
      create('span', 'vs-hint', `이 브라우저의 localStorage · ${SETTINGS_STORAGE_KEY}`),
    );
    storage.append(storageText);
    const links = create('div', 'vs-group');
    links.append(source, copyRow, storage);

    page.append(card, create('div', 'vs-group-title', '정보'), links);
  }

  private permissionHint(): string {
    if (typeof Notification === 'undefined') return '이 브라우저는 알림을 지원하지 않습니다.';
    switch (Notification.permission) {
      case 'granted':
        return '브라우저 알림이 허용되어 있습니다.';
      case 'denied':
        return '브라우저에서 알림이 차단되어 있습니다. 사이트 설정에서 허용하세요.';
      default:
        return '브라우저 알림 권한을 아직 요청하지 않았습니다.';
    }
  }

  private async copyVersion(): Promise<void> {
    const text = [
      `Velo Web ${this.version} (${MODE})`,
      `UA: ${navigator.userAgent}`,
      `설정: ${SETTINGS_STORAGE_KEY}`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(text);
      this.say('버전 정보를 복사했습니다.');
    } catch {
      this.say('클립보드를 사용할 수 없습니다.');
    }
  }

  private say(message: string): void {
    if (this.status) this.status.textContent = message;
  }

  // --- behaviour -------------------------------------------------------------------------------

  private commit(patch: DeepPartial<SettingsValues>): void {
    const change = updateSettings(patch);
    if (change.paths.length === 0) return;
    this.values = change.values;
    this.options.onApply?.(change);
  }

  private reset(): void {
    const change = resetSettings();
    this.values = change.values;
    this.buildPages();
    this.activateTab(this.activeTab, false);
    if (change.paths.length > 0) this.options.onApply?.(change);
    this.say('모든 설정을 기본값으로 되돌렸습니다.');
  }

  private syncKeyBarLayout(): void {
    const disabled = !this.values.keyboard.keyBar;
    for (const input of this.layoutRadios) input.disabled = disabled;
    this.layoutGroup?.classList.toggle('vs-disabled', disabled);
  }

  private syncVolume(): void {
    const disabled = !this.values.notifications.sounds;
    if (this.volumeInput) this.volumeInput.disabled = disabled;
    this.volumeRow?.classList.toggle('vs-disabled', disabled);
  }

  private activateTab(tab: SettingsTab, moveFocus: boolean): void {
    this.activeTab = tab;
    for (const [id, button] of this.tabs) {
      const selected = id === tab;
      button.setAttribute('aria-selected', String(selected));
      button.tabIndex = selected ? 0 : -1;
    }
    for (const [id, page] of this.pages) page.hidden = id !== tab;
    if (moveFocus) this.tabs.get(tab)?.focus();
  }

  private onTablistKey(event: KeyboardEvent): void {
    const index = TABS.findIndex((tab) => tab.id === this.activeTab);
    let next = index;
    switch (event.key) {
      case 'ArrowRight':
        next = (index + 1) % TABS.length;
        break;
      case 'ArrowLeft':
        next = (index - 1 + TABS.length) % TABS.length;
        break;
      case 'Home':
        next = 0;
        break;
      case 'End':
        next = TABS.length - 1;
        break;
      default:
        return;
    }
    event.preventDefault();
    this.activateTab(TABS[next].id, true);
  }

  private focusables(): HTMLElement[] {
    if (!this.panel) return [];
    const selector =
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
    return Array.from(this.panel.querySelectorAll<HTMLElement>(selector)).filter((element) => {
      const control = element as HTMLInputElement | HTMLButtonElement | HTMLSelectElement;
      return (
        control.disabled !== true &&
        element.tabIndex !== -1 &&
        !element.closest('[hidden]') &&
        element.getClientRects().length > 0
      );
    });
  }

  private readonly onDocumentKey = (event: KeyboardEvent): void => {
    if (event.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.close();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = this.focusables();
    if (items.length === 0) {
      event.preventDefault();
      this.panel?.focus();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    const inside = active instanceof Node && this.panel?.contains(active) === true;
    if (event.shiftKey) {
      if (!inside || active === first) {
        event.preventDefault();
        last.focus();
      }
    } else if (!inside || active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  private readonly onFocusIn = (event: FocusEvent): void => {
    if (!this.panel || !this.opened) return;
    const target = event.target;
    if (target instanceof Node && this.panel.contains(target)) return;
    this.focus();
  };
}
