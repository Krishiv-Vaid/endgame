// Small helpers shared by the play and review pages.
import { START_FEN, moveToUci } from './chess.js';
import { bookLookup } from './book.js';
import { winChance, toCp } from './classify.js';
import { settings } from './settings.js';
import * as sfx from './sound.js';

export const $ = (id) => document.getElementById(id);
export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const icon = (d) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const ICONS = {
  play: icon('<path d="M8 21h8M9 21c0-4-2-6-2-9M15 21c0-4 2-6 2-9M7 12h10M8 12V5h2v2h1V5h2v2h1V5h2v7"/>'),
  analysis: icon('<path d="M4 20V10M10 20V4M16 20v-8M21 20H3"/>'),
  review: icon('<path d="M12 3l2.600 5.600 6 .700-4.500 4.100 1.200 6L12 16.400 6.700 19.400l1.200-6L3.400 9.300l6-.700z"/>'),
  download: icon('<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>'),
  settings: icon('<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>'),
  first: icon('<path d="M17 18l-6-6 6-6M7 6v12"/>'),
  prev: icon('<path d="M15 18l-6-6 6-6"/>'),
  next: icon('<path d="M9 18l6-6-6-6"/>'),
  last: icon('<path d="M7 18l6-6-6-6M17 6v12"/>'),
  flip: icon('<path d="M7 4v14M3.500 7.500L7 4l3.500 3.500M17 20V6M13.500 16.500L17 20l3.500-3.500"/>'),
  hint: icon('<path d="M9 18h6M10 21h4M12 3a6 6 0 0 0-3.500 10.900c.500.400.500 1.100.500 1.600h6c0-.500 0-1.200.500-1.600A6 6 0 0 0 12 3z"/>'),
  undo: icon('<path d="M8 5L4 9l4 4M4 9h10a6 6 0 0 1 0 12H9"/>'),
  flag: icon('<path d="M6 21V4M6 4h12l-3 4 3 4H6"/>'),
  draw: '<svg viewBox="0 0 24 24" aria-hidden="true"><text x="12" y="17" font-size="15" font-weight="700" text-anchor="middle" fill="currentColor">½</text></svg>',
  plus: icon('<path d="M12 5v14M5 12h14"/>'),
  copy: icon('<path d="M9 9h11v11H9zM5 15H4V4h11v1"/>'),
};

export function paintIcons(root = document) {
  root.querySelectorAll('[data-icon]').forEach((el) => { el.insertAdjacentHTML('afterbegin', ICONS[el.dataset.icon]); });
}

// ----- Scores -----

export const MATE_CP = 100000;

export function formatCp(cp) {
  if (Math.abs(cp) >= MATE_CP - 1000) {
    const n = MATE_CP - Math.abs(cp);
    return n === 0 ? '#' : `${cp > 0 ? '' : '-'}M${n}`;
  }
  return `${cp > 0 ? '+' : ''}${(cp / 100).toFixed(1)}`;
}

// From White's side, for a score given from the side to move's.
export const whiteScore = (score, turn) => (turn === 'w' ? toCp(score) : -toCp(score));

// el: .eval-bar containing .eval-fill and .eval-label. cp: White's view, or null when unknown.
export function drawEvalBar(el, cp, flipped, text = null) {
  const white = cp === null ? 0.5 : winChance(cp);
  el.classList.toggle('flipped', flipped);
  el.querySelector('.eval-fill').style.transform = `scaleY(${white})`;
  const label = el.querySelector('.eval-label');
  const ahead = (cp ?? 0) >= 0;
  label.textContent = text ?? (cp === null ? '' : formatCp(Math.abs(cp)).replace('+', ''));
  label.classList.toggle('on-white', ahead);
  label.classList.toggle('top', ahead === flipped);
}

export function pvToSan(pos, pv, max = 10) {
  const p = pos.clone();
  const out = [];
  for (const uci of (pv || []).slice(0, max)) {
    const legal = p.legalMoves();
    const m = legal.find((x) => moveToUci(x) === uci);
    if (!m) break;
    if (p.turn === 'w') out.push(`${p.fullmove}.`);
    else if (!out.length) out.push(`${p.fullmove}…`);
    out.push(p.san(m, legal));
    p.applyRaw(m);
  }
  return out.join(' ');
}

// ----- Openings -----

// openings[k]: name of the opening after k moves; book[i]: move i is a book move.
export function openingsOf(game) {
  const openings = [''];
  const book = [];
  let inBook = game.startFen === START_FEN;
  let name = '';
  game.moves.forEach((_, i) => {
    const hit = inBook ? bookLookup(game.positions[i + 1]) : undefined;
    inBook = hit !== undefined;
    book[i] = inBook;
    if (hit) name = hit;
    openings[i + 1] = name;
  });
  return { openings, book };
}

// ----- Captured pieces -----

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9 };
const ORDER = ['p', 'n', 'b', 'r', 'q'];

function counts(pos) {
  const c = { w: { p: 0, n: 0, b: 0, r: 0, q: 0 }, b: { p: 0, n: 0, b: 0, r: 0, q: 0 } };
  for (const p of pos.board) if (p && p.toLowerCase() !== 'k') c[p === p.toUpperCase() ? 'w' : 'b'][p.toLowerCase()]++;
  return c;
}

// { lead: material balance for White, w: types White captured, b: types Black captured }
export function captures(initial, pos) {
  const a = counts(initial), b = counts(pos);
  const lead = ORDER.reduce((s, t) => s + VALUE[t] * (b.w[t] - b.b[t]), 0);
  const missing = (c) => {
    const promoted = ['n', 'b', 'r', 'q'].reduce((s, t) => s + Math.max(0, b[c][t] - a[c][t]), 0);
    return ORDER.flatMap((t) => new Array(Math.max(0, a[c][t] - b[c][t] - (t === 'p' ? promoted : 0))).fill(t));
  };
  return { lead, w: missing('b'), b: missing('w') };
}

// ----- Sound, clipboard, messages -----

export function moveSound(move, after) {
  if (!settings.sound || !move) return;
  const kind = after.inCheck() ? 'check' : move.captured ? 'capture' : move.flag === 'castle' ? 'castle' : 'move';
  try { sfx.play(kind); } catch { /* audio unavailable */ }
}
document.addEventListener('pointerdown', () => { if (settings.sound) sfx.unlock(); }, { capture: true });

let toastTimer = 0;
export function toast(msg, ms = 2600) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

export async function copy(text, what) {
  try {
    await navigator.clipboard.writeText(text);
    toast(`${what} copied`);
  } catch {
    window.prompt(`Copy the ${what}:`, text);
  }
}
