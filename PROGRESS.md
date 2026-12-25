# endgame — progress log

Target: >3200 Elo on the CCRL Blitz scale (2'+1", 1 thread). See the build
brief for the rules; this file is the single source of truth for where the
project stands.

## Current state

| | |
|---|---|
| Release | v2.0 (fd4dc8f, bench 3537136), published 2026-12-25 |
| Fallback | v1.0 (engine of 378fb71, bench 5004669 at depth 6) |
| Best verified build | d17402a with network gen001 (+80.6 [+61.3, +100.4] Elo against the same build with the hand-written evaluation) |
| Bench | 3537136 (depth 12) with gen001; 3253787 with `EvalFile hce` |
| Latest gauntlet Elo | **3246 ± 29** CCRL Blitz scale, self-measured (600 games, cloud, 2026-12-24); 3148 ± 42 before the network; 2045 ± 26 before v1.0 |
| Default net | gen001: (768 -> 256)x2 -> 1, SCReLU, 9.0 M positions |

## Releases

- **v2.0 (2026-12-25)** — new search, first network, new board; self-measured 3246 ± 29. All seven downloads match their
  checksums. Six passed the release check on GitHub's machines; `linux-x86-64-avx512` got one without AVX-512, so
  the published file was checked on another machine and passed.
- **v1.0 (2026-11-27)** — shipped at the user's request from `main` at the strongest SPRT-verified build: M2 baseline
  + Texel gen-1 HCE + TT-move ordering + SEE + killers (bench 5004669). This supersedes the brief's planned
  `v1.0-nnue` / `v2.0` naming: later milestone tags continue as v1.x / v2.0. CCRL-scale strength of v1.0 itself is not
  yet measured (last gauntlet 2045 ± 26 was the pre-TT-move M2 build).

## Milestones

- [x] **M0 — Scaffolding**: CMake, UCI stub, doctest, CI (macOS arm64, Linux GCC/Clang AVX2, Windows Clang) — done 2026-11-25, CI green on all 7 jobs
- [x] **M1 — Board & move generation**: FEN, make/unmake, magics, legal movegen, perft suite, fuzz test → tag `v0.1-movegen` — done 2026-11-25
- [x] **M2 — Baseline search + HCE**: alpha-beta/PVS/qsearch/TT, time management, HCE, Texel tuner, 1000 clean games → tag `v0.2-search` — done 2026-11-26, gauntlet 2045 ± 26
- [x] **M3 — Testing infrastructure**: `tools/sprt.sh`, `tools/gauntlet.sh`, `tools/bench_compare.sh` — done 2026-11-26 (first full SPRT run end to end with sprt.sh)
- [x] **M4 — Search improvements**: done as one rewrite tested as a whole (77-1-0 against v1.0) instead of one SPRT per
  feature, because the gain was far beyond doubt; the value of each technique is measured by ablation afterwards
  (`research/ablation`). The constants are untuned: `local-tune-lmr`.
- [ ] **M5 — NNUE + self-play loop**: network code, trainer and self-play work; generation 1 passed its test and is the default; generation 2 is `local-gen002`
- [x] **M6 — Polish to 3200+** → release `v2.0`. Self-measured 3246 ± 29 (600 games at 10+0.1); released 2026-12-25.

## Elo log

Every strength-affecting change, pass or fail.

| Date | Commit | Change | SPRT result | Gauntlet Elo |
|---|---|---|---|---|
| 2026-11-26 | 266a219 (merged as e0efe3d) | eval: Texel-tuned HCE weights (gen 1), 4.0M self-play positions | STC 8+0.08 [0, 5]: Elo +95.3 ± 23.6, LLR 2.96, 762 games, ptnml [33, 35, 127, 67, 119] — **PASSED**. 24 games forfeited when the Mac slept on battery (lid closed); excluding those pairs: +97.9 ± 24.1 over 736 games | 2045 ± 26 |
| 2026-11-26 | 9ec2cec | search: try the TT move first | STC 8+0.08 [0, 5]: Elo +147.2 ± 28.2, LLR 2.97, 520 games, ptnml [11, 18, 74, 66, 91] — **PASSED**. 8 games lost to a clamshell sleep; excluding those pairs: +154.7 ± 28.1 over 512 games | |
| 2026-11-27 | 280330f | search: SEE for ordering (bad captures after quiets) + pruning in qsearch and at depth <= 6 | STC 8+0.08 [0, 5]: Elo +9.1 ± 6.2, LLR 2.95, 8,480 games, ptnml [521, 705, 1647, 764, 603] — **PASSED**. 2 dev time losses (105/170 ms) coincided with a lid close at 22:19 (system stall), no sleep forfeits | |
| 2026-11-27 | 378fb71 | search: killer moves (2 per ply) | STC 8+0.08 [0, 5]: Elo +68.6 ± 18.7, LLR 2.95, 908 games, ptnml [25, 64, 169, 101, 95] — **PASSED**, no time losses | |

From here on every test is a record in `experiments/results/` (`python3 tools/endgame.py report` prints them all):

| Run | Date | Kind | Setting | Result |
|---|---|---|---|---|
| search-2.0-stc | 2026-12-24 | sprt | 8+0.08 | PASSED: 78 games, +77 =1 -0, pentanomial [0, 0, 0, 1, 38], Elo +876.1 [+686.9, inf], LLR 3.022 in [-2.944, 2.944] for nElo [0.0, 20.0] |
| ablation-TtCutoff | 2026-12-24 | match | 20000 nodes | PLAYED: 400 games, +105 =112 -183, pentanomial [43, 46, 67, 34, 10], Elo -68.6 [-97.8, -40.4] |
| ablation-Killers | 2026-12-24 | match | 20000 nodes | PLAYED: 400 games, +141 =119 -140, pentanomial [22, 46, 69, 35, 28], Elo +0.9 [-27.7, +29.5] |
| ablation-CounterMove | 2026-12-24 | match | 20000 nodes | PLAYED: 400 games, +146 =118 -136, pentanomial [19, 38, 79, 42, 22], Elo +8.7 [-17.9, +35.4] |
| ablation-History | 2026-12-24 | match | 20000 nodes | PLAYED: 400 games, +120 =101 -179, pentanomial [40, 43, 68, 34, 15], Elo -51.6 [-81.2, -22.8] |
| ablation-CaptureHistory | 2026-12-24 | match | 20000 nodes | PLAYED: 400 games, +137 =120 -143, pentanomial [22, 34, 87, 42, 15], Elo -5.2 [-30.8, +20.3] |
| ablation-ContHistory | 2026-12-24 | match | 20000 nodes | PLAYED: 400 games, +117 =125 -158, pentanomial [28, 49, 69, 44, 10], Elo -35.7 [-62.5, -9.4] |
| ablation-CorrHistory | 2026-12-24 | match | 20000 nodes | PLAYED: 400 games, +120 =136 -144, pentanomial [22, 51, 68, 47, 12], Elo -20.9 [-47.0, +5.0] |
| ablation-TtEval | 2026-12-24 | match | 20000 nodes | PLAYED: 400 games, +124 =132 -144, pentanomial [27, 43, 68, 47, 15], Elo -17.4 [-44.9, +9.9] |
| gen001-sprt | 2026-12-24 | sprt | 8+0.08 | PASSED: 702 games, +331 =200 -171, pentanomial [6, 52, 137, 88, 68], Elo +80.6 [+61.3, +100.4], LLR 2.945 in [-2.944, 2.944] for nElo [0.0, 5.0] |

## Notes and measurements

### Clock with a move limit (2026-12-25, cloud)

- CCRL also tests at 40 moves in 15 minutes, a kind of clock no earlier match used. 80 games at 40 moves in 10 s, 256 MB
  hash, 1 thread, against Stash 33: +23 =23 -34, Elo -48 ± 66 (Stash 33 is rated 3273, so this fits 3246 ± 29).
  No time losses, crashes or illegal moves; 74 games passed move 40 and 26 passed move 80. A check of the clock, not a rating.

### Review labels against Stockfish 18 (2026-12-25, cloud)

- 100 human games, 6,228 judged moves: same label 58.2% [56.6, 59.9], same verdict (good or not) 89.3% [88.3, 90.3].
  Stockfish against itself at a quarter of the nodes: 77.5% and 95.9%. See `research/review-agreement`.
- Endgame's scores are about 1.3 times Stockfish's, and 11 of the 20 worst disagreements have at most 14 pieces.

### M5 — first network (2026-12-24, cloud)

- Data: 100,000 games, 9,015,548 positions, made by one engine binary. Its files name the commit `ed10f3f`; after commit
  messages were rewritten the same source is `8fca2d9`. The two play identical games (checked on 1,000 games).
- Training: 20 epochs in 36 min on 4 cores; best epoch 17. Validation loss was flat from about epoch 8 while the training
  loss kept falling, so more data is likely to help more than longer training.
- The SPRT stopped at 702 games. An Elo from a test that stops early is somewhat too high.
- The win/draw/loss fit (`UCI_ShowWDL`) was redone for the network. Open: the level ratings, made with the hand-written
  evaluation.

### M1 — move generation (2026-11-25, Apple M4, single thread, Release, `-mcpu=native`)

| Position | Depth | Nodes | Result | Speed (bulk counting) |
|---|---|---|---|---|
| startpos | 5 / 6 | 4,865,609 / 119,060,324 | match | ~410–530M nps |
| Kiwipete | 4 / 5 | 4,085,603 / 193,690,690 | match | ~450–590M nps |
| `8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - -` | 6 | 11,030,083 | match | |
| `r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq -` | 5 | 15,833,292 | match | |

- Standard perftsuite (126 positions, `tests/perft/standard.epd`): **all depths match**, uncapped (12.5 s).
- Chess960 suite (960 positions, `tests/perft/chess960.epd`): full uncapped run: **all 5,760 (position, depth) pairs match** (every depth to D6).
- Fuzz: 5,000,000+ make/unmake pairs from every suite position (5.19M assertions) — bitboards, mailbox, Zobrist/pawn/non-pawn keys, checkers and `gives_check` all consistent; unmake restores the exact FEN and key.
- The Kiwipete FEN in the build brief is missing the black pawn on h3 (`…/2N2Q2/…` should be `…/2N2Q1p/…`); with the correct FEN all published counts match.
- nps varies with thermal state and background load (fanless M4); range given is across runs.

### M2 — baseline search (2026-11-25)

- Bench: 44,570,288 nodes at depth 6 (50 positions), ~7.1M nps on the M4. Deterministic across runs.
- Sanity matches (self-play, 8+0.08, 8 concurrent, UHO openings) found three bugs before a clean run:
  1. 12 ms time loss: the clock started when the search thread started, not when `go` arrived. Fixed.
  2. Crash (SIGBUS): iterative deepening reached depth 228 in a mate-in-1 position and overflowed macOS's 512 KB
     secondary-thread stack. Search/datagen threads now get a 16 MB stack; regression test added.
  3. Three 1–15 ms time losses: the bank drained to ~100 ms living on the increment, leaving too little slack for OS
     jitter. The increment share now shrinks below 10 increments of bank, hard cap 50% of usable time.
- **Clean sanity run (commit 4f34169): 1000 games, 0 time losses, 0 illegal moves, 0 crashes/stalls.** All games ended
  by mate (795) or a rules draw (126 repetition, 45 insufficient material, 31 fifty-move, 3 stalemate). Self-play
  score 48.35% (Elo −11.5 ± 11.4, same binary both sides: noise). `tools/results/sanity-a978db1.*` (not committed).
- Ordering in the baseline is MVV-LVA only; TT-move ordering is deliberately left as the first M4 SPRT.

## Next steps

1. Run [LOCAL_RUN_QUEUE.md](LOCAL_RUN_QUEUE.md) on the Mac, `local-gauntlet` first.
2. Generation 2 with a larger network (`local-gen002`), then tuning (`local-tune-lmr`).
3. Long runs need AC power and the lid open: on battery macOS sleeps on lid close and forfeits every running game.
