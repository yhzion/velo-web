# Velo element inventory

Source of truth for "what is on each screen". Every row is one visible element of Velo for Android
(Compose UI) and the web module that owns or must own it. A UI change updates the rows it touches and
the matching `docs/design/gap-matrix.md` row.

## Method and contracts

- Compose source is cited relative to
  `velo-android/app/src/main/java/io/github/yhzion/velo/ui/` as `ui/<File>.kt:<line>`; shared
  theme components are under `ui/theme/`. Web modules are relative to this repository.
- The `testTag("…")` on the cited line is the Android test/board name. The inventory id is that
  name normalized to `<screen>.<element>` (lower case, dots between groups, `$`/`{}` resolved to
  their role). Ids are stable: never rename one without updating `gap-matrix.md`.
- `role` is the interaction or presentation role, not a Compose class.
- `states` lists only states the cited code actually implements (`default`, `hover`, `focus`,
  `pressed`, `selected`, `disabled`, `busy`, `long-press`, `drag`, plus domain states such as
  `unread`, `working`, `blocked`, `failed`, `done`, `armed`, `locked`, `offline`).
- `status` is one of:
  - `integrated` — a web module implements it and the running shell mounts it.
  - `partial` — a web module implements part of it, or it exists only as an unmounted module.
  - `unimplemented` — no web implementation.
- `UNKNOWN` is an explicit gap marker: the Android element or the screenshot region could not be
  established from repository evidence. It is never a placeholder for an invented element.

## Id scheme

`<screen>.<element>[.<part>]`, screens: `splash`, `start`, `pairing`, `sidebar`, `tabs`,
`toolbar`, `rail`, `pane`, `term`, `scroll`, `copy`, `select`, `menu`, `keybar`, `palette`,
`overview`, `float`, `settings`, `notify`, `activity`, `dialog`, `empty`.

## Screenshot map (docs/media)

The media set is a demo capture set, not an annotated element atlas; pixel coordinates are
`UNKNOWN` for every file. Rows refer to `S<n>` and the described region.

| Id | File | Screen / region captured |
|---|---|---|
| S1 | `hero-pinch.gif` | Unfolded workspace, two side-by-side panes, terminal content, pinch-to-zoom. |
| S2 | `minimap.gif` | Zoomed pane, caption minimap overlay and picker. |
| S3 | `layout-unfolded-stacked.png` | Upright unfolded workspace: stacked panes, right rail, caption, key bar. |
| S4 | `layout-cover-stacked.png` | Cover screen: stacked panes, caption, key bar. |
| S5 | `layout-cover-full.png` | Cover screen, one pane full screen: caption tile/title, `Full Screen 2/2`, grip, key bar. |
| S6 | `forward-address.png` | `Forward port 8777?` dialog over a terminal. |
| S7 | `forward-terminal.png` | Terminal printing a `127.0.0.1` URL (link detection source). |
| S8 | `forward-browser.png` | External browser after forwarding (not app chrome). |
| S9 | `forward-page.png` | External browser directory listing (not app chrome). |
| S10 | `bar-portrait.png`, `bar-landscape.png` | Bar phone: stacked panes, rail, caption, key bar. |
| S11 | `fold-cover-portrait.png`, `fold-cover-landscape.png` | Folded device workspace. |
| S12 | `fold-unfolded-portrait.png`, `fold-unfolded-landscape.png` | Unfolded workspace. |
| S13 | `agent-pane.gif` | Agent pane demo; element regions `UNKNOWN` beyond filename. |
| S14 | `remote-file-opened.png` | Remote file opened flow; element regions `UNKNOWN` beyond filename. |
| S15 | `social-preview.png` | README social card; not a product screen. |

## Status summary per screen

| Screen | Rows | Integrated | Partial | Unimplemented |
|---|---|---|---|---|
| splash | 3 | 0 | 0 | 3 |
| start | 39 | 2 | 3 | 34 |
| pairing | 11 | 0 | 3 | 8 |
| sidebar | 33 | 1 | 10 | 22 |
| tabs | 13 | 2 | 5 | 6 |
| toolbar | 11 | 9 | 1 | 1 |
| rail | 14 | 0 | 1 | 13 |
| pane | 15 | 1 | 6 | 8 |
| term | 10 | 7 | 3 | 0 |
| scroll | 2 | 1 | 0 | 1 |
| copy | 6 | 4 | 2 | 0 |
| select | 6 | 1 | 1 | 4 |
| menu | 34 | 2 | 6 | 26 |
| keybar | 20 | 0 | 20 | 0 |
| palette | 7 | 0 | 6 | 1 |
| overview | 14 | 0 | 1 | 13 |
| float | 6 | 1 | 0 | 5 |
| settings | 83 | 0 | 40 | 43 |
| notify | 8 | 0 | 6 | 2 |
| activity | 10 | 0 | 2 | 8 |
| dialog | 22 | 0 | 7 | 15 |
| empty | 10 | 3 | 2 | 5 |
| **total** | **377** | **34** | **125** | **218** |

## Splash

| id | screen | element | role | states | Compose source | screenshot | web owner | status |
|---|---|---|---|---|---|---|---|---|
| `splash.screen` | splash | Full-screen launch surface | container | default | `ui/Splash.kt:215` (`screen-splash`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `splash.wordmark` | splash | "Velo" wordmark that drops in | decoration | animated | `ui/Splash.kt:225` (`splash-wordmark`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `splash.mark` | splash | Traced Velo mark, accessibility name "Velo" | decoration | animated | `ui/Splash.kt:244` (`splash-mark`) | UNKNOWN | `src/app/app.ts` | unimplemented |

## Start / connect

| id | screen | element | role | states | Compose source | screenshot | web owner | status |
|---|---|---|---|---|---|---|---|---|
| `start.screen` | start | Start screen surface | container | default | `ui/StartScreen.kt:551` (`screen-start`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.intro.mark` | start | App mark above the wordmark | decoration | default | `ui/StartScreen.kt:591` (`start-mark`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.intro.wordmark` | start | "Velo" heading | heading | default | `ui/StartScreen.kt:597` (`start-wordmark`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.intro.tagline` | start | "Your computer's terminals, on this phone." | text | default | `ui/StartScreen.kt:603` (`start-tagline`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.steps` | start | Step list 1–3 | list | default | `ui/StartScreen.kt:622` (`start-steps`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.steps.step` | start | One step row, numbered 1–3 | list row | current, done, pending | `ui/StartScreen.kt:629` (`start-step-$number`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.steps.marker` | start | Step disc: number, check, or dot | decoration | current, done, pending | `ui/StartScreen.kt:631` (`start-step-$number-marker`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.steps.title` | start | Step title | text | default | `ui/StartScreen.kt:634` (`start-step-$number-title`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.steps.subtitle` | start | Step hint | text | default | `ui/StartScreen.kt:641` (`start-step-$number-subtitle`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.action` | start | Current step's action card | container | default | `ui/StartScreen.kt:671` (`start-action`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.action.step-line` | start | "Step N of 3 · <name>" | text | default | `ui/StartScreen.kt:674` (`start-step-line`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.connect.address` | start | Rex server address field | text field | default, focus, invalid, taken | `ui/PairingScreen.kt:97`; web equivalent `index.html:13` (`address`) | UNKNOWN | `src/app/app.ts` | integrated |
| `start.connect.submit` | start | "Add"/Connect | button | default, hover, focus, disabled, busy | `ui/PairingScreen.kt:120`; web `index.html:14` (`connect-button`) | UNKNOWN | `src/app/app.ts` | integrated |
| `start.login.card` | start | Tailscale login card | dialog-less card | default | `ui/StartScreen.kt:756` (`login-card`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.login.tailscale-logo` | start | Tailscale logo | decoration | default | `ui/StartScreen.kt:744` (`login-tailscale-logo`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.login.body` | start | Login explanation | text | default | `ui/StartScreen.kt:759` (`login-body`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.login.open-page` | start | "Log in to Tailscale" | button | default, disabled | `ui/StartScreen.kt:760` | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.login.waiting` | start | Waiting card | card | default | `ui/StartScreen.kt:770` (`login-wait-card`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.login.spinner` | start | Indeterminate spinner | progress | busy | `ui/StartScreen.kt:772` (`login-wait-spinner`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.login.reopen` | start | "Open the login page again" | button | default, disabled | `ui/StartScreen.kt:776` (`login-reopen-button`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.login.cancel` | start | "Cancel" wait | button | default | `ui/StartScreen.kt:777` (`login-wait-cancel`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.tailnet.connected` | start | "Connected as <node>" status line | status | connected | `ui/StartScreen.kt:802` (`tailnet-connected`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.computers.card` | start | Tailnet computer picker | card | default | `ui/StartScreen.kt:823` (`computer-picker-card`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.computers.header` | start | "COMPUTERS" heading with count | heading | default | `ui/StartScreen.kt:845` (`computer-picker-header`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.computers.row` | start | Discovered computer row | list row | default, pressed | `ui/StartScreen.kt:895` (`computer-row-$name`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.computers.connect` | start | "Connect <name>" | button | default, hover, focus, pressed | `ui/StartScreen.kt:904` (`computer-connect-$name`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.saved.card` | start | Saved disconnected computers | card | default | `ui/StartScreen.kt:866` (`saved-computers-card`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.searching` | start | "Looking for computers" / paused row | status | busy, paused | `ui/StartScreen.kt:916` (`computer-searching`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.empty.card` | start | No computer found card | card | default | `ui/StartScreen.kt:958` (`no-computer-card`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.empty.message` | start | "No computers found" | live status | default | `ui/StartScreen.kt:960` (`no-computer-message`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.empty.get-rex` | start | "Get Rex for Mac" | button | default, hover | `ui/StartScreen.kt:964` (`get-rex-button`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.empty.search-again` | start | "Search again" | button | default, disabled, busy label | `ui/StartScreen.kt:973` (`search-again-button`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.opening.card` | start | "Opening <name>" progress card | card | busy | `ui/StartScreen.kt:982` (`connecting-card`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.opening.progress` | start | Opening progress bar | progress | busy | `ui/StartScreen.kt:987` (`connecting-progress`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.opening.cancel` | start | "Cancel" opening | button | default | `ui/StartScreen.kt:992` (`connecting-cancel`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.footer` | start | Add-by-QR and Settings footer | container | default | `ui/StartScreen.kt:1004` (`start-footer`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `start.footer.add-qr` | start | "Add by QR code or address" | button | default, hover, focus | `ui/StartScreen.kt:1006` (`add-by-qr-link`) | UNKNOWN | `src/app/qr.ts` | partial |
| `start.footer.settings` | start | "Settings" link | button | default, hover, update-available | `ui/StartScreen.kt:1011` (`start-settings-link`) | UNKNOWN | `src/app/settings.ts` | partial |
| `start.footer.update-dot` | start | Update-available dot | status | unread | `ui/StartScreen.kt:1015` (`start-settings-update-dot`) | UNKNOWN | `src/app/settings.ts` | partial |

Note: the web shell has no start/discovery screen; the only implemented connect surface is the
sidebar's address form, which is the web equivalent of `start.connect.address`/`submit`.

## Pairing (QR / address)

| id | screen | element | role | states | Compose source | screenshot | web owner | status |
|---|---|---|---|---|---|---|---|---|
| `pairing.screen` | pairing | Add-by-QR screen | container | default | `ui/PairingScreen.kt:72` | UNKNOWN | `src/app/qr.ts` | partial |
| `pairing.back` | pairing | Back button | button | default, pressed | `ui/PairingScreen.kt:95` | UNKNOWN | `src/app/qr.ts` | unimplemented |
| `pairing.title` | pairing | "Add by QR code" | heading | default | `ui/PairingScreen.kt:95` | UNKNOWN | `src/app/qr.ts` | unimplemented |
| `pairing.help` | pairing | `rex server tailscale pair` instructions | text | default | `ui/PairingScreen.kt:99` | UNKNOWN | `src/app/qr.ts` | unimplemented |
| `pairing.address` | pairing | Address field | text field | default, focus, invalid, taken | `ui/PairingScreen.kt:103` | UNKNOWN | `src/app/qr.ts` | unimplemented |
| `pairing.add` | pairing | "Add" | button | default, disabled, busy | `ui/PairingScreen.kt:120` | UNKNOWN | `src/app/qr.ts` | unimplemented |
| `pairing.scan` | pairing | "Scan QR code" | button | default, disabled | `ui/PairingScreen.kt:121` | UNKNOWN | `src/app/qr.ts` | partial |
| `pairing.camera` | pairing | Live back-camera preview with decode | viewport | streaming, unavailable, denied | `ui/PairingScreen.kt:150` (`QrScanner`), `:270` | UNKNOWN | `src/app/qr.ts` | partial |
| `pairing.camera-denied` | pairing | Camera-permission notice with "Open Settings" | notice | denied, granted | `ui/PairingScreen.kt:248` | UNKNOWN | `src/app/qr.ts` | unimplemented |
| `pairing.connection` | pairing | Connection progress / Tailscale offer | container | waiting, failed, local-network, reconnect | `ui/PairingScreen.kt:183` | UNKNOWN | `src/app/qr.ts` | unimplemented |
| `pairing.connection.done` | pairing | "Done" | button | default | `ui/PairingScreen.kt:238` | UNKNOWN | `src/app/qr.ts` | unimplemented |

## Sidebar

The sidebar is the persistent left sheet (Android) / `#sidebar` column (web). Android has no
separate "start screen" once a remote connects; this sheet is the navigation surface.

| id | screen | element | role | states | Compose source | screenshot | web owner | status |
|---|---|---|---|---|---|---|---|---|
| `sidebar.surface` | sidebar | Sidebar sheet | container | default, docked, over-panes | `ui/Sidebar.kt:528` (`sidebar`) | S3 (left sheet when open), S10 | `src/app/app.ts` | integrated |
| `sidebar.toolbar` | sidebar | Sidebar toolbar row | container | default | `ui/Sidebar.kt:540` (`sidebar-toolbar`) | UNKNOWN (sidebar closed in media) | `src/app/app.ts` | unimplemented |
| `sidebar.toolbar.toggle` | sidebar | "Toggle Sidebar" | button | default, pressed, focus | `ui/Sidebar.kt:544` (`sidebar-toggle`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `sidebar.toolbar.dock` | sidebar | Dock/undock push-pin switch | toggle | off, on, disabled | `ui/Sidebar.kt:549` (`sidebar-dock`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `sidebar.actions` | sidebar | Glass capsule of three controls | container | default | `ui/Sidebar.kt:552` (`sidebar-actions`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `sidebar.actions.activity` | sidebar | Activity eye toggle | toggle | off, on, unread badge | `ui/Sidebar.kt:555` (`activity-toggle`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `sidebar.actions.palette` | sidebar | Command palette button | button | default, pressed | `ui/Sidebar.kt:558` (`command-palette-button`) | UNKNOWN | `src/app/palette.ts` | partial |
| `sidebar.actions.settings` | sidebar | Settings gear | button | default, update badge | `ui/Sidebar.kt:559` (`settings-gear`), `:561` (`update-dot`) | UNKNOWN | `src/app/settings.ts` | partial |
| `sidebar.device.header` | sidebar | "This Device" header row | list row | default, pressed, offline | `ui/Sidebar.kt:1277` (`DeviceHeader`), `:1282` (`this-device-row`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `sidebar.device.icon` | sidebar | Device icon | decoration | default | `ui/Sidebar.kt:1290` (`this-device-icon`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `sidebar.device.name` | sidebar | Device name | text | default | `ui/Sidebar.kt:1292` (`this-device-name`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `sidebar.device.status` | sidebar | Device status line | status | default, offline | `ui/Sidebar.kt:1294` (`this-device-status`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `sidebar.device.dot` | sidebar | Device state dot | status | ok, warning, danger, off | `ui/Sidebar.kt:1297` (`this-device-dot`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `sidebar.remote.row` | sidebar | Saved remote header row | list row | collapsed, expanded, selected, removed | `ui/Sidebar.kt:1339` (`remote-row-$name`) | UNKNOWN | `src/app/remotes-ui.ts` | partial |
| `sidebar.remote.icon` | sidebar | Remote icon | decoration | connected, connecting, down | `ui/Sidebar.kt:1351` (`remote-row-icon-$name`) | UNKNOWN | `src/app/remotes-ui.ts` | partial |
| `sidebar.remote.name` | sidebar | Remote label | text | default, dimmed | `ui/Sidebar.kt:1358` (`remote-name-$name`) | UNKNOWN | `src/app/remotes-ui.ts` | partial |
| `sidebar.remote.dot` | sidebar | Connection dot | status | up, busy, down | `ui/Sidebar.kt:1367` (`remote-dot-$name`) | UNKNOWN | `src/app/remotes-ui.ts` | partial |
| `sidebar.remote.collapse` | sidebar | Collapse/expand chevron | button | collapsed, expanded | `ui/Sidebar.kt:1369` (`remote-collapse-$name`) | UNKNOWN | `src/app/remotes-ui.ts` | unimplemented |
| `sidebar.remote.menu` | sidebar | Remote "…" menu | button | default, open | `ui/Sidebar.kt:1374` (`remote-menu-$name`) | UNKNOWN | `src/app/remotes-ui.ts` | partial |
| `sidebar.remote.new-session` | sidebar | "New Session" row under an empty remote | button | default, disabled, pressed | `ui/Sidebar.kt:1408` (`remote-new-session-$remote`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `sidebar.session.header` | sidebar | Session header row | list row | selected, collapsed, expanded | `ui/Sidebar.kt:1048` (`session-header-$label`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `sidebar.session.name` | sidebar | Session label | text | default | `ui/Sidebar.kt:1054` (`session-name-$label`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `sidebar.session.collapse` | sidebar | Session collapse control | button | collapsed, expanded | `ui/Sidebar.kt:1057` (`session-collapse-$label`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `sidebar.session.new-tab` | sidebar | Session "+" new tab | button | default, disabled | `ui/Sidebar.kt:1061` (`session-new-tab-$label`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `sidebar.session.menu` | sidebar | Session "…" menu | button | default, open | `ui/Sidebar.kt:1064` (`session-menu-$label`) | UNKNOWN | `src/app/menus.ts` | partial |
| `sidebar.filter` | sidebar | Filter field band | container | default | `ui/Sidebar.kt:756` (`sidebar-filter`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `sidebar.filter.input` | sidebar | Filter text field | text field | default, focus, non-empty | `ui/Sidebar.kt:757` (`sidebar-filter-input`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `sidebar.notices` | sidebar | Notice stack above the filter | container | empty, one, stacked, waiting | `ui/Sidebar.kt:778` (`SidebarNotices`) | UNKNOWN | `src/app/notify.ts` | partial |
| `sidebar.found.header` | sidebar | "FOUND ON TAILNET" | heading | default | `ui/Sidebar.kt:714` (`found-on-tailnet-header`) | UNKNOWN | `src/app/remotes-ui.ts` | unimplemented |
| `sidebar.found.row` | sidebar | Discovered server row, add on tap | list row | default, pressed | `ui/Sidebar.kt:719` (`found-row-${server.name}`) | UNKNOWN | `src/app/remotes-ui.ts` | unimplemented |
| `sidebar.add-remote` | sidebar | "Add Remote…" row | button | default, pressed | `ui/Sidebar.kt:723` (`add-remote-row`) | UNKNOWN | `src/app/remotes-ui.ts` | partial |
| `sidebar.empty.no-match` | sidebar | "No matching tab" | status | filter-empty | `ui/Sidebar.kt:706` | UNKNOWN | `src/app/app.ts` | unimplemented |
| `sidebar.moved-note` | sidebar | Screen-reader announcement of a moved row | live status | transient | `ui/Sidebar.kt:747` (`sidebar-moved-note`) | UNKNOWN | `src/app/app.ts` | unimplemented |

Web currently renders a flat session list (`#sessions`) with selected state, not remotes, sessions,
tabs, filter, or activity; only the connect form and connection status are complete.

## Tabs

Android's tab strip is the sidebar's tab rows (no top tab bar); the web shell adds a top `#tabs`
strip. Both are inventoried here.

| id | screen | element | role | states | Compose source | screenshot | web owner | status |
|---|---|---|---|---|---|---|---|---|
| `tabs.strip` | tabs | Web top tab strip | tab list | default | `index.html:28` (`#tabs`); `src/app/app.ts:151` | UNKNOWN | `src/app/app.ts` | integrated |
| `tabs.tab` | tabs | One tab button in the web strip | tab | active, hover, focus, pressed | `src/app/app.ts:152` | UNKNOWN | `src/app/app.ts` | integrated |
| `tabs.row` | tabs | Android tab row | list row | shown, selected, hover, long-press, swipe | `ui/Sidebar.kt:1103` (`TabRowView`), `:1118` | S3/S10 (no tabs in media) `UNKNOWN` | `src/app/app.ts` | partial |
| `tabs.tile` | tabs | Tab tile: brand, pane count, unread dot, progress pie | decoration | idle, working, unread, progress, behind | `ui/Sidebar.kt:1183` (`tab-tile-$id`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `tabs.title` | tabs | Tab title / running message ticker | text | default, ticker | `ui/Sidebar.kt:1103` (`TabRowView` title), `ui/AttentionAnimation.kt:100` | UNKNOWN | `src/app/app.ts` | partial |
| `tabs.subtitle` | tabs | Second line: state and age | text | working, waiting, offline, idle | `ui/Sidebar.kt:1148` (`subtitle`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `tabs.mark.working` | tabs | Three working dots | status | working | `ui/Sidebar.kt:1191` (`tab-working-$id`) | UNKNOWN | `src/app/activity.ts` | partial |
| `tabs.mark.attention` | tabs | Waiting dot | status | unread/waiting | `ui/Sidebar.kt:1192` (`tab-attention-$id`) | UNKNOWN | `src/app/activity.ts` | partial |
| `tabs.mark.muted` | tabs | Muted speaker glyph | status | muted | `ui/Sidebar.kt:1188` (`tab-muted-$id`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `tabs.close` | tabs | Close button on the shown tab | button | default, disabled, pressed | `ui/Sidebar.kt:1199` (`tab-close-$id`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `tabs.swipe-fill` | tabs | Swipe-to-close danger fill and its "Close" | decoration/status | revealing, armed, close | `ui/Sidebar.kt:1210` (`tab-swipe-fill-$id`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `tabs.swipe-actions` | tabs | Swipe-revealed Rename and Close | buttons | default, destructive | `ui/Sidebar.kt:1201` (`tab-rename-$id`, `tab-swipe-close-$id`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `tabs.menu` | tabs | Tab "…" menu | menu | closed, open; item enabled/disabled | `ui/Sidebar.kt:1220` (`VeloMenu`), `ui/MenuModel.kt:142` | UNKNOWN | `src/app/menus.ts` | partial |

## Toolbar

Android has no separate top toolbar: its commands are the rail's controls, the pane menu, and the
key bar. The web shell adapts them into `#toolbar`. Rows below cite the web control and the
Android command that defines its behavior.

| id | screen | element | role | states | Compose source | screenshot | web owner | status |
|---|---|---|---|---|---|---|---|---|
| `toolbar.strip` | toolbar | Web action toolbar | container | empty-window, window-active | `index.html:29` (`#toolbar`) | UNKNOWN | `src/app/app.ts` | integrated |
| `toolbar.new-tab` | toolbar | "새 탭" / New Tab | button | default, disabled, busy | `index.html:30`; Android `ui/MenuModel.kt:132` (`TabAction`) | UNKNOWN | `src/app/app.ts` | integrated |
| `toolbar.split-h` | toolbar | "좌우 분할" split horizontal | button | default, disabled | `index.html:31`; `ui/MenuModel.kt:240` (`PaneSplit`) | UNKNOWN | `src/app/app.ts` | integrated |
| `toolbar.split-v` | toolbar | "상하 분할" split vertical | button | default, disabled | `index.html:32`; `ui/MenuModel.kt:240` (`PaneSplit`) | UNKNOWN | `src/app/app.ts` | integrated |
| `toolbar.close-pane` | toolbar | "패널 닫기" close pane | button | default, disabled | `index.html:33`; `ui/MenuModel.kt:280` (`PaneAction.Close`) | UNKNOWN | `src/app/app.ts` | integrated |
| `toolbar.copy-mode` | toolbar | "복사 모드" copy mode | toggle | off, on | `index.html:34`; `ui/PaneCopyMode.kt:41` | UNKNOWN | `src/term/view.ts` | integrated |
| `toolbar.font-down` | toolbar | Decrease terminal font size | button | default, min-size disabled | `index.html:36`; `ui/MenuModel.kt:286` (`TextSizeSmaller`) | UNKNOWN | `src/term/view.ts` | integrated |
| `toolbar.font-up` | toolbar | Increase terminal font size | button | default, max-size disabled | `index.html:37`; `ui/MenuModel.kt:285` (`TextLarger`) | UNKNOWN | `src/term/view.ts` | integrated |
| `toolbar.font-reset` | toolbar | Reset text size | button | default | `ui/MenuModel.kt:287` (`TextReset`) | UNKNOWN | `src/term/view.ts` | unimplemented |
| `toolbar.spacer` | toolbar | Flexible spacer between groups | layout | default | `index.html:35` | n/a | `src/app/app.ts` | integrated |
| `toolbar.pane-menu` | toolbar | Pane "…" menu entry point | button | default, disabled | `ui/Rail.kt:212` (`rail-pane-menu`) | UNKNOWN | `src/app/menus.ts` | partial |

## Rail

The right/left glass rail (clock, battery, connection, pane menu, keyboard, window wheel, page
counter, keep-screen-on, overview, sidebar). Web has no rail.

| id | screen | element | role | states | Compose source | screenshot | web owner | status |
|---|---|---|---|---|---|---|---|---|
| `rail.surface` | rail | Glass rail column | container | roomy, squeezed, scrolled | `ui/Rail.kt:194` (`rail`) | S3/S10/S12 (right edge) | `src/app/app.ts` | unimplemented |
| `rail.clock` | rail | Time-of-day clock | status | default | `ui/Rail.kt:205` (`rail-clock`) | S3/S10 (top right) | `src/app/app.ts` | unimplemented |
| `rail.battery` | rail | Battery gauge with network | status | charging, level, network | `ui/Rail.kt:207` (`rail-battery`, `rail-battery-level`) | S3/S10 (under clock) | `src/app/app.ts` | unimplemented |
| `rail.connection` | rail | Connection mark / popover | button+status | up, busy, down, popover-open | `ui/Rail.kt:244` (`rail-connection`), `:250` | S3/S10 | `src/app/app.ts` | unimplemented |
| `rail.pane-menu` | rail | Pane menu "…" | button | default, disabled | `ui/Rail.kt:212` (`rail-pane-menu`) | S3/S10 | `src/app/menus.ts` | partial |
| `rail.keyboard` | rail | On-screen keyboard toggle | toggle | off, on, unavailable | `ui/Rail.kt:215` (`rail-keyboard`) | S3/S10 | `src/term/view.ts` | unimplemented |
| `rail.wheel` | rail | Window wheel / scrubber strip | list | open, turning, front | `ui/Rail.kt:218` (`strip()`), `ui/RailScrubber.kt:570` | UNKNOWN | `src/app/app.ts` | unimplemented |
| `rail.wheel.title` | rail | Wheel window title and tile | list item | front, behind, turned | `ui/RailScrubber.kt:613` (`wheel-title-${id}-name`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `rail.wheel.divider` | rail | Divider between sessions on the wheel | decoration | default | `ui/RailScrubber.kt:586` (`wheel-divider-$i`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `rail.page-counter` | rail | "n / m" tab place in the window | status | default, hidden-when-squeezed | `ui/Rail.kt:220` (`rail-page-counter`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `rail.keep-screen-on` | rail | Keep-screen-on toggle | toggle | off, on | `ui/Rail.kt:222` (`rail-keep-screen-on`) | S3/S10 (cup glyph) | `src/app/app.ts` | unimplemented |
| `rail.overview` | rail | Overview toggle | toggle | closed, open | `ui/Rail.kt:224` (`rail-overview`) | S3/S10 (grid glyph) | `src/app/app.ts` | unimplemented |
| `rail.sidebar` | rail | Sidebar toggle | toggle | closed, open; long-press move | `ui/Rail.kt:226` (`rail-sidebar`) | S3/S10 (right edge) | `src/app/app.ts` | unimplemented |
| `rail.moved-note` | rail | Screen-reader announcement after moving the rail | live status | transient | `ui/Workspace.kt:2174` (`rail-moved-note`) | UNKNOWN | `src/app/app.ts` | unimplemented |

## Pane header and pane chrome

| id | screen | element | role | states | Compose source | screenshot | web owner | status |
|---|---|---|---|---|---|---|---|---|
| `pane.card` | pane | Pane card (focus border, radius) | container | focused, unfocused, preview, floating | `ui/PaneArea.kt:593` (`pane-$number`), `:490` (`paneFrame`) | S3/S5/S10/S12 | `src/term/view.ts` | integrated |
| `pane.caption` | pane | Caption strip under the panes | container | default, compact, squeezed-away | `ui/PaneCaption.kt:60` (`pane-caption`) | S5 (bottom strip) | `src/term/view.ts` | partial |
| `pane.caption.tile` | pane | Tab tile in the caption | decoration | brand, pane count, unread dot, progress | `ui/PaneCaption.kt:109` (`caption-tab-tile`) | S5 (left of caption) | `src/term/view.ts` | unimplemented |
| `pane.caption.title` | pane | "host · tab" caption title | text | default, truncated | `ui/PaneCaption.kt:120` (`pane-caption-title`) | S5 | `src/term/view.ts` | partial |
| `pane.caption.marks` | pane | Activity mark in the caption | status | working, waiting, offline | `ui/PaneCaption.kt:118`, `ui/TabMarks.kt:39` | UNKNOWN | `src/term/view.ts` | unimplemented |
| `pane.caption.zoom-label` | pane | "Full Screen n/m" | status | zoomed | `ui/PaneCaption.kt:70` (`caption-zoom-label`) | S5 (`Full Screen 2/2`) | `src/term/view.ts` | unimplemented |
| `pane.caption.minimap` | pane | Minimap of a zoomed tab | button | enabled, disabled, open-picker | `ui/ZoomMinimap.kt:325` (`caption-minimap`) | S2 | `src/app/minimap.ts` | partial |
| `pane.caption.minimap-picker` | pane | Pane picker popover | popover | closed, open, covered-cell list | `ui/ZoomMinimap.kt:430` (`minimap-picker`), `:488` (`minimap-picker-map`) | S2 | `src/app/minimap.ts` | partial |
| `pane.caption.minimap-cell` | pane | One pane cell in the picker | button | selected, normal, covered | `ui/ZoomMinimap.kt:499` (`minimap-picker-cell-${block}`) | S2 | `src/app/minimap.ts` | partial |
| `pane.handle` | pane | Move handle pill above the pane | button | default, pressed, long-press-drag, focus | `ui/PaneHandle.kt:134` (`PaneHandle`), `:175` | S5 (top grip) | `src/app/layout.ts` | unimplemented |
| `pane.grip` | pane | Floating-pane resize arc | button | default, held, focus, resized | `ui/PaneGrip.kt:83` (`pane-grip`) | S5 (corner arc) | `src/app/layout.ts` | unimplemented |
| `pane.renewing` | pane | Cover shown until a remade surface presents | cover | renewing, lifted | `ui/PaneArea.kt:651` (`pane-renewing-$block`) | UNKNOWN | `src/term/view.ts` | unimplemented |
| `pane.cover` | pane | Cover for a pane that has not drawn in an overview card | cover | covered, lifted | `ui/PaneArea.kt:657` (`pane-cover-$block`) | UNKNOWN | `src/app/layers.ts` | unimplemented |
| `pane.input-paused` | pane | "Input is paused" capsule and scrim | status/cover | paused, reconnect, reason | `ui/PaneArea.kt:133` (`InputPausedCover`), `:157` (`input-paused-mark`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `pane.floating-scrim` | pane | Scrim behind a focused floating pane | decoration | default | `ui/PaneArea.kt:285` (`floating-scrim`) | UNKNOWN | `src/app/layers.ts` | partial |

## Terminal

| id | screen | element | role | states | Compose source | screenshot | web owner | status |
|---|---|---|---|---|---|---|---|---|
| `term.surface` | term | Terminal render surface | canvas | shown, preview, covered, renewing | `ui/TerminalViews.kt:57` (`PaneSurfaceView`), `:255` (`onDraw`) | S1/S3/S5/S10/S12 | `src/term/view.ts` | integrated |
| `term.canvas` | term | Web canvas that draws a frame | canvas | default, focused-pane | `src/term/view.ts:47`, `src/term/render.ts:35` | S3/S10 | `src/term/view.ts` | integrated |
| `term.input` | term | IME target / hidden text area | text field (hidden) | focused, unfocused, copy-mode-off | `ui/TerminalViews.kt:849` (`TerminalInputView`); web `src/term/view.ts:51` | n/a | `src/term/view.ts` | integrated |
| `term.cursor` | term | Cursor (block/bar/underline, blink) | decoration | focused, unfocused, style | `src/term/fonts.ts:459` (`cursorShapeFor`), `src/term/render.ts:35` | S1/S5 | `src/term/render.ts` | integrated |
| `term.selection-tint` | term | Selected cell (fg/bg inversion; the historical id keeps its "tint" name) | decoration | selected | `native/src/term/Renderer.zig:1367` (`inverse = INVERSE != selected`, fg/bg swap); web `src/term/render.ts:220` | UNKNOWN | `src/term/render.ts` | integrated |
| `term.status` | term | Pane error/status line | status | hidden, error | `ui/PaneArea.kt:557` (`PaneCard`), `ui/TerminalViews.kt:404`; web `src/term/view.ts:58` | UNKNOWN | `src/term/view.ts` | integrated |
| `term.link` | term | Tappable URL/path/localhost token | inline link | default, pressed | `ui/TerminalViews.kt:460` (`pressLink`), `:599` (`pointerMenu`) | S7 (terminal URL) | `src/term/links.ts` | partial |
| `term.hardware-key` | term | Hardware keyboard event routing | input | key down/up, modifiers | `ui/TerminalViews.kt:1351` (`dispatchHardwareKey`) | n/a | `src/term/keys.ts` | integrated |
| `term.paste` | term | Clipboard text paste (with line-run confirmation) | action | confirmed, bracketed, refused | `ui/TerminalViews.kt:1248` (`pasteTextIntoPane`), `ui/MenuModel.kt:320` | UNKNOWN | `src/term/view.ts` | partial |
| `term.ime-composition` | term | IME composition / candidate handling | input | composing, committed, cancelled | `ui/TerminalViews.kt:1151` (`onCreateInputConnection`) | n/a | `src/term/view.ts` | partial |

## Scroll badge

| id | screen | element | role | states | Compose source | screenshot | web owner | status |
|---|---|---|---|---|---|---|---|---|
| `scroll.badge` | scroll | "↑ N lines" scroll-to-bottom badge | button | hidden, visible, hover | UNKNOWN (no Android testTag); web `src/term/view.ts:61-66`, `:229-232` | UNKNOWN | `src/term/view.ts` | integrated |
| `scroll.jump` | scroll | Scroll to Top / Bottom / prompt menu items | menu item | enabled, disabled | `ui/MenuModel.kt:489` (`PaneJump`), `ui/PaneMenu.kt:90` | UNKNOWN | `src/app/menus.ts` | unimplemented |

The web badge is constructed at `src/term/view.ts:61` (`pane-scroll`, title `맨 아래로`) and shown
by `:229`; its Android counterpart is only the menu's "Scroll to Bottom" (`MenuModel.kt:489`).

## Copy mode

| id | screen | element | role | states | Compose source | screenshot | web owner | status |
|---|---|---|---|---|---|---|---|---|
| `copy.hint` | copy | "COPY MODE · Shift+arrows select" overlay | status | hidden, shown, transient message | `ui/PaneCopyMode.kt:41`, `:100`; web `src/term/view.ts:68` | UNKNOWN | `src/term/view.ts` | integrated |
| `copy.find` | copy | "Find in pane" | button | default, pressed, busy | `ui/PaneCopyMode.kt:103` (`RowIconButton` Search) | UNKNOWN | `src/term/find.ts` | partial |
| `copy.select-all` | copy | "Select all" | button | default, pressed | `ui/PaneCopyMode.kt:104` | UNKNOWN | `src/term/view.ts` | integrated |
| `copy.copy` | copy | "Copy selection" | button | default, disabled-empty, pressed | `ui/PaneCopyMode.kt:105` | UNKNOWN | `src/term/view.ts` | integrated |
| `copy.exit` | copy | "Exit copy mode" | button | default, pressed | `ui/PaneCopyMode.kt:106` | UNKNOWN | `src/term/view.ts` | integrated |
| `copy.search-bar` | copy | Pane search bar overlay (`/`) | text field + buttons | closed, open, searching, empty, match | `ui/PaneSearchBar.kt` (`PaneSearchBar`), `ui/PaneCopyMode.kt:57` | UNKNOWN | `src/term/find.ts` | partial |

## Selection handles

| id | screen | element | role | states | Compose source | screenshot | web owner | status |
|---|---|---|---|---|---|---|---|---|
| `select.start-handle` | select | Start grip knob + connector line | drag handle | default, held, focus | `ui/SelectionHandles.kt:32` (`knobX/knobY`), `ui/PaneSelection.kt:232` (`draw`) | UNKNOWN | `src/term/view.ts` | unimplemented |
| `select.end-handle` | select | End grip knob + connector line | drag handle | default, held, focus | `ui/SelectionHandles.kt:33`, `ui/PaneSelection.kt:232` | UNKNOWN | `src/term/view.ts` | unimplemented |
| `select.hit-target` | select | 48 dp grip hit radius | gesture | hit, miss | `ui/SelectionHandles.kt:36` (`hit`) | n/a | `src/term/view.ts` | unimplemented |
| `select.pointer-range` | select | Mouse/trackpad drag selection range | gesture selection | dragging, adopted, cleared | `ui/TerminalViews.kt:611` (`pointerPress`), `ui/PaneSelection.kt:114` (`adopt`) | UNKNOWN | `src/term/view.ts` | integrated |
| `select.edge-scroll` | select | Drag past top/bottom scrolls history | gesture | scrolling, stopped | `ui/TerminalViews.kt:213` (`edgeScroll`) | UNKNOWN | `src/term/view.ts` | partial |
| `select.clear` | select | Back / tap clears the selection | action | active, cleared | `ui/PaneSelection.kt:243` (`close`) | n/a | `src/term/view.ts` | unimplemented |

## Context menus

| id | screen | element | role | states | Compose source | screenshot | web owner | status |
|---|---|---|---|---|---|---|---|---|
| `menu.surface` | menu | Anchored glass menu pill | container | open, closed, scrolling | `ui/theme/Overlays.kt:252` (`VeloMenu`), `:273` (`MenuSurface`) | UNKNOWN | `src/app/menus.ts` | partial |
| `menu.item` | menu | One menu item (icon, label, note) | menu item | enabled, disabled, destructive, focus, pressed | `ui/theme/Overlays.kt:300` (`MenuItem`) | UNKNOWN | `src/app/menus.ts` | partial |
| `menu.divider` | menu | Divider between item groups | decoration | default | `ui/theme/Overlays.kt:340` (`MenuDivider`) | UNKNOWN | `src/app/menus.ts` | partial |
| `menu.select-item` | menu | Single-select item with check | menu item | selected, enabled, disabled | `ui/theme/Overlays.kt:355` (`SelectMenuItem`) | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `menu.pane.split-auto` | menu | Split: Auto | menu item | enabled, disabled | `ui/MenuModel.kt:240` (`PaneSplit`) | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `menu.pane.split-right` | menu | Split Right | menu item | enabled, disabled | `ui/MenuModel.kt:240` | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `menu.pane.split-down` | menu | Split Down | menu item | enabled, disabled | `ui/MenuModel.kt:240` | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `menu.pane.split-left` | menu | Split Left | menu item | enabled, disabled | `ui/MenuModel.kt:240` | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `menu.pane.split-up` | menu | Split Up | menu item | enabled, disabled | `ui/MenuModel.kt:240` | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `menu.pane.float` | menu | Float / Dock / Restore in New Tab | menu item | enabled, disabled | `ui/MenuModel.kt:245-249` | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `menu.pane.new-floating` | menu | New Floating Pane | menu item | enabled, disabled | `ui/MenuModel.kt:250` | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `menu.pane.minimize` | menu | Float and Minimize / Minimize Floating Window | menu item | enabled, disabled, blocked-note | `ui/MenuModel.kt:251` | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `menu.pane.move` | menu | Move Pane to Tab… / Move Pane to New Tab | menu item | enabled, disabled | `ui/MenuModel.kt:255-256` | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `menu.pane.zoom` | menu | Zoom / Exit Full Screen | menu item | enabled, disabled | `ui/MenuModel.kt:257-261` | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `menu.pane.balance` | menu | Balance Splits | menu item | enabled, disabled | `ui/MenuModel.kt:262` | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `menu.pane.unread` | menu | Mark as Unread / Mark as Read | menu item | enabled, disabled | `ui/MenuModel.kt:263` | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `menu.pane.mute` | menu | Mute / Unmute | menu item | enabled, disabled | `ui/MenuModel.kt:264` | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `menu.pane.rename` | menu | Rename Pane… | menu item | enabled, disabled | `ui/MenuModel.kt:265` | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `menu.pane.copy` | menu | Copy | menu item | enabled | `ui/MenuModel.kt:266`; web `src/term/view.ts:306` | UNKNOWN | `src/term/view.ts` | integrated |
| `menu.pane.copy-id` | menu | Copy Pane ID | menu item | enabled, disabled | `ui/MenuModel.kt:267` | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `menu.pane.paste` | menu | Paste | menu item | enabled, disabled | `ui/MenuModel.kt:268`; web `src/term/view.ts:310` | UNKNOWN | `src/term/view.ts` | integrated |
| `menu.pane.forward-port` | menu | Forward Port… | menu item | enabled, disabled | `ui/MenuModel.kt:269` | S6 (opens the dialog) | `src/app/menus.ts` | unimplemented |
| `menu.pane.compose` | menu | Compose… | menu item | enabled, disabled | `ui/MenuModel.kt:270` | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `menu.pane.text-size` | menu | Text Size Larger / Smaller / Reset | menu items | enabled | `ui/MenuModel.kt:271-273` | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `menu.pane.close` | menu | Close Pane / Close Tab | menu item | enabled, disabled, destructive | `ui/MenuModel.kt:274-278` | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `menu.pane.close-others` | menu | Close Other Panes | menu item | enabled, disabled, destructive | `ui/MenuModel.kt:279` | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `menu.selection` | menu | Text tools: Open/Copy/Paste/Select All/link | floating action mode | visible/hidden per range | `ui/PaneSelection.kt:240` (`actions`), `:258-271` | UNKNOWN | `src/term/view.ts` | partial |
| `menu.selection.open-link` | menu | Open link / Open file | menu item | visible when link | `ui/PaneSelection.kt:258` | UNKNOWN | `src/term/links.ts` | unimplemented |
| `menu.selection.link-copy` | menu | Copy link / Copy path | menu item | visible when link | `ui/PaneSelection.kt:265` | UNKNOWN | `src/term/links.ts` | unimplemented |
| `menu.tab` | menu | Tab menu (New Tab with…, Rename, unread, mute, move, transfer, close) | menu | open, item enabled/disabled | `ui/Sidebar.kt:1220`, `ui/MenuModel.kt:141` | UNKNOWN | `src/app/menus.ts` | partial |
| `menu.session` | menu | Session menu (Rename, move, close, shortcuts) | menu | open, item enabled/disabled | `ui/MenuModel.kt:88` | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `menu.remote` | menu | Remote menu (New Session, Rename, icon, details, disconnect, remove) | menu | open, item enabled/disabled | `ui/MenuModel.kt:34`, `ui/Sidebar.kt:1374` | UNKNOWN | `src/app/remotes-ui.ts` | partial |
| `menu.activity-row` | menu | Activity row menu | menu | open, item enabled/disabled | `ui/ActivityRows.kt:174` | UNKNOWN | `src/app/activity.ts` | unimplemented |
| `menu.wheel-session` | menu | Session menu from an overview chip | menu | open | `ui/Overview.kt:3835` (`sessionMenu`) | UNKNOWN | `src/app/menus.ts` | unimplemented |

## Key bar

| id | screen | element | role | states | Compose source | screenshot | web owner | status |
|---|---|---|---|---|---|---|---|---|
| `keybar.bar` | keybar | Key strip | container | one-row, two-rows, scrolled | `ui/KeyBar.kt:458` (`KeyBar`), `:490` (`key-bar`) | S3/S5/S10 (bottom) | `src/term/keybar.ts` | partial |
| `keybar.cap` | keybar | One key cap | button | default, hover, focus, pressed, down, armed, locked, disabled | `ui/KeyBar.kt:454` (`KeyCap` call), `:427` (`keyTestTag`) | S5 (bottom caps) | `src/term/keybar.ts` | partial |
| `keybar.mod.ctrl` | keybar | Ctrl / CTL | toggle | off, armed, locked | `ui/KeyBar.kt:79`, `:86`; `key-ctrl` via `:427` | S5 | `src/term/keybar.ts` | partial |
| `keybar.mod.alt` | keybar | Alt | toggle | off, armed, locked | `ui/KeyBar.kt:79`; `key-alt` | S5 | `src/term/keybar.ts` | partial |
| `keybar.mod.shift` | keybar | Shift | toggle | off, armed, locked | `ui/KeyBar.kt:79`; `key-shift` | S5 | `src/term/keybar.ts` | partial |
| `keybar.esc` | keybar | Esc | button | default, pressed, hold | `ui/KeyBar.kt:54`, `:427` (`key-esc`) | S5 | `src/term/keybar.ts` | partial |
| `keybar.tab` | keybar | Tab | button | default, pressed, hold | `ui/KeyBar.kt:54` (`key-tab`) | S5 | `src/term/keybar.ts` | partial |
| `keybar.backtab` | keybar | BackTab (Shift+Tab) | button | default, pressed | `ui/KeyBar.kt:54`, `:70` (`key-backtab`) | S5 | `src/term/keybar.ts` | partial |
| `keybar.enter` | keybar | Enter | button | default, pressed | `ui/KeyBar.kt:54` (`key-enter`) | S5 | `src/term/keybar.ts` | partial |
| `keybar.arrows` | keybar | Arrows joystick cap | joystick | idle, held, repeated, flick | `ui/KeyBar.kt:122` (`ArrowsKey`), `:125` | S5 (✛ cap) | `src/term/keybar.ts` | partial |
| `keybar.navigation` | keybar | Left/Right/Up/Down/Home/End/PgUp/PgDn | buttons | default, pressed, repeat | `ui/KeyBar.kt:54`, `:332` (`NAVIGATION_KEYS`) | S5 | `src/term/keybar.ts` | partial |
| `keybar.space` | keybar | Space | button | default, pressed | `ui/KeyBar.kt:54`, `:67` (`barKeyChar`) | S5 | `src/term/keybar.ts` | partial |
| `keybar.backspace` | keybar | Backspace | button | default, pressed, repeat | `ui/KeyBar.kt:54`, `:335` (`REPEAT_KEYS`) | S5 | `src/term/keybar.ts` | partial |
| `keybar.delete` | keybar | Delete | button | default, pressed, repeat | `ui/KeyBar.kt:54`, `:335` | S5 | `src/term/keybar.ts` | partial |
| `keybar.function` | keybar | F1–F12 | buttons | default, pressed | `ui/KeyBar.kt:50` (`FUNCTION_KEY_CODES`) | UNKNOWN | `src/term/keybar.ts` | partial |
| `keybar.symbols` | keybar | `$`, `&`, `>`, `/`, `~`, `-`, and pipe editing symbols | buttons | default, pressed | `ui/KeyBar.kt:95-105` (`spokenKeyName`) | UNKNOWN | `src/term/keybar.ts` | partial |
| `keybar.paste` | keybar | Paste (clipboard into pane) | button | default, disabled-empty | `ui/KeyBar.kt:75` (`PasteKey`) | S5 | `src/term/keybar.ts` | partial |
| `keybar.macros` | keybar | Macro keys / macro editor entry | buttons | default, missing, editing | `ui/KeyBarEditor.kt` (macro groups), `ui/MacroEditor.kt:100` | UNKNOWN | `src/term/keybar.ts` | partial |
| `keybar.scroll` | keybar | Sideways scroll of a too-narrow bar | gesture | fits, scrolls, edge-fade | `ui/KeyBar.kt:437-441` | S4 (narrow cover) | `src/term/keybar.ts` | partial |
| `keybar.grid` | keybar | Two-row grid layout | layout | one-row, two-rows, empty-cell | `ui/KeyBar.kt:504`, `ui/KeyBarEditor.kt:1125` | S10 (upright) | `src/term/keybar.ts` | partial |

## Palette

| id | screen | element | role | states | Compose source | screenshot | web owner | status |
|---|---|---|---|---|---|---|---|---|
| `palette.surface` | palette | Command palette surface and scrim | modal | closed, open, remote-step | `ui/Palette.kt:40` (`CommandPalette`); `ui/theme/Overlays.kt:577` (`command-palette`) | UNKNOWN | `src/app/palette.ts` | partial |
| `palette.field` | palette | Query field | text field | empty, typed, focus, Go action | `ui/theme/Overlays.kt:600` (`palette-field`, `palette-input`) | UNKNOWN | `src/app/palette.ts` | partial |
| `palette.row` | palette | Matching command/session/tab/remote row | list row | enabled, disabled, selected-by-key, focus | `ui/theme/Overlays.kt:622` (`PaletteRow`, `palette-row-*`) | UNKNOWN | `src/app/palette.ts` | partial |
| `palette.highlight` | palette | Fuzzy-match highlights | decoration | matched characters | `ui/Palette.kt:46`; web `src/app/palette.ts:301` | UNKNOWN | `src/app/palette.ts` | partial |
| `palette.empty.command` | palette | "No matching command" | status | empty | `ui/Palette.kt:109` | UNKNOWN | `src/app/palette.ts` | partial |
| `palette.empty.remote` | palette | "No matching remote" / "No connected remote" | status | empty | `ui/Palette.kt:96-101` | UNKNOWN | `src/app/palette.ts` | partial |
| `palette.new-session-remote` | palette | Second step: pick a remote for New Session | list | closed, open, filtered | `ui/Palette.kt:67`, `:88` | UNKNOWN | `src/app/palette.ts` | unimplemented |

## Overview

| id | screen | element | role | states | Compose source | screenshot | web owner | status |
|---|---|---|---|---|---|---|---|---|
| `overview.stage` | overview | Overview stage / card row / grid | container | closed, opening, open, grid, wheel | `ui/Overview.kt:2395` (`TabStage`), `:2496` (`overview-stage`) | UNKNOWN | `src/app/layers.ts` | unimplemented |
| `overview.strip` | overview | Session strip at the top | container | hidden, shown, scrolling | `ui/Overview.kt:3708` (`SessionStrip`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `overview.strip.remote` | overview | Remote name and icon before its chips | heading | active, inactive | `ui/Overview.kt:3788` (`overview-name-$name`), `:3795` | UNKNOWN | `src/app/app.ts` | unimplemented |
| `overview.strip.chip` | overview | Session chip with tab sketch and count | button | current, normal, offline, attention, long-press | `ui/Overview.kt:3811` (`strip-chip-${chip.id}`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `overview.strip.new-session` | overview | "+" New Session chip | button | enabled, offline | `ui/Overview.kt:3862` (`NewSessionChip`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `overview.grid-header` | overview | "<remote> · <session>" grid header | heading | shown-session, other | `ui/Overview.kt:3037` (`grid-header-...`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `overview.card` | overview | Tab card | button | selected, shown, other-session, offline, lifted, dragging, flying | `ui/Overview.kt:3065` (`OtherPlaceCard`), `:2460` (row cards) | UNKNOWN | `src/app/layers.ts` | unimplemented |
| `overview.card.name` | overview | Tab name under a card | text | default, bright, truncated | `ui/Overview.kt:3234` (`CardName`), `:3111` | UNKNOWN | `src/app/app.ts` | unimplemented |
| `overview.card.new-tab` | overview | New Tab card (plus/spinner) | button | waiting, ready, offline | `ui/Overview.kt:3051` (`NewTabMark`), `:3080` | UNKNOWN | `src/app/app.ts` | unimplemented |
| `overview.note` | overview | Note/Undo strip under the row | status | hidden, undo, moved | `ui/Overview.kt:3257` (`RowNote`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `overview.drum` | overview | Rail window wheel drum of cards | wheel | closed, turning, front | `ui/RailScrubber.kt:520-620` | UNKNOWN | `src/app/app.ts` | unimplemented |
| `overview.drum.title` | overview | Drum window title | text | front, behind | `ui/RailScrubber.kt:613` (`wheel-title-${id}-name`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `overview.scroll` | overview | Row/grid scroll and scrollbar action | scroll | at-start, middle, at-end | `ui/Overview.kt:2490` (`rowSemantics`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `overview.minimap` | overview | Caption minimap as overview of a zoomed tab | button | see `pane.caption.minimap` | `ui/ZoomMinimap.kt:325` | S2 | `src/app/minimap.ts` | partial |

## Floating and minimized panes

| id | screen | element | role | states | Compose source | screenshot | web owner | status |
|---|---|---|---|---|---|---|---|---|
| `float.layer` | float | Floating pane layer placement | container | docked, floating, minimized, focused | `ui/PaneArea.kt:230` (`WindowPanes`), `:177` (`drawnFloating`) | UNKNOWN | `src/app/layers.ts` | integrated |
| `float.tear` | float | Tear a tiled pane off its layout by dragging | gesture | idle, dragging, dropped, cancelled | `ui/FloatTear.kt:282` (`torn-from`), `:312` (`torn-pane`) | UNKNOWN | `src/app/layers.ts` | unimplemented |
| `float.tear-scrim` | float | Dimmed tiled place while a pane is torn | decoration | torn | `ui/FloatTear.kt:282` (`torn-from`) | UNKNOWN | `src/app/layers.ts` | unimplemented |
| `float.minimized-row` | float | Row of minimized-pane capsules | container | empty, scrolling, lifted, disabled | `ui/MinimizedPanes.kt:101` (`minimized-panes`) | UNKNOWN | `src/app/layers.ts` | unimplemented |
| `float.minimized-capsule` | float | One minimized pane capsule (tile, title, status, view) | button | default, lifted, disabled, status | `ui/MinimizedPanes.kt:103` (`minimized-capsule-${block}`), `:160` | UNKNOWN | `src/app/layers.ts` | unimplemented |
| `float.minimized-view` | float | "View on this device" action | button | enabled, disabled | `ui/MinimizedPanes.kt:163` | UNKNOWN | `src/app/layers.ts` | unimplemented |

## Settings

| id | screen | element | role | states | Compose source | screenshot | web owner | status |
|---|---|---|---|---|---|---|---|---|
| `settings.screen` | settings | Settings overlay surface | modal | closed, open | `ui/SettingsScreen.kt:268` (`screen-settings`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.sheet` | settings | Unfolded settings sheet | container | default | `ui/SettingsScreen.kt:270` (`settings-sheet`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.header` | settings | Sheet/page header | container | sheet, home, page | `ui/SettingsScreen.kt:396`, `:410`, `:426` (`settings-header`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.header.title` | settings | "Settings" title | heading | default | `ui/SettingsScreen.kt:400` (`settings-sheet-title`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.page-title` | settings | Open page title | heading | default, long-wraps | `ui/SettingsScreen.kt:383`, `:415`, `:435` (`settings-page-title`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.close` | settings | Close settings | button | default, focus, pressed | `ui/SettingsScreen.kt:402`, `:417`, `:437` (`settings-close`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.back` | settings | Back to parent page/categories | button | default, focus, pressed | `ui/SettingsScreen.kt:370`, `:432` (`settings-back`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.nav` | settings | Category navigation (rows or cards) | list | selected, unselected, chevrons | `ui/SettingsScreen.kt:456` (`settings-nav`), `:465` (`settings-nav-$id`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.nav.icon` | settings | Category icon | decoration | default | `ui/SettingsScreen.kt:473` (`settings-nav-$id-icon`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.nav.label` | settings | Category title | text | selected, normal | `ui/SettingsScreen.kt:475` (`settings-nav-$id-label`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.nav.summary` | settings | Category summary line (folded) | text | default | `ui/SettingsScreen.kt:478` (`settings-nav-$id-summary`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.nav.about-dot` | settings | About update dot | status | unseen, seen | `ui/SettingsScreen.kt:481` (`settings-nav-about-update-dot`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.detail` | settings | Page content scroll area | container | default, scrolled | `ui/SettingsScreen.kt:287`, `:301`, `:305` (`settings-detail`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.saying-line` | settings | Polite live region for page announcements | live status | transient | `ui/SettingsNotifications.kt:295` (`notifications-focus-speech`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.appearance.content` | settings | Appearance page | container | default | `ui/SettingsAppearance.kt:48` (`appearance-content`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.appearance.interface` | settings | "Interface" group | group | default | `ui/SettingsAppearance.kt:49` (`appearance-interface-header`), `:50` (`appearance-interface-group`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.appearance.ui-size` | settings | Interface size segmented control | segmented control | selected, hover, focus | `ui/SettingsAppearance.kt:52` (`appearance-size-options`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.appearance.pane-style` | settings | Comfortable/Compact pane style | segmented control | selected, hover, focus | `ui/SettingsAppearance.kt:57` (`appearance-pane-style-options`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.appearance.overview-layout` | settings | Overview layout | segmented control | selected | `ui/OverviewLayoutSetting.kt:31` (`appearance-overview-options`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.appearance.rail-position` | settings | Rail position | segmented control | selected | `ui/RailPositionSetting.kt:148` (`appearance-rail-position-options`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.appearance.capsule-corner` | settings | Minimized-pane corner | segmented control | selected | `ui/CapsuleCornerSetting.kt` (`CapsuleCornerRow`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.appearance.last-tab` | settings | Closing last tab behavior | segmented control | selected | `ui/SettingsAppearance.kt:71` (`appearance-last-tab-options`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.appearance.auto-balance` | settings | Balance splits switch | toggle | off, on | `ui/SettingsAppearance.kt:79` (`appearance-auto-balance`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.appearance.keep-screen-on` | settings | Keep screen on switch | toggle | off, on | `ui/SettingsAppearance.kt:81` (`appearance-keep-screen-on`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.appearance.highlight` | settings | Active-pane highlight group | group | default, custom | `ui/PaneHighlightSettings.kt:104` (`appearance-active-pane-header`), `:105` (`appearance-active-pane-group`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.appearance.highlight.swatch` | settings | Highlight preset/Custom swatch | radio | selected, unselected, custom | `ui/PaneHighlightSettings.kt:197` (`appearance-highlight-${label}`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.appearance.highlight.preview` | settings | Two-pane highlight preview | decoration | default | `ui/PaneHighlightSettings.kt:137` (`appearance-highlight-preview`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.appearance.terminal` | settings | "Terminal" group | group | default | `ui/SettingsAppearance.kt:84` (`appearance-terminal-header`), `:85` (`appearance-terminal-group`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.appearance.font` | settings | Font row, opens Terminal Font | navigation row | default, pressed | `ui/SettingsAppearance.kt:86` (`appearance-font`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.appearance.font-size` | settings | Font size slider with sample | slider | default, dragging, min, max | `ui/SettingsAppearance.kt:145` (`appearance-font-size-row`), `:155` (`appearance-font-size-slider`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.appearance.text-contrast` | settings | Improve text contrast switch | toggle | off, on | `ui/SettingsAppearance.kt:94` (`appearance-text-contrast`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.appearance.cursor-style` | settings | Cursor style segmented control | segmented control | selected | `ui/SettingsAppearance.kt:97` (`appearance-cursor-style-options`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.appearance.force-style` | settings | Force cursor style switch | toggle | off, on | `ui/SettingsAppearance.kt:107` (`appearance-force-cursor-style`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.keyboard.content` | settings | Keyboard page | container | default | `ui/SettingsKeyboard.kt:106` (`keyboard-content`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.keyboard.keybar` | settings | Key bar group and editor | group | default, one-row, two-rows | `ui/SettingsKeyboard.kt:108`, `:130` (`keyboard-key-bar-group`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.keyboard.layout` | settings | One-row/two-rows layout switch, used-layout mark | segmented control | selected, disabled | `ui/SettingsKeyboard.kt:165` (`keyboard-layout-switch`), `:171` (`keyboard-layout-caption`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.keyboard.bar-preview` | settings | Live key-bar preview and chips | preview | default, hidden, dragging | `ui/SettingsKeyboard.kt:188` (`keyboard-key-bar-preview`), `:409` (`keyboard-key-chips`), `:441` (`keyboard-chip-$key`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.keyboard.macros` | settings | Macros group, editor dialog | group + dialog | empty, list, editing, limit | `ui/MacroEditor.kt:55` (`keyboard-macros-header`), `:100` (`Create/Edit macro`) | UNKNOWN | `src/term/keybar.ts` | partial |
| `settings.keyboard.typing` | settings | Typing group | group | default | `ui/SettingsTyping.kt:168` (`keyboard-typing-header`), `:169` (`keyboard-typing-group`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.keyboard.typing.keep-open` | settings | Keep keyboard open | toggle | off, on | `ui/SettingsTyping.kt:170` (`keyboard-keep-open`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.keyboard.typing.volume` | settings | Key sound volume | segmented control | silent, low, medium, loud | `ui/SettingsTyping.kt:192` (`keyboard-volume-switch`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.keyboard.typing.feel` | settings | Key feel choices, "Try it" bar | radio + preview | selected, off, disabled | `ui/SettingsTyping.kt:223` (`keyboard-feel-list`), `:227` (`keyboard-feel-$setting`), `:268` (`keyboard-try-title`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.keyboard.tap-gestures` | settings | Tap gestures group and enter warning | group | off, on, warning | `ui/SettingsKeyboard.kt:461` (`keyboard-tap-gestures-header`), `:463`, `:471` (`keyboard-enter-warning`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.notifications.content` | settings | Notifications page | container | default | `ui/SettingsNotifications.kt:238` (`notifications-content`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.notifications.activity` | settings | Program activity group | group | default | `ui/SettingsNotifications.kt:239`, `:240` (`notifications-activity-group`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.notifications.background` | settings | Show background notifications | toggle | off, on, permission-blocked | `ui/SettingsNotifications.kt:241` (`notifications-background`) | UNKNOWN | `src/app/notify.ts` | partial |
| `settings.notifications.permission` | settings | Allow notifications / Open Android settings | buttons | default, hidden | `ui/SettingsNotifications.kt:248` (`notifications-allow`, `notifications-android-settings`) | UNKNOWN | `src/app/notify.ts` | partial |
| `settings.notifications.sounds` | settings | Play activity sounds + volume | toggle + slider | off, on, dragging | `ui/SettingsNotifications.kt:256` (`notifications-sounds`), `:310` (`notifications-volume-row`), `:319` | UNKNOWN | `src/app/notify.ts` | partial |
| `settings.notifications.connection` | settings | Background group | group | default | `ui/SettingsNotifications.kt:263`, `:264` (`notifications-connection-group`) | UNKNOWN | `src/app/notify.ts` | partial |
| `settings.notifications.stay-connected` | settings | Stay connected in background | toggle | off, on, unrestricted, restricted | `ui/BackgroundSettings.kt:72` (`notifications-stay-connected`), `:76` (`notifications-battery-row`) | UNKNOWN | `src/app/notify.ts` | partial |
| `settings.notifications.alerts` | settings | Alerts group with per-kind cards | group | default | `ui/SettingsNotifications.kt:269` (`notifications-alerts`), `:341` (`alert-$id`) | UNKNOWN | `src/app/notify.ts` | unimplemented |
| `settings.notifications.alert.notify` | settings | Per-kind background notification switch | toggle | off, on | `ui/SettingsNotifications.kt:357` (`alert-$id-notification-switch`) | UNKNOWN | `src/app/notify.ts` | unimplemented |
| `settings.notifications.alert.sound` | settings | Per-kind activity sound switch and sound menu | toggle + menu | off, on, menu-open | `ui/SettingsNotifications.kt:376` (`alert-$id-sound-switch`), `:370` (`alert-$id-sound-menu`) | UNKNOWN | `src/app/notify.ts` | unimplemented |
| `settings.remotes.content` | settings | Remotes page | container | default | `ui/SettingsRemotes.kt:147` (`remotes-content`) | UNKNOWN | `src/app/remotes-ui.ts` | partial |
| `settings.remotes.device` | settings | This Device / Tailscale row | navigation row | default, status dot | `ui/SettingsRemotes.kt:148`, `:149` (`remotes-this-device-group`), `:155` (`remotes-tailscale-dot`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.remotes.ssh-key` | settings | SSH key row | navigation row | default, unavailable | `ui/SettingsRemotes.kt:160`, `:161` (`remotes-ssh-group`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.remotes.saved` | settings | Saved remotes group | group | empty, list | `ui/SettingsRemotes.kt:165`, `:166` (`remotes-saved-group`) | UNKNOWN | `src/app/remotes-ui.ts` | partial |
| `settings.remotes.saved.row` | settings | Saved remote row with menu | list row | default, disconnected, menu-open | `ui/SettingsRemotes.kt:284` (`saved-remote-row-$name`), `:299` (`saved-remote-menu-$name`) | UNKNOWN | `src/app/remotes-ui.ts` | partial |
| `settings.remotes.forward` | settings | Forwarded-port row with Stop | list row | active, stopping | `ui/SettingsRemotes.kt:188-199` | UNKNOWN | `src/app/remotes-ui.ts` | unimplemented |
| `settings.remotes.add` | settings | "Add Remote…" row | button | default | `ui/SettingsRemotes.kt:201` (`remotes-add-remote-row`) | UNKNOWN | `src/app/remotes-ui.ts` | partial |
| `settings.remotes.control` | settings | Remote-control program copy toggle | toggle | off, on | `ui/SettingsRemotes.kt:209`, `:210` (`remotes-control-group`), `:214` (`remotes-program-copy`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.tailscale.content` | settings | Tailscale device page | page | default | `ui/SettingsTailscale.kt:125` (`tailscale-content`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.tailscale.status` | settings | Status card, state chip, node name | card | running, needs-login, needs-logs, stopped | `ui/SettingsTailscale.kt:126` (`tailscale-status-card`), `:136` (`tailscale-state-chip`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.tailscale.node-name` | settings | Node name row | text | default | `ui/SettingsTailscale.kt:156` (`tailscale-name-row`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.tailscale.login` | settings | Log in / Log out | button | enabled, disabled, busy | `ui/SettingsTailscale.kt:226` (`login-button`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.tailscale.devices` | settings | Other devices list | list | empty, list | `ui/SettingsTailscale.kt:180`, `:181` | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.tailscale.switches` | settings | Send logs / link switches | toggles | off, on, blocked | `ui/SettingsTailscale.kt:271` (`$tag-row`), `:281` (`$tag-switch`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.tailscale.addresses` | settings | Addresses list with Copy | list | default, copied | `ui/SettingsTailscale.kt:307` (`tailscale-addresses`), `:320` (`tailscale-address-$id-copy`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.ssh.content` | settings | SSH key page | page | loading, ready, unavailable | `ui/SshKeySettings.kt:477` (`ssh-content`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.ssh.phone-key` | settings | Phone key card (type, fingerprint, line, copy/share) | card | default, busy | `ui/SshKeySettings.kt:558` (`ssh-phone-key-card`), `:565`, `:573` | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.ssh.imported` | settings | Imported key rows and menu | list | default, busy, menu-open | `ui/SshKeySettings.kt:599` (`ssh-imported-key-row-$place`), `:608` | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.ssh.import` | settings | Import key / Replace key | button | enabled, disabled, failed | `ui/SshKeySettings.kt:640` (`ssh-import-key-button`), `:506` (`ssh-replace-key-caption`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.about.content` | settings | About page | page | default | `ui/SettingsAbout.kt:87` (`about-content`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.about.card` | settings | App card: mark, name, version, description | card | default | `ui/SettingsAbout.kt:90` (`about-app-card`), `:93`-`:98` | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.about.links` | settings | Updates/licenses/source/copy links | list | enabled, disabled | `ui/SettingsAbout.kt:103` (`about-links-group`), `:126` (`about-copy-version`), `:131` (`about-copy-debug`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.about.disclaimer` | settings | Affiliation disclaimer | text | default | `ui/SettingsAbout.kt:137` (`about-disclaimer`) | UNKNOWN | `src/app/settings.ts` | partial |
| `settings.updates.content` | settings | Updates page | page | checking, up-to-date, new-version, failed | `ui/AppUpdateSettings.kt:205` (`updates-content`), `:258` (`updates-check-status`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.updates.new-version` | settings | New-version card | card | hidden, shown | `ui/AppUpdateSettings.kt:207` (`new-version-card`), `:211` (`new-version-title`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.updates.whats-new` | settings | What's-new sections | list | default | `ui/AppUpdateSettings.kt:277` (`whats-new-title`), `:284` (`whats-new-section-*`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.licenses.content` | settings | Open-source licenses list | page/list | default, expanded | `ui/LicenseSettings.kt:93` (`licenses-content`), `:121` (`license-row-$id`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.licenses.detail` | settings | License detail page with badges and texts | page | default, scrolled, offline text | `ui/LicenseSettings.kt:191` (`license-detail-badges`), `:243` (`license-detail-content`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.font.content` | settings | Terminal Font page | page | list, filtered, search | `ui/TerminalFontPicker.kt:160` (`font-picker-content`), `:172` (`font-search`), `:176` (`font-filter`) | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `settings.font.row` | settings | Font row with sample and check | radio | selected, unselected | `ui/TerminalFontPicker.kt:256` (`font-row-$id`), `:267` (`font-check-$id`) | UNKNOWN | `src/app/settings.ts` | unimplemented |

## Notifications and activity

| id | screen | element | role | states | Compose source | screenshot | web owner | status |
|---|---|---|---|---|---|---|---|---|
| `notify.unread-dot` | notify | Unread/attention dot on a tab or caption | status | hidden, unread, waiting, failed | `ui/TabMarks.kt:66-77` (`*-working`, `*-attention`, `*-offline`), `ui/AttentionAnimation.kt:58` | UNKNOWN | `src/app/activity.ts` | partial |
| `notify.bounce` | notify | Tab icon bounce for a waiting/failed report | animation | bouncing, resting | `ui/AttentionAnimation.kt:58` (`bouncesIcon`), `:70` (`BounceMs`) | UNKNOWN | `src/app/activity.ts` | unimplemented |
| `notify.ticker` | notify | Waiting message scrolling in the title | text animation | hidden, showing-title, showing-message | `ui/AttentionAnimation.kt:100` (`showsTicker`), `:120` | UNKNOWN | `src/app/activity.ts` | unimplemented |
| `notify.working-dots` | notify | Three-dot working mark | status animation | working, idle | `ui/TabMarks.kt:100` (`WorkingDots`) | UNKNOWN | `src/app/activity.ts` | partial |
| `notify.error-notice` | notify | Error notice / snackbar | live status | one-line, two-line, renewed, waiting | `ui/Dialogs.kt:143` (`ErrorNotice`), `:97` (`ErrorNoticeTimer`) | UNKNOWN | `src/app/notify.ts` | partial |
| `notify.upload-toast` | notify | Clipboard-file upload progress toast | live status | uploading, failed, done, waiting | `ui/Workspace.kt:1848` (`UploadToast`) | UNKNOWN | `src/app/notify.ts` | partial |
| `notify.permission` | notify | Browser notification permission hint | status | granted, denied, default, unsupported | `src/app/notify.ts:149` (`permissionHint`) | n/a | `src/app/notify.ts` | partial |
| `notify.alert-sound` | notify | Alert sound selection/playback | audio | off, playing, muted | `ui/SettingsNotifications.kt:370`, `ui/notify` counterpart | n/a | `src/app/notify.ts` | partial |
| `activity.list` | activity | Activity-only sidebar list | list | on, off, filtered | `ui/Sidebar.kt:920` (`activityList`) | UNKNOWN | `src/app/activity.ts` | partial |
| `activity.group` | activity | Priority group header (Blocked/Failed/Working/Done) | heading | shown, hidden-empty | `ui/Sidebar.kt:1012` (`activity-group-${title}`), `:1016` | UNKNOWN | `src/app/activity.ts` | partial |
| `activity.row` | activity | One activity row | list row | selected, long-press, hover | `ui/ActivityRows.kt:130` (`activity-row-$id`) | UNKNOWN | `src/app/activity.ts` | unimplemented |
| `activity.row.title` | activity | Tab title (or ticker) | text | default, ticker | `ui/ActivityRows.kt:143` (`activity-title-$id`) | UNKNOWN | `src/app/activity.ts` | unimplemented |
| `activity.row.session` | activity | Session label / progress percent | text | default | `ui/ActivityRows.kt:152` (`activity-session-$id`) | UNKNOWN | `src/app/activity.ts` | unimplemented |
| `activity.row.age` | activity | Relative age of the report | text | seconds, minutes, hours | `ui/ActivityRows.kt:156` (`activity-age-$id`) | UNKNOWN | `src/app/activity.ts` | unimplemented |
| `activity.row.capsule` | activity | Working message capsule | status | working | `ui/ActivityRows.kt:164` (`activity-capsule-$id`) | UNKNOWN | `src/app/activity.ts` | unimplemented |
| `activity.row.well` | activity | Blocked/failed reason well | status | blocked, failed, reason variants | `ui/ActivityRows.kt:166` (`activity-well-$id`) | UNKNOWN | `src/app/activity.ts` | unimplemented |
| `activity.empty` | activity | Empty activity note | status | no-match, disconnected, waiting | `ui/ActivityList.kt:223` (`activityEmptyNote`) | UNKNOWN | `src/app/activity.ts` | unimplemented |
| `activity.row.menu` | activity | Row context menu | menu | open | `ui/ActivityRows.kt:174` | UNKNOWN | `src/app/activity.ts` | unimplemented |

## Dialogs and sheets

| id | screen | element | role | states | Compose source | screenshot | web owner | status |
|---|---|---|---|---|---|---|---|---|
| `dialog.surface` | dialog | Generic dialog surface (title, text, content, actions) | dialog | open, closed, focus-trapped | `ui/theme/Overlays.kt:417` (`VeloDialog`), `:455` (`DialogSurface`) | S6 (Forward port) | `src/app/menus.ts` | partial |
| `dialog.close` | dialog | Cancel / close action | button | default, focus, destructive | `ui/theme/Overlays.kt:455` (`DialogSurface`), `:480` | S6 (`Cancel`) | `src/app/menus.ts` | partial |
| `dialog.confirm` | dialog | Confirming action | button | default, disabled, busy, destructive | `ui/theme/Overlays.kt:455`, `:483` | S6 (`Forward`) | `src/app/menus.ts` | partial |
| `dialog.confirm-simple` | dialog | Confirmation question (discard, close others, overwrite) | dialog | open, destructive | `ui/Dialogs.kt:63` (`ConfirmDialog`) | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `dialog.rename` | dialog | Rename dialog with Name field | dialog | open, empty-invalid, allow-empty | `ui/Dialogs.kt:72` (`RenameDialog`), `:79` | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `dialog.transfer-tab` | dialog | Move Tab to Session | dialog | open, no-destination, picked | `ui/Workspace.kt:88` (`TransferTabDialog`) | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `dialog.reset-terminal` | dialog | Reset terminal confirmation | dialog | open, cancel, destructive | `ui/Workspace.kt:111` (`ResetTerminalDialog`) | UNKNOWN | `src/app/menus.ts` | unimplemented |
| `dialog.forward-port` | dialog | Forward port 8777? | dialog | open, no-port, forwarding | `ui/ForwardPortDialog.kt:206`, `:225` (`forward-port-dialog`) | S6 | `src/app/menus.ts` | unimplemented |
| `dialog.add-remote` | dialog | Add Remote (label, address, QR scan, examples) | dialog | open, invalid, taken, scanning, camera-denied | `ui/HostDialogs.kt:54`, `:66` (`add-remote-dialog`) | UNKNOWN | `src/app/remotes-ui.ts` | partial |
| `dialog.add-remote.scan` | dialog | QR scan button inside Add Remote | button | default, scanning | `ui/HostDialogs.kt:84` (`add-remote-scan-qr`) | UNKNOWN | `src/app/qr.ts` | partial |
| `dialog.remove-remote` | dialog | Remove Remote confirmation | dialog | open, destructive | `ui/HostDialogs.kt:129` (`RemoveRemoteDialog`) | UNKNOWN | `src/app/remotes-ui.ts` | unimplemented |
| `dialog.connect-remote` | dialog | Disconnected remote offer (Connect / Not now) | dialog | open, connect, dismiss | `ui/HostDialogs.kt:150` (`connect-remote-dialog`) | UNKNOWN | `src/app/remotes-ui.ts` | unimplemented |
| `dialog.remote-icon` | dialog | Remote icon picker grid | dialog | open, selected, scrolled | `ui/RemoteIcons.kt:131`, `:140` (`remote-icon-dialog`), `:178` | UNKNOWN | `src/app/remotes-ui.ts` | unimplemented |
| `dialog.ssh-question` | dialog | SSH host-key / password / keyboard-interactive question | dialog | waiting, password, host-key, copy-message, error | `ui/SshDialogs.kt:254` (`SshQuestionDialog`), `:286`, `:338`, `:356` | UNKNOWN | `src/app/app.ts` | unimplemented |
| `dialog.composer` | dialog | Compose / agent prompt sheet with attachments | sheet | default, draft, sending, sent, failed, discard-confirm | `ui/ComposerDialog.kt:97` | UNKNOWN | `src/app/app.ts` | unimplemented |
| `dialog.background-prompt` | dialog | "Get notified while Velo is closed?" | dialog | open, allow, not-now | `ui/BackgroundSettings.kt:97` (`BackgroundPrompt`) | UNKNOWN | `src/app/notify.ts` | unimplemented |
| `dialog.macro` | dialog | Create/Edit macro, step editor | dialog | create, edit, invalid, saved | `ui/MacroEditor.kt:100`, `:155` | UNKNOWN | `src/term/keybar.ts` | partial |
| `dialog.paste-confirm` | dialog | Paste N lines / control-characters confirmation | dialog | open, paste, cancel | `ui/PaneMenu.kt:129`, `ui/Workspace.kt:1787` | UNKNOWN | `src/term/view.ts` | unimplemented |
| `dialog.tailscale-question` | dialog | Tailscale log-out/rename question | dialog | open, destructive | `ui/SettingsTailscale.kt:199` | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `dialog.ssh-key-confirm` | dialog | Replace key / Remove key confirmation | dialog | open, destructive, busy | `ui/SshKeySettings.kt:512`, `:521` | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `dialog.ssh-passphrase` | dialog | Enter Passphrase for an imported key | dialog | open, invalid, busy | `ui/SshKeySettings.kt:537` | UNKNOWN | `src/app/settings.ts` | unimplemented |
| `dialog.file-download` | dialog | Downloading / Install / Open file questions | dialog | downloading, stop, hide, install | `ui/Workspace.kt:1745`, `:1749`, `:1754` | S14 | `src/rex/download.ts` | partial |

## Empty and error states

| id | screen | element | role | states | Compose source | screenshot | web owner | status |
|---|---|---|---|---|---|---|---|---|
| `empty.workspace` | empty | No tab / loading / no-session message | status | loading, no-tabs, none-chosen, no-sessions, disconnected | `ui/PaneArea.kt:69` (`emptyPanes`), `:77` (`emptyText`); web `index.html:40` (`#empty`) | UNKNOWN | `src/app/app.ts` | integrated |
| `empty.actions` | empty | Buttons under the empty area | actions | new-session, new-tab, reconnect, copy-command, show-remotes, local-access | `ui/PaneArea.kt:107` (`emptyActions`) | UNKNOWN | `src/app/app.ts` | partial |
| `empty.connection-status` | empty | Connection status line | status | idle, connecting, connected, error | `index.html:16` (`#connection`); Android `ui/PaneArea.kt:56` (`statusText`) | UNKNOWN | `src/app/app.ts` | integrated |
| `empty.disconnected-notice` | empty | Disconnected remote standalone notice | full-screen notice | connect, leave | `ui/HostDialogs.kt:167` (`disconnected-notice`), `:172` | UNKNOWN | `src/app/app.ts` | unimplemented |
| `empty.local-network` | empty | Local-network permission message and actions | notice | ask, settings | `ui/PairingScreen.kt:225` (`LOCAL_NETWORK_MESSAGE`), `ui/PaneArea.kt:107` | UNKNOWN | `src/app/app.ts` | unimplemented |
| `empty.pane-error` | empty | Pane error line | status | hidden, message | `ui/PaneArea.kt:557` (`PaneCard`); web `src/term/view.ts:58` (`pane-status`) | UNKNOWN | `src/term/view.ts` | integrated |
| `empty.start-no-computer` | empty | Start screen "No computers" card | card | searching, empty, paused | `ui/StartScreen.kt:958` (`no-computer-card`) | UNKNOWN | `src/app/start.ts` | unimplemented |
| `empty.overview-no-tabs` | empty | Session with no tabs (New Tab card only) | empty state | no-tabs, waiting | `ui/Overview.kt:2395` (`TabStage`), `:3051` (`NewTabMark`) | UNKNOWN | `src/app/app.ts` | unimplemented |
| `empty.palette` | empty | No command / no remote | status | empty | `ui/Palette.kt:96-110` | UNKNOWN | `src/app/palette.ts` | partial |
| `empty.activity` | empty | Activity list empty note | status | no-match, disconnected | `ui/ActivityList.kt:223` | UNKNOWN | `src/app/activity.ts` | unimplemented |
