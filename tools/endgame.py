#!/usr/bin/env python3
"""One command for everything around the engine: python3 tools/endgame.py --help"""
import sys
from pathlib import Path

if sys.version_info < (3, 9):
    sys.exit("Python 3.9 or later is needed")
sys.path.insert(0, str(Path(__file__).resolve().parent))

from lab.cli import main  # noqa: E402

if __name__ == "__main__":
    sys.exit(main())
