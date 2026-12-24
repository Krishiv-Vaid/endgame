#!/bin/sh
# Both reviews and the yardstick, on 4 cores (about 1 h 45 min). Repeat to continue.
#   research/review-agreement/run.sh <stockfish binary>
set -e
cd "$(dirname "$0")/../.."
out=runs/review-agreement
analyse() { # <processes> <engine> <folder> [binary nodes]
  n=$1 who=$2 dir=$3; shift 3
  pids=""
  for k in $(seq 0 $((n - 1))); do
    node research/review-agreement/analyse.mjs "$who" "$out/$dir" "$k/$n" "$@" & pids="$pids $!"
  done
  for p in $pids; do wait "$p"; done
  echo "$dir: $(ls "$out/$dir"/*.json | wc -l) games"
}
analyse 3 endgame endgame            # timed searches: one core stays free
analyse 4 stockfish stockfish "$1" 1000000
analyse 4 stockfish stockfish-quarter "$1" 250000
