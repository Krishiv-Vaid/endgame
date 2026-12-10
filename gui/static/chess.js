// Chess rules for the browser GUI: FEN, legal moves, SAN and game-end detection.
// The engine decides what to play; this file only knows the rules.
// Squares are 0..63 with a1 = 0, h1 = 7, a8 = 56, h8 = 63.

export const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const FILES = 'abcdefgh';
export const fileOf = (sq) => sq & 7;
export const rankOf = (sq) => sq >> 3;
export const sqName = (sq) => FILES[fileOf(sq)] + (rankOf(sq) + 1);
export const sqFromName = (s) => FILES.indexOf(s[0]) + 8 * (parseInt(s[1], 10) - 1);

const colorOf = (p) => (p === p.toUpperCase() ? 'w' : 'b');
const typeOf = (p) => p.toLowerCase();

const KNIGHT_D = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const KING_D = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
const ROOK_D = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const BISHOP_D = [[1, 1], [1, -1], [-1, 1], [-1, -1]];

function step(sq, df, dr) {
  const f = fileOf(sq) + df;
  const r = rankOf(sq) + dr;
  return f >= 0 && f < 8 && r >= 0 && r < 8 ? r * 8 + f : -1;
}

export class Position {
  constructor(fen = START_FEN) {
    this.load(fen);
  }

  load(fen) {
    const parts = fen.trim().split(/\s+/);
    if (parts.length < 4) throw new Error('bad FEN');
    this.board = new Array(64).fill(null);
    const rows = parts[0].split('/');
    if (rows.length !== 8) throw new Error('bad FEN');
    for (let i = 0; i < 8; i++) {
      let f = 0;
      for (const ch of rows[i]) {
        if (/\d/.test(ch)) f += +ch;
        else {
          if (!/[pnbrqkPNBRQK]/.test(ch) || f > 7) throw new Error('bad FEN');
          this.board[(7 - i) * 8 + f] = ch;
          f++;
        }
      }
    }
    this.turn = parts[1] === 'b' ? 'b' : 'w';
    this.castling = parts[2] === '-' ? '' : parts[2];
    this.ep = parts[3] === '-' ? -1 : sqFromName(parts[3]);
    this.halfmove = parseInt(parts[4] || '0', 10);
    this.fullmove = parseInt(parts[5] || '1', 10);
  }

  clone() {
    const p = Object.create(Position.prototype);
    p.board = this.board.slice();
    p.turn = this.turn;
    p.castling = this.castling;
    p.ep = this.ep;
    p.halfmove = this.halfmove;
    p.fullmove = this.fullmove;
    return p;
  }

  fen() {
    return `${this.placement()} ${this.turn} ${this.castling || '-'} ${
      this.ep >= 0 ? sqName(this.ep) : '-'} ${this.halfmove} ${this.fullmove}`;
  }

  placement() {
    const rows = [];
    for (let r = 7; r >= 0; r--) {
      let row = '';
      let empty = 0;
      for (let f = 0; f < 8; f++) {
        const p = this.board[r * 8 + f];
        if (!p) empty++;
        else {
          if (empty) row += empty;
          empty = 0;
          row += p;
        }
      }
      if (empty) row += empty;
      rows.push(row);
    }
    return rows.join('/');
  }

  // Key for repetition detection. En passant counts only if a capture is legal.
  repetitionKey() {
    let ep = '-';
    if (this.ep >= 0 && this.legalMoves().some((m) => m.flag === 'ep')) ep = sqName(this.ep);
    return `${this.placement()} ${this.turn} ${this.castling || '-'} ${ep}`;
  }

  kingSquare(color) {
    const k = color === 'w' ? 'K' : 'k';
    return this.board.indexOf(k);
  }

  // Is `sq` attacked by any piece of colour `by`?
  attacked(sq, by) {
    const b = this.board;
    const own = (p, t) => p && colorOf(p) === by && typeOf(p) === t;
    const pawnDir = by === 'w' ? -1 : 1; // look backwards from the target
    for (const df of [-1, 1]) {
      const s = step(sq, df, pawnDir);
      if (s >= 0 && own(b[s], 'p')) return true;
    }
    for (const [df, dr] of KNIGHT_D) {
      const s = step(sq, df, dr);
      if (s >= 0 && own(b[s], 'n')) return true;
    }
    for (const [df, dr] of KING_D) {
      const s = step(sq, df, dr);
      if (s >= 0 && own(b[s], 'k')) return true;
    }
    const slide = (dirs, types) => {
      for (const [df, dr] of dirs) {
        let s = step(sq, df, dr);
        while (s >= 0) {
          const p = b[s];
          if (p) {
            if (colorOf(p) === by && types.includes(typeOf(p))) return true;
            break;
          }
          s = step(s, df, dr);
        }
      }
      return false;
    };
    return slide(ROOK_D, 'rq') || slide(BISHOP_D, 'bq');
  }

  inCheck(color = this.turn) {
    const k = this.kingSquare(color);
    return k >= 0 && this.attacked(k, color === 'w' ? 'b' : 'w');
  }

  pseudoMoves() {
    const moves = [];
    const b = this.board;
    const us = this.turn;
    const them = us === 'w' ? 'b' : 'w';
    const add = (from, to, flag = '') => {
      const piece = b[from];
      const captured = flag === 'ep' ? (us === 'w' ? 'p' : 'P') : b[to];
      if (typeOf(piece) === 'p' && (rankOf(to) === 7 || rankOf(to) === 0)) {
        for (const promo of ['q', 'r', 'b', 'n']) moves.push({ from, to, piece, captured, promo, flag });
      } else moves.push({ from, to, piece, captured, promo: null, flag });
    };

    for (let from = 0; from < 64; from++) {
      const p = b[from];
      if (!p || colorOf(p) !== us) continue;
      const t = typeOf(p);
      if (t === 'p') {
        const dir = us === 'w' ? 1 : -1;
        const startRank = us === 'w' ? 1 : 6;
        const one = step(from, 0, dir);
        if (one >= 0 && !b[one]) {
          add(from, one);
          const two = step(from, 0, 2 * dir);
          if (rankOf(from) === startRank && !b[two]) add(from, two, 'double');
        }
        for (const df of [-1, 1]) {
          const to = step(from, df, dir);
          if (to < 0) continue;
          if (b[to] && colorOf(b[to]) === them) add(from, to);
          else if (to === this.ep) add(from, to, 'ep');
        }
      } else if (t === 'n' || t === 'k') {
        for (const [df, dr] of t === 'n' ? KNIGHT_D : KING_D) {
          const to = step(from, df, dr);
          if (to >= 0 && (!b[to] || colorOf(b[to]) === them)) add(from, to);
        }
        if (t === 'k') this.castleMoves(from, add);
      } else {
        const dirs = t === 'r' ? ROOK_D : t === 'b' ? BISHOP_D : ROOK_D.concat(BISHOP_D);
        for (const [df, dr] of dirs) {
          let to = step(from, df, dr);
          while (to >= 0) {
            if (b[to]) {
              if (colorOf(b[to]) === them) add(from, to);
              break;
            }
            add(from, to);
            to = step(to, df, dr);
          }
        }
      }
    }
    return moves;
  }

  castleMoves(from, add) {
    const us = this.turn;
    const them = us === 'w' ? 'b' : 'w';
    const home = us === 'w' ? 4 : 60;
    if (from !== home || this.attacked(home, them)) return;
    const b = this.board;
    const rook = us === 'w' ? 'R' : 'r';
    const [kSide, qSide] = us === 'w' ? ['K', 'Q'] : ['k', 'q'];
    if (this.castling.includes(kSide) && b[home + 3] === rook && !b[home + 1] && !b[home + 2] &&
        !this.attacked(home + 1, them) && !this.attacked(home + 2, them)) {
      add(home, home + 2, 'castle');
    }
    if (this.castling.includes(qSide) && b[home - 4] === rook && !b[home - 1] && !b[home - 2] &&
        !b[home - 3] && !this.attacked(home - 1, them) && !this.attacked(home - 2, them)) {
      add(home, home - 2, 'castle');
    }
  }

  legalMoves() {
    const us = this.turn;
    return this.pseudoMoves().filter((m) => {
      const next = this.clone();
      next.applyRaw(m);
      return !next.inCheck(us);
    });
  }

  // Applies a move without legality checks. Updates every FEN field.
  applyRaw(m) {
    const b = this.board;
    const us = this.turn;
    const piece = b[m.from];
    const t = typeOf(piece);
    const capture = !!b[m.to] || m.flag === 'ep';

    b[m.to] = m.promo ? (us === 'w' ? m.promo.toUpperCase() : m.promo) : piece;
    b[m.from] = null;
    if (m.flag === 'ep') b[m.to + (us === 'w' ? -8 : 8)] = null;
    if (m.flag === 'castle') {
      if (m.to > m.from) { b[m.from + 1] = b[m.from + 3]; b[m.from + 3] = null; }
      else { b[m.from - 1] = b[m.from - 4]; b[m.from - 4] = null; }
    }

    const strip = (chars) => { for (const c of chars) this.castling = this.castling.replace(c, ''); };
    if (t === 'k') strip(us === 'w' ? 'KQ' : 'kq');
    for (const sq of [m.from, m.to]) {
      if (sq === 0) strip('Q');
      if (sq === 7) strip('K');
      if (sq === 56) strip('q');
      if (sq === 63) strip('k');
    }

    this.ep = m.flag === 'double' ? (m.from + m.to) / 2 : -1;
    this.halfmove = t === 'p' || capture ? 0 : this.halfmove + 1;
    if (us === 'b') this.fullmove++;
    this.turn = us === 'w' ? 'b' : 'w';
  }

  // Standard Algebraic Notation of a legal move, computed before it is played.
  san(m, legal = this.legalMoves()) {
    let s;
    const t = typeOf(m.piece);
    if (m.flag === 'castle') s = m.to > m.from ? 'O-O' : 'O-O-O';
    else {
      const capture = !!m.captured;
      if (t === 'p') {
        s = capture ? FILES[fileOf(m.from)] + 'x' : '';
        s += sqName(m.to);
        if (m.promo) s += '=' + m.promo.toUpperCase();
      } else {
        s = t.toUpperCase();
        const rivals = legal.filter((o) => o.piece === m.piece && o.to === m.to && o.from !== m.from);
        if (rivals.length) {
          const sameFile = rivals.some((o) => fileOf(o.from) === fileOf(m.from));
          const sameRank = rivals.some((o) => rankOf(o.from) === rankOf(m.from));
          if (!sameFile) s += FILES[fileOf(m.from)];
          else if (!sameRank) s += rankOf(m.from) + 1;
          else s += sqName(m.from);
        }
        if (capture) s += 'x';
        s += sqName(m.to);
      }
    }
    const next = this.clone();
    next.applyRaw(m);
    if (next.inCheck()) s += next.legalMoves().length ? '+' : '#';
    return s;
  }

  insufficientMaterial() {
    const pieces = [];
    for (let sq = 0; sq < 64; sq++) {
      const p = this.board[sq];
      if (p && typeOf(p) !== 'k') pieces.push({ t: typeOf(p), sq });
    }
    if (pieces.length === 0) return true;
    if (pieces.length === 1 && 'nb'.includes(pieces[0].t)) return true;
    // Only bishops, all on squares of one colour.
    if (pieces.every((x) => x.t === 'b')) {
      const shade = (sq) => (fileOf(sq) + rankOf(sq)) & 1;
      return pieces.every((x) => shade(x.sq) === shade(pieces[0].sq));
    }
    return false;
  }
}

export const moveToUci = (m) => sqName(m.from) + sqName(m.to) + (m.promo || '');

// A game: a start position plus a list of moves, with history and result.
export class Game {
  constructor(fen = START_FEN) {
    this.startFen = fen;
    this.reset(fen);
  }

  reset(fen = this.startFen) {
    this.startFen = fen;
    this.positions = [new Position(fen)];
    this.moves = []; // { ...move, san, uci }
  }

  get pos() {
    return this.positions[this.positions.length - 1];
  }

  legalMoves() {
    return this.status().over ? [] : this.pos.legalMoves();
  }

  findMove(uci) {
    return this.pos.legalMoves().find((m) => moveToUci(m) === uci) || null;
  }

  play(move) {
    const legal = this.pos.legalMoves();
    const m = typeof move === 'string'
      ? legal.find((x) => moveToUci(x) === move)
      : legal.find((x) => x.from === move.from && x.to === move.to && (x.promo || null) === (move.promo || null));
    if (!m) return null;
    const san = this.pos.san(m, legal);
    const next = this.pos.clone();
    next.applyRaw(m);
    const record = { ...m, san, uci: moveToUci(m) };
    this.positions.push(next);
    this.moves.push(record);
    return record;
  }

  undo() {
    if (!this.moves.length) return null;
    this.positions.pop();
    return this.moves.pop();
  }

  // { over, result: '1-0' | '0-1' | '1/2-1/2' | '*', reason }
  status() {
    const pos = this.pos;
    const legal = pos.legalMoves();
    if (!legal.length) {
      if (pos.inCheck()) {
        return { over: true, result: pos.turn === 'w' ? '0-1' : '1-0', reason: 'checkmate' };
      }
      return { over: true, result: '1/2-1/2', reason: 'stalemate' };
    }
    if (pos.insufficientMaterial()) return { over: true, result: '1/2-1/2', reason: 'insufficient material' };
    if (pos.halfmove >= 100) return { over: true, result: '1/2-1/2', reason: 'fifty-move rule' };
    const key = pos.repetitionKey();
    let count = 0;
    for (let i = this.positions.length - 1; i >= 0 && i >= this.positions.length - 1 - pos.halfmove; i--) {
      if (this.positions[i].repetitionKey() === key) count++;
    }
    if (count >= 3) return { over: true, result: '1/2-1/2', reason: 'threefold repetition' };
    return { over: false, result: '*', reason: '' };
  }

  pgn(tags = {}) {
    const st = this.status();
    const all = { Event: 'Casual game', Site: 'Endgame GUI', Date: new Date().toISOString().slice(0, 10).replace(/-/g, '.'),
      Round: '-', White: '?', Black: '?', Result: tags.Result || st.result, ...tags };
    if (this.startFen !== START_FEN) { all.SetUp = '1'; all.FEN = this.startFen; }
    let out = Object.entries(all).map(([k, v]) => `[${k} "${v}"]`).join('\n') + '\n\n';
    const first = this.positions[0];
    let num = first.fullmove;
    let line = '';
    this.moves.forEach((m, i) => {
      const whiteToMove = (first.turn === 'w') === (i % 2 === 0);
      if (whiteToMove) line += `${num}. `;
      else if (i === 0) line += `${num}... `;
      line += m.san + ' ';
      if (!whiteToMove) num++;
    });
    out += (line + all.Result).replace(/(.{1,79})(\s|$)/g, '$1\n');
    return out.trim() + '\n';
  }
}
