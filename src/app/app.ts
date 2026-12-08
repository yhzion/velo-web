//! The page's shell: connect form, session list, tabs, and the panes of the active window.

import type { Core } from '../core/loader';
import { RexClient, savedAddress } from '../rex/client';
import type { LayoutNode, Window } from '../rex/types';
import { TerminalView } from '../term/view';

function element<T extends HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`#${id} is missing from index.html`);
  return found as T;
}

export class App {
  readonly client: RexClient;
  private readonly views = new Map<string, TerminalView>();
  private readonly address: HTMLInputElement;
  private readonly connectButton: HTMLButtonElement;
  private readonly connection: HTMLDivElement;
  private readonly sessions: HTMLUListElement;
  private readonly newSession: HTMLButtonElement;
  private readonly tabs: HTMLDivElement;
  private readonly panes: HTMLDivElement;
  private readonly empty: HTMLDivElement;
  private readonly remoteAddress: HTMLSpanElement;
  private readonly disconnectButton: HTMLButtonElement;
  private readonly splitH: HTMLButtonElement;
  private readonly splitV: HTMLButtonElement;
  private readonly closePane: HTMLButtonElement;
  private readonly toolbar: HTMLDivElement;

  constructor(core: Core) {
    this.client = new RexClient(core);
    this.address = element('address');
    this.connectButton = element('connect-button');
    this.connection = element('connection');
    this.sessions = element('sessions');
    this.newSession = element('new-session');
    this.tabs = element('tabs');
    this.panes = element('panes');
    this.empty = element('empty');
    this.remoteAddress = element('remote-address');
    this.disconnectButton = element('disconnect');
    this.splitH = element('split-h');
    this.splitV = element('split-v');
    this.closePane = element('close-pane');
    this.toolbar = element('toolbar');

    this.address.value = savedAddress() || window.location.origin;
    element('connect-form').addEventListener('submit', (event) => {
      event.preventDefault();
      void this.connect();
    });
    this.newSession.addEventListener('click', () => void this.client.createSession());
    element('new-tab').addEventListener('click', () => void this.client.newWindow());
    this.splitH.addEventListener('click', () => void this.split('horizontal'));
    this.splitV.addEventListener('click', () => void this.split('vertical'));
    this.closePane.addEventListener('click', () => void this.closeFocused());
    this.disconnectButton.addEventListener('click', () => this.client.disconnect());
    element('font-down').addEventListener('click', () => this.focusedView()?.adjustFontSize(-1));
    element('font-up').addEventListener('click', () => this.focusedView()?.adjustFontSize(1));
    element('copy-mode').addEventListener('click', () => this.focusedView()?.toggleCopyMode());
    window.addEventListener('keydown', (event) => {
      if (event.ctrlKey && event.shiftKey && event.key === 'F10') {
        event.preventDefault();
        this.focusedView()?.toggleCopyMode();
      }
    });

    this.client.subscribe(() => this.render());
    this.render();
  }

  private async connect(): Promise<void> {
    const address = this.address.value.trim();
    if (address === '') return;
    this.connectButton.disabled = true;
    try {
      await this.client.connect(address);
    } catch {
      // The status line shows the reason.
    } finally {
      this.connectButton.disabled = false;
    }
  }

  private focusedView(): TerminalView | null {
    const window = this.client.activeWindow();
    const focused = window?.focused_block_id;
    if (focused) return this.views.get(focused) ?? null;
    for (const view of this.views.values()) return view;
    return null;
  }

  private async split(direction: 'horizontal' | 'vertical'): Promise<void> {
    const window = this.client.activeWindow();
    const focused = window?.focused_block_id;
    if (focused) await this.client.newSplit(focused, direction);
  }

  private async closeFocused(): Promise<void> {
    const window = this.client.activeWindow();
    const focused = window?.focused_block_id;
    if (focused) await this.client.closeBlock(focused);
  }

  private render(): void {
    this.connection.textContent = this.connectionText();
    this.connection.className = this.client.status === 'ready' ? 'ready' : this.client.status === 'error' ? 'error' : '';
    this.remoteAddress.textContent = this.client.status === 'ready' ? this.client.address : '';
    this.disconnectButton.hidden = this.client.status === 'idle';
    this.newSession.disabled = this.client.status !== 'ready';

    this.renderSessions();
    this.renderTabs();
    this.renderPanes();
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
      button.addEventListener('click', () => void this.client.selectSession(session.session_id));
      item.append(button);
      this.sessions.append(item);
    }
  }

  private renderTabs(): void {
    this.tabs.replaceChildren();
    const windows = this.client.view?.windows ?? [];
    for (const window of windows) {
      const button = document.createElement('button');
      button.type = 'button';
      button.role = 'tab';
      button.textContent = window.label || window.window_id || '탭';
      button.title = window.window_id ?? '';
      if (window.window_id === this.client.view?.active_window_id) button.classList.add('active');
      button.addEventListener('click', () => {
        if (window.window_id) void this.client.focusWindow(window.window_id);
      });
      this.tabs.append(button);
    }
  }

  private renderPanes(): void {
    const window = this.client.activeWindow();
    this.panes.replaceChildren();
    const mounted = new Set<string>();
    if (window) this.renderWindow(window, mounted);
    this.empty.hidden = window !== null;
    this.splitH.disabled = this.splitV.disabled = this.closePane.disabled = window?.focused_block_id == null;
    this.toolbar.dataset.window = window?.window_id ?? '';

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
    const state = this.client.panes.get(blockId);
    if (!state) return;
    const slot = document.createElement('div');
    slot.className = 'pane-slot';
    const [x, y, w, h] = node.rect;
    slot.style.left = `${x * 100}%`;
    slot.style.top = `${y * 100}%`;
    slot.style.width = `${w * 100}%`;
    slot.style.height = `${h * 100}%`;
    let view = this.views.get(blockId);
    if (!view) {
      view = new TerminalView(this.client, state);
      this.views.set(blockId, view);
    }
    view.root.classList.toggle('focused', focused === blockId);
    slot.append(view.root);
    parent.append(slot);
    mounted.add(blockId);
  }
}
