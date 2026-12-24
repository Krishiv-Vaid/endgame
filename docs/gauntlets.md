# Gauntlet results

Anchored to CCRL Blitz ratings (`tools/gauntlet/ccrl_blitz.csv`, list dated
2026-11-21). Unless noted, games are played on the Apple M4 at a faster time
control than CCRL's 2'+1", single thread, Hash 16, balanced openings; ratings
are a maximum-likelihood fit with the opponents fixed at their CCRL values
(`tools/gauntlet/rate.py`). Error bars are 95% and include the anchors' own
published errors.

## 2026-12-24 — 2.0 release candidate (d644367, network gen001)

10+0.1 on a 4-core cloud Xeon, 3 concurrent, 100 games per opponent. Opponents and number of games were registered in
`experiments/release-2.0-gauntlet.json` before the games; record in `experiments/results/release-2.0-gauntlet-games.json`.

| Opponent | CCRL Blitz | W-D-L | Score | Perf |
|---|---|---|---|---|
| Stash 28.0 | 3082 | 58-25-17 | 70.5% | 3233 |
| Stash 30.0 | 3153 | 48-37-15 | 66.5% | 3272 |
| Weiss 1.4 | 3254 | 33-36-31 | 51.0% | 3261 |
| Stash 33.0 | 3273 | 25-44-31 | 47.0% | 3252 |
| Weiss 2.0 | 3318 | 21-29-50 | 35.5% | 3214 |
| Stash 35.0 | 3345 | 13-45-42 | 35.5% | 3241 |

- All 600 games: **3246 ± 29**. No crash, time loss or illegal move.
- One core was left free. Small jobs ran on it during the match (writing documents, short engine checks, downloading
  games), which may have disturbed some games of either side.
- Against the 2.0 of the next section, with other opponents and a hand-written evaluation, that is 98 points more. The
  direct test between the two evaluations gave +81 ± 20.
- The opponents' strength at this faster time control and on this machine may differ from their CCRL rating. The error bar
  does not include that.

## 2026-12-24 — 2.0 in development (f108796, hand-written evaluation)

10+0.1 on a 4-core cloud Xeon, 3 concurrent, 50 games per opponent. Registered in `experiments/cloud-gauntlet.json`
before the games; record in `experiments/results/cloud-gauntlet-games.json`.

| Opponent | CCRL Blitz | W-D-L | Score | Perf |
|---|---|---|---|---|
| Stash 25.0 | 2932 | 35-13-2 | 83.0% | 3207 |
| Weiss 1.2 | 3055 | 22-19-9 | 63.0% | 3147 |
| Stash 28.0 | 3082 | 20-18-12 | 58.0% | 3138 |
| Stash 30.0 | 3153 | 18-24-8 | 60.0% | 3223 |
| Weiss 1.4 | 3254 | 6-13-31 | 25.0% | 3063 |
| Stash 33.0 | 3273 | 7-14-29 | 28.0% | 3109 |

- All 300 games: **3148 ± 42**. No crash, time loss or illegal move.
- One core was left free, but the browser board was developed and tested on the same machine during the match, which may
  have disturbed some games of either side.
- The opponents' strength at this faster time control and on this machine may differ from their CCRL rating. The error bar
  does not include that.

## 2026-11-26 — M2 HCE baseline (e0efe3d, Texel gen 1)

10+0.1 on the Apple M4, 8 concurrent, 8moves_v3 openings, 200 games per opponent.

| Opponent | CCRL Blitz | W-D-L | Score | Perf |
|---|---|---|---|---|
| Stash 11.0.1 | 1687 | 132-21-47 | 71.2% | 1845 |
| Stash 12.0 | 1882 | 106-21-73 | 58.2% | 1940 |
| Stash 13.0.1 | 1966 | 97-27-76 | 55.2% | 2003 |
| Stash 14.0 | 2057 | 79-35-86 | 48.2% | 2045 |
| Stash 15.3 | 2172 | 82-17-101 | 45.2% | 2139 |
| Stash 17.0 | 2296 | 37-22-141 | 24.0% | 2096 |

- All 1200 games: **2016 ± 24**.
- The Mac slept repeatedly overnight (lid closed on battery), forfeiting 212 games on time with multi-minute
  overruns (endgame lost 138 of them, opponents 74). Excluding those games: **2045 ± 26** over 988 games.
  This is the representative number; the raw one is kept for honesty.

