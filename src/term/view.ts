//! One terminal pane on screen: a canvas fed by the client's wasm Pane, key and IME input
//! routed to the block, and the grid sized to the space the layout gives it.
//!
//! The pane is also the place the per-pane tools live (#104): a link under the pointer is
//! underlined and a tap on it opens the address (a remote loopback goes through the page's
//! `/forward` proxy, a path downloads through the Rex data stream), the find bar searches the
//! screen and marks its matches, file paste and drop upload to the terminal's machine, and the
//! context menu offers the link, clear and reset commands beside copy/paste.
//!
//! Everything that needs the Rex control connection arrives through {@link TerminalViewHost}.
//! `RexClient` supplies it once its public `request`/`dataUrl`/`negotiatedRevision` surface
//! lands (#103); a view built without a host keeps its local tools and reports the command as
//! unavailable instead of pretending it ran.

import type { RexClient, PaneState } from '../rex/client';
import type { Frame } from '../core/loader';
import { drawFrame, measureMetrics, type DrawOptions, type Metrics } from './render';
import { androidKeyCode, terminalKey, type KeyInput } from './keys';
import { ClickCount, SelectionHandles, moveSelectionHandle, selectionBounds, type SelectionBounds, type SelectionEnd } from './selection';
import { linkAtPoint, scanLinks, type FrameLink } from './links';
import { FindState, findPlaceholder, type FindDirection, type FindPane, type FindResult } from './find';
import {
  fileFromClipboardItem,
  fileFromPaste,
  uploadFiles,
  uploadsFromFiles,
  type UploadControl,
  type UploadFile,
  type UploadHandle,
} from './upload';
import { downloadFile, saveDownloaded, type DownloadControl, type DownloadHandle } from '../rex/download';
import { forwardUrl, targetFromLinkAction } from '../app/ports';
import { TerminalActions, type TerminalCommand } from './terminal-actions';
import { KeyBar, type KeyBarHost } from './keybar';
import { readSettingsDocument, updateSettingsDocument } from '../app/settings-store';
import './view.css';

const LINK_MARK_MS = 700;
const LINK_SLOP_PX = 8;

/**
 * The Rex control surface a pane's tools send through. `RexClient` provides it publicly once
 * the client hook integration (#103) lands; a caller may also pass a narrower adapter of its
 * own. The members are the ones `TerminalActions`, upload and download need.
 */
export interface TerminalViewHost {
  request<T = unknown>(method: string, payload?: Record<string, unknown>): Promise<T>;
  /** The server's data socket URL, `wss://…/api/data`; empty before a connection. */
  readonly dataUrl: string;
  /** The revision the welcome negotiated, or 0 before one arrives. */
  readonly negotiatedRevision?: number;
}

/** The host a view uses when it was built without one and the client exposes none. */
const OFFLINE_HOST: TerminalViewHost = {
  dataUrl: '',
  negotiatedRevision: 0,
  request: () => Promise.reject(new Error('서버에 연결되어 있지 않습니다')),
};

/**
 * The client itself is the host: since #103 it exposes `request`, `dataUrl` and
 * `negotiatedRevision` publicly. A client built without that surface (a hermetic harness)
 * falls back to the offline host, which refuses rather than pretending a command ran.
 */
function hostFromClient(client: RexClient): TerminalViewHost {
  return typeof (client as unknown as Partial<TerminalViewHost>).request === 'function' ? client : OFFLINE_HOST;
}

/** One glyph run in a frame row, and the column it starts at. */
interface GridGlyph {
  col: number;
  width: number;
  text: string;
}

/** A find hit on the visible screen, in frame cells. */
interface GridMatch {
  row: number;
  start: number;
  end: number;
}

const decoder = new TextDecoder();

/** The frame's rows as text plus the glyph runs that produced it, for find. */
function frameRows(frame: Frame): GridGlyph[][] {
  const view = frame.cells.view;
  const text = frame.cells.text;
  const rows: GridGlyph[][] = [];
  for (let y = 0; y < frame.summary.rows; y++) {
    const glyphs: GridGlyph[] = [];
    for (let x = 0; x < frame.summary.cols; x++) {
      const base = (y * frame.summary.cols + x) * 24;
      const flags = view.getUint32(base + 8, true);
      const span = view.getUint8(base + 12);
      const textOff = view.getUint32(base + 16, true);
      const textLen = view.getUint32(base + 20, true);
      const invisible = (flags & 32) !== 0;
      // A continuation cell belongs to the wide glyph before it; an invisible cell prints nothing.
      if (span === 0) continue;
      const glyph = invisible || textLen === 0 ? ' ' : decoder.decode(text.subarray(textOff, textOff + textLen));
      glyphs.push({ col: x, width: span === 2 ? 2 : 1, text: glyph });
    }
    rows.push(glyphs);
  }
  return rows;
}

export class TerminalView {
  readonly root: HTMLDivElement;
  /** What the app's key bar talks to while this pane has the keys (#24/#104). */
  readonly keyBarHost: KeyBarHost;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly ime: HTMLTextAreaElement;
  private readonly status: HTMLDivElement;
  private readonly scrollBadge: HTMLButtonElement;
  private readonly copyHint: HTMLDivElement;
  private readonly menu: HTMLDivElement;
  private readonly title: HTMLDivElement;
  private readonly findBar: HTMLDivElement;
  private readonly findInput: HTMLInputElement;
  private readonly findStatus: HTMLSpanElement;
  private readonly findPrev: HTMLButtonElement;
  private readonly findNext: HTMLButtonElement;
  private readonly notice: HTMLDivElement;
  private readonly noticeText: HTMLSpanElement;
  private readonly noticeCancel: HTMLButtonElement;
  private readonly filePicker: HTMLInputElement;
  private metrics: Metrics;
  private fontPx: number;
  private dpr = 1;
  private cols = 0;
  private rows = 0;
  private lastGeneration = -1n;
  private blinkOn = true;
  private raf = 0;
  private resizeTimer = 0;
  private destroyed = false;
  private copyMode = false;
  private selecting = false;
  private paneCellW = 1;
  private paneCellH = 1;
  private readonly abort = new AbortController();
  private hintTimer = 0;

  /** The grips over the core's range, and the DOM knobs that draw them. */
  private readonly selection = new SelectionHandles();
  private readonly startGrip: HTMLSpanElement;
  private readonly endGrip: HTMLSpanElement;
  /** The last drag's point in core px: an autoscroll tick extends the range there. */
  private pointerPoint = { x: 0, y: 0 };
  private readonly clicks = new ClickCount();
  private clickCount = 1;
  private downX = 0;
  private downY = 0;
  private downShift = false;
  private movedOff = false;
  private grabbed: SelectionEnd | null = null;
  /** A press on a grip waits for a move: released in place, it is a tap at that text. */
  private pendingGrip: SelectionEnd | null = null;
  private gripDown = { x: 0, y: 0 };
  /** The other end's cell centre when the grip was taken: a rebuild keeps it, never re-derives it. */
  private gripAnchor = { x: 0, y: 0 };
  private edgeScrollTimer = 0;
  private selectionDirty = true;
  private selectionShown = false;

  /** The Rex control surface the pane's actions, upload and download use. */
  private readonly host: TerminalViewHost;
  private readonly actions: TerminalActions;
  private keyBarMounted: KeyBar | null = null;
  private upload: UploadHandle | null = null;
  private download: DownloadHandle | null = null;
  private noticeTimer = 0;
  private noticeCancelAction: (() => void) | null = null;
  private menuPoint = { x: 0, y: 0 };

  /** The frame's links for the current generation, and the point's link while it is under the pointer. */
  private linksGeneration = -1n;
  private frameLinks: FrameLink[] = [];
  private hoverLink: FrameLink | null = null;
  /** The link a press is on, and the link whose cells stay underlined after its tap. */
  private pressedLink: FrameLink | null = null;
  private markedLink: FrameLink | null = null;
  private markTimer = 0;
  private lastLinkTap = 0;

  /** The find bar's state over the visible screen: the core's wasm ABI has no find yet. */
  private findMatches: GridMatch[] = [];
  private findIndex = -1;
  private findGeneration = -1n;
  private readonly findAdapter: FindPane = {
    find: (needle, direction) => this.findInScreen(needle, direction),
  };
  private readonly findState = new FindState(this.findAdapter);

  constructor(
    private readonly client: RexClient,
    private readonly state: PaneState,
    host?: TerminalViewHost | null,
  ) {
    this.host = host ?? hostFromClient(client);
    const control = this.host;
    this.actions = new TerminalActions({
      get negotiatedRevision() {
        return control.negotiatedRevision ?? 0;
      },
      request: (method, payload) => control.request(method, payload),
    });
    this.fontPx = readSettingsDocument().appearance.fontSizePx;
    this.root = document.createElement('div');
    this.root.className = 'pane';
    this.root.dataset.blockId = state.blockId;

    this.canvas = document.createElement('canvas');
    this.canvas.className = 'pane-canvas';
    this.canvas.tabIndex = 0;

    this.ime = document.createElement('textarea');
    this.ime.className = 'pane-ime';
    this.ime.autocapitalize = 'off';
    this.ime.autocomplete = 'off';
    this.ime.spellcheck = false;
    this.ime.setAttribute('aria-label', '터미널 입력');

    this.status = document.createElement('div');
    this.status.className = 'pane-status';

    this.scrollBadge = document.createElement('button');
    this.scrollBadge.type = 'button';
    this.scrollBadge.className = 'pane-scroll';
    this.scrollBadge.hidden = true;
    this.scrollBadge.title = '맨 아래로';
    this.scrollBadge.addEventListener('click', () => this.scrollToBottom());

    this.copyHint = document.createElement('div');
    this.copyHint.className = 'copy-hint';
    this.copyHint.hidden = true;
    this.copyHint.textContent = 'COPY MODE · 방향키 이동 · Shift 확장 · Ctrl+A 전체 · Ctrl+C 복사 · Esc 종료';

    const find = this.buildFindBar();
    this.findBar = find.bar;
    this.findInput = find.input;
    this.findStatus = find.status;
    this.findPrev = find.prev;
    this.findNext = find.next;

    const notice = this.buildNotice();
    this.notice = notice.bar;
    this.noticeText = notice.text;
    this.noticeCancel = notice.cancel;

    this.filePicker = document.createElement('input');
    this.filePicker.type = 'file';
    this.filePicker.multiple = true;
    this.filePicker.className = 'pane-file';
    this.filePicker.tabIndex = -1;
    this.filePicker.setAttribute('aria-hidden', 'true');
    this.filePicker.addEventListener('change', () => {
      const files = uploadsFromFiles(this.filePicker.files);
      this.filePicker.value = '';
      this.startUpload(files);
    });

    this.menu = document.createElement('div');
    this.menu.className = 'pane-menu';
    this.menu.hidden = true;

    this.title = document.createElement('div');
    this.title.className = 'pane-title';
    this.title.textContent = state.label;

    this.startGrip = document.createElement('span');
    this.startGrip.className = 'selection-handle start';
    this.startGrip.hidden = true;
    this.startGrip.setAttribute('aria-hidden', 'true');
    this.endGrip = document.createElement('span');
    this.endGrip.className = 'selection-handle end';
    this.endGrip.hidden = true;
    this.endGrip.setAttribute('aria-hidden', 'true');

    this.keyBarHost = {
      key: (input: KeyInput) => this.sendKey(input.keyCode, input.meta, input.unicode, input.action),
      text: (text: string) => this.writeInput(text),
    };

    this.root.append(
      this.title,
      this.findBar,
      this.canvas,
      this.status,
      this.scrollBadge,
      this.copyHint,
      this.notice,
      this.menu,
      this.ime,
      this.filePicker,
      this.startGrip,
      this.endGrip,
    );
    this.ctx = this.canvas.getContext('2d', { alpha: false }) as CanvasRenderingContext2D;
    this.metrics = measureMetrics(this.ctx, this.fontPx);
    this.bindInput();
    this.bindDrop();
    this.observe();
    this.loop();
    // The terminal creator's clear/reset grants are read once the pane exists; the menu asks
    // again when it opens, so a link whose revision moved is re-read rather than trusted.
    void this.actions.refreshCapabilities();
  }

  /** The find bar under the title: query field, step buttons and the match line. */
  private buildFindBar(): {
    bar: HTMLDivElement;
    input: HTMLInputElement;
    status: HTMLSpanElement;
    prev: HTMLButtonElement;
    next: HTMLButtonElement;
  } {
    const bar = document.createElement('div');
    bar.className = 'pane-find';
    bar.hidden = true;

    const input = document.createElement('input');
    input.type = 'text';
    input.className = 'pane-find-input';
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.placeholder = findPlaceholder(this.state.label);
    input.setAttribute('aria-label', '찾기');

    const prev = document.createElement('button');
    prev.type = 'button';
    prev.className = 'pane-find-step pane-find-prev';
    prev.textContent = '↑';
    prev.title = '이전 일치';
    prev.setAttribute('aria-label', '이전 일치');
    prev.disabled = true;

    const next = document.createElement('button');
    next.type = 'button';
    next.className = 'pane-find-step pane-find-next';
    next.textContent = '↓';
    next.title = '다음 일치';
    next.setAttribute('aria-label', '다음 일치');
    next.disabled = true;

    const close = document.createElement('button');
    close.type = 'button';
    close.className = 'pane-find-close';
    close.textContent = '×';
    close.title = '검색 닫기';
    close.setAttribute('aria-label', '검색 닫기');

    const status = document.createElement('span');
    status.className = 'pane-find-status';
    status.setAttribute('aria-live', 'polite');

    const row = document.createElement('div');
    row.className = 'pane-find-row';
    row.append(input, prev, next, close);
    bar.append(row, status);

    input.addEventListener('input', () => {
      this.findState.setQuery(input.value);
      this.updateFind();
      this.redraw();
    });
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.closeFind();
        return;
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        this.stepFind(event.shiftKey ? -1 : 1);
      }
    });
    prev.addEventListener('click', () => this.stepFind(-1));
    next.addEventListener('click', () => this.stepFind(1));
    close.addEventListener('click', () => this.closeFind());
    return { bar, input, status, prev, next };
  }

  /** The strip that shows an upload or download while it runs, with its cancel action. */
  private buildNotice(): { bar: HTMLDivElement; text: HTMLSpanElement; cancel: HTMLButtonElement } {
    const bar = document.createElement('div');
    bar.className = 'pane-notice';
    bar.hidden = true;
    const text = document.createElement('span');
    text.className = 'pane-notice-text';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'pane-notice-cancel';
    cancel.textContent = '취소';
    cancel.title = '취소';
    cancel.hidden = true;
    cancel.addEventListener('click', () => {
      const action = this.noticeCancelAction;
      this.noticeCancelAction = null;
      this.hideNotice();
      action?.();
    });
    bar.append(text, cancel);
    return { bar, text, cancel };
  }

  private bindInput(): void {
    this.root.addEventListener('pointerdown', (event) => {
      if (event.target === this.ime || this.findBar.contains(event.target as Node)) return;
      this.focus();
    });

    this.ime.addEventListener('keydown', (event) => {
      if (event.ctrlKey && !event.altKey && event.key.toLowerCase() === 'f') {
        event.preventDefault();
        this.openFind();
        return;
      }
      if (this.copyMode) {
        event.preventDefault();
        if (this.findState.active && event.key === 'Escape') {
          this.closeFind();
          return;
        }
        if (event.key === 'Escape') {
          this.exitCopyMode();
          return;
        }
        if (!event.ctrlKey && !event.altKey && event.key === '/') {
          this.openFind();
          return;
        }
        if (event.ctrlKey && event.key.toLowerCase() === 'c') {
          void this.copySelection();
          return;
        }
        if (event.ctrlKey && event.key.toLowerCase() === 'a') {
          this.state.pane.copyModeKey(29, false);
          this.selectionDirty = true;
          this.redraw();
          return;
        }
        const code = androidKeyCode(event);
        if (code === 19 || code === 20 || code === 21 || code === 22 || code === 92 || code === 93 || code === 122 || code === 123) {
          this.state.pane.copyModeKey(code, event.shiftKey);
          this.selectionDirty = true;
          this.redraw();
        }
        return;
      }
      const input = terminalKey(event);
      if (!input) return;
      event.preventDefault();
      this.sendKey(input.keyCode, input.meta, input.unicode, input.action);
    });

    this.ime.addEventListener('input', () => {
      const value = this.ime.value;
      this.ime.value = '';
      if (!value || this.copyMode) return;
      this.writeInput(value.replace(/\n/g, '\r'));
    });

    this.ime.addEventListener('beforeinput', (event) => {
      if (event.inputType !== 'deleteContentBackward') return;
      event.preventDefault();
      this.sendKey(67, 0, 0, 0);
    });

    this.ime.addEventListener('paste', (event) => {
      const data = event.clipboardData;
      const text = data?.getData('text/plain') ?? '';
      if (text) {
        event.preventDefault();
        this.client.writeTo(this.state.blockId, text);
        this.snapToBottom();
        return;
      }
      // A pasted image or file is an upload; the server types the committed path in.
      const file = fileFromPaste(data);
      if (file) {
        event.preventDefault();
        this.startUpload([file]);
        return;
      }
      if (data && Array.from(data.files ?? []).length > 0) {
        event.preventDefault();
        this.startUpload(uploadsFromFiles(data.files));
        return;
      }
      // Chrome may hand a screenshot paste no file in the event; the async clipboard still has it.
      event.preventDefault();
      void this.pasteClipboardFiles();
    });

    this.canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      const step = event.deltaMode === 1 ? 1 : Math.max(1, Math.round(Math.abs(event.deltaY) / 40));
      this.scrollByRows(event.deltaY < 0 ? -step : step);
    }, { passive: false });

    let touchY = 0;
    this.canvas.addEventListener('touchstart', (event) => {
      if (event.touches.length === 1) touchY = event.touches[0].clientY;
    }, { passive: true });
    this.canvas.addEventListener('touchmove', (event) => {
      if (event.touches.length !== 1) return;
      event.preventDefault();
      const dy = event.touches[0].clientY - touchY;
      touchY = event.touches[0].clientY;
      // Dragging down follows the finger into older rows: a negative viewport delta.
      const rows = Math.trunc(dy / this.metrics.cellH);
      if (rows !== 0) this.scrollByRows(-rows);
    }, { passive: false });

    this.canvas.addEventListener('pointerdown', (event) => {
      if (event.button !== 0) return;
      if (!event.isPrimary) {
        // A second finger is not this pane's gesture: it starts a new run of taps instead.
        this.clicks.reset();
        this.selecting = false;
        this.grabbed = null;
        this.pressedLink = null;
        this.stopEdgeScroll();
        return;
      }
      this.focus();
      const surface = this.surfacePoint(event);
      // A touch's PointerEvent reports detail 1 every time: the count that makes a word or a
      // line of the second and third tap is this pane's. A tap that is part of a run never
      // takes a grip: the grips the earlier tap drew can sit under the same finger.
      const count = this.clicks.press(event.timeStamp, surface.x, surface.y);
      this.clickCount = count;
      this.downX = surface.x;
      this.downY = surface.y;
      this.downShift = event.shiftKey;
      this.canvas.setPointerCapture(event.pointerId);
      const grip = count === 1 ? this.selection.hit(surface.x, surface.y) : null;
      if (grip) {
        // It may be a grip's drag or the next tap of a run: only a move tells them apart.
        this.pendingGrip = grip;
        this.gripDown = surface;
        this.pressedLink = null;
        event.preventDefault();
        return;
      }
      // A tap on a link opens it unless this press starts a selection (Android's pressLink rule).
      this.pressedLink = count === 1 && !this.copyMode ? this.linkAtSurface(surface.x, surface.y) : null;
      this.selecting = true;
      this.movedOff = false;
      const point = this.panePoint(event);
      this.pointerPoint = point;
      const bits = this.state.pane.pointerSelect(0, point.x, point.y, this.clickCount, event.shiftKey);
      if ((bits & 1) !== 0) this.pressedLink = null;
      this.selectionDirty = true;
      this.redraw();
      event.preventDefault();
    });
    this.canvas.addEventListener('pointermove', (event) => {
      if (this.pendingGrip) {
        const surface = this.surfacePoint(event);
        if (Math.hypot(surface.x - this.gripDown.x, surface.y - this.gripDown.y) <= 8) return;
        this.grabbed = this.pendingGrip;
        this.pendingGrip = null;
        this.clicks.reset();
        this.selection.grab(this.grabbed, this.gripDown.x, this.gripDown.y);
        this.gripAnchor = this.keptEndPoint(this.grabbed);
        this.dragGrip(event);
        return;
      }
      if (this.grabbed) {
        this.dragGrip(event);
        return;
      }
      if (!this.selecting) {
        this.hoverAt(this.surfacePoint(event));
        return;
      }
      const surface = this.surfacePoint(event);
      // A move within a tap's reach is still that tap's: it neither drags nor splits a double tap.
      if (!this.movedOff && Math.hypot(surface.x - this.downX, surface.y - this.downY) <= LINK_SLOP_PX) return;
      if (!this.movedOff) {
        this.movedOff = true;
        this.clicks.reset();
        this.pressedLink = null;
      }
      const point = this.panePoint(event);
      this.pointerPoint = point;
      const bits = this.state.pane.pointerSelect(1, point.x, point.y, this.clickCount, false);
      this.setEdgeScroll((bits & 6) !== 0);
      this.selectionDirty = true;
      this.redraw();
    });
    const release = (event: PointerEvent): void => {
      if (event.type === 'pointercancel') {
        this.pendingGrip = null;
        this.grabbed = null;
        this.selecting = false;
        this.pressedLink = null;
        this.stopEdgeScroll();
        return;
      }
      if (this.pendingGrip) {
        // A press on a grip that did not move is a tap on the text under it.
        this.pendingGrip = null;
        const point = this.panePoint(event);
        this.pointerPoint = point;
        this.state.pane.pointerSelect(0, point.x, point.y, this.clickCount, this.downShift);
        this.state.pane.pointerSelect(2, point.x, point.y, this.clickCount, false);
        this.selectionDirty = true;
        this.redraw();
        return;
      }
      if (this.grabbed) {
        this.grabbed = null;
        this.selectionDirty = true;
        this.redraw();
        return;
      }
      if (!this.selecting) return;
      this.selecting = false;
      this.stopEdgeScroll();
      const point = this.panePoint(event);
      this.state.pane.pointerSelect(2, point.x, point.y, this.clickCount, false);
      const link = this.pressedLink;
      this.pressedLink = null;
      const surface = this.surfacePoint(event);
      const tapped = !this.movedOff && Math.hypot(surface.x - this.downX, surface.y - this.downY) <= LINK_SLOP_PX;
      if (link && tapped && !this.copyMode) {
        this.markLink(link);
        this.activateLink(link);
        this.selectionDirty = true;
        this.redraw();
        return;
      }
      this.selectionDirty = true;
      this.redraw();
    };
    this.canvas.addEventListener('pointerup', release);
    this.canvas.addEventListener('pointercancel', release);
    this.canvas.addEventListener('pointerleave', () => {
      if (this.hoverLink) {
        this.hoverLink = null;
        this.canvas.style.cursor = '';
        this.redraw();
      }
    });
    this.canvas.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      const surface = this.surfacePoint(event);
      const link = this.linkAtSurface(surface.x, surface.y);
      if (link || this.state.pane.hasSelection()) {
        this.menuPoint = { x: event.clientX, y: event.clientY };
        // Rebuild once the creator's grants for this link are known; the cached answer draws now.
        void this.actions.refreshCapabilities().then(() => {
          if (!this.menu.hidden) this.showMenuAt(this.menuPoint.x, this.menuPoint.y);
        });
        this.showMenuAt(event.clientX, event.clientY);
      } else {
        this.hideMenu();
      }
    });
    document.addEventListener('pointerdown', (event) => {
      if (!this.menu.hidden && !this.menu.contains(event.target as Node)) this.hideMenu();
    }, { signal: this.abort.signal });
  }

  /** Drop targets: a file dropped on the pane uploads, and the pane shows it can take one. */
  private bindDrop(): void {
    this.root.addEventListener('dragover', (event) => {
      if (!event.dataTransfer) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      this.root.classList.add('drop-target');
    });
    this.root.addEventListener('dragleave', (event) => {
      if (event.target === this.root) this.root.classList.remove('drop-target');
    });
    this.root.addEventListener('drop', (event) => {
      this.root.classList.remove('drop-target');
      if (!event.dataTransfer) return;
      event.preventDefault();
      this.startUpload(uploadsFromFiles(event.dataTransfer.files));
    });
  }

  private scrollByRows(rows: number): void {
    if (rows === 0) return;
    if (this.state.pane.scrollRows(rows) === 0) return;
    this.selectionDirty = true;
    this.lastGeneration = -1n;
    this.draw();
  }

  private scrollToBottom(): void {
    this.state.pane.scrollTo(0, 2);
    this.selectionDirty = true;
    this.lastGeneration = -1n;
    this.draw();
  }

  private snapToBottom(): void {
    const bar = this.state.pane.scrollbar();
    if (bar.offset + bar.len < bar.total) this.scrollToBottom();
  }

  private updateScrollBadge(): void {
    const bar = this.state.pane.scrollbar();
    const behind = bar.total - bar.len - bar.offset;
    this.scrollBadge.hidden = behind <= 0;
    if (behind > 0) this.scrollBadge.textContent = `↑ ${behind}줄`;
  }

  /** The event's point on the canvas, in CSS px: the pane's own surface coordinates. */
  private surfacePoint(event: PointerEvent | MouseEvent): { x: number; y: number } {
    const box = this.canvas.getBoundingClientRect();
    return { x: event.clientX - box.left, y: event.clientY - box.top };
  }

  /** A surface point in the core's cell metrics: the renderer and the core round cells differently. */
  private corePoint(x: number, y: number): { x: number; y: number } {
    return {
      x: (x / this.metrics.cellW) * this.paneCellW,
      y: (y / this.metrics.cellH) * this.paneCellH,
    };
  }

  private panePoint(event: PointerEvent | MouseEvent): { x: number; y: number } {
    const surface = this.surfacePoint(event);
    return this.corePoint(surface.x, surface.y);
  }

  /** One autoscroll tick of a drag held past an edge: a core Scroll step every 50 ms, as Android's. */
  private setEdgeScroll(on: boolean): void {
    if (!on) {
      window.clearInterval(this.edgeScrollTimer);
      this.edgeScrollTimer = 0;
      return;
    }
    // A drag's moves keep answering while the tick runs: one run of ticks, not one per move.
    if (this.edgeScrollTimer !== 0) return;
    this.edgeScrollTimer = window.setInterval(() => {
      if (!this.selecting) {
        this.setEdgeScroll(false);
        return;
      }
      const bits = this.state.pane.pointerSelect(3, this.pointerPoint.x, this.pointerPoint.y, this.clickCount, false);
      this.selectionDirty = true;
      this.redraw();
      if ((bits & 6) === 0) this.setEdgeScroll(false);
    }, 50);
  }

  private stopEdgeScroll(): void {
    this.setEdgeScroll(false);
  }

  /** A grip dragged: the range is rebuilt with that end at the point and the other end kept. */
  private dragGrip(event: PointerEvent): void {
    const end = this.grabbed;
    if (!end) return;
    const surface = this.surfacePoint(event);
    const maxX = Math.max(0, this.canvas.clientWidth - 1);
    const maxY = Math.max(0, this.canvas.clientHeight - 1);
    const point = this.corePoint(Math.max(0, Math.min(maxX, surface.x)), Math.max(0, Math.min(maxY, surface.y)));
    // The kept end's cell centre, fixed when the grip was taken: the range is rebuilt from it,
    // so re-deriving it from each rebuilt range would walk the kept end along.
    moveSelectionHandle(this.state.pane, end, point.x, point.y, this.gripAnchor.x, this.gripAnchor.y, this.paneCellW, this.paneCellH);
    this.selectionDirty = true;
    this.redraw();
  }

  /** The kept end of a grip drag, in core px: its cell's centre. */
  private keptEndPoint(end: SelectionEnd): { x: number; y: number } {
    const maxX = Math.max(0, this.canvas.clientWidth - 1);
    const maxY = Math.max(0, this.canvas.clientHeight - 1);
    const other = end === 'start'
      ? { x: this.selection.edgeX('end') - this.metrics.cellW / 2, y: this.selection.edgeY('end') - this.metrics.cellH / 2 }
      : { x: this.selection.edgeX('start') + this.metrics.cellW / 2, y: this.selection.edgeY('start') - this.metrics.cellH / 2 };
    return this.corePoint(Math.max(0, Math.min(maxX, other.x)), Math.max(0, Math.min(maxY, other.y)));
  }

  private redraw(): void {
    this.lastGeneration = -1n;
    this.draw();
  }

  // --- Input helpers -------------------------------------------------------------------

  /** One Android key event from the IME or the app's key bar. */
  private sendKey(keyCode: number, meta: number, unicode: number, action: number): void {
    const bytes = this.state.pane.key(keyCode, meta, unicode, action);
    if (bytes.length === 0) return;
    this.client.writeTo(this.state.blockId, decoder.decode(bytes));
    this.snapToBottom();
  }

  /** Literal terminal input (the key bar's macros and paste key, the find bar's siblings). */
  private writeInput(text: string): void {
    if (!text) return;
    this.client.writeTo(this.state.blockId, text);
    this.snapToBottom();
  }

  // --- Links ---------------------------------------------------------------------------

  /** The frame's links for the current generation, scanned once per generation change. */
  private linksNow(): FrameLink[] {
    const generation = this.state.pane.generation;
    if (generation === this.linksGeneration) return this.frameLinks;
    this.linksGeneration = generation;
    try {
      this.frameLinks = scanLinks(this.state.pane.frame());
    } catch {
      // No frame to read yet: no links until one arrives.
      this.frameLinks = [];
    }
    if (this.hoverLink && !this.frameLinks.includes(this.hoverLink)) this.hoverLink = null;
    if (this.pressedLink && !this.frameLinks.includes(this.pressedLink)) this.pressedLink = null;
    return this.frameLinks;
  }

  private linkAtSurface(x: number, y: number): FrameLink | null {
    if (this.copyMode) return null;
    return linkAtPoint(this.linksNow(), x, y, { cellW: this.metrics.cellW, cellH: this.metrics.cellH });
  }

  /** Hovering a link: underline it and show the open hand, as the Android pane marks it while pressed. */
  private hoverAt(surface: { x: number; y: number }): void {
    const link = this.linkAtSurface(surface.x, surface.y);
    if (link === this.hoverLink) return;
    this.hoverLink = link;
    this.canvas.style.cursor = link ? 'pointer' : '';
    this.redraw();
  }

  /** Keep a tapped link's cells underlined a moment, so the tap reads as the one that opened it. */
  private markLink(link: FrameLink): void {
    this.markedLink = link;
    window.clearTimeout(this.markTimer);
    this.markTimer = window.setTimeout(() => {
      this.markedLink = null;
      this.redraw();
    }, LINK_MARK_MS);
  }

  private activateLink(link: FrameLink): void {
    const now = performance.now();
    // The second tap of a double tap opens nothing: the browser is already on its way.
    if (now - this.lastLinkTap < 300) return;
    this.lastLinkTap = now;
    switch (link.action.type) {
      case 'open-url':
        this.openExternal(link.action.url);
        return;
      case 'compose-mail':
        this.openExternal(`mailto:${link.action.address}`);
        return;
      case 'forward-port': {
        const target = targetFromLinkAction(link.action);
        if (!target) {
          this.flashHint('이 주소를 열 수 없습니다');
          return;
        }
        // The page cannot listen on the remote's loopback: the same-origin proxy forwards it.
        this.openExternal(forwardUrl(target, ''));
        return;
      }
      case 'download-file':
        void this.downloadPath(link.action.path);
        return;
    }
  }

  private openExternal(url: string): void {
    const scheme = url.slice(0, Math.max(0, url.indexOf(':'))).toLowerCase();
    if (scheme !== 'http' && scheme !== 'https' && scheme !== 'mailto') {
      this.flashHint(`이 링크(${scheme || '?'})는 브라우저에서 열 수 없습니다`);
      return;
    }
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.target = '_blank';
    anchor.rel = 'noopener';
    anchor.style.display = 'none';
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
  }

  private linkTarget(link: FrameLink): string {
    switch (link.action.type) {
      case 'open-url':
        return link.action.url;
      case 'compose-mail':
        return `mailto:${link.action.address}`;
      case 'forward-port':
        return `${link.action.host}:${link.action.port}${link.action.path}`;
      case 'download-file':
        return link.action.path;
    }
  }

  // --- Find ----------------------------------------------------------------------------

  /** `/` or Ctrl+F: the bar over this screen. */
  openFind(): void {
    this.findState.open('');
    this.findInput.value = '';
    this.findBar.hidden = false;
    this.fit();
    this.findInput.focus();
    this.findInput.select();
    this.updateFind();
    this.redraw();
  }

  closeFind(): void {
    if (!this.findState.active) return;
    this.findState.close();
    this.findBar.hidden = true;
    this.fit();
    this.findMatches = [];
    this.findIndex = -1;
    this.findGeneration = -1n;
    this.updateFind();
    this.focus();
    this.redraw();
  }

  private stepFind(direction: 1 | -1): void {
    const moved = direction === 1 ? this.findState.next() : this.findState.previous();
    if (moved) this.updateFind();
    this.redraw();
  }

  private updateFind(): void {
    this.findStatus.textContent = this.findState.status;
    const canStep = this.findState.canStep;
    this.findPrev.disabled = !canStep;
    this.findNext.disabled = !canStep;
  }

  private findInScreen(needle: string, direction: FindDirection): FindResult {
    const generation = this.state.pane.generation;
    const recompute = direction === 0 || this.findGeneration !== generation;
    if (needle === '') {
      this.findMatches = [];
      this.findIndex = -1;
      this.findGeneration = generation;
      return { available: true, count: 0, position: 0, pending: false };
    }
    if (recompute || this.findMatches.length === 0) {
      this.collectFindMatches(needle);
      this.findGeneration = generation;
      this.findIndex = this.findMatches.length === 0 ? -1 : direction === -1 ? this.findMatches.length - 1 : 0;
    } else if (this.findMatches.length > 0) {
      const step = direction === -1 ? -1 : 1;
      this.findIndex = (this.findIndex + step + this.findMatches.length) % this.findMatches.length;
    }
    return {
      available: true,
      count: this.findMatches.length,
      position: this.findIndex < 0 ? 0 : this.findIndex + 1,
      pending: false,
    };
  }

  /** Every case-insensitive occurrence of `needle` on the visible screen, in frame cells. */
  private collectFindMatches(needle: string): void {
    this.findMatches = [];
    let frame: Frame;
    try {
      frame = this.state.pane.frame();
    } catch {
      return;
    }
    const lowered = needle.toLowerCase();
    if (lowered === '') return;
    const rows = frameRows(frame);
    for (let row = 0; row < rows.length; row++) {
      const glyphs = rows[row];
      let line = '';
      const columns: number[] = [];
      for (const glyph of glyphs) {
        for (let i = 0; i < glyph.text.length; i++) columns.push(glyph.col);
        line += glyph.text;
      }
      const haystack = line.toLowerCase();
      let at = haystack.indexOf(lowered);
      while (at >= 0) {
        const start = columns[at] ?? 0;
        const lastChar = at + lowered.length - 1;
        const lastGlyph = glyphs.find((glyph) => glyph.col === columns[lastChar]);
        const end = lastChar < columns.length
          ? (columns[lastChar] ?? start) + (lastGlyph?.width ?? 1)
          : start + lowered.length;
        this.findMatches.push({ row, start, end });
        if (this.findMatches.length >= 500) return;
        at = haystack.indexOf(lowered, at + Math.max(1, lowered.length));
      }
    }
  }

  /** Repaint the screen's find hits; the current one is brighter and outlined. */
  private paintFind(gen: bigint): void {
    if (!this.findState.active || this.findState.query === '') return;
    if (this.findGeneration !== gen) {
      // Output arrived: the hit cells may have moved, so the marks and the bar's count are
      // re-read from the frame together, keeping the step the person was on.
      const wanted = Math.max(0, this.findIndex);
      this.collectFindMatches(this.findState.query);
      this.findGeneration = gen;
      const target = this.findMatches.length === 0 ? -1 : Math.min(wanted, this.findMatches.length - 1);
      this.findIndex = target;
      this.findState.setQuery(this.findState.query);
      for (let step = 0; step < target; step++) this.findState.next();
      this.findIndex = target;
      this.updateFind();
    }
    const cellW = this.metrics.cellW;
    const cellH = this.metrics.cellH;
    for (let i = 0; i < this.findMatches.length; i++) {
      const match = this.findMatches[i];
      const current = i === this.findIndex;
      this.ctx.fillStyle = current ? 'rgba(127, 166, 245, 0.42)' : 'rgba(127, 166, 245, 0.18)';
      this.ctx.fillRect(match.start * cellW, match.row * cellH, (match.end - match.start) * cellW, cellH);
      if (current) {
        this.ctx.fillStyle = '#7fa6f5';
        this.ctx.fillRect(match.start * cellW, (match.row + 1) * cellH - 2, (match.end - match.start) * cellW, 2);
      }
    }
  }

  /** The underlined cells of a link, as Android marks the link under the finger. */
  private paintLink(link: FrameLink | null): void {
    if (!link) return;
    this.ctx.fillStyle = '#7fa6f5';
    for (const range of link.ranges) {
      const width = (range.end - range.start) * this.metrics.cellW;
      this.ctx.fillRect(range.start * this.metrics.cellW, (range.row + 1) * this.metrics.cellH - 2, width, 2);
    }
  }

  // --- Clipboard, upload and download --------------------------------------------------

  toggleCopyMode(): void {
    if (this.copyMode) this.exitCopyMode();
    else this.enterCopyMode();
  }

  private enterCopyMode(): void {
    if (this.copyMode) return;
    this.state.pane.copyModeKey(0, false);
    this.copyMode = true;
    this.copyHint.hidden = false;
    this.focus();
    this.selectionDirty = true;
    this.redraw();
  }

  private exitCopyMode(): void {
    if (!this.copyMode) return;
    if (this.findState.active) this.closeFind();
    this.state.pane.copyModeKey(111, false);
    this.copyMode = false;
    this.copyHint.hidden = true;
    this.selectionDirty = true;
    this.redraw();
  }

  private async copySelection(): Promise<void> {
    const text = this.state.pane.selectedText();
    if (!text) {
      this.flashHint('선택된 텍스트가 없습니다');
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      this.flashHint(`복사됨 · ${text.length}자`);
    } catch {
      this.flashHint('클립보드에 복사하지 못했습니다');
    }
  }

  private async pasteText(): Promise<void> {
    try {
      const text = await navigator.clipboard.readText();
      if (text) this.writeInput(text);
    } catch {
      this.flashHint('클립보드를 읽지 못했습니다');
    }
  }

  /** A paste event that carried no file: the async clipboard's image, when the browser allows it. */
  private async pasteClipboardFiles(): Promise<void> {
    let items: ClipboardItem[];
    try {
      items = await navigator.clipboard.read();
    } catch {
      this.flashHint('클립보드를 읽지 못했습니다');
      return;
    }
    const files: UploadFile[] = [];
    for (const item of items) {
      try {
        const file = await fileFromClipboardItem(item);
        if (file) files.push(file);
      } catch {
        // A type this browser will not hand over is not this paste's upload.
      }
    }
    if (files.length > 0) this.startUpload(files);
    else this.flashHint('붙여넣을 파일이 없습니다');
  }

  private uploadControl(): UploadControl {
    const host = this.host;
    return {
      get dataUrl() {
        return host.dataUrl;
      },
      request: (method, payload) => host.request(method, payload),
    };
  }

  private downloadControl(): DownloadControl {
    const host = this.host;
    return {
      get dataUrl() {
        return host.dataUrl;
      },
      request: (method, payload) => host.request(method, payload),
    };
  }

  private startUpload(files: readonly UploadFile[]): void {
    if (files.length === 0) return;
    if (this.host.dataUrl === '') {
      this.flashHint('서버에 연결되어 있지 않습니다');
      return;
    }
    this.cancelTransfer();
    const handle = uploadFiles({
      control: this.uploadControl(),
      sessionId: this.state.sessionId,
      blockId: this.state.blockId,
      files,
      callbacks: {
        onProgress: (progress) => {
          const percent = Math.round(progress.ratio * 100);
          this.showNotice(`업로드 중… ${progress.name} · ${percent}%`, () => handle.cancel());
        },
        onError: (error) => {
          this.showNotice(error.message);
          this.upload = null;
        },
      },
    });
    this.upload = handle;
    void handle.result
      .then((outcome) => {
        if (outcome.state === 'done') {
          const names = outcome.files.map((file) => file.name).join(', ');
          this.flashHint(`업로드 완료 · ${names}`);
        }
        this.hideNotice();
      })
      .catch((cause: unknown) => {
        const message = cause instanceof Error ? cause.message : String(cause);
        this.showNotice(message, null, 4000);
      })
      .finally(() => {
        if (this.upload === handle) this.upload = null;
      });
  }

  private async downloadPath(path: string): Promise<void> {
    if (this.host.dataUrl === '') {
      this.flashHint('서버에 연결되어 있지 않습니다');
      return;
    }
    this.cancelTransfer();
    const handle = downloadFile({
      control: this.downloadControl(),
      sessionId: this.state.sessionId,
      blockId: this.state.blockId,
      path,
      callbacks: {
        onProgress: (progress) => {
          const percent = progress.ratio === null ? '' : ` · ${Math.round(progress.ratio * 100)}%`;
          this.showNotice(`다운로드 중…${percent}`, () => handle.cancel());
        },
      },
    });
    this.download = handle;
    try {
      const outcome = await handle.result;
      if (outcome.state === 'file') {
        saveDownloaded(outcome.file);
        this.flashHint(`다운로드 완료 · ${outcome.file.name}`);
      }
      this.hideNotice();
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      this.showNotice(message, null, 4000);
    } finally {
      if (this.download === handle) this.download = null;
    }
  }

  private cancelTransfer(): void {
    this.upload?.cancel();
    this.download?.cancel();
    this.upload = null;
    this.download = null;
    this.hideNotice();
  }

  private showNotice(text: string, cancel?: (() => void) | null, hideMs = 0): void {
    window.clearTimeout(this.noticeTimer);
    this.noticeText.textContent = text;
    this.notice.hidden = false;
    this.noticeCancel.hidden = !cancel;
    this.noticeCancelAction = cancel ?? null;
    if (hideMs > 0) this.noticeTimer = window.setTimeout(() => this.hideNotice(), hideMs);
  }

  private hideNotice(): void {
    window.clearTimeout(this.noticeTimer);
    this.notice.hidden = true;
    this.noticeCancelAction = null;
  }

  private flashHint(message: string): void {
    window.clearTimeout(this.hintTimer);
    this.copyHint.hidden = false;
    this.copyHint.textContent = message;
    this.hintTimer = window.setTimeout(() => {
      this.copyHint.hidden = !this.copyMode;
      this.copyHint.textContent = 'COPY MODE · 방향키 이동 · Shift 확장 · Ctrl+A 전체 · Ctrl+C 복사 · Esc 종료';
    }, 1600);
  }

  // --- Pane menu -----------------------------------------------------------------------

  private showMenuAt(clientX: number, clientY: number): void {
    this.menu.replaceChildren();
    const add = (label: string, action: () => void | Promise<void>): void => {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.addEventListener('click', () => {
        this.hideMenu();
        void action();
      });
      this.menu.append(button);
    };
    const box = this.canvas.getBoundingClientRect();
    const link = this.linkAtSurface(clientX - box.left, clientY - box.top);
    if (link) {
      const file = link.action.type === 'download-file';
      add(file ? '파일 열기' : '링크 열기', () => this.activateLink(link));
      add(file ? '경로 복사' : '링크 복사', () => this.copyLink(link));
    }
    add('복사', () => this.copySelection());
    add('붙여넣기', () => this.pasteText());
    add('파일 업로드…', () => this.filePicker.click());
    if (this.actions.supports('clear')) add('화면 지우기', () => this.runTerminal('clear'));
    if (this.actions.supports('reset')) add('터미널 초기화…', () => this.resetTerminal());
    add('전체 선택', () => {
      this.state.pane.copyModeKey(29, false);
      this.selectionDirty = true;
      this.redraw();
    });
    this.menu.hidden = false;
    // Placed after it is shown so that its measured size keeps it inside the pane.
    const paneBox = this.root.getBoundingClientRect();
    const left = Math.max(4, Math.min(clientX - paneBox.left + 4, paneBox.width - this.menu.offsetWidth - 4));
    const top = Math.max(4, Math.min(clientY - paneBox.top + 4, paneBox.height - this.menu.offsetHeight - 4));
    this.menu.style.left = `${left}px`;
    this.menu.style.top = `${top}px`;
  }

  private hideMenu(): void {
    this.menu.hidden = true;
  }

  private async copyLink(link: FrameLink): Promise<void> {
    try {
      await navigator.clipboard.writeText(this.linkTarget(link));
      this.flashHint(link.action.type === 'download-file' ? '경로를 복사했습니다' : '링크를 복사했습니다');
    } catch {
      this.flashHint('클립보드에 복사하지 못했습니다');
    }
  }

  private async runTerminal(command: TerminalCommand): Promise<void> {
    const outcome = await this.actions[command](this.state.sessionId, this.state.blockId);
    switch (outcome.state) {
      case 'done':
        this.selectionDirty = true;
        this.redraw();
        this.flashHint(command === 'clear' ? '화면을 지웠습니다' : '터미널을 초기화했습니다');
        return;
      case 'unsupported':
        this.flashHint('서버가 이 명령을 제공하지 않습니다');
        return;
      case 'block_gone':
        return;
      case 'error':
        this.flashHint(outcome.problem.display);
        return;
    }
  }

  private async resetTerminal(): Promise<void> {
    if (!window.confirm('터미널을 초기화하면 화면과 스크롤백이 지워집니다. 계속할까요?')) return;
    await this.runTerminal('reset');
  }

  // --- Key bar mount -------------------------------------------------------------------

  /**
   * Mount an app-built key bar in this pane, sending to it while the app shows it here. The bar
   * stays the caller's object: `destroy` is not called, its node is only moved out again.
   */
  mountKeyBar(bar: KeyBar): void {
    bar.setHost(this.keyBarHost);
    this.keyBarMounted = bar;
    this.root.append(bar.root);
  }

  // --- Frame and fit -------------------------------------------------------------------

  private observe(): void {
    const observer = new ResizeObserver(() => this.scheduleFit());
    observer.observe(this.root);
    this.root.addEventListener('velo-destroy', () => observer.disconnect());
  }

  private scheduleFit(): void {
    window.clearTimeout(this.resizeTimer);
    this.resizeTimer = window.setTimeout(() => this.fit(), 80);
  }

  private fit(): void {
    const width = this.root.clientWidth;
    const height = Math.max(0, this.root.clientHeight - this.title.offsetHeight - (this.findBar.hidden ? 0 : this.findBar.offsetHeight));
    if (width < 8 || height < 8) return;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.metrics = measureMetrics(this.ctx, this.fontPx);
    const cols = Math.max(2, Math.floor(width / this.metrics.cellW));
    const rows = Math.max(1, Math.floor(height / this.metrics.cellH));
    this.canvas.style.height = `${height}px`;
    this.canvas.width = Math.round(width * this.dpr);
    this.canvas.height = Math.round(height * this.dpr);
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    const lineHeight = this.metrics.cellH / this.fontPx;
    this.paneCellW = Math.ceil(this.fontPx * 0.6);
    this.paneCellH = Math.ceil(this.fontPx * lineHeight);
    this.state.pane.setMetrics(this.fontPx, lineHeight, 0);
    this.state.pane.setSurface(width, height);
    if (cols !== this.cols || rows !== this.rows) {
      this.cols = cols;
      this.rows = rows;
      this.client.requestResize(this.state.blockId, cols, rows, this.metrics.cellW, this.metrics.cellH);
    }
    this.state.pane.resize(cols, rows, Math.round(this.metrics.cellW), Math.round(this.metrics.cellH));
    this.selectionDirty = true;
    this.linksGeneration = -1n;
    this.findGeneration = -1n;
    this.lastGeneration = -1n;
    this.draw();
  }

  private loop = (): void => {
    if (this.destroyed) return;
    const generation = this.state.pane.generation;
    const blinkPhase = Math.floor(performance.now() / 530) % 2 === 0;
    if (generation !== this.lastGeneration || blinkPhase !== this.blinkOn) {
      this.draw();
    }
    this.raf = requestAnimationFrame(this.loop);
  };

  private draw(): void {
    if (this.cols === 0 || this.rows === 0) return;
    const generation = this.state.pane.generation;
    this.lastGeneration = generation;
    this.blinkOn = Math.floor(performance.now() / 530) % 2 === 0;
    try {
      // #89 draws a selected cell by inverting its own fg/bg; the renderer takes no tint now.
      // The cast keeps this file compiling against the pre-#89 `DrawOptions` too (the option is
      // optional once #89 lands), so the integration branch merges either way.
      const options = { cursorShown: this.blinkOn } as DrawOptions;
      const frame = drawFrame(this.ctx, this.state.pane, this.metrics, options);
      if (frame.cols !== this.cols || frame.rows !== this.rows) {
        // The server may hold a size the owner set; show the info rather than fight it.
        this.cols = frame.cols;
        this.rows = frame.rows;
      }
    } catch (error) {
      console.error('velo-web: frame draw failed', error);
      return;
    }
    this.paintOverlays(generation);
    this.updateScrollBadge();
    const problem = this.state.problem ?? (this.state.exitCode !== null ? `프로그램 종료 (${this.state.exitCode})` : '');
    this.status.textContent = problem;
    this.status.style.display = problem ? 'block' : 'none';
    this.updateSelection();
  }

  /** Find hits, the link under the pointer and the link a tap just opened, over the cells. */
  private paintOverlays(generation: bigint): void {
    const marked = this.markedLink;
    if (!this.findState.active && !this.hoverLink && !marked) return;
    // The frame is drawn in the canvas's own pixel space (drawFrame sets the identity), so the
    // marks use the same cell metrics and coordinate space to sit on their cells.
    this.ctx.save();
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.paintLink(this.hoverLink);
    this.paintLink(marked);
    this.paintFind(generation);
    this.ctx.restore();
  }

  focus(): void {
    this.ime.focus({ preventScroll: true });
    void this.client.focusBlock(this.state.blockId);
  }

  setFontSize(px: number): void {
    this.fontPx = Math.max(8, Math.min(28, px));
    updateSettingsDocument({ appearance: { fontSizePx: this.fontPx } });
    this.fit();
  }

  adjustFontSize(delta: number): void {
    this.setFontSize(this.fontPx + delta);
  }

  destroy(): void {
    this.destroyed = true;
    cancelAnimationFrame(this.raf);
    window.clearTimeout(this.resizeTimer);
    window.clearTimeout(this.hintTimer);
    window.clearTimeout(this.markTimer);
    window.clearTimeout(this.noticeTimer);
    window.clearInterval(this.edgeScrollTimer);
    this.upload?.cancel();
    this.download?.cancel();
    this.abort.abort();
    this.keyBarMounted?.root.remove();
    this.root.dispatchEvent(new Event('velo-destroy'));
    this.root.remove();
  }

  /** The grips over the range the core holds: recomputed when a gesture or the view moved it. */
  private updateSelection(): void {
    if (this.copyMode || !this.state.pane.hasSelection()) {
      this.selection.clear();
      this.selectionShown = false;
      this.startGrip.hidden = true;
      this.endGrip.hidden = true;
      return;
    }
    if (!this.selectionDirty && this.selectionShown) return;
    this.selectionDirty = false;
    let bounds: SelectionBounds | null = null;
    try {
      bounds = selectionBounds(this.state.pane.frame(), this.metrics);
    } catch {
      // The pane has no frame to read: no grips until the next draw can read one.
    }
    if (!bounds) {
      this.selection.clear();
      this.selectionShown = false;
      this.startGrip.hidden = true;
      this.endGrip.hidden = true;
      return;
    }
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    this.selection.place(bounds, width, height);
    this.selectionShown = true;
    const top = this.canvas.offsetTop;
    this.startGrip.style.left = `${this.selection.knobX('start')}px`;
    this.startGrip.style.top = `${this.selection.knobY('start') + top}px`;
    this.startGrip.hidden = false;
    this.endGrip.style.left = `${this.selection.knobX('end')}px`;
    this.endGrip.style.top = `${this.selection.knobY('end') + top}px`;
    this.endGrip.hidden = false;
  }
}
