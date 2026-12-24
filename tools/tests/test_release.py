"""check_release.py must notice each thing it is there to check."""
import sys
import unittest

from common import ROOT

sys.path.insert(0, str(ROOT / "tools"))
from check_release import problems  # noqa: E402

GOOD = "id name endgame 2.0\nuciok\nreadyok\nendgame 2.0 commit abc simd avx2 eval nnue 12\nbestmove e7e5 ponder g1f3\n"
BENCH = "42 nodes 1000 nps\n"


class ReleaseCheck(unittest.TestCase):
    def test_accepts_a_good_binary(self):
        self.assertEqual(problems(GOOD, BENCH, "2.0", 42), [])

    def test_each_defect_is_found(self):
        for name, out, bench in [
            ("version", GOOD.replace("name endgame 2.0", "name endgame 2.0-dev"), BENCH),
            ("uciok", GOOD.replace("uciok\n", ""), BENCH),
            ("readyok", GOOD.replace("readyok\n", ""), BENCH),
            ("network", GOOD.replace("eval nnue 12", "eval hce"), BENCH),
            ("illegal move", GOOD.replace("e7e5", "e2e4"), BENCH),
            ("no move", GOOD.replace("bestmove", "info"), BENCH),
            ("bench", GOOD, "41 nodes 1000 nps\n"),
            ("no bench", GOOD, ""),
        ]:
            with self.subTest(name):
                self.assertEqual(len(problems(out, bench, "2.0", 42)), 1)


if __name__ == "__main__":
    unittest.main()
