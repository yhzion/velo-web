# Velo web parity: coverage census and workarounds

Source: yhzion/velo-android README + docs/connect.md + native src (Rex client, libghostty-vt).
"Web" means the browser client in this repo; the browser cannot open raw sockets, so several
Android capabilities need a relay or a different deployment shape. Epics are built from this
table; impossible rows are not dropped, each carries its workaround.

| # | Feature | Android | Web verdict | Web approach |
|---|---|---|---|---|
| 1 | Rex over HTTPS / Tailscale Serve | native TLS + embedded node | direct | `wss://`; page must be able to reach the host (Tailscale app on device, public endpoint, or same-origin proxy) |
| 2 | Embedded Tailscale node, tailnet discovery | Go node in the APK | impossible | No raw network stack in a page. Use the device's Tailscale app, a tailnet HTTPS name, or a wss relay on the tailnet. Epic 1 documents and surfaces these modes |
| 3 | SSH transport, host keys, socket discovery, passwords | native SSH client over TCP | impossible | Relay daemon (`tools/rex-relay.mjs`) bridges a wss endpoint on the tailnet to ssh; browser only sees wss. Epic 1 ships the design + relay contract; Epic 2 shows it in Remotes |
| 4 | Unix socket paths, named pipes | phone socket | impossible | Same relay daemon (tcp/unix target); address form `relay://` in Epic 2 |
| 5 | QR pairing | ZXing camera | direct | `BarcodeDetector` with jsQR fallback; https/tailnet addresses only |
| 6 | Multiple remotes, icons, fold, disconnect/reconnect | local state + native | direct | localStorage remotes, `session.attach`/bootstrap per connection, reconnect token |
| 7 | Login-server accounts (`alice@host`) | `rex.as.<account>` subprotocol | direct | extra WebSocket subprotocol |
| 8 | Sessions: list/new/rename/move/destroy/labels | control API | direct | session.* methods |
| 9 | Windows/tabs: new/close/label/reorder/transfer, undo close | control API + client.undo_close | direct | session.* + client.undo_close |
| 10 | Places (previous/next opened tab/session/remote) | local history | direct | local navigation stack |
| 11 | Splits: new, direction, ratio, drag divider, swap/move, balance | session.new_split/resize_pane/swap/move | direct | layout tree + drag handles; `session.resize_pane` |
| 12 | Focus navigation, zoom block, full screen, minimap switcher | focus_* + zoom_block + local UI | direct | API + local overlay |
| 13 | Floating layers, minimize/dock | set_layer_state/move_block | direct | layer bounds rendering; state API |
| 14 | Pane close/undo close, captions, pane menu | block.close undoable + client.undo_close | direct | same |
| 15 | Terminal VT: colors, styles, wide cells, cursor, title | libghostty-vt via wasm | direct | ABI 2 frames + canvas renderer (done) |
| 16 | Fonts: OpenMono Nerd, import font, size, contrast, cursor style | Android fonts | direct | web fonts + FontFace import; localStorage settings; core `pane_set_metrics`/theme |
| 17 | Pinch text size | multi-touch | direct | pointer/touch gesture over the pane |
| 18 | Key bar, modifier lock, macros, arrows joystick | Compose key bar | direct | DOM key bar + `pane_key` |
| 19 | Key sounds / typing feel | AAudio synth | workaround | WebAudio approximation; no low-latency guarantee (Epic 5, lower priority) |
| 20 | Scrollback | core viewport scroll | direct | done: wheel/touch/badge/snap |
| 21 | Copy mode, select-all, find in pane | copyModeKey/find | direct | core copy-mode keys + Pane.find; UI overlay |
| 22 | Mouse selection (cell/word/line/shift/right-click) | pointerSelect gesture | direct | PointerEvents → `pane_pointer_select` (done) + context menu |
| 23 | Clipboard text copy/paste | Android clipboard | direct | async Clipboard API |
| 24 | Clipboard image/file paste → remote upload | terminal.upload_begin + bytes stream | workaround | Clipboard `files` → `rex.data.bytes.v1` upload (Chromium); fallback file picker |
| 25 | Terminal notifications (OSC 9/777), activity sounds | OS notifications | workaround | Web Notifications + WebAudio; background delivery limited by browser; reconnect on focus |
| 26 | Activity list: blocked/failed/working/done, progress pie | block events + terminal.format/process | workaround | poll `terminal.format`/`process` on block events + a slow timer; derive state |
| 27 | Per-pane notification rules, mark read/unread, mute | local state | direct | localStorage + UI state |
| 28 | Prompt replies (client.reply, prompt requested/ended) | control API + UI | direct | event → form → client.reply |
| 29 | Remote control: client.action/keymap/performed, key bindings | control API | direct | palette/actions + keymap |
| 30 | Link/path/URL tapping | URL/port/file detection | direct | detect in frame text; open URL; download via blob API |
| 31 | Port forwarding (localhost tap, forward port list) | native local port forward | impossible to replicate exactly | No API to listen on a phone port. Workarounds: same-origin proxy in the page server (`/forward/<port>`), the relay daemon, or copy the address; Epic 8 defines the proxy contract and UI to use it |
| 32 | File open/download from remote, upload | terminal.download_begin/upload_begin | direct | data streams (`rex.data.bytes.v1`) → browser download/upload |
| 33 | Clear/reset terminal | terminal.clear/reset | direct | actions + capability list (block_creator.list) |
| 34 | Command palette across remotes + actions | Compose palette | direct | DOM palette, fuzzy filter, action registry |
| 35 | Settings: remotes, keyboard, appearance, notifications, about | Compose settings | direct | modal settings pages + localStorage |
| 36 | APK updates, signature/digest checks, update channels | native installer | impossible | Replace with PWA service worker update + visible version; SRI/digest for wasm is same-origin trust only |
| 37 | Fold posture, cover screen, multi-window | Android windowing | workaround | responsive CSS + visualViewport; no true multi-window |
| 38 | Background connection, notifications while closed | Android service | workaround | connection lives only while the tab is alive; reconnect token + Web Notifications while open; document |
| 39 | Kitty/terminal images | core image iterator (Android renderer) | future | ABI extension for images; canvas image placement |
| 40 | Performance: render loop, large grids | Native GL renderer | direct | OffscreenCanvas/worker, row-run batching, dirty-row frames (Epic 5/10) |

Verdict counts: direct 27, workaround 8, impossible-with-workaround 5. No Android-only feature is
silently dropped: each impossible row names its browser-era replacement and the epic that owns it.
