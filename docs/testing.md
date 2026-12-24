# Testing

## Correctness

| What | How | Where |
|---|---|---|
| Move generation | perft on 126 standard and 960 Chess960 positions | `tests/test_perft.cpp` |
| Rules | random games compared with python-chess | `tools/tests/test_uci.py` |
| Make/unmake | fuzzing: every incremental field recomputed | `tests/test_perft.cpp` |
| Hash moves | all 65,536 encodings × 1,248 positions: legal exactly if generated | `tests/test_position.cpp` |
| Search | equals brute-force minimax with pruning off | `tests/test_search.cpp` |
| Network | vector = scalar = NumPy | `tests/test_nnue.cpp`, `tools/trainer/verify_net.py` |
| Threads | ThreadSanitizer; torn hash entries under concurrent writers | CI |
| Memory | AddressSanitizer and UBSan, GCC and Clang | CI |
| Protocol | handshake, stop, ponder, garbage input, empty clocks | `tools/tests/test_uci.py` |
| Board, review, extension | driven in a real browser | `gui/tests/ui.cjs` |
| Browser rules | the engine's perft suite | `gui/tests/perft.mjs` |
| Lab | statistics, evidence rules, interrupted runs | `tools/tests/test_lab.py`, `test_trainer.py` |

`python3 tools/endgame.py test` runs the engine and lab tests; `--quick` leaves out perft. The browser tests run
with Node.

## Strength

A change counts as an improvement only if a match says so. Depth, speed, tactics suites and training loss don't count.

**Pairs.** Each opening is played twice with colours swapped. The openings are unbalanced on purpose, which gives fewer
draws, so the two games of a pair are strongly dependent. The unit of the statistics is therefore the pair, with score
`x ∈ {0, ¼, ½, ¾, 1}`. Its five counts are the *pentanomial*. With mean `μ` and variance `σ²` over `n` pairs

    Elo = −400·log₁₀(1/μ − 1),     95% interval from μ ± 1.96·σ/√n,
    normalised Elo = (μ − ½)/(σ·√2) · 800/ln 10.

Normalised Elo measures the difference in units of the noise, so a test for a given normalised Elo takes about the same
number of games whatever the draw rate or the openings.

**Sequential test.** For hypotheses H0: nElo = e₀ and H1: nElo = e₁, the most likely outcome distribution under each is
fitted to the observed frequencies `f`, giving `p⁰` and `p¹`, and

    LLR = n·Σᵢ fᵢ·ln(p¹ᵢ/p⁰ᵢ).

Games go on until `LLR ≥ ln((1 − β)/α)` (H1) or `≤ ln(β/(1 − α))` (H0). With α = β = 0.05 the bounds are ±2.94. This is
the test fastchess and Fishtest use (Van den Bergh, *Comments on normalized Elo*). `tools/lab/stats.py` computes it
independently from the game records; the two agree to the printed precision, and a disagreement fails the run.
Looking at a running test is harmless; stopping it by hand is not a result.

| `--bounds` | H0 | H1 | Use |
|---|---|---|---|
| `gainer` | 0 | 5 | a new feature |
| `nonreg` | −5 | 0 | a simplification or refactoring |
| `big` | 0 | 20 | when a large gain is expected |

**When a match is not evidence.** `endgame.py` calls it *unreliable* if any game ended by a crash, a stall or an illegal
move, or if more than 0.5% of games were lost on time. Before the first game it checks that both engines accept their
options and really load their networks.

**The Elo after an SPRT is biased upwards.** A test that stops when it looks good overestimates a little. Fixed-length
matches are used when the size of a gain matters.

## Ratings

Kept apart, because they are not comparable: self-play Elo between two versions, the anchored rating from a gauntlet
against engines with CCRL ratings, and official ratings by rating lists (none yet). See
[rating-history.md](rating-history.md).
