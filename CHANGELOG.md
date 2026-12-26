# Changelog

## Unreleased

- Download page on the website: the extension with its steps, and running the board on your own computer.
- The website could show the README instead of the board after a change to the documentation only.

## 2.0 (2026-12-25)

3246 ± 29 on the CCRL Blitz scale, self-measured over 600 games; the build before 1.0 had 2045 ± 26.
See [docs/release-notes/v2.0.md](docs/release-notes/v2.0.md).

**Playing strength**
- New search: null move, late move reductions, futility and history pruning, razoring, ProbCut, singular extensions,
  history heuristics, correction history, aspiration windows. Every technique is a switch.
- `Threads` works (Lazy SMP), `MultiPV` works, better use of the clock.
- Neural evaluation: networks with king buckets, mirroring and output buckets, AVX-512/AVX2/SSE2/NEON and WebAssembly
  SIMD, built into the binary. The first network, trained on 100,000 games of the engine against itself, is the default:
  +81 ± 20 Elo against the hand-written evaluation (702 games at 8+0.08). The hand-written evaluation stays available with `EvalFile hce`.

**Fixed**
- An empty clock (`wtime 0`) started an endless search.
- Output of two threads could mix, or a line (even `bestmove`) could be sent twice.
- FEN strings with impossible armies or huge counters could corrupt memory.
- Match scripts reported crashed matches as finished.
- `endgame.py report` stopped on the record of the level ratings.

**Board and extension**
- New design with one board shared by the website and the extension: new piece art, piece animation, arrows, soft wooden
  move sounds. The evaluation bar appears in analysis and review, never while playing.
- Analysis mode with three live engine lines, for both sides, from a FEN or PGN.
- Game review on the website too, with an evaluation graph, key moments and three depths.
- Settings window: legal moves for one or all pieces, eight boards, four piece sets and more.
- A losing move from the opening list (Fool's Mate) is no longer labelled Book.

**Tools**
- `tools/endgame.py`: builds, self-play data, training, matches, sequential tests, gauntlets, tuning, experiments and
  records, all resumable.
- Training data and networks carry their full provenance; a network becomes the default only with a passed test.

## 1.0 (2026-11-27)

First release. See [docs/release-notes/v1.0.md](docs/release-notes/v1.0.md).
