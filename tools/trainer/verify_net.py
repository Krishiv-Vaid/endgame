#!/usr/bin/env python3
"""Checks that the engine evaluates a network exactly as the independent NumPy
implementation in netfile.py does.

    verify_net.py <net.nnue> <engine> [--positions N]

Positions come from the perft suite in tests/. The engine's `eval` prints its
scalar reference and the SIMD accumulator path, and all three must agree.
"""
from __future__ import annotations

import argparse
import subprocess
import sys
from pathlib import Path

import netfile

SUITE = Path(__file__).resolve().parents[2] / "tests" / "perft"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("net")
    ap.add_argument("engine")
    ap.add_argument("--positions", type=int, default=400)
    a = ap.parse_args()
    net = netfile.load(a.net)
    net.check_ranges()
    fens = [line.split(";")[0].strip() for name in ("standard.epd", "chess960.epd")
            for line in (SUITE / name).read_text().splitlines() if line.strip()][: a.positions]
    script = f"setoption name EvalFile value {Path(a.net).resolve()}\n" + "".join(
        f"position fen {f}\neval\n" for f in fens) + "quit\n"
    out = subprocess.run([a.engine], input=script, capture_output=True, text=True, check=True).stdout
    got = [tuple(int(w) for w in line.split(":")[1].split() if w.lstrip("-").isdigit())
           for line in out.splitlines() if line.startswith("nnue")]
    if len(got) != len(fens):
        print(f"engine evaluated {len(got)} of {len(fens)} positions:\n{out[:400]}", file=sys.stderr)
        return 1
    bad = 0
    for fen, values in zip(fens, got):
        want = netfile.evaluate_fen(net, fen)
        if any(v != want for v in values):
            bad += 1
            print(f"MISMATCH numpy {want} engine {values}  {fen}")
    print(f"{net.arch.describe()}: {len(fens) - bad}/{len(fens)} positions agree")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
