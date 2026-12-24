#!/usr/bin/env bash
# Shorthand for `tools/endgame.py bench`: speed of <ref-b> relative to <ref-a>.
exec python3 "$(dirname "$0")/endgame.py" bench "${1:?usage: bench_compare.sh <a> <b> [runs]}" "${2:?}" --runs "${3:-10}"
