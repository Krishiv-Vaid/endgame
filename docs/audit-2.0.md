# Audit at the start of the 2.0 work (2026-12-24)

**Baseline:** `main` at `a259c88`. The engine is the same as in v1.0: bench 5004669 nodes at depth 6. All its unit
tests passed on the audit machine (4-core Linux x86-64, AVX-512). The baseline binary is what every later match calls
"v1.0", and it stays the fallback if a new version fails its tests.

Branches found: `nnue/infra` (pull request 4: network inference, data generator, trainer; never merged) and a CI fix
branch. Both were reviewed and merged into the working branch. The counter-move branch was superseded by the new search.

Status: **fixed** = fixed on the 2.0 branch with a test, **open** = known and not done.

## 1. Correctness defects

| Defect | Consequence | Status |
|---|---|---|
| `go wtime 0` or a negative clock was read as "no clock" | endless search, certain time loss | fixed |
| `readyok` and `info` lines were written by two threads without a lock | garbled lines, GUI may miss a reply | fixed |
| Reading a command flushed the output buffer without a lock while a search wrote to it | a line, even `bestmove`, could be sent twice; a GUI would take the second as the answer to its next question | fixed; found by the puzzle tool, the test repeats it reliably |
| FEN with, say, 30 queens was accepted | move list overflow | fixed: impossible armies are refused |
| Huge move counters in a FEN | integer overflow | fixed: clamped |
| Network scores were not limited | an evaluation could look like a forced mate | fixed |
| Data generator run twice with one seed | the second run emptied the first run's files | fixed: existing shards are verified and kept |
| `sprt.sh` and `gauntlet.sh` ended the match command with `\|\| true` | a crashed match could look like a finished one | fixed: `tools/endgame.py` |
| GCC debug build failed with `-Werror` | no sanitizer run with GCC | fixed, in CI |
| WebAssembly script did not compile `src/nnue` | browser build would break as soon as the network code was merged | fixed, built and run in Node |

No wrong move generation was found: perft, 1,248 positions × all 65,536 move encodings, and random games compared with
python-chess (standard and Chess960) all agree.

## 2. Strength bottlenecks

v1.0 has no history heuristic, null move, reductions, futility pruning, extensions or evaluation correction. On the
50 bench positions it needs 5.0 M nodes for depth 6; the new search needs 3.3 M for depth 12. This was by far the
largest gap. Second: the hand-written evaluation adds up independent terms (material, squares, mobility, pawns, a king
attack table) and cannot learn how they interact.

## 3. Performance bottlenecks

- The hash table was prefetched but lived in 4 KB pages. It now asks for huge pages (Linux; gain not measured
  separately).
- No vector kernel for baseline x86-64 and WebAssembly. **Fixed** (SSE2).
- No profile-guided build in releases, although the build supports it. **Open.**

## 4. Experimental features found

Network inference and trainer on `nnue/infra`: working, no trained network existed. `Threads` and `MultiPV` were
advertised with a maximum of 1. Both now work.

## 5. Infrastructure gaps

Test scripts only ran on macOS (`caffeinate`), had no resume, and kept no machine-readable record of what was tested.
**Fixed:** `tools/endgame.py`. No syzygy support: **open**, and no option is advertised.

## 6. Search ideas not in v1.0

All implemented as switches in `src/params.h`, so each can be tested on its own: see [search.md](search.md). Not done:
tuning of the constants (they are first guesses), a time manager trained on data, contempt.

## 7. Evaluation ideas

King buckets, mirroring and output buckets are supported by the engine and the trainer. Not done: threat inputs,
multi-layer heads, pairwise activations.

## 8. Reproducibility weaknesses

Results named commits by hand, networks had no provenance and training data did not say which engine made it.
**Fixed:** the commit is in the binary and in every shard; every run stores hashes of engines, networks, book and
settings; networks have a registry with the evidence for each promotion.

## 9. What a cloud machine can and cannot check

The cloud machine has 4 x86 cores and no GPU. It can run all correctness tests, the ARM code under emulation, small
networks, and short time control matches of a few thousand games. It cannot measure speed on Apple Silicon, large
networks, long time control tests or a rating against many engines. Those are in
[LOCAL_RUN_QUEUE.md](../LOCAL_RUN_QUEUE.md), marked pending until results come back.
