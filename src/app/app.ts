//! The page's shell: the connect form and stored remotes, the chrome sidebar/tab strip/toolbar,
//! the panes with their key bar, the command palette and its action registry, the session/window
//! menus, focus/minimap, and the activity, notification and prompt surfaces.
//!
//! Modules own their own DOM and behaviour; this file supplies the state they read and performs
//! the one connection the page holds. Everything that talks to Rex goes through `RexClient`'s
//! control surface (#103): `request`, the event hooks (`onPrompt`, `onBlockEvent`,
//! `onActivityPoll`, `onAlert`) and the terminal host members `dataUrl`/`negotiatedRevision`.

import type { Core } from '../core/loader';
import { RexClient, savedAddress, type PaneState } from '../rex/client';
import { SessionActions } from '../rex/actions';
import { RemoteStore, type RemoteEntry } from '../rex/remotes';
import type { EventPayload, LayoutNode, SessionEntry, Window } from '../rex/types';
import { TerminalView } from '../term/view';
import { KeyBar, type KeyBarHost } from '../term/keybar';
import { TerminalActions } from '../term/terminal-actions';
import {
  renderSidebar,
  renderTabStrip,
  renderToolbar,
  type ActivityState as ChromeActivityState,
  type RemoteRowModel,
  type SidebarCallbacks,
  type SidebarModel,
  type TabStripItemModel,
  type TabStripModel,
  type ToolbarButtonModel,
  type ToolbarModel,
} from './chrome';
import { formatLastConnected, RemotesUi } from './remotes-ui';
import { openSettings, loadSettings, subscribeSettings, type SettingsValues } from './settings';
import { openQrScanner, normalizeRexAddress } from './qr';
import { ContextMenu, sessionMenuEntries, windowMenuEntries, type MenuEntry } from './menus';
import { CommandPalette, type PaletteEntry } from './palette';
import {
  actionSource,
  actionToast,
  type ActionAdapters,
  type ActionPane,
  type ActionSnapshot,
  type ActionWindow,
} from './actions';
import { FocusControl, fullScreenState } from './focus';
import { minimapDescription, minimapLabel, minimapOf } from './minimap';
import {
  ActivityPoller,
  activityGroups,
  activityLabel,
  emptyActivity,
  type ActivityBlock,
  type ActivityClock,
  type ActivityModel,
  type ActivityPollRequest,
  type ActivityState,
  type BlockEventName,
} from './activity';
import { NotificationCenter, type AlertKind } from './notify';
import { SoundEngine, soundForActivity, soundForAlert, type SoundPreferences } from './sounds';
import { PromptCenter, type PromptClientReply, type PromptEvent } from './prompts';
import { Places, type Place } from './places';

/** The key bar before a pane takes the keys: it sends nothing. */
const IDLE_KEY_HOST: KeyBarHost = {
  key: () => undefined,
  text: () => undefined,
};

/** The block event names `ActivityPoller.dispatch` accepts; anything else is not a fact it reads. */
const BLOCK_EVENT_NAMES: Record<string, true> = {
  block_created: true,
  block_closed: true,
  process_changed: true,
  program_status_changed: true,
  program_status_removed: true,
  title_changed: true,
  block_owner_changed: true,
};

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`#${id} is missing from index.html`);
  return found as T;
}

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

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
/** The notification rule an activity state answers to, for the pane's mute/kind gate. */
function activityAlertKind(state: string): AlertKind | null {
  switch (state) {
    case 'blocked':
      return 'blocked';
    case 'failed':
      return 'error';
    case 'done':
      return 'done';
    default:
      return null;
  }
}

/**
 * A normalized `PromptEvent` back in the control-event shape `PromptCenter.receive` reads. The
 * client parses the wire event once (#103), so this is the only adapter between the two shapes.
 */
function promptControlEvent(event: PromptEvent): EventPayload | null {
  if (event.type === 'ended') {
    return { type: 'client_prompt_ended', payload: { call_id: event.callId } };
  }
  if (event.type === 'refused') {
    return { type: 'client_prompt_requested', payload: { call_id: event.callId } };
  }
  if (event.type !== 'request') return null;
  const request = event.request;
  return {
    type: 'client_prompt_requested',
    payload: {
      call_id: request.callId,
      action: request.action ?? undefined,
      timeout_ms: request.timeoutMs ?? undefined,
      prompt: {
        kind: request.kind,
        title: request.title,
        placeholder: request.placeholder,
        value: request.value,
        confirm: request.confirm,
        multiple: request.multiple,
        allow_other: request.allowOther,
        items: request.items.map((item) => ({
          id: item.id,
          title: item.title,
          subtitle: item.subtitle,
          icon: item.icon,
          detail: item.detail,
          selected: item.selected,
        })),
      },
    },
  };
}

export class App {
  readonly client: RexClient;
  /** The prompt center (#34); its reply path uses the client's request. */
  readonly prompts: PromptCenter;
  readonly remotes: RemoteStore;
  /** The WebAudio activity sounds; `window.veloWeb.sounds.state()` is the test hook. */
  readonly sounds: SoundEngine;

  private readonly views = new Map<string, TerminalView>();
  private readonly address: HTMLInputElement;
  private readonly connectButton: HTMLButtonElement;
  private readonly connection: HTMLDivElement;
  private readonly sessions: HTMLUListElement;
  private readonly newSession: HTMLButtonElement;
  private readonly tabsHost: HTMLDivElement;
  private readonly toolbarHost: HTMLDivElement;
  private readonly panes: HTMLDivElement;
  private readonly empty: HTMLDivElement;
  private readonly remoteAddress: HTMLSpanElement;
  private readonly disconnectButton: HTMLButtonElement;
  private readonly sidebarChrome: HTMLDivElement;
  private readonly remotesPanel: HTMLDivElement;
  private readonly keybarHost: HTMLDivElement;
  private readonly minimapHost: HTMLDivElement;
  private readonly activityPanel: HTMLDivElement;

  private readonly remotesUi: RemotesUi;
  private readonly palette: CommandPalette;
  private readonly keybar: KeyBar;
  private readonly menu = new ContextMenu();
  private readonly places = new Places();
  private readonly notify = new NotificationCenter({
    activePane: () => {
      const state = this.focusedPaneState();
      return state ? `${state.sessionId}/${state.windowId ?? ''}/${state.blockId}` : null;
    },
    onFocus: (pane) => void this.focusPaneKey(pane),
  });
  private readonly sessionActions: SessionActions;
  private readonly focusControl: FocusControl;
  private readonly terminalActions: TerminalActions;

  private activeRemoteId: string | null = null;
  private readonly collapsedRemotes = new Set<string>();
  private activityOpen = false;
  private copyModeBlock: string | null = null;
  private activity: ActivityPoller | null = null;
  private activityModel: ActivityModel = emptyActivity();
  private appliedFontSize = 0;
  private soundPreferences: SoundPreferences = { enabled: true, volume: 100 };
  private soundActivityPrimed = false;

  constructor(core: Core) {
    this.client = new RexClient(core);
    this.remotes = new RemoteStore();
    this.address = element('address');
    this.connectButton = element('connect-button');
    this.connection = element('connection');
    this.sessions = element('sessions');
    this.newSession = element('new-session');
    this.tabsHost = element('tabs');
    this.toolbarHost = element('toolbar');
    this.panes = element('panes');
    this.empty = element('empty');
    this.remoteAddress = element('remote-address');
    this.disconnectButton = element('disconnect');
    this.sidebarChrome = element('sidebar-chrome');
    this.remotesPanel = element('remotes-panel');
    this.keybarHost = element('keybar-host');
    this.minimapHost = element('minimap');
    this.activityPanel = element('activity-panel');

    this.address.value = savedAddress() || this.remotes.list()[0]?.address || window.location.origin;

    this.sessionActions = new SessionActions(this.client);
    this.focusControl = new FocusControl((method, payload) => this.client.request(method, payload));
    this.terminalActions = new TerminalActions(this.client);

    this.prompts = new PromptCenter({
      reply: (payload: PromptClientReply) =>
        this.client.request('client.reply', payload as unknown as Record<string, unknown>),
      remote: () => this.activeRemote()?.label ?? null,
      onError: (payload, error) => this.report(`질문 응답 실패 (${payload.call_id}): ${messageOf(error)}`),
    });

    this.remotesUi = new RemotesUi({
      host: element('remotes-ui'),
      store: this.remotes,
      activeId: null,
      callbacks: {
        onConnect: (remote) => {
          this.closeRemotesPanel();
          void this.connect(remote.address, remote.id);
        },
        onDisconnect: () => {
          this.client.disconnect();
          this.activeRemoteId = null;
        },
        onChange: () => this.renderChrome(),
        onError: (message) => this.report(message),
      },
    });

    this.palette = new CommandPalette({
      sessions: () => this.paletteSessions(),
      tabs: () => this.paletteTabs(),
      remotes: () => this.paletteRemotes(),
      actions: actionSource(this.actionAdapters()),
      onError: (entry, error) => this.report(`팔레트 실패${entry ? ` (${entry.label})` : ''}: ${messageOf(error)}`),
    });

    this.keybar = new KeyBar(IDLE_KEY_HOST);
    this.keybarHost.append(this.keybar.root);

    this.sounds = new SoundEngine({
      preferences: () => this.soundPreferences,
      onNeedsGesture: () => this.report('소리를 재생하려면 화면을 한 번 클릭하거나 키를 누르세요.'),
    });
    this.sounds.attach(window);

    this.bindClientEvents();

    element('connect-form').addEventListener('submit', (event) => {
      event.preventDefault();
      void this.connect(this.address.value);
    });
    element('qr-connect').addEventListener('click', () => void this.scanQr());
    this.newSession.addEventListener('click', () => void this.createSession());
    this.disconnectButton.addEventListener('click', () => {
      this.client.disconnect();
      this.activeRemoteId = null;
      this.remotesUi.setActive(null);
    });
    element('remotes-close').addEventListener('click', () => this.closeRemotesPanel());

    window.addEventListener('keydown', (event) => {
      if (event.ctrlKey && event.shiftKey && (event.key === 'P' || event.key === 'p')) {
        event.preventDefault();
        this.palette.toggle();
        return;
      }
      if (event.ctrlKey && event.shiftKey && event.key === 'F10') {
        event.preventDefault();
        this.focusedView()?.toggleCopyMode();
      }
      // Escape leaves the pane's copy mode; keep the toolbar's pressed state in step.
      if (event.key === 'Escape' && this.copyModeBlock !== null) {
        this.copyModeBlock = null;
        this.renderChrome();
      }
    });

    subscribeSettings((values) => this.applySettings(values));
    this.applySettings(loadSettings());

    this.client.subscribe(() => this.render());
    this.remotes.subscribe(() => this.renderChrome());
    this.render();
  }

  /** The client's typed event hooks (#103) feed the module surfaces; registered once. */
  private bindClientEvents(): void {
    this.client.onPrompt((event) => {
      const payload = promptControlEvent(event);
      if (payload) this.prompts.receive(payload);
    });
    this.client.onBlockEvent((event) => {
      if (!Object.hasOwn(BLOCK_EVENT_NAMES, event.name)) return;
      this.dispatchActivity({
        type: 'event',
        sessionId: event.sessionId,
        blockId: event.blockId,
        name: event.name as BlockEventName,
        windowId: event.windowId,
        now: Date.now(),
      });
    });
    this.client.onActivityPoll((answer) => {
      if (answer.snapshot) {
        this.dispatchActivity({
          type: 'snapshot',
          requestId: answer.requestId,
          snapshot: answer.snapshot,
          now: Date.now(),
        });
        return;
      }
      this.dispatchActivity({
        type: 'poll-failed',
        requestId: answer.requestId,
        code: answer.error ?? 'request_failed',
        now: Date.now(),
      });
    });
    this.client.onAlert((alert) => {
      // The center applies the pane's rules, mute and dedupe first; only what it actually
      // posted makes a sound, so a silenced pane stays silent for both.
      if (this.notify.notify(alert)) this.sounds.play(soundForAlert(alert.kind));
    });
  }

  // -- connection ---------------------------------------------------------------------------

  private async connect(address: string, remoteId: string | null = null): Promise<void> {
    const target = address.trim();
    if (target === '') return;
    this.address.value = target;
    this.connectButton.disabled = true;
    try {
      await this.client.connect(target);
    } catch {
      // The status line shows the reason; the address stays for a retry.
    } finally {
      this.connectButton.disabled = false;
    }
    if (this.client.status === 'ready') {
      const known = remoteId !== null ? this.remotes.get(remoteId) : this.remotes.find(target);
      const entry = known ?? this.remotes.add({ address: target });
      const connected = this.remotes.markConnected(entry.id);
      this.activeRemoteId = connected?.id ?? null;
      this.remotesUi.setActive(this.activeRemoteId);
      this.afterConnect();
    }
    this.render();
  }

  private afterConnect(): void {
    this.terminalActions.forgetCapabilities();
    void this.terminalActions.refreshCapabilities();
    this.startActivity();
    this.places.visit({
      remote: this.client.address,
      session: this.client.selectedSessionId ?? '',
      window: this.client.view?.active_window_id ?? null,
      block: this.focusedBlockId(),
    });
  }

  private async scanQr(): Promise<void> {
    const found = await openQrScanner({ initial: this.address.value });
    if (found === null) return;
    const address = normalizeRexAddress(found) ?? found;
    this.address.value = address;
    const entry = this.remotes.add({ address });
    await this.connect(address, entry.id);
  }

  private async createSession(): Promise<void> {
    if (this.client.status !== 'ready') return;
    await this.client.createSession();
  }

  private activeRemote(): RemoteEntry | null {
    if (this.activeRemoteId !== null) {
      const found = this.remotes.get(this.activeRemoteId);
      if (found) return found;
    }
    return this.client.address === '' ? null : this.remotes.find(this.client.address);
  }

  // -- panes and key bar --------------------------------------------------------------------

  private focusedBlockId(): string | null {
    const window = this.client.activeWindow();
    const focused = window?.focused_block_id ?? null;
    if (focused && this.client.panes.has(focused)) return focused;
    for (const id of this.client.panes.keys()) return id;
    return null;
  }

  private focusedPaneState(): PaneState | null {
    const blockId = this.focusedBlockId();
    return blockId === null ? null : this.client.panes.get(blockId) ?? null;
  }

  private focusedView(): TerminalView | null {
    const blockId = this.focusedBlockId();
    return blockId === null ? null : this.views.get(blockId) ?? null;
  }

  private async split(direction: 'horizontal' | 'vertical'): Promise<void> {
    const focused = this.focusedBlockId();
    if (focused !== null) await this.client.newSplit(focused, direction);
  }

  private async closeFocused(): Promise<void> {
    const focused = this.focusedBlockId();
    if (focused !== null) await this.client.closeBlock(focused);
  }

  private toggleCopyMode(blockId?: string | null): void {
    const target = blockId ?? this.focusedBlockId();
    if (target === null) return;
    const view = this.views.get(target);
    if (!view) return;
    view.toggleCopyMode();
    this.copyModeBlock = this.copyModeBlock === target ? null : target;
    this.renderChrome();
  }

  // -- rendering ----------------------------------------------------------------------------

  private render(): void {
    this.connection.textContent = this.connectionText();
    this.connection.className =
      this.client.status === 'ready' ? 'ready' : this.client.status === 'error' ? 'error' : '';
    this.remoteAddress.textContent = this.client.status === 'ready' ? this.client.address : '';
    this.disconnectButton.hidden = this.client.status === 'idle';
    this.newSession.disabled = this.client.status !== 'ready';

    this.renderSessions();
    this.renderChrome();
    this.renderPanes();
    this.renderMinimap();
    this.renderActivityPanel();
    this.syncActivity();
    this.remotesUi.setActive(this.activeRemoteId);
  }

  private connectionText(): string {
    switch (this.client.status) {
      case 'idle':
        return '연결되지 않음';
      case 'connecting':
        return '연결 중…';
      case 'ready':
        return `연결됨 · ${this.client.clientId || 'client'}`;
      case 'error':
        return this.client.problem || '연결 오류';
      default:
        return '';
    }
  }

  private renderSessions(): void {
    this.sessions.replaceChildren();
    for (const session of this.client.sessions) {
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = session.label || session.session_id;
      button.title = session.session_id;
      if (session.session_id === this.client.selectedSessionId) button.classList.add('selected');
      button.addEventListener('click', () => void this.selectSession(session.session_id));
      button.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        this.openSessionMenu(session);
      });
      item.append(button);
      this.sessions.append(item);
    }
  }

  private renderChrome(): void {
    this.sidebarChrome.replaceChildren(renderSidebar(this.sidebarModel(), this.sidebarCallbacks()));
    this.tabsHost.replaceChildren(renderTabStrip(this.tabStripModel(), this.tabStripCallbacks()));
    this.toolbarHost.replaceChildren(renderToolbar(this.toolbarModel(), {
      onAction: (id) => void this.toolbarAction(id),
    }));
    this.markActiveTab();
    this.attachTabMenus();
    this.anchorIds();
  }

  private sidebarModel(): SidebarModel {
    return {
      toolbar: {
        label: '사이드바 도구',
        leading: [
          { id: 'remotes', label: '원격 관리', icon: 'laptop' },
          { id: 'qr', label: 'QR로 연결', icon: 'code' },
        ],
        trailing: [
          { id: 'palette', label: '커맨드 팔레트', icon: 'terminal' },
          { id: 'activity', label: '활동', icon: 'eye', pressed: this.activityOpen, badge: this.hasUnread() },
          { id: 'settings', label: '설정', icon: 'settings' },
        ],
      },
      remotes: this.remotes.list().map((entry) => this.remoteRow(entry)),
      addRemote: true,
      emptyText: '저장된 원격이 없습니다',
    };
  }

  private remoteRow(entry: RemoteEntry): RemoteRowModel {
    const active = entry.id === this.activeRemoteId;
    const state = this.remoteState(entry, active);
    return {
      id: entry.id,
      label: entry.label,
      icon: 'laptop',
      state,
      note:
        state === 'connected'
          ? undefined
          : entry.lastConnected === null
            ? '연결 기록 없음'
            : `마지막 연결 ${formatLastConnected(entry.lastConnected)}`,
      active,
      foldable: false,
      expanded: !this.collapsedRemotes.has(entry.id),
      activity: this.remoteActivity(active),
      menu: true,
      canNewSession: active && this.client.status === 'ready' && this.client.sessions.length === 0,
    };
  }

  private remoteState(entry: RemoteEntry, active: boolean): RemoteRowModel['state'] {
    if (active) {
      if (this.client.status === 'ready') return 'connected';
      if (this.client.status === 'connecting') return 'connecting';
      if (this.client.status === 'error') return 'error';
    }
    return entry.disconnected ? 'disconnected' : 'offline';
  }

  private remoteActivity(active: boolean): ChromeActivityState {
    if (!active || this.client.status !== 'ready') return 'idle';
    let worst: ChromeActivityState = 'idle';
    const rank: Record<ChromeActivityState, number> = { idle: 0, busy: 1, waiting: 2, failed: 3 };
    for (const block of Object.values(this.activityModel.blocks)) {
      if (block.sessionId !== this.client.selectedSessionId) continue;
      const state = this.blockActivity(block.blockId);
      if (rank[state] > rank[worst]) worst = state;
    }
    return worst;
  }

  private tabStripModel(): TabStripModel {
    const windows = this.client.view?.windows ?? [];
    const tabs: TabStripItemModel[] = windows.map((window) => ({
      id: window.window_id ?? '',
      label: window.label || window.window_id || '탭',
      active: window.window_id === this.client.view?.active_window_id,
      activity: this.windowActivity(window),
      closable: true,
    }));
    return { tabs, canAdd: this.client.status === 'ready' && this.client.selectedSessionId !== null };
  }

  private toolbarModel(): ToolbarModel {
    const focused = this.focusedBlockId();
    const hasPane = focused !== null;
    const leading: ToolbarButtonModel[] = [
      { id: 'split-h', label: '좌우 분할', icon: 'split-h', disabled: !hasPane },
      { id: 'split-v', label: '상하 분할', icon: 'split-v', disabled: !hasPane },
      { id: 'close-pane', label: '패널 닫기', icon: 'close', disabled: !hasPane },
      {
        id: 'copy-mode',
        label: '복사 모드',
        icon: 'copy',
        disabled: !hasPane,
        pressed: this.copyModeBlock !== null && this.copyModeBlock === focused,
      },
    ];
    const trailing: ToolbarButtonModel[] = [
      {
        id: 'zoom',
        label: '전체 화면',
        icon: 'eye',
        disabled: !hasPane,
        pressed: fullScreenState(this.client.activeWindow()) !== null,
      },
      { id: 'font-down', label: '글자 작게', text: '가-' },
      { id: 'font-up', label: '글자 크게', text: '가+' },
    ];
    return { label: '패널 도구', leading, trailing };
  }

  /** Active-state classes the legacy shell CSS and the visual census read. */
  private markActiveTab(): void {
    const windows = this.client.view?.windows ?? [];
    const buttons = this.tabsHost.querySelectorAll<HTMLElement>('.chrome-tab-select');
    buttons.forEach((button, index) => {
      button.classList.toggle('active', windows[index]?.window_id === this.client.view?.active_window_id);
    });
  }

  private attachTabMenus(): void {
    const windows = this.client.view?.windows ?? [];
    const buttons = this.tabsHost.querySelectorAll<HTMLElement>('.chrome-tab-select');
    buttons.forEach((button, index) => {
      const window = windows[index];
      if (!window) return;
      button.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        this.openWindowMenu(window);
      });
    });
  }

  /** The e2e anchors and legacy callers look these controls up by id. */
  private anchorIds(): void {
    const idByLabel = (root: HTMLElement, label: string, id: string): void => {
      const node = root.querySelector<HTMLElement>(`[aria-label="${label}"]`);
      if (node && node.id !== id) node.id = id;
    };
    idByLabel(this.toolbarHost, '좌우 분할', 'split-h');
    idByLabel(this.toolbarHost, '상하 분할', 'split-v');
    idByLabel(this.toolbarHost, '패널 닫기', 'close-pane');
    idByLabel(this.toolbarHost, '복사 모드', 'copy-mode');
    idByLabel(this.toolbarHost, '글자 작게', 'font-down');
    idByLabel(this.toolbarHost, '글자 크게', 'font-up');
    idByLabel(this.tabsHost, '새 탭', 'new-tab');
  }

  private sidebarCallbacks(): SidebarCallbacks {
    return {
      onOpenPalette: () => this.palette.open(),
      onOpenSettings: () => this.openSettings(),
      onToggleActivity: () => this.toggleActivity(),
      onToolbarAction: (id) => {
        if (id === 'remotes') this.openRemotesPanel();
        else if (id === 'qr') void this.scanQr();
      },
      onAddRemote: () => this.openRemotesPanel(true),
      onSelectRemote: (id) => void this.selectRemote(id),
      onRemoteMenu: (id) => this.openRemoteMenu(id),
      onNewSession: () => void this.createSession(),
    };
  }

  private tabStripCallbacks(): {
    onSelect(id: string): void;
    onClose(id: string): void;
    onAdd(): void;
  } {
    return {
      onSelect: (id) => void this.selectWindow(id),
      onClose: (id) => void this.closeWindow(id),
      onAdd: () => void this.client.newWindow(),
    };
  }

  private async toolbarAction(id: string): Promise<void> {
    switch (id) {
      case 'split-h':
        await this.split('horizontal');
        return;
      case 'split-v':
        await this.split('vertical');
        return;
      case 'close-pane':
        await this.closeFocused();
        return;
      case 'copy-mode':
        this.toggleCopyMode();
        return;
      case 'zoom':
        await this.toggleZoom();
        return;
      case 'font-down':
        this.focusedView()?.adjustFontSize(-1);
        return;
      case 'font-up':
        this.focusedView()?.adjustFontSize(1);
        return;
      default:
        return;
    }
  }

  private async toggleZoom(): Promise<void> {
    const sessionId = this.client.selectedSessionId;
    const blockId = this.focusedBlockId();
    if (sessionId === null || blockId === null) return;
    try {
      await this.focusControl.toggleZoom(sessionId, blockId);
    } catch (error) {
      this.report(`전체 화면 실패: ${messageOf(error)}`);
    }
  }

  private renderPanes(): void {
    const window = this.client.activeWindow();
    this.panes.replaceChildren();
    const mounted = new Set<string>();
    if (window) {
      const full = fullScreenState(window);
      if (full) {
        const layerElement = document.createElement('div');
        layerElement.className = 'layer';
        layerElement.style.left = '0%';
        layerElement.style.top = '0%';
        layerElement.style.width = '100%';
        layerElement.style.height = '100%';
        this.renderBlock(full.blockId, [0, 0, 1, 1], window.focused_block_id ?? null, mounted, layerElement);
        this.panes.append(layerElement);
      } else {
        this.renderWindow(window, mounted);
      }
    }
    this.empty.hidden = window !== null;
    // #104 gives every pane its key/write host; the bar follows the focused pane.
    this.keybar.setHost(this.focusedView()?.keyBarHost ?? IDLE_KEY_HOST);

    for (const [blockId, view] of this.views) {
      if (this.client.panes.has(blockId) && mounted.has(blockId)) continue;
      view.destroy();
      this.views.delete(blockId);
    }
  }

  private renderWindow(window: Window, mounted: Set<string>): void {
    const focused = window.focused_block_id ?? null;
    for (const layer of window.layers) {
      if (layer.state === 'minimized') continue;
      if (!layer.layout) continue;
      const layerElement = document.createElement('div');
      layerElement.className = 'layer';
      const [x, y, w, h] = layer.bounds;
      layerElement.style.left = `${x * 100}%`;
      layerElement.style.top = `${y * 100}%`;
      layerElement.style.width = `${w * 100}%`;
      layerElement.style.height = `${h * 100}%`;
      this.renderLayout(layer.layout, layerElement, focused, mounted);
      this.panes.append(layerElement);
    }
  }

  private renderLayout(node: LayoutNode, parent: HTMLElement, focused: string | null, mounted: Set<string>): void {
    if (node.split) {
      this.renderLayout(node.split.before, parent, focused, mounted);
      this.renderLayout(node.split.after, parent, focused, mounted);
      return;
    }
    const blockId = node.block_id;
    if (!blockId) return;
    this.renderBlock(blockId, node.rect, focused, mounted, parent);
  }

  /** One pane in a slot of `rect`; the full-screen view draws it over the whole window. */
  private renderBlock(
    blockId: string,
    rect: readonly [number, number, number, number],
    focused: string | null,
    mounted: Set<string>,
    parent: HTMLElement,
  ): void {
    const state = this.client.panes.get(blockId);
    if (!state) return;
    const slot = document.createElement('div');
    slot.className = 'pane-slot';
    const [x, y, w, h] = rect;
    slot.style.left = `${x * 100}%`;
    slot.style.top = `${y * 100}%`;
    slot.style.width = `${w * 100}%`;
    slot.style.height = `${h * 100}%`;
    let view = this.views.get(blockId);
    if (!view) {
      view = new TerminalView(this.client, state);
      this.views.set(blockId, view);
      view.setFontSize(loadSettings().appearance.fontSize);
    }
    view.root.classList.toggle('focused', focused === blockId);
    slot.append(view.root);
    parent.append(slot);
    mounted.add(blockId);
  }

  private renderMinimap(): void {
    const window = this.client.activeWindow();
    const minimap = minimapOf(window, { unread: (blockId) => this.notify.isUnread(this.paneKey(blockId)) });
    this.minimapHost.replaceChildren();
    if (!minimap) {
      this.minimapHost.hidden = true;
      return;
    }
    this.minimapHost.hidden = false;
    const label = create('div', 'minimap-label', minimapLabel(minimap));
    const grid = create('div', 'minimap-grid');
    grid.setAttribute('role', 'group');
    grid.setAttribute('aria-label', minimapDescription(minimap));
    for (const cell of minimap.cells) {
      const button = create('button', 'minimap-cell');
      button.type = 'button';
      button.title = cell.blockId;
      button.setAttribute('aria-label', `${cell.blockId} 패널 보기`);
      if (cell.blockId === minimap.fullScreen) button.setAttribute('aria-current', 'true');
      if (cell.unread === true) button.dataset.unread = 'true';
      button.style.left = `${cell.rect.left * 100}%`;
      button.style.top = `${cell.rect.top * 100}%`;
      button.style.width = `${(cell.rect.right - cell.rect.left) * 100}%`;
      button.style.height = `${(cell.rect.bottom - cell.rect.top) * 100}%`;
      button.addEventListener('click', () => void this.client.focusBlock(cell.blockId));
      grid.append(button);
    }
    this.minimapHost.append(label, grid);
  }

  // -- activity, notifications and prompts --------------------------------------------------

  private startActivity(): void {
    this.activity?.stop();
    this.activityModel = emptyActivity();
    this.soundActivityPrimed = false;
    const clock: ActivityClock = {
      now: () => Date.now(),
      setTimeout: (callback, delay) => window.setTimeout(callback, delay),
      clearTimeout: (handle) => window.clearTimeout(handle),
    };
    this.activity = new ActivityPoller({
      clock,
      onChange: (model) => this.onActivityModel(model),
      onPolls: (requests) => this.pollActivity(requests),
    });
    this.activity.start();
  }

  private syncActivity(): void {
    const poller = this.activity;
    const sessionId = this.client.view?.session_id ?? this.client.selectedSessionId;
    if (!poller || sessionId === null || this.client.status !== 'ready') return;
    const blocks = this.client.visibleBlocks()
      .map((block) => block.block_id)
      .filter((id): id is string => typeof id === 'string' && id !== '');
    poller.dispatch({
      type: 'sync',
      sessionId,
      blocks: blocks.map((blockId) => {
        const pane = this.client.panes.get(blockId);
        return {
          blockId,
          sessionId,
          windowId: pane?.windowId ?? this.client.view?.active_window_id ?? null,
          label: pane?.label ?? null,
        };
      }),
      now: Date.now(),
    });
    poller.dispatch({ type: 'set-visible', blocks });
  }

  private pollActivity(requests: readonly ActivityPollRequest[]): void {
    for (const request of requests) {
      // #103 fans the answer out through `onActivityPoll`; the promise itself needs no handler.
      void this.client.pollActivity(request).catch(() => undefined);
    }
  }

  private dispatchActivity(action: Parameters<ActivityPoller['dispatch']>[0]): void {
    this.activity?.dispatch(action);
  }

  private onActivityModel(model: ActivityModel): void {
    const previous = this.activityModel;
    this.activityModel = model;
    if (this.soundActivityPrimed) this.playActivitySounds(previous, model);
    this.soundActivityPrimed = true;
    // A poll landing while a chrome menu is open must not rebuild the trigger under it.
    if (!this.menu.isOpen) this.renderChrome();
    this.renderActivityPanel();
  }

  /**
   * A program that just started waiting, finished or failed on a pane the person is not
   * looking at gets its tone, gated by the same per-pane rules the notification center uses.
   */
  private playActivitySounds(previous: ActivityModel, next: ActivityModel): void {
    for (const block of Object.values(next.blocks)) {
      const before = previous.blocks[block.blockId]?.state;
      if (before === block.state) continue;
      const kind = activityAlertKind(block.state);
      const sound = soundForActivity(block.state);
      if (kind === null || sound === null) continue;
      // The first sight of a finished program is history, not news.
      if (before === undefined && block.state === 'done') continue;
      const pane = this.paneKey(block.blockId);
      if (this.paneOnScreen(pane)) continue;
      const rules = this.notify.paneState(pane);
      if (rules.muted || !rules.kinds[kind]) continue;
      this.sounds.play(sound);
    }
  }

  /** True when the person is looking at this page and at `pane` in it. */
  private paneOnScreen(pane: string): boolean {
    if (typeof document === 'undefined') return false;
    if (document.visibilityState !== 'visible') return false;
    if (typeof document.hasFocus === 'function' && !document.hasFocus()) return false;
    const state = this.focusedPaneState();
    return state !== null && `${state.sessionId}/${state.windowId ?? ''}/${state.blockId}` === pane;
  }

  private toggleActivity(): void {
    this.activityOpen = !this.activityOpen;
    this.renderActivityPanel();
    this.renderChrome();
  }

  private renderActivityPanel(): void {
    if (!this.activityOpen) {
      this.activityPanel.hidden = true;
      this.activityPanel.replaceChildren();
      return;
    }
    this.activityPanel.hidden = false;
    this.activityPanel.replaceChildren();
    const head = create('div', 'activity-head');
    head.append(create('strong', '', '활동'));
    const close = create('button', '', '닫기');
    close.type = 'button';
    close.setAttribute('aria-label', '활동 닫기');
    close.addEventListener('click', () => this.toggleActivity());
    head.append(close);
    this.activityPanel.append(head);

    const groups = activityGroups(this.activityModel);
    if (groups.length === 0) {
      this.activityPanel.append(create('p', 'activity-empty', '보고하는 프로그램이 없습니다.'));
      return;
    }
    for (const group of groups) {
      const section = create('div', 'activity-group');
      section.append(create('div', 'activity-group-title', activityLabel(group.blocks[0])));
      for (const block of group.blocks) section.append(this.activityRow(block));
      this.activityPanel.append(section);
    }
  }

  private activityRow(block: ActivityBlock): HTMLButtonElement {
    const row = create('button', 'activity-row');
    row.type = 'button';
    row.dataset.unread = String(block.unread);
    row.setAttribute('aria-label', `${activityLabel(block)}: ${block.label || block.blockId}`);
    row.append(create('strong', '', block.label || block.blockId));
    row.append(create(
      'small',
      '',
      [block.program, block.summary || block.prompt].filter((value) => value !== '').join(' · ') ||
      block.cwd ||
      activityLabel(block),
    ));
    row.addEventListener('click', () => {
      this.dispatchActivity({ type: 'mark-read', target: { blockId: block.blockId } });
      this.notify.markRead(this.paneKey(block.blockId));
      void this.client.focusBlock(block.blockId);
      this.toggleActivity();
    });
    return row;
  }

  private hasUnread(): boolean {
    return Object.values(this.activityModel.blocks).some((block) => block.unread);
  }

  // -- focus, places and palette ------------------------------------------------------------

  private blockActivity(blockId: string): ChromeActivityState {
    const block = this.activityModel.blocks[blockId];
    if (!block) return 'idle';
    if (block.state === 'blocked') return 'waiting';
    if (block.state === 'failed') return 'failed';
    if (block.state === 'working') return 'busy';
    return 'idle';
  }

  private windowActivity(window: Window): ChromeActivityState {
    let worst: ChromeActivityState = 'idle';
    const rank: Record<ChromeActivityState, number> = { idle: 0, busy: 1, waiting: 2, failed: 3 };
    for (const block of Object.values(this.activityModel.blocks)) {
      if (!this.blockInWindow(block.blockId, window)) continue;
      const state = this.blockActivity(block.blockId);
      if (rank[state] > rank[worst]) worst = state;
    }
    return worst;
  }

  private blockInWindow(blockId: string, window: Window): boolean {
    return window.layers.some((layer) => layer.blocks.some((block) => block.block_id === blockId));
  }

  private paneKey(blockId: string, sessionId?: string): string {
    const block = this.activityModel.blocks[blockId];
    const session = sessionId ?? block?.sessionId ?? this.client.selectedSessionId ?? '';
    const windowId = block?.windowId ?? this.client.view?.active_window_id ?? '';
    return `${session}/${windowId}/${blockId}`;
  }

  private async focusPaneKey(pane: string): Promise<void> {
    const blockId = pane.split('/').pop();
    if (blockId) await this.client.focusBlock(blockId);
  }

  private async selectSession(sessionId: string): Promise<void> {
    await this.client.selectSession(sessionId);
    this.places.visit({
      remote: this.client.address,
      session: sessionId,
      window: this.client.view?.active_window_id ?? null,
      block: this.focusedBlockId(),
    });
  }

  private async selectWindow(windowId: string): Promise<void> {
    await this.client.focusWindow(windowId);
    this.places.visit({
      remote: this.client.address,
      session: this.client.selectedSessionId ?? '',
      window: windowId,
      block: this.focusedBlockId(),
    });
  }

  private async closeWindow(windowId: string): Promise<void> {
    const sessionId = this.client.selectedSessionId;
    if (sessionId === null) return;
    try {
      await this.sessionActions.closeWindow(sessionId, windowId);
    } catch (error) {
      this.report(`창 닫기 실패: ${messageOf(error)}`);
    }
  }

  private async selectRemote(id: string): Promise<void> {
    const entry = this.remotes.get(id);
    if (!entry) return;
    if (id === this.activeRemoteId && this.client.status === 'ready') return;
    await this.connect(entry.address, entry.id);
  }

  private async stepPlace(direction: 'previous' | 'next'): Promise<void> {
    const place = direction === 'previous' ? this.places.back() : this.places.forward();
    if (!place) return;
    await this.applyPlace(place);
  }

  private async applyPlace(place: Place): Promise<void> {
    if (place.remote !== this.client.address) {
      const entry = this.remotes.find(place.remote);
      if (entry) await this.connect(entry.address, entry.id);
    }
    if (place.session !== '' && place.session !== this.client.selectedSessionId) {
      await this.client.selectSession(place.session);
    }
    if (place.window !== null) await this.client.focusWindow(place.window);
    if (place.block !== null) await this.client.focusBlock(place.block);
  }

  // -- palette ------------------------------------------------------------------------------

  private paletteSessions(): PaletteEntry[] {
    const remote = this.activeRemote()?.label;
    return this.client.sessions.map((session) => ({
      id: `session:${session.session_id}`,
      label: session.label || session.session_id,
      detail: remote,
      keywords: [session.session_id],
      run: () => this.selectSession(session.session_id),
    }));
  }

  private paletteTabs(): PaletteEntry[] {
    const windows = this.client.view?.windows ?? [];
    const session = this.client.sessions.find((entry) => entry.session_id === this.client.selectedSessionId);
    return windows.map((window) => ({
      id: `tab:${window.window_id ?? ''}`,
      label: window.label || window.window_id || '탭',
      detail: session?.label ?? this.client.view?.label,
      keywords: [window.window_id ?? ''],
      run: () => this.selectWindow(window.window_id ?? ''),
    }));
  }

  private paletteRemotes(): PaletteEntry[] {
    return this.remotes.list().map((entry) => ({
      id: `remote:${entry.id}`,
      label: entry.label,
      detail: entry.address,
      keywords: [entry.address],
      run: () => this.selectRemote(entry.id),
    }));
  }

  private actionAdapters(): ActionAdapters {
    return {
      client: {
        snapshot: () => this.actionSnapshot(),
        newSession: async (remoteId) => {
          if (remoteId !== this.activeRemoteId) await this.selectRemote(remoteId);
          await this.client.createSession();
        },
        focusPane: (paneId) => this.client.focusBlock(paneId),
        setFullScreen: async (paneId, fullScreen) => {
          const sessionId = this.client.selectedSessionId;
          if (sessionId === null) return;
          await this.focusControl.zoom(sessionId, { blockId: paneId, zoom: fullScreen });
        },
        resizePane: (payload) => this.client.request('session.resize_pane', payload as unknown as Record<string, unknown>),
        clearTerminal: async (paneId) => {
          const sessionId = this.client.selectedSessionId;
          if (sessionId === null) return;
          const outcome = await this.terminalActions.clear(sessionId, paneId);
          if (outcome.state === 'unsupported') throw new Error('이 서버는 화면 지우기를 지원하지 않습니다');
          if (outcome.state === 'error') throw new Error(outcome.problem.display);
        },
        resetTerminal: async (paneId) => {
          const sessionId = this.client.selectedSessionId;
          if (sessionId === null) return;
          const outcome = await this.terminalActions.reset(sessionId, paneId);
          if (outcome.state === 'unsupported') throw new Error('이 서버는 터미널 초기화를 지원하지 않습니다');
          if (outcome.state === 'error') throw new Error(outcome.problem.display);
        },
      },
      ports: {
        toggleCopyMode: (paneId) => this.toggleCopyMode(paneId),
        goToPlace: (direction) => this.stepPlace(direction),
        toast: (message) => actionToast().show(message),
      },
    };
  }

  private actionSnapshot(): ActionSnapshot {
    const active = this.activeRemoteId;
    return {
      remotes: this.remotes.list().map((entry) => ({
        id: entry.id,
        label: entry.label,
        address: entry.address,
        connected: entry.id === active && this.client.status === 'ready',
      })),
      session: this.client.selectedSessionId === null
        ? null
        : {
          id: this.client.selectedSessionId,
          window: this.actionWindow(),
          terminal: {
            clear: this.terminalActions.supports('clear'),
            reset: this.terminalActions.supports('reset'),
          },
        },
      places: { canGoBack: this.places.canGoBack, canGoForward: this.places.canGoForward },
    };
  }

  private actionWindow(): ActionWindow | null {
    const window = this.client.activeWindow();
    if (!window) return null;
    const panes: ActionPane[] = [];
    for (const layer of window.layers) {
      if (layer.state === 'minimized') continue;
      for (const block of layer.blocks) {
        if (!block.block_id) continue;
        panes.push({ id: block.block_id, label: this.client.panes.get(block.block_id)?.label ?? block.label });
      }
    }
    const tiled = window.layers.find((layer) => layer.kind === 'tiled');
    return {
      label: window.label || window.window_id || undefined,
      panes,
      focusedPaneId: window.focused_block_id ?? null,
      fullScreenPaneId: fullScreenState(window)?.blockId ?? null,
      layout: tiled?.layout ?? null,
    };
  }

  // -- menus --------------------------------------------------------------------------------

  private openRemoteMenu(id: string): void {
    const entry = this.remotes.get(id);
    if (!entry) return;
    const active = id === this.activeRemoteId;
    const entries: MenuEntry[] = [
      {
        label: active ? '연결 해제' : '연결',
        run: () => (active ? this.disconnectRemote(entry) : this.selectRemote(entry.id)),
      },
      { label: '편집…', run: () => this.openRemotesPanel(false, entry.id) },
      { label: '삭제', danger: true, run: () => this.deleteRemote(entry) },
    ];
    this.openMenu(entries, '원격 메뉴');
  }

  private disconnectRemote(entry: RemoteEntry): void {
    this.remotes.setDisconnected(entry.id, true);
    if (this.activeRemoteId === entry.id) {
      this.client.disconnect();
      this.activeRemoteId = null;
      this.remotesUi.setActive(null);
      this.render();
    }
  }

  private deleteRemote(entry: RemoteEntry): void {
    if (!window.confirm(`"${entry.label}" 원격을 목록에서 삭제할까요?`)) return;
    const active = entry.id === this.activeRemoteId;
    this.remotes.remove(entry.id);
    if (active) {
      this.client.disconnect();
      this.activeRemoteId = null;
    }
    this.render();
  }

  private openSessionMenu(session: SessionEntry): void {
    const index = this.client.sessions.findIndex((entry) => entry.session_id === session.session_id);
    if (index < 0) return;
    const entries = sessionMenuEntries(
      session,
      { index, count: this.client.sessions.length },
      {
        rename: (target) => this.renameSession(target),
        move: (target, direction) => this.moveSession(target, direction),
        close: (target) => this.closeSession(target),
        closeOthers: (target) => this.closeOtherSessions(target),
      },
    );
    this.openMenu(entries, '세션 메뉴');
  }

  private openWindowMenu(window: Window): void {
    const windows = this.client.view?.windows ?? [];
    const windowId = window.window_id;
    if (windowId === null) return;
    const index = windows.findIndex((entry) => entry.window_id === windowId);
    if (index < 0) return;
    const entries = windowMenuEntries(
      window,
      { index, count: windows.length },
      {
        rename: (target) => this.renameWindow(target),
        move: (target, direction) => this.moveWindow(target, direction),
        close: (target) => this.closeWindowById(target.window_id),
        closeOthers: (target) => this.closeOtherWindows(target),
      },
    );
    this.openMenu(entries, '창 메뉴');
  }

  private openMenu(entries: readonly MenuEntry[], label: string): void {
    const active = document.activeElement;
    this.menu.open(entries, {
      label,
      anchor: active instanceof HTMLElement ? active : null,
    });
  }

  private async renameSession(session: SessionEntry): Promise<void> {
    const label = window.prompt('세션 이름', session.label);
    if (label === null) return;
    try {
      await this.sessionActions.renameSession(session.session_id, label);
    } catch (error) {
      this.report(`이름 변경 실패: ${messageOf(error)}`);
    }
  }

  private async moveSession(session: SessionEntry, direction: 'up' | 'down'): Promise<void> {
    const index = this.client.sessions.findIndex((entry) => entry.session_id === session.session_id);
    const sessions = this.client.sessions;
    const before = direction === 'up' ? sessions[index - 1]?.session_id : sessions[index + 2]?.session_id;
    try {
      await this.sessionActions.moveSession(session.session_id, before ?? null);
    } catch (error) {
      this.report(`세션 이동 실패: ${messageOf(error)}`);
    }
  }

  private async closeSession(session: SessionEntry): Promise<void> {
    try {
      await this.sessionActions.closeSession(session.session_id);
    } catch (error) {
      this.report(`세션 닫기 실패: ${messageOf(error)}`);
    }
  }

  private async closeOtherSessions(keep: SessionEntry): Promise<void> {
    const others = this.client.sessions.filter((entry) => entry.session_id !== keep.session_id);
    await Promise.all(others.map((entry) => this.closeSession(entry)));
  }

  private async renameWindow(target: Window): Promise<void> {
    const sessionId = this.client.selectedSessionId;
    if (sessionId === null || target.window_id === null) return;
    const label = window.prompt('창 이름', target.label ?? '');
    if (label === null) return;
    try {
      await this.sessionActions.renameWindow(sessionId, target.window_id, label);
    } catch (error) {
      this.report(`창 이름 변경 실패: ${messageOf(error)}`);
    }
  }

  private async moveWindow(target: Window, direction: 'up' | 'down'): Promise<void> {
    const sessionId = this.client.selectedSessionId;
    const windowId = target.window_id;
    if (sessionId === null || windowId === null) return;
    const windows = this.client.view?.windows ?? [];
    const index = windows.findIndex((entry) => entry.window_id === windowId);
    const before = direction === 'up' ? windows[index - 1]?.window_id : windows[index + 2]?.window_id;
    try {
      await this.sessionActions.moveWindow(sessionId, windowId, before ?? null);
    } catch (error) {
      this.report(`창 이동 실패: ${messageOf(error)}`);
    }
  }

  private async closeWindowById(windowId: string | null): Promise<void> {
    if (windowId !== null) await this.closeWindow(windowId);
  }

  private async closeOtherWindows(keep: Window): Promise<void> {
    const sessionId = this.client.selectedSessionId;
    const keepId = keep.window_id;
    if (sessionId === null || keepId === null) return;
    try {
      await this.sessionActions.closeOtherWindows(sessionId, keepId, this.client.view?.windows ?? []);
    } catch (error) {
      this.report(`창 닫기 실패: ${messageOf(error)}`);
    }
  }

  // -- settings and remotes panels ----------------------------------------------------------

  private openSettings(): void {
    openSettings({ onApply: (change) => this.applySettings(change.values) });
  }

  private applySettings(values: SettingsValues): void {
    if (values.appearance.fontSize !== this.appliedFontSize) {
      this.appliedFontSize = values.appearance.fontSize;
      for (const view of this.views.values()) view.setFontSize(values.appearance.fontSize);
    }
    const visible = values.keyboard.keyBar;
    this.keybar.root.style.display = visible ? '' : 'none';
    this.keybar.setEnabled(visible);
    this.keybar.root.dataset.layout = values.keyboard.keyBarLayout;
    this.soundPreferences = {
      enabled: values.notifications.enabled && values.notifications.sounds,
      volume: values.notifications.volume,
    };
  }

  private openRemotesPanel(add = false, editId: string | null = null): void {
    this.remotesPanel.hidden = false;
    this.remotesUi.setActive(this.activeRemoteId);
    if (add) this.remotesUi.openForm(null);
    else if (editId !== null) this.remotesUi.openForm(editId);
  }

  private closeRemotesPanel(): void {
    this.remotesPanel.hidden = true;
  }

  private report(message: string): void {
    actionToast().show(message);
  }
}
