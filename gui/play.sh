#!/usr/bin/env bash
# Builds the engine if needed, then opens the board in your browser.
#   gui/play.sh [server options, e.g. --port 9000 --hash 128]
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ ! -x build/endgame ]]; then
  echo "Building the engine (first run only)..."
  generator=()
  command -v ninja >/dev/null && generator=(-G Ninja)
  cmake -S . -B build "${generator[@]}" -DCMAKE_BUILD_TYPE=Release -DENDGAME_TESTS=OFF
  cmake --build build --target endgame
fi

exec python3 gui/server.py "$@"
