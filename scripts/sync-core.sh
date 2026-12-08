#!/bin/sh
# Copy velocore.wasm from a velo-android checkout, building it when missing.
#   VELO_ANDROID=/path/to/velo-android sh scripts/sync-core.sh
set -eu

here=$(CDPATH= cd -- "$(dirname "$0")/.." && pwd)
velo_android=${VELO_ANDROID:-$here/../velo-android}

if [ ! -d "$velo_android/native" ]; then
  echo "velo-android not found at $velo_android (set VELO_ANDROID)" >&2
  exit 1
fi

(cd "$velo_android/native" && zig build wasm)
cp "$velo_android/native/zig-out/wasm/velocore.wasm" "$here/public/velocore.wasm"
printf 'synced %s\n' "$here/public/velocore.wasm"
