//! velo-web's loader for velocore.wasm: the Zig terminal core velo-android builds.
//!
//! The module is a wasm32-wasi reactor: no `_start`, one `_initialize` (the constructors and
//! wasi-libc's environment setup), and C-ABI exports. The browser has no WASI, so the few
//! imports wasi-libc reaches (clock, random, file descriptors) are stubbed here.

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
}

/** ABI the loader speaks; src/wasm.zig's `abi_version`. */
export const abiVersion = 1;

export class Pane {
  constructor(
    private readonly core: Core,
    readonly ptr: number,
  ) {}

  write(text: string): void {
    const bytes = this.core.encode(text);
    const e = this.core.exports;
    const raw = new Uint8Array(bytes);
    const ptr = e.wasm_alloc(raw.length);
    if (!ptr) throw new Error('velocore: out of memory');
    this.core.bytes().set(raw, ptr);
    e.pane_write(this.ptr, ptr, raw.length);
    e.wasm_free(ptr, raw.length);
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

  get generation(): bigint {
    return this.core.exports.pane_generation(this.ptr);
  }

  destroy(): void {
    this.core.exports.pane_destroy(this.ptr);
  }
}

export class Core {
  private readonly encoder = new TextEncoder();
  private readonly decoder = new TextDecoder();

  constructor(readonly exports: VelocoreExports) {}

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
    return new Pane(this, ptr);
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

export async function loadVelocore(url = '/velocore.wasm'): Promise<Core> {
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
