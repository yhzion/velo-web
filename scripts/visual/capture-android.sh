#!/usr/bin/env bash
# Capture Velo for Android reference screens through adb.
#
# Validates the device, the app package and the installed version, then saves
# PNG screenshots and a manifest under docs/visual/android/.
# The navigation itself is the operator's: open the screen named by --screens
# (or run --guided) and the script checks it is capturing the foreground app.
set -euo pipefail

ADB_BIN=${ADB:-adb}
PACKAGE_DEFAULT=io.github.yhzion.velo
SCRIPT_DIR=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
ROOT_DIR=$(CDPATH= cd -- "$SCRIPT_DIR/../.." && pwd)
OUT_DEFAULT=$ROOT_DIR/docs/visual/android

SERIAL=${ADB_SERIAL:-}
CONNECT_ADDR=
PACKAGE=$PACKAGE_DEFAULT
OUT_DIR=$OUT_DEFAULT
SCREENS=
EXPECT_VERSION=
DEVICE_LABEL=
GUIDED=0
LAUNCH=0
WAKE=0
CHECK_ONLY=0
LIST_ONLY=0
SETTLE=1
TMP_SHOT=
MANIFEST=

die() {
  code=$1
  shift
  printf 'capture-android: %s\n' "$*" >&2
  exit "$code"
}

cleanup() {
  if [ -n "$TMP_SHOT" ]; then
    rm -f -- "$TMP_SHOT"
  fi
}

usage() {
  cat <<'EOF'
Capture Velo for Android reference screens with adb.

Usage: capture-android.sh [options]

Device selection
  -s, --serial SERIAL     adb serial (default: $ADB_SERIAL, else the only
                          device in the "device" state)
      --connect ADDR      run "adb connect ADDR" first (Fold8 over Tailscale),
                          then use ADDR as the serial unless --serial is given
      --adb PATH          adb binary (default: $ADB or "adb")

App checks
  -p, --package NAME      Android package (default: io.github.yhzion.velo)
      --expect-version RE installed versionName must match this ERE
      --launch            start the launcher activity when the app is not in
                          the foreground
      --wake              wake the display when it is asleep
      --check-only        validate device, package and version, print a summary
                          and exit without capturing
      --settle SECONDS    wait before each capture (default: 1)

Capture
      --screens LIST      comma-separated screen ids, or "all" (default: all)
      --list              print the screen ids and how to reach each one
      --guided            prompt for each screen and wait for Enter (needs a TTY)
      --device-label NAME label used in file names (default: model slug, or
                          "emulator" for an emulator serial)
  -o, --out DIR           output directory (default: docs/visual/android)
  -h, --help              this text

Screens: sessions, tabs, pane, copy-mode, settings, palette.

Output: android-<screen>-<device>-<orientation>.png plus manifest.tsv with the
serial, model, Android release, app version, resolution, density and dp size.

Exit codes: 0 ok, 2 usage, 3 adb/device, 4 package/version,
5 app not in the foreground or display asleep, 6 capture failed.

Examples
  scripts/visual/capture-android.sh --serial emulator-5554 --check-only
  scripts/visual/capture-android.sh --serial 100.x.x.x:5555 --guided
  scripts/visual/capture-android.sh --serial emulator-5554 \
      --screens sessions,tabs,pane --device-label fold8-open
EOF
}

while [ $# -gt 0 ]; do
  case $1 in
    -s|--serial) [ $# -ge 2 ] || die 2 "--serial needs a value"; SERIAL=$2; shift 2 ;;
    --connect) [ $# -ge 2 ] || die 2 "--connect needs a value"; CONNECT_ADDR=$2; shift 2 ;;
    --adb) [ $# -ge 2 ] || die 2 "--adb needs a value"; ADB_BIN=$2; shift 2 ;;
    -p|--package) [ $# -ge 2 ] || die 2 "--package needs a value"; PACKAGE=$2; shift 2 ;;
    --expect-version) [ $# -ge 2 ] || die 2 "--expect-version needs a value"; EXPECT_VERSION=$2; shift 2 ;;
    --device-label) [ $# -ge 2 ] || die 2 "--device-label needs a value"; DEVICE_LABEL=$2; shift 2 ;;
    -o|--out) [ $# -ge 2 ] || die 2 "--out needs a value"; OUT_DIR=$2; shift 2 ;;
    --screens) [ $# -ge 2 ] || die 2 "--screens needs a value"; SCREENS=$2; shift 2 ;;
    --settle) [ $# -ge 2 ] || die 2 "--settle needs a value"; SETTLE=$2; shift 2 ;;
    --guided) GUIDED=1; shift ;;
    --launch) LAUNCH=1; shift ;;
    --wake) WAKE=1; shift ;;
    --check-only) CHECK_ONLY=1; shift ;;
    --list) LIST_ONLY=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) die 2 "unknown option '$1' (try --help)" ;;
  esac
done

case $SETTLE in
  ''|*[!0-9]*) die 2 "--settle expects a whole number of seconds" ;;
esac

ALL_SCREENS='sessions tabs pane copy-mode settings palette'

screen_how() {
  case $1 in
    sessions)  printf '%s' 'Open the rail button "Sidebar" so the session list is visible.' ;;
    tabs)      printf '%s' 'With the sidebar open, expand a session: its tabs are the rows under the session header.' ;;
    pane)      printf '%s' 'Show a focused terminal pane with the key bar; this is the main workspace reference.' ;;
    copy-mode) printf '%s' 'Open the command palette (Ctrl+Shift+P or the sidebar) and run "Copy Mode".' ;;
    settings)  printf '%s' 'Open Settings from the sidebar gear; the category list is the reference (a page also works).' ;;
    palette)   printf '%s' 'Open the command palette (Ctrl+Shift+P with a hardware keyboard, or "Command Palette" in the sidebar).' ;;
    *)         printf '%s' 'unknown screen' ;;
  esac
}

slugify() {
  printf '%s' "$1" | tr '[:upper:]' '[:lower:]' | sed -e 's/[^a-z0-9]\+/-/g' -e 's/^-//' -e 's/-$//'
}

if [ "$LIST_ONLY" = 1 ]; then
  printf '%-10s  %s\n' 'SCREEN' 'HOW TO REACH IT'
  for screen in $ALL_SCREENS; do
    printf '%-10s  %s\n' "$screen" "$(screen_how "$screen")"
  done
  printf '\nFiles: %s/%s\n' "$OUT_DIR" 'android-<screen>-<device>-<orientation>.png'
  exit 0
fi

if [ -z "$SCREENS" ] || [ "$SCREENS" = all ]; then
  SCREEN_LIST=$ALL_SCREENS
else
  SCREEN_LIST=
  old_ifs=$IFS
  IFS=,
  for screen in $SCREENS; do
    IFS=$old_ifs
    case " $ALL_SCREENS " in
      *" $screen "*) ;;
      *) die 2 "unknown screen '$screen' (screens: $ALL_SCREENS)" ;;
    esac
    case " $SCREEN_LIST " in
      *" $screen "*) ;;
      *) SCREEN_LIST="${SCREEN_LIST:+$SCREEN_LIST }$screen" ;;
    esac
    IFS=,
  done
  IFS=$old_ifs
  [ -n "$SCREEN_LIST" ] || die 2 "--screens listed no screens"
fi

if [ "$GUIDED" = 1 ] && [ ! -t 0 ]; then
  die 2 "--guided needs an interactive terminal; drop it to capture the current screen"
fi

command -v "$ADB_BIN" >/dev/null 2>&1 || die 3 "adb not found: $ADB_BIN (install platform-tools or pass --adb)"

# adb connect reports success on stdout; fail on anything that is not an
# established connection.
if [ -n "$CONNECT_ADDR" ]; then
  connect_out=$("$ADB_BIN" connect "$CONNECT_ADDR" 2>&1) || die 3 "adb connect $CONNECT_ADDR failed: $connect_out"
  case $connect_out in
    *"connected to $CONNECT_ADDR"*|*"already connected to $CONNECT_ADDR"*) ;;
    *) die 3 "adb connect $CONNECT_ADDR failed: $connect_out" ;;
  esac
  if [ -z "$SERIAL" ]; then
    SERIAL=$CONNECT_ADDR
  fi
fi

devices_out=$("$ADB_BIN" devices 2>&1) || die 3 "adb devices failed: $devices_out"

if [ -z "$SERIAL" ]; then
  device_serials=$(printf '%s\n' "$devices_out" | awk 'NR > 1 && $2 == "device" { print $1 }')
  device_count=$(printf '%s\n' "${device_serials:-}" | awk 'NF { n++ } END { print n + 0 }')
  if [ "$device_count" -eq 0 ]; then
    others=$(printf '%s\n' "$devices_out" | awk 'NR > 1 && NF >= 2 { printf "  %s (%s)\n", $1, $2 }')
    if [ -n "$others" ]; then
      die 3 "no adb device in the \"device\" state; connected but unusable:
$others
  Authorize the debugging prompt on the device, or reconnect it, then retry."
    fi
    die 3 "no adb devices; connect the Fold8 over Tailscale (--connect ADDR) or start a local emulator."
  fi
  if [ "$device_count" -gt 1 ]; then
    die 3 "several adb devices are connected; choose one with --serial:
$(printf '%s\n' "$device_serials" | sed 's/^/  /')"
  fi
  SERIAL=$device_serials
fi

state=$("$ADB_BIN" -s "$SERIAL" get-state 2>&1) || die 3 "adb get-state for $SERIAL failed: $state"
if [ "$state" != device ]; then
  case $state in
    unauthorized) die 3 "device $SERIAL is unauthorized; accept the USB/debugging prompt on the device." ;;
    offline) die 3 "device $SERIAL is offline; reconnect it (adb disconnect $SERIAL && adb connect $SERIAL)." ;;
    *) die 3 "device $SERIAL is in state '$state', not 'device'." ;;
  esac
fi

adb_shell() {
  "$ADB_BIN" -s "$SERIAL" shell "$@" 2>/dev/null
}

model=$(adb_shell getprop ro.product.model || true)
[ -n "$model" ] || die 3 "could not read ro.product.model from $SERIAL"
android_release=$(adb_shell getprop ro.build.version.release || true)
android_sdk=$(adb_shell getprop ro.build.version.sdk || true)
wm_size=$(adb_shell wm size | sed -n 's/^Physical size: *//p' | head -1)
density=$(adb_shell wm density | sed -n 's/.*density: *\([0-9][0-9]*\).*/\1/p' | head -1)

if [ -z "$DEVICE_LABEL" ]; then
  case $SERIAL in
    emulator-*) DEVICE_LABEL=emulator ;;
    *) DEVICE_LABEL=$(slugify "$model") ;;
  esac
fi
[ -n "$DEVICE_LABEL" ] || DEVICE_LABEL=device
DEVICE_LABEL=$(slugify "$DEVICE_LABEL")
[ -n "$DEVICE_LABEL" ] || die 2 "--device-label produced an empty label"

pm_path=$(adb_shell pm path "$PACKAGE" || true)
case $pm_path in
  package:*) ;;
  *) die 4 "package $PACKAGE is not installed on $SERIAL ($model). Install the app or pass --package." ;;
esac

pkg_dump=$(adb_shell dumpsys package "$PACKAGE" || true)
version_name=$(printf '%s\n' "$pkg_dump" | sed -n 's/.*versionName=\([^ ]*\).*/\1/p' | head -1)
version_code=$(printf '%s\n' "$pkg_dump" | sed -n 's/.*versionCode=\([0-9][0-9]*\).*/\1/p' | head -1)
[ -n "$version_name" ] || die 4 "could not read versionName for $PACKAGE on $SERIAL; is the package installed?"
[ -n "$version_code" ] || version_code=unknown

if [ -n "$EXPECT_VERSION" ]; then
  printf '%s\n' "$version_name" | grep -Eq -- "$EXPECT_VERSION" ||
    die 4 "installed $PACKAGE versionName '$version_name' does not match --expect-version '$EXPECT_VERSION'"
fi

dp_size=unknown
if [ -n "$wm_size" ] && [ -n "$density" ]; then
  w=${wm_size%x*}
  h=${wm_size#*x}
  case $w$h in
    ''|*[!0-9]*) ;;
    *)
      dpi=$density
      dp_w=$((w * 160 / dpi))
      dp_h=$((h * 160 / dpi))
      dp_size=${dp_w}x${dp_h}
      ;;
  esac
fi

foreground_line() {
  {
    adb_shell dumpsys activity activities 2>/dev/null || true
  } | grep -m1 -E 'topResumedActivity|mResumedActivity' || true
}

wakefulness() {
  adb_shell dumpsys power 2>/dev/null | sed -n 's/.*mWakefulness=\([A-Za-z]*\).*/\1/p' | head -1
}

app_is_foreground() {
  printf '%s\n' "$1" | grep -q "$PACKAGE/" ||
    adb_shell dumpsys window 2>/dev/null | grep -m1 'mCurrentFocus' | grep -q "$PACKAGE/"
}

if [ "$CHECK_ONLY" = 1 ]; then
  printf 'serial        %s\n' "$SERIAL"
  printf 'model         %s (Android %s, SDK %s)\n' "$model" "${android_release:-?}" "${android_sdk:-?}"
  printf 'package       %s versionName %s (%s)\n' "$PACKAGE" "$version_name" "$version_code"
  printf 'resolution    %s physical, %s dp @ %s dpi\n' "${wm_size:-?}" "$dp_size" "${density:-?}"
  printf 'screens       %s\n' "$SCREEN_LIST"
  printf 'output dir    %s\n' "$OUT_DIR"
  exit 0
fi

fg_line=$(foreground_line)
if ! app_is_foreground "$fg_line"; then
  if [ "$LAUNCH" = 1 ]; then
    component=$(adb_shell cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER "$PACKAGE" | tail -n 1)
    case $component in
      */*) ;;
      *) die 5 "cannot resolve the launcher activity for $PACKAGE; open the app on $SERIAL and retry." ;;
    esac
    "$ADB_BIN" -s "$SERIAL" shell am start -W -n "$component" >/dev/null 2>&1 ||
      die 5 "am start -n $component failed on $SERIAL"
    sleep "$SETTLE"
    fg_line=$(foreground_line)
    app_is_foreground "$fg_line" ||
      die 5 "app $PACKAGE did not come to the foreground after launch (top: ${fg_line:-unknown}); open it manually and retry."
  else
    die 5 "app $PACKAGE is not in the foreground on $SERIAL (top: ${fg_line:-unknown}). Open it, use --launch, or close the overlay covering it."
  fi
fi

wake_state=$(wakefulness)
if [ -n "$wake_state" ] && [ "$wake_state" != Awake ]; then
  if [ "$WAKE" = 1 ]; then
    adb_shell input keyevent KEYCODE_WAKEUP || die 5 "could not wake the display with KEYCODE_WAKEUP"
    sleep 1
    wake_state=$(wakefulness)
  fi
  if [ -n "$wake_state" ] && [ "$wake_state" != Awake ]; then
    die 5 "display on $SERIAL is asleep (mWakefulness=$wake_state); wake it or pass --wake."
  fi
fi

mkdir -p -- "$OUT_DIR"
MANIFEST=$OUT_DIR/manifest.tsv
if [ ! -f "$MANIFEST" ]; then
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' \
    captured_at screen file serial model android_release android_sdk package \
    version_name version_code resolution density_dpi orientation dp_size >"$MANIFEST" || die 6 "cannot write $MANIFEST"
fi

png_dims() {
  # IHDR width and height are the big-endian 32-bit words at bytes 16 and 20.
  read -r b0 b1 b2 b3 b4 b5 b6 b7 < <(od -An -tu1 -j16 -N8 -- "$1")
  png_width=$((b0 * 16777216 + b1 * 65536 + b2 * 256 + b3))
  png_height=$((b4 * 16777216 + b5 * 65536 + b6 * 256 + b7))
}

trap cleanup EXIT

captured=0
screen_count=0
for screen in $SCREEN_LIST; do
  screen_count=$((screen_count + 1))
done
for screen in $SCREEN_LIST; do
  if [ "$GUIDED" = 1 ]; then
    printf '\n[%s/%s] %s\n  %s\n  Press Enter to capture... ' \
      "$((captured + 1))" "$screen_count" "$screen" "$(screen_how "$screen")"
    read -r _
  else
    sleep "$SETTLE"
  fi

  fg_line=$(foreground_line)
  app_is_foreground "$fg_line" ||
    die 5 "app $PACKAGE left the foreground before capturing '$screen' (top: ${fg_line:-unknown})."

  TMP_SHOT=$OUT_DIR/.capture.$$.png
  if ! "$ADB_BIN" -s "$SERIAL" exec-out screencap -p >"$TMP_SHOT" 2>"$OUT_DIR/.capture.$$.err"; then
    err=$(tr '\n' ' ' <"$OUT_DIR/.capture.$$.err" 2>/dev/null || true)
    rm -f -- "$OUT_DIR/.capture.$$.err"
    die 6 "screencap failed for '$screen': ${err:-adb error}"
  fi
  rm -f -- "$OUT_DIR/.capture.$$.err"

  size=$(wc -c <"$TMP_SHOT" | tr -d ' ')
  if [ "$size" -le 1024 ]; then
    die 6 "screencap for '$screen' produced ${size} bytes; the display may be off or the device busy."
  fi
  magic=$(od -An -tx1 -N8 -- "$TMP_SHOT" | tr -d ' \n')
  if [ "$magic" != 89504e470d0a1a0a ]; then
    die 6 "screencap for '$screen' is not a PNG (first bytes: $magic)."
  fi

  png_dims "$TMP_SHOT"
  if [ "$png_width" -ge "$png_height" ]; then
    orientation=landscape
  else
    orientation=portrait
  fi
  resolution=${png_width}x${png_height}
  capture_dp=unknown
  case $density in
    ''|*[!0-9]*) ;;
    *) capture_dp=$((png_width * 160 / density))x$((png_height * 160 / density)) ;;
  esac

  out_file=$OUT_DIR/android-$screen-$DEVICE_LABEL-$orientation.png
  mv -f -- "$TMP_SHOT" "$out_file"
  TMP_SHOT=

  manifest_file=$out_file
  case $manifest_file in
    "$ROOT_DIR"/*) manifest_file=${manifest_file#"$ROOT_DIR"/} ;;
  esac
  printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\n' \
    "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$screen" "$manifest_file" "$SERIAL" "$model" \
    "${android_release:-?}" "${android_sdk:-?}" "$PACKAGE" "$version_name" "$version_code" \
    "$resolution" "${density:-?}" "$orientation" "$capture_dp" >>"$MANIFEST"

  printf 'captured %-10s %s (%s, %s dp)\n' "$screen" "$out_file" "$resolution" "$capture_dp"
  captured=$((captured + 1))
done

printf '\n%d screenshot(s) from %s, %s %s on Android %s; manifest %s\n' \
  "$captured" "$model" "$PACKAGE" "$version_name" "${android_release:-?}" "$MANIFEST"
