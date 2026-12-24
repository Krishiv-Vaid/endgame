"""Puzzle finder: finds the only winning move, and only in finished games."""
import json
import sys
import unittest

from common import ROOT, TempDirTest, engine

try:
    import chess
except ImportError as e:
    raise unittest.SkipTest(f"python-chess missing: {e}")

GAME = """[White "a"]
[Black "b"]
[Result "{result}"]

1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 {result}
"""


class Puzzles(TempDirTest):
    def puzzles(self, result):
        (self.dir / "g.pgn").write_text(GAME.format(result=result))
        self.run_ok(sys.executable, ROOT / "tools/puzzles.py", self.dir / "g.pgn", "--out", self.dir / "p.json", "--engine",
                    engine(), "--nodes", "5000")
        return json.loads((self.dir / "p.json").read_text())

    def test_finds_scholars_mate(self):
        (p,) = self.puzzles("0-1")  # somebody resigned instead of mating
        self.assertEqual((p["solution"], p["mistake"]), (["h5f7"], "g8f6"))
        self.assertIn("mate in 1", p["themes"])

    def test_ignores_games_in_progress(self):
        self.assertEqual(self.puzzles("*"), [])


if __name__ == "__main__":
    unittest.main()
