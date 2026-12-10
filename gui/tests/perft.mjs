// Checks the GUI's move generator against the engine's perft suite.
//   node gui/tests/perft.mjs [max-nodes-per-entry]
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Position, Game } from '../static/chess.js';

const maxNodes = Number(process.argv[2] || 300000);
const epd = fileURLToPath(new URL('../../tests/perft/standard.epd', import.meta.url));

function perft(pos, depth) {
  const moves = pos.legalMoves();
  if (depth === 1) return moves.length;
  let n = 0;
  for (const m of moves) {
    const next = pos.clone();
    next.applyRaw(m);
    n += perft(next, depth - 1);
  }
  return n;
}

let passed = 0;
let failed = 0;
for (const line of readFileSync(epd, 'utf8').trim().split('\n')) {
  const [fen, ...depths] = line.split(';');
  for (const d of depths) {
    const [key, value] = d.trim().split(/\s+/);
    const expected = Number(value);
    if (expected > maxNodes) continue;
    const got = perft(new Position(fen.trim()), Number(key.slice(1)));
    if (got === expected) passed++;
    else {
      failed++;
      console.log(`FAIL ${fen.trim()} ${key}: got ${got}, expected ${expected}`);
    }
  }
}

// SAN and game-end detection.
const check = (cond, what) => { if (cond) passed++; else { failed++; console.log(`FAIL ${what}`); } };
const g = new Game();
for (const m of ['f2f3', 'e7e5', 'g2g4', 'd8h4']) g.play(m);
check(g.moves.map((m) => m.san).join(' ') === 'f3 e5 g4 Qh4#', 'fool\'s mate SAN');
check(g.status().result === '0-1' && g.status().reason === 'checkmate', 'fool\'s mate result');
const r = new Game();
for (const m of ['g1f3', 'g8f6', 'f3g1', 'f6g8', 'g1f3', 'g8f6', 'f3g1', 'f6g8']) r.play(m);
check(r.status().reason === 'threefold repetition', 'threefold repetition');
check(new Game('8/8/4k3/8/8/3BK3/8/8 w - - 0 1').status().reason === 'insufficient material', 'K+B vs K');
check(new Game('7k/5Q2/6K1/8/8/8/8/8 b - - 0 1').status().reason === 'stalemate', 'stalemate');
const promo = new Game('7k/P7/8/8/8/8/8/K7 w - - 0 1');
check(promo.play('a7a8q').san === 'a8=Q+', 'promotion SAN');
const amb = new Game('k7/8/8/8/8/8/8/KN3N2 w - - 0 1');
check(amb.play('b1d2').san === 'Nbd2', 'disambiguation SAN');

console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
