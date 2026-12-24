#!/usr/bin/env bash
# Shorthand for `tools/endgame.py sprt`:
#   tools/sprt.sh <dev-ref> <base-ref> [gainer|nonreg|big] [stc|ltc] [more options of endgame.py sprt]
# Repeating the command continues an interrupted test. Exit code 0 means passed.
set -euo pipefail
cd "$(git -C "$(dirname "$0")" rev-parse --show-toplevel)"
dev=${1:?usage: sprt.sh <dev> <base> [gainer|nonreg|big] [stc|ltc] [options]}
base=${2:?usage: sprt.sh <dev> <base> [gainer|nonreg|big] [stc|ltc] [options]}
bounds=${3:-gainer} tc=${4:-stc}
shift $(($# < 4 ? $# : 4))
case "$tc" in
  stc) profile=standard ;;
  ltc) profile=research ;;
  *) echo "time control must be stc or ltc" >&2; exit 2 ;;
esac
id="sprt-$(git rev-parse --short=7 "$dev^{commit}")-$(git rev-parse --short=7 "$base^{commit}")-$bounds-$tc"
exec python3 tools/endgame.py sprt "$dev" "$base" --id "$id" --bounds "$bounds" --profile "$profile" "$@"
