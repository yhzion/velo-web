# velo-web

Velo's terminal core, running in a browser. A Rex client for the web, built on
`velocore.wasm` — the Zig core [velo-android](../velo-android) already ships on Android.

## Status

Working Rex client (API revision 31 shapes):

- One control WebSocket: hello, `session.bootstrap`, attach, live `session_view_changed`
  refreshes, reconnect token kept across reloads.
- The session sidebar, window tabs, and the active window's tiled/floating layers from
  `session.view`.
- Terminal streams per visible block: `data.connect` ticket or bootstrap tickets, the
  binary `/api/data` handshake, Ghostty snapshot restore, program output, Rex's
  `resize`/`theme`/`child_exited` messages.
- Canvas terminal: colors, bold/italic/faint/underline/strike/overline, wide cells,
  block/bar/underline cursor, theme applied to the core.
- Scrollback: wheel and touch-drag scroll the terminal's history, a badge shows how many
  rows are below the view, and typing or clicking the badge returns to the live bottom.
- Input: hardware keys through the core's Ghostty key encoder (Android key codes), text
  and IME through a hidden textarea, paste.
- Selection and copy mode: mouse drag selects cells (double/triple click for words/lines,
  Shift-click extends, right-click menu), Ctrl+Shift+F10 or 복사 모드 enters keyboard copy
  mode (arrows/Page/Home/End, Shift extends, Ctrl+A selects all, Ctrl+C copies, Esc leaves).
- Actions: focus window/block, new tab, split left/right or top/bottom, close pane,
  new session, automatic terminal resize to the pane.

The app shell is wired: saved remotes and QR pairing, settings, Android-shaped sidebar/tabs/
toolbar, session and window menus, command palette (Ctrl+Shift+P), focus/minimap, activity and
notification surfaces, prompt replies, key bar, links/find/upload/clear-reset in the pane, PWA
install/update, and dirty-row terminal rendering (selection is inverted like the Android
renderer). Velo Android's dark tokens are the design SSoT.

Parity work is tracked as GitHub epics (#1-#11) with leaf issues; the coverage census and
workarounds for Android-only capabilities are in [docs/parity.md](docs/parity.md), the element
inventory in `docs/design/elements.md`, and the measured gap matrix in
`docs/design/gap-matrix.md` (currently 39 match / 1 accepted / 0 mismatch).

## Verify

```sh
node scripts/e2e/run.mjs                 # 8 CDP cases against a Rex sandbox
node scripts/visual/element-census.mjs --check   # element gap matrix
node scripts/visual/compare.mjs shell    # screenshot/token compare (references pending)
```
## Develop

```sh
npm install
npm run sync:core   # builds velocore.wasm (ABI 2) in ../velo-android/native and copies it
npm run dev
```

`VELO_ANDROID=/path/to/velo-android npm run sync:core` when the checkout is elsewhere.
The core is versioned by velo-android (`VERSION`); `sync:core` builds from the checkout's
working tree.

## How a page reaches Rex

The browser speaks WebSocket only, and an `https://` page may open only `wss://`. Two
deployment shapes work:

1. **Same origin.** Serve the page and reverse-proxy `/api` (WebSocket upgrade included)
   to the Rex server. The dev server does this already: set `rexProxy` in
   `vite.config.ts` to the Rex address, then connect with the page's own address.
2. **Direct.** Point the address field at the Rex server (`https://host[:port]`, `http://…`
   for plain WebSocket, or `ws(s)://…`). The Rex server must authorize the page's origin:
   start it with `--websocket-origin-pattern` matching the page, or host the page on an
   origin Rex already trusts. A `rex.as.<account>` subprotocol selects a login-server
   account.

`http://` pages can reach plain `ws://` servers on the same network; there is no way to
run Android's embedded Tailscale node in a page.

## Layout

| Path | What |
|---|---|
| `src/core/loader.ts` | `velocore.wasm` loader: wasi-libc stubs, `_initialize`, ABI 2 wrapper (`Pane`, `Core`, frames, keys, theme) |
| `src/rex/control.ts` | Control WebSocket: hello, requests, responses, events, locator parsing, reconnect token |
| `src/rex/stream.ts` | Terminal data WebSocket: ticket handshake, snapshot framing, Rex APC messages |
| `src/rex/client.ts` | Session/view state, tickets, stream and pane lifecycle, actions |
| `src/term/render.ts` | Canvas grid renderer |
| `src/term/keys.ts` | Browser keys → Android key codes the core's encoder reads |
| `src/term/view.ts` | One pane on screen: sizing, drawing, input/IME |
| `src/app/app.ts` | Page shell: connect form, sidebar, tabs, pane layout |
| `scripts/sync-core.sh` | Builds and copies the wasm module from a velo-android checkout |
| `public/velocore.wasm` | Build artifact (gitignored) |
