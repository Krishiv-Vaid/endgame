#!/usr/bin/env python3
"""Fits the win/draw/loss model of README.md to training shards."""
import argparse
import glob
import sys
from pathlib import Path

import numpy as np
import torch

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parents[1] / "tools/trainer"))
from dataset import Dataset, mix64  # noqa: E402


def load(paths, limit):
    d = Dataset(paths)
    rng = np.random.default_rng(1)
    rec = np.concatenate([np.array(m[np.sort(rng.choice(len(m), min(len(m), 1 + limit * len(m) // d.total), replace=False))])
                          for m in d.maps])
    pieces = np.unpackbits(np.ascontiguousarray(rec["occ"]).view(np.uint8).reshape(len(rec), 8), axis=1).sum(1)
    black = rec["stm"] == 1
    score = np.where(black, -1, 1) * rec["score"].astype(float)
    result = np.where(black, 2 - rec["result"].astype(int), rec["result"])  # 0 loss, 1 draw, 2 win
    held = mix64(rec["game"].astype(np.uint64) | np.uint64(0xABCD) << np.uint64(40)) % np.uint64(10) == 0
    return d, score, pieces.astype(int), result.astype(int), held


def wdl(params, s, x):
    pw = torch.stack([torch.ones_like(x), x, x**2, x**3])
    a, b = params[:4] @ pw, params[4:] @ pw
    a, b = a * 100, torch.clamp(b * 100, min=5)
    win, loss = torch.sigmoid((s - a) / b), torch.sigmoid((-s - a) / b)
    return torch.stack([loss, torch.clamp(1 - win - loss, min=1e-6), win])


def nll(p, r):
    return -torch.log(torch.clamp(p.gather(0, r[None]), min=1e-9)).mean()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("shards", nargs="+")
    ap.add_argument("--name", required=True)
    ap.add_argument("--limit", type=int, default=2_000_000)
    a = ap.parse_args()
    d, s, pieces, r, held = load([p for g in a.shards for p in glob.glob(g)], a.limit)
    t = lambda v, k: torch.tensor(v[k], dtype=torch.float64)
    x = (pieces - 17) / 15
    S, X, R = t(s, ~held), t(x, ~held), torch.tensor(r[~held])
    def fit(x):
        params = torch.tensor([1.0, 0, 0, 0, 1.0, 0, 0, 0], dtype=torch.float64, requires_grad=True)
        opt = torch.optim.LBFGS([params], max_iter=200, line_search_fn="strong_wolfe")

        def closure():
            opt.zero_grad()
            loss = nll(wdl(params, S, x), R)
            loss.backward()
            return loss
        opt.step(closure)
        return params
    params, constant = fit(X), fit(torch.zeros_like(X))  # with x = 0 only the constant terms matter
    hs, hx, hr = t(s, held), t(x, held), torch.tensor(r[held])
    with torch.no_grad():
        p = wdl(params, hs, hx)
        flat = wdl(constant, hs, torch.zeros_like(hx))
        base = torch.bincount(R, minlength=3).double() / len(R)
        rows = [("frequencies only", nll(base[:, None].expand(3, len(hr)), hr)), ("score, ignoring pieces", nll(flat, hr)),
                ("score and pieces", nll(p, hr))]
        out = [f"# Fit: {a.name}\n", f"{len(S) + len(hs):,} positions sampled from {sum(i.games for i in d.shards):,} games; "
               f"engine {', '.join(sorted({i.engine for i in d.shards}))}, {d.shards[0].soft_nodes} nodes per move.\n",
               "| Model | Log loss, held-out games |", "|---|---|", *(f"| {n} | {v:.4f} |" for n, v in rows),
               "\nExpected score (win + half a draw), predicted against observed:\n",
               "| Predicted | Positions | Mean prediction | Observed |", "|---|---|---|---|"]
        e, o = (p[2] + p[1] / 2).numpy(), hr.numpy() / 2
        for lo in np.arange(0, 1, 0.1):
            k = (e >= lo) & (e < lo + 0.1 + (lo > 0.85))
            if k.sum():
                out.append(f"| {lo:.1f}–{lo + 0.1:.1f} | {k.sum():,} | {e[k].mean():.3f} | {o[k].mean():.3f} |")
        c = (params * 100).tolist()
        out += ["\nCoefficients in centipawns, constant term first:\n", "    a = " + ", ".join(f"{v:.2f}" for v in c[:4]),
                "    b = " + ", ".join(f"{v:.2f}" for v in c[4:]), ""]
        grid = torch.linspace(-1, 1, 31, dtype=torch.float64)
        pw = torch.stack([torch.ones_like(grid), grid, grid**2, grid**3])
        am, bm = params[:4] @ pw * 100, params[4:] @ pw * 100
        out.append(f"Over 2 to 32 pieces a stays in [{am.min():.0f}, {am.max():.0f}] and b in [{bm.min():.0f}, {bm.max():.0f}].\n")
    (HERE / f"{a.name}.md").write_text("\n".join(out))
    print("\n".join(out))


if __name__ == "__main__":
    main()
