#!/usr/bin/env python3
"""Plays the ablation matches described in README.md and writes results.md. Resumable."""
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SWITCHES = ("TtCutoff Killers CounterMove History CaptureHistory ContHistory CorrHistory TtEval Aspiration NullMove "
            "NullVerify Lmr LmrHistory Lmp Rfp Futility HistoryPruning Razoring ProbCut Iir Singular DoubleExt MultiCut "
            "SeePruning QsDelta QsSee").split()
PAIRS, NODES, SEED = 200, 20000, 100


def main() -> int:
    ref = sys.argv[1] if len(sys.argv) > 1 else sys.exit("usage: run.py <engine commit>")
    rows = []
    for s in SWITCHES:
        run = f"ablation-{s}"
        code = subprocess.run([sys.executable, "tools/endgame.py", "match", ref, ref, "--id", run, "--dev-opt", f"{s}=false",
                               "--dev-net", "gen000", "--base-net", "gen000", "--nodes", str(NODES), "--rounds", str(PAIRS),
                               "--seed", str(SEED)], cwd=ROOT).returncode
        if code:
            return code
        subprocess.run([sys.executable, "tools/endgame.py", "export", run], cwd=ROOT, check=True)
        rows.append((s, json.loads((ROOT / f"experiments/results/{run}.json").read_text())["result"]))
    rows.sort(key=lambda r: r[1]["statistics"]["elo"])
    with open(Path(__file__).with_name("results.md"), "w") as f:
        f.write(f"# Results\n\nEngine {ref}, {NODES} nodes per move, {2 * PAIRS} games per row. Elo of the engine *without* the "
                f"technique against the full engine.\n\n| Switched off | Elo | 95% interval | Pentanomial | Shown |\n"
                f"|---|---|---|---|---|\n")
        for s, r in rows:
            q = r["statistics"]
            shown = "useful" if q["elo_high"] < -10 else "harmful" if q["elo_low"] > 0 else "no"
            f.write(f"| {s} | {q['elo']:+.0f} | {q['elo_low']:+.0f} to {q['elo_high']:+.0f} | {r['pentanomial']} | {shown} |\n")
    print("wrote research/ablation/results.md")
    return 0


if __name__ == "__main__":
    sys.exit(main())
