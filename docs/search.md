# Search

Code: `src/search.cpp` (the search), `src/movepick.cpp` (move ordering), `src/history.h` (learned ordering tables),
`src/tt.*` (hash table), `src/timeman.cpp` (clock), `src/params.h` (every switch and constant).

The techniques are published and widely used; the [Chess Programming Wiki](https://www.chessprogramming.org) describes
them all. The code and the constants are this project's own. The constants are first guesses, not tuned values.

## Shape of a search

Iterative deepening calls a principal variation search (PVS) with a narrow *aspiration* window around the last score.
If the score falls outside, the window is widened on that side and the search repeated. In a PV node the first move gets
the full window and all others a zero-width one, `(alpha, alpha + 1)`: a cheap question, "is this move better?". Only a
yes costs a full search. At depth 0 a *quiescence* search resolves captures and queen promotions, so that the evaluation
never judges a position in the middle of an exchange.

With all switches off the search is plain alpha-beta, and the tests check that it returns exactly the minimax value
(8 positions, depths 1–3, six combinations of harmless switches against brute force).

## Leaving moves and nodes out

Let `d` be the remaining depth, `e` the static evaluation, all values in centipawns.

| Switch | Rule | Why it is mostly safe |
|---|---|---|
| `Rfp` | `d ≤ 8` and `e − 80·(d − improving) ≥ beta`: return | far above beta, shallow searches rarely lose it all |
| `Razoring` | `d ≤ 3` and `e + 250·d ≤ alpha`: quiescence decides | only a tactic can help, and quiescence finds those |
| `NullMove` | pass, search `d − 3 − d/3 − (e − beta)/200`; still `≥ beta`: return | a real move is nearly always better than passing |
| `NullVerify` | from depth 14, confirm by a search without null moves | zugzwang: there, passing *would* be best |
| `ProbCut` | a capture beating `beta + 180` at `d − 4` cuts | shallow and deep scores correlate strongly |
| `Iir` | no hash move at `d ≥ 4`: search one ply less | ordering is poor; the next iteration has a move |
| `Lmp` | after `(3 + d²)/(2 − improving)` moves skip quiet moves | late quiet moves in a well ordered list rarely matter |
| `Futility` | `e + 100 + 90·lmrDepth ≤ alpha`: skip quiet moves | they cannot gain that much |
| `HistoryPruning` | quiet moves that failed often before | |
| `SeePruning` | moves losing more than `50·lmrDepth` (quiet) or `100·d` (capture) in the exchange | |

None applies in check, at PV nodes (whole-node rules), or near mate scores. `improving` means the evaluation is better
than at our previous turn.

**Reductions (`Lmr`).** Move number `n` at depth `d` is first searched with depth reduced by about
`0.8 + ln(d)·ln(n)/2.3` plies: more at expected cut nodes and when not improving, less for moves with good history,
checks, killers and nodes on a former principal variation. If it still beats alpha it is searched again at full depth.

**Extensions (`Singular`).** If the hash move's score is a lower bound from nearly this depth, all *other* moves are
searched at half depth against `score − 2·d`. If all fail, the hash move is the only good one and gets one ply more, or
two if they fail by a lot. If instead another move beats beta too, the node is cut (`MultiCut`).

## Move ordering

Hash move; good captures by victim value and capture history; killers and the counter move; quiet moves by history; bad
captures. History tables learn from every cutoff: +bonus for the move that cut, −bonus for those tried before it, with
"gravity" `h += b − h·|b|/16384`, which keeps values bounded. The quiet score adds the (side, from, to) table and the
continuation tables indexed by the moves 1, 2 and 4 plies earlier.

**Correction history.** Three tables, keyed by pawn structure and by each side's pieces, hold a moving average of
(search result − static evaluation). Half their sum is added to the static evaluation.

## Hash table

32-byte clusters of three entries: 8 bytes of data (move, score, evaluation, depth, bound, age) and a 16-bit check. Threads
share it without locks. The check is the key mixed with a hash of the data, so an entry torn by two writers fails it,
except with probability about 2⁻¹⁶. Moves from the table are therefore still tested for legality before they are
played.

## Threads

Lazy SMP: all threads search the same root and share only the hash table; odd helpers start one ply deeper. At the end
they vote with weights that grow with score and depth. One thread is deterministic; several are not.

## Time

`src/timeman.cpp` sets a soft limit (start no new iteration) and a hard limit (abort). The soft limit shrinks when the
best move is stable and most nodes went into it, and grows when the best move changes or the score drops. `Move Overhead`
is subtracted from every clock.

## Experimenting

`endgame --tune` lists every switch and constant as a UCI option:

```
python3 tools/endgame.py sprt HEAD HEAD --id lmr-85 --dev-opt LmrBase=85 --bounds gainer --profile standard
python3 tools/endgame.py tune LmrBase LmrDiv --id tune-lmr --profile overnight
```

What each technique is worth in this engine is measured in [research/ablation](../research/ablation/README.md).
