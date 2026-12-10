import { Game, Position, START_FEN, fileOf, rankOf, sqName, moveToUci } from './chess.js';
import { pieceSvg } from './pieces.js';
import * as engine from './engine.js';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

// `random` is the chance of playing a random legal move instead of the engine's
// choice, which is what makes the lowest levels beatable.
const LEVELS = [
  { name: 'Beginner', depth: 1, random: 0.45, desc: 'Barely looks ahead and blunders often. A gentle start.' },
  { name: 'Novice', depth: 1, random: 0.2, desc: 'Sees one move ahead, with frequent mistakes.' },
  { name: 'Casual', depth: 2, random: 0.08, desc: 'Spots simple tactics but still slips up.' },
  { name: 'Club', depth: 4, random: 0.02, desc: 'Solid club player. Punishes loose pieces.' },
  { name: 'Strong', depth: 6, desc: 'Calculates six plies deep. A real fight.' },
  { name: 'Expert', depth: 9, movetime: 2000, desc: 'Deep search, up to two seconds a move.' },
  { name: 'Master', movetime: 1000, desc: 'Full strength with one second per move.' },
  { name: 'Maximum', movetime: 3000, desc: 'Full strength with three seconds per move. Good luck.' },
];
const HINT_MS = 800;
const MIN_BOT_DELAY_MS = 450;
const STORE_KEY = 'endgame.gui.v1';
const PIECE_VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

const state = {
  game: new Game(),
  player: 'w',
  level: 4,
  outcome: null, // { result, reason } when the game ended by resignation or agreement
  viewPly: 0, // which position is on screen
  flipped: false,
  selected: -1,
  thinking: false,
  searchToken: 0,
  hintToken: 0,
  hint: null, // { from, to }
  evals: [], // evals[ply] = { score, depth, pv, fromSide } after the engine searched
  engineName: 'Endgame',
  engineReady: false,
  theme: 'classic',
  showEval: true,
  showLegal: true,
  sound: true,
  lastAnimatedPly: -1,
};

const $ = (id) => document.getElementById(id);
const boardEl = $('board');

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

function save() {
  const g = state.game;
  localStorage.setItem(STORE_KEY, JSON.stringify({
    startFen: g.startFen,
    moves: g.moves.map((m) => m.uci),
    player: state.player,
    level: state.level,
    outcome: state.outcome,
    flipped: state.flipped,
    theme: state.theme,
    sound: state.sound,
    showEval: state.showEval,
    showLegal: state.showLegal,
  }));
}

function load() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null');
    if (!s) return false;
    state.theme = ['classic', 'green', 'slate', 'sand'].includes(s.theme) ? s.theme : 'classic';
    state.showEval = s.showEval !== false;
    state.showLegal = s.showLegal !== false;
    state.sound = s.sound !== false;
    state.level = s.level || 4;
    if (!s.startFen) return false;
    const g = new Game(s.startFen);
    for (const uci of s.moves || []) if (!g.play(uci)) break;
    state.game = g;
    state.player = s.player === 'b' ? 'b' : 'w';
    state.outcome = s.outcome || null;
    state.flipped = !!s.flipped;
    state.viewPly = g.moves.length;
    state.lastAnimatedPly = g.moves.length;
    return true;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Engine API
// ---------------------------------------------------------------------------

const engineMoves = () => state.game.moves.map((m) => m.uci);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function stopSearch() {
  if (state.thinking || state.hint === 'pending') engine.stop();
  state.searchToken++;
  state.hintToken++;
  state.thinking = false;
  if (state.hint === 'pending') state.hint = null;
}

async function engineTurn() {
  const g = state.game;
  if (!state.engineReady || isOver() || g.pos.turn === state.player) return;
  const token = ++state.searchToken;
  const lvl = LEVELS[state.level - 1];
  const started = performance.now();
  state.thinking = true;
  render();

  let res;
  try {
    res = await engine.search({
      fen: g.startFen, moves: engineMoves(), depth: lvl.depth || 0, movetime: lvl.movetime || 0,
    });
  } catch (e) {
    if (token !== state.searchToken) return;
    state.thinking = false;
    render();
    toast(`Engine error: ${e.message}`, 5000);
    return;
  }
  const elapsed = performance.now() - started;
  if (elapsed < MIN_BOT_DELAY_MS) await sleep(MIN_BOT_DELAY_MS - elapsed);
  if (token !== state.searchToken) return;

  let uci = res.bestmove;
  const legal = g.pos.legalMoves();
  if (lvl.random && Math.random() < lvl.random) {
    uci = moveToUci(legal[Math.floor(Math.random() * legal.length)]);
  }
  if (!g.findMove(uci)) uci = moveToUci(legal[0]);

  if (res.score) {
    state.evals[g.moves.length] = { score: res.score, depth: res.depth, pv: res.pv || [], side: g.pos.turn };
  }
  state.thinking = false;
  makeMove(uci);
}

async function requestHint() {
  const g = state.game;
  if (!state.engineReady || isOver() || g.pos.turn !== state.player || state.thinking || !atLive()) return;
  const token = ++state.hintToken;
  state.hint = 'pending';
  render();
  try {
    const res = await engine.search({ fen: g.startFen, moves: engineMoves(), movetime: HINT_MS });
    if (token !== state.hintToken) return;
    const m = g.findMove(res.bestmove);
    state.hint = m ? { from: m.from, to: m.to } : null;
    if (res.score) state.evals[g.moves.length] = { score: res.score, depth: res.depth, pv: res.pv || [], side: g.pos.turn };
    if (m) toast(`Hint: ${g.pos.san(m)}`);
  } catch (e) {
    if (token !== state.hintToken) return;
    state.hint = null;
    toast(`Engine error: ${e.message}`, 4000);
  }
  render();
}

// ---------------------------------------------------------------------------
// Game flow
// ---------------------------------------------------------------------------

const atLive = () => state.viewPly === state.game.moves.length;

function isOver() {
  return !!state.outcome || state.game.status().over;
}

function result() {
  if (state.outcome) return state.outcome;
  const st = state.game.status();
  return st.over ? { result: st.result, reason: st.reason } : null;
}

function makeMove(move) {
  const g = state.game;
  const rec = g.play(move);
  if (!rec) return false;
  if (move.dragged) rec.dragged = true;
  state.selected = -1;
  state.hint = null;
  state.hintToken++;
  state.viewPly = g.moves.length;
  playMoveSound(rec, g.pos);
  save();
  render();
  if (isOver()) {
    sound('end');
    showGameOver();
  } else if (g.pos.turn !== state.player) {
    engineTurn();
  }
  return true;
}

function newGame({ color, level, fen }) {
  stopSearch();
  state.player = color === 'random' ? (Math.random() < 0.5 ? 'w' : 'b') : color;
  state.level = level;
  state.game = new Game(fen || START_FEN);
  state.outcome = null;
  state.evals = [];
  state.flipped = state.player === 'b';
  state.selected = -1;
  state.hint = null;
  state.viewPly = 0;
  state.lastAnimatedPly = 0;
  $('gameOver').hidden = true;
  engine.newGame();
  save();
  render();
  sound('start');
  engineTurn();
}

function takeBack() {
  const g = state.game;
  const playerMoves = g.moves.filter((_, i) => g.positions[i].turn === state.player).length;
  if (!playerMoves) return;
  stopSearch();
  state.outcome = null;
  $('gameOver').hidden = true;
  g.undo();
  while (g.moves.length && g.pos.turn !== state.player) g.undo();
  state.evals.length = Math.min(state.evals.length, g.moves.length + 1);
  state.viewPly = g.moves.length;
  state.lastAnimatedPly = g.moves.length;
  state.selected = -1;
  state.hint = null;
  save();
  render();
  engineTurn();
}

function resign() {
  if (isOver()) return;
  stopSearch();
  state.outcome = { result: state.player === 'w' ? '0-1' : '1-0', reason: 'resignation' };
  save();
  render();
  sound('end');
  showGameOver();
}

function offerDraw() {
  if (isOver()) return;
  const g = state.game;
  // The engine accepts when it does not think it is better and the game has gone on a while.
  let last = null;
  for (let i = state.evals.length - 1; i >= 0; i--) if (state.evals[i]) { last = state.evals[i]; break; }
  const engineSide = state.player === 'w' ? 'b' : 'w';
  const engineScore = last ? whiteCp(last) * (engineSide === 'w' ? 1 : -1) : 0;
  if (g.moves.length >= 30 && engineScore <= 30) {
    stopSearch();
    state.outcome = { result: '1/2-1/2', reason: 'agreement' };
    save();
    render();
    sound('end');
    showGameOver();
  } else {
    toast(g.moves.length < 30 ? `${shortName()} declines: it's too early for a draw.` : `${shortName()} declines the draw.`);
  }
}

// ---------------------------------------------------------------------------
// Evaluation helpers
// ---------------------------------------------------------------------------

// Centipawns from White's point of view; mates map to ±(10000 - distance).
function whiteCp(e) {
  const sign = e.side === 'w' ? 1 : -1;
  const v = e.score.type === 'mate' ? (e.score.value > 0 ? 10000 - e.score.value : -10000 - e.score.value) : e.score.value;
  return v * sign;
}

function evalText(e) {
  const sign = e.side === 'w' ? 1 : -1;
  if (e.score.type === 'mate') {
    const n = e.score.value * sign;
    return n === 0 ? '#' : `${n > 0 ? '' : '-'}M${Math.abs(n)}`;
  }
  const cp = e.score.value * sign;
  return `${cp > 0 ? '+' : ''}${(cp / 100).toFixed(1)}`;
}

function latestEval(upto) {
  for (let i = Math.min(upto, state.evals.length - 1); i >= 0; i--) if (state.evals[i]) return { e: state.evals[i], ply: i };
  return null;
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

const shortName = () => {
  const n = state.engineName.split(' ')[0] || 'Endgame';
  return n[0].toUpperCase() + n.slice(1);
};

function displayIndexToSquare(i) {
  const col = i % 8;
  const row = Math.floor(i / 8);
  return state.flipped ? row * 8 + (7 - col) : (7 - row) * 8 + col;
}

function squareToDisplay(sq) {
  const f = fileOf(sq);
  const r = rankOf(sq);
  return state.flipped ? { col: 7 - f, row: r } : { col: f, row: 7 - r };
}

function canInteract() {
  const g = state.game;
  return atLive() && !isOver() && !state.thinking && g.pos.turn === state.player;
}

function render() {
  const g = state.game;
  const pos = g.positions[state.viewPly];
  const lastMove = state.viewPly > 0 ? g.moves[state.viewPly - 1] : null;
  const interactive = canInteract();
  const targets = new Map();
  if (interactive && state.selected >= 0 && state.showLegal) {
    for (const m of pos.legalMoves()) if (m.from === state.selected) targets.set(m.to, m);
  }
  const checkSq = pos.inCheck() ? pos.kingSquare(pos.turn) : -1;

  boardEl.dataset.theme = state.theme;
  const frag = document.createDocumentFragment();
  for (let i = 0; i < 64; i++) {
    const sq = displayIndexToSquare(i);
    const el = document.createElement('div');
    el.className = 'sq' + (((fileOf(sq) + rankOf(sq)) & 1) === 0 ? ' dark' : '');
    el.dataset.sq = sq;
    if (lastMove && (lastMove.from === sq || lastMove.to === sq)) el.classList.add('last');
    if (sq === state.selected) el.classList.add('sel');
    if (sq === checkSq) el.classList.add('check');
    if (i % 8 === 0) el.insertAdjacentHTML('beforeend', `<span class="coord rank">${rankOf(sq) + 1}</span>`);
    if (i >= 56) el.insertAdjacentHTML('beforeend', `<span class="coord file">${'abcdefgh'[fileOf(sq)]}</span>`);
    const p = pos.board[sq];
    if (p) {
      const pe = document.createElement('div');
      const mine = interactive && (p === p.toUpperCase() ? 'w' : 'b') === state.player;
      pe.className = 'piece' + (mine ? ' mine' : '');
      pe.innerHTML = pieceSvg(p);
      el.appendChild(pe);
    }
    if (targets.has(sq)) {
      el.insertAdjacentHTML('beforeend', targets.get(sq).captured ? '<span class="ring"></span>' : '<span class="dot"></span>');
    }
    frag.appendChild(el);
  }
  boardEl.replaceChildren(frag);

  animateIfNeeded(lastMove);
  renderArrows();
  renderCards(pos);
  renderEval();
  renderMoves();
  renderStatus();
  renderButtons();
}

function squareEl(sq) {
  return boardEl.querySelector(`.sq[data-sq="${sq}"]`);
}

// Slide the piece that just moved from its origin square.
function animateIfNeeded(lastMove) {
  const ply = state.viewPly;
  if (!lastMove || ply !== state.lastAnimatedPly + 1 || ply !== state.game.moves.length) {
    state.lastAnimatedPly = state.game.moves.length === ply ? ply : state.lastAnimatedPly;
    return;
  }
  state.lastAnimatedPly = ply;
  if (lastMove.dragged) return;
  const slide = (from, to) => {
    const pe = squareEl(to)?.querySelector('.piece');
    if (!pe) return;
    const a = squareToDisplay(from);
    const b = squareToDisplay(to);
    const size = boardEl.clientWidth / 8;
    pe.style.transform = `translate(${(a.col - b.col) * size}px, ${(a.row - b.row) * size}px)`;
    pe.getBoundingClientRect();
    pe.classList.add('moving');
    requestAnimationFrame(() => { pe.style.transform = ''; });
    pe.addEventListener('transitionend', () => pe.classList.remove('moving'), { once: true });
  };
  slide(lastMove.from, lastMove.to);
  if (lastMove.flag === 'castle') {
    const kside = lastMove.to > lastMove.from;
    slide(kside ? lastMove.from + 3 : lastMove.from - 4, kside ? lastMove.from + 1 : lastMove.from - 1);
  }
}

function renderArrows() {
  const svg = $('arrows');
  const h = state.hint;
  if (!h || h === 'pending' || !atLive()) { svg.innerHTML = ''; return; }
  const a = squareToDisplay(h.from);
  const b = squareToDisplay(h.to);
  const x1 = a.col + 0.5, y1 = a.row + 0.5, x2 = b.col + 0.5, y2 = b.row + 0.5;
  const len = Math.hypot(x2 - x1, y2 - y1);
  const ux = (x2 - x1) / len, uy = (y2 - y1) / len;
  const head = 0.32;
  const ex = x2 - ux * head, ey = y2 - uy * head;
  const px = -uy, py = ux;
  svg.innerHTML = `
    <g fill="rgba(98, 190, 120, .82)" stroke="none">
      <path d="M${x1 + px * 0.08} ${y1 + py * 0.08} L${ex + px * 0.08} ${ey + py * 0.08} L${ex + px * 0.08} ${ey + py * 0.08}
               L${ex + px * 0.22} ${ey + py * 0.22} L${x2} ${y2} L${ex - px * 0.22} ${ey - py * 0.22}
               L${ex - px * 0.08} ${ey - py * 0.08} L${x1 - px * 0.08} ${y1 - py * 0.08} Z"/>
    </g>`;
}

function countPieces(pos) {
  const count = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
  for (const p of pos.board) {
    if (!p || p.toLowerCase() === 'k') continue;
    count[p === p.toUpperCase() ? 'w' : 'b'][p.toLowerCase()]++;
  }
  return count;
}

// Captured pieces are counted against the game's own start position.
function materialInfo(pos) {
  const initial = countPieces(state.game.positions[0]);
  const count = countPieces(pos);
  let score = 0;
  for (const c of ['w', 'b']) {
    for (const t of ['p', 'n', 'b', 'r', 'q']) score += PIECE_VALUE[t] * count[c][t] * (c === 'w' ? 1 : -1);
  }
  // Pieces of colour c that are missing from the board, i.e. captured by the other side.
  const missing = (c) => {
    const out = [];
    let extraPromoted = 0;
    for (const t of ['q', 'r', 'b', 'n']) extraPromoted += Math.max(0, count[c][t] - initial[c][t]);
    for (const t of ['q', 'r', 'b', 'n', 'p']) {
      let n = Math.max(0, initial[c][t] - count[c][t]);
      if (t === 'p') n = Math.max(0, n - extraPromoted);
      for (let i = 0; i < n; i++) out.push(t);
    }
    return out;
  };
  return { score, capturedBy: { w: missing('b'), b: missing('w') } };
}

function renderCards(pos) {
  const bottomColor = state.flipped ? 'b' : 'w';
  const mat = materialInfo(pos);
  const lvl = LEVELS[state.level - 1];
  for (const [id, color] of [['bottomCard', bottomColor], ['topCard', bottomColor === 'w' ? 'b' : 'w']]) {
    const card = $(id);
    const isPlayer = color === state.player;
    card.classList.toggle('bot', !isPlayer);
    card.classList.toggle('is-thinking', !isPlayer && state.thinking);
    card.classList.toggle('to-move', !isOver() && atLive() && state.game.pos.turn === color);
    card.querySelector('.avatar').innerHTML = pieceSvg(color === 'w' ? 'K' : 'k');
    card.querySelector('.player-name').textContent = isPlayer ? 'You' : shortName();
    card.querySelector('.player-sub').textContent = isPlayer
      ? (color === 'w' ? 'White' : 'Black')
      : `${color === 'w' ? 'White' : 'Black'} · Level ${state.level} · ${lvl.name}`;
    const caps = mat.capturedBy[color];
    const enemy = color === 'w' ? (t) => t : (t) => t.toUpperCase();
    let html = '';
    let prev = null;
    for (const t of caps) {
      if (prev && prev !== t) html += '<span class="cap-gap"></span>';
      html += `<span class="cap">${pieceSvg(enemy(t))}</span>`;
      prev = t;
    }
    const adv = mat.score * (color === 'w' ? 1 : -1);
    if (adv > 0) html += `<span class="adv">+${adv}</span>`;
    card.querySelector('.captures').innerHTML = html;
  }
}

function renderEval() {
  document.body.classList.toggle('no-eval', !state.showEval);
  const bar = $('evalBar');
  const fill = $('evalFill');
  const label = $('evalLabel');
  const le = latestEval(state.viewPly);
  bar.classList.toggle('flipped', state.flipped);
  let cp = 0;
  let text = '0.0';
  const res = state.viewPly === state.game.moves.length ? result() : null;
  if (res && res.reason === 'checkmate') {
    cp = res.result === '1-0' ? 10000 : -10000;
    text = res.result === '1-0' ? '1-0' : '0-1';
  } else if (res && res.result === '1/2-1/2') {
    text = '½';
  } else if (le) {
    cp = whiteCp(le.e);
    text = evalText(le.e).replace('+', '');
  }
  // Map to 0..100 for White's share of the bar.
  const white = Math.abs(cp) >= 9000 ? (cp > 0 ? 100 : 0) : 50 + 50 * (2 / (1 + Math.exp(-cp / 250)) - 1);
  fill.style.height = `${white}%`;
  // Put the label on the winning side's end of the bar.
  const whiteAhead = cp >= 0;
  const labelAtBottom = state.flipped ? !whiteAhead : whiteAhead;
  label.textContent = text;
  label.classList.toggle('top', !labelAtBottom);
  label.style.color = whiteAhead ? '#333' : '#ddd';
}

function renderMoves() {
  const g = state.game;
  const box = $('moves');
  if (!g.moves.length) {
    box.innerHTML = '<div class="moves-empty">Moves will appear here.</div>';
    return;
  }
  const first = g.positions[0];
  let html = '';
  let num = first.fullmove;
  let i = 0;
  if (first.turn === 'b') {
    html += `<div class="move-row"><span class="move-no">${num}.</span><span class="mv empty">…</span>${mvBtn(0)}</div>`;
    i = 1;
    num++;
  }
  for (; i < g.moves.length; i += 2) {
    html += `<div class="move-row"><span class="move-no">${num}.</span>${mvBtn(i)}${i + 1 < g.moves.length ? mvBtn(i + 1) : '<span></span>'}</div>`;
    num++;
  }
  const res = result();
  if (res) html += `<div class="result-row">${res.result.replace('1/2-1/2', '½–½')}</div>`;
  box.innerHTML = html;
  const cur = box.querySelector('.mv.current');
  const horizontal = box.scrollWidth > box.clientWidth + 1 || getComputedStyle(box).display === 'flex';
  if (cur && horizontal) box.scrollLeft = cur.offsetLeft - box.clientWidth / 2;
  else if (cur) cur.scrollIntoView({ block: 'nearest' });
  else if (atLive()) { box.scrollTop = box.scrollHeight; box.scrollLeft = box.scrollWidth; }

  function mvBtn(idx) {
    const cls = idx + 1 === state.viewPly ? ' current' : '';
    return `<button class="mv${cls}" data-ply="${idx + 1}">${g.moves[idx].san}</button>`;
  }
}

function renderStatus() {
  const st = $('status');
  const text = $('statusText');
  const g = state.game;
  const res = result();
  st.className = 'status';
  if (res) {
    st.classList.add('over');
    text.textContent = describeResult(res).title;
  } else if (!state.engineReady) {
    st.classList.add('waiting');
    text.textContent = 'Loading engine…';
  } else if (!atLive()) {
    st.classList.add('waiting');
    text.textContent = `Reviewing move ${Math.ceil(state.viewPly / 2) || 0} — press → to return`;
  } else if (state.thinking) {
    st.classList.add('waiting');
    text.textContent = `${shortName()} is thinking…`;
  } else if (g.pos.turn === state.player) {
    text.textContent = g.pos.inCheck() ? 'Your move — you are in check' : 'Your move';
  } else {
    st.classList.add('waiting');
    text.textContent = `${shortName()} to move`;
  }

  const line = $('engineLine');
  const le = latestEval(state.viewPly);
  if (state.hint === 'pending') {
    line.innerHTML = 'Looking for a hint…';
  } else if (le && state.showEval) {
    line.innerHTML = `<b>${evalText(le.e)}</b> · depth ${le.e.depth ?? '?'} · ${pvToSan(le.ply, le.e.pv)}`;
  } else {
    line.textContent = `${LEVELS[state.level - 1].name} · ${LEVELS[state.level - 1].desc}`;
  }
}

function pvToSan(ply, pv) {
  const g = state.game;
  if (!g.positions[ply]) return '';
  const p = g.positions[ply].clone();
  const out = [];
  for (const uci of pv.slice(0, 8)) {
    const m = p.legalMoves().find((x) => moveToUci(x) === uci);
    if (!m) break;
    out.push(p.san(m));
    p.applyRaw(m);
  }
  return out.join(' ');
}

function renderButtons() {
  const g = state.game;
  const over = isOver();
  const playerMoves = g.moves.filter((_, i) => g.positions[i].turn === state.player).length;
  $('hintBtn').disabled = !state.engineReady || !canInteract() || state.hint === 'pending';
  $('undoBtn').disabled = !playerMoves;
  $('drawBtn').disabled = over || !g.moves.length;
  $('resignBtn').disabled = over || !g.moves.length;
  $('navFirst').disabled = $('navPrev').disabled = state.viewPly === 0;
  $('navNext').disabled = $('navLast').disabled = atLive();
  $('soundToggle').checked = state.sound;
  $('evalToggle').checked = state.showEval;
  $('legalToggle').checked = state.showLegal;
  document.querySelectorAll('#themeSwatches button').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.theme === state.theme)));
}

function describeResult(res) {
  const playerWon = (res.result === '1-0' && state.player === 'w') || (res.result === '0-1' && state.player === 'b');
  const draw = res.result === '1/2-1/2';
  let title;
  if (draw) title = 'Draw';
  else if (res.reason === 'resignation') title = 'You resigned';
  else title = playerWon ? 'You won' : `${shortName()} wins`;
  const reasons = {
    checkmate: playerWon ? 'by checkmate. Well played.' : 'by checkmate.',
    resignation: `${shortName()} wins by resignation.`,
    stalemate: 'by stalemate.',
    'insufficient material': 'by insufficient material.',
    'fifty-move rule': 'by the fifty-move rule.',
    'threefold repetition': 'by threefold repetition.',
    agreement: 'by agreement.',
  };
  let reason = reasons[res.reason] || '';
  if (res.reason !== 'resignation') reason = (draw ? 'Draw ' : playerWon ? 'You won ' : `${shortName()} won `) + reason;
  return { title, reason, playerWon, draw };
}

function showGameOver() {
  const res = result();
  if (!res) return;
  const d = describeResult(res);
  $('resultTitle').textContent = d.title;
  $('resultReason').textContent = d.reason;
  $('gameOver').hidden = false;
}

// ---------------------------------------------------------------------------
// Board input: click-to-move and drag-and-drop
// ---------------------------------------------------------------------------

let drag = null; // { from, ghost, startX, startY, moved, el }

function squareAtPoint(x, y) {
  const r = boardEl.getBoundingClientRect();
  if (x < r.left || y < r.top || x >= r.right || y >= r.bottom) return -1;
  const col = Math.floor(((x - r.left) / r.width) * 8);
  const row = Math.floor(((y - r.top) / r.height) * 8);
  return displayIndexToSquare(row * 8 + col);
}

function isOwnPiece(sq) {
  const p = state.game.pos.board[sq];
  return p && (p === p.toUpperCase() ? 'w' : 'b') === state.player;
}

function targetsFrom(from) {
  return state.game.pos.legalMoves().filter((m) => m.from === from);
}

function tryMove(from, to, dragged = false) {
  const moves = targetsFrom(from).filter((m) => m.to === to);
  if (!moves.length) return false;
  if (moves[0].promo) {
    showPromotion(from, to, dragged);
    return true;
  }
  makeMove({ from, to, promo: null, dragged });
  return true;
}

boardEl.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  $('promo').hidden = true;
  if (!canInteract()) {
    // Clicking the board while reviewing jumps back to the game.
    if (!atLive()) { state.viewPly = state.game.moves.length; render(); }
    return;
  }
  const sq = squareAtPoint(e.clientX, e.clientY);
  if (sq < 0) return;

  if (state.selected >= 0 && state.selected !== sq && !isOwnPiece(sq)) {
    if (tryMove(state.selected, sq)) return;
    state.selected = -1;
    render();
    return;
  }
  if (!isOwnPiece(sq)) return;

  const wasSelected = state.selected === sq;
  state.selected = sq;
  render();
  const pe = squareEl(sq).querySelector('.piece');
  const size = boardEl.clientWidth / 8;
  const ghost = document.createElement('div');
  ghost.className = 'drag-ghost';
  ghost.style.width = ghost.style.height = `${size}px`;
  ghost.innerHTML = pe.innerHTML;
  drag = { from: sq, ghost, startX: e.clientX, startY: e.clientY, moved: false, wasSelected, pe };
  boardEl.setPointerCapture(e.pointerId);
  e.preventDefault();
});

boardEl.addEventListener('pointermove', (e) => {
  if (!drag) return;
  if (!drag.moved && Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) < 4) return;
  if (!drag.moved) {
    drag.moved = true;
    document.body.appendChild(drag.ghost);
    drag.pe.classList.add('dragging');
  }
  drag.ghost.style.left = `${e.clientX}px`;
  drag.ghost.style.top = `${e.clientY}px`;
  const sq = squareAtPoint(e.clientX, e.clientY);
  boardEl.querySelectorAll('.sq.hover').forEach((el) => el.classList.remove('hover'));
  if (sq >= 0 && targetsFrom(drag.from).some((m) => m.to === sq)) squareEl(sq).classList.add('hover');
});

function endDrag(e, cancelled = false) {
  if (!drag) return;
  const d = drag;
  drag = null;
  d.ghost.remove();
  d.pe.classList.remove('dragging');
  boardEl.querySelectorAll('.sq.hover').forEach((el) => el.classList.remove('hover'));
  if (cancelled) { render(); return; }
  const sq = squareAtPoint(e.clientX, e.clientY);
  if (d.moved) {
    if (sq >= 0 && sq !== d.from && tryMove(d.from, sq, true)) return;
    render();
  } else if (d.wasSelected && sq === d.from) {
    state.selected = -1; // second click on the same piece deselects it
    render();
  }
}

boardEl.addEventListener('pointerup', (e) => endDrag(e));
boardEl.addEventListener('pointercancel', (e) => endDrag(e, true));
boardEl.addEventListener('contextmenu', (e) => e.preventDefault());

function showPromotion(from, to, dragged) {
  const promo = $('promo');
  const white = state.player === 'w';
  const d = squareToDisplay(to);
  const size = boardEl.clientWidth / 8;
  const downward = d.row === 0;
  promo.style.left = `${d.col * size}px`;
  promo.style.top = downward ? '0px' : '';
  promo.style.bottom = downward ? '' : '0px';
  promo.style.flexDirection = downward ? 'column' : 'column-reverse';
  promo.innerHTML = ['q', 'n', 'r', 'b']
    .map((t) => `<button data-p="${t}" title="${t}">${pieceSvg(white ? t.toUpperCase() : t)}</button>`)
    .join('');
  promo.hidden = false;
  promo.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    promo.hidden = true;
    makeMove({ from, to, promo: b.dataset.p, dragged });
  };
}

// ---------------------------------------------------------------------------
// Sound (synthesised, no assets)
// ---------------------------------------------------------------------------

let audio = null;
function ctx() {
  if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
  return audio;
}

function knock(freq, gain, dur = 0.09) {
  const a = ctx();
  const len = Math.floor(a.sampleRate * dur);
  const buf = a.createBuffer(1, len, a.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 6);
  const src = a.createBufferSource();
  src.buffer = buf;
  const filter = a.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.value = freq;
  filter.Q.value = 1.4;
  const g = a.createGain();
  g.gain.value = gain;
  src.connect(filter).connect(g).connect(a.destination);
  src.start();
}

function tone(freq, start, dur, gain = 0.06) {
  const a = ctx();
  const o = a.createOscillator();
  const g = a.createGain();
  o.type = 'sine';
  o.frequency.value = freq;
  g.gain.setValueAtTime(0, a.currentTime + start);
  g.gain.linearRampToValueAtTime(gain, a.currentTime + start + 0.01);
  g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + start + dur);
  o.connect(g).connect(a.destination);
  o.start(a.currentTime + start);
  o.stop(a.currentTime + start + dur + 0.02);
}

function sound(kind) {
  if (!state.sound) return;
  try {
    if (kind === 'move') knock(1500, 2.2);
    else if (kind === 'capture') { knock(700, 3.2, 0.12); knock(1900, 1.2, 0.05); }
    else if (kind === 'check') { knock(1500, 2); tone(880, 0.02, 0.18, 0.05); }
    else if (kind === 'start') { tone(523, 0, 0.18); tone(784, 0.09, 0.25); }
    else if (kind === 'end') { tone(659, 0, 0.3); tone(523, 0.12, 0.3); tone(392, 0.24, 0.5); }
  } catch { /* audio unavailable */ }
}

function playMoveSound(rec, posAfter) {
  if (posAfter.inCheck()) sound('check');
  else if (rec.captured) sound('capture');
  else sound('move');
}


// ---------------------------------------------------------------------------
// Toast
// ---------------------------------------------------------------------------

let toastTimer = 0;
function toast(msg, ms = 2600) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// ---------------------------------------------------------------------------
// New game dialog
// ---------------------------------------------------------------------------

function openNewGame() {
  const dlg = $('newGameDialog');
  pickedLevel = state.level;
  $('fenError').textContent = '';
  renderLevels();
  document.querySelectorAll('.color-opt').forEach((el) => {
    const c = el.dataset.c;
    el.innerHTML = c === 'random'
      ? `<svg viewBox="0 0 100 100" style="width:62%"><defs><clipPath id="half"><rect width="50" height="100"/></clipPath></defs>
           <g>${pieceSvg('k').replace(/<\/?svg[^>]*>/g, '')}</g>
           <g clip-path="url(#half)">${pieceSvg('K').replace(/<\/?svg[^>]*>/g, '')}</g></svg>`
      : pieceSvg(c === 'w' ? 'K' : 'k');
    if (c === 'random') {
      const svg = el.querySelector('svg');
      const groups = svg.querySelectorAll('g');
      groups[0].setAttribute('class', 'piece-svg pb');
      groups[1].setAttribute('class', 'piece-svg pw');
      svg.classList.add('piece-svg');
    }
  });
  dlg.showModal();
}

let pickedLevel = 4;
function renderLevels() {
  $('levels').innerHTML = LEVELS.map((l, i) =>
    `<button type="button" role="radio" data-level="${i + 1}" aria-checked="${i + 1 === pickedLevel}" title="${l.name}">${i + 1}</button>`).join('');
  const lvl = LEVELS[pickedLevel - 1];
  $('levelName').textContent = lvl.name;
  $('levelDesc').textContent = lvl.desc;
}
$('levels').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-level]');
  if (!b) return;
  pickedLevel = +b.dataset.level;
  renderLevels();
});
$('newGameForm').addEventListener('submit', (e) => {
  if (e.submitter && e.submitter.value === 'cancel') return;
  const fen = $('fenInput').value.trim();
  if (fen) {
    try {
      const p = new Position(fen);
      if (p.kingSquare('w') < 0 || p.kingSquare('b') < 0) throw new Error('both kings are needed');
      if (p.inCheck(p.turn === 'w' ? 'b' : 'w')) throw new Error('the side not to move is in check');
      if (!p.legalMoves().length) throw new Error('the game is already over in that position');
    } catch (err) {
      e.preventDefault();
      $('fenError').textContent = `Invalid position: ${err.message}`;
      return;
    }
  }
  const color = new FormData($('newGameForm')).get('color');
  newGame({ color, level: pickedLevel, fen });
});

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

function goTo(ply) {
  state.viewPly = Math.max(0, Math.min(state.game.moves.length, ply));
  state.selected = -1;
  render();
}

$('moves').addEventListener('click', (e) => {
  const b = e.target.closest('.mv[data-ply]');
  if (b) goTo(+b.dataset.ply);
});
$('navFirst').onclick = () => goTo(0);
$('navPrev').onclick = () => goTo(state.viewPly - 1);
$('navNext').onclick = () => goTo(state.viewPly + 1);
$('navLast').onclick = () => goTo(state.game.moves.length);
$('hintBtn').onclick = requestHint;
$('undoBtn').onclick = takeBack;
$('flipBtn').onclick = () => { state.flipped = !state.flipped; save(); render(); };
$('drawBtn').onclick = offerDraw;
$('newGameBtn').onclick = openNewGame;
$('rematchBtn').onclick = () => {
  $('gameOver').hidden = true;
  newGame({ color: state.player === 'w' ? 'b' : 'w', level: state.level, fen: state.game.startFen });
};
$('reviewBtn').onclick = () => { $('gameOver').hidden = true; };

let resignArmed = 0;
$('resignBtn').onclick = () => {
  const btn = $('resignBtn');
  if (resignArmed) {
    clearTimeout(resignArmed);
    resignArmed = 0;
    btn.textContent = 'Resign';
    btn.classList.remove('confirm');
    resign();
    return;
  }
  btn.textContent = 'Confirm resign';
  btn.classList.add('confirm');
  resignArmed = setTimeout(() => { resignArmed = 0; btn.textContent = 'Resign'; btn.classList.remove('confirm'); }, 3000);
};

function toggleMenu(open) {
  const menu = $('settingsMenu');
  const show = open ?? menu.hidden;
  menu.hidden = !show;
  $('settingsBtn').setAttribute('aria-expanded', String(show));
}
$('settingsBtn').onclick = (e) => { e.stopPropagation(); toggleMenu(); };
document.addEventListener('pointerdown', (e) => {
  if (!e.target.closest('.settings')) toggleMenu(false);
});
$('themeSwatches').onclick = (e) => {
  const b = e.target.closest('button[data-theme]');
  if (!b) return;
  state.theme = b.dataset.theme;
  save();
  render();
};
$('soundToggle').onchange = (e) => { state.sound = e.target.checked; save(); };
$('evalToggle').onchange = (e) => { state.showEval = e.target.checked; save(); render(); };
$('legalToggle').onchange = (e) => { state.showLegal = e.target.checked; save(); render(); };

async function copy(text, what) {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${what} copied to clipboard`);
  } catch {
    window.prompt(`Copy the ${what}:`, text);
  }
}
$('copyPgnBtn').onclick = () => {
  const bot = `${state.engineName} (Level ${state.level})`;
  const res = result();
  copy(state.game.pgn({
    White: state.player === 'w' ? 'You' : bot,
    Black: state.player === 'b' ? 'You' : bot,
    Result: res ? res.result : '*',
    ...(res && res.reason === 'resignation' ? { Termination: 'resignation' } : {}),
  }), 'PGN');
};
$('copyFenBtn').onclick = () => copy(state.game.positions[state.viewPly].fen(), 'FEN');

document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, select, textarea, dialog[open]')) return;
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const k = e.key;
  if (k === 'ArrowLeft') goTo(state.viewPly - 1);
  else if (k === 'ArrowRight') goTo(state.viewPly + 1);
  else if (k === 'ArrowUp' || k === 'Home') goTo(0);
  else if (k === 'ArrowDown' || k === 'End') goTo(state.game.moves.length);
  else if (k === 'f' || k === 'F') $('flipBtn').click();
  else if (k === 'h' || k === 'H') requestHint();
  else if (k === 'u' || k === 'U') takeBack();
  else if (k === 'n' || k === 'N') openNewGame();
  else if (k === 'Escape') { state.selected = -1; $('promo').hidden = true; toggleMenu(false); render(); }
  else return;
  e.preventDefault();
});

window.addEventListener('resize', () => render());

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

(async function boot() {
  $('logo').innerHTML = pieceSvg('N').replace('piece-svg pw', 'piece-svg logo-knight');
  const restored = load();
  render();
  if (!restored) openNewGame();
  else if (isOver()) showGameOver();
  try {
    await engine.init();
    state.engineReady = true;
  } catch (e) {
    toast(`Could not load the engine: ${e.message}`, 8000);
  }
  render();
  if (state.engineReady && !isOver()) engineTurn();
})();
