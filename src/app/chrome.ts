//! The shell's chrome as callback-driven DOM: the sidebar of remotes, sessions and their tabs, the
//! window tab strip, and the pane toolbar. It is drawn from plain data, so a screen can render a
//! sample of each from `SIDEBAR_FIXTURE`, `TAB_STRIP_FIXTURE` and `TOOLBAR_FIXTURE` through
//! `renderSidebar`, `renderTabStrip` and `renderToolbar` (or `renderChromeFixture` for all three).
//! The app mounts the elements; no `app.ts` import and no global state.
//!
//! Reference: Velo for Android (velo-android, Compose). What each piece draws:
//!   - sidebar toolbar — `Sidebar.kt` `Sidebar` head: `GlassIconButton` for Toggle Sidebar, a pin
//!     switch when the window can dock, then a `GlassCapsule` with Toggle Activity (eye, badge dot,
//!     selected), Command Palette and Settings (gear, update badge).
//!   - This Device — `Sidebar.kt` `DeviceHeader`: icon, name, line and the status dot (its word is
//!     in the row's description, as `device.description` carries it).
//!   - remote row — `Sidebar.kt` `RemoteHeader`: 22 dp icon (accent when active, grey when removed
//!     or disconnected), name (`bodyStrong`, secondary while offline) and note (`caption`), the
//!     connection dot (`ConnectionDot`), a chevron when the row folds, and a `…` menu.
//!   - session row — `Sidebar.kt` `SessionHeader`: 15/500 label, chevron that says Expand or
//!     Collapse, `+` new tab (disabled while disconnected), `…` menu. Its rows are the session's tabs.
//!   - tab row — `Sidebar.kt` `TabRowView` / `theme/Components.kt` `ListRow`: 30 dp tile (22 px here),
//!     one-line title, caption subtitle, selected pill, the row's mark (`TabMarks.kt` `WorkingDots`,
//!     waiting dot, `OfflineMark`, muted glyph) and the shown tab's X.
//!   - tab strip — the same tab states laid out as the window strip the web client shows above the
//!     panes: active pill, busy dots / waiting dot / offline / muted, and the close button.
//!   - toolbar — `GlassIconButton` and the command capsule of the sidebar head, applied to the web
//!     client's pane actions (New Tab, splits, Close Pane, Copy Mode, font size).
//!
//! Sizes are the web's dense scale (13 px chrome text, 240 px sidebar) sampled from the Android
//! tokens (`theme/Metrics.kt`: 48 dp controls, 56 dp rows, 8–9 dp dots). Colours, type, spacing and
//! radii are `docs/design/tokens.json` (repeated as `--v-*` in `src/style.css`); each root maps the
//! surface group it sits on (sidebar or chrome) to its own `--chrome-*` names, with the token values
//! as fallbacks for a page that has not loaded the sheet.
//!
//! States are DOM state, not a class maze: `aria-expanded` on a folding row, `aria-current` on the
//! active remote or tab, `aria-pressed` on toggles, `aria-selected` on `role="tab"`, `disabled` on
//! controls the caller says cannot act.

export type ConnectionState =
  | 'connected'
  | 'connecting'
  | 'error'
  | 'disconnected'
  | 'removed'
  | 'offline';

/** What a row's mark says the program is doing (`TabMarks.kt` `RowMark`). */
export type ActivityState = 'idle' | 'busy' | 'waiting' | 'failed';

export type ChromeIconName =
  | 'laptop'
  | 'chevron'
  | 'add'
  | 'more'
  | 'close'
  | 'cloud-off'
  | 'pin'
  | 'sidebar'
  | 'eye'
  | 'code'
  | 'settings'
  | 'split-h'
  | 'split-v'
  | 'copy'
  | 'terminal'
  | 'volume-off';

/** A row under a remote: one session and, while it is expanded, its tabs. */
export interface SessionRowModel {
  id: string;
  label: string;
  /** The header folds its tabs (`HeaderTap.Collapse` in Android); the chevron is drawn only then. */
  foldable?: boolean;
  /** The last drawn fold state; ignored when `foldable` is false. */
  expanded?: boolean;
  /** The session's mark: a tab of it is working, waiting or failed. */
  activity?: ActivityState;
  /** `+` (New Tab) is enabled only while the remote is connected. */
  connected?: boolean;
  /** Draw the `…` menu button (Android hides it when the session offers no items). Default true. */
  menu?: boolean;
  tabs?: SessionTabRowModel[];
}

/** One of a session's tabs, as the sidebar lists it (`TabRowView`). */
export interface SessionTabRowModel {
  id: string;
  label: string;
  /** The second line: the tab's report or its folder (`tabRowSubtitle`). */
  subtitle?: string;
  /** The tab the panes show: the selected pill, accent title. */
  active?: boolean;
  activity?: ActivityState;
  muted?: boolean;
  /** The shown tab's X. Other rows close by swipe in Android, so they get no button here. */
  close?: boolean;
  /** The row is known to be off (Android draws `OfflineMark`). */
  offline?: boolean;
  /** The row's X is greyed while the remote is disconnected. */
  closeDisabled?: boolean;
}

/** A saved remote and what the sidebar lists under it (`RemoteHeader`). */
export interface RemoteRowModel {
  id: string;
  label: string;
  /** The remote's chosen icon id; the sidebar draws the remote glyph when absent. */
  icon?: ChromeIconName;
  state: ConnectionState;
  /** The second line (`remoteRowNote`): omitted while connected. */
  note?: string;
  /** The remote the panes belong to: accent icon and `aria-current`. */
  active?: boolean;
  /** The row folds its sessions, as a remote with sessions listed does. */
  foldable?: boolean;
  expanded?: boolean;
  activity?: ActivityState;
  /** Draw the `…` menu button. Default true. */
  menu?: boolean;
  sessions?: SessionRowModel[];
  /** A connected remote with no sessions offers New Session under its row (`EmptyRow.NewSession`). */
  canNewSession?: boolean;
}

/** This Device, above the remote list: the local tailnet node (`DeviceHeader`). */
export interface DeviceRowModel {
  name: string;
  /** The line under the name: an address and the state word, as `deviceRow` builds it. */
  line?: string;
  state: ConnectionState;
  /** The dot's word (`TailnetChip.text`), spoken with the row. */
  statusText?: string;
  icon?: ChromeIconName;
}

/** One icon (or text) control of a toolbar; Android `GlassIconButton` / `CapsuleIcon`. */
export interface ToolbarButtonModel {
  /** Stable id the caller switches on (`onAction`). */
  id: string;
  /** The accessible name; also the tooltip. */
  label: string;
  icon?: ChromeIconName;
  /** Drawn in place of an icon for a control whose face is a word (`가-`). */
  text?: string;
  disabled?: boolean;
  /** A toggle's on state (`aria-pressed`), as the Activity eye. */
  pressed?: boolean;
  /** The raised accent dot (`CapsuleIcon` badge): unread activity or an update. */
  badge?: boolean;
  /** Show `label` beside the glyph; Android's controls are icon-only, the web toolbar may label. */
  showLabel?: boolean;
}

export interface ToolbarModel {
  leading?: ToolbarButtonModel[];
  trailing?: ToolbarButtonModel[];
  /** The toolbar's accessible name; defaults to 패널 도구. */
  label?: string;
}

export interface SidebarModel {
  /** The app-level controls at the sidebar's head. Omit for the bare list. */
  toolbar?: ToolbarModel;
  device?: DeviceRowModel;
  remotes: RemoteRowModel[];
  /** The `+ 원격 추가` row. Default true. */
  addRemote?: boolean;
  /** The note shown while no remote is saved. */
  emptyText?: string;
}

/** One window of the strip above the panes. */
export interface TabStripItemModel {
  id: string;
  label: string;
  active?: boolean;
  activity?: ActivityState;
  muted?: boolean;
  offline?: boolean;
  /** Draw the close button. Default true. */
  closable?: boolean;
  closeDisabled?: boolean;
}

export interface TabStripModel {
  tabs: TabStripItemModel[];
  /** Draw the trailing `+` new-tab button. */
  canAdd?: boolean;
}

export interface SidebarCallbacks {
  onToggleSidebar?(): void;
  onToggleDock?(): void;
  onToggleActivity?(): void;
  onOpenPalette?(): void;
  onOpenSettings?(): void;
  /** Any toolbar button whose face the caller did not name above (`onAction` from the model). */
  onToolbarAction?(id: string): void;
  onOpenDevice?(): void;
  onSelectRemote?(id: string): void;
  onToggleRemote?(id: string): void;
  onRemoteMenu?(id: string): void;
  onSelectSession?(remoteId: string, sessionId: string): void;
  onToggleSession?(remoteId: string, sessionId: string): void;
  onNewSession?(remoteId: string): void;
  onNewTab?(remoteId: string, sessionId: string): void;
  onSessionMenu?(remoteId: string, sessionId: string): void;
  onSelectTab?(remoteId: string, sessionId: string, tabId: string): void;
  onCloseTab?(remoteId: string, sessionId: string, tabId: string): void;
  onAddRemote?(): void;
}

export interface TabStripCallbacks {
  onSelect?(id: string): void;
  onClose?(id: string): void;
  onAdd?(): void;
}

export interface ToolbarCallbacks {
  onAction?(id: string): void;
}

const CHROME_STYLE_ID = 'velo-chrome-style';
let chromeStyleInstalled = false;

const ICONS: Record<ChromeIconName, readonly string[]> = {
  laptop: [
    'M20 18c1.1 0 1.99-.9 1.99-2L22 5c0-1.1-.9-2-2-2H4c-1.1 0-2 .9-2 2v11c0 1.1.9 2 2 2H0c0 1.1.9 2 2 2h20c1.1 0 2-.9 2-2h-4zM4 5h16v11H4V5z',
  ],
  chevron: ['M16.59 8.59 12 13.17 7.41 8.59 6 10l6 6 6-6z'],
  add: ['M19 13h-6v6h-2v-6H5v-2h6V5h2v6h6v2z'],
  more: [
    'M6 10c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm12 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2zm-6 0c-1.1 0-2 .9-2 2s.9 2 2 2 2-.9 2-2-.9-2-2-2z',
  ],
  close: [
    'M19 6.41 17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z',
  ],
  'cloud-off': [
    'M19.35 10.04C18.67 6.59 15.64 4 12 4c-1.48 0-2.85.43-4.01 1.17l1.46 1.46C10.21 6.23 11.08 6 12 6c3.04 0 5.5 2.46 5.5 5.5v.5H19c1.66 0 3 1.34 3 3 0 1.13-.64 2.11-1.56 2.62l1.45 1.45C23.16 18.16 24 16.68 24 15c0-2.64-2.05-4.78-4.65-4.96zM3 5.27l2.75 2.74C2.56 8.15 0 10.77 0 14c0 3.31 2.69 6 6 6h11.73l2 2L21 20.73 4.27 4 3 5.27zM7.73 10l8 8H6c-2.21 0-4-1.79-4-4s1.79-4 4-4h1.73z',
  ],
  pin: [
    'M16 9V4h1c.55 0 1-.45 1-1s-.45-1-1-1H7c-.55 0-1 .45-1 1s.45 1 1 1h1v5c0 1.66-1.34 3-3 3v2h5.97v7l1 1 1-1v-7H19v-2c-1.66 0-3-1.34-3-3z',
  ],
  sidebar: [
    'M3 5v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2H5c-1.1 0-2 .9-2 2zm2 0h4v14H5V5zm6 0h8v14h-8V5z',
  ],
  eye: [
    'M12 4.5C7 4.5 2.73 7.61 1 12c1.73 4.39 6 7.5 11 7.5s9.27-3.11 11-7.5c-1.73-4.39-6-7.5-11-7.5zM12 17c-2.76 0-5-2.24-5-5s2.24-5 5-5 5 2.24 5 5-2.24 5-5 5zm0-8c-1.66 0-3 1.34-3 3s1.34 3 3 3 3-1.34 3-3-1.34-3-3-3z',
  ],
  code: [
    'M9.4 16.6 4.8 12l4.6-4.6L8 6l-6 6 6 6 1.4-1.4zm5.2 0 4.6-4.6-4.6-4.6L16 6l6 6-6 6-1.4-1.4z',
  ],
  settings: [
    'M19.43 12.98c.04-.32.07-.66.07-.98s-.03-.66-.07-.98l2.11-1.65c.19-.15.24-.42.12-.64l-2-3.46c-.12-.22-.39-.3-.61-.22l-2.49 1c-.52-.4-1.08-.73-1.69-.98l-.38-2.65C14.46 2.18 14.25 2 14 2h-4c-.25 0-.46.18-.49.42l-.38 2.65c-.61.25-1.17.59-1.69.98l-2.49-1c-.22-.09-.49 0-.61.22l-2 3.46c-.13.22-.07.49.12.64l2.11 1.65c-.04.32-.07.66-.07.98s.03.66.07.98l-2.11 1.65c-.19.15-.24.42-.12.64l2 3.46c.12.22.39.3.61.22l2.49-1c.52.4 1.08.73 1.69.98l.38 2.65c.03.24.24.42.49.42h4c.25 0 .46-.18.49-.42l.38-2.65c.61-.25 1.17-.59 1.69-.98l2.49 1c.22.09.49 0 .61-.22l2-3.46c.12-.22.07-.49-.12-.64l-2.11-1.65zM12 15.5A3.5 3.5 0 1 1 15.5 12 3.5 3.5 0 0 1 12 15.5z',
  ],
  'split-h': [
    'M3 15h8v-2H3v2zm0 4h8v-2H3v2zm0-8h8V9H3v2zm0-6v2h8V5H3zm10 0v14h8V5h-8zm6 12h-4v-2h4v2zm0-4h-4v-2h4v2zm0-4h-4V7h4v2z',
  ],
  'split-v': ['M3 19h18v-6H3v6zm0-8h18V9H3v2zm0-6v2h18V5H3z'],
  copy: [
    'M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z',
  ],
  terminal: [
    'M20 4H4c-1.11 0-2 .9-2 2v12c0 1.1.89 2 2 2h16c1.1 0 2-.9 2-2V6c0-1.1-.9-2-2-2zm0 14H4V6h16v12zM6 10h2v2H6zm0 4h8v2H6zm10-4h2v2h-2z',
  ],
  'volume-off': [
    'M16.5 12c0-1.77-1.02-3.29-2.5-4.03v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51C20.63 14.91 21 13.5 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06c1.38-.31 2.63-.95 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4 9.91 6.09 12 8.18V4z',
  ],
};

const CONNECTION_WORDS: Record<ConnectionState, string> = {
  connected: '연결됨',
  connecting: '연결 중',
  error: '연결 오류',
  disconnected: '연결 해제됨',
  removed: '삭제됨',
  offline: '오프라인',
};

const ACTIVITY_WORDS: Record<ActivityState, string> = {
  idle: '',
  busy: '작업 중',
  waiting: '응답 대기 중',
  failed: '실패',
};

const STYLE = `
.chrome-sidebar {
  --chrome-surface: var(--v-sidebar, #0b0c11);
  --chrome-text: var(--v-text-sidebar, #f3f4f9);
  --chrome-secondary: var(--v-secondary, #8c8f94);
  --chrome-disabled: var(--v-disabled, #5f6064);
  --chrome-glass: var(--v-glass-sidebar, #24262b);
  --chrome-glass-edge: var(--v-glass-edge-sidebar, #383c42);
  --chrome-glass-selected: var(--v-glass-selected, #3a3d44);
  --chrome-selected: var(--v-selected-sidebar, #191a1f);
  --chrome-divider: var(--v-divider, #2b2c30);
  --chrome-accent: var(--v-accent-sidebar, #63a2f6);
  --chrome-on-accent: var(--v-on-accent, #0b0c11);
  --chrome-ok: var(--v-ok, #30d158);
  --chrome-warning: var(--v-warning, #ff9f0a);
  --chrome-danger: var(--v-danger, #ff453a);
  --chrome-font: var(--v-font, 13px);
  --chrome-font-section: var(--v-font-section, 12px);
  --chrome-font-micro: var(--v-font-micro, 11px);
  --chrome-weight-medium: var(--v-weight-medium, 500);
  --chrome-weight-semibold: var(--v-weight-semibold, 600);

  display: flex;
  flex-direction: column;
  gap: var(--v-s8, 8px);
  min-height: 0;
  color: var(--chrome-text);
  font-family: ui-sans-serif, system-ui, sans-serif;
  font-size: var(--chrome-font);
  line-height: var(--v-line, 15px);
}
.chrome-tabstrip,
.chrome-workspace-toolbar {
  --chrome-surface: var(--v-chrome, #0f1015);
  --chrome-text: var(--v-text, #f5f8fe);
  --chrome-secondary: var(--v-secondary, #8c8f94);
  --chrome-disabled: var(--v-disabled, #5f6064);
  --chrome-glass: var(--v-glass, #25282f);
  --chrome-glass-edge: var(--v-glass-edge, #424348);
  --chrome-glass-selected: var(--v-glass-selected, #3a3d44);
  --chrome-selected: var(--v-selected, #1d1e23);
  --chrome-divider: var(--v-divider, #2b2c30);
  --chrome-accent: var(--v-accent, #7fa6f5);
  --chrome-on-accent: var(--v-on-accent, #0b0c11);
  --chrome-ok: var(--v-ok, #30d158);
  --chrome-warning: var(--v-warning, #ff9f0a);
  --chrome-danger: var(--v-danger, #ff453a);
  --chrome-font: var(--v-font, 13px);
  --chrome-font-section: var(--v-font-section, 12px);
  --chrome-font-micro: var(--v-font-micro, 11px);
  --chrome-weight-medium: var(--v-weight-medium, 500);
  --chrome-weight-semibold: var(--v-weight-semibold, 600);
}

.chrome-sidebar-toolbar {
  display: flex;
  align-items: center;
  gap: var(--v-s4, 4px);
  min-height: 48px;
  padding: var(--v-s4, 4px) 0 6px;
}
.chrome-spacer { flex: 1; }
.chrome-tool-group {
  display: flex;
  align-items: center;
  gap: 2px;
  padding: 2px;
  border: var(--v-edge, 1px) solid var(--chrome-glass-edge);
  border-radius: var(--v-r-pill, 24px);
  background: var(--chrome-glass);
}

button.chrome-icon-btn,
button.chrome-tool {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  flex: none;
  padding: 0;
  color: var(--chrome-secondary);
  background: transparent;
  border: var(--v-edge, 1px) solid transparent;
  border-radius: var(--v-r-pill, 24px);
  cursor: pointer;
}
button.chrome-icon-btn { width: 28px; height: 28px; }
.chrome-sidebar-toolbar button.chrome-icon-btn { width: 36px; height: 36px; }
button.chrome-tool { width: 28px; height: 28px; }
button.chrome-tool.chrome-tool-labelled { width: auto; padding: 0 var(--v-s8, 8px); }
button.chrome-icon-btn:hover:not(:disabled),
button.chrome-tool:hover:not(:disabled) {
  color: var(--chrome-text);
  background: var(--chrome-glass-selected);
  border-color: var(--chrome-glass-selected);
}
button.chrome-icon-btn[aria-pressed='true'],
button.chrome-tool[aria-pressed='true'] {
  color: var(--chrome-on-accent);
  background: var(--chrome-accent);
  border-color: var(--chrome-accent);
}
button.chrome-icon-btn:disabled,
button.chrome-tool:disabled {
  color: var(--chrome-disabled);
  background: transparent;
  border-color: transparent;
  cursor: default;
}
button.chrome-icon-btn.chrome-has-badge,
button.chrome-tool.chrome-has-badge { position: relative; }
button.chrome-icon-btn.chrome-has-badge::after,
button.chrome-tool.chrome-has-badge::after {
  content: '';
  position: absolute;
  top: 3px;
  right: 3px;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--chrome-accent);
  box-shadow: 0 0 0 2px var(--chrome-surface);
}
.chrome-tool-label {
  font-size: var(--chrome-font-section);
  line-height: var(--v-line-section, 14px);
  font-weight: var(--chrome-weight-medium);
}

.chrome-device {
  display: flex;
  align-items: center;
  gap: var(--v-s8, 8px);
  width: 100%;
  min-height: 40px;
  padding: var(--v-s4, 4px) var(--v-s8, 8px);
  text-align: left;
  color: var(--chrome-text);
  background: transparent;
  border: 0;
  border-bottom: var(--v-edge, 1px) solid var(--chrome-divider);
  border-radius: var(--v-r-pill, 24px);
  cursor: pointer;
}
.chrome-device:hover { background: var(--chrome-selected); }
.chrome-device-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  flex: 1;
  gap: 1px;
}
.chrome-device-name {
  font-weight: var(--chrome-weight-semibold);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.chrome-device-line {
  color: var(--chrome-secondary);
  font-size: var(--chrome-font-micro);
  line-height: var(--v-line-micro, 13px);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.chrome-remotes,
.chrome-sessions,
.chrome-session-tabs {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-height: 0;
}
.chrome-remotes { overflow-y: auto; flex: 1; }
.chrome-sessions { margin: 2px 0 var(--v-s4, 4px) 14px; }
.chrome-session-tabs { margin: 1px 0 2px 12px; }

.chrome-row-wrap {
  display: flex;
  align-items: center;
  gap: 2px;
  min-width: 0;
}
.chrome-row {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--v-s8, 8px);
  padding: 5px var(--v-s8, 8px);
  text-align: left;
  color: inherit;
  background: transparent;
  border: var(--v-edge, 1px) solid transparent;
  border-radius: var(--v-r-pill, 24px);
  cursor: pointer;
}
.chrome-row:hover { background: var(--chrome-selected); }
.chrome-row[aria-current='true'] {
  background: var(--chrome-selected);
  border-color: var(--chrome-divider);
}
.chrome-row[data-greyed='true'] .chrome-row-title { color: var(--chrome-secondary); }
.chrome-row[data-greyed='true'] .chrome-row-note { color: var(--chrome-disabled); }

.chrome-remote-row { min-height: 42px; }
.chrome-session-row { min-height: 33px; }
.chrome-tab-row { min-height: 30px; }

.chrome-row-icon {
  display: inline-flex;
  flex: none;
  color: var(--chrome-secondary);
}
.chrome-row-icon[data-accent='true'] { color: var(--chrome-accent); }
.chrome-row-icon[data-greyed='true'] { color: var(--chrome-disabled); }

.chrome-row-text {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  gap: 0;
}
.chrome-row-title {
  font-size: var(--chrome-font);
  line-height: var(--v-line, 15px);
  font-weight: var(--chrome-weight-medium);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.chrome-session-row .chrome-row-title {
  font-size: var(--chrome-font-section);
  line-height: var(--v-line-section, 14px);
  font-weight: var(--chrome-weight-medium);
}
.chrome-tab-row .chrome-row-title {
  font-size: var(--chrome-font-section);
  line-height: var(--v-line-section, 14px);
  font-weight: 400;
}
.chrome-row-note {
  color: var(--chrome-secondary);
  font-size: var(--chrome-font-micro);
  line-height: var(--v-line-micro, 13px);
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.chrome-chevron {
  display: inline-flex;
  flex: none;
  color: var(--chrome-secondary);
}
.chrome-chevron svg { transition: transform 120ms ease; }
.chrome-row[aria-expanded='false'] .chrome-chevron svg { transform: rotate(-90deg); }

.chrome-dot {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--chrome-secondary);
}
.chrome-dot[data-state='connected'] { background: var(--chrome-ok); }
.chrome-dot[data-state='connecting'] { background: var(--chrome-accent); }
.chrome-dot[data-state='error'] { background: var(--chrome-danger); }
.chrome-dot[data-state='offline'] { background: var(--chrome-warning); }
.chrome-dot[data-state='removed'],
.chrome-dot[data-state='disconnected'] {
  background: transparent;
  border: var(--v-edge, 1px) solid var(--chrome-secondary);
}

.chrome-dots {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  flex: none;
}
.chrome-dots i {
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: var(--chrome-accent);
  opacity: 0.35;
  animation: chrome-dot-wave 0.66s infinite;
}
.chrome-dots i:nth-child(2) { animation-delay: 0.22s; }
.chrome-dots i:nth-child(3) { animation-delay: 0.44s; }
@keyframes chrome-dot-wave {
  0%, 100% { opacity: 0.35; }
  30% { opacity: 1; }
}
@media (prefers-reduced-motion: reduce) {
  .chrome-dots i { animation: none; opacity: 1; }
  .chrome-chevron svg { transition: none; }
}
.chrome-waiting {
  flex: none;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--chrome-warning);
  box-shadow: 0 0 0 2px var(--chrome-surface);
}
.chrome-failed {
  flex: none;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--chrome-danger);
}
.chrome-muted,
.chrome-offline { display: inline-flex; flex: none; color: var(--chrome-secondary); }

.chrome-tile {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex: none;
  width: 22px;
  height: 22px;
  border-radius: var(--v-r-tile, 8px);
  color: var(--chrome-secondary);
  background: color-mix(in srgb, var(--chrome-text) 8%, transparent);
}
.chrome-tile[data-activity='busy'] { color: var(--chrome-accent); }
.chrome-tile[data-activity='waiting'] { color: var(--chrome-warning); }
.chrome-tile[data-activity='failed'] { color: var(--chrome-danger); }

.chrome-new-session,
.chrome-add-remote {
  display: flex;
  align-items: center;
  gap: var(--v-s8, 8px);
  min-height: 32px;
  margin-left: 14px;
  padding: var(--v-s4, 4px) var(--v-s12, 12px);
  align-self: flex-start;
  color: var(--chrome-text);
  background: var(--chrome-glass);
  border: var(--v-edge, 1px) solid var(--chrome-glass-edge);
  border-radius: var(--v-r-pill, 24px);
  cursor: pointer;
  font-size: var(--chrome-font-section);
  font-weight: var(--chrome-weight-medium);
}
.chrome-add-remote {
  margin-left: 0;
  align-self: stretch;
  justify-content: flex-start;
  color: var(--chrome-secondary);
  background: transparent;
  border-color: transparent;
}
.chrome-add-remote:hover,
.chrome-new-session:hover {
  color: var(--chrome-text);
  background: var(--chrome-glass-selected);
  border-color: var(--chrome-glass-edge);
}
.chrome-empty {
  margin: 0;
  padding: 6px var(--v-s8, 8px);
  color: var(--chrome-secondary);
  font-size: var(--chrome-font-section);
}

.chrome-tabstrip {
  display: flex;
  align-items: flex-end;
  gap: var(--v-s4, 4px);
  padding: var(--v-s8, 8px) var(--v-s8, 8px) 0;
  min-height: 34px;
  overflow-x: auto;
}
.chrome-tab {
  display: flex;
  align-items: center;
  flex: none;
  max-width: 220px;
  border: var(--v-edge, 1px) solid transparent;
  border-bottom: 0;
  border-radius: var(--v-r-tile, 8px) var(--v-r-tile, 8px) 0 0;
}
.chrome-tab[data-active='true'] {
  background: var(--chrome-selected);
  border-color: var(--chrome-divider);
}
.chrome-tab-select {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  padding: var(--v-s4, 4px) var(--v-s4, 4px) var(--v-s4, 4px) var(--v-s8, 8px);
  color: var(--chrome-secondary);
  background: transparent;
  border: 0;
  border-radius: var(--v-r-tile, 8px) 0 0 0;
  cursor: pointer;
}
.chrome-tab:not([data-active='true']) .chrome-tab-select:hover {
  color: var(--chrome-text);
  background: var(--chrome-selected);
}
.chrome-tab[data-active='true'] .chrome-tab-select { color: var(--chrome-text); }
.chrome-tab-label {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
  font-size: var(--chrome-font-section);
  line-height: var(--v-line-section, 14px);
  font-weight: var(--chrome-weight-medium);
}
.chrome-tab .chrome-icon-btn { width: 24px; height: 24px; margin-right: 2px; }
.chrome-tabstrip > .chrome-icon-btn { align-self: center; }

.chrome-workspace-toolbar {
  display: flex;
  align-items: center;
  gap: var(--v-s4, 4px);
  padding: 6px var(--v-s8, 8px);
  border-bottom: var(--v-edge, 1px) solid var(--chrome-divider);
}

.chrome-fixture {
  display: flex;
  gap: var(--v-s12, 12px);
  height: 100%;
  min-height: 320px;
  padding: var(--v-s12, 12px);
  background: var(--v-backdrop, #000000);
}
.chrome-fixture-sidebar {
  display: flex;
  flex-direction: column;
  width: 240px;
  flex: none;
  padding: var(--v-s8, 8px);
  border: var(--v-edge, 1px) solid var(--v-divider, #2b2c30);
  border-radius: var(--v-r-card, 16px);
  background: var(--v-sidebar, #0b0c11);
}
.chrome-fixture-workspace {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-width: 0;
  border: var(--v-edge, 1px) solid var(--v-divider, #2b2c30);
  border-radius: var(--v-r-card, 16px);
  overflow: hidden;
  background: var(--v-chrome, #0f1015);
}
`;

function installChromeStyle(): void {
  if (typeof document === 'undefined') return;
  if (chromeStyleInstalled) return;
  chromeStyleInstalled = true;
  if (document.getElementById(CHROME_STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = CHROME_STYLE_ID;
  style.textContent = STYLE;
  document.head.append(style);
}

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== '') node.className = className;
  return node;
}

function icon(name: ChromeIconName, size: number): SVGSVGElement {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('focusable', 'false');
  for (const data of ICONS[name]) {
    const path = document.createElementNS(ns, 'path');
    path.setAttribute('d', data);
    svg.append(path);
  }
  return svg;
}

/** A button that names itself to a screen reader and in a tooltip, as Android's `contentDescription`. */
function button(className: string, label: string): HTMLButtonElement {
  const node = element('button', className);
  node.type = 'button';
  node.setAttribute('aria-label', label);
  node.title = label;
  return node;
}

function activityMarks(activity: ActivityState | undefined): HTMLElement | null {
  if (activity === 'busy') {
    const dots = element('span', 'chrome-dots');
    dots.setAttribute('aria-hidden', 'true');
    for (let i = 0; i < 3; i += 1) dots.append(element('i'));
    return dots;
  }
  if (activity === 'waiting') {
    const dot = element('span', 'chrome-waiting');
    dot.setAttribute('aria-hidden', 'true');
    return dot;
  }
  if (activity === 'failed') {
    const dot = element('span', 'chrome-failed');
    dot.setAttribute('aria-hidden', 'true');
    return dot;
  }
  return null;
}

function chevron(): HTMLElement {
  const wrap = element('span', 'chrome-chevron');
  wrap.append(icon('chevron', 16));
  return wrap;
}

function spoken(...parts: Array<string | null | undefined>): string {
  return parts.filter((part): part is string => Boolean(part && part.trim())).join(', ');
}

function remoteLabel(row: RemoteRowModel): string {
  const state = CONNECTION_WORDS[row.state];
  const note = row.note?.trim() || null;
  const duplicateState = note !== null && note.toLowerCase() === state.toLowerCase();
  return spoken('원격', row.label, note, duplicateState ? null : state, ACTIVITY_WORDS[row.activity ?? 'idle']);
}

function sessionLabel(row: SessionRowModel): string {
  return spoken(row.label, ACTIVITY_WORDS[row.activity ?? 'idle']);
}

function sessionTabLabel(row: SessionTabRowModel): string {
  const activity = ACTIVITY_WORDS[row.activity ?? 'idle'];
  const subtitle = row.subtitle?.trim() || null;
  return spoken(
    row.label,
    subtitle,
    subtitle?.toLowerCase() === activity.toLowerCase() ? null : activity,
    row.muted ? '음소거' : null,
    row.offline ? '오프라인' : null,
  );
}

function stripTabLabel(row: TabStripItemModel): string {
  return spoken(
    row.label,
    ACTIVITY_WORDS[row.activity ?? 'idle'],
    row.muted ? '음소거' : null,
    row.offline ? '오프라인' : null,
  );
}

function toolButton(
  model: ToolbarButtonModel,
  className: string,
  onAction: ((id: string) => void) | undefined,
): HTMLButtonElement {
  const labelled = model.showLabel === true;
  const node = button(
    `${className}${labelled ? ' chrome-tool-labelled' : ''}${model.badge ? ' chrome-has-badge' : ''}`,
    model.label,
  );
  if (model.icon) node.append(icon(model.icon, labelled ? 16 : 18));
  if (model.text) {
    const glyph = element('span', 'chrome-tool-label');
    glyph.textContent = model.text;
    glyph.setAttribute('aria-hidden', 'true');
    node.append(glyph);
  }
  if (labelled && !model.text) {
    const text = element('span', 'chrome-tool-label');
    text.textContent = model.label;
    node.append(text);
  }
  node.disabled = model.disabled === true;
  if (model.pressed !== undefined) node.setAttribute('aria-pressed', String(model.pressed));
  node.addEventListener('click', () => onAction?.(model.id));
  return node;
}

function renderSidebarToolbar(
  model: ToolbarModel,
  onAction: ((id: string) => void) | undefined,
): HTMLElement | null {
  const leading = model.leading ?? [];
  const trailing = model.trailing ?? [];
  if (leading.length === 0 && trailing.length === 0) return null;
  const bar = element('div', 'chrome-sidebar-toolbar');
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', model.label ?? '사이드바 도구');
  for (const item of leading) bar.append(toolButton(item, 'chrome-icon-btn', onAction));
  bar.append(element('span', 'chrome-spacer'));
  if (trailing.length > 0) {
    const group = element('div', 'chrome-tool-group');
    for (const item of trailing) group.append(toolButton(item, 'chrome-icon-btn', onAction));
    bar.append(group);
  }
  return bar;
}

function renderDeviceRow(model: DeviceRowModel): HTMLButtonElement {
  const suffix = model.statusText ? ` · ${model.statusText}` : '';
  const address = suffix && model.line?.endsWith(suffix) ? model.line.slice(0, -suffix.length) : model.line;
  const spokeName = model.name === 'This Device' ? null : model.name;
  const row = button('chrome-device', spoken('이 기기', spokeName, address, model.statusText));
  const iconWrap = element('span', 'chrome-row-icon');
  iconWrap.append(icon(model.icon ?? 'laptop', 18));
  const text = element('span', 'chrome-device-text');
  const name = element('span', 'chrome-device-name');
  name.textContent = model.name;
  text.append(name);
  if (model.line) {
    const line = element('span', 'chrome-device-line');
    line.textContent = model.line;
    text.append(line);
  }
  row.append(iconWrap, text);
  const dot = element('span', 'chrome-dot');
  dot.dataset.state = model.state;
  dot.setAttribute('aria-hidden', 'true');
  row.append(dot);
  return row;
}

function renderSessionTab(
  remote: RemoteRowModel,
  session: SessionRowModel,
  tab: SessionTabRowModel,
  callbacks: SidebarCallbacks,
): HTMLLIElement {
  const item = element('li');
  const wrap = element('div', 'chrome-row-wrap');
  const row = button('chrome-row chrome-tab-row', sessionTabLabel(tab));
  if (tab.active) row.setAttribute('aria-current', 'true');
  const tile = element('span', 'chrome-tile');
  tile.dataset.activity = tab.activity ?? 'idle';
  tile.setAttribute('aria-hidden', 'true');
  tile.append(icon('terminal', 14));
  const text = element('span', 'chrome-row-text');
  const title = element('span', 'chrome-row-title');
  title.textContent = tab.label;
  text.append(title);
  if (tab.subtitle) {
    const note = element('span', 'chrome-row-note');
    note.textContent = tab.subtitle;
    text.append(note);
  }
  row.append(tile, text);
  const mark = activityMarks(tab.activity);
  if (mark) row.append(mark);
  if (tab.offline) {
    const offline = element('span', 'chrome-offline');
    offline.append(icon('cloud-off', 14));
    row.append(offline);
  }
  if (tab.muted) {
    const muted = element('span', 'chrome-muted');
    muted.append(icon('volume-off', 14));
    row.append(muted);
  }
  row.addEventListener('click', () => callbacks.onSelectTab?.(remote.id, session.id, tab.id));
  wrap.append(row);
  if (tab.close) {
    const close = button('chrome-icon-btn chrome-tab-close', `탭 닫기: ${tab.label}`);
    close.append(icon('close', 14));
    close.disabled = tab.closeDisabled === true;
    close.addEventListener('click', () => callbacks.onCloseTab?.(remote.id, session.id, tab.id));
    wrap.append(close);
  }
  item.append(wrap);
  return item;
}

function renderSession(
  remote: RemoteRowModel,
  session: SessionRowModel,
  callbacks: SidebarCallbacks,
): HTMLLIElement {
  const item = element('li');
  const wrap = element('div', 'chrome-row-wrap');
  const row = button('chrome-row chrome-session-row', sessionLabel(session));
  const folds = session.foldable === true;
  const expanded = session.expanded !== false;
  if (folds) row.setAttribute('aria-expanded', String(expanded));
  const text = element('span', 'chrome-row-text');
  const title = element('span', 'chrome-row-title');
  title.textContent = session.label;
  text.append(title);
  row.append(text);

  const mark = activityMarks(session.activity);
  if (mark) row.append(mark);
  if (folds) row.append(chevron());
  row.addEventListener('click', () => {
    if (folds) callbacks.onToggleSession?.(remote.id, session.id);
    else callbacks.onSelectSession?.(remote.id, session.id);
  });
  wrap.append(row);
  if (session.connected !== false) {
    const add = button('chrome-icon-btn', `새 탭: ${session.label}`);
    add.append(icon('add', 16));
    add.addEventListener('click', () => callbacks.onNewTab?.(remote.id, session.id));
    wrap.append(add);
  }
  if (session.menu !== false) {
    const menu = button('chrome-icon-btn', `세션 메뉴: ${session.label}`);
    menu.append(icon('more', 16));
    menu.addEventListener('click', () => callbacks.onSessionMenu?.(remote.id, session.id));
    wrap.append(menu);
  }
  item.append(wrap);
  if (expanded && session.tabs && session.tabs.length > 0) {
    const tabs = element('ul', 'chrome-session-tabs');
    tabs.setAttribute('aria-label', `${session.label} 탭`);
    for (const tab of session.tabs) tabs.append(renderSessionTab(remote, session, tab, callbacks));
    item.append(tabs);
  }
  return item;
}

function renderRemote(
  row: RemoteRowModel,
  callbacks: SidebarCallbacks,
): HTMLLIElement {
  const item = element('li', 'chrome-remote');
  const wrap = element('div', 'chrome-row-wrap');
  const node = button('chrome-row chrome-remote-row', remoteLabel(row));
  const folds = row.foldable === true;
  const expanded = row.expanded !== false;
  if (folds) node.setAttribute('aria-expanded', String(expanded));
  if (row.active) node.setAttribute('aria-current', 'true');
  const greyed = row.state === 'removed' || row.state === 'disconnected';
  if (greyed) node.dataset.greyed = 'true';

  const iconWrap = element('span', 'chrome-row-icon');
  if (row.active) iconWrap.dataset.accent = 'true';
  if (greyed) iconWrap.dataset.greyed = 'true';
  iconWrap.append(icon(row.icon ?? 'laptop', 18));
  const text = element('span', 'chrome-row-text');
  const title = element('span', 'chrome-row-title');
  title.textContent = row.label;
  text.append(title);
  if (row.note) {
    const note = element('span', 'chrome-row-note');
    note.textContent = row.note;
    text.append(note);
  }
  node.append(iconWrap, text);
  if (!greyed) {
    const dot = element('span', 'chrome-dot');
    dot.dataset.state = row.state;
    dot.setAttribute('aria-hidden', 'true');
    node.append(dot);
  }
  const mark = activityMarks(row.activity);
  if (mark) node.append(mark);
  if (folds) node.append(chevron());
  node.addEventListener('click', () => {
    if (folds) callbacks.onToggleRemote?.(row.id);
    else callbacks.onSelectRemote?.(row.id);
  });
  wrap.append(node);
  if (row.menu !== false) {
    const menu = button('chrome-icon-btn', `원격 메뉴: ${row.label}`);
    menu.append(icon('more', 16));
    menu.addEventListener('click', () => callbacks.onRemoteMenu?.(row.id));
    wrap.append(menu);
  }
  item.append(wrap);

  if (expanded && row.sessions && row.sessions.length > 0) {
    const sessions = element('ul', 'chrome-sessions');
    sessions.setAttribute('aria-label', `${row.label} 세션`);
    for (const session of row.sessions) sessions.append(renderSession(row, session, callbacks));
    item.append(sessions);
  } else if (expanded && row.canNewSession) {
    const add = button('chrome-new-session', `새 세션: ${row.label}`);
    const glyph = element('span', 'chrome-row-icon');
    glyph.append(icon('add', 16));
    const label = element('span');
    label.textContent = '새 세션';
    add.append(glyph, label);
    add.addEventListener('click', () => callbacks.onNewSession?.(row.id));
    item.append(add);
  }
  return item;
}

/**
 * The sidebar as Android's `Sidebar` lays it out: the app toolbar, This Device, one block per
 * remote, and `+ 원격 추가` at the foot. Every row and control is a real button; folds are
 * `aria-expanded`, the active remote is `aria-current`, and toggles are `aria-pressed`.
 */
export function renderSidebar(model: SidebarModel, callbacks: SidebarCallbacks = {}): HTMLElement {
  installChromeStyle();
  const root = element('div', 'chrome-sidebar');
  root.setAttribute('role', 'complementary');
  root.setAttribute('aria-label', '사이드바');

  if (model.toolbar) {
    const toolbar = renderSidebarToolbar(model.toolbar, (id) => {
      switch (id) {
        case 'toggle-sidebar':
          callbacks.onToggleSidebar?.();
          return;
        case 'toggle-dock':
          callbacks.onToggleDock?.();
          return;
        case 'activity':
          callbacks.onToggleActivity?.();
          return;
        case 'palette':
          callbacks.onOpenPalette?.();
          return;
        case 'settings':
          callbacks.onOpenSettings?.();
          return;
        default:
          callbacks.onToolbarAction?.(id);
      }
    });
    if (toolbar) root.append(toolbar);
  }

  if (model.device) {
    const device = renderDeviceRow(model.device);
    device.addEventListener('click', () => callbacks.onOpenDevice?.());
    root.append(device);
  }

  const remotes = element('ul', 'chrome-remotes');
  remotes.setAttribute('aria-label', '원격');
  if (model.remotes.length === 0) {
    const empty = element('li');
    const note = element('p', 'chrome-empty');
    note.textContent = model.emptyText ?? '저장된 원격이 없습니다';
    empty.append(note);
    remotes.append(empty);
  }
  for (const remote of model.remotes) remotes.append(renderRemote(remote, callbacks));
  root.append(remotes);

  if (model.addRemote !== false) {
    const add = button('chrome-add-remote', '원격 추가');
    const glyph = element('span', 'chrome-row-icon');
    glyph.append(icon('add', 16));
    const label = element('span');
    label.textContent = '원격 추가';
    add.append(glyph, label);
    add.addEventListener('click', () => callbacks.onAddRemote?.());
    root.append(add);
  }
  return root;
}

/**
 * The window tab strip: `role="tablist"` with one `role="tab"` per window, the active window's
 * pill and accent label, its mark (busy dots, waiting or failed dot, offline and muted glyphs), and
 * a close button beside the tab button (not inside it, so each is a real control).
 */
export function renderTabStrip(
  model: TabStripModel,
  callbacks: TabStripCallbacks = {},
): HTMLElement {
  installChromeStyle();
  const root = element('div', 'chrome-tabstrip');
  root.setAttribute('role', 'tablist');
  root.setAttribute('aria-label', '탭');

  for (const tab of model.tabs) {
    const item = element('div', 'chrome-tab');
    item.setAttribute('role', 'presentation');
    if (tab.active) item.dataset.active = 'true';

    const select = button('chrome-tab-select', stripTabLabel(tab));
    select.setAttribute('role', 'tab');
    select.setAttribute('aria-selected', String(tab.active === true));
    const tile = element('span', 'chrome-tile');
    tile.dataset.activity = tab.activity ?? 'idle';
    tile.setAttribute('aria-hidden', 'true');
    tile.append(icon('terminal', 14));
    const label = element('span', 'chrome-tab-label');
    label.textContent = tab.label;
    select.append(tile, label);
    const mark = activityMarks(tab.activity);
    if (mark) select.append(mark);
    if (tab.offline) {
      const offline = element('span', 'chrome-offline');
      offline.append(icon('cloud-off', 14));
      select.append(offline);
    }
    if (tab.muted) {
      const muted = element('span', 'chrome-muted');
      muted.append(icon('volume-off', 14));
      select.append(muted);
    }
    select.addEventListener('click', () => callbacks.onSelect?.(tab.id));
    item.append(select);

    if (tab.closable !== false) {
      const close = button('chrome-icon-btn chrome-tab-close', `탭 닫기: ${tab.label}`);
      close.append(icon('close', 14));
      close.disabled = tab.closeDisabled === true;
      close.addEventListener('click', () => callbacks.onClose?.(tab.id));
      item.append(close);
    }
    root.append(item);
  }

  if (model.canAdd) {
    const add = button('chrome-icon-btn', '새 탭');
    add.append(icon('add', 16));
    add.addEventListener('click', () => callbacks.onAdd?.());
    root.append(add);
  }
  return root;
}

/**
 * The pane toolbar: icon buttons (Android `GlassIconButton`) with an accessible name and a
 * tooltip, optional visible labels, toggle state and disabled controls; `leading` sits at the
 * start, `trailing` at the end.
 */
export function renderToolbar(
  model: ToolbarModel,
  callbacks: ToolbarCallbacks = {},
): HTMLElement {
  installChromeStyle();
  const root = element('div', 'chrome-workspace-toolbar');
  root.setAttribute('role', 'toolbar');
  root.setAttribute('aria-label', model.label ?? '패널 도구');
  for (const item of model.leading ?? []) root.append(toolButton(item, 'chrome-tool', callbacks.onAction));
  root.append(element('span', 'chrome-spacer'));
  for (const item of model.trailing ?? []) root.append(toolButton(item, 'chrome-tool', callbacks.onAction));
  return root;
}

/** A connected remote of the sample: two sessions, one working tab and its X. */
export const SIDEBAR_FIXTURE: SidebarModel = {
  toolbar: {
    label: '사이드바 도구',
    leading: [{ id: 'toggle-sidebar', label: '사이드바 토글', icon: 'sidebar' }],
    trailing: [
      { id: 'activity', label: '활동 보기', icon: 'eye', pressed: false, badge: true },
      { id: 'palette', label: '커맨드 팔레트', icon: 'code' },
      { id: 'settings', label: '설정', icon: 'settings', badge: true },
    ],
  },
  device: {
    name: 'This Device',
    line: '100.101.2.3 · Running',
    state: 'connected',
    statusText: 'Running',
  },
  remotes: [
    {
      id: 'remote-1',
      label: '개발 노트북',
      state: 'connected',
      active: true,
      foldable: true,
      expanded: true,
      sessions: [
        {
          id: 'session-1',
          label: 'dotfiles',
          foldable: true,
          expanded: true,
          activity: 'busy',
          connected: true,
          tabs: [
            {
              id: 'tab-1',
              label: 'zsh',
              subtitle: '작업 중',
              active: true,
              activity: 'busy',
              close: true,
            },
            {
              id: 'tab-2',
              label: 'nvim',
              subtitle: '15분 전',
              muted: true,
            },
            {
              id: 'tab-3',
              label: '빌드',
              subtitle: '응답 대기 중',
              activity: 'waiting',
            },
          ],
        },
        {
          id: 'session-2',
          label: 'server',
          foldable: true,
          expanded: false,
          connected: true,
        },
      ],
    },
    {
      id: 'remote-2',
      label: '빌드 서버',
      state: 'error',
      note: '연결 오류',
      foldable: true,
      expanded: false,
    },
    {
      id: 'remote-3',
      label: '출장 노트북',
      state: 'disconnected',
      note: '연결 해제됨',
    },
  ],
  addRemote: true,
};

/** The sample strip: the shown window working, another waiting, one muted and one offline. */
export const TAB_STRIP_FIXTURE: TabStripModel = {
  tabs: [
    { id: 'window-1', label: 'dotfiles', active: true, activity: 'busy' },
    { id: 'window-2', label: 'server', activity: 'waiting' },
    { id: 'window-3', label: '로그', muted: true },
    { id: 'window-4', label: '빌드', offline: true },
  ],
  canAdd: true,
};

/** The sample toolbar: two splits greyed while no pane is focused, the rest ready. */
export const TOOLBAR_FIXTURE: ToolbarModel = {
  label: '패널 도구',
  leading: [
    { id: 'new-tab', label: '새 탭', icon: 'add' },
    { id: 'split-h', label: '좌우 분할', icon: 'split-h', disabled: true },
    { id: 'split-v', label: '상하 분할', icon: 'split-v', disabled: true },
    { id: 'close-pane', label: '패널 닫기', icon: 'close', disabled: true },
    { id: 'copy-mode', label: '복사 모드', icon: 'copy', pressed: false },
  ],
  trailing: [
    { id: 'font-down', label: '글자 작게', text: '가-' },
    { id: 'font-up', label: '글자 크게', text: '가+' },
  ],
};

/**
 * All three pieces with the sample data, in the shell's layout, for a standalone page:
 * `document.body.append(renderChromeFixture())`. Buttons render without callbacks, so the sample
 * is inert; pass callbacks to the individual renderers for a working screen.
 */
export function renderChromeFixture(): HTMLElement {
  installChromeStyle();
  const fixture = element('div', 'chrome-fixture');
  const sidebar = element('div', 'chrome-fixture-sidebar');
  sidebar.append(renderSidebar(SIDEBAR_FIXTURE));
  const workspace = element('div', 'chrome-fixture-workspace');
  workspace.append(renderTabStrip(TAB_STRIP_FIXTURE), renderToolbar(TOOLBAR_FIXTURE));
  fixture.append(sidebar, workspace);
  return fixture;
}
