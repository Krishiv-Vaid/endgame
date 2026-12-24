#!/usr/bin/env bash
# Build a commit into tools/engines (cached) and print the path:
#   tools/build_ref.sh <ref> [arch]
exec python3 "$(dirname "$0")/endgame.py" build --ref "${1:?usage: build_ref.sh <ref> [arch]}" --arch "${2:-native}"
