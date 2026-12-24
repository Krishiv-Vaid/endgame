"""Trainer: resume is exact, bad data is refused, and the exported file means
the same to the engine as to the trainer."""
import json
import shutil
import sys
import unittest

from common import ROOT, TempDirTest, engine

try:
    import numpy as np
    import torch
except ImportError as e:  # pragma: no cover
    raise unittest.SkipTest(f"trainer dependencies missing: {e}")

import netfile
from dataset import Dataset, decode

TRAIN = ROOT / "tools/trainer/train.py"


class Trainer(TempDirTest):
    def setUp(self):
        super().setUp()
        self.data = self.dir / "sp"
        self.run_ok(engine(), "datagen", "out", self.data, "games", "60", "per-shard", "20", "threads", "2",
                    "nodes", "400", "hardnodes", "1600", "seed", "5")
        self.glob = str(self.dir / "sp*.bin")

    def train(self, out, *extra, ok=True):
        cmd = [sys.executable, TRAIN, "--data", self.glob, "--out", self.dir / out, "--hidden", "32", "--epochs", "4",
               "--batch", "512", "--val-permille", "100", "--device", "cpu", "--threads", "1", *extra]
        return self.run_ok(*cmd) if ok else self.run_fails(*cmd)

    def test_interrupted_run_equals_uninterrupted_run(self):
        self.train("whole")
        out = self.train("parts", "--max-seconds", "0.000001")
        self.assertIn("time limit: stopped after epoch 1", out)
        self.assertFalse(json.loads((self.dir / "parts.json").read_text())["finished"])
        self.assertIn("exists", self.train("parts", ok=False))  # never silently overwritten
        self.train("parts", "--resume")
        self.assertEqual((self.dir / "whole.nnue").read_bytes(), (self.dir / "parts.nnue").read_bytes())
        a, b = (torch.load(self.dir / f"{n}.pt", weights_only=True)["model"] for n in ("whole", "parts"))
        for k in a:
            self.assertTrue(torch.equal(a[k], b[k]), k)

    def test_resume_refuses_changed_settings(self):
        self.train("n", "--max-seconds", "0.000001")
        self.assertIn("lr", self.train("n", "--resume", "--lr", "0.5", ok=False))

    def test_duplicate_shard_is_refused(self):
        shutil.copy(sorted(self.dir.glob("sp*.bin"))[0], self.dir / "sp_copy.bin")
        self.assertIn("same games", self.train("dup", ok=False))

    def test_damaged_shard_is_refused(self):
        shard = sorted(self.dir.glob("sp*.bin"))[0]
        raw = bytearray(shard.read_bytes())
        raw[-7] ^= 1
        shard.write_bytes(raw)
        self.assertIn("checksum mismatch", self.train("damaged", "--engine", engine(), ok=False))

    def test_unsupported_hidden_size_is_refused(self):
        self.assertIn("multiple of", self.train("odd", "--hidden", "40", ok=False))

    def test_validation_games_are_not_trained_on(self):
        data = Dataset(sorted(map(str, self.dir.glob("sp*.bin"))), 100)
        val, _ = data.validation(10**6)
        train = data.batch(np.random.default_rng(1), 20 * data.total)
        key = lambda recs: {r.tobytes()[:32] for r in recs}
        self.assertTrue(len(val))
        self.assertFalse(key(val) & key(train))

    def test_engine_and_trainer_agree(self):
        for extra in ((), ("--mirror", "--king-buckets", "4", "--output-buckets", "8")):
            out = f"net{len(extra)}"
            self.train(out, *extra)
            text = self.run_ok(sys.executable, ROOT / "tools/trainer/verify_net.py", self.dir / f"{out}.nnue", engine(),
                               "--positions", "60")
            self.assertIn("60/60", text)


if __name__ == "__main__":
    unittest.main()
