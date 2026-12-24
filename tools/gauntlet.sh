#!/usr/bin/env bash
# Shorthand for `tools/endgame.py gauntlet` with the settings of docs/gauntlets.md:
#   tools/gauntlet.sh <ref> <opponent>...    opponents as engine-version, e.g. stash-14.0
# Env: GAMES per opponent (default 200), TC (default 10+0.1).
set -euo pipefail
cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
ref=${1:?usage: gauntlet.sh <ref> <opponent>...}
[ $# -gt 1 ] || { echo "need at least one opponent" >&2; exit 2; }
shift
games=${GAMES:-200} tc=${TC:-10+0.1}
id="gauntlet-$(git rev-parse --short=7 "$ref^{commit}")-$(echo "$*-$games-$tc" | tr -c 'A-Za-z0-9.\n' -)"
exec python3 tools/endgame.py gauntlet "$ref" "$@" --id "$id" --rounds $((games / 2)) --tc "$tc"
