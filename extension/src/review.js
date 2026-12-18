// Review page: replays a finished game, searches every position at level 8
// and labels each move (Brilliant, Great, Best, ... Blunder).

import { fileOf, rankOf, sqFromName, START_FEN } from './chess.js';
import { pieceSvg } from './pieces.js';
import { LEVELS } from './levels.js';
import * as engine from './engine.js';
import { fromLichess, fromChessCom, fromPgn } from './games.js';
import { CLASSES, classify, toCp, winChance } from './classify.js';
import { bookLookup } from './book.js';
import * as sfx from './sound.js';

const $ = (id) => document.getElementById(id);
const api = globalThis.browser ?? globalThis.chrome;

const LEVEL = LEVELS[LEVELS.length - 1]; // Maximum
const PROBE_MS = 1000; // search for the second-best move, to spot "only moves"
const MATE_CP = 100000;

const state = {
  info: null, // { white, black, result, startFen, game, url, site }
  key: '', // storage key for this game's analysis
  view: 0, // number of moves played on the board
  flipped: false,
  evals: [], // evals[i] = { cp, best, pv } for positions[i], side to move's view
  probes: [], // probes[i] = centipawns of the second-best move in positions[i]
  book: [], // book[i]: move i is an opening-book move
  openings: [], // openings[k]: name of the opening after k moves ('' if none yet)
  sound: true,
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

function hash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

async function load() {
  const params = new URLSearchParams(location.search);
  const src = params.get('src');
  const saved = await api.storage.local.get(['chesscomUser', 'lichessUser', 'sound']);
  state.sound = saved.sound !== false;
  $('sound').checked = state.sound;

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

async function start(info, username) {
  state.info = info;
  state.key = `review:${hash(info.startFen + ' ' + info.game.moves.map((m) => m.uci).join(' '))}`;
  const me = (username || '').toLowerCase();
  state.flipped = !!me && info.black.toLowerCase() === me;
  state.view = 0;
  showMessage('');
  $('gameTitle').textContent = `${info.white} vs ${info.black} · ${info.result}`;
  $('main').hidden = false;

  const cached = (await api.storage.local.get(state.key))[state.key];
  if (cached) { state.evals = cached.evals || []; state.probes = cached.probes || []; }
  fillGameOver();
  findBook();

  state.engineReady = engine.init();
  state.engineReady.catch((e) => showMessage(`The engine failed to load: ${e.message}`));
  render();
  if (remaining().length) analyze();
}

// The last position needs no search when the game ended on the board.
function fillGameOver() {
  const g = state.info.game;
  const n = g.moves.length;
  const st = g.status();
  if (st.over && !state.evals[n]) {
    state.evals[n] = { cp: st.reason === 'checkmate' ? -MATE_CP : 0, best: '', pv: [] };
  }
}

// Book moves: the game's moves from the standard start position for as long
// as every position reached is in the opening book.
function findBook() {
  const g = state.info.game;
  state.book = [];
  state.openings = [''];
  let inBook = g.startFen === START_FEN;
  let name = '';
  g.moves.forEach((_, i) => {
    const hit = inBook ? bookLookup(g.positions[i + 1]) : undefined;
    inBook = hit !== undefined;
    state.book[i] = inBook;
    if (hit) name = hit;
    state.openings[i + 1] = name;
  });
}

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

const game = () => state.info.game;
const remaining = () => game().positions.map((_, i) => i).filter((i) => !state.evals[i]);

function needsProbe(i) {
  const m = game().moves[i];
  return m && state.evals[i] && m.uci === state.evals[i].best && state.probes[i] === undefined
    && game().positions[i].legalMoves().length > 1;
}

async function analyze() {
  if (state.running) { stopAnalysis(); return; }
  const token = ++state.token;
  state.running = true;
  render();
  const uci = game().moves.map((m) => m.uci);
  const total = game().positions.length;
  try {
    await state.engineReady;
    engine.newGame();
    for (let i = 0; i < total; i++) {
      if (!state.evals[i]) {
        setProgress();
        const res = await engine.search({ fen: game().startFen, moves: uci.slice(0, i), movetime: LEVEL.movetime });
        if (token !== state.token) return;
        state.evals[i] = { cp: toCp(res.score), best: res.bestmove || '', pv: res.pv || [] };
      }
      if (needsProbe(i)) {
        const res = await engine.search({
          fen: game().startFen, moves: uci.slice(0, i), movetime: PROBE_MS, exclude: state.evals[i].best,
        });
        if (token !== state.token) return;
        state.probes[i] = res.bestmove ? toCp(res.score) : -MATE_CP;
      }
      api.storage.local.set({ [state.key]: { evals: state.evals, probes: state.probes } });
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

function setProgress() {
  const total = game().positions.length;
  const left = remaining().length;
  $('progress').firstElementChild.style.width = `${Math.round(((total - left) / total) * 100)}%`;
  const secs = Math.round(left * (LEVEL.movetime / 1000 + 0.4));
  const eta = secs >= 90 ? `about ${Math.round(secs / 60)} min left` : `about ${secs} s left`;
  $('status').textContent = `Position ${total - left + 1} of ${total} · ${eta}`;
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

const results = () => game().moves.map((_, i) => classify(game(), state.evals, state.probes, i, state.book));

function formatCp(cp) {
  if (cp >= MATE_CP - 1000) return `M${MATE_CP - cp}`;
  if (cp <= -MATE_CP + 1000) return `-M${MATE_CP + cp}`;
  return `${cp > 0 ? '+' : ''}${(cp / 100).toFixed(1)}`;
}

// White's view of the evaluation of positions[i].
function whiteCp(i) {
  const e = state.evals[i];
  if (!e) return null;
  return game().positions[i].turn === 'w' ? e.cp : -e.cp;
}

function badge(cls) {
  return `<span class="badge c-${cls}" title="${CLASSES[cls].label}">${CLASSES[cls].symbol}</span>`;
}

function renderBoard(res) {
  const pos = game().positions[state.view];
  const last = state.view > 0 ? game().moves[state.view - 1] : null;
  const lastRes = state.view > 0 ? res[state.view - 1] : null;
  let html = '';
  for (let i = 0; i < 64; i++) {
    const r = state.flipped ? Math.floor(i / 8) : 7 - Math.floor(i / 8);
    const f = state.flipped ? 7 - (i % 8) : i % 8;
    const sq = r * 8 + f;
    let inner = '';
    if (i % 8 === 0) inner += `<span class="coord rank">${r + 1}</span>`;
    if (i >= 56) inner += `<span class="coord file">${'abcdefgh'[f]}</span>`;
    const p = pos.board[sq];
    if (p) inner += `<div class="piece">${pieceSvg(p)}</div>`;
    let cls = (r + f) % 2 === 0 ? 'sq dark' : 'sq';
    if (last && (last.from === sq || last.to === sq)) cls += lastRes ? ` last c-${lastRes.cls}` : ' last';
    if (last && lastRes && last.to === sq) inner += badge(lastRes.cls);
    html += `<div class="${cls}">${inner}</div>`;
  }
  $('board').innerHTML = html;

  // Arrow: the best move, where the move played was not it.
  let arrows = '';
  if (lastRes && lastRes.best && lastRes.best !== last.uci && !CLASSES[lastRes.cls].good) arrows = arrow(lastRes.best);
  $('arrows').innerHTML = `<defs><marker id="head" viewBox="0 0 4 4" refX="2" refY="2" markerWidth="2.4" markerHeight="2.4" orient="auto"><path d="M0,0 L4,2 L0,4z"/></marker></defs>${arrows}`;

  // Evaluation bar.
  const cp = whiteCp(state.view);
  const white = cp === null ? 0.5 : winChance(cp);
  const fill = $('evalBar').firstElementChild;
  fill.style.height = `${white * 100}%`;
  $('evalBar').classList.toggle('flipped', state.flipped);
  $('evalBar').lastElementChild.textContent = cp === null ? '' : formatCp(Math.abs(cp)).replace('+', '');
  $('evalBar').lastElementChild.classList.toggle('top', (cp ?? 0) < 0 !== state.flipped);
}

function arrow(uci) {
  const xy = (sq) => {
    const f = fileOf(sq), r = rankOf(sq);
    return state.flipped ? [7 - f + 0.5, r + 0.5] : [f + 0.5, 7 - r + 0.5];
  };
  const [x1, y1] = xy(sqFromName(uci.slice(0, 2)));
  const [x2, y2] = xy(sqFromName(uci.slice(2, 4)));
  const len = Math.hypot(x2 - x1, y2 - y1);
  const k = (len - 0.32) / len;
  return `<line x1="${x1}" y1="${y1}" x2="${x1 + (x2 - x1) * k}" y2="${y1 + (y2 - y1) * k}" marker-end="url(#head)"/>`;
}

function renderSummary(res) {
  const order = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'forced', 'inaccuracy', 'mistake', 'miss', 'blunder'];
  const count = { w: {}, b: {} };
  const acc = { w: [], b: [] };
  res.forEach((r, i) => {
    if (!r) return;
    const side = game().positions[i].turn;
    count[side][r.cls] = (count[side][r.cls] || 0) + 1;
    if (r.accuracy !== null) acc[side].push(r.accuracy);
  });
  const avg = (a) => (a.length ? (a.reduce((x, y) => x + y, 0) / a.length).toFixed(1) : '–');
  let html = `<tr><th></th><th>${state.info.white}</th><th>${state.info.black}</th></tr>`;
  html += `<tr class="acc"><td>Accuracy</td><td>${avg(acc.w)}</td><td>${avg(acc.b)}</td></tr>`;
  for (const c of order) {
    html += `<tr><td>${badge(c)} ${CLASSES[c].label}</td><td>${count.w[c] || 0}</td><td>${count.b[c] || 0}</td></tr>`;
  }
  $('summary').innerHTML = html;
}

function renderDetail(res) {
  if (state.view === 0) { $('detail').textContent = 'Start position. Use → or click a move.'; return; }
  const m = game().moves[state.view - 1];
  const r = res[state.view - 1];
  if (!r) { $('detail').textContent = `${m.san}: not analyzed yet.`; return; }
  const label = CLASSES[r.cls].label;
  const cp = whiteCp(state.view);
  const evalText = cp === null ? '' : ` Evaluation ${formatCp(cp)}.`;
  let text;
  if (r.cls === 'book') text = `${m.san} is a book move.`;
  else if (r.cls === 'forced') text = `${m.san} was the only legal move.`;
  else if (CLASSES[r.cls].good) text = `${m.san} is ${label.toLowerCase() === 'excellent' ? 'an excellent' : `a ${label.toLowerCase()}`} move.`
    + (r.cls === 'brilliant' ? ' A strong sacrifice.' : r.cls === 'great' ? ' The only move that keeps the position.' : '')
    + (r.best !== m.uci && r.bestSan ? ` Best was ${r.bestSan}.` : '');
  else text = `${m.san} is ${/^[AEIOU]/.test(label) ? 'an' : 'a'} ${label.toLowerCase()}. Best was ${r.bestSan}.`;
  $('detail').innerHTML = `${badge(r.cls)} <span>${text}${evalText}</span>`;
}

function renderMoves(res) {
  const first = game().positions[0];
  const cell = (i) => {
    const m = game().moves[i];
    if (!m) return '<span class="mv empty"></span>';
    const r = res[i];
    return `<span class="mv${i === state.view - 1 ? ' current' : ''}" data-ply="${i + 1}">`
      + `<span class="mark">${r ? badge(r.cls) : ''}</span><span class="san">${m.san}</span></span>`;
  };
  let html = '';
  // Pair moves into rows; a game that starts with Black to move has an empty first cell.
  const offset = first.turn === 'b' ? 1 : 0;
  for (let row = 0; row * 2 - offset < game().moves.length; row++) {
    const w = row * 2 - offset;
    html += `<li><span class="num">${first.fullmove + row}.</span>${w >= 0 ? cell(w) : '<span class="mv empty">…</span>'}${cell(w + 1)}</li>`;
  }
  $('moves').innerHTML = html;
  $('moves').querySelector('.current')?.scrollIntoView({ block: 'nearest' });
}

function render() {
  if (!state.info) return;
  const res = results();
  renderBoard(res);
  renderSummary(res);
  renderDetail(res);
  renderMoves(res);
  $('opening').textContent = state.openings[state.view] || state.openings.findLast((x) => x) || '';
  const left = remaining().length;
  $('analyze').textContent = state.running ? 'Stop' : left ? (left < game().positions.length ? 'Resume analysis' : 'Analyze') : 'Analyzed';
  $('analyze').disabled = !state.running && !left;
  $('progress').hidden = !state.running;
  if (!state.running) $('status').textContent = left ? '' : 'Every move analyzed at level 8.';
}

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

function go(view) {
  view = Math.max(0, Math.min(game().moves.length, view));
  if (view !== state.view && view > 0) playMoveSound(view - 1);
  state.view = view;
  render();
}

function playMoveSound(i) {
  if (!state.sound) return;
  const m = game().moves[i];
  const kind = game().positions[i + 1].inCheck() ? 'check' : m.captured ? 'capture' : m.flag === 'castle' ? 'castle' : 'move';
  try { sfx.play(kind); } catch { /* audio unavailable */ }
}

$('first').onclick = () => go(0);
$('prev').onclick = () => go(state.view - 1);
$('next').onclick = () => go(state.view + 1);
$('last').onclick = () => go(game().moves.length);
$('flip').onclick = () => { state.flipped = !state.flipped; render(); };
$('analyze').onclick = analyze;
$('sound').onchange = (e) => { state.sound = e.target.checked; api.storage.local.set({ sound: state.sound }); };
document.addEventListener('pointerdown', () => { if (state.sound) sfx.unlock(); }, { capture: true });
$('moves').onclick = (e) => {
  const li = e.target.closest('[data-ply]');
  if (li) go(+li.dataset.ply);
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
