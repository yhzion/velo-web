# Visual comparison harness

`scripts/visual/compare.mjs` captures one web state in headless Chrome and compares it
against the Android reference at `docs/visual/android/<state>.png`. When a reference does
not exist yet, it falls back to a token/structural checklist instead of pretending a pixel
ratio measured fidelity. It is a single command, uses Node's standard library plus the
Chrome already on the machine, and adds no dependencies.

The design SSoT is `docs/design/android-baseline.md` and `docs/design/tokens.json` (landing
through E11). This harness measures; it does not define the design.

```sh
node scripts/visual/compare.mjs shell
node scripts/visual/compare.mjs connect --viewport 412x915 --dpr 2
node scripts/visual/compare.mjs keybar \
  --wait-for .velo-keybar \
  --script docs/visual/scripts/open-keybar.mjs
node scripts/visual/compare.mjs shell --dry-run
```

## One command, two modes

| Mode | When | Verdict |
| --- | --- | --- |
| `pixels` | `docs/visual/android/<state>.png` exists (or `--mode pixels`) | overall and per-region pixel-diff ratios against thresholds |
| `checklist` | no reference yet (or `--mode checklist` / `--checklist`) | structural shell checks, contrast rules, and declared-token comparisons |

`--mode auto` (the default) picks `pixels` when the reference exists and `checklist`
otherwise. `--require-reference` turns a missing reference into an error (exit 2) for CI.
`--dry-run` prints the plan — resolved mode, the fallback reason, every checklist item that
will run, token sources, viewport, outputs and exit policy — without starting Chrome.

Requirements: Node with a global `WebSocket` (Node 22+; verified on Node 26) and Chrome
(`--chrome <path>`, `CHROME_PATH`, or `google-chrome` on `PATH`). As root the script passes
`--no-sandbox` automatically; `--no-sandbox` forces it.

## Size contract

A pixel diff is only meaningful at identical pixel dimensions.

- With a reference and no `--viewport`, the CSS viewport is the reference's pixel size at
  `--dpr 1`: a 412×915 reference captures at 412×915, a 1812×2176 Fold8 capture at
  1812×2176.
- `--viewport WxH --dpr N` captures `W*N × H*N`. The capture must equal the reference size.
- A mismatch is a harness error (exit 2) naming both sizes. The harness never resizes or
  letterboxes an image, because that would hide the layout regression it is meant to catch.
  Recapture the reference at the harness viewport, or pass the viewport that matches it.

Chrome screenshots are taken with `fromSurface`, scrollbars hidden, and device metrics
fixed before navigation. `--mobile` is not exposed on purpose: the Android references are
compared as a rendering target, not as a device-emulation target.

## Loading a state

`--state <name>` names the reference (`docs/visual/android/<state>.png`) and selects a
preset. Supported presets today:

- `shell` — waits for `#app`, `#workspace`; checks the sidebar/tabs/toolbar/panes shell.
- `connect` — waits for `#connect-form`, `#connect-button`; checks address, button, status.

Any other name is valid. It gets the generic shell checks and whatever the caller supplies:

- `--wait-for <selector>` (repeatable, comma separated) — a selector that must be present
  and visible before capture. Use it for overlays and modals (`.velo-keybar`,
  `.velo-palette-panel`, `.velo-qr-panel`).
- `--init <file.js>` — injected before any document script; seed `localStorage`, install a
  fetch stub, pin the theme. Runs in the page's main world.
- `--script <file.js>` — evaluated as an async function body after load, fonts and waits,
  before capture. Drive the UI: click a control, open a palette, type into the filter.
- `--url <url>` — page origin (default `http://127.0.0.1:41731/`).
- `--settle <ms>` — extra delay after load/script (default 250 ms). Animations, caret
  blink and delayed layout are the usual flake sources; freeze them in `--init`/`--script`
  or raise the settle for a known animated surface.

The harness waits for `document.fonts.ready`, so system-font differences can still move
pixels between machines. Capture references and run comparisons with the same Chrome build
and font set; the workstation's Chrome is the intended instrument.

## Pixel comparison

For each pixel the harness takes the maximum absolute per-channel delta (RGBA). A pixel is
`changed` when that delta is greater than `--channel-tolerance` (0–255, default 0). Then:

```
overallRatio = changedPixels / totalPixels
regionRatio  = changedPixelsInRegion / regionPixels
```

Regions default to a `4x8` grid (`--regions 4x8`; columns × rows) in reference-pixel space,
so a regression on one side of the shell does not disappear inside a small overall ratio.
The JSON lists every region with `name`, `x`, `y`, `width`, `height`, `changedPixels`,
`totalPixels`, and `ratio`, and names the worst region and the first region over threshold.
A `*.diff.png` is written with changed pixels in red and unchanged pixels in dim grayscale.

Custom regions (semantic areas, Android hierarchy bands) come from a JSON file:

```json
{
  "regions": [
    { "name": "sidebar", "x": 0, "y": 0, "width": 240, "height": 915 },
    { "name": "tabs", "x": 240, "y": 0, "width": 652, "height": 34 },
    { "name": "toolbar", "x": 240, "y": 34, "width": 652, "height": 44 },
    { "name": "panes", "x": 240, "y": 78, "width": 652, "height": 837 }
  ]
}
```

`--regions <path.json>` accepts `{"regions": […]}` or a bare array; rectangles must fit the
reference and use `width`/`height` (or `w`/`h`). A grid is enough for the first pass; switch
to named regions when a screen has stable semantic bands.

## Threshold policy

Defaults:

| Knob | Default | Meaning |
| --- | --- | --- |
| `--threshold` | `0.005` (0.5%) | fail when the overall diff ratio exceeds it |
| `--region-threshold` | `0.02` (2%) | fail when any region's diff ratio exceeds it |
| `--channel-tolerance` | `0` | per-channel delta treated as identical |

The run passes only when the overall ratio is within `--threshold` **and** no region is over
`--region-threshold`; otherwise it exits 1. 0.5% overall tolerates subpixel text rendering
and a few hundred antialiased pixels on a 400k-pixel screen, not a moved control. The 2%
region budget is intentionally tighter than the overall number: a 4x8 cell is ~1.5% of the
screen at 412×915, so a broken cell cannot hide under the overall budget. With named
regions, keep the region budget tight for chrome bands and looser only where the content is
inherently dynamic (terminal text, media frames).

Policy for changing references: recapture only when the visual delta is the intended change
and was reviewed in the PR (before/after screenshots and the diff). Do not raise the global
thresholds to make a regression green, and do not add a reference that no one has looked at.
For a known-noisy surface, prefer a local `--channel-tolerance` or a `--regions` map that
excludes the dynamic band, and record why in the PR. `--threshold`/`--region-threshold` are
per-invocation overrides; the defaults above are the repo convention.

## Checklist fallback (no reference yet)

When `docs/visual/android/<state>.png` is missing, the harness explains the fallback in
`--dry-run` and runs these fail-severity checks against the live page:

- **Structure** — `#app`, `#sidebar` (width 196–320 px, from the 240 dp baseline scaled),
  `#workspace`, `#tabs`, `#toolbar`, `#panes` visible; sidebar right border and toolbar
  bottom border exactly `1px`; body font 11–14 px; toolbar button font 10–14 px; `html`
  `lang="ko"`; non-empty title; opaque body background. `connect` adds the address field,
  connect button and status line.
- **Contrast (WCAG 2.x)** — body text/bg ≥ 4.5, muted/bg ≥ 3, accent/bg ≥ 3, danger/bg ≥ 3;
  border/surface ≥ 1.2 is a warning only. The ratios are computed from live computed styles
  (alpha composited over the background), not from a hand-maintained table.
- **Declared tokens** — when `docs/design/tokens.json` exists, it is flattened
  (schema-agnostic) and every color or `Npx` value is mapped to live CSS custom properties
  by candidate names (`--<leaf>`, `--color-<leaf>`, `--velo-<leaf>`, `--<path-joined>`, and
  friends). Mapped tokens must equal the live value within 1 channel / 0.5 px. Unmapped
  tokens are reported as `skip` (wired later by the design leaf), never silently failed.
- **Optional per-state checklist** — `docs/visual/checklists/<state>.json` adds exact token
  values, element checks, and contrast pairs for a screen whose contract is known:

  ```json
  {
    "tokens": { "--bg": "#101014", "--accent": "#58c4dc" },
    "elements": [
      { "selector": "#sidebar", "visible": true, "width": [196, 320] },
      { "selector": "#toolbar", "includes": "복사 모드" }
    ],
    "contrast": [{ "fg": "--accent", "bg": "--bg", "min": 3 }]
  }
  ```

  The file is optional and owned by the state/integration leaf; the harness only reads it.

Checklist verdict: exit 0 when every `fail`-severity item passes, exit 1 when any of them
fails. `warn` items (app still booting, low-contrast decorative border) and `skip` items
(no live token mapping) are reported but do not fail. There is no pixel ratio in this mode;
the capture is still saved so a reviewer can look at the actual screen.

## Outputs

Default report directory `docs/visual/report/` (override with `--out`, including `/tmp` for
routine runs):

| File | Content |
| --- | --- |
| `<state>.json` | machine-readable report: mode, viewport, reference/capture sizes, thresholds, regions, result, checklist items, page errors |
| `<state>.html` | self-contained report (images embedded as data URIs): reference/capture/diff, region table with bars, checklist table |
| `<state>.capture.png` | the web capture, always written |
| `<state>.diff.png` | pixel mode only: red changed pixels over dimmed capture |

`--json` prints the report to stdout (suitable for CI logs); `--quiet` suppresses the human
summary. Page-level exceptions and `console.error` messages are collected in `pageErrors` up
to 20 entries. A boot failure (for example a missing `public/velocore.wasm`) is reported
there; the checklist still inspects the static shell and marks the boot warning.

Exit codes: `0` pass, `1` visual regression or checklist failure, `2` usage/harness error
(bad option, missing Chrome, navigation failure, capture/reference size mismatch,
unsupported PNG).

## Adding a reference

1. Run the state with the viewport/dpr that match the Android capture (or let the harness
   derive the viewport from the reference).
2. Review `<state>.capture.png` next to the Android screen; this is a human gate.
3. Store it as `docs/visual/android/<state>.png` (issue #59 owns Android-side capture).
4. Run again in `pixels` mode; commit the reference with the UI change, and attach the HTML
   report or the before/after/diff images to the PR.

## Limitations

- Chrome rendering and fonts are the instrument: different Chrome versions or missing
  fonts change pixels. The harness cannot normalize those away.
- Animations, blinking cursors and video frames are not frozen by default; use `--init` /
  `--script` or a region map. There is no automatic multi-frame stability check.
- The reference must match the capture size; there is no resize/scale option.
- PNG decode supports 8-bit, non-interlaced grayscale/RGB/palette/gray-alpha/RGBA, which
  covers Chrome screenshots and Android adb captures; other PNG variants error out.
- The harness does not create or update references automatically, and it never edits the
  Android source tree.
