# Changelog

## 2.0 (in development, not released)

**Playing strength**
- New search: null move, late move reductions, futility and history pruning, razoring, ProbCut, singular extensions,
  history heuristics, correction history, aspiration windows. Every technique is a switch.
- `Threads` works (Lazy SMP), `MultiPV` works, better use of the clock.
- Neural evaluation: networks with king buckets, mirroring and output buckets, AVX-512/AVX2/SSE2/NEON and WebAssembly
  SIMD, built into the binary. The hand-written evaluation stays available with `EvalFile hce`.

**Fixed**
- An empty clock (`wtime 0`) started an endless search.
- Output of two threads could mix, or a line (even `bestmove`) could be sent twice.
- FEN strings with impossible armies or huge counters could corrupt memory.
- Match scripts reported crashed matches as finished.

**Tools**
- `tools/endgame.py`: builds, self-play data, training, matches, sequential tests, gauntlets, tuning, experiments and
  records, all resumable.
- Training data and networks carry their full provenance; a network becomes the default only with a passed test.

## 1.0 (2026-11-27)

First release. See [docs/release-notes/v1.0.md](docs/release-notes/v1.0.md).
