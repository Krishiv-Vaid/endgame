"""Workload sizes. Numbers here are amounts of work, not promises of time: the
time shown before a run comes from the speed measured on the machine."""
from __future__ import annotations

PROFILES = {
    # Does everything work? Results mean nothing.
    "smoke": {"generate": {"games": 100, "per_shard": 25, "nodes": 500},
              "train": {"hidden": 32, "epochs": 2, "batch": 1024},
              "match": {"rounds": 5, "tc": "1+0.01"}, "sprt": {"max_rounds": 20, "tc": "1+0.01"},
              "tune": {"iterations": 3, "pairs": 2, "tc": "1+0.01"}},
    # A first impression over a coffee.
    "quick": {"generate": {"games": 5_000, "per_shard": 500, "nodes": 2500},
              "train": {"hidden": 128, "epochs": 10, "batch": 8192},
              "match": {"rounds": 100, "tc": "2+0.02"}, "sprt": {"max_rounds": 1_000, "tc": "2+0.02"},
              "tune": {"iterations": 50, "pairs": 4, "tc": "2+0.02"}},
    # The settings decisions are based on.
    "standard": {"generate": {"games": 100_000, "per_shard": 1000, "nodes": 5000},
                 "train": {"hidden": 256, "epochs": 30, "batch": 16384},
                 "match": {"rounds": 500, "tc": "8+0.08"}, "sprt": {"max_rounds": 10_000, "tc": "8+0.08"},
                 "tune": {"iterations": 500, "pairs": 8, "tc": "4+0.04"}},
    "overnight": {"generate": {"games": 400_000, "per_shard": 1000, "nodes": 5000},
                  "train": {"hidden": 512, "epochs": 40, "batch": 16384},
                  "match": {"rounds": 1000, "tc": "8+0.08"}, "sprt": {"max_rounds": 20_000, "tc": "8+0.08"},
                  "tune": {"iterations": 2000, "pairs": 8, "tc": "8+0.08"}},
    # Long time control and large data, for final claims.
    "research": {"generate": {"games": 2_000_000, "per_shard": 2000, "nodes": 5000},
                 "train": {"hidden": 512, "epochs": 60, "batch": 16384},
                 "match": {"rounds": 1000, "tc": "40+0.4"}, "sprt": {"max_rounds": 20_000, "tc": "40+0.4"},
                 "tune": {"iterations": 5000, "pairs": 8, "tc": "8+0.08"}},
}
# Sequential tests: normalised Elo bounds [elo0, elo1].
SPRT_BOUNDS = {"gainer": (0.0, 5.0), "nonreg": (-5.0, 0.0), "big": (0.0, 20.0)}
