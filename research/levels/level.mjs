// A level of the website as a UCI engine: node level.mjs <1-8>
//
// Uses the website's own files (WebAssembly engine, levels, rules) and makes the
// move the way engineTurn() in gui/static/app.js does, including the random
// moves. The clock the match runner sends is ignored, as on the website.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { LEVELS } from '../../gui/static/levels.js';
import { Game, START_FEN, moveToUci } from '../../gui/static/chess.js';

const number = Number(process.argv[2]);
const level = LEVELS[number - 1];
if (!level) throw new Error('usage: node level.mjs <1-8>');

const dir = new URL('../../gui/static/engine/', import.meta.url);
const load = createRequire(import.meta.url)(new URL('endgame.js', dir).pathname);
const say = (s) => process.stdout.write(`${s}\n`);
const M = await load({ wasmBinary: readFileSync(new URL('endgame.wasm', dir)), print: (l) => { if (/^info .* pv /.test(l)) say(l); }, printErr: () => {} });
M.ccall('eg_init', null, ['number'], [32]);
M.ccall('eg_set_multipv', null, ['number'], [1]);
const search = M.cwrap('eg_search', 'string', ['string', 'string', 'number', 'number', 'string']);

let fen = START_FEN, moves = [];
for await (const line of createInterface({ input: process.stdin })) {
  const t = line.trim().split(/\s+/);
  if (t[0] === 'uci') say(`id name level-${number}\nid author Krishiv Vaid\nuciok`);
  else if (t[0] === 'isready') say('readyok');
  else if (t[0] === 'ucinewgame') M.ccall('eg_new_game', null, [], []);
  else if (t[0] === 'position') {
    const m = t.indexOf('moves');
    const end = m < 0 ? t.length : m;
    fen = t[1] === 'startpos' ? START_FEN : t.slice(2, end).join(' ');
    moves = m < 0 ? [] : t.slice(m + 1);
  } else if (t[0] === 'go') {
    const game = new Game(fen);
    for (const m of moves) game.play(m);
    const legal = game.pos.legalMoves();
    let uci = search(game.startFen, moves.join(' '), level.depth || 0, level.movetime || 0, '');
    if (level.random && Math.random() < level.random) uci = moveToUci(legal[Math.floor(Math.random() * legal.length)]);
    if (!game.pos.legalMoves().some((m) => moveToUci(m) === uci)) uci = moveToUci(legal[0]);
    say(`bestmove ${uci}`);
  } else if (t[0] === 'quit') process.exit(0);
}
