//! Web Notifications for pane activity: permission, per-pane rules/mute/read state in the
//! settings store, deduplication, and the click→focus hand-off.
//!
//! Background limits (parity row 38, documented for the settings screen):
//! - Notifications exist only while this tab is alive. Closing it ends the Rex connection, so
//!   nothing can alert afterwards; a closed page cannot notify.
//! - A hidden tab keeps running only as far as the browser allows it. Chrome throttles timers
//!   in the background (about once a minute) and may freeze a tab in the back/forward cache, so
//!   a report can arrive late or not at all.
//! - `window.focus()` on a notification click can be ignored: browsers raise a tab only for a
//!   user interaction, and the notification click is the interaction that grants it. Where
//!   raising is refused the page still focuses the pane through `onFocus`.
//! - Permission: `Notification` is missing on insecure origins, and Chrome for Android refuses
//!   the page-scope constructor (it needs a service worker registration). Requesting needs a
//!   user gesture; a denial is final for the origin until the person changes the site setting,
//!   so `requestPermission()` never re-prompts after a denial.
//! - Storage: private windows may refuse `localStorage`; rules then live in memory for the
//!   session.
//!
//! The `notifications.rules` field of `velo-web:settings`, schema version 1:
//! ```json
//! {
//!   "version": 1,
//!   "panes": {
//!     "session/window/block": {
//!       "muted": false,
//!       "kinds": { "blocked": true, "done": true, "error": true, "working": false, "terminal": false },
//!       "unread": false
//!     }
//!   }
//! }
//! ```
//! A missing `kinds` entry takes the default; unknown keys, a foreign version and unreadable
//! JSON reset the state instead of throwing.

import { LEGACY_KEYS, bindSettingsStorage } from './settings-store';

export const NOTIFY_STORAGE_KEY = LEGACY_KEYS.notifications;
const STORAGE_VERSION = 1;

export const ALERT_KINDS = ['blocked', 'done', 'error', 'working', 'terminal'] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
export type AlertKinds = Record<AlertKind, boolean>;

/** What posts when a pane has no saved rule: needs-response, completion and failure do;
 *  work started and program notifications are opt-in, as Velo's notifications settings are. */
export const DEFAULT_ALERT_KINDS: AlertKinds = {
  blocked: true,
  done: true,
  error: true,
  working: false,
  terminal: false,
};

export const ALERT_KIND_LABELS: Record<AlertKind, string> = {
  blocked: '응답 필요',
  done: '작업 완료',
  error: '작업 실패',
  working: '작업 시작',
  terminal: '터미널 알림',
};

export type NotificationAccess = 'granted' | 'denied' | 'default' | 'unsupported';

/** A pane's saved notification state, as `paneState()` hands it out. */
export interface PaneNotifyState {
  /** Every kind is silent for the pane; unread marks still accumulate. */
  muted: boolean;
  kinds: AlertKinds;
  /** An activity the person has not looked at yet; cleared by `markRead`/a visit. */
  unread: boolean;
}

/** The slice of `Storage` the center uses; `null` keeps everything in memory. */
export interface NotificationStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** One pane activity worth telling the person about. */
export interface Alert {
  /** Pane key `session/window/block`, the key the workspace focuses the pane by. */
  pane: string;
  kind: AlertKind;
  /** Title; the kind's Korean label when absent. */
  title?: string;
  body?: string;
  /** The report's id: the same id never posts twice for the same pane and kind. */
  report?: string;
}

export interface NotifyOptions {
  /** Where a notification click moves the UI; the notification is closed first. */
  onFocus?: (pane: string) => void;
  /** The pane the person looks at while the page is visible; null when none is focused. */
  activePane?: () => string | null;
  /** Persistence; defaults to the shared settings store, `null` keeps rules in memory. */
  storage?: NotificationStorage | null;
  /** Identical text met again within this window does not post; default 30 s. */
  dedupeMs?: number;
  /** One kind posts at most once per pane within this window; default 5 s. */
  minIntervalMs?: number;
  /** Clock, replaced in tests. */
  now?: () => number;
}

interface OpenNote {
  pane: string;
  kind: AlertKind;
  note: Notification;
}

interface RecentPost {
  at: number;
  fingerprint: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

/** The rule envelope's field in the shared settings store; memory when storage is unavailable. */
function defaultStorage(): NotificationStorage | null {
  return bindSettingsStorage([
    { key: NOTIFY_STORAGE_KEY, section: 'notifications', field: 'rules' },
  ]);
}

function noteKey(pane: string, kind: AlertKind): string {
  return `${pane}\u0000${kind}`;
}

function normalizePane(value: unknown): PaneNotifyState {
  const record = isRecord(value) ? value : {};
  const kinds: AlertKinds = { ...DEFAULT_ALERT_KINDS };
  if (isRecord(record.kinds)) {
    for (const kind of ALERT_KINDS) {
      const flag = record.kinds[kind];
      if (typeof flag === 'boolean') kinds[kind] = flag;
    }
  }
  return { muted: record.muted === true, kinds, unread: record.unread === true };
}

/**
 * Permission state for the settings screen: `unsupported` means this origin/browser has no
 * page-scope Web Notifications at all, and `denied` means the person must change the site
 * setting themselves before anything posts.
 */
export function permissionHint(access: NotificationAccess): string {
  switch (access) {
    case 'granted':
      return '알림이 켜져 있습니다.';
    case 'denied':
      return '브라우저가 알림을 차단했습니다. 주소창의 사이트 설정에서 알림을 허용한 뒤 새로고침하세요.';
    case 'unsupported':
      return '이 브라우저·주소에서는 알림을 쓸 수 없습니다. HTTPS 주소로 열거나 데스크톱 브라우저를 쓰세요.';
    default:
      return '알림을 허용하면 다른 창에 있을 때 작업 완료를 알려드립니다.';
  }
}

/**
 * The notification center of one page: what may post, what it told the person, and where a
 * click goes. A pane's rule, mute and read mark persist in the settings store; dedupe state is
 * for the session, because a new page has its own notifications.
 */
export class NotificationCenter {
  private readonly panes = new Map<string, PaneNotifyState>();
  private readonly open = new Map<string, OpenNote>();
  private readonly recent = new Map<string, RecentPost>();
  private readonly lastReport = new Map<string, string>();
  private readonly storage: NotificationStorage | null;

  constructor(private readonly options: NotifyOptions = {}) {
    this.storage = options.storage === undefined ? defaultStorage() : options.storage;
    this.load();
  }

  // -- Permission -------------------------------------------------------------------------

  permission(): NotificationAccess {
    if (typeof Notification === 'undefined') return 'unsupported';
    return Notification.permission;
  }

  /**
   * Ask for permission. Must run from a user gesture (a settings button), otherwise browsers
   * ignore the call. A `denied` or `unsupported` state is returned untouched: asking again
   * without a new gesture does nothing, and some browsers throw.
   */
  async requestPermission(): Promise<NotificationAccess> {
    const current = this.permission();
    if (current !== 'default') return current;
    try {
      return await Notification.requestPermission();
    } catch {
      return this.permission();
    }
  }

  // -- Pane rules, mute and read state ----------------------------------------------------

  /** A copy of the pane's state; missing panes resolve to the defaults. */
  paneState(pane: string): PaneNotifyState {
    const stored = this.panes.get(pane);
    if (!stored) return { muted: false, kinds: { ...DEFAULT_ALERT_KINDS }, unread: false };
    return { muted: stored.muted, kinds: { ...stored.kinds }, unread: stored.unread };
  }

  isMuted(pane: string): boolean {
    return this.panes.get(pane)?.muted === true;
  }

  /** Mute silences every kind for the pane and closes what is already posted for it. */
  setMuted(pane: string, muted: boolean): void {
    const state = this.ensure(pane);
    if (state.muted === muted) return;
    state.muted = muted;
    if (muted) this.closePane(pane);
    this.save();
  }

  /** Turns one kind on or off for the pane; turning it off closes its posted notification. */
  setKindEnabled(pane: string, kind: AlertKind, enabled: boolean): void {
    const state = this.ensure(pane);
    if (state.kinds[kind] === enabled) return;
    state.kinds[kind] = enabled;
    if (!enabled) this.close(pane, kind);
    this.save();
  }

  isUnread(pane: string): boolean {
    return this.panes.get(pane)?.unread === true;
  }

  /** The person visited the pane: its unread mark goes away. */
  markRead(pane: string): void {
    const state = this.panes.get(pane);
    if (!state || !state.unread) return;
    state.unread = false;
    this.save();
  }

  /** Marks a pane unread by hand, as Velo's pane menu does. */
  markUnread(pane: string): void {
    const state = this.ensure(pane);
    if (state.unread) return;
    state.unread = true;
    this.save();
  }

  unreadPanes(): string[] {
    const panes: string[] = [];
    for (const [pane, state] of this.panes) if (state.unread) panes.push(pane);
    return panes;
  }

  // -- Alerts -----------------------------------------------------------------------------

  /**
   * Tell the person about `alert`. Returns true when a notification was posted; false when the
   * pane is on screen, the kind or pane is silenced, permission is not granted, or the report
   * duplicates one already shown. Every accepted report marks the pane unread, whether or not
   * its notification posts.
   *
   * Anti-spam: one notification per pane and kind (the tag replaces it in place), the same
   * report id never posts twice, the same text is not reposted within `dedupeMs`, and a kind
   * posts at most once per pane per `minIntervalMs`. A tagged replacement does not re-alert
   * (silent by default, no `renotify`), so a noisy program cannot stack banners.
   */
  notify(alert: Alert): boolean {
    const pane = alert.pane;
    if (pane === '') return false;

    if (this.onScreen(pane)) {
      // Looking at the pane is reading it; no alert and no badge for what is on screen.
      this.markRead(pane);
      return false;
    }

    const state = this.ensure(pane);
    state.unread = true;
    if (state.muted || !state.kinds[alert.kind] || this.permission() !== 'granted') {
      this.save();
      return false;
    }

    const title = alert.title?.trim() || ALERT_KIND_LABELS[alert.kind];
    const body = alert.body?.trim();
    const report = alert.report?.trim();
    const key = noteKey(pane, alert.kind);
    const now = this.clock();
    const fingerprint = report ? `id:${report}` : `${title}\u0000${body ?? ''}`;
    const previous = this.recent.get(key);
    const dedupeMs = this.options.dedupeMs ?? 30_000;
    const minIntervalMs = this.options.minIntervalMs ?? 5_000;
    if (report !== undefined && this.lastReport.get(key) === report) {
      this.save();
      return false;
    }
    if (previous) {
      if (!report && previous.fingerprint === fingerprint && now - previous.at < dedupeMs) {
        this.save();
        return false;
      }
      if (now - previous.at < minIntervalMs) {
        this.save();
        return false;
      }
    }

    this.close(pane, alert.kind);
    let note: Notification;
    try {
      note = new Notification(title, {
        body,
        tag: `velo-web:pane:${pane}:${alert.kind}`,
        requireInteraction: alert.kind === 'blocked',
        data: { pane, kind: alert.kind, report: report ?? null },
      });
    } catch {
      // Chrome for Android has no page-scope notification (it needs a service worker), and a
      // platform may refuse the constructor; the unread mark still reaches the activity list.
      this.save();
      return false;
    }

    this.open.set(key, { pane, kind: alert.kind, note });
    note.onclick = () => this.activate(pane, alert.kind);
    note.onclose = () => {
      const current = this.open.get(key);
      if (current?.note === note) this.open.delete(key);
    };
    this.recent.set(key, { at: now, fingerprint });
    if (report !== undefined) this.lastReport.set(key, report);
    this.save();
    return true;
  }

  /** Close what is posted for `pane` (all panes when absent), keeping read state. */
  clear(pane?: string): void {
    for (const [key, entry] of [...this.open]) {
      if (pane !== undefined && entry.pane !== pane) continue;
      this.open.delete(key);
      this.closeEntry(entry);
    }
  }

  /** A pane went away: drop its rules, read mark and dedupe history, and close its notes. */
  forget(pane: string): void {
    this.closePane(pane);
    for (const kind of ALERT_KINDS) {
      const key = noteKey(pane, kind);
      this.recent.delete(key);
      this.lastReport.delete(key);
    }
    if (this.panes.delete(pane)) this.save();
  }

  // -- Internals --------------------------------------------------------------------------

  private clock(): number {
    return this.options.now ? this.options.now() : Date.now();
  }

  /** True when the person is looking at this page and at `pane` in it. */
  private onScreen(pane: string): boolean {
    if (typeof document === 'undefined') return false;
    if (document.visibilityState !== 'visible') return false;
    if (typeof document.hasFocus === 'function' && !document.hasFocus()) return false;
    return this.options.activePane?.() === pane;
  }

  private activate(pane: string, kind: AlertKind): void {
    this.close(pane, kind);
    this.markRead(pane);
    try {
      window.focus();
    } catch {
      // Raising the tab is the browser's call; the pane still gets focus inside the page.
    }
    this.options.onFocus?.(pane);
  }

  private ensure(pane: string): PaneNotifyState {
    let state = this.panes.get(pane);
    if (!state) {
      state = { muted: false, kinds: { ...DEFAULT_ALERT_KINDS }, unread: false };
      this.panes.set(pane, state);
    }
    return state;
  }

  private close(pane: string, kind: AlertKind): void {
    const key = noteKey(pane, kind);
    const entry = this.open.get(key);
    if (!entry) return;
    this.open.delete(key);
    this.closeEntry(entry);
  }

  private closePane(pane: string): void {
    for (const [key, entry] of [...this.open]) {
      if (entry.pane !== pane) continue;
      this.open.delete(key);
      this.closeEntry(entry);
    }
  }

  private closeEntry(entry: OpenNote): void {
    try {
      entry.note.close();
    } catch {
      // The platform already dismissed it.
    }
  }

  private load(): void {
    const root = this.readRoot();
    if (!root) return;
    for (const [pane, value] of Object.entries(root)) this.panes.set(pane, normalizePane(value));
  }

  private readRoot(): Record<string, unknown> | null {
    if (this.storage === null) return null;
    let raw: string | null;
    try {
      raw = this.storage.getItem(NOTIFY_STORAGE_KEY);
    } catch {
      return null;
    }
    if (raw === null) return null;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (!isRecord(parsed) || parsed.version !== STORAGE_VERSION || !isRecord(parsed.panes)) return null;
      return parsed.panes;
    } catch {
      return null;
    }
  }

  private save(): void {
    if (this.storage === null) return;
    const panes: Record<string, PaneNotifyState> = {};
    for (const [pane, state] of this.panes) {
      const plain =
        !state.unread && state.kinds.blocked === DEFAULT_ALERT_KINDS.blocked &&
        state.kinds.done === DEFAULT_ALERT_KINDS.done && state.kinds.error === DEFAULT_ALERT_KINDS.error &&
        state.kinds.working === DEFAULT_ALERT_KINDS.working && state.kinds.terminal === DEFAULT_ALERT_KINDS.terminal;
      // A pane equal to the defaults re-resolves from DEFAULT_ALERT_KINDS on the next load,
      // so only what the person changed is written.
      if (state.muted || !plain) panes[pane] = state;
    }
    try {
      this.storage.setItem(NOTIFY_STORAGE_KEY, JSON.stringify({ version: STORAGE_VERSION, panes }));
    } catch {
      // Private mode or a full quota: the rules hold for this session only.
    }
  }
}
