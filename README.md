<div align="center">

<img src="gui/static/icon.svg" width="84" alt="">

# Endgame

**A chess engine written from scratch in C++20, with a board to play it on and a game review that runs in your browser.**

[**Play it now**](https://krishiv-vaid.github.io/endgame/) · [Review a game](https://krishiv-vaid.github.io/endgame/review.html) · [Download](https://github.com/Krishiv-Vaid/endgame/releases) · [Documentation](#documentation)

[![CI](https://github.com/Krishiv-Vaid/endgame/actions/workflows/ci.yml/badge.svg)](https://github.com/Krishiv-Vaid/endgame/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-6b9f4a)](LICENSE)

<img src="docs/images/analysis.png" width="820" alt="The analysis board with the engine's three best lines">

</div>

## How strong is it?

The development version of 2.0 is rated about **3148 ± 42** on the CCRL Blitz scale, measured over 300 games against engines
with published ratings. It beat version 1.0 by 77 wins to 0, with 1 draw.

That was before its first neural network, which has since beaten the hand-written evaluation 331–171 with 200 draws
(+81 ± 20 Elo between the two versions). Gains against itself don't carry over in full to other opponents, so the rating
will be measured again.

| Opponent | CCRL Blitz | Wins | Draws | Losses |
|---|---|---|---|---|
| Stash 25 | 2932 | 35 | 13 | 2 |
| Weiss 1.2 | 3055 | 22 | 19 | 9 |
| Stash 28 | 3082 | 20 | 18 | 12 |
| Stash 30 | 3153 | 18 | 24 | 8 |
| Weiss 1.4 | 3254 | 6 | 13 | 31 |
| Stash 33 | 3273 | 7 | 14 | 29 |

This is the project's own measurement at 10 seconds plus 0.1 per move, not an official CCRL rating, and engine ratings don't
convert to Chess.com or Lichess ratings. [All measurements](docs/rating-history.md)

## Play it

Open **[krishiv-vaid.github.io/endgame](https://krishiv-vaid.github.io/endgame/)** on a computer or phone. There is nothing
to install: the engine is compiled to WebAssembly and runs inside the page.

- **Play** at eight levels, from a beginner that blunders to full strength.
- **Analyse** any position or game, with the three best lines updating live.
- **Make it yours:** show the legal moves of one piece or of all of them, and choose boards, pieces, sounds and animation.

[More about the board](docs/board.md)

## Review your games

<img src="docs/images/review.png" width="820" alt="A game review: labelled moves, accuracy and the evaluation graph">

Every move gets a label from Brilliant to Blunder, with accuracy scores, an evaluation graph and the better move where one
was missed. Use it [on the website](https://krishiv-vaid.github.io/endgame/review.html), or install the
[browser extension](docs/review.md) to review a Lichess or Chess.com game with one click. It only accepts finished games.

## Use the engine

Endgame speaks UCI, so it works in Cute Chess, En Croissant, Arena, Banksia and other chess programs.
[Release 1.0](https://github.com/Krishiv-Vaid/endgame/releases) has binaries for Windows, macOS and Linux. The much stronger
2.0 is in development; build it with CMake, Ninja and a C++20 compiler:

```sh
cmake -S . -B build -G Ninja -DCMAKE_BUILD_TYPE=Release
cmake --build build
./build/endgame bench
```

[Options, commands and build settings](docs/usage.md)

## Under the hood

- **Moves:** Bitboards with magic attacks, fully legal generation, Chess960. Checked with perft on 1,086 positions and against python-chess.
- **Search:** Principal variation search on any number of threads, with null move, late move reductions, singular extensions, ProbCut and learned move ordering. Every technique has a switch, so its value can be measured. [Details](docs/search.md)
- **Evaluation:** A small neural network (NNUE) trained only on 100,000 of the engine's own games, with code for AVX-512, AVX2, SSE2, NEON and WebAssembly. The hand-written evaluation that taught it is still available. [Details](docs/nnue.md)
- **Lab:** One resumable command line for self-play, training, matches and tuning. Each result names its engines, book, seed and machine. [Details](docs/testing.md)

```sh
python3 tools/endgame.py setup   # match runner and opening books
python3 tools/endgame.py test    # every test
python3 tools/endgame.py sprt HEAD v1.0 --id my-test --profile quick
```

## Documentation

| Using it | How it works | Progress |
|---|---|---|
| [The board](docs/board.md) | [Architecture](docs/architecture.md) | [Rating history](docs/rating-history.md) |
| [Game review](docs/review.md) | [Search](docs/search.md) | [Changelog](CHANGELOG.md) |
| [The engine](docs/usage.md) | [Neural network](docs/nnue.md) | [Progress log](PROGRESS.md) |
| [On Lichess](docs/lichess-bot.md) | [Training](docs/training.md) | [Research](research/README.md) |
| [Contributing](CONTRIBUTING.md), [security](SECURITY.md) | [Testing](docs/testing.md) | [Runs waiting for a bigger machine](LOCAL_RUN_QUEUE.md) |

## Next

- A new rating with the network, then a second network from its own games
- Tune the search constants, which are still first guesses
- Endgame tablebases (Syzygy) and profile-guided releases
- Release 2.0

## Credits

Written by **Krishiv Vaid**.

All engine code is original, and no code, weights or training data come from other engines. The ideas are published ones,
named in [search.md](docs/search.md) and [nnue.md](docs/nnue.md). With thanks to the
[Chess Programming Wiki](https://www.chessprogramming.org), [fastchess](https://github.com/Disservin/fastchess) for running
matches, [doctest](https://github.com/doctest/doctest), the
[Stockfish opening books](https://github.com/official-stockfish/books), the
[Lichess opening list](https://github.com/lichess-org/chess-openings), [CCRL](https://computerchess.org.uk/ccrl/404/) for its
ratings, and [Stash](https://github.com/mhouppin/stash-bot) and [Weiss](https://github.com/TerjeKir/weiss) as opponents.

[MIT license](LICENSE)
