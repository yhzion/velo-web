//! What every surface says to assistive technology: the landmark and role names of the sidebar,
//! tabs, toolbar, panes, key bar and status strips; the words a screen reader hears for a pane,
//! a tab, a key and a status; two live regions; F6 zone movement; and the one focus ring every
//! surface draws. The rules are written down in docs/a11y.md and can be run against a live page
//! with {@link checkDomContract}. Nothing here depends on axe, and nothing here renders the app.

/** A region F6 moves between, in the page's traversal order (sidebar → tabs → toolbar → panes → key bar). */
export type A11yZone = 'sidebar' | 'tabs' | 'toolbar' | 'panes' | 'keybar';

export interface ZoneSpec {
  readonly zone: A11yZone;
  /** What a screen reader hears for the region. */
  readonly label: string;
  /** The element that carries it; the first match wins. */
  readonly selector: string;
}

/** The regions, in the order Tab and F6 visit them; the key bar is inside a pane and comes last. */
export const ZONE_ORDER: readonly A11yZone[] = ['sidebar', 'tabs', 'toolbar', 'panes', 'keybar'];

export const ZONES: readonly ZoneSpec[] = [
  { zone: 'sidebar', label: '사이드바', selector: '#sidebar' },
  { zone: 'tabs', label: '탭', selector: '#tabs' },
  { zone: 'toolbar', label: '패널 도구', selector: '#toolbar' },
  { zone: 'panes', label: '패널', selector: '#panes' },
  { zone: 'keybar', label: '키 바', selector: '.velo-keybar' },
];

/** The names {@link markLandmarks} writes. Product copy is Korean; identifiers stay English. */
export const A11Y_LABELS = {
  sidebar: '사이드바',
  sessions: '세션 목록',
  tabs: '탭',
  toolbar: '패널 도구',
  panes: '패널',
  keybar: '키 바',
  terminalInput: '터미널 입력',
  terminalScreen: '터미널 화면',
  paneMenu: '패널 메뉴',
} as const;

/** The style element {@link installA11yStyles} owns. */
export const A11Y_STYLE_ID = 'velo-a11y-style';
/** The class a visually hidden live region or text carries. */
export const SR_ONLY_CLASS = 'velo-a11y-sr';

/** The keyboard ring: 2 px (the pane edge and a field's ring) in the accent, 2 px outside the box. */
export const FOCUS_RING = {
  color: 'var(--velo-focus-ring, var(--accent, #58c4dc))',
  width: '2px',
  offset: '2px',
} as const;

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'summary',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

const STYLE_TEXT = `
:root {
  --velo-focus-ring: var(--accent, #58c4dc);
  --velo-focus-ring-width: ${FOCUS_RING.width};
  --velo-focus-ring-offset: ${FOCUS_RING.offset};
}
.${SR_ONLY_CLASS} {
  position: absolute;
  top: 0;
  left: 0;
  width: 1px;
  height: 1px;
  margin: -1px;
  padding: 0;
  border: 0;
  overflow: hidden;
  clip: rect(0 0 0 0);
  clip-path: inset(50%);
  white-space: nowrap;
}
button:focus-visible,
input:focus-visible,
select:focus-visible,
textarea:focus-visible,
summary:focus-visible,
a[href]:focus-visible,
[tabindex]:focus-visible {
  outline: var(--velo-focus-ring-width, ${FOCUS_RING.width}) solid
    var(--velo-focus-ring, var(--accent, #58c4dc));
  outline-offset: var(--velo-focus-ring-offset, ${FOCUS_RING.offset});
}
/* A key cap focuses with the baseline's 1 dp accent outline (Components.kt key cap). */
[data-velo-focus-kind='key']:focus-visible {
  outline-width: 1px;
}
/* A focused pane's canvas fills a card that clips its children, so its ring is drawn inside. */
.pane-canvas:focus-visible {
  outline-offset: -2px;
}
/* The session list scrolls on both axes, which clips a ring drawn 2 px outside a row. */
#sessions button:focus-visible {
  outline-offset: -2px;
}
/* A zone root that takes focus itself draws its ring inside its own bounds. */
[data-velo-zone]:focus-visible {
  outline-offset: -2px;
  border-radius: 6px;
}
`;

/** Installs the sr-only class and the focus ring once; returns the style element either way. */
export function installA11yStyles(doc: Document = document): HTMLStyleElement {
  const existing = doc.getElementById(A11Y_STYLE_ID);
  if (existing instanceof HTMLStyleElement) return existing;
  const style = doc.createElement('style');
  style.id = A11Y_STYLE_ID;
  style.textContent = STYLE_TEXT;
  (doc.head ?? doc.documentElement).append(style);
  return style;
}

/** Every element inside `root` that can take keyboard focus and is not hidden or inert. */
export function focusableWithin(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((element) => {
    if (element.hasAttribute('disabled') || element.getAttribute('aria-disabled') === 'true') return false;
    if (element.hidden || element.closest('[hidden]')) return false;
    if (element.closest('[inert]')) return false;
    return true;
  });
}

/** The region `target` sits in, or null when it is outside every region. */
export function zoneOf(target: EventTarget | null, root: ParentNode = document): A11yZone | null {
  const node = target as Node | null;
  if (!node || node.nodeType !== 1) return null;
  const element = node as Element;
  for (const spec of ZONES) {
    for (const candidate of root.querySelectorAll<HTMLElement>(spec.selector)) {
      if (candidate.contains(element)) return spec.zone;
    }
  }
  return null;
}

/** The next region in Tab order, wrapping at either end; `null` means "no region had focus". */
export function nextZone(current: A11yZone | null, backward = false): A11yZone {
  const index = current === null ? -1 : ZONE_ORDER.indexOf(current);
  const count = ZONE_ORDER.length;
  if (backward) return ZONE_ORDER[(index <= 0 ? count : index) - 1] as A11yZone;
  return ZONE_ORDER[index >= count - 1 ? 0 : index + 1] as A11yZone;
}

/** Where a region first takes focus: the focused pane of the panes region, else its first focusable, else its root. */
function zoneFocusTarget(root: HTMLElement, zone: A11yZone): HTMLElement {
  if (zone === 'panes') {
    const current = root.querySelector<HTMLElement>('[aria-current="true"]');
    const inside = current ? focusableWithin(current)[0] : undefined;
    if (inside) return inside;
  }
  return focusableWithin(root)[0] ?? root;
}

/** Moves focus into `zone`; false when the page has no such region. */
export function focusZone(doc: Document, zone: A11yZone, options: { preventScroll?: boolean } = {}): boolean {
  const spec = ZONES.find((candidate) => candidate.zone === zone);
  const root = spec ? doc.querySelector<HTMLElement>(spec.selector) : null;
  if (!root) return false;
  const target = zoneFocusTarget(root, zone);
  if (target === root && root.tabIndex < 0) root.tabIndex = -1;
  target.focus({ preventScroll: options.preventScroll === true });
  return true;
}

export interface ZoneNavigationOptions {
  /** The document to bind; the ambient one unless given. */
  readonly document?: Document;
  /** F6/Shift+F6 (the default) or off, for a page that binds region movement elsewhere. */
  readonly shortcut?: 'f6' | 'none';
  /** Return true to keep F6 for the target, such as a terminal that handles it itself. */
  readonly skip?: (event: KeyboardEvent) => boolean;
  /** Called after focus moved, e.g. to announce the region on a screen reader that needs it. */
  readonly onMove?: (zone: A11yZone, element: HTMLElement) => void;
}

/**
 * Binds F6 to move focus to the next region and Shift+F6 to the previous one. The listener captures,
 * so a terminal's hidden input does not swallow it; `shortcut: 'none'` leaves the key alone.
 * Returns a disposer.
 */
export function installZoneNavigation(options: ZoneNavigationOptions = {}): () => void {
  const doc = options.document ?? document;
  if ((options.shortcut ?? 'f6') === 'none') return () => undefined;
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.key !== 'F6') return;
    if (event.ctrlKey || event.altKey || event.metaKey) return;
    if (options.skip?.(event) === true) return;
    const from = zoneOf(event.target, doc) ?? zoneOf(doc.activeElement, doc);
    const zone = nextZone(from, event.shiftKey);
    event.preventDefault();
    if (!focusZone(doc, zone)) return;
    const active = doc.activeElement;
    if (active instanceof HTMLElement) options.onMove?.(zone, active);
  };
  doc.addEventListener('keydown', onKeyDown, true);
  return () => doc.removeEventListener('keydown', onKeyDown, true);
}

/** The words a screen reader hears for a pane: "패널 1", its title, and whether it takes the keys. */
export function paneLabel(index: number, title?: string | null, focused = false): string {
  const name = title?.trim();
  return `패널 ${index}${name ? `, ${name}` : ''}${focused ? ', 입력 대상' : ''}`;
}

/** The words for a pane's problem line: Android says "Error: …" once, never twice. */
export function problemSpeech(problem: string): string {
  const text = problem.trim();
  return /^(오류|Error):/.test(text) ? text : `오류: ${text}`;
}

/** A tab's name: its title, else its id, else the generic word; the tab role itself says "tab". */
export function tabName(label?: string | null, fallbackId?: string | null): string {
  return label?.trim() || fallbackId?.trim() || '탭';
}

/** The words for the scroll badge: how far below the viewport starts. */
export function scrollBadgeSpeech(rowsBehind: number): string {
  return rowsBehind > 0 ? `맨 아래로, ${rowsBehind}줄 위` : '맨 아래로';
}

/** What is announced when copy mode turns on or off (the hint's words, without the glyphs). */
export function copyModeSpeech(active: boolean): string {
  return active
    ? '복사 모드, 방향키로 이동, Shift로 확장, Ctrl+A 전체, Ctrl+C 복사, Escape 종료'
    : '복사 모드 종료';
}

/** Full-word names for the key bar, as Velo for Android speaks them (KeyBar.kt spokenKeyName). */
export const KEY_SPOKEN_NAMES: Readonly<Record<string, string>> = {
  Ctrl: '컨트롤',
  Alt: '알트',
  Shift: '시프트',
  Esc: '이스케이프',
  Tab: '탭',
  BackTab: '시프트 탭',
  Enter: '엔터',
  Space: '스페이스',
  Backspace: '백스페이스',
  Delete: '삭제',
  Home: '홈',
  End: '끝',
  PgUp: '페이지 업',
  PgDn: '페이지 다운',
  Left: '왼쪽 화살표',
  Up: '위쪽 화살표',
  Down: '아래쪽 화살표',
  Right: '오른쪽 화살표',
  Arrows: '화살표 스틱',
  Paste: '붙여넣기',
  Macros: '매크로 편집',
  '-': '마이너스',
  '|': '파이프',
  '/': '슬래시',
  '~': '틸드',
  $: '달러 기호',
  '&': '앰퍼샌드',
  '>': '보다 큼',
};

/** The spoken name of one key: the full-word map, else the key itself (a function key stays "F3"). */
export function spokenKeyName(key: string): string {
  return KEY_SPOKEN_NAMES[key] ?? key;
}

export type KeyModifierState = 'idle' | 'armed' | 'locked';

/** A modifier key's label with its tap state: "컨트롤", "컨트롤 대기", "컨트롤 잠금". */
export function modifierSpeech(name: string, state: KeyModifierState): string {
  if (state === 'locked') return `${name} 잠금`;
  if (state === 'armed') return `${name} 대기`;
  return name;
}

export interface TabA11yItem {
  readonly element: HTMLElement;
  /** A document-unique id for this tab; the caller owns it so re-renders keep it stable. */
  readonly id: string;
  /** The tab's accessible name (see {@link tabName}). */
  readonly label: string;
  readonly selected: boolean;
  /** The id of what the tab shows, when there is one panel for the active tab. */
  readonly controls?: string;
}

export type TabOrientation = 'horizontal' | 'vertical';

/**
 * Writes the tablist contract: the list is a labelled tablist, every tab is a `tab` in a roving
 * tabindex (the selected one, else the first, is 0; the rest −1), and `aria-selected` and
 * `aria-controls` follow the state. Call it after every render, before focus is placed.
 */
export function applyTablist(
  tablist: HTMLElement,
  items: readonly TabA11yItem[],
  options: { orientation?: TabOrientation; label?: string } = {},
): void {
  tablist.setAttribute('role', 'tablist');
  tablist.setAttribute('aria-orientation', options.orientation ?? 'horizontal');
  if (!tablist.hasAttribute('aria-label') && !tablist.hasAttribute('aria-labelledby')) {
    tablist.setAttribute('aria-label', options.label ?? A11Y_LABELS.tabs);
  }
  const active = items.findIndex((item) => item.selected);
  const roving = active >= 0 ? active : 0;
  items.forEach((item, index) => {
    const { element } = item;
    element.setAttribute('role', 'tab');
    element.id = item.id;
    element.setAttribute('aria-label', item.label);
    element.setAttribute('aria-selected', item.selected ? 'true' : 'false');
    element.tabIndex = index === roving ? 0 : -1;
    if (item.controls !== undefined) element.setAttribute('aria-controls', item.controls);
    else element.removeAttribute('aria-controls');
  });
}

/** The index an arrow key moves to in a tablist, or null when the key is not a tablist key. */
export function tablistIndexForKey(
  key: string,
  current: number,
  count: number,
  orientation: TabOrientation = 'horizontal',
): number | null {
  if (count <= 0) return null;
  const next = orientation === 'horizontal' ? 'ArrowRight' : 'ArrowDown';
  const previous = orientation === 'horizontal' ? 'ArrowLeft' : 'ArrowUp';
  if (key === next) return (current + 1) % count;
  if (key === previous) return (current - 1 + count) % count;
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  return null;
}

export interface TablistKeyOptions {
  readonly orientation?: TabOrientation;
  /** Move focus and selection (automatic, the default) or only focus (manual activation). */
  readonly activation?: 'automatic' | 'manual';
  /** Select and focus a tab; called for an automatic tablist only. */
  readonly activate: (index: number) => void;
}

/**
 * Binds Left/Right (Up/Down when vertical), Home and End on a tablist. Enter and Space are the
 * buttons' own. Returns a disposer. The caller keeps the roving tabindex in step through
 * {@link applyTablist}.
 */
export function installTablistKeys(tablist: HTMLElement, options: TablistKeyOptions): () => void {
  const tabs = (): HTMLElement[] => Array.from(tablist.querySelectorAll<HTMLElement>('[role="tab"]'));
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey) return;
    const list = tabs();
    const current = list.indexOf(event.target as HTMLElement);
    if (current < 0) return;
    const target = tablistIndexForKey(event.key, current, list.length, options.orientation);
    if (target === null) return;
    event.preventDefault();
    if ((options.activation ?? 'automatic') === 'automatic') {
      options.activate(target);
      return;
    }
    list.forEach((tab, index) => {
      tab.tabIndex = index === target ? 0 : -1;
    });
    list[target]?.focus();
  };
  tablist.addEventListener('keydown', onKeyDown);
  return () => tablist.removeEventListener('keydown', onKeyDown);
}

export interface PaneA11yState {
  /** 1-based position in layout order, as Android's "Pane 1". */
  readonly index: number;
  /** The pane title strip's words, folded into the pane's name. */
  readonly title?: string | null;
  /** The pane that takes the keys. */
  readonly focused?: boolean;
}

/**
 * Writes the pane contract on a rendered `.pane`: the root is a labelled group, the focused pane is
 * the current one, the title strip is hidden (its words are in the name), the canvas is a named
 * image, the status strip is an alert and the copy hint a polite live region. Idempotent.
 */
export function applyPane(root: HTMLElement, state: PaneA11yState): void {
  const label = paneLabel(state.index, state.title, state.focused === true);
  root.dataset.veloPane = String(state.index);
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', label);
  if (state.focused === true) root.setAttribute('aria-current', 'true');
  else root.removeAttribute('aria-current');

  const title = root.querySelector<HTMLElement>('.pane-title');
  title?.setAttribute('aria-hidden', 'true');

  const canvas = root.querySelector<HTMLElement>('.pane-canvas');
  if (canvas) {
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', `${label}, ${A11Y_LABELS.terminalScreen}`);
  }

  const input = root.querySelector<HTMLTextAreaElement>('.pane-ime');
  if (input && !input.hasAttribute('aria-label') && !input.hasAttribute('aria-labelledby')) {
    input.setAttribute('aria-label', A11Y_LABELS.terminalInput);
  }

  const status = root.querySelector<HTMLElement>('.pane-status');
  if (status) markAlert(status);

  const badge = root.querySelector<HTMLElement>('.pane-scroll');
  if (badge && !hasAccessibleName(badge)) badge.setAttribute('aria-label', '맨 아래로');

  const hint = root.querySelector<HTMLElement>('.copy-hint');
  if (hint) markStatus(hint);

  const menu = root.querySelector<HTMLElement>('.pane-menu');
  if (menu) {
    menu.setAttribute('role', 'group');
    if (!menu.hasAttribute('aria-label') && !menu.hasAttribute('aria-labelledby')) {
      menu.setAttribute('aria-label', A11Y_LABELS.paneMenu);
    }
  }
}

/** Marks `element` as a polite status region: role=status, aria-live=polite, atomic. */
export function markStatus(element: HTMLElement): void {
  element.setAttribute('role', 'status');
  element.setAttribute('aria-live', 'polite');
  element.setAttribute('aria-atomic', 'true');
}

/** Marks `element` as an assertive alert: role=alert, aria-live=assertive, atomic. */
export function markAlert(element: HTMLElement): void {
  element.setAttribute('role', 'alert');
  element.setAttribute('aria-live', 'assertive');
  element.setAttribute('aria-atomic', 'true');
}

/**
 * Writes the landmark contract onto the shell once: the regions' names and roles, the tablist's
 * name, the connection line as a polite status, the empty hint as a status, and the region
 * markers F6 uses. Idempotent; call after the shell exists.
 */
export function markLandmarks(doc: Document = document): void {
  const byId = (id: string): HTMLElement | null => doc.getElementById(id);

  const sidebar = byId('sidebar');
  if (sidebar) {
    sidebar.setAttribute('aria-label', A11Y_LABELS.sidebar);
    sidebar.dataset.veloZone = 'sidebar';
  }
  byId('sessions')?.setAttribute('aria-label', A11Y_LABELS.sessions);
  const sessionsHead = byId('sessions-head');
  if (sessionsHead) {
    // The heading is the word "세션"; the add button beside it is not part of its name.
    const title = sessionsHead.querySelector<HTMLElement>('span') ?? sessionsHead;
    title.setAttribute('role', 'heading');
    title.setAttribute('aria-level', '2');
  }

  const tabs = byId('tabs');
  if (tabs) {
    tabs.setAttribute('role', 'tablist');
    if (!tabs.hasAttribute('aria-label') && !tabs.hasAttribute('aria-labelledby')) {
      tabs.setAttribute('aria-label', A11Y_LABELS.tabs);
    }
    tabs.dataset.veloZone = 'tabs';
  }

  const toolbar = byId('toolbar');
  if (toolbar) {
    toolbar.setAttribute('role', 'toolbar');
    if (!toolbar.hasAttribute('aria-label') && !toolbar.hasAttribute('aria-labelledby')) {
      toolbar.setAttribute('aria-label', A11Y_LABELS.toolbar);
    }
    toolbar.dataset.veloZone = 'toolbar';
  }

  const panes = byId('panes');
  if (panes) {
    panes.setAttribute('role', 'region');
    if (!panes.hasAttribute('aria-label') && !panes.hasAttribute('aria-labelledby')) {
      panes.setAttribute('aria-label', A11Y_LABELS.panes);
    }
    panes.dataset.veloZone = 'panes';
  }

  const connection = byId('connection');
  if (connection) markStatus(connection);
  const empty = byId('empty');
  if (empty) markStatus(empty);

  for (const bar of doc.querySelectorAll<HTMLElement>('.velo-keybar')) {
    bar.dataset.veloZone = 'keybar';
    if (!bar.hasAttribute('aria-label') && !bar.hasAttribute('aria-labelledby')) {
      bar.setAttribute('aria-label', A11Y_LABELS.keybar);
    }
  }
}

export type LivePoliteness = 'polite' | 'assertive';

export interface LiveRegionOptions {
  readonly document?: Document;
  readonly host?: HTMLElement;
  readonly id?: string;
  readonly politeness?: LivePoliteness;
}

/**
 * One visually hidden live region. Announcements are coalesced: a call clears the region and writes
 * the words on a short timer, so the same words twice are still spoken, and a burst speaks the last.
 */
export class LiveRegion {
  readonly element: HTMLDivElement;
  private readonly doc: Document;
  private readonly view: Window | null;
  private timer = 0;
  private queued = '';

  constructor(options: LiveRegionOptions = {}) {
    this.doc = options.document ?? document;
    const politeness = options.politeness ?? 'polite';
    this.element = this.doc.createElement('div');
    this.element.className = SR_ONLY_CLASS;
    if (options.id !== undefined) this.element.id = options.id;
    if (politeness === 'assertive') markAlert(this.element);
    else markStatus(this.element);
    (options.host ?? this.doc.body).append(this.element);
    this.view = this.doc.defaultView;
  }

  /** Says `message` once the current turn ends, replacing anything still queued. */
  announce(message: string): void {
    const text = message.trim();
    if (text === '') return;
    this.queued = text;
    this.element.textContent = '';
    if (this.view === null) {
      this.element.textContent = text;
      return;
    }
    this.view.clearTimeout(this.timer);
    this.timer = this.view.setTimeout(() => {
      this.timer = 0;
      this.element.textContent = this.queued;
    }, 30);
  }

  clear(): void {
    this.queued = '';
    if (this.view !== null) this.view.clearTimeout(this.timer);
    this.timer = 0;
    this.element.textContent = '';
  }

  destroy(): void {
    this.clear();
    this.element.remove();
  }
}

/** The app's two live regions: polite for progress, assertive for failures. */
export class A11yAnnouncer {
  readonly polite: LiveRegion;
  readonly assertive: LiveRegion;

  constructor(options: { document?: Document; host?: HTMLElement } = {}) {
    installA11yStyles(options.document ?? document);
    this.polite = new LiveRegion({
      document: options.document,
      host: options.host,
      id: 'velo-a11y-live-polite',
      politeness: 'polite',
    });
    this.assertive = new LiveRegion({
      document: options.document,
      host: options.host,
      id: 'velo-a11y-live-assertive',
      politeness: 'assertive',
    });
  }

  announce(message: string, priority: LivePoliteness = 'polite'): void {
    (priority === 'assertive' ? this.assertive : this.polite).announce(message);
  }

  destroy(): void {
    this.polite.destroy();
    this.assertive.destroy();
  }
}

export interface A11yViolation {
  /** A stable rule id, for a checklist row or a test. */
  readonly rule: string;
  readonly element: Element | null;
  readonly message: string;
}

/** A name a container role accepts: aria-label, aria-labelledby or title, never its contents. */
function hasExplicitName(element: Element): boolean {
  if (element.getAttribute('aria-label')?.trim()) return true;
  if (element.getAttribute('title')?.trim()) return true;
  const labelledBy = element.getAttribute('aria-labelledby');
  if (!labelledBy) return false;
  const doc = element.ownerDocument;
  return labelledBy.split(/\s+/).some((id) => doc.getElementById(id)?.textContent?.trim());
}

/** A name a control accepts: an explicit name, its own words, or an image's alt text. */
function hasAccessibleName(element: Element): boolean {
  return (
    hasExplicitName(element) ||
    (element.textContent ?? '').trim() !== '' ||
    (element instanceof HTMLImageElement && element.alt.trim() !== '')
  );
}

/**
 * Checks the DOM contract in docs/a11y.md against a live page — no axe, no heuristics about what
 * looks clickable. Returns every violation; an empty list is a pass. The manual checklist covers
 * what code cannot (what a screen reader actually says, in which order).
 */
export function checkDomContract(root: ParentNode = document): A11yViolation[] {
  const doc = root.nodeType === 9 ? (root as Document) : ((root as Element).ownerDocument ?? document);
  const violations: A11yViolation[] = [];
  const add = (rule: string, element: Element | null, message: string): void => {
    violations.push({ rule, element, message });
  };

  // Every required region exists and carries its name.
  for (const spec of ZONES) {
    if (spec.zone === 'keybar') continue; // a pane without a key bar is valid
    const found = root.querySelector<HTMLElement>(spec.selector);
    if (!found) add('region-missing', null, `${spec.zone}: ${spec.selector} is missing`);
    else if (!hasExplicitName(found)) add('region-name', found, `${spec.zone} has no aria-label`);
  }

  // Duplicate ids break every aria-controls/labelledby reference.
  const seen = new Set<string>();
  for (const element of root.querySelectorAll<HTMLElement>('[id]')) {
    if (seen.has(element.id)) add('duplicate-id', element, `duplicate id "${element.id}"`);
    seen.add(element.id);
  }

  // References resolve.
  for (const element of root.querySelectorAll<HTMLElement>('[aria-controls],[aria-labelledby],[aria-describedby]')) {
    for (const attribute of ['aria-controls', 'aria-labelledby', 'aria-describedby']) {
      for (const id of (element.getAttribute(attribute) ?? '').split(/\s+/).filter((part) => part !== '')) {
        if (doc.getElementById(id) === null) add('dangling-reference', element, `${attribute} points at missing #${id}`);
      }
    }
  }

  // Tablists: one tab is selected, exactly one is in the tab order, and each is named.
  for (const tablist of root.querySelectorAll<HTMLElement>('[role="tablist"]')) {
    if (!hasExplicitName(tablist)) add('tablist-name', tablist, 'the tablist has no name');
    const tabs = Array.from(tablist.querySelectorAll<HTMLElement>('[role="tab"]'));
    if (tabs.length === 0) add('tablist-empty', tablist, 'the tablist has no tabs');
    const selected = tabs.filter((tab) => tab.getAttribute('aria-selected') === 'true');
    if (tabs.length > 0 && selected.length !== 1) {
      add('tab-selected', tablist, `${selected.length} tabs are selected; exactly one must be`);
    }
    const order = tabs.filter((tab) => tab.tabIndex === 0);
    if (tabs.length > 0 && order.length !== 1) {
      add('tab-roving', tablist, `${order.length} tabs are in the tab order; exactly one must be`);
    }
    for (const tab of tabs) {
      if (tab.getAttribute('aria-selected') === null) add('tab-state', tab, 'a tab has no aria-selected');
      if (!hasAccessibleName(tab)) add('tab-name', tab, 'a tab has no name');
    }
  }

  // Panes: named groups, at most one current, and a named canvas.
  const panes = Array.from(root.querySelectorAll<HTMLElement>('[data-velo-pane]'));
  const current = panes.filter((pane) => pane.getAttribute('aria-current') === 'true');
  if (current.length > 1) add('pane-current', current[1] ?? null, `${current.length} panes are current`);
  for (const pane of panes) {
    if (pane.getAttribute('role') !== 'group') add('pane-role', pane, 'a pane is not a group');
    if (!hasExplicitName(pane)) add('pane-name', pane, 'a pane has no aria-label');
    const canvas = pane.querySelector<HTMLElement>('.pane-canvas');
    if (canvas && (canvas.getAttribute('role') !== 'img' || !hasExplicitName(canvas))) {
      add('pane-canvas', canvas, 'the canvas is not a named image');
    }
  }

  // Controls have names.
  const controls = root.querySelectorAll<HTMLElement>(
    'button,a[href],input:not([type="hidden"]),select,textarea,[role="button"],[role="tab"],[role="menuitem"],[role="checkbox"],[role="switch"]',
  );
  for (const control of controls) {
    if (!hasAccessibleName(control)) add('control-name', control, `${control.tagName.toLowerCase()} has no accessible name`);
  }

  // Nothing focusable sits inside an aria-hidden subtree.
  for (const hidden of root.querySelectorAll<HTMLElement>('[aria-hidden="true"]')) {
    const focusable = hidden.querySelector<HTMLElement>(FOCUSABLE);
    if (focusable) add('focusable-hidden', focusable, 'a focusable element is inside aria-hidden');
  }

  // Live regions agree with their role.
  for (const status of root.querySelectorAll<HTMLElement>('[role="status"]')) {
    if (status.getAttribute('aria-live') === 'assertive') add('status-politeness', status, 'role=status is assertive');
  }
  for (const alert of root.querySelectorAll<HTMLElement>('[role="alert"]')) {
    if (alert.getAttribute('aria-live') === 'polite') add('alert-politeness', alert, 'role=alert is polite');
  }

  return violations;
}

/** One violation per line, for a console or a checklist run. */
export function formatViolations(violations: readonly A11yViolation[]): string {
  if (violations.length === 0) return 'a11y DOM contract: pass';
  return violations
    .map((violation) => `${violation.rule}: ${violation.message}`)
    .join('\n');
}
