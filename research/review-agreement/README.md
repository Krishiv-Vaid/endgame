# Do the review's labels agree with Stockfish?

**Question.** When Endgame's game review labels a move, how often does Stockfish, applying the same rules, give the same
label?

The plan was written on 2026-12-24, before any game was analysed. The results are from 2026-12-25.

**Games.** 100 finished, rated games between people from the [Lichess database](https://database.lichess.org) (CC0,
September 2025, through its copy on Hugging Face). `games.py` picks them at random with a fixed seed: 25 in each of four
groups by average rating (below 1200, 1200–1599, 1600–1999, 2000 and above). Blitz, rapid and classical, both ratings
known, no bots, at least 10 moves each, ended normally or on time, and no player twice. Player names are not stored.

**Two reviewers, one rulebook.** `analyse.mjs` uses the review's own files for the rules, the opening book and the labels.
Only the engine differs:

| | Endgame | Stockfish 18 |
|---|---|---|
| Engine | the website's WebAssembly build | official Linux AVX2 build |
| Best move | 1 s per position ("Standard") | 1,000,000 nodes |
| Is any other move as good? | 0.4 s | 400,000 nodes |

Stockfish is a test tool here. It is downloaded separately, never shipped, and nothing in the engine or its network is
tuned to it.

**What counts.** Moves that both call Book or Forced are left out, because no engine judgement is involved. Of the rest:

1. **Same label:** the main number.
2. **Same group:** good (Brilliant to Good), Inaccuracy, or error (Mistake, Miss, Blunder).
3. **Same verdict:** good move or not.

Each comes with a 95% interval from resampling whole games, and the first also with Cohen's kappa, which corrects for
agreement by chance. All are reported whatever they show.

**A yardstick.** Two reviews never agree fully, because close moves fall on either side of a limit. So Stockfish is also
compared with itself at a quarter of the nodes.

**Worst disagreements.** Moves with different labels, ordered by how far apart the two engines put the winning chance the
move lost. The first 20 are listed.

## Results

| | Endgame and Stockfish | Stockfish and itself at a quarter of the nodes |
|---|---:|---:|
| **Same label** | 58.2% [56.6, 59.9] | 77.5% [76.3, 78.8] |
| Same group | 85.6% [84.4, 86.9] | 94.1% [93.4, 94.9] |
| Same verdict (good move or not) | 89.3% [88.3, 90.3] | 95.9% [95.2, 96.4] |
| Cohen's kappa of the label | 0.47 | 0.71 |
| Moves judged | 6,228 | 6,229 |

By the players' rating (Endgame and Stockfish):

| Average rating | Moves | Same label | Same verdict |
|---|---:|---:|---:|
| below 1200 | 1,481 | 61.6% [58.0, 65.2] | 91.0% [89.0, 93.0] |
| 1200–1599 | 1,418 | 60.0% [56.6, 63.0] | 91.3% [89.8, 92.7] |
| 1600–1999 | 1,518 | 57.6% [54.8, 60.3] | 87.6% [85.4, 89.7] |
| 2000+ | 1,811 | 54.6% [51.8, 57.3] | 87.8% [85.5, 89.7] |

Square brackets are 95% intervals. All counts are in
[experiments/results/review-agreement.json](../../experiments/results/review-agreement.json).

- **The exact label often differs, the verdict in about one move of nine.** 72% of the differences are between neighbouring
  labels, such as Best and Excellent.
- **Endgame rarely misses a real error.** Of the 672 moves Stockfish called Mistake, Miss or Blunder, Endgame called 632
  (94%) at least an Inaccuracy, and 522 (78%) one of the same three.
- **It is not only noise.** Stockfish agrees with a weaker copy of itself clearly more often than Endgame agrees with it.
- **Endgame's scores are larger.** Where Stockfish gives between half a pawn and six pawns, Endgame gives about 1.3 times as
  much, although both go through the same winning-chance formula. This makes Endgame a little harsher: 702 moves were an
  error for it, 672 for Stockfish.

### The 20 worst disagreements

The percentage is the winning chance the engine says the move lost.

| | Move | Endgame | Stockfish | Best move (Endgame / Stockfish) |
|---:|---|---|---|---|
| 1 | [43... Rxb6](https://lichess.org/lmmhVJg6#86) | Blunder, 34.1% | Excellent, 1.4% | Kd4 |
| 2 | [40... Ra2](https://lichess.org/RDBiyjJa#80) | Blunder, 25.7% | Excellent, 1.6% | a2 / Rb1 |
| 3 | [41. Bxc5](https://lichess.org/lmmhVJg6#81) | Miss, 24.6% | Excellent, 1.6% | Rb4 |
| 4 | [23. Bxf6](https://lichess.org/AERkquyq#45) | Blunder, 32.1% | Mistake, 10.4% | Bxh6 |
| 5 | [13. Nxd1](https://lichess.org/A0xeYVrC#25) | Blunder, 32.7% | Mistake, 12.3% | Rxd1 |
| 6 | [46... Ke7](https://lichess.org/CPr0zWIc#92) | Inaccuracy, 8.0% | Blunder, 28.1% | Re4 |
| 7 | [11... b6](https://lichess.org/5REKH4mE#22) | Blunder, 28.4% | Inaccuracy, 8.5% | Qd5+ |
| 8 | [12... Qf5](https://lichess.org/kIt1NX1V#24) | Blunder, 24.0% | Good, 4.2% | Qg4 |
| 9 | [46... Rb2](https://lichess.org/lmmhVJg6#92) | Inaccuracy, 6.7% | Blunder, 26.4% | Rb8 / Ke6 |
| 10 | [21. Kd2](https://lichess.org/TEMD36VJ#41) | Blunder, 20.5% | Excellent, 1.1% | Kd3 |
| 11 | [48. Nf8+](https://lichess.org/DF2FItfN#95) | Mistake, 19.5% | Excellent, 0.3% | Ne5 |
| 12 | [48... Kf7](https://lichess.org/DF2FItfN#96) | Miss, 19.5% | Excellent, 0.5% | Ke7 |
| 13 | [16... Be7](https://lichess.org/HAtmn9NX#32) | Inaccuracy, 5.1% | Blunder, 24.1% | Ne5 / Qh7 |
| 14 | [40... Nc5](https://lichess.org/lmmhVJg6#80) | Blunder, 25.2% | Inaccuracy, 6.4% | Nf4 |
| 15 | [22... h6](https://lichess.org/AERkquyq#44) | Blunder, 22.9% | Good, 4.1% | Re8 / Rd8 |
| 16 | [35... Kxf7](https://lichess.org/IvZefs5Q#70) | Blunder, 25.5% | Inaccuracy, 7.0% | Be5 |
| 17 | [35... a4](https://lichess.org/miJNxtQS#70) | Inaccuracy, 7.6% | Blunder, 26.0% | Kf7 / Ke7 |
| 18 | [36. a3](https://lichess.org/miJNxtQS#71) | Inaccuracy, 7.6% | Miss, 26.0% | Kh5 |
| 19 | [28... Nh5](https://lichess.org/kIt1NX1V#56) | Blunder, 25.0% | Inaccuracy, 7.1% | Rf7 / Ne6 |
| 20 | [41... Rxf5](https://lichess.org/CPr0zWIc#82) | Best, 0.0% | Mistake, 17.1% | Rxf5 / exf5 |

In 13 of the 20 both engines name the same best move and differ only in how bad the played move is. Endgame is the harsher
one in 14. In 11 at most 14 pieces are left, kings and pawns included: endgames are the weak spot. In six
of those 11, Stockfish scores the position within about half a pawn of level before and after the move, while Endgame sees a
clear advantage appear or vanish.

## Limits

- Stockfish is the reference, not the truth. At a million nodes it is wrong sometimes too, and three of these 20 moves are
  also among the 20 on which it disagrees most with itself.
- Endgame had a fixed time and Stockfish a fixed number of nodes. A slower device searches less, so its
  labels may agree less.
- 100 games, one site, one month. The three measures were fixed beforehand. The counts of errors, the comparison of scores
  and the remarks on the worst 20 were worked out afterwards, from the same data.

## Repeat it

```bash
research/review-agreement/run.sh <stockfish 18>
python3 research/review-agreement/compare.py runs/review-agreement/endgame runs/review-agreement/stockfish
python3 research/review-agreement/compare.py runs/review-agreement/stockfish-quarter runs/review-agreement/stockfish
```
