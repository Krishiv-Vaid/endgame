// Checks game-page detection, PGN reading and the finished-games-only rule.
//   extension/build.sh && node extension/tests/games.mjs
import assert from 'node:assert/strict';
import { gameFromUrl, parsePgn, fromPgn, NotFinished } from '../dist/endgame-extension/games.js';

const urls = [
  ['https://lichess.org/abcdEFGH', { site: 'lichess', id: 'abcdEFGH' }],
  ['https://lichess.org/abcdEFGHwxyz', { site: 'lichess', id: 'abcdEFGH' }],
  ['https://lichess.org/abcdEFGH/black#12', { site: 'lichess', id: 'abcdEFGH' }],
  ['https://lichess.org/training', null],
  ['https://lichess.org/@/someone', null],
  ['https://www.chess.com/game/live/123456789', { site: 'chesscom', id: '123456789' }],
  ['https://www.chess.com/game/daily/987654', { site: 'chesscom', id: '987654' }],
  ['https://www.chess.com/live/game/123456789', { site: 'chesscom', id: '123456789' }],
  ['https://www.chess.com/analysis/game/live/123456789?tab=review', { site: 'chesscom', id: '123456789' }],
  ['https://www.chess.com/play/online', null],
  ['https://example.com/game/live/1', null],
];
for (const [u, want] of urls) assert.deepEqual(gameFromUrl(u), want, u);

const pgn = `[Event "Live Chess"]
[White "alice"]
[Black "bob"]
[Result "1-0"]

1. e4 {[%clk 0:02:59]} 1... e5 2. Bc4 Nc6 (2... Nf6 3. d3) 3. Qh5 Nf6?? $4 4. Qxf7# 1-0`;
const p = parsePgn(pgn);
assert.deepEqual(p.sans, ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6??', 'Qxf7#']);
const g = fromPgn(pgn);
assert.equal(g.game.moves.length, 7);
assert.equal(g.game.status().reason, 'checkmate');
assert.equal(g.white, 'alice');

// Castling, promotion without '=', zero-castling.
const promo = fromPgn(`[Result "1/2-1/2"]
[FEN "8/P6k/8/8/8/8/6K1/8 w - - 0 1"]
[SetUp "1"]
1. a8Q Kg6 1/2-1/2`);
assert.equal(promo.game.moves[0].uci, 'a7a8q');
const castle = fromPgn('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. 0-0 Nf6 1/2-1/2');
assert.equal(castle.game.moves[6].san, 'O-O');

// Unfinished games are refused.
assert.throws(() => fromPgn('[Result "*"]\n1. e4 e5 *'), NotFinished);
assert.throws(() => fromPgn('1. e4 e5'), NotFinished);
assert.throws(() => fromPgn('1. e4 e9 1-0'), /Could not read move 2/);
console.log('extension games: ok');

// Opening book.
const { bookLookup } = await import('../dist/endgame-extension/book.js');
const sic = fromPgn('1. e4 c5 2. Nf3 d6 3. d4 cxd4 4. Nxd4 Nf6 5. Nc3 a6 6. Qd2 Qc7 1-0').game;
assert.equal(bookLookup(sic.positions[1]), 'King\'s Pawn Game');
assert.equal(bookLookup(sic.positions[10]), 'Sicilian Defense: Najdorf Variation');
assert.equal(bookLookup(sic.positions[12]), undefined);
// Transposition: 1. Nf3 d5 2. d4 reaches a Queen's Pawn position by another order.
assert.notEqual(bookLookup(fromPgn('1. Nf3 d5 2. d4 1-0').game.positions[3]), undefined);
console.log('extension book: ok');
