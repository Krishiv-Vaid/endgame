# Research

Each study is a folder with its question, method, results and limits. The rules:

- The hypothesis, the number of games and the decision rule are written and committed **before** the games are played.
- Results are reported whatever they show, with error bars and with the exact engine, network, book and seed
  (`experiments/results/`).
- Published techniques are cited as such. Nothing here is claimed to be new to computer chess.

| Study | Question | Status |
|---|---|---|
| [ablation](ablation/README.md) | What is each search technique worth in this engine? | see there |
| [win-probability](win-probability/README.md) | How likely is a win at a given score? | see there |
| [review-agreement](review-agreement/README.md) | Do the review's move labels agree with Stockfish? | same label for 58% of moves, same verdict (good or not) for 89% |
| [levels](levels/README.md) | How strong is each level of the website? | about 190 (level 1) to 3420 (level 8), on an engine scale |

## Directions not started

- Policy-guided search (PUCT) on the same network inputs, compared with alpha-beta at equal time.
- Choosing training positions by the disagreement between search and evaluation.
- Learned reductions in place of the logarithmic formula.
