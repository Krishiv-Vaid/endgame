"""The comparison of the review's labels with Stockfish's: python3 tools/tests/test_review_agreement.py"""

import importlib.util
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
FOLDER = ROOT / "research/review-agreement"


def load(name):
    spec = importlib.util.spec_from_file_location(name, FOLDER / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


compare = load("compare")


def move(label, cp=0, after=0, best="a1a2", uci="b1b2"):
    return {"label": label, "cp": cp, "after": after, "bestUci": best, "uci": uci}


class Agreement(unittest.TestCase):
    def test_shares(self):
        a = [[move("best"), move("mistake"), move("book"), move("good"), move("forced")]]
        b = [[move("best"), move("blunder"), move("book"), move("inaccuracy"), move("forced")]]
        r = compare.compare(a, b)
        self.assertEqual((r["moves"], r["judged"]), (5, 3))  # book and forced don't count
        self.assertAlmostEqual(r["label"]["share"], 1 / 3)
        self.assertAlmostEqual(r["group"]["share"], 2 / 3)
        self.assertAlmostEqual(r["verdict"]["share"], 2 / 3)
        # Chance: "best" 1/3 x 1/3 is the only label both used.
        self.assertAlmostEqual(r["kappa"], (1 / 3 - 1 / 9) / (1 - 1 / 9))

    def test_book_counts_when_one_side_judged_it(self):
        self.assertEqual(len(compare.judged([move("book")], [move("blunder")])), 1)

    def test_loss(self):
        self.assertEqual(compare.loss(move("best", 100, -500, "a1a2", "a1a2")), 0)
        self.assertAlmostEqual(compare.loss(move("blunder", 99990, 0)), 0.5)
        self.assertEqual(compare.loss(move("excellent", 0, 50)), 0)

    def test_worst_first_and_only_differences(self):
        a = [[move("blunder", 300, -300), move("mistake", 100, 0), move("blunder", 900, -900)]]
        b = [[move("good"), move("good"), move("blunder")]]
        self.assertEqual([r["ply"] for r in compare.worst(a, b)], [0, 1])


class Games(unittest.TestCase):
    def test_the_hundred_games(self):
        games = json.loads((FOLDER / "games.json").read_text())["games"]
        self.assertEqual(len(games), 100)
        self.assertEqual(len({g["url"] for g in games}), 100)
        for g in games:
            mean = (g["white"] + g["black"]) / 2
            low, high = {"<1200": (0, 1200), "1200-1599": (1200, 1600), "1600-1999": (1600, 2000), "2000+": (2000, 9999)}[g["group"]]
            self.assertTrue(low <= mean < high)
            self.assertIn(g["result"], ("1-0", "0-1", "1/2-1/2"))  # finished
            self.assertGreaterEqual(len(g["moves"].split()), 20)
            self.assertNotIn("name", " ".join(g))


if __name__ == "__main__":
    unittest.main()
