// User settings, kept in this browser, and the settings window. Shared by all
// pages of the board and by the browser extension.

import { PIECE_SETS, pieceUrl } from './pieces.js';

const KEY = 'endgame.settings.v2';
export const ANIMATION_MS = { off: 0, fast: 110, normal: 190, slow: 340 };

export const BOARDS = {
  green: 'Green', classic: 'Walnut', slate: 'Slate', ocean: 'Ocean', sand: 'Sand', plum: 'Plum', coral: 'Coral', midnight: 'Midnight',
};

const DEFAULTS = {
  board: 'green', pieces: 'studio', coords: 'inside', animation: 'normal', legal: 'selected', lastMove: true,
  evalBar: true, engineLine: true, sound: true, autoQueen: false, confirmResign: true,
};

const CHOICES = {
  board: Object.keys(BOARDS), pieces: Object.keys(PIECE_SETS), coords: ['inside', 'outside', 'off'],
  animation: Object.keys(ANIMATION_MS), legal: ['off', 'selected', 'all'],
};

function load() {
  const out = { ...DEFAULTS };
  try {
    let saved = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (!saved) {
      // Settings of the first version of the board.
      const old = JSON.parse(localStorage.getItem('endgame.gui.v1') || 'null') || {};
      saved = {};
      if (old.theme) saved.board = old.theme;
      if (old.showEval === false) saved.evalBar = saved.engineLine = false;
      if (old.showLegal === false) saved.legal = 'off';
      localStorage.setItem(KEY, JSON.stringify(saved));
    }
    for (const k of Object.keys(DEFAULTS)) {
      if (CHOICES[k] ? CHOICES[k].includes(saved[k]) : typeof saved[k] === 'boolean') out[k] = saved[k];
    }
  } catch { /* unreadable: use the defaults */ }
  return out;
}

export const settings = load();
const listeners = new Set();
export const onSettings = (f) => listeners.add(f);

export function setSetting(key, value) {
  settings[key] = value;
  try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* storage full or blocked */ }
  for (const f of listeners) f(key);
}

// ---------------------------------------------------------------------------
// Window
// ---------------------------------------------------------------------------

const ROWS = [
  ['Moves'],
  ['legal', 'Show legal moves', 'For the piece you pick up, or for every piece at once', { off: 'Off', selected: 'Selected piece', all: 'All pieces' }],
  ['lastMove', 'Highlight last move'],
  ['autoQueen', 'Always promote to queen'],
  ['confirmResign', 'Confirm before resigning'],
  ['Look and sound'],
  ['coords', 'Coordinates', '', { inside: 'Inside', outside: 'Outside', off: 'Off' }],
  ['animation', 'Piece animation', '', { off: 'Off', fast: 'Fast', normal: 'Normal', slow: 'Slow' }],
  ['sound', 'Sounds'],
  ['Engine'],
  ['evalBar', 'Evaluation bar', 'In analysis and game review'],
  ['engineLine', 'Engine line during a game'],
];

let dialog = null;

function build() {
  dialog = document.createElement('dialog');
  dialog.className = 'modal settings-modal';
  const swatch = (b) => `<button type="button" class="swatch" data-key="board" data-value="${b}" data-theme="${b}" title="${BOARDS[b]}" aria-label="${BOARDS[b]} board"><i></i></button>`;
  const set = (s) => `<button type="button" class="set" data-key="pieces" data-value="${s}" title="${PIECE_SETS[s].name}">
    <span><img src="${pieceUrl('N', s)}" alt=""><img src="${pieceUrl('q', s)}" alt=""></span><em>${PIECE_SETS[s].name}</em></button>`;
  const row = ([key, label, note, options]) => {
    if (!label) return `<h3>${key}</h3>`;
    const text = `<span class="row-text">${label}${note ? `<small>${note}</small>` : ''}</span>`;
    if (!options) return `<label class="row">${text}<input type="checkbox" class="switch" data-key="${key}"></label>`;
    return `<div class="row">${text}<div class="seg" role="group" aria-label="${label}">${Object.entries(options).map(([v, t]) =>
      `<button type="button" data-key="${key}" data-value="${v}">${t}</button>`).join('')}</div></div>`;
  };
  dialog.innerHTML = `<div class="modal-head"><h2>Settings</h2><button class="icon-btn" data-close aria-label="Close">✕</button></div>
    <div class="settings-body"><h3>Board</h3><div class="swatches">${CHOICES.board.map(swatch).join('')}</div>
    <h3>Pieces</h3><div class="sets">${CHOICES.pieces.map(set).join('')}</div>${ROWS.map(row).join('')}</div>`;
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog || e.target.closest('[data-close]')) { dialog.close(); return; }
    const b = e.target.closest('button[data-key]');
    if (b) { setSetting(b.dataset.key, b.dataset.value); sync(); }
  });
  dialog.addEventListener('change', (e) => { if (e.target.dataset.key) setSetting(e.target.dataset.key, e.target.checked); });
  document.body.appendChild(dialog);
}

function sync() {
  dialog.querySelectorAll('button[data-key]').forEach((b) => b.setAttribute('aria-pressed', String(settings[b.dataset.key] === b.dataset.value)));
  dialog.querySelectorAll('input[data-key]').forEach((i) => { i.checked = settings[i.dataset.key]; });
}

export function openSettings() {
  if (!dialog) build();
  sync();
  dialog.showModal();
}
