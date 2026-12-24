# Rating history

Three kinds of numbers that must not be mixed or added up.

## Anchored to CCRL Blitz (gauntlets)

| Date | Build | Rating | Conditions |
|---|---|---|---|
| 2026-11-26 | M2 baseline + tuned evaluation (e0efe3d), before v1.0 | 2045 ± 26 | 988 games, 10+0.1, Apple M4, Stash 11–17; details in [gauntlets.md](gauntlets.md) |
| 2026-12-24 | 2.0 in development, hand-written evaluation (f108796) | 3148 ± 42 | 300 games, 10+0.1, 4-core cloud Xeon, Stash 25–33 and Weiss 1.2–1.4; details in [gauntlets.md](gauntlets.md) |
| 2026-12-24 | 2.0 release candidate, network gen001 (d644367) | **3246 ± 29** | 600 games, 10+0.1, 4-core cloud Xeon, Stash 28–35 and Weiss 1.4–2.0; details in [gauntlets.md](gauntlets.md) |

v1.0 itself was never rated. The measurement with more games is `local-gauntlet` in [LOCAL_RUN_QUEUE.md](../LOCAL_RUN_QUEUE.md).

## Self-play (version against version)

Generated from the records in `experiments/results/` by `python3 tools/endgame.py report`; the older tests are in
[PROGRESS.md](../PROGRESS.md).

## Official lists

None.
