// Review page: replays a finished game and, for every move of the chosen side,
// shows the move the chosen Endgame level would have played instead.

import { fileOf, rankOf, sqName, sqFromName } from './chess.js';
import { pieceSvg } from './pieces.js';
import { LEVELS } from './levels.js';
import * as engine from './engine.js';
import { fromLichess, fromChessCom, fromPgn } from './games.js';

const $ = (id) => document.getElementById(id);
const api = globalThis.browser ?? globalThis.chrome;

const state = {
  info: null, // { white, black, result, startFen, game, url, site }
  side: 'w',
  level: 4,
  view: 0, // shows positions[view]; the move under review is moves[view]
  flipped: false,
  results: {}, // results[level][ply] = { uci, san, score }
  running: false,
  token: 0,
  engineReady: null,
};

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

function showMessage(text) {
  $('message').textContent = text;
  $('message').hidden = !text;
}

async function load() {
  const params = new URLSearchParams(location.search);
  const src = params.get('src');
  const saved = await api.storage.local.get(['chesscomUser', 'lichessUser', 'level']);
  if (saved.level >= 1 && saved.level <= LEVELS.length) state.level = saved.level;

  if (src === 'lichess' || src === 'chesscom') {
    showMessage('Loading the game…');
    try {
      const info = src === 'lichess'
        ? await fromLichess(params.get('id'))
        : await fromChessCom(params.get('id'), saved.chesscomUser);
      start(info, src === 'lichess' ? saved.lichessUser : saved.chesscomUser);
    } catch (e) {
      showMessage(e.message);
    }
    return;
  }

  $('pgnBox').hidden = false;
  $('pgnLoad').addEventListener('click', () => {
    try {
      const info = fromPgn($('pgnText').value);
      $('pgnBox').hidden = true;
      start(info, saved.chesscomUser || saved.lichessUser);
    } catch (e) {
      showMessage(e.message);
    }
  });
}

function start(info, username) {
  state.info = info;
  const me = (username || '').toLowerCase();
  state.side = me && info.black.toLowerCase() === me ? 'b' : 'w';
  state.flipped = state.side === 'b';
  state.view = firstPly();
  showMessage('');
  $('gameTitle').textContent = `${info.white} vs ${info.black} · ${info.result}`;
  $('main').hidden = false;
  state.engineReady = engine.init();
  state.engineReady.catch((e) => showMessage(`The engine failed to load: ${e.message}`));
  render();
}

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

const game = () => state.info.game;
const moverAt = (ply) => game().positions[ply].turn;
const pliesOfSide = () => game().moves.map((_, i) => i).filter((i) => moverAt(i) === state.side);
const firstPly = () => pliesOfSide()[0] ?? 0;
const levelResults = () => (state.results[state.level] ||= {});

async function analyze() {
  if (state.running) { stopAnalysis(); return; }
  const token = ++state.token;
  const level = state.level;
  const lvl = LEVELS[level - 1];
  const results = levelResults();
  const todo = pliesOfSide().filter((p) => !results[p]);
  state.running = true;
  render();
  try {
    await state.engineReady;
    engine.newGame();
    const uci = game().moves.map((m) => m.uci);
    for (let i = 0; i < todo.length; i++) {
      const ply = todo[i];
      setProgress(i / todo.length);
      const res = await engine.search({
        fen: game().startFen, moves: uci.slice(0, ply), depth: lvl.depth || 0, movetime: lvl.movetime || 0,
      });
      if (token !== state.token) return;
      const pos = game().positions[ply];
      const legal = pos.legalMoves();
      const m = legal.find((x) => sqName(x.from) + sqName(x.to) + (x.promo || '') === res.bestmove);
      results[ply] = { uci: res.bestmove, san: m ? pos.san(m, legal) : res.bestmove, score: res.score };
      render();
    }
  } catch (e) {
    if (token === state.token && e.message !== 'stopped') showMessage(`Engine error: ${e.message}`);
  } finally {
    if (token === state.token) { state.running = false; render(); }
  }
}

function stopAnalysis() {
  state.token++;
  state.running = false;
  engine.stop();
  render();
}

function setProgress(f) {
  $('progress').firstElementChild.style.width = `${Math.round(f * 100)}%`;
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function formatScore(score) {
  if (!score) return '';
  if (score.type === 'mate') return score.value > 0 ? `mate in ${score.value}` : `mated in ${-score.value}`;
  const v = score.value / 100;
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}`;
}

function renderBoard() {
  const pos = game().positions[state.view];
  const board = $('board');
  let html = '';
  for (let i = 0; i < 64; i++) {
    const r = state.flipped ? Math.floor(i / 8) : 7 - Math.floor(i / 8);
    const f = state.flipped ? 7 - (i % 8) : i % 8;
    const sq = r * 8 + f;
    const dark = (r + f) % 2 === 0;
    let inner = '';
    if (i % 8 === 0) inner += `<span class="coord rank">${r + 1}</span>`;
    if (i >= 56) inner += `<span class="coord file">${'abcdefgh'[f]}</span>`;
    const p = pos.board[sq];
    if (p) inner += `<div class="piece">${pieceSvg(p)}</div>`;
    const prev = state.view > 0 ? game().moves[state.view - 1] : null;
    const last = prev && (prev.from === sq || prev.to === sq);
    html += `<div class="sq${dark ? ' dark' : ''}${last ? ' last' : ''}">${inner}</div>`;
  }
  board.innerHTML = html;

  const arrows = [];
  const move = game().moves[state.view];
  if (move && moverAt(state.view) === state.side) {
    const best = levelResults()[state.view];
    if (best && best.uci !== move.uci) arrows.push(arrow(best.uci, 'level'));
    arrows.push(arrow(move.uci, best && best.uci === move.uci ? 'match' : 'yours'));
  }
  $('arrows').innerHTML = `<defs>${['yours', 'level', 'match'].map((c) =>
    `<marker id="head-${c}" class="${c}" viewBox="0 0 4 4" refX="2" refY="2" markerWidth="2.4" markerHeight="2.4" orient="auto"><path d="M0,0 L4,2 L0,4z"/></marker>`).join('')}</defs>${arrows.join('')}`;
}

function arrow(uci, cls) {
  const xy = (sq) => {
    const f = fileOf(sq), r = rankOf(sq);
    return state.flipped ? [7 - f + 0.5, r + 0.5] : [f + 0.5, 7 - r + 0.5];
  };
  const [x1, y1] = xy(sqFromName(uci.slice(0, 2)));
  const [x2, y2] = xy(sqFromName(uci.slice(2, 4)));
  const len = Math.hypot(x2 - x1, y2 - y1);
  const k = (len - 0.32) / len; // stop short so the head sits on the square
  return `<line class="${cls}" x1="${x1}" y1="${y1}" x2="${x1 + (x2 - x1) * k}" y2="${y1 + (y2 - y1) * k}" marker-end="url(#head-${cls})"/>`;
}

function renderPanel() {
  const lvl = LEVELS[state.level - 1];
  for (const b of $('side').children) b.setAttribute('aria-pressed', b.dataset.side === state.side);
  $('levels').innerHTML = LEVELS.map((l, i) =>
    `<button data-level="${i + 1}" aria-pressed="${i + 1 === state.level}" title="${l.name}">${i + 1}</button>`).join('');
  $('levelDesc').textContent = `${lvl.name}: ${lvl.desc}`;
  $('legendLevel').textContent = `Level ${state.level} move`;

  const plies = pliesOfSide();
  const results = levelResults();
  const done = plies.filter((p) => results[p]);
  const matched = done.filter((p) => results[p].uci === game().moves[p].uci);
  $('analyze').textContent = state.running ? 'Stop'
    : done.length === plies.length ? 'Analyzed' : done.length ? 'Continue analysis' : 'Analyze';
  $('analyze').disabled = !state.running && done.length === plies.length;
  $('progress').hidden = !state.running;
  $('summary').textContent = done.length
    ? `You played level ${state.level}'s move ${matched.length} of ${done.length} times`
      + (done.length < plies.length ? ` (${done.length} of ${plies.length} moves analyzed).` : '.')
    : `Press Analyze to see what level ${state.level} would have played on each of your ${plies.length} moves.`;

  const move = game().moves[state.view];
  const best = results[state.view];
  let detail = '';
  if (!move) detail = `Final position · ${state.info.result}`;
  else if (moverAt(state.view) !== state.side) detail = `Opponent played ${move.san}.`;
  else if (!best) detail = `You played ${move.san}.`;
  else if (best.uci === move.uci) detail = `You played ${move.san}, the same as level ${state.level}. ${formatScore(best.score)}`;
  else detail = `You played ${move.san}. Level ${state.level} would play ${best.san} (${formatScore(best.score)}).`;
  $('detail').textContent = detail;

  const first = game().positions[0];
  let html = '';
  game().moves.forEach((m, i) => {
    const white = moverAt(i) === 'w';
    const num = first.fullmove + Math.floor((i + (first.turn === 'b' ? 1 : 0)) / 2);
    if (white || i === 0) html += `<li class="num">${num}.${white ? '' : '..'}</li>`;
    let cls = 'mv';
    let extra = '';
    const r = results[i];
    if (moverAt(i) === state.side && r) {
      if (r.uci === m.uci) cls += ' match';
      else { cls += ' diff'; extra = `<span class="alt">${r.san}</span>`; }
    }
    if (i === state.view) cls += ' current';
    html += `<li class="${cls}" data-ply="${i}">${m.san}${extra}</li>`;
  });
  $('moves').innerHTML = html;
  $('moves').querySelector('.current')?.scrollIntoView({ block: 'nearest' });
}

function render() {
  if (!state.info) return;
  renderBoard();
  renderPanel();
}

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

function go(view) {
  state.view = Math.max(0, Math.min(game().moves.length, view));
  render();
}

$('first').onclick = () => go(0);
$('prev').onclick = () => go(state.view - 1);
$('next').onclick = () => go(state.view + 1);
$('last').onclick = () => go(game().moves.length);
$('flip').onclick = () => { state.flipped = !state.flipped; render(); };
$('analyze').onclick = analyze;
$('moves').onclick = (e) => {
  const li = e.target.closest('[data-ply]');
  if (li) go(+li.dataset.ply);
};
$('side').onclick = (e) => {
  const b = e.target.closest('[data-side]');
  if (!b || b.dataset.side === state.side) return;
  if (state.running) stopAnalysis();
  state.side = b.dataset.side;
  state.flipped = state.side === 'b';
  state.view = firstPly();
  render();
};
$('levels').onclick = (e) => {
  const b = e.target.closest('[data-level]');
  if (!b || +b.dataset.level === state.level) return;
  if (state.running) stopAnalysis();
  state.level = +b.dataset.level;
  api.storage.local.set({ level: state.level });
  render();
};
document.addEventListener('keydown', (e) => {
  if (!state.info || e.target.matches('textarea, input')) return;
  const k = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
  if (k) go(state.view + k);
  else if (e.key === 'Home') go(0);
  else if (e.key === 'End') go(game().moves.length);
  else if (e.key === 'f') $('flip').click();
  else return;
  e.preventDefault();
});

load();
