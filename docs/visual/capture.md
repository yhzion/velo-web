# Android reference screenshots

Capture the Velo for Android screens through adb and keep them beside the web
implementation. A design-fidelity PR pairs its web screenshot with the Android
reference for the same screen, so both come from the same build and posture.

The pipeline is [`scripts/visual/capture-android.sh`](../../scripts/visual/capture-android.sh).
It validates the device, package and version, captures the requested screens,
and writes a manifest with the device details. Navigation stays with the
operator: the script captures what the app shows, and `--guided` walks the
screen list one Enter press at a time.

## Quick start

```sh
# Validate a connected device, the package and its version, then stop.
scripts/visual/capture-android.sh --serial emulator-5554 --check-only

# Walk the six screens: open each one when prompted, press Enter to capture.
scripts/visual/capture-android.sh --serial 100.x.x.x:5555 --guided

# Fold8 over Tailscale: connect first, then validate.
scripts/visual/capture-android.sh --connect 100.x.x.x:5555 --check-only
```

Captures and `manifest.tsv` land in `docs/visual/android/`; `--out DIR` puts
them elsewhere (use `/tmp` for a private check). The script never edits the app
state, layout or server data.

## What the script checks

Every check fails closed with a reason on stderr and a documented exit code.

| Check | Failure reason (exit) |
| --- | --- |
| `adb` binary is present | `adb not found` (3) |
| `--connect` succeeds | `adb connect … failed: …` (3) |
| A serial is selected | several devices: lists serials and asks for `--serial`; none: lists `unauthorized`/`offline` peers (3) |
| Device state is `device` | `unauthorized` or `offline` with the reconnect hint (3) |
| Package is installed | `package … is not installed` (4) |
| Version is readable | `could not read versionName` (4) |
| `--expect-version` matches | `versionName '…' does not match` (4) |
| App is in the foreground | top activity printed; `--launch` starts the launcher activity (5) |
| Display is awake | `mWakefulness=…`; `--wake` sends `KEYCODE_WAKEUP` (5) |
| Screenshot is a real PNG | size ≤ 1024 bytes, wrong magic or `screencap` error (6) |

`--check-only` prints the serial, model, Android release, SDK, package version,
physical resolution, dp size and density without capturing anything. A capture
row repeats those values plus the exact captured resolution and orientation.

## Screens

`--list` prints the same table. `--screens a,b` captures a subset; the default
`all` means all six.

| id | Screen | How to reach it (2.32.0-edge build) | Reference detail |
| --- | --- | --- | --- |
| `sessions` | Session list | Open the rail button `Sidebar`; the list shows remotes, sessions, tabs and the activity filter. | Remote rows, session groups, tab rows, unread dots, connection state. |
| `tabs` | Tabs | With the sidebar open, expand one session: its tabs are the sidebar rows (plus, chevron and overflow menus). | Tab titles, subtitles, activity dots, close affordance, selected tab. |
| `pane` | Terminal pane | Close the sidebar on a connected tab with the key bar visible. | 1 px pane border, status strip, key bar, rail buttons, terminal typography. |
| `copy-mode` | Copy mode | Command palette → `Copy Mode` (newer builds also offer `Copy mode` in the pane menu). The header reads `Pane 1 · Copy mode`. | Copy-mode header, Find/Select all/Copy selection/Exit controls, selection colors. |
| `settings` | Settings | Sidebar `Settings` (or palette → `Settings…`). The category list is a valid reference; a category page is also useful for its rows. | Sheet fill, category tiles and tints, 60 dp rows, chevron, close button. |
| `palette` | Command palette | Sidebar `Command Palette`, or `Ctrl+Shift+P` from a hardware keyboard. | Search field, result list, group order, selection fill, dimmed remote rows. |

Note for `copy-mode` on the installed edge build: the pane menu's `Copy` copies
the selection rather than entering copy mode; use the palette's `Copy Mode`
action. Reaching every screen by hand is intentional: the reference must show
real app state, not a fixture.

Output names are stable so a re-capture replaces the old image:

```
docs/visual/android/android-<screen>-<device>-<orientation>.png
```

`<device>` is the model slug (`--device-label` overrides it; emulator serials
use `emulator`), and `<orientation>` is `portrait` or `landscape` from the
captured pixels. Use `--device-label fold8-open` and `fold8-closed` to keep the
two Fold8 postures apart.

## Manifest

`manifest.tsv` is created on the first run and appended to afterwards, one row
per capture. Tabs separate the fields.

| Column | Meaning |
| --- | --- |
| `captured_at` | UTC timestamp |
| `screen` | Screen id |
| `file` | Repository-relative path (absolute when `--out` is outside the repo) |
| `serial` | adb serial |
| `model` | `ro.product.model` |
| `android_release`, `android_sdk` | Android version and API level |
| `package` | Captured package |
| `version_name`, `version_code` | Installed app version |
| `resolution` | Exact captured pixels, e.g. `1080x2460` |
| `density_dpi` | `wm density` |
| `orientation` | `portrait` when height ≥ width, else `landscape` |
| `dp_size` | Captured size in dp at that density, e.g. `392x894` |

Delete the manifest to start a fresh ledger. A repeated screen/device/orientation
overwrites its PNG but appends a new manifest row, so the row order is capture
history.

## Fold8 over Tailscale

The Fold8 is reachable while it is on the tailnet, even when USB is not attached.

1. On the Fold8, enable **Developer options → Wireless debugging** (or TCP adb
   on port 5555 where the build allows it) and keep the Tailscale app running.
2. Find its tailnet address: `tailscale status | grep -i fold8`, or use
   `adb mdns services` from another machine on the same network. Use the address
   and the port the device shows; a wireless-debugging port is not always 5555.
3. Connect and select the serial:

   ```sh
   adb connect 100.x.x.x:5555
   scripts/visual/capture-android.sh --serial 100.x.x.x:5555 --check-only
   ```

   `--connect 100.x.x.x:5555` does both in one command; then pass `--serial` only
   when more than one device is attached.
4. Postures. The redesign has three shapes: bar phone 393 dp, Fold8 closed
   475 dp, Fold8 open 821 dp. Capture each posture the issue needs, with a
   posture label:

   ```sh
   scripts/visual/capture-android.sh --serial 100.x.x.x:5555 \
     --device-label fold8-open --screens pane,tabs,settings
   scripts/visual/capture-android.sh --serial 100.x.x.x:5555 \
     --device-label fold8-closed --screens pane,tabs,settings
   ```

   The manifest records the actual resolution and dp size; do not hardcode
   them, because they differ per unit, posture and display scaling.
5. Keep the app in the foreground and the display awake (`--launch`, `--wake`).
   Locking the screen or switching apps makes the run fail rather than save a
   launcher screenshot.

## Local emulator

A foldable AVD gives the 821 dp open shape without the physical unit. It is
useful for layout work, not for session/tab references until a real remote is
configured.

1. Start the AVD and find its serial:

   ```sh
   emulator -list-avds
   emulator -avd <name> -no-snapshot-save &
   adb devices          # emulator-5554, emulator-5562, …
   ```

2. Install an APK matching the emulator ABI (`x86_64`): a debug/universal APK.
   An arm64 release APK will not install on an x86_64 AVD.

   ```sh
   adb -s emulator-5554 install -r app-debug.apk
   adb -s emulator-5554 shell am start -n io.github.yhzion.velo/.MainActivity
   ```

3. The app connects to the loopback Rex remote (`127.0.0.1`). Its sidebar shows
   the remote but no sessions until a server answers; for `sessions` and `tabs`
   use a device with a live remote.
4. Validate and capture:

   ```sh
   scripts/visual/capture-android.sh --serial emulator-5554 --check-only
   scripts/visual/capture-android.sh --serial emulator-5554 --guided
   ```

Measured with `--check-only` on 2026-12-09:

| Unit | Android | Density | Physical | dp | Notes |
| --- | --- | --- | --- | --- | --- |
| LG Velvet (`VELVET`) | 16 (SDK 36) | 440 dpi | 1080×2460 portrait, 2460×1080 landscape | 392×894 / 894×392 | 393 dp bar-phone shape; the app's live session reference |
| Foldable AVD | 17 (SDK 37) | 360 dpi | 2448×1848 landscape | 1088×821 | 821 dp Fold-open shape; loopback remote, no sessions |
| Fold8 (real unit) | read from `--check-only` | read from `--check-only` | read from `--check-only` | 475 dp closed / 821 dp open target | capture both postures with `--device-label` |

`wm size` can report the panel's native orientation while the current capture is
rotated; the manifest's `resolution` and `dp_size` always describe the captured
pixels, and the dp values are derived from the capture, not from `wm size`.

## Capturing for a PR

1. Pin the build you are documenting: `--expect-version '^2\.32\.'` (or the
   exact version) so a stale install fails instead of producing a mismatched
   reference.
2. Capture the same screen from the Android build and from the web app at the
   same posture (or the nearest web viewport); attach both to the PR.
3. Screenshots contain real session names, terminal output and remote
   addresses. Review them before committing: the reference should not carry
   personal tailnet addresses, usernames or private terminal content. A private
   check can run with `--out /tmp/velo-captures` instead of the default folder.
4. If the reference set is committed, refresh it as one run per device so the
   manifest and file names match the current build.

## Troubleshooting

| Message | Fix |
| --- | --- |
| `several adb devices are connected` | Pick one with `--serial`; the list is printed. |
| `device … is unauthorized` | Accept the debugging prompt on the device, then retry. |
| `device … is offline` | `adb disconnect <serial>` then `adb connect <serial>`; for a Tailscale unit check the device is awake and on the tailnet. |
| `package … is not installed` | Install the matching APK, or pass `--package`. |
| `versionName … does not match` | Install the build named by `--expect-version`, or relax the pin for a survey capture. |
| `app … is not in the foreground` | Open Velo, or pass `--launch`; close any dialog/overlay covering the workspace. |
| `display … is asleep` | Wake the device, or pass `--wake`. |
| `screencap … produced N bytes` / `is not a PNG` | Retry; if the screen is off or the device is busy, wake it and recapture. |

Exit codes: 0 ok, 2 usage, 3 adb/device, 4 package/version, 5 foreground/display,
6 capture. `bash -n scripts/visual/capture-android.sh` and
`scripts/visual/capture-android.sh --help` are the static checks; the repo gates
(`npx tsc --noEmit`, `npm run build`) are unaffected by this shell-only tool.
