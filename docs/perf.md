# Terminal performance harness

`scripts/perf.mjs` measures the cost of a terminal frame on the live dev surface and turns
it into a pass/fail verdict: frame time for **full**, **dirty** and **blink** frames, the
**60 fps frame budget**, **canvas pixel sampling**, and a **200x60 grid** scenario. It is a
diagnostic and regression gate for the renderer, not part of `npm run build`.

The renderer under test is the product's own `drawFrameTo` (`src/term/render.ts`): every
frame a pane draws hashes the grid's rows, repaints the rows whose cells changed, and on a
full frame paints every cell. The harness runs that function in the live page against the
live wasm pane (`velocore` ABI 2) and the mounted view's metrics, so the measured path is the
one that blocks the pane's `requestAnimationFrame` loop.

## What each number means

| Frame | What changed since the previous draw | What the renderer does |
|---|---|---|
| `full` | Nothing; the render cache is unusable (first frame, resize, new metrics/font) | Paints background, every row and every glyph |
| `dirty` | `--dirty-rows` rows were recoloured (a hash change, as program output produces) | Hashes every row, clears and repaints only the changed rows |
| `blink` | Only the cursor phase flipped | Repaints the row the cursor sits on (and paints/hides the cursor) |
| `idle` | Nothing (diagnostic, not gated) | Runs the row hash pass and returns early |

The `dirty` and `blink` samples draw a **snapshot of the live frame** (`cloneFrame`) and
mutate it between samples. That keeps the changed rows deterministic and independent of
remote output timing; the pixel buffers, glyphs, colours and metrics are the live pane's.
`full` draws the live pane itself, so each sample also pays the wasm frame copy
(`Pane.frame()`), exactly as the app does.

The **200x60** scenario resizes the sandbox pane's wasm grid to exactly `--grid`
(default `200x60`) with `Pane.resize`, writes a deterministic 60-row coloured screen through
the terminal core (`Pane.write`), and measures the same frame kinds at that size. It then
checks that:

- a second fresh full render is **pixel-identical** to the first,
- recolouring one row changes pixels **in that row**, and
- no pixel **outside that row** changes (the dirty path does not spill).

Finally the pane is restored to its original grid. The Rex-side PTY is **not** resized:
frame time is a renderer property of the grid size, and skipping the PTY round trip keeps
the scenario deterministic.

**Canvas pixel sampling** reads back the live pane canvas and reports the inked fraction
(pixels differing from the frame's default background by more than 24 in RGB distance),
the number of distinct quantized colours, and a checksum. A blank or unpainted surface
therefore cannot pass silently.

## Running

Prerequisites (the same assumptions as `scripts/e2e/run.mjs`):

- Node.js 22+ (`fetch`, `WebSocket`; no packages are installed).
- `rex` on `PATH` for a sandbox, or an existing sandbox at `--rex`
  (default `http://127.0.0.1:47311`, which the dev server proxies as `/api`).
- Chrome/Chromium (`$CHROME`, then `google-chrome`, `chromium`, `chromium-browser`).
- `public/velocore.wasm` (gitignored) in the checkout the harness starts. When missing, it
  copies a sibling velo-android build or runs `scripts/sync-core.sh`; with `--dev` the
  reused server's own checkout supplies it.

```sh
# Human table on stdout; the run's report goes to the artifact directory
# (kept with --keep, or written durably with --out DIR).
node scripts/perf.mjs

# Write the full JSON report for a regression triage.
node scripts/perf.mjs --json perf.json

# Machine-readable only (progress still goes to stderr).
node scripts/perf.mjs --json -

# More samples for a stable p95; custom dirty burst size; custom grid.
node scripts/perf.mjs --samples 80 --dirty-rows 8 --grid 200x60

# Reuse servers already running (the surface must be a Vite dev server).
node scripts/perf.mjs --dev http://127.0.0.1:41733 --rex http://127.0.0.1:47311
```

`node scripts/perf.mjs --help` lists every option: `--rex`, `--dev`, `--dev-port`,
`--chrome`, `--samples` (default 40), `--warmup` (default 5), `--dirty-rows` (default 4),
`--grid` (default `200x60`), `--budget` (default `1000/60` ms), `--json`, `--out`,
`--timeout`, `--headed`, `--keep`.

The harness starts (or reuses) the Rex server and the Vite dev server, launches headless
Chrome with a fresh profile, creates **one** sandbox session through the app's own connect
and new-session controls, then measures. It does not edit app code and leaves product state
alone outside that sandbox session.

## Thresholds and regression criteria

All time gates compare the **p95** against the 60 fps budget (`--budget`, default
`16.667 ms`):

| Check | Limit | Rationale |
|---|---|---|
| `live.full.p95` | `<= 1.00 x budget` | A full repaint must fit one 60 Hz tick |
| `live.dirty.p95` | `<= 0.50 x budget` | A burst of changed rows must fit half a tick |
| `live.blink.p95` | `<= 0.25 x budget` | A cursor repaint must fit a quarter tick |
| `large.full.p95` | `<= 1.00 x budget` | The 200x60 full repaint must still fit a tick |
| `large.dirty.p95` | `<= 0.50 x budget` | Changed rows in a 200x60 grid, half a tick |
| `large.blink.p95` | `<= 0.25 x budget` | Cursor repaint in a 200x60 grid, quarter tick |
| `large.grid.exact` | `200x60` | The pane really resized to the requested grid |
| `live.pixels.painted` | `>= 0.001` | The live canvas shows terminal ink |
| `live.pixels.colors` | `>= 3` | The live canvas is not monochrome |
| `large.pixels.repeat` | `== 0` px | Two fresh full renders match |
| `large.pixels.changedRow` | `>= 1` px | A dirty row repaints |
| `large.pixels.untouched` | `== 0` px | A dirty row does not repaint other rows |

The `idle` hash-only pass is reported in the table and JSON but is **not** gated; it is a
diagnostic for the pane's 530 ms loop.

Exit codes:

| Code | Meaning |
|---|---|
| `0` | Every check passed |
| `1` | A threshold regressed (JSON is still written, a failure screenshot is captured) |
| `2` | Bad usage, or the harness could not start (Rex, dev server, Chrome, page boot, measurement) |

`--budget` changes the limits, not the measurement. Lower it to test a tighter target;
raise it only when documenting a deliberate, accepted allowance.

Sample count matters: with a handful of samples, p95 is effectively the maximum and normal
scheduler jitter can fail a run. Use the default 40 (or more) for baselines and CI.

## JSON report

`--json PATH` writes this shape (also copied to `<artifacts>/perf.json`; `--json -` prints
it on stdout):

```json
{
  "version": "1.0.0",
  "tool": "velo-web-perf",
  "startedAt": "2026-12-09T03:19:16.570Z",
  "finishedAt": "2026-12-09T03:19:43.042Z",
  "environment": {
    "node": "v26.13.0",
    "platform": "linux ... (x64)",
    "cpu": "AMD EPYC 9334 32-Core Processor",
    "chrome": "Chrome/158.0.8127.107",
    "devOrigin": "http://127.0.0.1:41733",
    "rexOrigin": "http://127.0.0.1:47311",
    "headed": false
  },
  "surface": {
    "blockId": "block:...",
    "fontPx": 13,
    "cellW": 7.8,
    "cellH": 17,
    "dpr": 1,
    "canvas": { "width": 1102, "height": 591 },
    "grid": { "cols": 141, "rows": 34 },
    "samples": 40,
    "warmup": 5,
    "dirtyRows": 4
  },
  "budget": {
    "frameMs": 16.667,
    "fullLimitMs": 16.667,
    "dirtyLimitMs": 8.333,
    "blinkLimitMs": 4.167
  },
  "scenarios": {
    "live": {
      "grid": { "cols": 141, "rows": 34 },
      "frames": {
        "full": { "count": 40, "min": 0.6, "median": 0.8, "mean": 0.828, "p95": 0.8, "max": 3.8 },
        "dirty": { "count": 40, "min": 0.1, "median": 0.1, "mean": 0.155, "p95": 0.2, "max": 0.3 },
        "blink": { "count": 40, "min": 0, "median": 0.1, "mean": 0.133, "p95": 0.2, "max": 0.2 },
        "idle": { "count": 40, "min": 0, "median": 0.1, "mean": 0.133, "p95": 0.2, "max": 0.2 }
      },
      "dirtyRows": [1, 2, 3, 4],
      "blinkRow": 1,
      "pixels": {
        "sampled": 325641,
        "paintedFraction": 0.0074,
        "distinctColors": 352,
        "checksum": "0xdb91c314",
        "width": 1102,
        "height": 591
      }
    },
    "large": {
      "expected": { "cols": 200, "rows": 60 },
      "grid": { "cols": 200, "rows": 60 },
      "frames": {
        "full": { "count": 40, "min": 9.5, "median": 10.4, "mean": 10.472, "p95": 10.8, "max": 15.7 },
        "dirty": { "count": 40, "min": 0.8, "median": 1, "mean": 2.058, "p95": 1.4, "max": 31 },
        "blink": { "count": 40, "min": 0.2, "median": 0.4, "mean": 0.355, "p95": 0.4, "max": 0.5 },
        "idle": { "count": 40, "min": 0.3, "median": 0.4, "mean": 0.358, "p95": 0.4, "max": 0.4 }
      },
      "dirtyRows": [1, 2, 3, 4],
      "blinkRow": 1,
      "correctness": {
        "repeatDiff": 0,
        "changedRowDiff": 9202,
        "untouchedDiff": 0,
        "row": 1,
        "band": [17, 34],
        "width": 1560,
        "height": 1020
      }
    }
  },
  "checks": [
    { "id": "live.full.p95", "group": "live", "metric": "p95 full frame", "value": 0.8, "limit": 16.667, "op": "<=", "unit": "ms", "ok": true, "note": "one 60 Hz tick" }
  ],
  "verdict": "pass"
}
```

Every time value is milliseconds, rounded to three decimals. `frames.*` is a statistic set
over the timed samples (`count`, `min`, `median`, `mean`, `p95`, `max`); `p95` is the
nearest-rank 95th percentile and is what the gates use.

## Reference run

Workstation with an AMD EPYC 9334 under a shared simulation load, Chrome 158 headless,
font 13 px, dpr 1, 40 samples, default grid:

| Scenario | Grid | Frame | median | p95 | max | of 16.7 ms |
|---|---|---|---|---|---|---|
| live | 141x34 | full | 0.8 ms | 0.8 ms | 3.8 ms | 5% |
| live | 141x34 | dirty | 0.1 ms | 0.2 ms | 0.3 ms | 1% |
| live | 141x34 | blink | 0.1 ms | 0.2 ms | 0.2 ms | 1% |
| live | 141x34 | idle | 0.1 ms | 0.2 ms | 0.2 ms | — |
| large | 200x60 | full | 10.4 ms | 10.8 ms | 15.7 ms | 65% |
| large | 200x60 | dirty | 1.0 ms | 1.4 ms | 31.0 ms | 8% |
| large | 200x60 | blink | 0.4 ms | 0.4 ms | 0.5 ms | 2% |
| large | 200x60 | idle | 0.4 ms | 0.4 ms | 0.4 ms | — |

Pixel evidence from the same run: live canvas 0.74% inked, 352 distinct colours;
200x60 repeat diff 0 px, changed row 9202 px, untouched rows 0 px. A 200x60 full repaint of
a fully inked screen is the expensive case; it sits around two thirds of the budget here.
The occasional 31 ms dirty maximum is a GC/scheduler outlier that p95 excludes; use more
samples if the tail itself matters.

## Interpreting a regression

- **`live.full` / `large.full` up**: the per-cell paint path (`paintRow`,
  `fillText`/`fillRect` batching, font handling) or metrics changed. Check for new per-cell
  state changes, a lost run batching, or a larger cell/font.
- **`live.dirty` / `large.dirty` up**: `hashRow` cost, `repaintRow` cost, or the number of
  rows considered dirty. Check the dirty-row selection logic, row hashing and clearing.
- **`blink` up**: the cursor row repaint. A cursor that triggers a full row paint across a
  wide grid is expected; a full-frame paint is not (the cache should hit).
- **200x60 checks fail but the live grid passes**: the renderer scales worse than the
  surface; investigate per-cell work and hashing complexity before accepting a larger
  budget.
- **Pixel checks fail**: two fresh renders disagree (non-deterministic paint or a stale
  cache key), a dirty row does not repaint, or a dirty row spills into other rows. That is a
  renderer correctness regression, not a performance one; fix it before looking at timings.
- **`large.grid.exact` fails**: `Pane.resize` did not reach the requested grid (core clamp
  or a pane that cannot grow). The timings still describe the measured grid; the check
  makes the mismatch explicit.

## Measurement caveats

- The timed draw is the **main-thread frame preparation** the app pays inside its render
  loop: wasm frame copy, row hashing, and the canvas 2D commands. Chrome may rasterize
  asynchronously after the call returns; compositor/GPU raster is not part of these
  numbers. Canvas readback (pixel sampling) is a separate, untimed check.
- A full sample invalidates the render cache by resizing the measurement canvas by one
  pixel, which is how a first draw, a resize or new metrics invalidates it in the product.
- The harness reads the app's runtime objects (`window.veloWeb.client`, `veloWeb.views`, the
  view's `metrics`, `dpr` and canvas) to find the live pane; it does not modify app code. A
  rename of those internals fails the run with a measurement error instead of producing
  numbers.
- The large-grid scenario mutates only the sandbox pane's wasm grid and restores it; it
  does not resize the PTY, the app layout, or any other pane.
- Numbers are host- and Chrome-dependent. Compare runs on the same machine, Chrome and
  sample count. A shared host under load can move the tail; use the median/p95, not a
  single run, and keep the reference run as the orientation point.
- This harness is not wired into `tsc`/`vite build`. Run it manually after renderer
  changes, or add it to a performance CI lane with a stable machine.

See `docs/visual/capture.md` for the UI capture harness and `docs/parity.md` row 40 for the
performance epic's scope.
