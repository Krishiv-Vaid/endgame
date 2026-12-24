"""Shared fixtures for the tool tests: python3 -m unittest discover -s tools/tests"""
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
sys.path.insert(0, str(ROOT / "tools" / "trainer"))


def engine() -> str:
    """The engine under test: $ENDGAME_BIN, or the local build."""
    for p in (os.environ.get("ENDGAME_BIN"), ROOT / "build/endgame", ROOT / "build/endgame.exe"):
        if p and Path(p).exists():
            return str(p)
    raise unittest.SkipTest("no engine binary: build it or set ENDGAME_BIN")


class TempDirTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        self.dir = Path(self._tmp.name)

    def run_ok(self, *cmd, **kw):
        p = subprocess.run([str(c) for c in cmd], capture_output=True, text=True, **kw)
        self.assertEqual(p.returncode, 0, p.stdout + p.stderr)
        return p.stdout + p.stderr

    def run_fails(self, *cmd, **kw):
        p = subprocess.run([str(c) for c in cmd], capture_output=True, text=True, **kw)
        self.assertNotEqual(p.returncode, 0, p.stdout + p.stderr)
        return p.stdout + p.stderr
