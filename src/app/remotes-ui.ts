//! The remotes list panel. It owns the DOM for listing, adding, editing, deleting and
//! disconnecting stored remotes; the caller owns the connection itself and only hears about it
//! through callbacks. No `app.ts` import, no global state.

import { type RemoteEntry, type RemoteStore } from '../rex/remotes';

export interface RemotesCallbacks {
  /** The operator picked (or added) a remote; the caller should connect to it. */
  onConnect?(remote: RemoteEntry): void;
  /** The operator disconnected the active remote; the caller should close the connection. */
  onDisconnect?(remote: RemoteEntry): void;
  /** Anything in the store changed, including label and icon edits. */
  onChange?(remotes: readonly RemoteEntry[]): void;
  /** The store refused an edit; the panel also shows the message inline. */
  onError?(message: string): void;
}

export interface RemotesUiOptions {
  /** Where the panel is appended; the host's existing children are kept. */
  host: HTMLElement;
  store: RemoteStore;
  callbacks?: RemotesCallbacks;
  /** The remote currently connected, highlighted and offered a disconnect action. */
  activeId?: string | null;
}

/** Korean relative wording for "마지막 연결", also used by other surfaces. */
export function formatLastConnected(at: number, now: number = Date.now()): string {
  const delta = Math.max(0, now - at);
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (delta < minute) return '방금 전';
  if (delta < hour) return `${Math.floor(delta / minute)}분 전`;
  if (delta < day) return `${Math.floor(delta / hour)}시간 전`;
  if (delta < 7 * day) return `${Math.floor(delta / day)}일 전`;
  return new Date(at).toLocaleDateString('ko-KR', { year: 'numeric', month: 'short', day: 'numeric' });
}

const STYLE = `
.vr { display: flex; flex-direction: column; gap: 6px; min-height: 0; }
.vr-head { display: flex; align-items: center; justify-content: space-between; color: var(--muted, #9a9aa6); font-size: 12px; letter-spacing: .04em; text-transform: uppercase; }
.vr-title { font-weight: 600; }
.vr-add { padding: 0 6px; }
.vr-form { display: flex; flex-direction: column; gap: 4px; padding: 6px; border: 1px solid var(--border, #2a2a33); border-radius: 6px; background: var(--surface, #191921); }
.vr-form[hidden] { display: none; }
.vr-form input { width: 100%; min-width: 0; }
.vr-form-actions { display: flex; gap: 6px; justify-content: flex-end; }
.vr-list { display: flex; flex-direction: column; gap: 2px; overflow-y: auto; margin: 0; padding: 0; list-style: none; }
.vr-item { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px; border: 1px solid transparent; border-radius: 6px; }
.vr-item.vr-active { border-color: var(--border, #2a2a33); background: var(--surface, #191921); }
.vr-open { display: flex; align-items: center; gap: 6px; width: 100%; min-width: 0; padding: 4px 6px; text-align: left; background: transparent; border-color: transparent; }
.vr-item.vr-active .vr-open { color: var(--accent, #58c4dc); }
.vr-icon { flex: none; width: 1.2em; text-align: center; }
.vr-text { display: flex; flex-direction: column; min-width: 0; }
.vr-label, .vr-address, .vr-state { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
.vr-address, .vr-state { color: var(--muted, #9a9aa6); font-size: 11px; }
.vr-item.vr-active .vr-state { color: #7ec699; }
.vr-actions { display: flex; align-items: center; gap: 2px; padding-right: 2px; }
.vr-actions button { padding: 0 5px; font-size: 11px; color: var(--muted, #9a9aa6); background: transparent; border-color: transparent; }
.vr-actions button:hover { color: var(--fg, #e6e6ea); border-color: var(--border, #2a2a33); }
.vr-empty { padding: 4px 2px; color: var(--muted, #9a9aa6); font-size: 12px; }
.vr-status { min-height: 1.2em; color: var(--muted, #9a9aa6); font-size: 11px; }
.vr-status[data-tone="error"] { color: var(--danger, #e06c75); }
`;

let panelCounter = 0;

export class RemotesUi {
  readonly element: HTMLElement;

  private readonly store: RemoteStore;
  private readonly callbacks: RemotesCallbacks;
  private readonly list: HTMLUListElement;
  private readonly form: HTMLFormElement;
  private readonly addressInput: HTMLInputElement;
  private readonly labelInput: HTMLInputElement;
  private readonly iconInput: HTMLInputElement;
  private readonly submitButton: HTMLButtonElement;
  private readonly status: HTMLDivElement;
  private readonly statusId: string;
  private readonly unsubscribe: () => void;
  private activeId: string | null;
  private editingId: string | null = null;
  private statusTimer: number | null = null;

  constructor(options: RemotesUiOptions) {
    this.store = options.store;
    this.callbacks = options.callbacks ?? {};
    this.activeId = options.activeId ?? null;
    this.statusId = `vr-status-${++panelCounter}`;

    this.element = document.createElement('section');
    this.element.className = 'vr';
    this.element.setAttribute('aria-label', '원격');

    const style = document.createElement('style');
    style.textContent = STYLE;
    this.element.append(style);

    const head = document.createElement('div');
    head.className = 'vr-head';
    const title = document.createElement('span');
    title.className = 'vr-title';
    title.textContent = '원격';
    const add = document.createElement('button');
    add.type = 'button';
    add.className = 'vr-add';
    add.textContent = '+';
    add.title = '원격 추가';
    add.setAttribute('aria-label', '원격 추가');
    add.addEventListener('click', () => this.openForm(null));
    head.append(title, add);

    this.form = document.createElement('form');
    this.form.className = 'vr-form';
    this.form.hidden = true;
    this.form.autocomplete = 'off';
    this.form.setAttribute('aria-label', '원격 추가');

    const field = (name: string, label: string, placeholder: string): HTMLInputElement => {
      const input = document.createElement('input');
      input.type = 'text';
      input.name = name;
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.placeholder = placeholder;
      input.setAttribute('aria-label', label);
      input.setAttribute('aria-describedby', this.statusId);
      return input;
    };
    this.addressInput = field('address', '원격 주소', 'https://rex.example.ts.net');
    this.addressInput.required = true;
    this.addressInput.inputMode = 'url';
    this.labelInput = field('label', '원격 라벨 (선택)', '예: 사무실 렉스');
    this.labelInput.maxLength = 60;
    this.iconInput = field('icon', '원격 아이콘 (선택)', '예: 🛠');
    this.iconInput.maxLength = 2;

    const actions = document.createElement('div');
    actions.className = 'vr-form-actions';
    this.submitButton = document.createElement('button');
    this.submitButton.type = 'submit';
    this.submitButton.textContent = '추가';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = '취소';
    cancel.setAttribute('aria-label', '원격 편집 취소');
    cancel.addEventListener('click', () => this.closeForm());
    actions.append(this.submitButton, cancel);
    this.form.append(this.addressInput, this.labelInput, this.iconInput, actions);
    this.form.addEventListener('submit', (event) => {
      event.preventDefault();
      this.submitForm();
    });

    this.list = document.createElement('ul');
    this.list.className = 'vr-list';
    this.list.setAttribute('aria-label', '원격 목록');

    this.status = document.createElement('div');
    this.status.className = 'vr-status';
    this.status.id = this.statusId;
    this.status.setAttribute('role', 'status');
    this.status.setAttribute('aria-live', 'polite');

    this.element.append(head, this.form, this.list, this.status);
    options.host.append(this.element);

    this.unsubscribe = this.store.subscribe((remotes) => {
      this.render();
      this.callbacks.onChange?.(remotes);
    });
    this.render();
  }

  /** The remote currently connected; null when nothing is connected. */
  setActive(id: string | null): void {
    if (this.activeId === id) return;
    this.activeId = id;
    this.render();
  }

  /** Re-read the store and redraw (for callers that mutate it directly). */
  refresh(): void {
    this.render();
  }

  destroy(): void {
    this.unsubscribe();
    if (this.statusTimer !== null) window.clearTimeout(this.statusTimer);
    this.statusTimer = null;
    this.element.remove();
  }

  /** Open the add or edit form; a missing entry reports instead of opening. */
  openForm(id: string | null): void {
    const entry = id === null ? null : this.store.get(id);
    if (id !== null && entry === null) {
      this.report('원격을 찾을 수 없습니다', 'error');
      return;
    }
    this.editingId = id;
    this.addressInput.value = entry?.address ?? '';
    this.labelInput.value = entry?.label ?? '';
    this.iconInput.value = entry?.icon ?? '';
    this.addressInput.removeAttribute('aria-invalid');
    this.form.hidden = false;
    this.form.setAttribute('aria-label', entry === null ? '원격 추가' : `${entry.label} 편집`);
    this.submitButton.textContent = entry === null ? '추가' : '저장';
    this.addressInput.focus();
  }

  private closeForm(): void {
    this.form.hidden = true;
    this.editingId = null;
    this.addressInput.value = '';
    this.labelInput.value = '';
    this.iconInput.value = '';
    this.addressInput.removeAttribute('aria-invalid');
    this.submitButton.textContent = '추가';
  }

  private submitForm(): void {
    const address = this.addressInput.value;
    const label = this.labelInput.value;
    const icon = this.iconInput.value;
    try {
      if (this.editingId === null) {
        const added = this.store.add({ address, label, icon });
        this.closeForm();
        this.choose(added.id);
        this.report(`${added.label} 원격을 추가했습니다`);
      } else {
        const updated = this.store.update(this.editingId, { address, label, icon });
        if (updated === null) throw new Error('원격을 찾을 수 없습니다');
        this.closeForm();
        this.report(`${updated.label} 원격을 저장했습니다`);
      }
      this.addressInput.removeAttribute('aria-invalid');
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      this.addressInput.setAttribute('aria-invalid', 'true');
      this.report(message, 'error');
    }
  }

  private choose(id: string): void {
    const entry = this.store.get(id);
    if (entry === null) return;
    if (entry.disconnected) this.store.setDisconnected(id, false);
    this.setActive(id);
    this.callbacks.onConnect?.(this.store.get(id) ?? entry);
  }

  private disconnect(entry: RemoteEntry): void {
    const updated = this.store.setDisconnected(entry.id, true);
    if (updated === null) return;
    this.report(`${entry.label} 연결을 해제했습니다`);
    this.callbacks.onDisconnect?.(updated);
  }

  private remove(entry: RemoteEntry): void {
    if (!window.confirm(`"${entry.label}" 원격을 목록에서 삭제할까요?`)) return;
    const wasActive = entry.id === this.activeId;
    if (wasActive) this.activeId = null;
    if (!this.store.remove(entry.id)) {
      if (wasActive) this.activeId = entry.id;
      return;
    }
    if (this.editingId === entry.id) this.closeForm();
    this.report(`${entry.label} 원격을 삭제했습니다`);
    if (wasActive) this.callbacks.onDisconnect?.(entry);
  }

  private render(): void {
    if (this.editingId !== null && this.store.get(this.editingId) === null) this.closeForm();
    this.list.replaceChildren();
    const entries = this.store.list();
    if (entries.length === 0) {
      const empty = document.createElement('li');
      empty.className = 'vr-empty';
      empty.textContent = '저장된 원격이 없습니다. + 로 추가하세요.';
      this.list.append(empty);
      return;
    }
    for (const entry of entries) this.list.append(this.renderItem(entry));
  }

  private renderItem(entry: RemoteEntry): HTMLLIElement {
    const active = entry.id === this.activeId;
    const item = document.createElement('li');
    item.className = 'vr-item';
    if (active) item.classList.add('vr-active');

    const state = entry.disconnected
      ? '연결 해제됨'
      : active
        ? '연결됨'
        : entry.lastConnected === null
          ? '연결 기록 없음'
          : `마지막 연결 ${formatLastConnected(entry.lastConnected)}`;

    const open = document.createElement('button');
    open.type = 'button';
    open.className = 'vr-open';
    open.setAttribute('aria-label', `${entry.label}, ${entry.address}, ${state}. 이 원격으로 연결`);
    if (active) open.setAttribute('aria-current', 'true');

    const icon = document.createElement('span');
    icon.className = 'vr-icon';
    icon.setAttribute('aria-hidden', 'true');
    icon.textContent = entry.icon || (Array.from(entry.label)[0] ?? '?');

    const text = document.createElement('span');
    text.className = 'vr-text';
    const label = document.createElement('span');
    label.className = 'vr-label';
    label.textContent = entry.label;
    const address = document.createElement('span');
    address.className = 'vr-address';
    address.textContent = entry.address;
    address.title = entry.address;
    const stateLine = document.createElement('span');
    stateLine.className = 'vr-state';
    stateLine.textContent = state;
    text.append(label, address, stateLine);
    open.append(icon, text);
    open.addEventListener('click', () => this.choose(entry.id));

    const actions = document.createElement('div');
    actions.className = 'vr-actions';
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.textContent = '편집';
    edit.setAttribute('aria-label', `${entry.label} 편집`);
    edit.addEventListener('click', () => this.openForm(entry.id));
    actions.append(edit);
    if (active) {
      const disconnect = document.createElement('button');
      disconnect.type = 'button';
      disconnect.textContent = '연결 해제';
      disconnect.setAttribute('aria-label', `${entry.label} 연결 해제`);
      disconnect.addEventListener('click', () => this.disconnect(entry));
      actions.append(disconnect);
    }
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.textContent = '삭제';
    remove.setAttribute('aria-label', `${entry.label} 삭제`);
    remove.addEventListener('click', () => this.remove(entry));
    actions.append(remove);

    item.append(open, actions);
    return item;
  }

  private report(message: string, tone: 'info' | 'error' = 'info'): void {
    if (this.statusTimer !== null) {
      window.clearTimeout(this.statusTimer);
      this.statusTimer = null;
    }
    this.status.textContent = message;
    if (tone === 'error') {
      this.status.dataset.tone = 'error';
      this.callbacks.onError?.(message);
    } else {
      delete this.status.dataset.tone;
    }
    this.statusTimer = window.setTimeout(() => {
      this.status.textContent = '';
      delete this.status.dataset.tone;
      this.statusTimer = null;
    }, tone === 'error' ? 8000 : 4000);
  }
}
