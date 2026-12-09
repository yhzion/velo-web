# Velo web — Android design baseline

The single visual reference for the browser client: colours, type, spacing, radii, sizing,
component states, icons and the per-screen composition of **Velo for Android** (`yhzion/velo-android`).
Web implementations must not invent a colour, radius, spacing step or icon when this baseline has one.

- Machine-readable companion: [`tokens.json`](tokens.json) (version 1.0.0). Every token there carries its
  source file and line. This document explains how to read the tokens and how each screen uses them.
- Source revision: `yhzion/velo-android@146ee643dd5cf883dc5baab433ced7a5d4af6ec0`.
  Paths below are relative to that repository unless prefixed.
- Extracted: 2026-12-09. Scope: Epic #52 / leaf #53; parity map in `docs/parity.md`.
- Precedence: source line in `velo-android` → `tokens.json` → this document → screenshots.
  Where the two files disagree, the source line wins and both files must be corrected.

## How to read the tokens

- `dp` values are Android density-independent pixels. On the web, 1 dp = 1 CSS px at a root scale of 1.
- Android has a **Size** setting: Small 0.72, Medium **0.85** (default), Large 1.0
  (`app/src/main/java/io/github/yhzion/velo/ui/theme/Metrics.kt:240-249`).
  Boards are drawn at Medium; code stores the Large value as `medium(n) = n / 0.85` and scales it.
  `tokens.json` gives `mediumDp` (design value) and `largeDp` (code default) for every size.
- Floors: a tap target never goes below **48 dp**, a key cap below **44 dp**, text below **11 sp**
  (`Metrics.kt:255-261`). Lines, blur and shadows never scale (`edge` 1, `paneFocus` 2, `blur` 24,
  `overlayShadow` 12).
- Colour tiers: **measured** (read from a named reference image), **board** (set by the redesign
  canvas), **derived** (no image; derived from the stated token/rule), **reference** (measured but the
  app never loads it). The tier is in each token's `tier` field.

## Appearance policy

The app is **dark only**. `VeloTheme.colors` always returns `VeloPalettes.dark` regardless of the
device theme (`ui/theme/Theme.kt:28-29`). The light palette in `ReferencePalettes.light` exists for
contrast tests and dev tables and is **never loaded** (`ui/theme/Tokens.kt:235`); it is included in
`tokens.json` as `lightReference` for cross-checking only. Do not build a theme switcher from it.

The app requests light system-bar icons over its dark surfaces.

## Colour

Colours are five **surface groups**, one per kind of ground. A screen area reads the group of the
surface it sits on; never mix a role from another group. All groups have the same 17 roles.

| role | backdrop | sidebar | chrome | overlay | sheet |
|---|---|---|---|---|---|
| `surface` | `#000000` | `#0B0C11` | `#0F1015` | `#2E323E` | `#0F1015` |
| `text` | `#FFFFFF` | `#F3F4F9` | `#F5F8FE` | `#FCFEFF` | `#F3F4F9` |
| `secondary` | `#8C8F94` | `#8C8F94` | `#8C8F94` | `#C2C3C9` | `#8C8F94` |
| `disabled` | `#5F6064` | `#5F6064` | `#5F6064` | `#8B8E98` | `#5F6064` |
| `glass` | `#777777` | `#24262B` | `#25282F` | `#393D49` | `#24262B` |
| `glassEdge` | `#7A7A7A` | `#383C42` | `#424348` | `#727588` | `#383C42` |
| `onGlass` | `#2E2E2E` | `#F3F4F9` | `#F5F8FE` | `#FCFEFF` | `#F3F4F9` |
| `glassSelected` | `#9A9A9A` | `#3A3D44` | `#3A3D44` | `#4A4D5C` | `#3A3D44` |
| `selected` | `#131313` | `#191A1F` | `#1D1E23` | `#4A4E59` | `#1D1E23` |
| `divider` | `#2B2C30` | `#2B2C30` | `#2B2C30` | `#444854` | `#2B2C30` |
| `accent` | `#63A2F6` | `#63A2F6` | `#7FA6F5` | `#7FA6F5` | `#63A2F6` |
| `onAccent` | `#000000` | `#0B0C11` | `#0B0C11` | `#0B0C11` | `#0B0C11` |
| `ok` | `#30D158` | `#30D158` | `#30D158` | `#30D158` | `#30D158` |
| `warning` | `#FF9F0A` | `#FF9F0A` | `#FF9F0A` | `#FF9F0A` | `#FF9F0A` |
| `danger` | `#FF453A` | `#FF453A` | `#FF453A` | `#FF9994` | `#FF453A` |
| `dangerText` | `#FF6B61` | `#FF6B61` | `#FF6B61` | `#FF9994` | `#FF6B61` |
| `onDanger` | `#000000` | `#0B0C11` | `#0B0C11` | `#0B0C11` | `#0B0C11` |

Source: `ui/theme/Tokens.kt:127-143` (backdrop), `:150-166` (sidebar), `:169-185` (chrome),
`:188-204` (overlay), `:207-223` (sheet). Per-token image/board notes are in `tokens.json`.

Two chromes have deliberately different accents: the **sidebar and settings** use `#63A2F6`
(MB2 activity dot), while **pane chrome and overlays** use the rail's `#7FA6F5` (CM layout thumbnail).
Keep them distinct.

App-level colours and material (`ui/theme/Tokens.kt:225-231`):

| token | value | use |
|---|---|---|
| `raised` | `#15171D` | a card standing out of the sheet or start screen |
| `textOnRaised` | `#C2C3C9` | a paragraph inside a card; session header label; tag badge |
| `overlayAnchor` | `#15161B` | the ground an overlay's surface colour was measured over |
| `overlayLight` | `0.10` | share of the lightness of what is behind an overlay that shows in it |
| `overlayTint` | `0.45` | share of the colour behind an overlay that shows in it |
| `scrim` | black at 45% | drawn over everything behind an open dialog/menu |
| `paneFocus` | `#7FA6F5` at 70% | the edge of the pane that takes the keys |

### Keycaps and category tints

The key bar is its own visual world (`ui/theme/Tokens.kt:342-369`); keycap tones are gradients:

| tone | face top → bottom | skirt top → bottom | legend | top light |
|---|---|---|---|---|
| escape | `#F05A2E` → `#E9532A` | `#A93A1A` → `#8F3015` | `#1A0B05` | 8% |
| base | `#303135` → `#2D2E32` | `#1D1E21` → `#18191B` | `#ECECEC` | 8% |
| modifier | `#5A5C62` → `#56585E` | `#3C3D42` → `#333438` | `#F4F4F4` | 8% |
| navigation | `#D4D3CF` → `#CDCCC8` | `#9C9B97` → `#8A8985` | `#1A1A1C` | 35% |
| latched | `#86ABF6` → `#7FA6F5` | `#3F5E9C` → `#334E84` | `#0B0C11` | 8% |

Strip `#111214` with a `#26272B` hairline. Paused bar: every cap at 40% opacity.
Settings category tiles: Appearance `#5B4FC4`, Keyboard `#3E4A5E`, Notifications `#9A3B62`,
Remotes `#2F6B57`, About `#2F5E9E` (`Tokens.kt:319-324`), under a white 18 dp glyph.

### Glass and overlay recipes

Two kinds of glass (`ui/theme/Glass.kt:48-89`):

1. **In-window glass** (buttons, capsules, fields, rows): fill `surface.glass`, 1 dp rim
   `surface.glassEdge` drawn as a vertical gradient — full colour at top and bottom, 35% alpha at the
   sides. A selected cell swaps the fill to `surface.glassSelected`.
2. **Overlay material** (menus, dialogs, palette, toast): a blurred copy of what is behind, recoloured by
   `overlayLight`/`overlayTint` into the overlay's own surface, plus a 1 dp `overlay.divider` rim and a
   12 dp shadow. Before Android 12 (or without a source) the fill is the opaque `overlay.surface`.
   On the web: `backdrop-filter: blur(24px)` plus the overlay's surface as a translucent tint; exact
   per-pixel equivalence with arbitrary terminal colours is not achievable.

The scrim is black at 45%. Menus do **not** dim the page (`dims = false`); dialogs, the palette and the
toast host do (`ui/theme/Overlays.kt:116-165`).

## Type

Android uses Roboto, with JetBrains Mono for key legends (`ui/theme/Metrics.kt:192-233`).
Sizes are shown at Medium; the app's line height is Roboto's natural line — no extra leading on a
single label (`robotoLine`: `round(size×1900/2048) + round(size×500/2048)`).

| style | size (Medium) | line | weight | tracking | use |
|---|---|---|---|---|---|
| `body` | 16 sp | 19 | 400 | 0 | row titles, buttons, menu items, field text |
| `bodyStrong` | 16 sp | 19 | 500 | 0 | remote name, selected row, button label |
| `header` | 15 sp | 18 | 500 | 0 | sidebar session headers |
| `title` | 18 sp | 21 | 600 | 0 | settings page title, pane title |
| `caption` | 13 sp | 15 | 400 | 0 | second lines, group headings, status lines |
| `overlayTitle` | 20 sp | 24 | 600 | 0 | dialog/card title |
| `key` | 11 sp (JetBrains Mono) | 14 | 600 | 0.02 em | key legend |
| `clock` | 17 sp | 22 | 600 | 0 | rail clock |
| `screenTitle` | 26 sp | 30 | 600 | 0 | Settings on a phone |
| `pageTitle` | 22 sp | 25 | 600 | 0 | page beside settings categories |
| `wordmark` | 38 sp | 44 | 600 | −0.01 em | start screen |
| `control` | 15 sp | 18 | 400 (selected: 500) | 0 | segmented cell |
| `value` | 15 sp | 18 | 400 | 0 | row value, menu button choice |
| `eyebrow` | 12 sp | 14 | 700 | 0.06 em | capitals heading, e.g. FOUND ON TAILNET |

Source: `ui/theme/Metrics.kt:200-233`. Web substitutes its own font stack, so glyph widths differ by a
few percent; keep the size/weight scale, do not compensate by changing spacing.

## Spacing, radii, sizing

Spacing steps only: **4, 8, 12, 16, 20, 24** (`Metrics.kt:82-94`).

| radius | Medium | use |
|---|---|---|
| `capsule` | 50% | discs, pills, rows, buttons, fields |
| `pane` / `paneCompact` | 16 / 12 | terminal pane cards |
| `overlay` | 32 | dialogs, popovers, palette, copy mode |
| `card` | 16 | raised cards, phone category cards |
| `tile` | 8 | tab tile faces |
| `badge` | 11 | small name badges |
| `group` | 12 | settings groups |
| `sheet` | 20 | settings sheet |
| `pill` | 24 | menus, buttons, fields, segmented tracks |
| `nav` | 30 | settings category rows |

Source: `Metrics.kt:57-80`. Radius `Capsule` is `RoundedCornerShape(percent = 50)` (`Theme.kt:101`).

The sizing table lives in `tokens.json` → `sizes`; the values web work touches most:

| token | Medium | Large | use |
|---|---|---|---|
| `control` | 48 | 48 | round glass control, least touch target |
| `capsule` | 52 | 52.7 | multi-icon capsule thickness |
| `cellInset` | 3 | 3.5 | selected cell inside a capsule |
| `icon` / `iconSmall` | 23.8 / 17 | 28 / 20 | control icon / row icon |
| `row` / `tabRow` | 60 / 56 | 70.6 / 65.9 | settings & list row / tab row |
| `rowPadding` / `rowGap` | 17 / 11.9 | 20 / 14 | row inset / tile-to-title |
| `tabTile` | 30 | 35.3 | tab tile face |
| `field` | 48 | 48 | search or dialog field |
| `sidebar` | 320 | 376.5 | sidebar width |
| `rail` | 60 | 70.6 | workspace rail |
| `keyCap` / `keyGap` / `key` | 44 / 6 / 36 | 51.8 / 7.1 / 42.4 | key bar |
| `gap` / `gapCompact` | 8 / 3.4 | 9.4 / 4 | pane gaps |
| `menuItem` / `menuWidth` | 48 / 242 | 48 / 285 | menus |
| `dialogWidth` | 386 | 454 | dialog max width |
| `paletteWidth` / `paletteHeight` | 357 / 442 | 420 / 520 | command palette (derived) |
| `sheetWidth` / `sheetList` | 820 / 236 | 964.7 / 277.6 | settings sheet |
| `edge` / `paneFocus` | 1 / 2 | 1 / 2 | hairlines / focus edge |

Source: `Metrics.kt:96-190`, `:268-330`.

## Component states

Full state tables with tokens and sources are in `tokens.json` → `components`. Summary:

- **Glass icon button** — rest `glass` fill + `glassEdge` rim + `onGlass` glyph, 28 dp icon;
  selected `glassSelected`; Activity-on is `accent` with `onAccent`; disabled keeps the glass and greys
  the glyph (`Components.kt:103-183`, `Glass.kt:58-89`). No hover/press/focus treatment exists in Android.
- **Capsule** — 52 dp thick, cells 48 with 2 at each end, selected cell inset 3.
- **List row** — min 60 (48 floor), capsule, 20/17 horizontal padding, 14/11.9 leading gap; selected
  fill `selected`; `dimmed` uses `secondary` but still taps; disabled uses `disabled`.
- **Tab row** — min 56, capsule, 12 start / 6 end, 12 gap; selected fill `selected`; see `screens.tabs`.
- **Section header** — `header` (15/500) or `eyebrow` (12/700, 0.06 em); `secondary`.
- **Status mark** — dot `sizes.mark` (8) or icon `sizes.iconSmall`; ok/warning/danger/active/off map to the
  group's state colours (`Components.kt:254-270,695-724`).
- **Key cap** — tones above; pressed darkens the face to `faceBottom`; armed uses `latched`; focus
  draws a 1 dp `accent` outline; paused draws the whole cap at 40% (`Components.kt:452-600`).
- **Switch** — track 51×31 (Medium), 2 inset, 120 ms; on `accent`+white knob, off `glassSelected` +
  `textOnRaised` knob, disabled `glass` + `disabled` knob (`Controls.kt:351-374`).
- **Slider** — 48 target, 4 track (`glassSelected`, filled `accent`), 28 white knob, 1 dp shade.
- **Segmented** — glass pill track, 3 inset, selected `glassSelected` + `onGlass` at 500 weight,
  unselected `secondary`; disabled 40% (`Controls.kt:504-562`).
- **Button** — Primary `accent`/`onAccent` SemiBold; Secondary glass/`onGlass` Medium; Destructive 1 dp
  `danger` rim at 50% + `dangerText`; Text `accent` words (or `dangerText` for Remove). Disabled is
  `selected` fill + `disabled` words. Heights 48 / 40 small / 44 Text or row (`Components.kt:619-689`).
- **Menu** — overlay surface, 24 radius, 8 vertical padding, 200–242 wide, items 48 with 20 horizontal
  padding; icon `secondary`; destructive `dangerText`; divider 1 dp `divider` (`Overlays.kt:252-322`).
- **Field** — 48 glass capsule; focus ring 2 dp `accent`; error ring 2 dp `danger` with `dangerText` line.
- **Dialog** — max 386 wide, 32 radius, 20 side / 22 top / 16 bottom, 16 (or 12) gaps; title
  `overlayTitle`; body `value` in `overlay.secondary` at 1.5 em; Cancel text + filled confirm
  (`sheet.danger` for destructive) (`Overlays.kt:460-531`).
- **Toast** — 48 min, capsule, overlay surface + divider rim; icon 18 `ok`; action `accent`.
- **State chip / tag badge / attention dot** — 12% tint chip with 7 dp dot and `#7EE29A` ok words;
  badge on glass with `radii.badge`; 9 dp dot ringed in the surface behind it.

## Screens

### 1. Sidebar

Hierarchy: toolbar → This Device → one block per saved remote (remote row, session header, tab rows)
→ found-on-tailnet → Add Remote… → Filter band; notices sit under the filter. Activity replaces the
tree with a priority list across remotes.

- Width `sizes.sidebar` (320 Medium), fill `sidebar.surface`, 28 dp rounded clip
  (`ui/Sidebar.kt:528`).
- Toolbar block: min 72 high, 12/12/10/6 padding (`Sidebar.kt:540`); see toolbar below.
- This Device row: min 53 high, icon 20 `secondary`, name `header` Semibold, line `caption`
  `secondary`, 1 px divider beneath (`Sidebar.kt:1282-1298`).
- Remote row: min 56, padding 18 start / 4 end / 4 top, icon 22, gap 12, name `bodyStrong`, note
  `caption`; active remote icon `accent`; removed/disconnected name in `disabled`, no dot
  (`Sidebar.kt:1339-1394`).
- Session header: 44 high, 20 start / 4 end, 4 gap; label `type.header` in `colors.textOnRaised`;
  chevron/new-tab/menu buttons 40×44 with `iconSmall` (`Sidebar.kt:1047-1089`).
- Tab row: 56 high, 12 start / 6 end, 12 gap, capsule; selected pill `selected`
  (`ui/theme/TabRow.kt:64-99`).
- Section header (FOUND ON TAILNET): min 36, 20/20/16/5, `type.eyebrow`, `secondary`
  (`Sidebar.kt:714-717`).
- Filter band: 48 field on a sidebar-coloured band with 12 padding; list bottom padding
  `field + 28` (`Sidebar.kt:586,755-757`).
- Menus opened from a row keep the `…`/`+` button on a glass ground rounded 20 while open
  (`Sidebar.kt:1372-1375`).

Reference screenshots: `velo-android/docs/media/bar-portrait.png` (phone: panes, rail, key bar),
`fold-unfolded-portrait.png`, `fold-unfolded-landscape.png`; none shows the sidebar itself.

Gaps: no shipped sidebar capture; toolbar/sidebar metrics are board values (half pixels round at
density); hover/focus states do not exist in Android.

### 2. Tabs

- 56 dp capsule row; 12 start / 6 end; 12 gap; `type.body` title, `type.caption` status in `secondary`;
  selected row fill `selected` (`TabRow.kt:76-95`).
- Tile 30 face, radius 8; one layer per pane (max 4), pane count from 5, state dot 9 (`ui/theme/Tile.kt`,
  `Metrics.kt:117-121`).
- Trailing: muted icon 16 `secondary`; waiting dot 9 `warning`; working dots 5 dp with 4 dp gaps;
  offline mark (`Sidebar.kt:1187-1195`).
- Close control: 40×44 X on the shown tab; other tabs reveal Rename (Secondary) and Close
  (Destructive) on a left swipe (`Sidebar.kt:1197-1203`). Past the full point the capsule fills
  `danger` with `onDanger` words (`Sidebar.kt:1206-1214`).

Gap: no shipped sidebar/tab capture.

### 3. Toolbar

- One row, min 72, padding 12/12/10/6 (`Sidebar.kt:540`).
- Left: 48 dp glass toggle (`ic_toolbar_sidebar`), then an optional 8 dp gap and dock pin
  (`GlassIconSwitch`, filled pin while docked) (`Sidebar.kt:543-549`).
- Right: 52 dp glass capsule of three 48 dp cells — Activity (eye / eye.fill),
  Command Palette (`ic_toolbar_command`), Settings (`ic_toolbar_gear`) (`Sidebar.kt:552-562`).
- Activity on: cell fill `accent`, glyph `onAccent`; unread reports put an accent dot on the cell
  (on a lit cell: `onAccent` dot in an `accent` ring) (`Components.kt:154-183`).
- Settings update: accent dot on the gear.
- Icons 28 dp inside controls (`Metrics.kt:105`).

Gap: no shipped capture; matches the Sidebar board named in source.

### 4. Pane chrome

- Pane card: radius 16 (12 compact), black `backdrop.surface`, content clipped
  (`ui/PaneArea.kt:484-501`).
- Focused pane: 2 dp `colors.paneFocus` (`#7FA6F5` at 70%), fading with the card animation; Appearance →
  Active pane may recolour it but not its strength (`PaneArea.kt:490-501`, `Tokens.kt:231`).
- Other panes: 1 dp `chrome.selected` hairline (`#1D1E23`).
- Gaps: 8 comfortable / 4 compact (`gapCompact`), plus 4 physical px at the safe-area edges and 2 on
  wider compact windows (`Metrics.kt:139-144`).
- Split grip: 32×3 capsule in `paneFocus` at 50% alpha, 100% while dragged (`PaneArea.kt:471-472`).
- Caption strip under the panes: 40 high at Medium, on `backdrop.surface`, `type.caption` in
  `colors.textOnRaised`, 8 horizontal padding; tile 18; gaps of 8 board units (`ui/PaneCaption.kt:42-61,
  101-106`). Zoom shows a `Full Screen n/m` label in `accent` and a 30 high minimap
  (`PaneCaption.kt:66-81`).

Reference: `bar-portrait.png`, `bar-landscape.png`, `forward-terminal.png`,
`layout-unfolded-stacked.png`, `layout-cover-stacked.png`, `fold-*-stacked` variants.

Gap: the app has no fixed per-pane header bar; host/title live in the caption strip. Terminal colours
are program-controlled; the pane's own ground is the renderer clear colour (black).

### 5. Copy mode

- Bottom-centred `OverlaySurface`: radius 32, overlay fill, 1 px `overlay.divider` rim, 12 shadow,
  16 horizontal padding; **no scrim** (`ui/PaneCopyMode.kt:63-64,97`).
- Text: `"<pane label> · Copy mode"` + second line `"Shift+arrows select"`, `type.caption`,
  `surface.text`, max 2 lines (`PaneCopyMode.kt:100-101`).
- Four 48 dp icon buttons with 20 dp icons in `secondary`: Find in pane, Select all, Copy selection,
  Exit (`PaneCopyMode.kt:102-105`).
- `/` opens the search overlay at TopCenter (same surface, 16 padding); Esc returns to copy mode;
  Esc again exits (`PaneCopyMode.kt:53-61,90-95`).
- Keys: arrows/PageUp/PageDown/Home/End with Shift extend; Ctrl+A select all; Ctrl+C copy.

Gap: the bar has no explicit minimum height in source — hold 48 (the control height).

### 6. Command palette

- Top-centre `OverlaySurface`: width 420 (large) / 357 (medium), max height 520/442, 8 margin,
  radius 32, 16 padding, 8 between field and list (`ui/theme/Overlays.kt:584-603`;
  `Metrics.kt:157-160`).
- Field: 48 glass field with the command glyph; keyboard Go submits (`Overlays.kt:604-610`).
- Row: min 48, 20×8 padding; `type.body` in `text`; a disabled match keeps its place, title in
  `disabled` with a `caption` note in `secondary` (`Overlays.kt:622-635`).
- Scrim: black 45% (`Tokens.kt:230`).

Gaps: no image exists; width/height are declared as derived and should be treated as provisional.

### 7. Settings

Wide windows (both dimensions ≥ 600 dp): a centred sheet. Phones / folded: full screen with categories
first. See `velo-android/docs/settings-design.md`.

- Sheet: 8 margin, max width 820 (Medium), radius 20, 1 px divider ring, shadow 12
  (`ui/SettingsScreen.kt:269-271`, `ui/theme/Glass.kt:110-122`).
- Sheet header: 64 + 1 high, 20 start / 10 end, `Settings` in `type.title` (18), 44 small close button.
- Category column: 236 + 1 wide, `sidebar.surface` fill, divider at the end; rows 60 high, 4 apart,
  8 padding, radius 30; selected row = `selected` pill + Semibold label; 32 dp tinted icon tile at
  radius 9 with an 18 dp white glyph (`SettingsScreen.kt:276-279,450-488`).
- Detail: 24 side padding, page title 22 SemiBold with 18 above (`SettingsScreen.kt:281-287,381-388`).
- Phone: home header 72 / title 26; page header 64 / back 48 / title 18 / close 44; category cards
  62 high, radius 16, 8 apart, 16 side inset, summary `caption`, chevron 16
  (`SettingsScreen.kt:408-484`).
- Groups: heading 13 Medium in `secondary`, 20 above (12 when first); no fill; 1 px `divider` border;
  radius 12; rows inset 16 start / 12 end; dividers start 16 in (`ui/theme/Controls.kt:89-105,156-212`).
- Rows: min 60; label `body`; value 15 `secondary`; chevron 16 `secondary`; disabled label `disabled`
  (`Controls.kt:213-328`).
- Controls: see component states above (switch 51×31, segmented, slider, menu button 44, close 44,
  text field 48, confirmation max 386).

Reference: canvas boards (SetNav, Set*), not `docs/media` screenshots.

### 8. Activity and notification rows

- Activity order: **Blocked, Failed, Working, Done**; empty groups vanish (`ui/ActivityList.kt:12-15`).
- Group header: min 36, 20/20/12/4, `caption` Medium in `secondary`; Blocked adds a 6 dp
  `danger` dot (`ui/Sidebar.kt:1010-1020`).
- Row: 8 horizontal inset, radius 14, selected fill `selected`, padding 12/10/7/7, 12 gap
  (`ui/ActivityRows.kt:129-135`).
- Title `body` in `text`; session and age `caption` in `secondary`, 2 dp between lines
  (`ActivityRows.kt:140-158`).
- Working: three 5 dp dots, 4 dp apart (`ActivityRows.kt:146-148`).
- Message capsule: `text` at 8% alpha, min 24 high, capsule, 10 padding, `caption` `secondary`
  (`ActivityRows.kt:257-262`).
- Reason well: `text` at 7% alpha, radius 10, 12×8 padding; reason `value` in `accent`; message
  `value` in `secondary`, max 2 lines (`ActivityRows.kt:218-225`).
- Terminal/OS notifications on Android use system surfaces; web uses Web Notifications plus an in-app
  toast (see component states) — parity is behavioural, not pixel-identical.

Gap: no shipped Activity capture.

## Icons

`tokens.json` → `icons` lists all 63 drawables with role and optical size. Families:

- **Toolbar** (`ic_toolbar_sidebar`, `_eye`, `_eye_fill`, `_command`, `_gear`) — 28 dp in controls.
- **Activity/status** (`ic_status_blocked`, `_error`, `_done`) — 16 dp in rows.
- **Pane** (`ic_split_above/below/left/right/auto`, `ic_pane_dock`, `ic_pane_float`,
  `ic_drag_handle`) — 20 dp in menus.
- **Remotes** (`ic_remote_*`) — 22 dp in a remote row, 20 in This Device.
- **Settings categories** (`ic_category_*`) — 32 dp tile, 18 dp white glyph.
- **Start/About** (`ic_start_computer`, `ic_start_qr`, `ic_about_mark`, `ic_open_external`).
- **Tab tiles** — Simple Icons brand marks (`ic_brand_*`), tool marks (`ic_mark_*`) and agent marks
  (`ic_agent_*`), drawn at 0.6 × the tile face; tiles also draw a letter or `>_` fallback.

Generic row/menu glyphs (chevrons, `…`, plus, close, search, select-all, copy) come from Material Icons
in Android; the web may use the closest standard icon at the same optical size.

Gap: vector path data is **not** part of this baseline — draw web SVG equivalents at the listed sizes.

## Screenshot map

| file | shows | use for |
|---|---|---|
| `bar-portrait.png` | phone portrait: one pane, focus edge, caption, rail, key bar | pane chrome, caption, rail, key bar |
| `bar-landscape.png` | landscape key bar and panes | pane chrome, key bar |
| `forward-terminal.png` | two panes, key bar, rail, caption | split panes, focus edge, key bar |
| `fold-unfolded-*.png` | unfolded Fold layouts | pane gaps, caption, rail |
| `fold-cover-*.png`, `layout-cover-*.png` | folded/cover layouts | compact pane style |
| `layout-unfolded-stacked.png` | stacked split | split grip, caption |
| `hero-pinch.gif`, `minimap.gif`, `agent-pane.gif` | gesture/zoom/multi-pane | focus, minimap, tiles |

Not covered by shipped screenshots: sidebar, toolbar, tab rows, copy mode, palette, settings, activity.
Those sections cite source lines and canvas-board values instead; add captures before treating them as
pixel-adjudicated.

## Gaps and rules for web implementation

The same list is machine-readable in `tokens.json` → `gaps`. Rules:

1. **No shipped screenshot** for sidebar, tabs, toolbar, copy mode, palette, settings, activity. Match
   source values; do not treat a guessed screenshot as authority.
2. **Light palette is reference-only.** No theme switch from it.
3. **Hover, pointer-press and focus-ring states are undefined** for glass controls, rows, buttons and
   menus. Add web states by changing fill/rim within the same group (`glass`, `glassSelected`,
   `accent`) and document the new derivation; never introduce a new hue.
4. **Icons need web SVG equivalents**; path data is not extracted.
5. **Motion** is only partially tokenised (switch 120 ms). Keep web transitions 100–150 ms and mark them
   derived.
6. **Fonts differ.** Sizes/weights are exact; widths are not. Do not compensate by altering spacing.
7. **Overlay blur** uses `backdrop-filter`; the Android colour-matrix fill cannot be reproduced exactly
   over arbitrary terminal colours. Use the surface colour plus light/tint.
8. **Terminal colours** are program-controlled; the pane ground is black.
9. **Palette width/height are derived** (420/520 at Large), not measured.
10. **Compact outer margins** are Android physical pixels (4 px, 2 px wide-side) — use CSS px, never rem.
11. **Half-pixel board paddings** round per density; expect ±1 px against a 2.625× capture.
12. **Copy-mode minimum height** is not specified; hold the 48 control height.
13. **Korean UI copy, English identifiers** (AGENTS.md). Screen names and labels above are the product's
    English strings; the web must reuse the same labels, menu items, focus order and shortcuts.

## Source map

| area | primary source |
|---|---|
| colours | `ui/theme/Tokens.kt` |
| type, spacing, radii, sizes, scaling | `ui/theme/Metrics.kt` |
| theme wiring, Material mapping, capsule | `ui/theme/Theme.kt` |
| in-window glass, overlay surface, settings sheet | `ui/theme/Glass.kt` |
| components and states | `ui/theme/Components.kt`, `ui/theme/Controls.kt`, `ui/theme/Cards.kt`, `ui/theme/TabRow.kt`, `ui/theme/Overlays.kt`, `ui/theme/Fields.kt`, `ui/theme/KeyCapDraw.kt`, `ui/theme/Tile.kt` |
| sidebar/tabs/toolbar/activity | `ui/Sidebar.kt`, `ui/ActivityRows.kt`, `ui/ActivityList.kt` |
| pane chrome/caption | `ui/PaneArea.kt`, `ui/PaneCaption.kt`, `ui/Rail.kt`, `ui/KeyBar.kt` |
| copy mode | `ui/PaneCopyMode.kt` |
| settings | `ui/SettingsScreen.kt` and `docs/settings-design.md` |
| reference measurements and components narrative | `docs/design-tokens.md`, `docs/settings-design.md`, `docs/fidelity.md` |
