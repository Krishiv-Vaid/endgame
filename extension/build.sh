#!/usr/bin/env bash
# Assembles the browser extension in extension/dist/endgame-extension (load it
# unpacked from there) and zips it to extension/dist/endgame-extension.zip.
# Builds the WebAssembly engine first if it is missing (needs Emscripten).
set -euo pipefail
cd "$(dirname "$0")/.."
static=gui/static
out=extension/dist/endgame-extension

if [ ! -f "$static/engine/endgame.wasm" ]; then
  if [ "${SKIP_ENGINE:-0}" = 1 ]; then echo "warning: no engine build, packaging without it" >&2
  else gui/wasm/build.sh; fi
fi

rm -rf "$out" extension/dist/endgame-extension.zip
mkdir -p "$out"
cp extension/src/* "$out/"
cp "$static"/{chess.js,pieces.js,levels.js,engine.js,engine-worker.js} "$out/"
cp "$static/icon-180.png" "$out/icon-128.png"
[ -d "$static/engine" ] && cp -r "$static/engine" "$out/engine"
(cd "$out" && zip -qr ../endgame-extension.zip .)
echo "unpacked: $out"
echo "zip:      extension/dist/endgame-extension.zip"
