// Play and analysis page.
import { Game, Position, START_FEN, moveToUci } from './chess.js';
import { Board } from './board.js';
import * as engine from './engine.js';
import { LEVELS } from './levels.js';
import { parsePgn, replay } from './games.js';
import { pieceImg, pieceUrl } from './pieces.js';
import { settings, onSettings, openSettings } from './settings.js';
import {
  $, captures, copy, drawEvalBar, escapeHtml, formatCp, moveSound, openingsOf, paintIcons, pvToSan, toast, whiteScore,
} from './ui.js';

const HINT_MS = 800;
const MIN_BOT_DELAY_MS = 450;
const ANALYSIS_MS = 12000; // the engine rests after this long on one position
const ANALYSIS_LINES = 3;
const STORE_KEY = 'endgame.gui.v1';

const state = {
  mode: 'setup', // 'setup' | 'play' | 'analysis'
  play: { game: new Game(), view: 0, flipped: false },
  analysis: { game: new Game(), view: 0, flipped: false },
  started: false, // there is a game to go back to
  player: 'w',
  level: 4,
  outcome: null, // { result, reason } when the game ended by resignation or agreement
  thinking: false,
  hint: null, // null | 'pending' | { from, to }
  token: 0, // changes whenever a running play search or hint becomes void
  evals: new Map(), // FEN -> { score, depth, pv, turn }
  engineReady: false,
  engineOn: true,
  lines: [], // analysis lines of the position on screen
  analysing: '', // key of the position being analysed
};

const cur = () => (state.mode === 'analysis' ? state.analysis : state.play);
const viewed = () => cur().game.positions[cur().view];
const atLive = () => cur().view === cur().game.moves.length;
const lvl = () => LEVELS[state.level - 1];
const other = (c) => (c === 'w' ? 'b' : 'w');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const board = new Board($('board'), {
  onMove: (move, dragged) => (state.mode === 'analysis' ? analysisMove(move, dragged) : makeMove(move, dragged)),
  onIdleClick: () => { if (state.mode === 'play' && !atLive()) goTo(cur().game.moves.length); },
});

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

function save() {
  const pack = (s) => ({ startFen: s.game.startFen, moves: s.game.moves.map((m) => m.uci), flipped: s.flipped });
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify({
      ...pack(state.play), started: state.started, player: state.player, level: state.level, outcome: state.outcome,
      analysis: pack(state.analysis),
    }));
  } catch { /* storage full or blocked: the game just won't survive a reload */ }
}

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (!s) return;
    const unpack = (into, from) => {
      if (!from?.startFen) return;
      into.game = new Game(from.startFen);
      for (const uci of from.moves || []) if (!into.game.play(uci)) break;
      into.view = into.game.moves.length;
      into.flipped = !!from.flipped;
    };
    if (LEVELS[s.level - 1]) state.level = s.level;
    state.player = s.player === 'b' ? 'b' : 'w';
    unpack(state.play, s);
    unpack(state.analysis, s.analysis);
    state.outcome = s.outcome || null;
    state.started = s.started ?? !!s.startFen;
  } catch { /* unreadable: start fresh */ }
}

// ---------------------------------------------------------------------------
// Playing
// ---------------------------------------------------------------------------

function result() {
  if (state.mode === 'play' && state.outcome) return state.outcome;
  const st = cur().game.status();
  return st.over ? { result: st.result, reason: st.reason } : null;
}
const isOver = () => !!result();

function stopThinking() {
  state.token++;
  if (state.thinking || state.hint === 'pending' || state.analysing) engine.stop();
  state.thinking = false;
  state.hint = null;
  state.analysing = '';
}

function remember(pos, res) {
  if (res.score) state.evals.set(pos.fen(), { score: res.score, depth: res.depth, pv: res.pv || [], turn: pos.turn });
}

const engineFailed = (e) => { if (!(e instanceof engine.Stopped)) toast(`Engine error: ${e.message}`, 5000); };

async function engineTurn() {
  const g = state.play.game;
  if (state.mode !== 'play' || !state.engineReady || isOver() || g.pos.turn === state.player || state.thinking) return;
  const token = ++state.token;
  const started = performance.now();
  state.thinking = true;
  render();
  let res;
  try {
    res = await engine.search({ fen: g.startFen, moves: g.moves.map((m) => m.uci), depth: lvl().depth || 0, movetime: lvl().movetime || 0 });
  } catch (e) {
    if (token !== state.token) return;
    state.thinking = false;
    render();
    engineFailed(e);
    return;
  }
  await sleep(Math.max(0, MIN_BOT_DELAY_MS - (performance.now() - started)));
  if (token !== state.token) return;
  const legal = g.pos.legalMoves();
  let uci = res.bestmove;
  if (lvl().random && Math.random() < lvl().random) uci = moveToUci(legal[Math.floor(Math.random() * legal.length)]);
  if (!g.findMove(uci)) uci = moveToUci(legal[0]);
  remember(g.pos, res);
  state.thinking = false;
  makeMove(uci);
}

function makeMove(move, dragged = false) {
  const s = state.play;
  const rec = s.game.play(move);
  if (!rec) return;
  state.hint = null;
  s.view = s.game.moves.length;
  moveSound(rec);
  save();
  render(dragged ? rec.to : -1);
  if (isOver()) showGameOver();
  else engineTurn();
}

function newGame({ color, fen }) {
  stopThinking();
  state.player = color === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : color;
  state.play = { game: new Game(fen || START_FEN), view: 0, flipped: state.player === 'b' };
  state.outcome = null;
  state.started = true;
  state.mode = 'play';
  $('gameOver').hidden = true;
  engine.newGame();
  save();
  render();
  engineTurn();
}

const playerMoves = () => state.play.game.moves.filter((_, i) => state.play.game.positions[i].turn === state.player).length;

function takeBack() {
  const s = cur();
  if (state.mode === 'analysis') {
    if (!s.game.moves.length) return;
    s.game.undo();
    s.view = s.game.moves.length;
    save();
    render();
    return;
  }
  if (!playerMoves()) return;
  stopThinking();
  state.outcome = null;
  $('gameOver').hidden = true;
  s.game.undo();
  while (s.game.moves.length && s.game.pos.turn !== state.player) s.game.undo();
  s.view = s.game.moves.length;
  save();
  render();
  engineTurn();
}

function finish(outcome) {
  stopThinking();
  state.outcome = outcome;
  save();
  render();
  showGameOver();
}

let resignArmed = 0;
function resign() {
  if (state.mode !== 'play' || isOver()) return;
  const label = $('resignBtn').querySelector('span');
  const disarm = () => { clearTimeout(resignArmed); resignArmed = 0; label.textContent = 'Resign'; $('resignBtn').classList.remove('confirm'); };
  if (settings.confirmResign && !resignArmed) {
    label.textContent = 'Sure?';
    $('resignBtn').classList.add('confirm');
    resignArmed = setTimeout(disarm, 3000);
    return;
  }
  disarm();
  finish({ result: state.player === 'w' ? '0-1' : '1-0', reason: 'resignation' });
}

// The engine accepts when it doesn't think it is better and the game has gone on a while.
function offerDraw() {
  if (state.mode !== 'play' || isOver()) return;
  const n = state.play.game.moves.length;
  const last = latestEval();
  const score = last === null ? 0 : last.cp * (state.player === 'w' ? -1 : 1);
  if (n < 30) toast("Endgame declines: it's too early for a draw.");
  else if (score > 30) toast('Endgame declines the draw.');
  else finish({ result: '1/2-1/2', reason: 'agreement' });
}

async function hint() {
  const g = state.play.game;
  if (!canMove() || state.hint === 'pending' || !state.engineReady) return;
  const token = ++state.token;
  state.hint = 'pending';
  render();
  try {
    const res = await engine.search({ fen: g.startFen, moves: g.moves.map((m) => m.uci), movetime: HINT_MS });
    if (token !== state.token) return;
    const m = g.findMove(res.bestmove);
    remember(g.pos, res);
    state.hint = m ? { from: m.from, to: m.to } : null;
  } catch (e) {
    if (token !== state.token) return;
    state.hint = null;
    engineFailed(e);
  }
  render();
}

const canMove = () => state.mode === 'play' && atLive() && !isOver() && !state.thinking && state.play.game.pos.turn === state.player;

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

function analysisMove(move, dragged) {
  const s = state.analysis;
  const next = s.game.moves[s.view];
  const same = next && next.from === move.from && next.to === move.to && (next.promo || null) === (move.promo || null);
  if (!same) {
    while (s.game.moves.length > s.view) s.game.undo();
    if (!s.game.play(move)) return;
  }
  s.view++;
  moveSound(s.game.moves[s.view - 1]);
  save();
  render(dragged ? move.to : -1);
}

function openAnalysis(game = null, view = 0, flipped = false) {
  stopThinking();
  if (game) {
    state.analysis = { game: new Game(game.startFen), view, flipped };
    for (const m of game.moves) state.analysis.game.play(m.uci);
  }
  state.mode = 'analysis';
  save();
  render();
}

// Keeps the engine on the position on screen; called after every render.
async function analyse() {
  const s = state.analysis;
  const pos = viewed();
  if (state.mode !== 'analysis' || !state.engineOn || !state.engineReady || !pos.legalMoves().length) {
    if (state.analysing) { state.analysing = ''; engine.stop(); }
    if (state.mode === 'analysis') { state.lines = []; renderLines(); }
    return;
  }
  const moves = s.game.moves.slice(0, s.view).map((m) => m.uci);
  const key = `${s.game.startFen}|${moves.join(' ')}`;
  if (key === state.analysing) return;
  state.analysing = key;
  state.lines = [];
  renderLines();
  try {
    const res = await engine.search({ fen: s.game.startFen, moves, movetime: ANALYSIS_MS, multipv: ANALYSIS_LINES }, (info) => {
      if (state.analysing !== key) return;
      state.lines[info.multipv - 1] = info;
      if (info.multipv === 1) remember(pos, info);
      scheduleLines();
    });
    if (state.analysing !== key) return;
    remember(pos, res);
    if (!state.lines.length && res.score) state.lines = [res];
    scheduleLines();
  } catch (e) {
    if (state.analysing === key) engineFailed(e);
  }
}

let linesQueued = false;
function scheduleLines() {
  if (linesQueued) return;
  linesQueued = true;
  setTimeout(() => { linesQueued = false; if (state.mode === 'analysis') { renderBoard(); renderEval(); renderLines(); } }, 80);
}

function loadText(text) {
  const t = text.trim();
  if (!t) throw new Error('Paste a FEN or a PGN first.');
  if (/^\s*([pnbrqk1-8]+\/){7}/i.test(t)) { checkPosition(t); return new Game(t); }
  const { tags, sans } = parsePgn(t);
  if (!sans.length) throw new Error('No moves found.');
  return replay(tags.FEN || START_FEN, sans);
}

function checkPosition(fen) {
  const p = new Position(fen);
  if (p.board.filter((x) => x === 'K').length !== 1 || p.board.filter((x) => x === 'k').length !== 1) throw new Error('Each side needs one king.');
  if (p.inCheck(other(p.turn))) throw new Error('The side not to move is in check.');
  return p;
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

// Latest known evaluation at or before the position on screen, White's view.
function latestEval() {
  const s = cur();
  for (let i = s.view; i >= 0; i--) {
    const e = state.evals.get(s.game.positions[i].fen());
    if (e) return { ...e, cp: whiteScore(e.score, e.turn), ply: i };
    if (state.mode === 'analysis') break;
  }
  return null;
}

function render(noSlide = -1) {
  document.body.dataset.mode = state.mode;
  $('setupPane').hidden = state.mode !== 'setup';
  $('gamePane').hidden = state.mode === 'setup';
  $('navPlay').classList.toggle('active', state.mode !== 'analysis');
  $('navAnalysis').classList.toggle('active', state.mode === 'analysis');
  if (state.mode !== 'play' || !atLive()) $('gameOver').hidden = true;
  renderBoard(noSlide);
  renderCards();
  renderEval();
  if (state.mode === 'setup') renderSetup();
  else {
    renderStatus();
    renderLines();
    renderMoves();
    renderButtons();
  }
  analyse();
}

function renderBoard(noSlide = -1) {
  const s = cur();
  const pos = viewed();
  const last = s.view > 0 ? s.game.moves[s.view - 1] : null;
  const interactive = state.mode === 'analysis' || canMove();
  const arrows = [];
  if (state.mode === 'play' && state.hint?.to >= 0 && atLive()) arrows.push({ ...state.hint, color: '#5fae57' });
  if (state.mode === 'analysis' && state.lines[0]?.pv) {
    const best = pos.legalMoves().find((m) => moveToUci(m) === state.lines[0].pv[0]);
    if (best) arrows.push({ from: best.from, to: best.to, color: '#4b8fd6', opacity: 0.7 });
  }
  board.update({
    pos, last, arrows, flipped: s.flipped,
    legal: interactive ? pos.legalMoves() : [],
    side: interactive ? pos.turn : null,
  }, { noSlide });
}

function renderCards() {
  const s = cur();
  const caps = captures(s.game.positions[0], viewed());
  const low = s.flipped ? 'b' : 'w';
  for (const [id, color] of [['bottomCard', low], ['topCard', other(low)]]) {
    const bot = state.mode !== 'analysis' && color !== state.player;
    const name = state.mode === 'analysis' ? (color === 'w' ? 'White' : 'Black') : bot ? 'Endgame' : 'You';
    const sub = bot ? `Level ${state.level} · ${lvl().name}` : '';
    let taken = '', prev = '';
    for (const t of caps[color]) {
      taken += `<span class="cap${prev && prev !== t ? ' gap' : ''}${color === 'w' ? ' dark' : ''}">${pieceImg(color === 'w' ? t : t.toUpperCase(), settings.pieces)}</span>`;
      prev = t;
    }
    const lead = caps.lead * (color === 'w' ? 1 : -1);
    $(id).innerHTML = `<div class="avatar ${bot ? 'bot' : ''}">${pieceImg(color === 'w' ? 'K' : 'k', settings.pieces)}</div>
      <div class="player-text"><div class="player-name">${name}${sub ? ` <small>${sub}</small>` : ''}</div>
      <div class="taken">${taken}${lead > 0 ? `<b>+${lead}</b>` : ''}</div></div>
      ${bot && state.thinking ? '<div class="thinking" aria-label="Thinking"><i></i><i></i><i></i></div>' : ''}`;
    $(id).classList.toggle('to-move', state.mode !== 'setup' && !isOver() && viewed().turn === color);
  }
}

function renderEval() {
  // Never while playing: the bar would give away how the game stands.
  document.body.classList.toggle('no-eval', state.mode !== 'analysis' || !settings.evalBar);
  const res = atLive() ? result() : null;
  if (res?.reason === 'checkmate') drawEvalBar($('evalBar'), res.result === '1-0' ? 1e5 : -1e5, cur().flipped, res.result);
  else if (res?.result === '1/2-1/2') drawEvalBar($('evalBar'), 0, cur().flipped, '½');
  else drawEvalBar($('evalBar'), latestEval()?.cp ?? null, cur().flipped);
}

function renderStatus() {
  const res = atLive() ? result() : null;
  let text, cls = '';
  if (state.mode === 'analysis') {
    text = res ? { checkmate: 'Checkmate' }[res.reason] || `Draw: ${res.reason}` : 'Analysis';
    cls = 'plain';
  } else if (res) { text = describe(res).title; cls = 'over'; }
  else if (!state.engineReady) { text = 'Loading engine…'; cls = 'busy'; }
  else if (!atLive()) { text = `Looking back: move ${Math.ceil(cur().view / 2)}`; cls = 'busy'; }
  else if (state.thinking) { text = 'Endgame is thinking…'; cls = 'busy'; }
  else text = cur().game.pos.inCheck() ? 'Your move: you are in check' : 'Your move';
  $('status').className = `pane-head ${cls}`;
  $('statusText').textContent = text;
  $('engineSwitch').hidden = state.mode !== 'analysis';
}

function renderLines() {
  const box = $('lines');
  const pos = viewed();
  if (state.mode === 'analysis') {
    if (!state.engineOn) { box.innerHTML = '<div class="line off">Engine is off</div>'; return; }
    if (!pos.legalMoves().length) { box.innerHTML = ''; return; }
    const want = Math.min(ANALYSIS_LINES, pos.legalMoves().length);
    let html = '';
    for (let i = 0; i < want; i++) {
      const l = state.lines[i];
      if (!l) { html += '<div class="line"><b class="score">…</b></div>'; continue; }
      const cp = whiteScore(l.score, pos.turn);
      html += `<div class="line"><b class="score ${cp >= 0 ? 'w' : 'b'}">${formatCp(cp)}</b><span>${pvToSan(pos, l.pv, 12)}</span></div>`;
    }
    const d = state.lines[0];
    box.innerHTML = html + `<div class="line-info">${d ? `Depth ${d.depth}${d.nps ? ` · ${(d.nps / 1e6).toFixed(1)} M positions/s` : ''}` : 'Starting…'}</div>`;
    return;
  }
  const e = settings.engineLine ? latestEval() : null;
  if (state.hint === 'pending') box.innerHTML = '<div class="line off">Looking for a hint…</div>';
  else if (e) {
    box.innerHTML = `<div class="line"><b class="score ${e.cp >= 0 ? 'w' : 'b'}">${formatCp(e.cp)}</b><span>${pvToSan(cur().game.positions[e.ply], e.pv, 8)}</span></div>`;
  } else box.innerHTML = '';
}

function renderMoves() {
  const s = cur();
  const g = s.game;
  $('opening').textContent = openingsOf(g).openings[s.view] || '';
  const box = $('moves');
  if (!g.moves.length) {
    box.innerHTML = `<p class="empty">${state.mode === 'analysis' ? 'Move the pieces for either side, or load a game.' : 'Moves will appear here.'}</p>`;
    return;
  }
  const first = g.positions[0];
  const offset = first.turn === 'b' ? 1 : 0;
  const cell = (i) => (g.moves[i] ? `<button class="mv${i + 1 === s.view ? ' current' : ''}" data-ply="${i + 1}">${g.moves[i].san}</button>` : '<span></span>');
  let html = '';
  for (let row = 0; row * 2 - offset < g.moves.length; row++) {
    const i = row * 2 - offset;
    html += `<div class="move-row"><span class="num">${first.fullmove + row}.</span>${i < 0 ? '<span class="mv dots">…</span>' : cell(i)}${cell(i + 1)}</div>`;
  }
  const res = result();
  if (res) html += `<div class="move-result">${res.result.replace('1/2-1/2', '½–½')}</div>`;
  box.innerHTML = html;
  scrollToCurrent(box);
}

// Scrolls only the list, never the page.
function scrollToCurrent(box) {
  const c = box.querySelector('.current');
  if (!c) { box.scrollTop = box.scrollLeft = 0; return; }
  const a = c.getBoundingClientRect(), b = box.getBoundingClientRect();
  box.scrollTop += Math.min(0, a.top - b.top - 30) + Math.max(0, a.bottom - b.bottom + 30);
  box.scrollLeft += a.left - b.left - b.width / 2;
}

function renderButtons() {
  const n = cur().game.moves.length;
  const over = isOver();
  $('hintBtn').disabled = !state.engineReady || !canMove() || state.hint === 'pending';
  $('undoBtn').disabled = state.mode === 'analysis' ? !n : !playerMoves();
  $('drawBtn').disabled = $('resignBtn').disabled = over || !n;
  $('playHereBtn').disabled = !viewed().legalMoves().length;
  $('first').disabled = $('prev').disabled = cur().view === 0;
  $('next').disabled = $('last').disabled = atLive();
}

function describe(res) {
  const winner = res.result === '1-0' ? 'w' : res.result === '0-1' ? 'b' : null;
  if (!winner) return { title: 'Draw', reason: `By ${res.reason}` };
  return { title: winner === state.player ? 'You won!' : 'Endgame won', reason: `By ${res.reason}` };
}

function showGameOver() {
  const d = describe(result());
  $('resultTitle').textContent = d.title;
  $('resultReason').textContent = d.reason;
  $('gameOver').hidden = false;
}

function renderSetup() {
  $('levels').innerHTML = LEVELS.map((l, i) => `<button type="button" class="level" role="radio" data-level="${i + 1}" aria-checked="${i + 1 === state.level}">
    <span class="level-no">${i + 1}</span><span class="level-text"><b>${l.name}</b><small>${l.desc}</small></span></button>`).join('');
  $('pickW').innerHTML = pieceImg('K', settings.pieces);
  $('pickB').innerHTML = pieceImg('k', settings.pieces);
  $('pickR').innerHTML = `<i style="background-image:url('${pieceUrl('K', settings.pieces)}')"></i><i style="background-image:url('${pieceUrl('k', settings.pieces)}')"></i>`;
}

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

function goTo(ply) {
  const s = cur();
  ply = Math.max(0, Math.min(s.game.moves.length, ply));
  if (ply === s.view) return;
  if (ply > 0 && Math.abs(ply - s.view) === 1) moveSound(s.game.moves[ply - 1]);
  s.view = ply;
  render();
}

function openSetup() {
  stopThinking();
  state.mode = 'setup';
  render();
}

function flip() {
  cur().flipped = !cur().flipped;
  save();
  render();
}

function pgn() {
  const bot = `Endgame (level ${state.level})`;
  const res = result();
  const tags = state.mode === 'analysis' ? { Event: 'Analysis' } : {
    White: state.player === 'w' ? 'You' : bot, Black: state.player === 'b' ? 'You' : bot,
    ...(state.outcome ? { Termination: state.outcome.reason } : {}),
  };
  return cur().game.pgn({ ...tags, Result: res ? res.result : '*' });
}

$('setupPane').addEventListener('submit', (e) => {
  e.preventDefault();
  const fen = $('fenInput').value.trim();
  $('fenError').textContent = '';
  if (fen) {
    try {
      if (!checkPosition(fen).legalMoves().length) throw new Error('The game is already over in that position.');
    } catch (err) {
      $('fenError').textContent = `This position can't be played. ${err.message}`;
      return;
    }
  }
  newGame({ color: new FormData(e.target).get('color'), fen });
});
$('levels').onclick = (e) => {
  const b = e.target.closest('[data-level]');
  if (!b) return;
  state.level = +b.dataset.level;
  const top = $('levels').scrollTop;
  renderSetup();
  $('levels').scrollTop = top;
  renderCards();
};
$('levels').onkeydown = (e) => {
  const d = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
  if (!d) return;
  e.preventDefault();
  state.level = Math.max(1, Math.min(LEVELS.length, state.level + d));
  renderSetup();
  renderCards();
  $('levels').querySelector('[aria-checked="true"]').focus();
};

$('navPlay').onclick = () => {
  if (state.mode === 'play') return;
  if (!state.started) { openSetup(); return; }
  stopThinking();
  state.mode = 'play';
  render();
  if (isOver()) showGameOver();
  else engineTurn();
};
$('navAnalysis').onclick = () => { if (state.mode !== 'analysis') openAnalysis(); };
$('toAnalysis').onclick = () => openAnalysis(state.play.game, state.play.view, state.play.flipped);
$('settingsBtn').onclick = openSettings;
$('first').onclick = () => goTo(0);
$('prev').onclick = () => goTo(cur().view - 1);
$('next').onclick = () => goTo(cur().view + 1);
$('last').onclick = () => goTo(cur().game.moves.length);
$('newBtn').onclick = () => (state.mode === 'analysis' ? openAnalysis(new Game()) : openSetup());
$('hintBtn').onclick = hint;
$('undoBtn').onclick = takeBack;
$('drawBtn').onclick = offerDraw;
$('resignBtn').onclick = resign;
$('flipBtn').onclick = flip;
$('copyPgn').onclick = () => copy(pgn(), 'PGN');
$('copyFen').onclick = () => copy(viewed().fen(), 'FEN');
$('playHereBtn').onclick = () => { const p = viewed(); newGame({ color: p.turn, fen: p.fen() }); };
$('engineOn').onchange = (e) => { state.engineOn = e.target.checked; render(); };
$('resultClose').onclick = () => { $('gameOver').hidden = true; };
$('overNewBtn').onclick = openSetup;
$('rematchBtn').onclick = () => newGame({ color: other(state.player), fen: state.play.game.startFen });
$('reviewBtn').onclick = () => {
  localStorage.setItem('endgame.review.game', JSON.stringify({ pgn: pgn(), side: state.player }));
  location.href = 'review.html?src=local';
};
$('moves').onclick = (e) => {
  const b = e.target.closest('[data-ply]');
  if (b) goTo(+b.dataset.ply);
};
$('loadBtn').onclick = () => { $('loadError').textContent = ''; $('loadDialog').showModal(); };
$('loadDialog').querySelector('form').addEventListener('submit', (e) => {
  if (e.submitter?.value !== 'ok') return;
  try {
    const g = loadText($('loadText').value);
    openAnalysis(g, 0, g.pos.turn === 'b' && !g.moves.length);
  } catch (err) {
    e.preventDefault();
    $('loadError').textContent = err.message;
  }
});

document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, select, textarea, dialog[open], .levels') || e.metaKey || e.ctrlKey || e.altKey) return;
  const keys = {
    ArrowLeft: () => goTo(cur().view - 1), ArrowRight: () => goTo(cur().view + 1),
    ArrowUp: () => goTo(0), Home: () => goTo(0), ArrowDown: () => goTo(cur().game.moves.length), End: () => goTo(cur().game.moves.length),
    f: flip, h: hint, u: takeBack, n: () => $('newBtn').click(), Escape: () => board.deselect(),
  };
  const f = keys[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (!f || state.mode === 'setup') return;
  e.preventDefault();
  f();
});
onSettings((key) => { if (['pieces', 'evalBar', 'engineLine'].includes(key)) render(); });

// ---------------------------------------------------------------------------
// Start
// ---------------------------------------------------------------------------

paintIcons();
load();
if (location.hash === '#analysis') state.mode = 'analysis';
else if (state.started) state.mode = 'play';
render();
if (state.mode === 'play' && isOver()) showGameOver();
engine.init().then(() => {
  state.engineReady = true;
  render();
  engineTurn();
}, (e) => toast(`Could not load the engine: ${e.message}`, 8000));
