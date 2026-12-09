//! Session and window context menus: a callback-driven popup menu with roving keyboard focus,
//! outside-click dismissal, viewport clamping and ARIA menu semantics. What each menu holds is
//! built by the `sessionMenuEntries`/`windowMenuEntries` helpers from callbacks supplied by the
//! caller, so this module owns no Rex calls; wiring the menus onto the session rows and window
//! tabs belongs to src/app/app.ts.

import type { SessionEntry, Window as RexWindow } from '../rex/types';

export interface MenuCommand {
  readonly label: string;
  /** Shortcut or extra description shown muted on the right. */
  readonly hint?: string;
  readonly disabled?: boolean;
  readonly danger?: boolean;
  readonly run: () => void | Promise<void>;
}

export interface MenuSeparator {
  readonly separator: true;
}

export type MenuEntry = MenuCommand | MenuSeparator;

export const MENU_SEPARATOR: MenuSeparator = { separator: true };

export function isMenuCommand(entry: MenuEntry): entry is MenuCommand {
  return !('separator' in entry);
}

export interface MenuPoint {
  x: number;
  y: number;
}

export interface OpenMenuOptions {
  /** Pointer position in client coordinates; without it the anchor's box places the menu. */
  point?: MenuPoint;
  /** Focus returns here when the menu closes. */
  anchor?: HTMLElement | null;
  /** Accessible name of the menu, e.g. `세션 메뉴`. */
  label?: string;
}

const MENU_CLASS = 'velo-menu';
const ITEM_CLASS = 'velo-menu-item';
const SEPARATOR_CLASS = 'velo-menu-sep';
const LABEL_CLASS = 'velo-menu-label';
const HINT_CLASS = 'velo-menu-hint';
const VIEWPORT_MARGIN = 8;

const MENU_CSS = `
.${MENU_CLASS} {
  position: fixed;
  z-index: 2147483000;
  box-sizing: border-box;
  min-width: 190px;
  max-width: 320px;
  max-height: calc(100vh - ${VIEWPORT_MARGIN * 2}px);
  overflow-y: auto;
  margin: 0;
  padding: 4px;
  background: var(--surface, #191921);
  color: var(--fg, #e6e6ea);
  border: 1px solid var(--border, #2a2a33);
  border-radius: 8px;
  box-shadow: 0 8px 24px rgb(0 0 0 / 45%);
  font: 13px/1.4 ui-sans-serif, system-ui, sans-serif;
}
.${MENU_CLASS}[hidden] { display: none; }
.${ITEM_CLASS} {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  margin: 0;
  padding: 5px 8px;
  border: 0;
  border-radius: 5px;
  background: transparent;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
}
.${ITEM_CLASS}:hover:not(:disabled),
.${ITEM_CLASS}:focus {
  background: rgba(88, 196, 220, 0.2);
  background: color-mix(in srgb, var(--accent, #58c4dc) 22%, transparent);
  outline: none;
}
.${ITEM_CLASS}[data-danger='true'] .${LABEL_CLASS} { color: var(--danger, #e06c75); }
.${ITEM_CLASS}:disabled { opacity: 0.45; cursor: default; }
.${LABEL_CLASS} { flex: 1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.${HINT_CLASS} { color: var(--muted, #9a9aa6); font-size: 11px; }
.${SEPARATOR_CLASS} { height: 1px; margin: 4px 6px; background: var(--border, #2a2a33); }
.${MENU_CLASS} ::-webkit-scrollbar { width: 8px; }
`;

const styleRegistry = new WeakMap<Document, { element: HTMLStyleElement; users: number }>();

function acquireStyle(doc: Document): void {
  const tracked = styleRegistry.get(doc);
  if (tracked) {
    tracked.users += 1;
    return;
  }
  const element = doc.createElement('style');
  element.textContent = MENU_CSS;
  element.dataset.veloMenu = '';
  doc.head.append(element);
  styleRegistry.set(doc, { element, users: 1 });
}

function releaseStyle(doc: Document): void {
  const tracked = styleRegistry.get(doc);
  if (!tracked) return;
  tracked.users -= 1;
  if (tracked.users <= 0) {
    tracked.element.remove();
    styleRegistry.delete(doc);
  }
}

export class ContextMenu {
  readonly root: HTMLDivElement;
  private readonly toggleListeners = new Set<(open: boolean, anchor: HTMLElement | null) => void>();

  private readonly doc: Document;
  private readonly abort = new AbortController();
  private readonly commands: MenuCommand[] = [];
  private readonly buttons: HTMLButtonElement[] = [];
  private focusedIndex = -1;
  private anchor: HTMLElement | null = null;
  private destroyed = false;

  constructor(doc: Document = document) {
    this.doc = doc;
    acquireStyle(doc);
    this.root = doc.createElement('div');
    this.root.className = MENU_CLASS;
    this.root.setAttribute('role', 'menu');
    this.root.tabIndex = -1;
    this.root.hidden = true;
    this.root.addEventListener('keydown', (event) => this.onKeyDown(event));
    this.root.addEventListener('pointerdown', (event) => event.stopPropagation());
    doc.body.append(this.root);

    const view = doc.defaultView;
    const signal = this.abort.signal;
    doc.addEventListener('pointerdown', (event) => this.onDocumentPointerDown(event), { capture: true, signal });
    doc.addEventListener('focusin', (event) => this.onDocumentFocusIn(event), { signal });
    doc.addEventListener('scroll', (event) => this.onDocumentScroll(event), { capture: true, passive: true, signal });
    view?.addEventListener('resize', () => this.close(false), { signal });
    view?.addEventListener('blur', () => this.close(false), { signal });
  }

  get isOpen(): boolean {
    return !this.root.hidden;
  }

  /** Observes visibility changes; `anchor` is the trigger the menu opened for. Returns unsubscribe. */
  onOpenChange(listener: (open: boolean, anchor: HTMLElement | null) => void): () => void {
    this.toggleListeners.add(listener);
    return () => this.toggleListeners.delete(listener);
  }

  /** Shows `entries` at a pointer position or under `options.anchor`. Replaces an open menu. */
  open(entries: readonly MenuEntry[], options: OpenMenuOptions = {}): void {
    if (this.destroyed) return;
    this.close(false);
    if (entries.length === 0) return;

    this.commands.length = 0;
    this.buttons.length = 0;
    this.focusedIndex = -1;
    const active = this.doc.activeElement;
    this.anchor = options.anchor ?? (active && active !== this.doc.body ? (active as HTMLElement) : null);

    const children: HTMLElement[] = [];
    for (const entry of entries) {
      if (!isMenuCommand(entry)) {
        const separator = this.doc.createElement('div');
        separator.className = SEPARATOR_CLASS;
        separator.setAttribute('role', 'separator');
        children.push(separator);
        continue;
      }
      const button = this.makeButton(entry);
      this.commands.push(entry);
      this.buttons.push(button);
      children.push(button);
    }
    if (this.buttons.length === 0) return;

    this.root.setAttribute('aria-label', options.label ?? '컨텍스트 메뉴');
    this.root.replaceChildren(...children);
    this.root.hidden = false;
    this.position(options, this.anchor);
    this.focusFirstEnabled();
    this.notifyOpen(true, this.anchor);
  }

  close(restoreFocus = false): void {
    if (this.root.hidden) return;
    this.root.hidden = true;
    this.root.replaceChildren();
    this.commands.length = 0;
    this.buttons.length = 0;
    this.focusedIndex = -1;
    const target = this.anchor;
    this.anchor = null;
    this.notifyOpen(false, target);
    if (restoreFocus && target?.isConnected) target.focus();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.close(false);
    this.abort.abort();
    this.root.remove();
    this.toggleListeners.clear();
    releaseStyle(this.doc);
  }

  private makeButton(command: MenuCommand): HTMLButtonElement {
    const button = this.doc.createElement('button');
    button.type = 'button';
    button.className = ITEM_CLASS;
    button.setAttribute('role', 'menuitem');
    button.tabIndex = -1;
    if (command.danger) button.dataset.danger = 'true';
    if (command.disabled) {
      button.disabled = true;
      button.setAttribute('aria-disabled', 'true');
    }
    const label = this.doc.createElement('span');
    label.className = LABEL_CLASS;
    label.textContent = command.label;
    button.append(label);
    if (command.hint) {
      const hint = this.doc.createElement('span');
      hint.className = HINT_CLASS;
      hint.textContent = command.hint;
      button.append(hint);
    }
    button.addEventListener('click', (event) => {
      event.preventDefault();
      this.activate(command);
    });
    return button;
  }

  private activate(command: MenuCommand): void {
    if (command.disabled) return;
    this.close(true);
    void command.run();
  }

  private focusFirstEnabled(): void {
    const index = this.buttons.findIndex((button) => !button.disabled);
    if (index >= 0) this.setFocus(index);
  }

  private setFocus(index: number): void {
    if (index < 0 || index >= this.buttons.length) return;
    for (let i = 0; i < this.buttons.length; i += 1) this.buttons[i].tabIndex = i === index ? 0 : -1;
    this.focusedIndex = index;
    this.buttons[index].focus();
  }

  private moveFocus(delta: number): void {
    const count = this.buttons.length;
    if (count === 0) return;
    let index = this.focusedIndex;
    for (let step = 0; step < count; step += 1) {
      index = (index + delta + count) % count;
      if (!this.buttons[index].disabled) {
        this.setFocus(index);
        return;
      }
    }
  }

  private focusEdge(last: boolean): void {
    const order = last ? [...this.buttons].reverse() : this.buttons;
    const button = order.find((candidate) => !candidate.disabled);
    if (button) this.setFocus(this.buttons.indexOf(button));
  }

  private onKeyDown(event: KeyboardEvent): void {
    if (this.root.hidden) return;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        this.moveFocus(1);
        break;
      case 'ArrowUp':
        event.preventDefault();
        this.moveFocus(-1);
        break;
      case 'Home':
        event.preventDefault();
        this.focusEdge(false);
        break;
      case 'End':
        event.preventDefault();
        this.focusEdge(true);
        break;
      case 'Enter':
      case ' ': {
        const command = this.focusedIndex >= 0 ? this.commands[this.focusedIndex] : undefined;
        if (command) {
          event.preventDefault();
          this.activate(command);
        }
        break;
      }
      case 'Escape':
        event.preventDefault();
        event.stopPropagation();
        this.close(true);
        break;
      case 'Tab':
        // Let focus leave the menu; the browser moves on from the restored anchor.
        this.close(true);
        break;
      default:
        break;
    }
  }

  private onDocumentPointerDown(event: Event): void {
    if (this.root.hidden) return;
    const path = event.composedPath();
    if (path.includes(this.root)) return;
    this.close(false);
  }

  private onDocumentFocusIn(event: FocusEvent): void {
    if (this.root.hidden) return;
    const target = event.target;
    if (this.root.contains(target as Node | null)) return;
    this.close(false);
  }

  private onDocumentScroll(event: Event): void {
    if (this.root.hidden) return;
    const target = event.target;
    if (this.root.contains(target as Node | null)) return;
    this.close(false);
  }

  private notifyOpen(open: boolean, anchor: HTMLElement | null): void {
    for (const listener of this.toggleListeners) listener(open, anchor);
  }

  private position(options: OpenMenuOptions, anchor: HTMLElement | null): void {
    const view = this.doc.defaultView;
    const width = view?.innerWidth ?? 0;
    const height = view?.innerHeight ?? 0;
    const rect = this.root.getBoundingClientRect();
    const anchorRect = anchor?.getBoundingClientRect() ?? null;

    let x = options.point?.x ?? anchorRect?.left ?? VIEWPORT_MARGIN;
    let y = options.point?.y ?? (anchorRect ? anchorRect.bottom + 2 : VIEWPORT_MARGIN);

    if (x + rect.width > width - VIEWPORT_MARGIN) x = width - rect.width - VIEWPORT_MARGIN;
    if (x < VIEWPORT_MARGIN) x = VIEWPORT_MARGIN;
    if (y + rect.height > height - VIEWPORT_MARGIN) {
      const above = (options.point?.y ?? anchorRect?.top ?? y) - rect.height - 2;
      y = above >= VIEWPORT_MARGIN ? above : height - rect.height - VIEWPORT_MARGIN;
    }
    const maxY = height - rect.height - VIEWPORT_MARGIN;
    if (y > maxY) y = maxY;
    if (y < VIEWPORT_MARGIN) y = VIEWPORT_MARGIN;

    this.root.style.left = `${Math.round(x)}px`;
    this.root.style.top = `${Math.round(y)}px`;
  }
}

/**
 * Wires a trigger to `menu`: right-click and the keyboard context-menu key (Shift+F10) open it,
 * `aria-expanded` tracks the menu's visibility, and `aria-haspopup` is set once. Returns a
 * function that removes the wiring.
 */
export function attachContextMenu(
  trigger: HTMLElement,
  menu: ContextMenu,
  provide: (event: MouseEvent | KeyboardEvent) => readonly MenuEntry[] | null,
): () => void {
  trigger.setAttribute('aria-haspopup', 'menu');
  const unsubscribe = menu.onOpenChange((open, anchor) => {
    trigger.setAttribute('aria-expanded', open && anchor === trigger ? 'true' : 'false');
  });

  const open = (event: MouseEvent | KeyboardEvent, options: OpenMenuOptions): void => {
    const entries = provide(event);
    if (!entries || entries.length === 0) return;
    event.preventDefault();
    menu.open(entries, options);
  };

  const onContextMenu = (event: MouseEvent): void => {
    open(event, { point: { x: event.clientX, y: event.clientY }, anchor: trigger });
  };
  const onKeyDown = (event: KeyboardEvent): void => {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
    open(event, { anchor: trigger });
  };

  trigger.addEventListener('contextmenu', onContextMenu);
  trigger.addEventListener('keydown', onKeyDown);

  return () => {
    trigger.removeEventListener('contextmenu', onContextMenu);
    trigger.removeEventListener('keydown', onKeyDown);
    unsubscribe();
    trigger.removeAttribute('aria-haspopup');
    trigger.removeAttribute('aria-expanded');
  };
}

export type MoveDirection = 'up' | 'down';

export interface SessionMenuContext {
  /** Position of the session in the sorted session list. */
  index: number;
  /** Number of sessions currently listed. */
  count: number;
  /** Whether a closed session can still be restored. */
  canUndo?: boolean;
}

export interface SessionMenuCallbacks {
  rename(session: SessionEntry): void | Promise<void>;
  move(session: SessionEntry, direction: MoveDirection): void | Promise<void>;
  close(session: SessionEntry): void | Promise<void>;
  closeOthers?(session: SessionEntry): void | Promise<void>;
  undoClose?(): void | Promise<void>;
}

export function sessionMenuEntries(
  session: SessionEntry,
  context: SessionMenuContext,
  callbacks: SessionMenuCallbacks,
): MenuEntry[] {
  const entries: MenuEntry[] = [
    { label: '이름 변경…', run: () => callbacks.rename(session) },
    {
      label: '위로 이동',
      disabled: context.index <= 0,
      run: () => callbacks.move(session, 'up'),
    },
    {
      label: '아래로 이동',
      disabled: context.index >= context.count - 1,
      run: () => callbacks.move(session, 'down'),
    },
    MENU_SEPARATOR,
    { label: '닫기', danger: true, run: () => callbacks.close(session) },
  ];
  if (callbacks.closeOthers) {
    entries.push({
      label: '다른 세션 모두 닫기',
      danger: true,
      disabled: context.count < 2,
      run: () => callbacks.closeOthers?.(session),
    });
  }
  if (callbacks.undoClose) {
    entries.push(MENU_SEPARATOR, {
      label: '닫기 취소',
      disabled: context.canUndo !== true,
      run: () => callbacks.undoClose?.(),
    });
  }
  return entries;
}

export interface WindowMenuContext {
  /** Position of the window tab in the tab strip. */
  index: number;
  /** Number of window tabs currently listed. */
  count: number;
  /** Whether a closed window can still be restored. */
  canUndo?: boolean;
}

export interface WindowMenuCallbacks {
  rename(window: RexWindow): void | Promise<void>;
  move(window: RexWindow, direction: MoveDirection): void | Promise<void>;
  close(window: RexWindow): void | Promise<void>;
  closeOthers?(window: RexWindow): void | Promise<void>;
  undoClose?(): void | Promise<void>;
}

export function windowMenuEntries(
  window: RexWindow,
  context: WindowMenuContext,
  callbacks: WindowMenuCallbacks,
): MenuEntry[] {
  const entries: MenuEntry[] = [
    { label: '이름 변경…', run: () => callbacks.rename(window) },
    {
      label: '왼쪽으로 이동',
      disabled: context.index <= 0,
      run: () => callbacks.move(window, 'up'),
    },
    {
      label: '오른쪽으로 이동',
      disabled: context.index >= context.count - 1,
      run: () => callbacks.move(window, 'down'),
    },
    MENU_SEPARATOR,
    { label: '창 닫기', danger: true, run: () => callbacks.close(window) },
  ];
  if (callbacks.closeOthers) {
    entries.push({
      label: '다른 창 모두 닫기',
      danger: true,
      disabled: context.count < 2,
      run: () => callbacks.closeOthers?.(window),
    });
  }
  if (callbacks.undoClose) {
    entries.push(MENU_SEPARATOR, {
      label: '닫기 취소',
      disabled: context.canUndo !== true,
      run: () => callbacks.undoClose?.(),
    });
  }
  return entries;
}
