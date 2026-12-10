// Piece artwork: flat vector pieces drawn for this GUI on a 100×100 grid.

const BASE = '<path d="M24 90h52a3 3 0 0 0 3-3v-4a3 3 0 0 0-3-3H24a3 3 0 0 0-3 3v4a3 3 0 0 0 3 3z"/>';
const CROWN_BASE = '<path d="M26 82h48l-3-10H29z"/>' + BASE;

const SHAPES = {
  p: `<circle cx="50" cy="30" r="13"/>
      <rect x="36" y="44" width="28" height="7" rx="3.5"/>
      <path d="M39 51h22c1 12 6 21 13 29H26c7-8 12-17 13-29z"/>${BASE}`,
  r: `<path d="M28 16h10v8h6v-8h12v8h6v-8h10v22H28z"/>
      <rect x="30" y="38" width="40" height="7" rx="2"/>
      <path d="M35 45h30l3 35H32z"/>${BASE}`,
  n: `<path d="M33 80c-1-10 3-17 11-24l-9 1c-7 3-13 1-14-6-1-4 1-7 5-11l14-14 1-11 8 7c17 1 28 13 28 32 0 11-3 18-4 26z"/>
      <circle class="detail" cx="45" cy="34" r="3.2"/>
      <path class="detail-line" d="M58 26c7 5 11 13 11 24"/>${BASE}`,
  b: `<circle cx="50" cy="11" r="5.5"/>
      <path d="M50 17c13 9 18 22 12 34H38c-6-12-1-25 12-34z"/>
      <path class="detail-line" d="M55 27l-9 11"/>
      <rect x="36" y="51" width="28" height="7" rx="3"/>
      <path d="M40 58h20c1 9 5 16 12 22H28c7-6 11-13 12-22z"/>${BASE}`,
  q: `<circle cx="18" cy="27" r="5.5"/><circle cx="35" cy="19" r="5.5"/><circle cx="50" cy="15" r="5.5"/>
      <circle cx="65" cy="19" r="5.5"/><circle cx="82" cy="27" r="5.5"/>
      <path d="M27 72l-8-42 15 18 2-26 10 25 4-28 4 28 10-25 2 26 15-18-8 42z"/>${CROWN_BASE}`,
  k: `<path d="M46 6h8v8h8v8h-8v10h-8V22h-8v-8h8z"/>
      <path d="M29 72l-4-14c-6-18 6-28 17-26 4 1 7 4 8 8 1-4 4-7 8-8 11-2 23 8 17 26l-4 14z"/>
      <path class="detail-line" d="M33 62h34"/>${CROWN_BASE}`,
};

export function pieceSvg(piece) {
  const white = piece === piece.toUpperCase();
  return `<svg viewBox="0 0 100 100" class="piece-svg ${white ? 'pw' : 'pb'}" aria-hidden="true">${
    SHAPES[piece.toLowerCase()]}</svg>`;
}

export const PIECE_NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
