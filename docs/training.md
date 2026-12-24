# Training networks

Everything is learned from this engine's own games. No other engine's games, evaluations or weights are used.

## The loop

| Generation | What it is |
|---|---|
| gen000 | the hand-written evaluation |
| gen001 | first network, trained on games played and scored by gen000; default since 2026-12-24 |
| gen*N* | trained on games played by the best network so far |

A network becomes the default only after winning a sequential test against the current best, with the same binary, the
same options and exactly that file. `endgame.py promote` checks this and writes the evidence into
`networks/registry.json`. A lower training loss is not evidence.

## 1. Games

```
python3 tools/endgame.py generate --id gen002-data --profile standard --teacher best
```

Each game starts with random legal moves, then both sides search a fixed number of nodes per move. A position is recorded
if it is quiet: not in check, best move not a capture or promotion, score not a mate. A record is 40 bytes: position,
score, game result, best move, game number. Game *k* depends only on the seed and *k*, so any number of threads gives the
same files, and an interrupted run creates only what is missing. A shard's header names the engine commit, the teacher
network, the settings and a checksum.

## 2. Training

```
python3 tools/endgame.py train --id gen002-net --data-run gen002-data --profile standard --hidden 512
```

The target mixes the search score `s` and the result `r` (0, ½, 1):

    t = λ·r + (1 − λ)·σ(s/400),   σ(x) = 1/(1 + e⁻ˣ),   λ = 0.25,   loss = (σ(y) − t)².

The score says much about the position with little noise but only what the teacher knows. The result is noisy but
independent of the teacher. Minimising the squared error makes `σ(y)` estimate `E[t | position]`, that is, the mix of the
teacher's judgement and the real winning chance.

- **Validation without leaks.** The split is by game. Validation positions that also occur in a training game
  (openings, transpositions) are removed; the count is reported.
- **Factorised buckets.** With king buckets each input is `W_bucket + W_shared`; rare buckets learn from all games. The
  sum is what gets exported.
- **Exact resume.** Batches are seeded by (seed, epoch, batch), so a stopped and resumed run gives the same file as an
  uninterrupted one on the CPU. On a GPU results are close but not identical.

Output in `runs/<id>/`: `net.nnue` (best epoch), `net.pt` (checkpoint), `net.jsonl` (one line per epoch), `net.json`.

## 3. Test and promote

```
python3 tools/endgame.py register gen002 gen002-net
python3 tools/endgame.py sprt HEAD HEAD --id gen002-sprt --dev-net gen002 --base-net best --profile standard
python3 tools/endgame.py promote gen002 gen002-sprt
```

`research-run` runs all of this from one file in `experiments/`.
