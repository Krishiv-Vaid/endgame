# Do the review's labels agree with Stockfish?

**Question.** When Endgame's game review labels a move, how often does Stockfish, applying the same rules, give the same
label?

Written on 2026-12-24, before any game was analysed.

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
