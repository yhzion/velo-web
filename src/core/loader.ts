//! velo-web's loader for velocore.wasm (ABI 2): the Zig terminal core velo-android builds.
//!
//! The module is a wasm32-wasi reactor. The browser has no WASI, so wasi-libc's imports are
//! stubbed here. A Pane owns one terminal state plus the Ghostty render state velo-web reads
//! frames from; the JS side draws the grid itself.

/** The module's C-ABI exports, as src/wasm.zig declares them. */
interface VelocoreExports {
  memory: WebAssembly.Memory;
  _initialize(): void;
  velocore_abi(): number;
  wasm_alloc(len: number): number;
  wasm_free(ptr: number, len: number): void;
  pane_create(): number;
  pane_destroy(pane: number): void;
  pane_write(pane: number, ptr: number, len: number): void;
  pane_text(pane: number, out: number, cap: number): number;
  pane_generation(pane: number): bigint;
  pane_restore_snapshot(pane: number, ptr: number, len: number): number;
  pane_resize(pane: number, cols: number, rows: number, cellW: number, cellH: number): void;
  pane_title(pane: number, out: number, cap: number): number;
  pane_key(pane: number, out: number, cap: number, keyCode: number, meta: number, unicode: number, action: number): number;
  pane_set_theme(pane: number, fg: number, bg: number, cursor: number, entries: number, count: number): void;
  pane_scroll(pane: number, rows: number): number;
  pane_scroll_to(pane: number, row: number, end: number): void;
  pane_scrollbar(pane: number, out: number): number;
  pane_set_surface(pane: number, width: number, height: number): void;
  pane_set_metrics(pane: number, fontPx: number, lineHeight: number, padPx: number): void;
  pane_pointer_select(pane: number, step: number, x: number, y: number, clicks: number, extend: number): number;
  pane_copy_mode_key(pane: number, key: number, extend: number): number;
  pane_selected_text(pane: number, out: number, cap: number): number;
  pane_has_selection(pane: number): number;
  pane_clear_selection(pane: number): void;
  pane_frame(
    pane: number,
    out: number,
    cells: number,
    cellCap: number,
    text: number,
    textCap: number,
  ): number;
}

/** ABI the loader speaks; src/wasm.zig's `abi_version`. */
export const abiVersion = 2;

const FRAME_BYTES = 64;
const SCROLLBAR_BYTES = 24;
const CELL_BYTES = 24;
/** Bytes of UTF-8 text kept per cell (grapheme clusters can exceed 4 bytes). */
const TEXT_PER_CELL = 32;

export interface FrameSummary {
  cols: number;
  rows: number;
  cursorX: number;
  cursorY: number;
  cursorVisible: boolean;
  cursorBlink: boolean;
  cursorShape: number;
  cursorColor: number;
  defaultFg: number;
  defaultBg: number;
  textLen: number;
  generation: bigint;
}

export interface Frame {
  summary: FrameSummary;
  /** col, row, fg, bg, flags, width, text */
  cells: {
    cols: number;
    rows: number;
    view: DataView;
    text: Uint8Array;
  };
}

export class Pane {
  private framePtr = 0;
  private scrollbarPtr = 0;
  private cellPtr = 0;
  private cellCap = 0;
  private textPtr = 0;
  private textCap = 0;

  constructor(
    private readonly core: Core,
    readonly ptr: number,
  ) { }

  /** Feed program output (or any VT bytes) to the terminal. */
  write(text: string): void {
    const bytes = this.core.encode(text);
    this.writeBytes(bytes);
  }

  writeBytes(bytes: Uint8Array): void {
    if (bytes.length === 0) return;
    const e = this.core.exports;
    const ptr = e.wasm_alloc(bytes.length);
    if (!ptr) throw new Error('velocore: out of memory');
    this.core.bytes().set(bytes, ptr);
    e.pane_write(this.ptr, ptr, bytes.length);
    e.wasm_free(ptr, bytes.length);
  }

  /**
   * Feed bytes that start with a Ghostty snapshot. Returns how many bytes the snapshot
   * used, -1 while the buffer is still short of a whole snapshot, -2 when it is not one.
   */
  restoreSnapshot(bytes: Uint8Array): number {
    if (bytes.length === 0) return -1;
    const e = this.core.exports;
    const ptr = e.wasm_alloc(bytes.length);
    if (!ptr) throw new Error('velocore: out of memory');
    this.core.bytes().set(bytes, ptr);
    const used = e.pane_restore_snapshot(this.ptr, ptr, bytes.length);
    e.wasm_free(ptr, bytes.length);
    return used;
  }

  resize(cols: number, rows: number, cellW: number, cellH: number): void {
    this.core.exports.pane_resize(this.ptr, cols, rows, cellW, cellH);
  }

  /** The screen as text. Cells the terminal left empty read as spaces. */
  text(cap = 1 << 20): string {
    const e = this.core.exports;
    const out = e.wasm_alloc(cap);
    if (!out) throw new Error('velocore: out of memory');
    try {
      const n = e.pane_text(this.ptr, out, cap);
      const len = Math.min(n, cap);
      return this.core.decode(this.core.bytes().subarray(out, out + len));
    } finally {
      e.wasm_free(out, cap);
    }
  }

  title(cap = 4096): string {
    const e = this.core.exports;
    const out = e.wasm_alloc(cap);
    if (!out) throw new Error('velocore: out of memory');
    try {
      const n = e.pane_title(this.ptr, out, cap);
      return this.core.decode(this.core.bytes().subarray(out, out + Math.min(n, cap)));
    } finally {
      e.wasm_free(out, cap);
    }
  }

  get generation(): bigint {
    return this.core.exports.pane_generation(this.ptr);
  }

  /**
   * Encode one key event as terminal input. `keyCode` and `meta` use Android's
   * KeyEvent numbers, so the core's key encoder sees what the native app sends.
   */
  key(keyCode: number, meta: number, unicode: number, action: number): Uint8Array {
    const e = this.core.exports;
    const cap = 256;
    const out = e.wasm_alloc(cap);
    if (!out) throw new Error('velocore: out of memory');
    try {
      const n = e.pane_key(this.ptr, out, cap, keyCode, meta, unicode, action);
      const len = Math.min(n, cap);
      return this.core.bytes().slice(out, out + len);
    } finally {
      e.wasm_free(out, cap);
    }
  }

  /**
   * Replace the terminal's theme. Colors are 0xRRGGBB; -1 leaves a default out.
   * `palette` holds index<<24 | 0xRRGGBB changes to the 256-color palette.
   */
  setTheme(fg: number, bg: number, cursor: number, palette: Uint32Array): void {
    const e = this.core.exports;
    const cap = Math.max(1, palette.length) * 4;
    const ptr = e.wasm_alloc(cap);
    if (!ptr) throw new Error('velocore: out of memory');
    try {
      new Uint32Array(e.memory.buffer, ptr, palette.length).set(palette);
      e.pane_set_theme(this.ptr, fg, bg, cursor, ptr, palette.length);
    } finally {
      e.wasm_free(ptr, cap);
    }
  }

  /** Scroll the viewport by rows; up toward history is negative. */
  scrollRows(rows: number): number {
    return this.core.exports.pane_scroll(this.ptr, rows);
  }

  /** Scroll to the top of the history (end 1), the live bottom (end 2), or row `row`. */
  scrollTo(row: number, end = 0): void {
    this.core.exports.pane_scroll_to(this.ptr, row, end);
  }

  /** The scrollable area: total rows, the viewport's offset, and its length. */
  scrollbar(): { total: number; offset: number; len: number } {
    const e = this.core.exports;
    if (e.pane_scrollbar(this.ptr, this.scrollbarPtr) !== 0) {
      return { total: 0, offset: 0, len: 0 };
    }
    const view = new DataView(e.memory.buffer, this.scrollbarPtr, SCROLLBAR_BYTES);
    return {
      total: Number(view.getBigUint64(0, true)),
      offset: Number(view.getBigUint64(8, true)),
      len: Number(view.getBigUint64(16, true)),
    };
  }

  /** The surface the pane draws on: hit testing and pointer selection read it in px. */
  setSurface(width: number, height: number): void {
    this.core.exports.pane_set_surface(this.ptr, Math.max(1, Math.round(width)), Math.max(1, Math.round(height)));
  }

  /** Keep the core's cell metrics equal to the renderer's so pointer px land on the right cell. */
  setMetrics(fontPx: number, lineHeight: number, padPx = 0): void {
    this.core.exports.pane_set_metrics(this.ptr, fontPx, lineHeight, padPx);
  }

  /** One pointer step (0 press, 1 drag, 2 release, 3 scroll): bit 0 selected, 1 scroll up, 2 scroll down. */
  pointerSelect(step: number, x: number, y: number, clicks: number, extend: boolean): number {
    return this.core.exports.pane_pointer_select(this.ptr, step, x, y, clicks, extend ? 1 : 0);
  }

  /** One Android copy-mode key step; 0 enters, 111 (Escape) leaves. */
  copyModeKey(key: number, extend: boolean): boolean {
    return this.core.exports.pane_copy_mode_key(this.ptr, key, extend ? 1 : 0) !== 0;
  }

  /** The selected text as UTF-8 (empty when nothing is selected). */
  selectedText(cap = 1 << 20): string {
    const e = this.core.exports;
    const out = e.wasm_alloc(cap);
    if (!out) throw new Error('velocore: out of memory');
    try {
      const n = e.pane_selected_text(this.ptr, out, cap);
      return this.core.decode(this.core.bytes().subarray(out, out + Math.min(n, cap)));
    } finally {
      e.wasm_free(out, cap);
    }
  }

  hasSelection(): boolean {
    return this.core.exports.pane_has_selection(this.ptr) !== 0;
  }

  clearSelection(): void {
    this.core.exports.pane_clear_selection(this.ptr);
  }

  /** Capture the viewport's cells and text for the JS renderer. */
  frame(): Frame {
    const e = this.core.exports;
    for (let attempt = 0; attempt < 2; attempt++) {
      const written = e.pane_frame(
        this.ptr,
        this.framePtr,
        this.cellPtr,
        this.cellCap,
        this.textPtr,
        this.textCap,
      );
      if (written < 0) throw new Error('velocore: frame unavailable');
      const view = new DataView(e.memory.buffer);
      const cols = view.getUint32(this.framePtr, true);
      const rows = view.getUint32(this.framePtr + 4, true);
      const needed = cols * rows;
      if (needed > this.cellCap) {
        // Grow the scratch buffers to the terminal's grid and capture again.
        this.reallocScratch(needed);
        continue;
      }
      const textLen = view.getUint32(this.framePtr + 48, true);
      return {
        summary: {
          cols,
          rows,
          cursorX: view.getInt32(this.framePtr + 8, true),
          cursorY: view.getInt32(this.framePtr + 12, true),
          cursorVisible: view.getUint32(this.framePtr + 16, true) !== 0,
          cursorBlink: view.getUint32(this.framePtr + 20, true) !== 0,
          cursorShape: view.getUint32(this.framePtr + 24, true),
          cursorColor: view.getUint32(this.framePtr + 32, true),
          defaultFg: view.getUint32(this.framePtr + 36, true),
          defaultBg: view.getUint32(this.framePtr + 40, true),
          textLen,
          generation: view.getBigUint64(this.framePtr + 56, true),
        },
        cells: {
          cols,
          rows,
          view: new DataView(e.memory.buffer, this.cellPtr, needed * CELL_BYTES),
          text: new Uint8Array(e.memory.buffer, this.textPtr, textLen),
        },
      };
    }
    throw new Error('velocore: the grid kept growing past its buffers');
  }

  private reallocScratch(cells: number): void {
    const e = this.core.exports;
    if (this.cellPtr) e.wasm_free(this.cellPtr, this.cellCap * CELL_BYTES);
    if (this.textPtr) e.wasm_free(this.textPtr, this.textCap);
    this.cellCap = cells;
    this.cellPtr = e.wasm_alloc(cells * CELL_BYTES);
    this.textCap = cells * TEXT_PER_CELL;
    this.textPtr = e.wasm_alloc(this.textCap);
    if (!this.cellPtr || !this.textPtr) throw new Error('velocore: out of memory');
  }

  destroy(): void {
    const e = this.core.exports;
    if (this.framePtr) e.wasm_free(this.framePtr, FRAME_BYTES);
    if (this.scrollbarPtr) e.wasm_free(this.scrollbarPtr, SCROLLBAR_BYTES);
    if (this.cellPtr) e.wasm_free(this.cellPtr, this.cellCap * CELL_BYTES);
    if (this.textPtr) e.wasm_free(this.textPtr, this.textCap);
    this.framePtr = this.scrollbarPtr = this.cellPtr = this.textPtr = 0;
    this.cellCap = this.textCap = 0;
    e.pane_destroy(this.ptr);
  }

  /** Allocate the per-pane scratch buffers. */
  init(): void {
    const e = this.core.exports;
    this.framePtr = e.wasm_alloc(FRAME_BYTES);
    this.scrollbarPtr = e.wasm_alloc(SCROLLBAR_BYTES);
    if (!this.framePtr || !this.scrollbarPtr) throw new Error('velocore: out of memory');
    this.reallocScratch(80 * 24);
  }
}

export class Core {
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder();

  constructor(readonly exports: VelocoreExports) { }

  bytes(): Uint8Array {
    return new Uint8Array(this.exports.memory.buffer);
  }

  encode(text: string): Uint8Array {
    return this.encoder.encode(text);
  }

  decode(bytes: Uint8Array): string {
    return this.decoder.decode(bytes);
  }

  createPane(): Pane {
    const ptr = this.exports.pane_create();
    if (!ptr) throw new Error('velocore: pane_create failed (out of memory)');
    const pane = new Pane(this, ptr);
    pane.init();
    return pane;
  }
}

/**
 * wasi-libc's view of the world, reduced to what a single-threaded terminal core reaches.
 * Arrow functions returning 0 cover everything else (`fd_fdstat_get`, `fd_filestat_get`, …).
 */
function wasiStubs(memory: () => WebAssembly.Memory): WebAssembly.ModuleImports {
  const view = () => new DataView(memory().buffer);
  const handlers: Record<string, (...args: number[]) => number> = {
    args_sizes_get(argc, argvBufSize) {
      view().setUint32(argc, 1, true);
      view().setUint32(argvBufSize, 10, true);
      return 0;
    },
    environ_sizes_get(count, bufSize) {
      view().setUint32(count, 0, true);
      view().setUint32(bufSize, 0, true);
      return 0;
    },
    clock_time_get(_id, _precision, out) {
      view().setBigUint64(out, BigInt(Date.now()) * 1_000_000n, true);
      return 0;
    },
    random_get(ptr, len) {
      crypto.getRandomValues(new Uint8Array(memory().buffer, ptr, len));
      return 0;
    },
    // No preopened directories: the core reads no files.
    fd_prestat_get: () => 8,
    fd_prestat_dir_name: () => 8,
    proc_exit(code: number) {
      throw new Error(`velocore exited with ${code}`);
    },
  };
  return new Proxy(handlers, {
    get: (target, key) =>
      typeof key === 'string' && key in target ? target[key] : () => 0,
  }) as WebAssembly.ModuleImports;
}

/** The C side's `env` imports: wasi-libc ships no libm, so ghostty's `log` lands here. */
function envStubs(): WebAssembly.ModuleImports {
  const handlers: Record<string, (...args: number[]) => number> = {
    log: Math.log,
  };
  return new Proxy(handlers, {
    get: (target, key) =>
      typeof key === 'string' && key in target ? target[key] : () => 0,
  }) as WebAssembly.ModuleImports;
}

let corePromise: Promise<Core> | null = null;

/** Load the module once; every pane comes from the same Core. */
export function loadVelocore(url = '/velocore.wasm'): Promise<Core> {
  if (!corePromise) corePromise = instantiate(url);
  return corePromise;
}

async function instantiate(url: string): Promise<Core> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`velocore: ${response.status} ${response.statusText} at ${url}`);
  const module = await WebAssembly.compile(await response.arrayBuffer());

  let memory: WebAssembly.Memory | undefined;
  const getMemory = () => {
    if (!memory) throw new Error('velocore: memory read before instantiation');
    return memory;
  };

  const instance = await WebAssembly.instantiate(module, {
    wasi_snapshot_preview1: wasiStubs(getMemory),
    env: envStubs(),
  });
  const exports = instance.exports as unknown as VelocoreExports;
  memory = exports.memory;

  const abi = exports.velocore_abi();
  if (abi !== abiVersion) {
    throw new Error(`velocore: ABI ${abi}, this loader speaks ${abiVersion} — run npm run sync:core`);
  }
  exports._initialize();
  return new Core(exports);
}
