#!/usr/bin/env bash
# Shorthand for `tools/endgame.py setup`.
exec python3 "$(dirname "$0")/endgame.py" setup "$@"
