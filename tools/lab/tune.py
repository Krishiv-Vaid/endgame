"""SPSA tuning of search constants with games.

Spall, "Multivariate stochastic approximation using a simultaneous perturbation
gradient approximation" (1992): all parameters move at once by a random sign,
the two perturbed engines play, and the winner's direction is followed. The
result is a suggestion; it becomes a default only through an SPRT."""
from __future__ import annotations

import random
import re

from . import match
from .common import LabError, Run, read_json, say, write_json
from .engines import resolve, talk


def parameters(binary, names: list[str]) -> dict:
    known = {n: tuple(map(int, v)) for n, *v in re.findall(
        r"^option name (\w+) type spin default (-?\d+) min (-?\d+) max (-?\d+)", talk(binary, ["uci"], ("--tune",)), re.M)}
    for n in names:
        if n not in known or n in ("Hash", "Threads", "MultiPV"):
            raise LabError(f"{n} is not a tunable constant")
    return {n: known[n] for n in names}


def spsa(run: Run, spec: str, names: list[str], iterations: int, pairs: int, tc: str, concurrency: int, seed: int,
         net: str | None, book) -> dict:
    binary = resolve(spec)
    params = parameters(binary, names)
    state_file = run.dir / "spsa.json"
    state = read_json(state_file) if state_file.exists() else {
        "iteration": 0, "values": {n: float(p[0]) for n, p in params.items()}, "history": []}
    # Usual SPSA schedules; the first step tries 1/10 of each range.
    A, alpha, gamma = 0.1 * iterations, 0.602, 0.101
    for k in range(state["iteration"], iterations):
        rng = random.Random(f"{seed}/{k}")
        x, sign, c = state["values"], {}, {}
        for n, (_, lo, hi) in params.items():
            sign[n] = rng.choice((-1, 1))
            c[n] = max(0.5, (hi - lo) / 20 / (k + 1) ** gamma)
        at = lambda s: {n: str(round(min(hi, max(lo, x[n] + s * sign[n] * c[n])))) for n, (_, lo, hi) in params.items()}
        plus, minus = at(1), at(-1)
        if plus != minus:
            sub = Run.__new__(Run)  # a throw-away match directory; the iteration is the unit of resumption
            sub.id, sub.dir, sub.info = f"{run.id}-{k}", run.dir / "iteration", {"status": "running"}
            sub.dir.mkdir(exist_ok=True)
            for f in sub.dir.iterdir():
                f.unlink()
            players = [match.Player("plus", str(binary), net, plus), match.Player("minus", str(binary), net, minus)]
            r = match.play(sub, players, tc=tc, nodes=None, rounds=pairs, concurrency=concurrency, hash_mb=16, threads=1,
                           book=book, seed=rng.randrange(1 << 30), sprt=None)
            if not r["complete"]:
                return {"complete": False}
            gain = (r["wins"] - r["losses"]) / r["games"]
            for n, (_, lo, hi) in params.items():
                a = 0.05 * (hi - lo) * ((A + 1) / (A + k + 1)) ** alpha
                x[n] = min(hi, max(lo, x[n] + a * gain * sign[n]))
        state["iteration"] = k + 1
        state["history"].append({n: round(v, 2) for n, v in x.items()})
        write_json(state_file, state)
        say(f"{k + 1}/{iterations}: " + ", ".join(f"{n} {v:.1f}" for n, v in x.items()))
    return {"complete": True, "defaults": {n: p[0] for n, p in params.items()},
            "suggested": {n: round(v) for n, v in state["values"].items()}, "iterations": iterations,
            "note": "a suggestion, not an improvement: test it with an SPRT"}
