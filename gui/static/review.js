// Review page, on the website and in the browser extension: replays a finished
// game, searches every position and labels each move (Brilliant ... Blunder).
import { sqFromName } from './chess.js';
import { Board } from './board.js';
import * as engine from './engine.js';
import { fromLichess, fromChessCom, fromPgn, gameFromUrl } from './games.js';
import { CLASSES, classify, toCp, winChance } from './classify.js';
import { pieceImg } from './pieces.js';
import { settings, onSettings, openSettings } from './settings.js';
import {
  $, MATE_CP, captures, copy, drawEvalBar, escapeHtml, formatCp, moveSound, openingsOf, paintIcons, pvToSan, toast,
} from './ui.js';

const extension = globalThis.browser?.storage ? globalThis.browser : globalThis.chrome?.storage ? globalThis.chrome : null;

// The extension keeps data in its own storage, the website in localStorage.
const store = {
  async get(key) {
    if (extension) return (await extension.storage.local.get(key))[key];
    try { return JSON.parse(localStorage.getItem(`endgame.${key}`) ?? 'null') ?? undefined; } catch { return undefined; }
  },
  async set(key, value) {
    if (extension) return extension.storage.local.set({ [key]: value });
    const put = () => localStorage.setItem(`endgame.${key}`, JSON.stringify(value));
    try { put(); } catch {
      // Full: forget the saved reviews and try once more.
      Object.keys(localStorage).filter((k) => k.startsWith('endgame.review3:')).forEach((k) => localStorage.removeItem(k));
      try { put(); } catch { /* storage blocked: nothing is kept */ }
    }
  },
};

// best: search for the best move. probe: search without it, to see whether it was the only good one.
const SPEEDS = { fast: { best: 300, probe: 150 }, standard: { best: 1000, probe: 400 }, deep: { best: 3000, probe: 1000 } };
const KEY_MOMENTS = ['brilliant', 'great', 'mistake', 'miss', 'blunder'];
const ORDER = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'forced', 'inaccuracy', 'mistake', 'miss', 'blunder'];

const state = {
  info: null, // { white, black, result, startFen, game, url, site }
  speed: 'standard',
  view: 0,
  flipped: false,
  evals: [], // evals[i] = { cp, best, pv } for positions[i], side to move's view
  probes: [], // probes[i] = centipawns of the second-best move in positions[i]
  book: [],
  openings: [],
  running: false,
  token: 0,
  res: [], // classification of every move
};

const game = () => state.info.game;
const board = new Board($('board'));

// ---------------------------------------------------------------------------
// Loading
// ---------------------------------------------------------------------------

function hash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}
const cacheKey = () => `review3:${state.speed}:${hash(`${game().startFen} ${game().moves.map((m) => m.uci).join(' ')}`)}`;

async function open(site, id) {
  $('message').textContent = 'Loading the game…';
  try {
    const user = await store.get('chesscomUser');
    const info = site === 'lichess' ? await fromLichess(id) : await fromChessCom(id, user);
    await start(info, site === 'lichess' ? await store.get('lichessUser') : user);
  } catch (e) {
    $('message').textContent = e instanceof TypeError ? 'The game could not be loaded. Check your connection, or paste the PGN.' : e.message;
  }
}

async function start(info, me = '', side = '') {
  state.info = info;
  state.flipped = side ? side === 'b' : !!me && info.black.toLowerCase() === me.toLowerCase();
  state.view = 0;
  ({ book: state.book, openings: state.openings } = openingsOf(info.game));
  $('loadView').hidden = true;
  $('reviewView').hidden = false;
  document.title = `${info.white} vs ${info.black} · Endgame`;
  await useSpeed(state.speed);
}

async function useSpeed(speed) {
  stop();
  state.speed = speed;
  const saved = await store.get(cacheKey());
  state.evals = saved?.evals || [];
  state.probes = saved?.probes || [];
  // The last position needs no search when the game ended on the board.
  const st = game().status();
  if (st.over) state.evals[game().moves.length] ??= { cp: st.reason === 'checkmate' ? -MATE_CP : 0, best: '', pv: [] };
  render();
  analyze();
}

// ---------------------------------------------------------------------------
// Analysis
// ---------------------------------------------------------------------------

const missing = () => game().positions.filter((_, i) => !state.evals[i]).length;

const needsProbe = (i) => {
  const m = game().moves[i];
  return m && !state.book[i] && m.uci === state.evals[i].best && state.probes[i] == null && game().positions[i].legalMoves().length > 1;
};
const unfinished = () => missing() > 0 || game().moves.some((_, i) => needsProbe(i));

const ready = engine.init();
ready.catch((e) => toast(`Could not load the engine: ${e.message}`, 8000));

async function analyze() {
  if (state.running || !unfinished()) return;
  const token = ++state.token;
  const uci = game().moves.map((m) => m.uci);
  const { best, probe } = SPEEDS[state.speed];
  state.running = true;
  render();
  try {
    await ready;
    if (token !== state.token) return;
    engine.newGame();
    for (let i = 0; i < game().positions.length; i++) {
      const at = { fen: game().startFen, moves: uci.slice(0, i) };
      let changed = false;
      if (!state.evals[i]) {
        const r = await engine.search({ ...at, movetime: best });
        if (token !== state.token) return;
        state.evals[i] = { cp: toCp(r.score), best: r.bestmove || '', pv: (r.pv || []).slice(0, 12) };
        changed = true;
      }
      if (needsProbe(i)) {
        const r = await engine.search({ ...at, movetime: probe, exclude: state.evals[i].best });
        if (token !== state.token) return;
        state.probes[i] = r.bestmove ? toCp(r.score) : -MATE_CP;
        changed = true;
      }
      if (!changed) continue;
      store.set(cacheKey(), { evals: state.evals, probes: state.probes });
      render();
    }
  } catch (e) {
    if (token === state.token && !(e instanceof engine.Stopped)) toast(`Engine error: ${e.message}`, 6000);
  } finally {
    if (token === state.token) { state.running = false; render(); }
  }
}

function stop() {
  state.token++;
  if (state.running) engine.stop();
  state.running = false;
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

// Evaluation of positions[i], White's view; null while unknown.
function whiteCp(i) {
  const e = state.evals[i];
  return e ? (game().positions[i].turn === 'w' ? e.cp : -e.cp) : null;
}
const badge = (cls) => `<span class="badge c-${cls}" title="${CLASSES[cls].label}">${CLASSES[cls].symbol}</span>`;

function render() {
  if (!state.info) return;
  state.res = game().moves.map((_, i) => classify(game(), state.evals, state.probes, i, state.book));
  renderBoard();
  renderCards();
  renderCoach();
  renderGraph();
  renderSummary();
  renderMoves();
  const n = game().positions.length;
  $('progress').firstElementChild.style.width = unfinished() ? `${100 * (1 - missing() / n)}%` : '100%';
  $('stopBtn').querySelector('span').textContent = state.running ? 'Stop' : unfinished() ? 'Continue' : 'Done';
  $('stopBtn').disabled = !state.running && !unfinished();
  $('speed').querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.speed === state.speed)));
  $('first').disabled = $('prev').disabled = state.view === 0;
  $('next').disabled = $('last').disabled = state.view === game().moves.length;
  $('keyBtn').disabled = nextKey() < 0;
}

function renderBoard() {
  const last = state.view ? game().moves[state.view - 1] : null;
  const r = state.view ? state.res[state.view - 1] : null;
  const arrows = [];
  if (r && !CLASSES[r.cls].good && r.best && r.best !== last.uci) {
    arrows.push({ from: sqFromName(r.best.slice(0, 2)), to: sqFromName(r.best.slice(2, 4)), color: '#5fae57' });
  }
  board.update({
    pos: game().positions[state.view], last, lastClass: r ? `c-${r.cls}` : '', arrows, flipped: state.flipped,
    badge: r ? { sq: last.to, html: badge(r.cls) } : null,
  });
  document.body.classList.toggle('no-eval', !settings.evalBar);
  const over = state.view === game().moves.length && game().status().reason === 'checkmate';
  drawEvalBar($('evalBar'), whiteCp(state.view), state.flipped, over ? state.info.result : null);
}

function renderCards() {
  const low = state.flipped ? 'b' : 'w';
  const caps = captures(game().positions[0], game().positions[state.view]);
  for (const [id, color] of [['bottomCard', low], ['topCard', low === 'w' ? 'b' : 'w']]) {
    const lead = caps.lead * (color === 'w' ? 1 : -1);
    let prev = '';
    const taken = caps[color].map((t) => {
      const gap = prev && prev !== t;
      prev = t;
      return `<span class="cap${gap ? ' gap' : ''}${color === 'w' ? ' dark' : ''}">${pieceImg(color === 'w' ? t : t.toUpperCase(), settings.pieces)}</span>`;
    }).join('');
    const points = { '1-0': ['1', '0'], '0-1': ['0', '1'], '1/2-1/2': ['½', '½'] }[state.info.result]?.[color === 'w' ? 0 : 1] ?? '';
    $(id).innerHTML = `<div class="avatar">${pieceImg(color === 'w' ? 'K' : 'k', settings.pieces)}</div>
      <div class="player-text"><div class="player-name">${escapeHtml(color === 'w' ? state.info.white : state.info.black)} <small>${points}</small></div>
      <div class="taken">${taken}${lead > 0 ? `<b>+${lead}</b>` : ''}</div></div>`;
  }
}

function renderCoach() {
  const box = $('coach');
  const cp = whiteCp(state.view);
  const score = cp === null ? '' : `<b class="score ${cp >= 0 ? 'w' : 'b'}">${formatCp(cp)}</b>`;
  if (!state.view) {
    const left = missing();
    const eta = Math.ceil((left * (SPEEDS[state.speed].best + 200)) / 1000);
    box.innerHTML = state.running
      ? `<div><b>Analysing the game…</b><small>${game().positions.length - left} of ${game().positions.length} positions, about ${eta > 90 ? `${Math.round(eta / 60)} min` : `${eta} s`} left</small></div>`
      : `<div><b>${unfinished() ? 'Analysis paused' : 'Review ready'}</b><small>Step through the moves, or jump to a key moment.</small></div>`;
    return;
  }
  const m = game().moves[state.view - 1];
  const r = state.res[state.view - 1];
  if (!r) { box.innerHTML = `<div><b>${m.san}</b><small>Not analysed yet</small></div>${score}`; return; }
  const c = CLASSES[r.cls];
  const article = /^[aeiou]/i.test(c.label) ? 'an' : 'a';
  const text = {
    book: 'is a book move', forced: 'was the only legal move', best: 'is the best move', brilliant: 'is brilliant', great: 'is a great move',
    excellent: 'is an excellent move', good: 'is a good move', miss: 'misses a chance',
  }[r.cls] || `is ${article} ${c.label.toLowerCase()}`;
  let note = '';
  if (r.cls === 'brilliant') note = 'A sacrifice that works.';
  else if (r.cls === 'great') note = 'Every other move was clearly worse.';
  else if (r.best && r.best !== m.uci && r.bestSan) {
    note = c.good ? `${r.bestSan} was slightly better.` : `Better: ${pvToSan(game().positions[state.view - 1], state.evals[state.view - 1].pv, 6) || r.bestSan}`;
  }
  box.innerHTML = `${badge(r.cls)}<div><b>${m.san} ${text}</b>${note ? `<small>${note}</small>` : ''}</div>${score}`;
}

function renderGraph() {
  const n = game().positions.length;
  const x = (i) => (n > 1 ? (100 * i) / (n - 1) : 0);
  const y = (i) => 100 - 100 * winChance(whiteCp(i));
  let area = '', dots = '';
  let known = 0;
  for (; known < n && state.evals[known]; known++) area += `L${x(known).toFixed(2)} ${y(known).toFixed(2)}`;
  state.res.forEach((r, i) => {
    if (r && KEY_MOMENTS.includes(r.cls)) dots += `<path class="dot c-${r.cls}" d="M${x(i + 1)} ${Math.min(94, Math.max(6, y(i + 1)))}h.001"/>`;
  });
  $('graph').innerHTML = (known ? `<path class="area" d="M0 100${area}L${x(known - 1)} 100z"/>` : '')
    + `<path class="mid" d="M0 50H100"/><path class="now" d="M${x(state.view)} 0V100"/>${dots}`;
}

function renderSummary() {
  const count = { w: {}, b: {} };
  const acc = { w: [], b: [] };
  state.res.forEach((r, i) => {
    if (!r) return;
    const side = game().positions[i].turn;
    count[side][r.cls] = (count[side][r.cls] || 0) + 1;
    if (r.accuracy !== null) acc[side].push(r.accuracy);
  });
  const avg = (a) => (a.length ? (a.reduce((p, q) => p + q, 0) / a.length).toFixed(1) : '–');
  const cell = (n, c) => (n ? `<td class="c-${c}">${n}</td>` : '<td class="zero">0</td>');
  $('summary').innerHTML = `<tr><td class="name"></td><th title="${escapeHtml(state.info.white)}">${escapeHtml(state.info.white)}</th><td class="mid"></td><th title="${escapeHtml(state.info.black)}">${escapeHtml(state.info.black)}</th></tr>
    <tr class="acc"><td class="name">Accuracy</td><td><span class="w">${avg(acc.w)}</span></td><td class="mid"></td><td><span class="b">${avg(acc.b)}</span></td></tr>`
    + ORDER.map((c) => `<tr><td class="name">${CLASSES[c].label}</td>${cell(count.w[c], c)}<td class="mid">${badge(c)}</td>${cell(count.b[c], c)}</tr>`).join('');
}

let shownView = -1;
function renderMoves() {
  $('opening').textContent = state.openings[state.view] || state.openings.findLast((o) => o) || '';
  const first = game().positions[0];
  const offset = first.turn === 'b' ? 1 : 0;
  const cell = (i) => {
    const m = game().moves[i];
    if (!m) return '<span></span>';
    const r = state.res[i];
    const mark = r && (KEY_MOMENTS.includes(r.cls) || r.cls === 'inaccuracy') ? badge(r.cls) : '';
    return `<button class="mv${i + 1 === state.view ? ' current' : ''}" data-ply="${i + 1}">${m.san}${mark}</button>`;
  };
  let html = '';
  for (let row = 0; row * 2 - offset < game().moves.length; row++) {
    const i = row * 2 - offset;
    html += `<div class="move-row"><span class="num">${first.fullmove + row}.</span>${i < 0 ? '<span class="mv dots">…</span>' : cell(i)}${cell(i + 1)}</div>`;
  }
  $('moves').innerHTML = `${html}<div class="move-result">${state.info.result.replace('1/2-1/2', '½–½')}</div>`;
  if (state.view === shownView) return;
  shownView = state.view;
  const c = $('moves').querySelector('.current'), box = $('scroll');
  if (!c) { box.scrollTop = 0; return; }
  const a = c.getBoundingClientRect(), b = box.getBoundingClientRect();
  if (a.top < b.top + 20 || a.bottom > b.bottom - 20) box.scrollTop += a.top - b.top - b.height / 2;
}

// ---------------------------------------------------------------------------
// Controls
// ---------------------------------------------------------------------------

function go(view) {
  if (!state.info) return;
  view = Math.max(0, Math.min(game().moves.length, view));
  if (view === state.view) return;
  if (view > 0) moveSound(game().moves[view - 1], game().positions[view]);
  state.view = view;
  render();
}

function nextKey() {
  const i = state.res.findIndex((r, k) => k >= state.view && r && KEY_MOMENTS.includes(r.cls));
  return i < 0 ? -1 : i + 1;
}

$('first').onclick = () => go(0);
$('prev').onclick = () => go(state.view - 1);
$('next').onclick = () => go(state.view + 1);
$('last').onclick = () => go(game().moves.length);
$('keyBtn').onclick = () => go(nextKey());
$('flipBtn').onclick = () => { state.flipped = !state.flipped; render(); };
$('stopBtn').onclick = () => { if (state.running) { stop(); render(); } else analyze(); };
$('pgnBtn').onclick = () => copy(game().pgn({ Event: 'Reviewed game', White: state.info.white, Black: state.info.black, Result: state.info.result }), 'PGN');
$('otherBtn').onclick = () => { location.href = 'review.html'; };
$('settingsBtn').onclick = openSettings;
$('speed').onclick = (e) => {
  const s = e.target.closest('[data-speed]')?.dataset.speed;
  if (!s || s === state.speed) return;
  store.set('reviewSpeed', s);
  useSpeed(s);
};
$('moves').onclick = (e) => {
  const b = e.target.closest('[data-ply]');
  if (b) go(+b.dataset.ply);
};
$('graph').onclick = (e) => {
  const r = $('graph').getBoundingClientRect();
  go(Math.round(((e.clientX - r.left) / r.width) * game().moves.length));
};
document.addEventListener('keydown', (e) => {
  if (!state.info || e.target.closest('input, textarea, dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return;
  const f = {
    ArrowLeft: () => go(state.view - 1), ArrowRight: () => go(state.view + 1), Home: () => go(0), End: () => go(game().moves.length),
    f: () => $('flipBtn').click(), k: () => { if (nextKey() > 0) go(nextKey()); },
  }[e.key.length === 1 ? e.key.toLowerCase() : e.key];
  if (f) { e.preventDefault(); f(); }
});
onSettings((key) => { if (['pieces', 'evalBar'].includes(key)) render(); });

$('gameLink').oninput = () => { $('userRow').hidden = gameFromUrl($('gameLink').value.trim())?.site !== 'chesscom'; };
$('linkForm').onsubmit = async (e) => {
  e.preventDefault();
  const found = gameFromUrl($('gameLink').value.trim());
  if (!found) { $('message').textContent = 'That is not a link to a Lichess or Chess.com game.'; return; }
  if (found.site === 'chesscom') await store.set('chesscomUser', $('chesscomUser').value.trim());
  open(found.site, found.id);
};
$('pgnForm').onsubmit = async (e) => {
  e.preventDefault();
  try {
    const info = fromPgn($('pgnText').value);
    await start(info, (await store.get('chesscomUser')) || (await store.get('lichessUser')));
  } catch (err) {
    $('message').textContent = err.message;
  }
};

(async function boot() {
  paintIcons();
  document.body.classList.toggle('extension', !!extension);
  if (!extension) $('brand').href = './';
  const speed = await store.get('reviewSpeed');
  if (SPEEDS[speed]) state.speed = speed;
  $('chesscomUser').value = (await store.get('chesscomUser')) || '';
  const params = new URLSearchParams(location.search);
  const src = params.get('src');
  if (src === 'lichess' || src === 'chesscom') open(src, params.get('id'));
  else if (src === 'local') {
    const saved = await store.get('review.game');
    try { if (saved) await start(fromPgn(saved.pgn), '', saved.side); } catch (e) { $('message').textContent = e.message; }
  }
})();
