//! One terminal pane on screen: a canvas fed by the client's wasm Pane, key and IME input
//! routed to the block, and the grid sized to the space the layout gives it.

import type { RexClient, PaneState } from '../rex/client';
import { drawFrame, measureMetrics, type Metrics } from './render';
import { androidKeyCode, terminalKey } from './keys';
import './view.css';

const FONT_SIZE_KEY = 'velo-web:font-size';

export class TerminalView {
  readonly root: HTMLDivElement;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly ime: HTMLTextAreaElement;
  private readonly status: HTMLDivElement;
  private readonly scrollBadge: HTMLButtonElement;
  private readonly copyHint: HTMLDivElement;
  private readonly menu: HTMLDivElement;
  private readonly title: HTMLDivElement;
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

  constructor(
    private readonly client: RexClient,
    private readonly state: PaneState,
  ) {
    this.fontPx = Number(localStorage.getItem(FONT_SIZE_KEY) ?? 13) || 13;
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

    this.menu = document.createElement('div');
    this.menu.className = 'pane-menu';
    this.menu.hidden = true;

    this.title = document.createElement('div');
    this.title.className = 'pane-title';
    this.title.textContent = state.label;

    this.root.append(this.title, this.canvas, this.status, this.scrollBadge, this.copyHint, this.menu, this.ime);
    this.ctx = this.canvas.getContext('2d', { alpha: false }) as CanvasRenderingContext2D;
    this.metrics = measureMetrics(this.ctx, this.fontPx);
    this.bindInput();
    this.observe();
    this.loop();
  }

  private bindInput(): void {
    this.root.addEventListener('pointerdown', (event) => {
      if (event.target === this.ime) return;
      this.focus();
    });

    this.ime.addEventListener('keydown', (event) => {
      if (this.copyMode) {
        event.preventDefault();
        if (event.key === 'Escape') {
          this.exitCopyMode();
          return;
        }
        if (event.ctrlKey && event.key.toLowerCase() === 'c') {
          void this.copySelection();
          return;
        }
        if (event.ctrlKey && event.key.toLowerCase() === 'a') {
          this.state.pane.copyModeKey(29, false);
          this.redraw();
          return;
        }
        const code = androidKeyCode(event);
        if (code === 19 || code === 20 || code === 21 || code === 22 || code === 92 || code === 93 || code === 122 || code === 123) {
          this.state.pane.copyModeKey(code, event.shiftKey);
          this.redraw();
        }
        return;
      }
      const input = terminalKey(event);
      if (!input) return;
      event.preventDefault();
      const bytes = this.state.pane.key(input.keyCode, input.meta, input.unicode, input.action);
      if (bytes.length > 0) {
        this.client.writeTo(this.state.blockId, new TextDecoder().decode(bytes));
        this.snapToBottom();
      }
    });

    this.ime.addEventListener('input', () => {
      const value = this.ime.value;
      this.ime.value = '';
      if (!value || this.copyMode) return;
      this.client.writeTo(this.state.blockId, value.replace(/\n/g, '\r'));
      this.snapToBottom();
    });

    this.ime.addEventListener('beforeinput', (event) => {
      if (event.inputType !== 'deleteContentBackward') return;
      event.preventDefault();
      const bytes = this.state.pane.key(67, 0, 0, 0);
      if (bytes.length > 0) {
        this.client.writeTo(this.state.blockId, new TextDecoder().decode(bytes));
        this.snapToBottom();
      }
    });

    this.ime.addEventListener('paste', (event) => {
      const text = event.clipboardData?.getData('text/plain') ?? '';
      if (!text) return;
      event.preventDefault();
      this.client.writeTo(this.state.blockId, text);
      this.snapToBottom();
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
      this.selecting = true;
      this.canvas.setPointerCapture(event.pointerId);
      const point = this.panePoint(event);
      const clicks = event.detail > 0 ? Math.min(event.detail, 3) : 1;
      this.state.pane.pointerSelect(0, point.x, point.y, clicks, event.shiftKey);
      this.redraw();
      event.preventDefault();
    });
    this.canvas.addEventListener('pointermove', (event) => {
      if (!this.selecting) return;
      const point = this.panePoint(event);
      const bits = this.state.pane.pointerSelect(1, point.x, point.y, 1, false);
      if ((bits & 2) !== 0) this.state.pane.scrollRows(-1);
      else if ((bits & 4) !== 0) this.state.pane.scrollRows(1);
      this.redraw();
    });
    const release = (event: PointerEvent): void => {
      if (!this.selecting) return;
      this.selecting = false;
      const point = this.panePoint(event);
      this.state.pane.pointerSelect(2, point.x, point.y, 1, false);
      this.redraw();
    };
    this.canvas.addEventListener('pointerup', release);
    this.canvas.addEventListener('pointercancel', release);
    this.canvas.addEventListener('contextmenu', (event) => {
      event.preventDefault();
      if (this.state.pane.hasSelection()) this.showMenu(event);
    });
    document.addEventListener('pointerdown', (event) => {
      if (!this.menu.hidden && !this.menu.contains(event.target as Node)) this.hideMenu();
    }, { signal: this.abort.signal });
  }

  private scrollByRows(rows: number): void {
    if (rows === 0) return;
    if (this.state.pane.scrollRows(rows) === 0) return;
    this.lastGeneration = -1n;
    this.draw();
  }

  private scrollToBottom(): void {
    this.state.pane.scrollTo(0, 2);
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

  /** The event's point in the core's cell metrics: the renderer and the core round cells differently. */
  private panePoint(event: PointerEvent | MouseEvent): { x: number; y: number } {
    const box = this.canvas.getBoundingClientRect();
    const x = ((event.clientX - box.left) / this.metrics.cellW) * this.paneCellW;
    const y = ((event.clientY - box.top) / this.metrics.cellH) * this.paneCellH;
    return { x, y };
  }

  private redraw(): void {
    this.lastGeneration = -1n;
    this.draw();
  }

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
    this.redraw();
  }

  private exitCopyMode(): void {
    if (!this.copyMode) return;
    this.state.pane.copyModeKey(111, false);
    this.copyMode = false;
    this.copyHint.hidden = true;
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

  private flashHint(message: string): void {
    window.clearTimeout(this.hintTimer);
    this.copyHint.hidden = false;
    this.copyHint.textContent = message;
    this.hintTimer = window.setTimeout(() => {
      this.copyHint.hidden = !this.copyMode;
      this.copyHint.textContent = 'COPY MODE · 방향키 이동 · Shift 확장 · Ctrl+A 전체 · Ctrl+C 복사 · Esc 종료';
    }, 1600);
  }

  private showMenu(event: MouseEvent): void {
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
    add('복사', () => this.copySelection());
    add('붙여넣기', async () => {
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          this.client.writeTo(this.state.blockId, text);
          this.snapToBottom();
        }
      } catch {
        this.flashHint('클립보드를 읽지 못했습니다');
      }
    });
    add('전체 선택', () => {
      this.state.pane.copyModeKey(29, false);
      this.redraw();
    });
    this.menu.hidden = false;
    // Placed after it is shown so that its measured size keeps it inside the pane.
    const box = this.root.getBoundingClientRect();
    const left = Math.max(4, Math.min(event.clientX - box.left + 4, box.width - this.menu.offsetWidth - 4));
    const top = Math.max(4, Math.min(event.clientY - box.top + 4, box.height - this.menu.offsetHeight - 4));
    this.menu.style.left = `${left}px`;
    this.menu.style.top = `${top}px`;
  }

  private hideMenu(): void {
    this.menu.hidden = true;
  }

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
    const height = Math.max(0, this.root.clientHeight - this.title.offsetHeight);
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
    this.lastGeneration = this.state.pane.generation;
    this.blinkOn = Math.floor(performance.now() / 530) % 2 === 0;
    try {
      const frame = drawFrame(this.ctx, this.state.pane, this.metrics, {
        cursorShown: this.blinkOn,
        // The Android selection inverts the cell; the frame the web renderer gets has no
        // inverted cell, so the tint is chrome's accent (VeloTheme.paneFocus' colour).
        selectionColor: 'rgba(127, 166, 245, 0.35)',
      });
      if (frame.cols !== this.cols || frame.rows !== this.rows) {
        // The server may hold a size the owner set; show the info rather than fight it.
        this.cols = frame.cols;
        this.rows = frame.rows;
      }
    } catch (error) {
      console.error('velo-web: frame draw failed', error);
    }
    this.updateScrollBadge();
    const problem = this.state.problem ?? (this.state.exitCode !== null ? `프로그램 종료 (${this.state.exitCode})` : '');
    this.status.textContent = problem;
    this.status.style.display = problem ? 'block' : 'none';
  }

  focus(): void {
    this.ime.focus({ preventScroll: true });
    void this.client.focusBlock(this.state.blockId);
  }

  setFontSize(px: number): void {
    this.fontPx = Math.max(8, Math.min(28, px));
    localStorage.setItem(FONT_SIZE_KEY, String(this.fontPx));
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
    this.abort.abort();
    this.root.dispatchEvent(new Event('velo-destroy'));
    this.root.remove();
  }
}
