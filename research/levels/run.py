#!/usr/bin/env python3
"""Rates the website's levels: plays the matches below, then fits all ratings together.

    python3 research/levels/run.py          # play what is missing, then rate
    python3 research/levels/run.py --rate   # only rate the finished matches

Levels play through level.mjs, so they use the website's own files. Opponents are fixed at their
CCRL Blitz ratings; the levels' ratings maximise the likelihood of all results together.
"""
import json, math, re, shutil, subprocess, sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
OUT = ROOT / "runs/levels"
RECORD = ROOT / "experiments/results/levels.json"

# level, opponent (another level or an engine), games
PLAN = [
    (1, 2, 200), (1, 3, 100), (2, 3, 200), (3, 4, 100), (4, 5, 100), (5, 6, 100),
    (4, "stash-17.0", 60), (5, "stash-17.0", 100), (6, "stash-17.0", 60), (6, "stash-21.0", 100),
    (7, "stash-25.0", 30), (7, "stash-28.0", 30), (7, "stash-30.0", 30),
    (8, "stash-28.0", 24), (8, "stash-30.0", 24), (8, "stash-33.0", 24),
]


def player(who):
    if isinstance(who, int):  # the clock is ignored: a level has its own depth or time per move
        return [f"cmd={shutil.which('node')}", f"args={HERE / 'level.mjs'} {who}", f"name=level-{who}", "tc=600+10", "timemargin=1000"]
    return [f"cmd={ROOT / 'tools/engines' / who}", f"name={who}", "tc=10+0.1", "timemargin=100"]


def play(level, opp, games):
    name = f"level-{level}-{opp}"
    log = OUT / f"{name}.json"
    if log.exists():
        return
    pgn = OUT / f"{name}.pgn"
    pgn.unlink(missing_ok=True)  # an interrupted match starts again
    cmd = [ROOT / "tools/fastchess/fastchess", "-engine", *player(level), "-engine", *player(opp), "-each", "proto=uci",
           "-openings", f"file={ROOT / 'tools/books/8moves_v3.pgn'}", "format=pgn", "order=random", "-srand", str(100 + level),
           "-rounds", str(games // 2), "-games", "2", "-repeat", "-recover", "-maxmoves", "250",
           "-concurrency", "3" if level >= 7 else "4", "-pgnout", f"file={pgn}"]
    if level >= 5:  # both sides report sound scores
        cmd += ["-resign", "movecount=3", "score=600", "twosided=true", "-draw", "movenumber=40", "movecount=8", "score=10"]
    out = subprocess.run([str(c) for c in cmd], cwd=OUT, capture_output=True, text=True).stdout
    (OUT / f"{name}.log").write_text(out)
    m = score(level, opp)
    assert m["wins"] + m["draws"] + m["losses"] + m["bad"] == games, m
    log.write_text(json.dumps(m))
    print(f"level {level} - {opp}: +{m['wins']} ={m['draws']} -{m['losses']}, {m['bad']} left out", flush=True)


def score(level, opp):
    """Counts a match. A game lost by a hang or a slow machine says nothing about strength: left out."""
    w = d = l = bad = 0
    for g in (OUT / f"level-{level}-{opp}.pgn").read_text().split("[Event ")[1:]:
        t = dict(re.findall(r'\[(\w+) "([^"]*)"\]', g))
        first = t["White"] == f"level-{level}"
        if t.get("Termination") not in ("normal", "adjudication"): bad += 1
        elif t["Result"] == "1/2-1/2": d += 1
        elif (t["Result"] == "1-0") == first: w += 1
        else: l += 1
    return {"level": level, "opponent": opp, "wins": w, "draws": d, "losses": l, "bad": bad}


def rate():
    anchors = {}
    for line in (ROOT / "tools/gauntlet/ccrl_blitz.csv").read_text().splitlines():
        if line and line[0] != "#":
            n, v, _, r, *_ = line.split(",")
            anchors[f"{n}-{v}"] = float(r)
    if missing := [f"level-{a}-{b}" for a, b, _ in PLAN if not (OUT / f"level-{a}-{b}.json").exists()]:
        sys.exit(f"not played yet: {', '.join(missing)}")
    res = [score(a, b) for a, b, _ in PLAN]
    for m in res:  # more than a stray one means the opponent or the machine is unreliable
        if m["bad"] > 0.02 * (m["wins"] + m["draws"] + m["losses"] + m["bad"]):
            sys.exit(f"level {m['level']} - {m['opponent']}: {m['bad']} games did not finish normally; not rated")
    r = {k: 1000.0 for k in range(1, 9)}
    get = lambda who: r[who] if isinstance(who, int) else anchors[who]
    k = math.log(10) / 400
    n = len(r)
    for _ in range(300):  # damped Newton steps on the log-likelihood
        g = [0.0] * n
        h = [[0.0] * n for _ in range(n)]
        for m in res:
            i, opp, games = m["level"], m["opponent"], m["wins"] + m["draws"] + m["losses"]
            p = 1 / (1 + 10 ** ((get(opp) - r[i]) / 400))
            e, f = k * (m["wins"] + m["draws"] / 2 - games * p), k * k * games * p * (1 - p)
            g[i - 1] += e; h[i - 1][i - 1] += f
            if isinstance(opp, int):
                g[opp - 1] -= e; h[opp - 1][opp - 1] += f
                h[i - 1][opp - 1] -= f; h[opp - 1][i - 1] -= f
        inv = inverse([[h[a][b] + (1e-9 if a == b else 0) for b in range(n)] for a in range(n)])
        for a in range(n):
            r[a + 1] += max(-50, min(50, sum(inv[a][b] * g[b] for b in range(n))))
    ratings = {i: {"rating": round(r[i]), "error95": round(1.96 * math.sqrt(inv[i - 1][i - 1]))} for i in r}
    for i, x in ratings.items():
        print(f"level {i}: {x['rating']} ± {x['error95']}")
    RECORD.write_text(json.dumps({
        "kind": "levels", "ratings": ratings, "matches": res,
        "scale": "CCRL Blitz, opponents fixed", "opponents_tc": "10+0.1", "book": "8moves_v3.pgn",
        "engine_wasm_sha256": subprocess.check_output(["sha256sum", ROOT / "gui/static/engine/endgame.wasm"], text=True).split()[0],
    }, indent=1) + "\n")


def inverse(m):
    n = len(m)
    a = [row[:] + [float(i == j) for j in range(n)] for i, row in enumerate(m)]
    for c in range(n):
        p = max(range(c, n), key=lambda q: abs(a[q][c]))
        a[c], a[p] = a[p], a[c]
        a[c] = [x / a[c][c] for x in a[c]]
        for q in range(n):
            if q != c:
                a[q] = [x - a[q][c] * y for x, y in zip(a[q], a[c])]
    return [row[n:] for row in a]


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    if "--rate" not in sys.argv:
        for m in PLAN:
            play(*m)
    rate()
