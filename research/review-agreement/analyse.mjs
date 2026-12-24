// Reviews the games in games.json with one engine, using the review's own files.
//
//   node analyse.mjs endgame <folder> [part/parts]
//   node analyse.mjs stockfish <folder> [part/parts] <binary> <nodes>
//
// Writes one file per game to <folder>, and skips games already there.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { Game, START_FEN, moveToUci } from '../../gui/static/chess.js';
import { classify, toCp } from '../../gui/static/classify.js';

globalThis.document = { addEventListener() {}, getElementById() {} }; // ui.js expects a page
const { openingsOf } = await import('../../gui/static/ui.js');

const MATED = -100000;
const BEST_MS = 1000, PROBE_MS = 400; // the review's "Standard" speed

function parse(line) {
  const score = line.match(/ score (cp|mate) (-?\d+)/);
  return { score: { type: score[1], value: Number(score[2]) }, pv: line.split(' pv ')[1].trim().split(/\s+/) };
}
const usable = (l) => /^info .* score .* pv /.test(l) && !/(lower|upper)bound/.test(l);

async function endgame() {
  const dir = new URL('../../gui/static/engine/', import.meta.url);
  const load = createRequire(import.meta.url)(new URL('endgame.js', dir).pathname);
  let last;
  const M = await load({ wasmBinary: readFileSync(new URL('endgame.wasm', dir)), print: (l) => { if (/^info .* pv /.test(l)) last = parse(l); }, printErr: () => {} });
  M.ccall('eg_init', null, ['number'], [32]);
  M.ccall('eg_set_multipv', null, ['number'], [1]);
  const go = M.cwrap('eg_search', 'string', ['string', 'string', 'number', 'number', 'string']);
  return {
    newGame: () => M.ccall('eg_new_game', null, [], []),
    search(moves, legal, exclude = '') {
      last = null;
      const best = go(START_FEN, moves.join(' '), 0, exclude ? PROBE_MS : BEST_MS, exclude);
      return { best, ...last };
    },
    quit() {},
  };
}

function stockfish(binary, nodes) {
  const p = spawn(binary, { stdio: ['pipe', 'pipe', 'inherit'] });
  let last, resolve;
  createInterface({ input: p.stdout }).on('line', (l) => {
    if (usable(l)) last = parse(l);
    else if (/^(bestmove|readyok)/.test(l)) resolve({ best: l.split(' ')[1], ...last });
  });
  const ask = (text) => new Promise((r) => { last = null; resolve = r; p.stdin.write(`${text}\n`); });
  p.stdin.write('setoption name Threads value 1\nsetoption name Hash value 128\n');
  return {
    newGame: () => ask('ucinewgame\nisready'),
    search(moves, legal, exclude = '') {
      const only = exclude ? ` searchmoves ${legal.filter((m) => m !== exclude).join(' ')}` : '';
      return ask(`position startpos moves ${moves.join(' ')}\ngo nodes ${exclude ? Math.round(nodes * 0.4) : nodes}${only}`);
    },
    quit: () => p.stdin.end('quit\n'),
  };
}

// The same steps as analyze() in gui/static/review.js.
export async function review(engine, uci) {
  const game = new Game(START_FEN);
  for (const m of uci) if (!game.play(m)) throw new Error(`illegal move ${m}`);
  const { book } = openingsOf(game);
  const evals = [], probes = [];
  const st = game.status();
  if (st.over) evals[uci.length] = { cp: st.reason === 'checkmate' ? MATED : 0, best: '', pv: [] };
  await engine.newGame();
  for (let i = 0; i < game.positions.length; i++) {
    const legal = game.positions[i].legalMoves().map(moveToUci);
    const before = uci.slice(0, i);
    if (!evals[i]) {
      const r = await engine.search(before, legal);
      if (!r.score || !legal.includes(r.best)) throw new Error(`no answer after ${before.join(' ')}`);
      evals[i] = { cp: toCp(r.score), best: r.best, pv: r.pv.slice(0, 12) };
    }
    if (i < uci.length && !book[i] && uci[i] === evals[i].best && legal.length > 1) {
      const r = await engine.search(before, legal, evals[i].best);
      if (!r.score) throw new Error(`no second search after ${before.join(' ')}`);
      probes[i] = toCp(r.score);
    }
  }
  return game.moves.map((m, i) => {
    const c = classify(game, evals, probes, i, book);
    const e = evals[i];
    return { move: m.san, fen: game.positions[i].fen(), label: c.cls, best: c.bestSan || c.best, bestUci: e.best, cp: e.cp, after: -evals[i + 1].cp, uci: uci[i] };
  });
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const [, , who, folder, part = '0/1', binary, nodes] = process.argv;
  const [k, n] = part.split('/').map(Number);
  const engine = who === 'endgame' ? await endgame() : stockfish(binary, Number(nodes));
  const { games } = JSON.parse(readFileSync(new URL('games.json', import.meta.url)));
  mkdirSync(folder, { recursive: true });
  for (let i = k; i < games.length; i += n) {
    const file = `${folder}/${String(i).padStart(3, '0')}.json`;
    if (existsSync(file)) continue;
    const moves = await review(engine, games[i].moves.split(' '));
    writeFileSync(`${file}.tmp`, JSON.stringify(moves));
    renameSync(`${file}.tmp`, file);
  }
  engine.quit();
}
