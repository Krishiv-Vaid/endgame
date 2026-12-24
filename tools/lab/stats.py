"""Match statistics on game pairs.

Both games of a pair start from the same opening, so they are not independent.
Counting pair scores 0, 1/2, 1, 3/2, 2 (the pentanomial) gives honest variance.
The sequential test is the generalised likelihood ratio test for normalised Elo
of M. Van den Bergh, "Comments on normalized Elo" (section 4.1), written here
from the paper. It is computed independently of fastchess to cross-check it.
"""
from __future__ import annotations

import math

NELO = 800 / math.log(10)


def elo(score: float) -> float:
    if score <= 0:
        return -math.inf
    return math.inf if score >= 1 else -400 * math.log10(1 / score - 1)


def expected(diff: float) -> float:
    return 1 / (1 + 10 ** (-diff / 400))


def _moments(xs, ps):
    mu = sum(x * p for x, p in zip(xs, ps))
    return mu, sum(p * (x - mu) ** 2 for x, p in zip(xs, ps))


def summary(penta: list[int]) -> dict:
    """Elo and normalised Elo with 95% intervals, and likelihood of superiority."""
    n = sum(penta)
    if not n:
        return {"pairs": 0}
    mu, var = _moments([i / 4 for i in range(5)], [c / n for c in penta])
    se = math.sqrt(var / n)
    out = {"pairs": n, "score": mu, "elo": elo(mu), "elo_low": elo(mu - 1.96 * se), "elo_high": elo(mu + 1.96 * se)}
    if var > 0:
        out["nelo"] = (mu - 0.5) / math.sqrt(2 * var) * NELO
        out["nelo_error"] = 1.96 / math.sqrt(2 * n) * NELO
        out["los"] = 0.5 * (1 + math.erf((mu - 0.5) / se / math.sqrt(2)))
    return {k: (round(v, 4) if isinstance(v, float) and math.isfinite(v) else v if isinstance(v, int) else None)
            for k, v in out.items()}


def _mle(xs, freq, t):
    """Most likely distribution given `freq` among those with (mu - 1/2) / sigma = t."""
    p = [1 / len(xs)] * len(xs)
    for _ in range(50):
        mu, var = _moments(xs, p)
        sigma = math.sqrt(var)
        phi = [x - 0.5 - 0.5 * t * sigma * (1 + ((x - mu) / sigma) ** 2) for x in xs]
        # sum freq*phi/(1+theta*phi) falls monotonically between these poles.
        lo, hi = -1 / max(phi), -1 / min(phi)
        for _ in range(200):
            theta = (lo + hi) / 2
            if sum(f * a / (1 + theta * a) for f, a in zip(freq, phi)) > 0:
                lo = theta
            else:
                hi = theta
        new = [f / (1 + theta * a) for f, a in zip(freq, phi)]
        done = max(abs(a - b) for a, b in zip(p, new)) < 1e-9
        p = new
        if done:
            break
    return p


def llr(penta: list[int], nelo0: float, nelo1: float) -> float:
    """Log-likelihood ratio of nelo = nelo1 against nelo = nelo0."""
    if not sum(penta):
        return 0.0
    counts = [c or 1e-3 for c in penta]
    n = sum(counts)
    freq = [c / n for c in counts]
    xs = [i / 4 for i in range(5)]
    p0, p1 = (_mle(xs, freq, math.sqrt(2) * e / NELO) for e in (nelo0, nelo1))
    return n * sum(f * math.log(b / a) for f, a, b in zip(freq, p0, p1))


def bounds(alpha: float, beta: float) -> tuple[float, float]:
    return math.log(beta / (1 - alpha)), math.log((1 - beta) / alpha)
