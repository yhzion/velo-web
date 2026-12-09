# Android reference set

Reference screenshots for `scripts/visual/compare.mjs` pixel mode. Each `<state>.png`
matches the CSS viewport the harness captures at dpr 1, so a comparison is a like-for-like
pixel diff, not a scaled one.

## Source

| Field | Value |
| --- | --- |
| Device | `emulator-5562`, Android SDK x86_64 image, Android 17 (SDK 37) |
| Posture | Foldable open, 1088×821 dp (landscape) |
| Build | `io.github.yhzion.velo` 2.32.0, debug APK from the velo-android working tree (2026-12-09) |
| Density override | `wm size 1088x821`, `wm density 160` so 1 captured pixel is 1 dp |
| Data | Throwaway Rex sandbox on `127.0.0.1:47311` (via `adb reverse`), sessions `Reference` (tab `demo`), `api`, `build`, `docs` |
| Capture tool | `scripts/visual/capture-android.sh` |

The captures are produced at dp scale because the compare harness treats a reference's
pixel size as the CSS viewport at dpr 1. A native 2448×1848 capture would ask Chrome for a
2448 CSS px wide layout, which is three times the Android layout width.

`palette.png` is the 1088×775 content area of that screen: the palette capture included the
system navigation bar, which is not part of the app's rendering target. The other references
are full 1088×821 captures taken with the system bars hidden.

## States

| File | Screen | Notes |
| --- | --- | --- |
| `pane.png` | Terminal pane | Tab strip hidden, copy-mode off, key bar visible |
| `sessions.png` | Sidebar | Remotes, sessions, tabs, filter field |
| `tabs.png` | Sidebar | Same view as `sessions.png`; the sidebar shows each session's tab rows |
| `settings.png` | Settings | Appearance category |
| `palette.png` | Command palette | Empty query, action list, network dimming |
| `copy-mode.png` | Copy mode | Header controls and selection hint |

## Regenerating

```sh
# 1. Install the matching debug build on the emulator.
adb -s emulator-5562 install -r ../velo-android/app/build/outputs/apk/debug/app-debug.apk

# 2. Match the reference posture.
adb -s emulator-5562 shell wm size 1088x821
adb -s emulator-5562 shell wm density 160
adb -s emulator-5562 shell settings put global policy_control 'immersive.navigation=*'

# 3. Connect the app to a sandbox Rex server and open each screen, then capture.
scripts/visual/capture-android.sh --serial emulator-5562 --screens pane,sessions,tabs,settings,palette,copy-mode

# 4. Derive the compare references from the capture names.
cp docs/visual/android/android-pane-emulator-landscape.png docs/visual/android/pane.png
# ...one per state; crop the palette's system bar when it is present.
```

## Using the set

```sh
node scripts/visual/compare.mjs pane --url http://127.0.0.1:41731/
```

On 2026-12-09 the first run reached pixels mode (no fallback) and measured a 50.3% overall
difference at 1088×821, so the reference is wired but the web layout is not yet at parity.
The HTML report is written to `docs/visual/report/pane.html`. Treat the threshold failure as
follow-up work; do not raise thresholds to make it green.

`manifest.tsv` keeps capture history (one row per capture, including superseded attempts).
