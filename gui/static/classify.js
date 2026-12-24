// Move classification for the review page.
//
// Every position in the game is searched. A move is judged by how
// much of the mover's winning chance it gives up compared with the engine's
// best move, using the same win-probability curve as Lichess. The thresholds
// follow Chess.com's published expected-points bands.

import { moveToUci } from './chess.js';

export const CLASSES = {
  brilliant: { label: 'Brilliant', symbol: '!!', good: true },
  great: { label: 'Great', symbol: '!', good: true },
  best: { label: 'Best', symbol: '★', good: true },
  excellent: { label: 'Excellent', symbol: '✓', good: true },
  good: { label: 'Good', symbol: '○', good: true },
  book: { label: 'Book', symbol: '<svg viewBox="0 0 16 16" width="11" height="11" fill="currentColor"><path d="M1 3c2-1 4.5-1 7 .8C10.5 2 13 2 15 3v10c-2-1-4.5-1-7 .8C5.5 12 3 12 1 13z"/></svg>', good: true },
  forced: { label: 'Forced', symbol: '□', good: true },
  inaccuracy: { label: 'Inaccuracy', symbol: '?!' },
  mistake: { label: 'Mistake', symbol: '?' },
  miss: { label: 'Miss', symbol: '✕' },
  blunder: { label: 'Blunder', symbol: '??' },
};

const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const MATE = 100000;

// Engine score ({ type: 'cp' | 'mate', value }, side to move's view) to centipawns.
export function toCp(score) {
  if (!score) return 0;
  if (score.type === 'mate') return score.value > 0 ? MATE - score.value : -MATE - score.value;
  return score.value;
}

// Chance of winning, 0..1, for the side whose centipawn score this is.
export function winChance(cp) {
  if (cp >= MATE - 1000) return 1;
  if (cp <= -MATE + 1000) return 0;
  return 1 / (1 + Math.exp(-0.00368208 * cp));
}

// Lichess's per-move accuracy formula, 0..100.
export function moveAccuracy(before, after) {
  const drop = Math.max(0, before - after) * 100;
  return Math.max(0, Math.min(100, 103.1668 * Math.exp(-0.04354 * drop) - 3.1669));
}

function material(pos, color) {
  let total = 0;
  for (const p of pos.board) {
    if (p && (p === p.toUpperCase() ? 'w' : 'b') === color) total += PIECE_VALUE[p.toLowerCase()];
  }
  return total;
}

// Does the line starting with this move give up two or more points of material
// (a minor piece or the exchange) for the mover, at least for a while?
function isSacrifice(pos, line) {
  const me = pos.turn;
  const them = me === 'w' ? 'b' : 'w';
  const balance = (p) => material(p, me) - material(p, them);
  const start = balance(pos);
  let p = pos;
  for (let ply = 0; ply < Math.min(line.length, 4); ply++) {
    const m = p.legalMoves().find((x) => moveToUci(x) === line[ply]);
    if (!m) break;
    p = p.clone();
    p.applyRaw(m);
    if (ply % 2 === 1 && balance(p) <= start - 2) return true;
  }
  return false;
}

// evals[i]: { cp, best, pv } for positions[i], from its side to move's view.
// probes[i]: centipawns of the best move other than evals[i].best (or undefined).
// book[i]: move i is an opening-book move (labelled Book, left out of accuracy).
// Returns { cls, best, bestSan, before, after, accuracy } for move i, or null if
// the evaluations it needs aren't ready.
export function classify(game, evals, probes, i, book = []) {
  const pos = game.positions[i];
  const move = game.moves[i];
  const here = evals[i];
  const next = evals[i + 1];
  // The opening list contains outright blunders (Fool's Mate), so a book move
  // that costs as much as a mistake is judged like any other move.
  if (book[i] && !(here && next && winChance(here.cp) - winChance(-next.cp) >= 0.10)) {
    return { cls: 'book', best: here?.best || '', bestSan: '', accuracy: null };
  }
  if (!here || !next) return null;

  const legal = pos.legalMoves();
  const bestMove = legal.find((x) => moveToUci(x) === here.best);
  const out = {
    best: here.best,
    bestSan: bestMove ? pos.san(bestMove, legal) : here.best,
    before: winChance(here.cp),
    after: winChance(-next.cp),
  };
  const isBest = move.uci === here.best;
  const loss = isBest ? 0 : Math.max(0, out.before - out.after);
  out.accuracy = isBest ? 100 : moveAccuracy(out.before, out.after);

  if (legal.length === 1) return { ...out, cls: 'forced', accuracy: 100 };

  let cls = isBest ? 'best' : loss < 0.02 ? 'excellent' : loss < 0.05 ? 'good'
    : loss < 0.10 ? 'inaccuracy' : loss < 0.20 ? 'mistake' : 'blunder';

  // Miss: the opponent's last move handed over a chance, and this move gave it back.
  if (loss >= 0.10 && i > 0 && evals[i - 1]) {
    const beforeGift = winChance(-evals[i - 1].cp);
    if (out.before - beforeGift >= 0.10 && out.after >= beforeGift - 0.02) cls = 'miss';
  }

  if (loss < 0.02) {
    // Great: the only move that keeps the position; every other move loses
    // at least 20% of the winning chance. Plain recaptures don't count.
    const prev = i > 0 ? game.moves[i - 1] : null;
    const recapture = prev && prev.captured && move.to === prev.to;
    if (isBest && probes[i] !== undefined && !recapture && out.before - winChance(probes[i]) >= 0.20) cls = 'great';

    // Brilliant: a good sacrifice, when the mover wasn't already completely
    // winning and isn't worse afterwards.
    if (out.before < 0.95 && out.after >= 0.5 && isSacrifice(pos, [move.uci, ...(next.pv || [])])) cls = 'brilliant';
  }
  return { ...out, cls };
}
