# The board

[krishiv-vaid.github.io/endgame](https://krishiv-vaid.github.io/endgame/) runs the engine inside the page: the same C++
search, compiled to WebAssembly and run in a Web Worker. Nothing is installed and no game leaves your device. On a phone,
"Add to Home Screen" makes it open like an app.

## What it does

- **Play** at one of eight levels, from Beginner (deliberate mistakes) to Maximum (full strength, three seconds a move),
  from the start or from any FEN. Hint, take back, draw offer, resign. A game in progress survives a reload.
  Measured strength of each level: [research/levels](../research/levels/README.md).
- **Analysis**: move both sides freely or load a FEN or PGN. The three best lines update live, and any position can be
  played on against the engine.
- **Review** of a finished game: see [review.md](review.md).
- **Settings**: legal moves for the selected piece, for all pieces at once, or off; eight boards; four piece sets;
  coordinates, animation speed, sounds, last-move highlight, evaluation bar (analysis and review only), automatic queen, resign confirmation.

Tap or drag to move. A right-click while holding a piece puts it back. Right-click and drag draws an arrow, a right-click circles a square (`Shift` red, `Alt` blue).

| Key | |
|---|---|
| `←` `→` | step through the moves |
| `Home` `End` | first and last move |
| `F` | flip the board |
| `H` `U` `N` | hint, take back, new game |
| `K` | next key moment, in a review |

## Running it locally

`gui/play.sh` builds the native engine on first use and opens the board at `http://localhost:8080`. If the engine is
already built, `python3 gui/server.py` is enough (`--engine`, `--port`, `--hash`).

`gui/wasm/build.sh` (needs [Emscripten](https://emscripten.org)) builds the WebAssembly engine. After that any static file
server for `gui/static` works. The live analysis lines need this build; the local server only returns the finished search.

## How it is built

Plain JavaScript modules without dependencies or a build step.

| File | Role |
|---|---|
| `board.js` | the board: drawing, animation, input. Used by every page |
| `app.js` | playing and analysis |
| `review.js`, `classify.js`, `games.js` | game review |
| `chess.js` | the rules, tested with the engine's perft suite |
| `engine.js`, `engine-worker.js` | talking to the engine |
| `settings.js`, `ui.js`, `pieces.js`, `sound.js` | settings, helpers, piece artwork, synthesised sounds |

The page checks rules only; every engine move comes from Endgame. The piece artwork, icons and sounds were made for this
project. `node gui/tests/perft.mjs` tests the rules, `node gui/tests/ui.cjs` drives the pages and the extension in a real
browser. The site is rebuilt on every push to `main`.
