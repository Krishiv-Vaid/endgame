# Game review

The review replays a finished game, searches every position and labels every move of both players. It gives an accuracy
score, draws the evaluation through the game, and shows the better move wherever one was missed. It is available on the
[website](https://krishiv-vaid.github.io/endgame/review.html) and as a browser extension for Chrome, Edge and Firefox.

## Installing the extension

The [download page](https://krishiv-vaid.github.io/endgame/download.html) has the extension and the steps. In short: download
[endgame-extension.zip](https://krishiv-vaid.github.io/endgame/endgame-extension.zip) and unzip it.

- **Chrome, Edge:** open `chrome://extensions`, turn on Developer mode, click *Load unpacked* and pick the folder.
- **Firefox:** open `about:debugging#/runtime/this-firefox`, click *Load Temporary Add-on* and pick `manifest.json` in the
  folder. Firefox removes it again when it restarts.

Then open a finished game on Lichess or Chess.com, click the extension's icon and choose *Review this game*. Chess.com
games need your username once, because they are looked up in your public archive. A link or a PGN can be pasted too.

## Finished games only

The extension does not run on the game page, and reads the tab's address only when you click its icon. Games in progress
are refused: a Lichess game must report a finished status, a Chess.com game must be in the public archive of finished
games, and a PGN must have a result. The engine runs inside the extension. The only request it makes is the one that
loads the game.

## The labels

| Label | Meaning |
|---|---|
| Brilliant `!!` | A good sacrifice: the engine's line gives up at least a minor piece or the exchange, you weren't already completely winning, and you aren't worse afterwards |
| Great `!` | The engine's move, and every other move would have lost at least 20% of your winning chance (plain recaptures don't count) |
| Best `★` | The engine's choice |
| Excellent `✓` / Good `○` | A different move that loses less than 2% / 5% of your winning chance |
| Inaccuracy `?!` / Mistake `?` / Blunder `??` | Loses 5–10% / 10–20% / 20% or more |
| Miss `✕` | Your opponent's last move gave you a chance worth 10% or more, and your move gave it back |
| Book | An opening move: every position so far is in the opening book, and it doesn't lose 10% or more |
| Forced `□` | The only legal move |

**Winning chance** uses the curve Lichess fitted to human games, and **accuracy** uses Lichess's formula, with book moves
left out. The bands follow the ones Chess.com has published for its expected-points model.

**Opening book:** every position in the [Lichess opening list](https://github.com/lichess-org/chess-openings) (CC0), about
8,000 positions under 3,200 names. Positions are matched, so transpositions count.
`node extension/tools/build-book.mjs <folder>` rebuilds it from that list's `a.tsv` to `e.tsv`.

**"Great" moves** need a second search with the best move left out, to see whether anything else held.

| Depth | Per position | A 40-move game |
|---|---|---|
| Fast | 0.3 s | about half a minute |
| Standard | 1 s | about a minute and a half |
| Deep | 3 s | four to five minutes |

The result is saved, so opening the game again is instant. The engine sees more on Deep; a label can change between depths.

**How far to trust it:** on 100 human games, Stockfish applying the same rules gave the same label to 58% of the moves, and
agreed on whether the move was good for 89%. Endgames are the weakest part.
[Details and the 20 worst disagreements](../research/review-agreement/README.md)

## Building it

`extension/build.sh` builds the WebAssembly engine if it is missing (needs Emscripten) and writes
`extension/dist/endgame-extension/`, to be loaded unpacked, and the zip. Tests: `node extension/tests/games.mjs`,
`node extension/tests/classify.mjs` and `node gui/tests/ui.cjs`.
