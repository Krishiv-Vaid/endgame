// The chessboard: drawing, animation and input. Used by the play, analysis and
// review pages. It knows nothing about games: update() says what to show and
// which moves are allowed, onMove reports what the user did.

import { fileOf, rankOf } from './chess.js';
import { pieceImg, pieceUrl } from './pieces.js';
import { settings, onSettings, ANIMATION_MS } from './settings.js';

const colorOf = (p) => (p === p.toUpperCase() ? 'w' : 'b');

export class Board {
  constructor(el, { onMove = () => {}, onIdleClick = () => {} } = {}) {
    this.el = el;
    this.onMove = onMove;
    this.onIdleClick = onIdleClick;
    this.view = { pos: null, last: null, legal: [], side: null, arrows: [], badge: null, flipped: false };
    this.shown = new Array(64).fill(null); // piece on screen for each square: { p, el }
    this.selected = -1;
    this.drag = null;
    this.drawn = []; // the user's own arrows and circles
    this.drawing = null;
    el.classList.add('board');
    el.innerHTML = '<div class="b-hl"></div><div class="b-coords"></div><div class="b-marks"></div><div class="b-pieces"></div>'
      + '<svg class="b-arrows" viewBox="0 0 8 8"></svg><div class="b-badge"></div><div class="b-promo" hidden></div>';
    for (const k of ['hl', 'coords', 'marks', 'pieces', 'arrows', 'badge', 'promo']) this[k] = el.querySelector(`.b-${k}`);
    el.addEventListener('pointerdown', (e) => this.down(e));
    el.addEventListener('pointermove', (e) => this.move(e));
    el.addEventListener('pointerup', (e) => this.up(e));
    el.addEventListener('pointercancel', () => this.cancelDrag());
    el.addEventListener('contextmenu', (e) => e.preventDefault());
    // The right-click that cancels a drag may be off the board: no browser menu there either.
    document.addEventListener('contextmenu', (e) => { if (this.cancelled) e.preventDefault(); });
    document.addEventListener('pointerdown', () => { this.cancelled = false; }, { capture: true });
    onSettings(() => this.render(true));
  }

  // view: { pos, last: {from,to}|null, lastClass, legal: moves allowed now, side: whose pieces can be picked up (or
  // null), arrows: [{from,to,color}], badge: {sq, html}|null, flipped }. noSlide: square whose piece is already there.
  update(view, { noSlide = -1 } = {}) {
    if (view.pos !== this.view.pos) {
      this.selected = -1;
      this.drawn = [];
      this.closePromotion();
    }
    const turned = view.flipped !== this.view.flipped;
    this.view = { legal: [], side: null, arrows: [], badge: null, last: null, ...view };
    if (this.drag && view.side == null) this.cancelDrag();
    this.render(turned, noSlide);
  }

  // ----- Drawing -----

  cell(sq) {
    const f = fileOf(sq), r = rankOf(sq);
    return this.view.flipped ? [7 - f, r] : [f, 7 - r];
  }

  at(sq) {
    const [x, y] = this.cell(sq);
    return `translate(${x * 100}%, ${y * 100}%)`;
  }

  render(redraw = false, noSlide = -1) {
    if (!this.view.pos) return;
    this.el.dataset.theme = settings.board;
    this.el.style.setProperty('--anim', `${redraw ? 0 : ANIMATION_MS[settings.animation]}ms`);
    this.renderPieces(redraw, noSlide);
    this.renderMarks();
    this.renderCoords();
    this.renderArrows();
  }

  renderPieces(redraw, noSlide) {
    const next = this.view.pos.board;
    if (redraw) {
      this.pieces.replaceChildren();
      this.shown.fill(null);
    }
    const free = []; // pieces on screen that left their square
    for (let sq = 0; sq < 64; sq++) {
      const s = this.shown[sq];
      if (s && s.p !== next[sq]) { free.push({ ...s, sq }); this.shown[sq] = null; }
    }
    const last = this.view.last;
    const ms = redraw ? 0 : ANIMATION_MS[settings.animation];
    for (let sq = 0; sq < 64; sq++) {
      const p = next[sq];
      if (!p || this.shown[sq]) continue;
      const far = (o) => (last && last.to === sq && last.from === o.sq ? -1 : Math.abs(fileOf(o.sq) - fileOf(sq)) + Math.abs(rankOf(o.sq) - rankOf(sq)));
      const from = free.filter((o) => o.p === p).sort((a, b) => far(a) - far(b))[0];
      let el;
      if (from) {
        free.splice(free.indexOf(from), 1);
        el = from.el;
        if (sq === noSlide) this.jump(el, sq);
        else {
          el.classList.add('moving');
          setTimeout(() => el.classList.remove('moving'), ms);
          el.style.transform = this.at(sq);
        }
      } else {
        el = document.createElement('div');
        el.className = 'b-piece';
        el.innerHTML = pieceImg(p, settings.pieces);
        el.style.transform = this.at(sq);
        this.pieces.appendChild(el);
      }
      this.shown[sq] = { p, el };
    }
    for (const o of free) {
      if (ms) { o.el.classList.add('leaving'); setTimeout(() => o.el.remove(), ms); }
      else o.el.remove();
    }
    for (const s of this.shown) if (s) s.el.classList.toggle('mine', colorOf(s.p) === this.view.side);
  }

  jump(el, sq) {
    el.style.transition = 'none';
    el.style.transform = this.at(sq);
    el.getBoundingClientRect();
    el.style.transition = '';
  }

  renderMarks() {
    const { pos, last, lastClass, legal, badge } = this.view;
    const hl = (sq, cls) => `<i class="${cls}" style="transform:${this.at(sq)}"></i>`;
    let h = '';
    if (last && settings.lastMove) h += hl(last.from, `last ${lastClass || ''}`) + hl(last.to, `last ${lastClass || ''}`);
    if (this.selected >= 0) h += hl(this.selected, 'sel');
    if (pos.inCheck()) h += hl(pos.kingSquare(pos.turn), 'check');

    // Legal moves: of the selected piece, or of every piece while none is selected.
    let m = '';
    if (settings.legal !== 'off') {
      const all = settings.legal === 'all' && this.selected < 0;
      const targets = new Map();
      const movers = new Set();
      for (const mv of legal) {
        if (!all && mv.from !== this.selected) continue;
        if (all) movers.add(mv.from);
        targets.set(mv.to, targets.get(mv.to) || !!mv.captured);
      }
      for (const sq of movers) h += hl(sq, 'mover');
      for (const [sq, capture] of targets) m += hl(sq, (capture ? 'ring' : 'dot') + (all ? ' faint' : ''));
    }
    this.hl.innerHTML = h;
    this.marks.innerHTML = m + (this.hover >= 0 ? hl(this.hover, 'hover') : '');
    this.badge.innerHTML = badge ? `<div style="transform:${this.at(badge.sq)}">${badge.html}</div>` : '';
  }

  renderCoords() {
    const mode = settings.coords;
    this.el.classList.toggle('coords-out', mode === 'outside');
    if (mode === 'off') { this.coords.innerHTML = ''; return; }
    let html = '';
    for (let i = 0; i < 8; i++) {
      const rank = this.view.flipped ? i + 1 : 8 - i;
      const file = 'abcdefgh'[this.view.flipped ? 7 - i : i];
      html += `<span class="rank ${i % 2 ? 'on-dark' : 'on-light'}" style="top:${i * 12.5}%">${rank}</span>`
        + `<span class="file ${i % 2 ? 'on-light' : 'on-dark'}" style="left:${i * 12.5}%">${file}</span>`;
    }
    this.coords.innerHTML = html;
  }

  renderArrows() {
    const list = [...this.view.arrows, ...this.drawn, ...(this.drawing && this.drawing.to >= 0 ? [this.drawing] : [])];
    this.arrows.innerHTML = list.map((a) => this.arrow(a)).join('');
  }

  arrow({ from, to, color = '#f0a030', opacity = 0.8 }) {
    const c = (sq) => this.cell(sq).map((v) => v + 0.5);
    const [x1, y1] = c(from), [x2, y2] = c(to);
    if (from === to) return `<circle cx="${x1}" cy="${y1}" r=".44" fill="none" stroke="${color}" stroke-width=".08" opacity="${opacity}"/>`;
    const dx = x2 - x1, dy = y2 - y1;
    // Knight moves bend, along the long side first.
    const knight = Math.abs(dx * dy) === 2;
    const mid = Math.abs(dx) > Math.abs(dy) ? [x2, y1] : [x1, y2];
    const [bx, by] = knight ? mid : [x1, y1];
    const len = Math.hypot(x2 - bx, y2 - by);
    const ux = (x2 - bx) / len, uy = (y2 - by) / len;
    const sx = Math.sign(bx - x1) * 0.3, sy = Math.sign(by - y1) * 0.3; // leave the piece itself visible
    const start = knight ? `${x1 + sx} ${y1 + sy} L${bx} ${by}` : `${x1 + ux * 0.3} ${y1 + uy * 0.3}`;
    const ex = x2 - ux * 0.4, ey = y2 - uy * 0.4;
    return `<g opacity="${opacity}"><path d="M${start} L${ex} ${ey}" fill="none" stroke="${color}" stroke-width=".17"/>`
      + `<path d="M${x2} ${y2} L${ex - uy * 0.26} ${ey + ux * 0.26} L${ex + uy * 0.26} ${ey - ux * 0.26}z" fill="${color}"/></g>`;
  }

  // ----- Input -----

  squareAt(e) {
    const r = this.el.getBoundingClientRect();
    const x = Math.floor(((e.clientX - r.left) / r.width) * 8);
    const y = Math.floor(((e.clientY - r.top) / r.height) * 8);
    if (x < 0 || y < 0 || x > 7 || y > 7) return -1;
    return this.view.flipped ? y * 8 + 7 - x : (7 - y) * 8 + x;
  }

  isOwn(sq) {
    const p = this.view.pos.board[sq];
    return !!p && colorOf(p) === this.view.side;
  }

  tryMove(from, to, dragged) {
    const moves = this.view.legal.filter((m) => m.from === from && m.to === to);
    if (!moves.length) return false;
    if (moves[0].promo && !settings.autoQueen) this.openPromotion(from, to);
    else this.onMove({ from, to, promo: moves[0].promo ? 'q' : null }, dragged);
    return true;
  }

  down(e) {
    if (e.target.closest('.b-promo')) return;
    const sq = this.squareAt(e);
    if (sq < 0 || !this.view.pos) return;
    this.closePromotion();
    if (e.button === 2) {
      this.cancelDrag();
      this.drawing = { from: sq, to: sq, color: e.shiftKey ? '#d9534f' : e.altKey ? '#4b8fd6' : undefined };
      this.el.setPointerCapture(e.pointerId);
      this.renderArrows();
      return;
    }
    if (e.button !== 0) return;
    if (this.drawn.length) { this.drawn = []; this.renderArrows(); }
    if (!this.view.side) { this.onIdleClick(); return; }
    if (this.selected >= 0 && this.selected !== sq && !this.isOwn(sq)) {
      if (this.tryMove(this.selected, sq, false)) return;
      this.selected = -1;
      this.renderMarks();
      return;
    }
    if (!this.isOwn(sq)) return;
    const again = this.selected === sq;
    this.selected = sq;
    this.renderMarks();
    this.drag = { from: sq, el: this.shown[sq].el, x: e.clientX, y: e.clientY, active: false, again };
    this.el.setPointerCapture(e.pointerId);
    e.preventDefault();
  }

  move(e) {
    if (this.drawing) {
      const to = this.squareAt(e);
      if (to !== this.drawing.to) { this.drawing.to = to; this.renderArrows(); }
      return;
    }
    const d = this.drag;
    if (!d) return;
    // A second button pressed while the first is held arrives here, not as a pointerdown.
    if (e.buttons & 2) { this.cancelled = true; this.deselect(); return; }
    if (!d.active && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
    if (!d.active) { d.active = true; d.el.classList.add('dragging'); }
    const r = this.el.getBoundingClientRect();
    const size = r.width / 8;
    d.el.style.transform = `translate(${e.clientX - r.left - size / 2}px, ${e.clientY - r.top - size / 2}px) scale(1.12)`;
    const sq = this.squareAt(e);
    const hover = settings.legal !== 'off' && this.view.legal.some((m) => m.from === d.from && m.to === sq) ? sq : -1;
    if (hover !== this.hover) { this.hover = hover; this.renderMarks(); }
  }

  up(e) {
    if (this.drawing) {
      const a = this.drawing;
      this.drawing = null;
      if (a.to >= 0) {
        const same = this.drawn.findIndex((b) => b.from === a.from && b.to === a.to);
        if (same >= 0) this.drawn.splice(same, 1);
        else this.drawn.push(a);
      }
      this.renderArrows();
      return;
    }
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    this.hover = -1;
    d.el.classList.remove('dragging');
    const sq = this.squareAt(e);
    if (d.active) {
      if (sq >= 0 && sq !== d.from && this.tryMove(d.from, sq, true)) {
        if (!this.promo.hidden) this.jump(d.el, sq); // waits on the square for the choice
        return;
      }
      d.el.style.transform = this.at(d.from);
    } else if (d.again) {
      this.selected = -1;
    }
    this.renderMarks();
  }

  cancelDrag() {
    this.drawing = null;
    if (!this.drag) return;
    const d = this.drag;
    this.drag = null;
    this.hover = -1;
    d.el.classList.remove('dragging');
    d.el.style.transform = this.at(d.from);
    this.renderMarks();
  }

  deselect() {
    this.selected = -1;
    this.cancelDrag();
    this.closePromotion();
    if (this.view.pos) this.renderMarks();
  }

  openPromotion(from, to) {
    const [x, y] = this.cell(to);
    const white = this.view.side === 'w';
    this.promo.className = `b-promo ${y === 0 ? 'down' : 'up'}`;
    this.promo.style.left = `${x * 12.5}%`;
    this.promo.innerHTML = ['q', 'n', 'r', 'b'].map((t) =>
      `<button data-p="${t}" aria-label="Promote to ${{ q: 'queen', n: 'knight', r: 'rook', b: 'bishop' }[t]}"><img src="${pieceUrl(white ? t.toUpperCase() : t, settings.pieces)}" alt=""></button>`).join('')
      + '<button data-p="" class="x" aria-label="Cancel">✕</button>';
    this.promo.hidden = false;
    this.promoFrom = from;
    this.promo.onclick = (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (!b.dataset.p) { this.deselect(); return; }
      this.promo.hidden = true;
      this.promoFrom = -1;
      this.onMove({ from, to, promo: b.dataset.p }, true);
    };
  }

  closePromotion() {
    if (this.promo.hidden) return;
    this.promo.hidden = true;
    const s = this.shown[this.promoFrom];
    if (s) s.el.style.transform = this.at(this.promoFrom);
  }
}
Board.prototype.hover = -1;
Board.prototype.cancelled = false;
