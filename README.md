# Endgame

A UCI chess engine written from scratch in C++20, with a selective multithreaded search and support for a neural evaluation trained only on its own games. It runs in any UCI chess GUI (Cute Chess, Arena, Banksia, En Croissant, ...) and supports standard chess and Chess960.

**Current release: 1.0.** Download a binary from [Releases](https://github.com/Krishiv-Vaid/endgame/releases) or build it yourself (below).

## Play in your browser

**[krishiv-vaid.github.io/endgame](https://krishiv-vaid.github.io/endgame/)**: open the link on a computer or phone and play. Nothing to install. The page's **Review extension** button downloads the browser extension (below). On a phone, "Add to Home Screen" makes it open like an app.

The engine runs inside the page: the same C++ search, compiled to WebAssembly (`gui/wasm/build.sh`) and run in a Web Worker. The Pages workflow rebuilds and republishes it on every push to `main`.

- Play White, Black or a random colour at one of eight levels, from Beginner (one ply, with deliberate mistakes) to Maximum (three seconds per move at full strength). You can also start from any FEN.
- Tap or drag to move; legal moves are marked, with a promotion picker and check / last-move highlights.
- Move list with review, captured material, an optional evaluation bar with the engine's line, hint, take back, flip, draw offer, resign, PGN / FEN export.
- Checkmate, stalemate, repetition, the fifty-move rule and insufficient material are detected. A game in progress survives a reload.
- Settings: four board themes, evaluation bar on/off, legal-move markers on/off. The board is silent.

Keyboard: `←` `→` step through moves, `Home` / `End`, `F` flip, `H` hint, `U` take back, `N` new game.

**Running it locally.** `gui/play.sh` builds the native engine on first run and serves the board at `http://localhost:8080` (`python3 gui/server.py` if it is already built; `--engine`, `--port`, `--hash`). Without the WebAssembly build, the page uses the native engine through that server; after `gui/wasm/build.sh` (needs Emscripten) it uses WebAssembly, and any static file server for `gui/static` works.

The page itself only checks the rules (`gui/static/chess.js`, tested against the engine's perft suite with `node gui/tests/perft.mjs`); every engine move comes from Endgame.

## Review your games (browser extension)

A Chrome / Edge / Firefox extension that reviews your **finished** Lichess and Chess.com games with Endgame at full strength (level 8, Maximum: 3 seconds per position). It labels every move for both players the way Chess.com's Game Review does, gives each player an accuracy score, shows an evaluation bar, and draws the best move wherever you went wrong.

| Label | Meaning |
|---|---|
| Brilliant `!!` | A good sacrifice: the engine's line gives up at least a minor piece or the exchange, you weren't already completely winning, and you aren't worse afterwards |
| Great `!` | The engine's move, and every other move would have lost at least 20% of your winning chance (plain recaptures don't count) |
| Best `★` | The move level 8 would have played |
| Excellent `✓` / Good `○` | A different move that loses less than 2% / 5% of your winning chance |
| Inaccuracy `?!` / Mistake `?` / Blunder `??` | Loses 5–10% / 10–20% / 20% or more |
| Miss `✕` | Your opponent's last move gave you a chance worth 10% or more, and your move gave it back |
| Book | An opening move: every position so far is in the opening book |
| Forced `□` | The only legal move |

Winning chance uses the same win-probability curve as Lichess, and accuracy uses Lichess's accuracy formula (book moves are left out). The opening book is every position in the [Lichess opening list](https://github.com/lichess-org/chess-openings) (CC0): about 8,000 positions under 3,200 opening names, matched by position, so transpositions count. The page names the opening, and stepping through moves plays a soft wooden click (switch it off under the board). `node extension/tools/build-book.mjs <folder>` rebuilds `extension/src/book.js` from that list's `a.tsv` – `e.tsv`. To find "Great" moves, the engine also searches each position once more with its best move left out (`SearchLimits::exclude`), for a second. A 40-move game takes about four to five minutes to analyse. The result is saved, so opening the game again is instant.

**How strong is level 8?** It hasn't been measured. An earlier build measured 2045 ± 26 on the CCRL Blitz scale at 10 seconds + 0.1 seconds per game. Since then, 1.0 has gained about 225 Elo in self-play tests, which usually overstates the gain against other engines. Level 8 also thinks for much longer, 3 seconds per position, but runs as WebAssembly, which is slower than the native build. A rough estimate is **about 2350 on the CCRL scale (likely 2200–2500)**. CCRL is a scale for engines and doesn't convert directly to Chess.com or Lichess ratings.

**Install.** Download [endgame-extension.zip](https://krishiv-vaid.github.io/endgame/endgame-extension.zip) and unzip it.
- Chrome / Edge: open `chrome://extensions`, turn on Developer mode, click *Load unpacked* and pick the unzipped folder.
- Firefox: open `about:debugging#/runtime/this-firefox`, click *Load Temporary Add-on* and pick `manifest.json` in the folder. Firefox removes it again on restart.

**Use.** Open a finished game on Lichess or Chess.com and click the extension's icon, then *Review this game*. You can also paste a PGN. To review Chess.com games, enter your Chess.com username in the popup.

**Finished games only.** The extension doesn't run on the game page. It reads the tab's address only when you click its icon. Lichess games must report a finished status. Chess.com games are looked up in your public archive, which only lists games that have ended. A pasted PGN must have a result. Games in progress are refused. The engine runs inside the extension as WebAssembly, so nothing is sent anywhere except the request that loads the game.

**Building it.** `extension/build.sh` builds the WebAssembly engine if needed (Emscripten) and assembles `extension/dist/endgame-extension/` (load this unpacked) plus the zip. The Pages workflow publishes the zip. Tests: `node extension/tests/games.mjs` and `node extension/tests/classify.mjs`.

## Strength

- **v1.0** has no rating of its own. The build before it measured 2045 ± 26 on the CCRL Blitz scale.
- **2.0 (in development)** won its formal test against v1.0 at 8+0.08 with 77 wins, 1 draw and no losses
  ([record](experiments/results/search-2.0-stc.json)). That shows it is much stronger, but a result this one-sided can't
  be turned into a rating. It has not been rated against other engines yet.
- No network has been trained and accepted yet, so the hand-written evaluation is the default.

See [docs/rating-history.md](docs/rating-history.md).

## Features

**Board and move generation**
- Bitboards plus a mailbox, incremental hash keys, magic bitboards (PEXT in the `bmi2` build), Chess960
- Fully legal move generation, verified with perft on 126 standard and 960 Chess960 positions, millions of fuzzed
  make/unmake round-trips, and random games compared with python-chess

**Search** ([docs/search.md](docs/search.md))
- Principal variation search with aspiration windows, quiescence search and a lock-free hash table
- Null move with verification, late move reductions, futility, history, SEE and late move pruning, razoring, ProbCut,
  singular extensions and multi-cut
- Move ordering learned during the search: main, capture, continuation and counter-move history; correction history for
  the evaluation
- Multithreaded (Lazy SMP), MultiPV, pondering
- Every technique is a switch, so its value can be [measured](research/ablation/README.md)

**Evaluation** ([docs/nnue.md](docs/nnue.md))
- Support for an efficiently updatable neural network with vector code for AVX-512, AVX2, SSE2, NEON and WebAssembly
- Networks are trained only on the engine's own games ([docs/training.md](docs/training.md)), with king buckets, mirroring and output
  buckets as options
- A hand-written evaluation tuned on self-play games, used as generation 0 and with `EvalFile hce`

**Lab** (`python3 tools/endgame.py`)
- One resumable command line for self-play, training, matches, sequential tests, gauntlets and tuning
- Results count only if the games were sound and two independent calculations agree
- Every result names the exact engine, network, book, seed and machine

## UCI options

| Option | Default | Description |
|---|---|---|
| `Hash` | 16 | Hash table size in MB (1 – 65536) |
| `Threads` | 1 | Search threads (1 – 256) |
| `Move Overhead` | 10 | Milliseconds reserved per move for communication delays |
| `Ponder` | false | Accepted; the GUI controls pondering with `go ponder` / `ponderhit` |
| `MultiPV` | 1 | Number of best lines to show |
| `Clear Hash` | | Empties the hash table and the learned tables |
| `UCI_Chess960` | false | Chess960 castling notation (king takes rook) |
| `UCI_ShowWDL` | false | Adds win/draw/loss chances to the score ([how they were fitted](research/win-probability/README.md)) |
| `EvalFile` | `hce` | A network file, `<builtin>` (the network compiled in, if there is one), or `hce` for the hand-written evaluation |

`endgame --tune` also lists every search switch and constant.

## Extra commands

| Command | What it does |
|---|---|
| `bench [depth]` | Searches 50 fixed positions; prints `<nodes> nodes <nps> nps`. The node count identifies the search. |
| `perft <depth>` / `divide <depth>` | Leaf-node count for the current position (divide: per move) |
| `d` | Prints the board, FEN, key and checkers |
| `eval` | Static evaluation of the current position |
| `datagen ...`, `shardinfo <files>` | Self-play training data, and checking it (see [docs/training.md](docs/training.md)) |
| `version` | Commit, vector code and evaluation in use |

From the command line, `endgame bench` runs one command and exits.

## Downloads

Pick the newest one your CPU supports:

| File | CPUs |
|---|---|
| `endgame-1.0-macos-arm64` | Apple Silicon Macs (M1 and later) |
| `endgame-1.0-linux-x86-64-avx512` / `windows-x86-64-avx512` | x86-64 with AVX-512 (e.g. Intel Ice Lake and later, AMD Zen 4 and later) |
| `endgame-1.0-linux-x86-64-avx2` / `windows-x86-64-avx2` | x86-64 with AVX2 and BMI1/2 (most CPUs since 2013–2015) |
| `endgame-1.0-linux-x86-64-v2` / `windows-x86-64-v2` | Any x86-64 CPU with SSE4.2 and POPCNT |

Linux and Windows binaries are statically linked. Each file has a `.sha256` next to it. On macOS, the first run may need `xattr -d com.apple.quarantine endgame-1.0-macos-arm64`, because the binary is not notarised.

## Building

Requires CMake ≥ 3.20, Ninja and a C++20 compiler (Apple Clang, LLVM Clang or GCC).

```sh
cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build
./build/endgame bench
```

`-DENDGAME_ARCH=` selects the target: `native` (default, `-mcpu=native` / `-march=native`), `armv8-neon`, `x86-64-v2`, `avx2`, `bmi2` (avx2 + PEXT sliders) or `avx512`. Other options: `ENDGAME_SANITIZE=ON` (ASan/UBSan), `ENDGAME_LTO` (on by default), `ENDGAME_PGO=generate|use`, `ENDGAME_STATIC=ON`.

## Testing and experiments

```sh
python3 tools/endgame.py doctor            # what is installed
python3 tools/endgame.py setup             # fastchess and opening books (--train adds PyTorch)
python3 tools/endgame.py test              # every test
python3 tools/endgame.py sprt HEAD v1.0 --id my-test --profile quick
python3 tools/endgame.py --help
```

`ctest --test-dir build` runs the engine tests alone. How strength is measured, and when a match doesn't count, is
described in [docs/testing.md](docs/testing.md). Runs waiting for a bigger machine are in
[LOCAL_RUN_QUEUE.md](LOCAL_RUN_QUEUE.md). CI builds and tests on Linux (GCC, Clang, sanitizers), Windows and macOS.

`tools/puzzles.py` extracts tactical puzzles with a single solution from finished games.

## Documentation

[Architecture](docs/architecture.md) · [Search](docs/search.md) · [Network](docs/nnue.md) · [Training](docs/training.md) ·
[Testing](docs/testing.md) · [Rating history](docs/rating-history.md) · [Research](research/README.md) ·
[Audit before 2.0](docs/audit-2.0.md) · [Progress log](PROGRESS.md) · [Changelog](CHANGELOG.md) ·
[Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

## Roadmap

- Larger networks trained on games of the current network; tuned search constants
- A rating against engines on the CCRL list
- Endgame tablebases (Syzygy). Not supported yet, and no option pretends otherwise.
- Profile-guided release builds

## Use of AI

This project is written by Krishiv Vaid with the help of an AI coding assistant (Claude Code), which wrote much of the code,
tests and documentation under the author's direction. Every claim about strength rests on games recorded in this
repository, not on the assistant's word.

## Acknowledgements

- The [Chess Programming Wiki](https://www.chessprogramming.org), for decades of documented ideas
- [fastchess](https://github.com/Disservin/fastchess), for matches and SPRTs
- [doctest](https://github.com/doctest/doctest) (MIT), the unit test framework
- [official-stockfish/books](https://github.com/official-stockfish/books), for the opening suites (UHO_Lichess_4852_v1, 8moves_v3)
- [CCRL](https://computerchess.org.uk/ccrl/404/), for the published ratings used as gauntlet anchors, and [Stash](https://github.com/mhouppin/stash-bot), the reference engine family used in gauntlets
- The perft test suites: the classic perftsuite originally distributed with ROCE, and the common 960-position Chess960 set

The engine's search and evaluation follow published ideas; [docs/search.md](docs/search.md) and [docs/nnue.md](docs/nnue.md) name them. All engine code is original. No code, evaluation weights or training data come from other engines.

## License

MIT, see [LICENSE](LICENSE).
