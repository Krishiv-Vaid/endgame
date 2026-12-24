#!/usr/bin/env bash
# Builds the engine to WebAssembly for the browser GUI (needs Emscripten).
# Output: gui/static/engine/endgame.js + endgame.wasm
set -euo pipefail
cd "$(dirname "$0")/../.."
out=gui/static/engine
mkdir -p "$out"
sources=$(ls src/*.cpp src/nnue/*.cpp | grep -v -e 'src/main.cpp' -e 'src/uci.cpp' -e 'src/datagen.cpp' -e 'src/bench.cpp')
net_cpp=$(mktemp -d)/embedded_net.cpp
cmake -DIN="$PWD/${ENDGAME_NET:-networks/default.nnue}" -DOUT="$net_cpp" -P cmake/embed.cmake
em++ -std=c++20 -O3 -msimd128 -msse2 -DNDEBUG -Isrc $sources "$net_cpp" gui/wasm/web.cpp \
  -o "$out/endgame.js" \
  -sENVIRONMENT=worker,node -sMODULARIZE=1 -sEXPORT_NAME=EndgameModule \
  -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=64MB -sTOTAL_STACK=16MB \
  -sEXPORTED_FUNCTIONS=_eg_init,_eg_new_game,_eg_set_multipv,_eg_search \
  -sEXPORTED_RUNTIME_METHODS=ccall,cwrap
ls -l "$out"
