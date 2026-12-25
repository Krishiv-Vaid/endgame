"""tools/endgame.py: statistics, evidence rules and resumable runs."""
import contextlib
import io
import json
import random
import sys
import unittest
from pathlib import Path
from unittest import mock

from common import ROOT, TempDirTest, engine

from lab import cli, common, match, nets, stats
from lab.common import LabError, Run
from lab.engines import Player


def pgn(*games):
    return "".join(f'[Event "x"]\n[Round "{r}"]\n[White "{w}"]\n[Black "{b}"]\n[Result "{res}"]\n'
                   f'[Termination "{end}"]\n\n1. e4 {res}\n\n' for r, w, b, res, end in games)


class Statistics(unittest.TestCase):
    def test_llr_matches_values_reported_by_fastchess(self):
        # (pentanomial, elo0, elo1, LLR) printed by fastchess in real runs.
        for penta, lo, hi, want in json.loads((Path(__file__).parent / "fastchess_llr.json").read_text()):
            self.assertAlmostEqual(stats.llr(penta, lo, hi), want, delta=0.011, msg=str(penta))

    def test_symmetry(self):
        p = [10, 40, 80, 60, 15]
        self.assertAlmostEqual(stats.llr(p, 0, 5), -stats.llr(p[::-1], -5, 0), places=6)
        self.assertAlmostEqual(stats.summary(p)["elo"], -stats.summary(p[::-1])["elo"], places=3)

    def test_error_rates(self):
        """Simulated tests of an engine that is exactly elo0 / elo1 pass at most / at least as often as promised."""
        rng = random.Random(7)
        low, high = stats.bounds(0.05, 0.05)

        def passed(nelo):
            probs = [0.05, 0.2, 0.5, 0.2, 0.05]
            sigma = stats._moments([i / 4 for i in range(5)], probs)[1] ** 0.5
            shift = nelo / stats.NELO * 2 ** 0.5 * sigma  # wanted mean minus 1/2
            probs[0] -= shift
            probs[4] += shift
            penta = [0] * 5
            while True:
                for x in rng.choices(range(5), probs, k=50):
                    penta[x] += 1
                v = stats.llr(penta, 0, 60)
                if v <= low or v >= high:
                    return v >= high
        self.assertLess(sum(passed(0) for _ in range(150)) / 150, 0.12)
        self.assertGreater(sum(passed(60) for _ in range(150)) / 150, 0.88)


class Scoring(TempDirTest):
    def score(self, *games):
        f = self.dir / "g.pgn"
        f.write_text(pgn(*games))
        return match.score(match.read_games(f), "dev")

    def test_counts_from_devs_side_in_pairs(self):
        s = self.score((1, "dev", "base", "1-0", "normal"), (1, "base", "dev", "0-1", "normal"),
                       (2, "dev", "base", "0-1", "normal"), (2, "base", "dev", "1/2-1/2", "adjudication"),
                       (3, "dev", "base", "1-0", "normal"), (4, "dev", "base", "*", "unterminated"))
        self.assertEqual((s["wins"], s["draws"], s["losses"]), (3, 1, 1))
        self.assertEqual(s["pentanomial"], [0, 1, 0, 0, 1])  # round 3 is half a pair and does not count
        self.assertEqual(match.soundness(s), [])

    def test_replayed_games_count_once(self):
        s = self.score((1, "dev", "base", "1-0", "normal"), (1, "dev", "base", "0-1", "normal"))
        self.assertEqual((s["games"], s["losses"]), (1, 1))

    def test_unsound_games_are_reported(self):
        for end in ("time forfeit", "illegal move", "abandoned"):
            s = self.score((1, "dev", "base", "0-1", end), (1, "base", "dev", "0-1", "normal"))
            self.assertEqual(s["abnormal_losses_by_dev"], {end: 1})
            self.assertTrue(match.soundness(s), end)


class Runs(TempDirTest):
    def setUp(self):
        super().setUp()
        for m in (common, cli, nets):
            p = mock.patch.object(m, "RUNS", self.dir / "runs")
            p.start()
            self.addCleanup(p.stop)
        for name, value in (("DIR", self.dir / "networks"), ("FILE", self.dir / "networks/registry.json")):
            p = mock.patch.object(nets, name, value)
            p.start()
            self.addCleanup(p.stop)

    def cli(self, *argv):
        out = io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(out):
            code = cli.main([str(a) for a in argv])
        return code, out.getvalue()

    def test_a_failed_run_is_never_completed(self):
        with self.assertRaises(ValueError):
            with Run("a", "match", {"x": 1}):
                raise ValueError("boom")
        r = Run("a", "match", {"x": 1})
        self.assertEqual((r.info["status"], r.info["error"], r.done), ("failed", "boom", False))
        self.assertFalse((r.dir / "result.json").exists())
        with self.assertRaises(LabError):
            Run("a", "match", {"x": 2})
        code, text = self.cli("export", "a")
        self.assertEqual(code, 1)
        self.assertIn("not completed", text)

    def test_lock(self):
        with Run("a", "match", {}):
            with self.assertRaisesRegex(LabError, "in use"):
                Run("a", "match", {}).__enter__()
        (self.dir / "runs/a/lock").write_text("999999999")  # left by a dead process
        with Run("a", "match", {}) as r:
            r.finish({"ok": True})
        self.assertTrue(Run("a", "match", {}).done)

    def fake_run(self, run_id, kind, settings, result, **files):
        with Run(run_id, kind, settings) as r:
            for name, data in files.items():
                (r.dir / name.replace("_", ".")).write_bytes(data)
            r.finish(result)

    def test_promotion_needs_matching_evidence(self):
        import hashlib
        net = b"weights"
        digest = hashlib.sha256(net).hexdigest()
        self.fake_run("t", "train", {}, {"sha256": digest, "architecture": "A", "data": {}, "best": {}, "config": {}},
                      net_nnue=net)
        with contextlib.redirect_stdout(io.StringIO()):
            nets.register("gen001", "t")
        dev = {"net_sha256": digest, "binary_sha256": "b", "options": {}, "commit": "c"}
        base = {**dev, "net_sha256": None}
        good = {"verdict": "passed", "games": 10, "pentanomial": [0] * 5, "sprt": {"elo0": 0, "elo1": 5, "llr": 3},
                "statistics": {"elo": 1, "elo_low": 0, "elo_high": 2}}
        for i, (d, b, r) in enumerate((
                (dev, base, {**good, "verdict": "failed"}), (dev, base, {**good, "verdict": "unreliable"}),
                ({**dev, "net_sha256": "other"}, base, good), (dev, {**base, "net_sha256": "other"}, good),
                (dev, {**base, "binary_sha256": "x"}, good), ({**dev, "options": {"Lmr": "false"}}, base, good),
                (dev, base, {**good, "sprt": {**good["sprt"], "elo0": -5}}))):
            self.fake_run(f"bad{i}", "sprt", {"players": {"dev": d, "base": b}, "tc": "1+0"}, r)
            with self.assertRaises(LabError, msg=str(i)):
                nets.promote("gen001", f"bad{i}")
        self.fake_run("good", "sprt", {"players": {"dev": dev, "base": base}, "tc": "1+0"}, good)
        with contextlib.redirect_stdout(io.StringIO()):
            nets.promote("gen001", "good")
        self.assertEqual(nets.load()["best"], "gen001")
        self.assertEqual((self.dir / "networks/default.nnue").read_bytes(), net)
        (self.dir / "networks/default.nnue").write_bytes(b"tampered")
        (self.dir / "networks/gen001.nnue").write_bytes(b"tampered")
        with self.assertRaisesRegex(LabError, "checksum"):
            nets.path_of("best")

    def test_generate_is_resumable_and_verified(self):
        e = engine()
        args = ("generate", "--id", "g", "--engine", e, "--teacher", "gen000", "--games", 40, "--per-shard", 10,
                "--nodes", 300, "--threads", 2)
        code, text = self.cli(*args)
        self.assertEqual(code, 0, text)
        self.assertEqual(json.loads((self.dir / "runs/g/result.json").read_text())["games"], 40)
        self.assertIn("already completed", self.cli(*args)[1])
        self.assertEqual(self.cli(*args[:-1], 1)[0], 0)  # thread count is not a setting
        self.assertEqual(self.cli("generate", "--id", "g", "--engine", e, "--games", 80)[0], 1)

    @unittest.skipIf(sys.platform == "win32", "POSIX signals")
    def test_termination_stops_the_child_and_can_be_continued(self):
        import signal
        import subprocess
        import time
        import shutil
        run_id = f"test-term-{self.dir.name}"
        self.addCleanup(shutil.rmtree, ROOT / "runs" / run_id, ignore_errors=True)
        cmd = [sys.executable, ROOT / "tools/endgame.py", "generate", "--id", run_id, "--engine", engine(), "--games",
               "400", "--per-shard", "5", "--nodes", "2000", "--threads", "1", "--teacher", "gen000"]
        p = subprocess.Popen([str(c) for c in cmd], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        d = ROOT / "runs" / run_id
        deadline = time.time() + 40
        while time.time() < deadline and not list(d.glob("data*.bin")):
            time.sleep(0.2)
        p.send_signal(signal.SIGTERM)
        self.assertEqual(p.wait(30), 130)
        self.assertEqual(json.loads((d / "run.json").read_text())["status"], "interrupted")
        before = len(list(d.glob("data*.bin")))
        time.sleep(3)
        self.assertEqual(len(list(d.glob("data*.bin"))), before)  # nothing keeps running
        self.assertFalse(list(d.glob("*.tmp")))

    def test_players_are_checked_before_any_game(self):
        e = engine()
        with self.assertRaisesRegex(LabError, "no option"):
            Player("dev", e, options={"NoSuchThing": "1"})
        self.assertEqual(Player("dev", e, options={"Lmr": "false"}).args, ("--tune",))
        bad = self.dir / "bad.nnue"
        bad.write_bytes(b"not a network")
        with self.assertRaisesRegex(LabError, "did not load"):
            Player("dev", e, net=str(bad))
        with self.assertRaisesRegex(LabError, "same engine"):
            match.settings_of([Player("dev", e), Player("base", e)], self.dir / "book.epd")


class Experiments(unittest.TestCase):
    def test_head_is_pinned(self):
        self.assertEqual(cli.pin(["sprt", "HEAD", "abc"], "123"), ["sprt", "123", "abc"])
        self.assertEqual(cli.pin(["train", "--id", "x"], "123"), ["train", "--id", "x", "--engine", "123"])
        self.assertEqual(cli.pin(["generate", "--engine", "HEAD"], "123"), ["generate", "--engine", "123"])

    def test_a_players_own_option_beats_the_common_one(self):
        p = Player("dev", engine(), options={"Threads": "4"})
        args = p.fastchess({"Hash": 16, "Threads": 1})
        self.assertEqual([x for x in args if "Threads" in x], ["option.Threads=4"])

    def test_every_step_of_every_experiment_parses(self):
        for p in sorted((ROOT / "experiments").glob("*.json")):
            with self.subTest(p.name):
                e = cli.experiment(str(p))
                self.assertEqual(e["id"], p.stem)
                for argv in cli.expand(e, smoke=False):
                    cli.parser().parse_args(argv)

    def test_report_reads_every_record(self):
        out = io.StringIO()
        with contextlib.redirect_stdout(out):
            self.assertEqual(cli.main(["report"]), 0)
        self.assertIn("| gen001-sprt |", out.getvalue())
        self.assertNotIn("levels", out.getvalue())


if __name__ == "__main__":
    unittest.main()
