// Piece artwork, drawn for this project on a 100×100 grid.
//
// A piece is a silhouette made of simple shapes, plus inner lines. It is
// painted in layers: outline, shadow colour, then the same silhouette in the
// main colour shifted left and clipped, which leaves a shaded right edge.
// Each piece becomes a standalone SVG image. Its large nominal size keeps
// browsers from drawing it small and enlarging it.

const FOOT = '<path d="M24 91c-3 0-4-2-4-4 0-6 4-9 9-10h42c5 1 9 4 9 10 0 2-1 4-4 4z"/>';
const FOOT_LINE = '<path d="M29 78h42"/>';

const SHAPES = {
  p: {
    body: `<circle cx="50" cy="29" r="15"/><path d="M35 43h30c3 0 4 2 4 4s-1 4-4 4h-5c1 11 6 19 13 27H27c7-8 12-16 13-27h-5c-3 0-4-2-4-4s1-4 4-4z"/>${FOOT}`,
    line: `<path d="M41 51h18"/>${FOOT_LINE}`,
  },
  n: {
    body: `<path d="M29 79c-1-13 6-20 13-26 4-3 6-6 6-10-5 5-10 6-14 9-3 2-4 5-8 5-5 0-10-5-10-10 0-3 2-6 4-9l10-15c0-5 0-10-2-15 5 1 10 4 13 7 9-2 18 1 25 8 10 10 13 25 12 41 0 6-1 10-2 15z"/>${FOOT}`,
    line: `<path d="M55 21c10 6 15 19 14 37"/>${FOOT_LINE}`,
    dot: '<circle cx="38" cy="30" r="3.4"/><circle cx="22.500" cy="46.500" r="2"/>',
  },
  b: {
    body: `<circle cx="50" cy="12" r="6"/><path d="M50 16c13 8 20 18 20 29 0 7-4 11-8 14 1 8 5 14 10 19H28c5-5 9-11 10-19-4-3-8-7-8-14 0-11 7-21 20-29z"/>${FOOT}`,
    line: `<path d="M50 29v18M41 38h18M38 59h24"/>${FOOT_LINE}`,
  },
  r: {
    body: `<path d="M25 14h12v8h7v-8h12v8h7v-8h12v20c0 3-2 5-5 6l-3 1 3 37H30l3-37-3-1c-3-1-5-3-5-6z"/>${FOOT}`,
    line: `<path d="M33 41h34"/>${FOOT_LINE}`,
  },
  q: {
    body: `<circle cx="14" cy="29" r="6"/><circle cx="32" cy="18" r="6"/><circle cx="50" cy="13" r="6"/><circle cx="68" cy="18" r="6"/><circle cx="86" cy="29" r="6"/><path d="M27 78c0-5-2-10-4-15L13 31l17 16 2-28 11 25 7-29 7 29 11-25 2 28 17-16-10 32c-2 5-4 10-4 15z"/>${FOOT}`,
    line: `<path d="M24 65c17-5 35-5 52 0"/>${FOOT_LINE}`,
  },
  k: {
    body: `<path d="M45 5h10v8h8v9h-8v15H45V22h-8v-9h8z"/><path d="M29 78c0-6-2-11-6-16-5-6-8-11-8-17 0-9 7-15 16-15 9 0 15 4 19 11 4-7 10-11 19-11 9 0 16 6 16 15 0 6-3 11-8 17-4 5-6 10-6 16z"/>${FOOT}`,
    line: `<path d="M50 41v20M26 65c16-5 32-5 48 0"/>${FOOT_LINE}`,
  },
};

// main, shade, outline, inner lines; for White and for Black
export const PIECE_SETS = {
  studio: { name: 'Studio', w: ['#ffffff', '#d9d7d0', '#4b4843', '#77736c'], b: ['#5b5853', '#3f3c38', '#1d1b19', '#a29e96'] },
  flat: { name: 'Flat', w: ['#fbfbf8', '#fbfbf8', '#33353a', '#33353a'], b: ['#33353a', '#33353a', '#17181a', '#e6e5e0'] },
  walnut: { name: 'Walnut', w: ['#f7e3bf', '#dfbf8b', '#6a4a2b', '#a37a4a'], b: ['#7d4e30', '#5b3620', '#2c180d', '#d2a27c'] },
  marine: { name: 'Marine', w: ['#f4f8fb', '#cbd8e3', '#33475c', '#6d859c'], b: ['#34526f', '#233a51', '#101d2a', '#9dbbd6'] },
};

const cache = new Map();

export function pieceUrl(piece, set = 'studio') {
  const key = set + piece;
  let url = cache.get(key);
  if (!url) {
    const type = piece.toLowerCase();
    const [main, shade, outline, inner] = (PIECE_SETS[set] || PIECE_SETS.studio)[piece === type ? 'b' : 'w'];
    const { body, line, dot = '' } = SHAPES[type];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="800" viewBox="0 0 100 100"><defs><clipPath id="c">${body}</clipPath></defs>`
      + `<g fill="${outline}" stroke="${outline}" stroke-width="5" stroke-linejoin="round">${body}</g>`
      + `<g fill="${shade}">${body}</g><g clip-path="url(#c)"><g fill="${main}" transform="translate(-7 -1)">${body}</g></g>`
      + `<g fill="none" stroke="${inner}" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round">${line}</g>`
      + `<g fill="${inner}">${dot}</g></svg>`;
    url = `data:image/svg+xml,${encodeURIComponent(svg)}`;
    cache.set(key, url);
  }
  return url;
}

export const pieceImg = (piece, set) => `<img class="piece-img" src="${pieceUrl(piece, set)}" alt="" draggable="false">`;

export const PIECE_NAMES = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
