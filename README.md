# velo-web

Velo's terminal core, running in a browser. A Rex client for the web, built on
`velocore.wasm` — the Zig core [velo-android](../velo-android) already ships on Android.

## Status

Scaffold. The page loads `velocore.wasm`, feeds VT strings through the real Pane
(libghostty-vt), and renders the resulting screen as text. No Rex connection, renderer,
or input handling yet.

## Develop

```sh
npm install
npm run sync:core   # builds velocore.wasm in ../velo-android/native and copies it to public/
npm run dev
```

`VELO_ANDROID=/path/to/velo-android npm run sync:core` when the checkout is elsewhere.

The core is versioned by velo-android (`VERSION`); `sync:core` builds from the checkout's
working tree. A release pin will replace this once the core builds in CI.

## Layout

| Path | What |
|---|---|
| `src/core/loader.ts` | `velocore.wasm` loader: wasi-libc import stubs, `_initialize`, C-ABI wrapper (`Pane`, `Core`) |
| `src/main.ts` | Demo shell: boot, VT input, screen text |
| `scripts/sync-core.sh` | Copies the wasm module from a velo-android checkout |
| `public/velocore.wasm` | Build artifact (gitignored) |
