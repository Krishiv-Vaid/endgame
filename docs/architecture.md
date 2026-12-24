# Architecture

| Part | Files | Role |
|---|---|---|
| Board | `bitboard`, `attacks`, `position`, `movegen`, `perft` | bitboards plus mailbox, magic attacks, fully legal move generation, Chess960 |
| Search | `search`, `movepick`, `history.h`, `params`, `tt`, `timeman`, `threads` | see [search.md](search.md) |
| Evaluation | `nnue/`, `eval_hce`, `hce_params.inc` | network ([nnue.md](nnue.md)); hand-written evaluation as fallback and generation 0 |
| Data | `datagen`, `packed` | self-play and its file format ([training.md](training.md)) |
| Interface | `uci`, `bench`, `version` | UCI protocol, benchmark, build identity |
| Browser | `gui/`, `extension/` | board ([board.md](board.md)) and game review ([review.md](review.md)) on the WebAssembly build |
| Lab | `tools/endgame.py`, `tools/lab/`, `tools/trainer/` | builds, data, training, matches, records |

## Threads

The UCI thread reads commands and never searches. `go` starts one controlling search thread (16 MB stack), which starts
the helpers and collects their votes. Commands that change shared state (`position`, `setoption`, `ucinewgame`) stop the
search first. All output goes through one locked function.

Shared between search threads: the hash table (atomic words, validated entries), stop flags, node counters (each written
by one thread). Everything else, the position, histories and accumulators, belongs to one worker.

## Dependencies

The engine needs only the C++20 standard library. Tests use doctest (vendored). The lab needs Python and downloads
fastchess and opening books; training needs PyTorch and NumPy. No other chess engine is used by the engine, its training
data or its training. Rated engines appear only as opponents in gauntlets.

## Reproducibility

One binary with one thread and a node or depth limit is deterministic; `bench` prints the node count that identifies the
search, equal on every platform. The binary knows its commit (`endgame version`). Every run of the lab stores the
SHA-256 of each engine, network and book, the settings, the machine and the seed.
