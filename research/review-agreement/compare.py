"""Compares two reviews of the games in games.json (see README.md).

python3 research/review-agreement/compare.py <endgame folder> <stockfish folder> [out.json]
"""

import json
import math
import random
import sys
from collections import Counter
from pathlib import Path

HERE = Path(__file__).parent
GOOD = {"brilliant", "great", "best", "excellent", "good"}
ERROR = {"mistake", "miss", "blunder"}
AUTOMATIC = {"book", "forced"}


def group(label):
    return "good" if label in GOOD else "error" if label in ERROR else label


def verdict(label):
    return "good" if label in GOOD | AUTOMATIC else "bad"


def win(cp):
    """winChance() of gui/static/classify.js."""
    if abs(cp) >= 99000:
        return 1.0 if cp > 0 else 0.0
    return 1 / (1 + math.exp(-0.00368208 * cp))


def loss(move):
    return 0.0 if move["uci"] == move["bestUci"] else max(0.0, win(move["cp"]) - win(move["after"]))


def judged(a, b):
    """Pairs of the same move in which an engine judgement is involved."""
    return [(x, y) for x, y in zip(a, b, strict=True) if not {x["label"], y["label"]} <= AUTOMATIC]


def share(pairs, view=lambda label: label):
    return sum(view(x["label"]) == view(y["label"]) for x, y in pairs) / len(pairs)


def kappa(pairs):
    n = len(pairs)
    a, b = Counter(x["label"] for x, _ in pairs), Counter(y["label"] for _, y in pairs)
    chance = sum(a[k] * b[k] for k in a) / n**2
    return (share(pairs) - chance) / (1 - chance)


def interval(games, view=lambda label: label, rounds=2000):
    """95% interval, resampling whole games: moves of one game are not independent."""
    rng = random.Random(1)
    counts = [(sum(view(x["label"]) == view(y["label"]) for x, y in g), len(g)) for g in games if g]
    values = []
    for _ in range(rounds):
        sample = rng.choices(counts, k=len(counts))
        values.append(sum(s for s, _ in sample) / sum(n for _, n in sample))
    values.sort()
    return [values[round(rounds * 0.025)], values[round(rounds * 0.975) - 1]]


def compare(a, b):
    games = [judged(x, y) for x, y in zip(a, b, strict=True)]
    pairs = [p for g in games for p in g]
    out = {"moves": sum(map(len, a)), "judged": len(pairs)}
    for name, view in (("label", lambda label: label), ("group", group), ("verdict", verdict)):
        out[name] = {"share": share(pairs, view), "interval": interval(games, view)}
    out["kappa"] = kappa(pairs)
    out["labels"] = {f"{x} / {y}": n for (x, y), n in Counter((x["label"], y["label"]) for x, y in pairs).most_common()}
    return out


def worst(a, b, count=20):
    rows = [
        {"game": g, "ply": i, "ours": x, "theirs": y, "gap": abs(loss(x) - loss(y))}
        for g, (m, n) in enumerate(zip(a, b, strict=True))
        for i, (x, y) in enumerate(zip(m, n, strict=True))
        if x["label"] != y["label"] and not {x["label"], y["label"]} <= AUTOMATIC
    ]
    return sorted(rows, key=lambda r: -r["gap"])[:count]


def read(folder, count):
    return [json.loads((Path(folder) / f"{i:03d}.json").read_text()) for i in range(count)]


def main():
    games = json.loads((HERE / "games.json").read_text())["games"]
    a, b = read(sys.argv[1], len(games)), read(sys.argv[2], len(games))
    out = {"all": compare(a, b), "groups": {}, "worst": []}
    for name in dict.fromkeys(g["group"] for g in games):
        ids = [i for i, g in enumerate(games) if g["group"] == name]
        out["groups"][name] = compare([a[i] for i in ids], [b[i] for i in ids])
    for r in worst(a, b):
        x, y = r["ours"], r["theirs"]
        out["worst"].append(
            {
                "url": f"{games[r['game']]['url']}#{r['ply'] + 1}",
                "move": f"{r['ply'] // 2 + 1}{'...' if r['ply'] % 2 else '.'} {x['move']}",
                "fen": x["fen"],
                "ours": {"label": x["label"], "best": x["best"], "loss": loss(x), "cp": x["cp"], "after": x["after"]},
                "theirs": {"label": y["label"], "best": y["best"], "loss": loss(y), "cp": y["cp"], "after": y["after"]},
            }
        )
    text = json.dumps(out, indent=1)
    if len(sys.argv) > 3:
        Path(sys.argv[3]).write_text(text + "\n")
    print(text)


if __name__ == "__main__":
    main()
