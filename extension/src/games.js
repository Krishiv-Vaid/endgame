// Loads a game for review and turns it into moves the board can replay.
//
// Only finished games are accepted. A Lichess game must report a finished
// status; a Chess.com game must already be in the player's public archive,
// which only lists games that have ended; a pasted PGN must carry a result.

import { Game, START_FEN } from './chess.js';

export class NotFinished extends Error {}

const RESULTS = ['1-0', '0-1', '1/2-1/2'];

// ---------------------------------------------------------------------------
// Recognising a game page from its URL
// ---------------------------------------------------------------------------

// Lichess pages whose path looks like an eight-character game ID.
const LICHESS_PAGES = ['analysis', 'training', 'practice', 'streamer', 'insights', 'features', 'password', 'variants'];

// Returns { site: 'lichess' | 'chesscom', id } or null.
export function gameFromUrl(href) {
  let url;
  try { url = new URL(href); } catch { return null; }
  const host = url.hostname.replace(/^www\./, '');
  const path = url.pathname;
  if (host === 'lichess.org') {
    // /abcdEFGH, /abcdEFGHwxyz (player link), /abcdEFGH/black
    const m = path.match(/^\/([a-zA-Z0-9]{8})(?:[a-zA-Z0-9]{4})?(?:\/(?:white|black))?\/?$/);
    return m && !LICHESS_PAGES.includes(m[1].toLowerCase()) ? { site: 'lichess', id: m[1] } : null;
  }
  if (host === 'chess.com') {
    // /game/live/123, /game/daily/123, /live/game/123, /daily/game/123,
    // /analysis/game/live/123, /game/123
    const m = path.match(/\/(?:game\/(?:live|daily)|live\/game|daily\/game|game)\/(\d+)/);
    return m ? { site: 'chesscom', id: m[1] } : null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// PGN
// ---------------------------------------------------------------------------

export function parsePgn(text) {
  const tags = {};
  for (const m of text.matchAll(/\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]/g)) tags[m[1]] = m[2];
  let body = text.replace(/\[(\w+)\s+"((?:[^"\\]|\\.)*)"\]/g, ' ');
  body = body.replace(/\{[^}]*\}/g, ' ').replace(/;[^\n]*/g, ' ');
  // Strip variations, innermost first.
  let prev;
  do { prev = body; body = body.replace(/\([^()]*\)/g, ' '); } while (body !== prev);
  body = body.replace(/\$\d+/g, ' ').replace(/\d+\.(\.\.)?/g, ' ');
  const tokens = body.split(/\s+/).filter(Boolean);
  let result = tags.Result || '*';
  const sans = [];
  for (const t of tokens) {
    if ([...RESULTS, '*'].includes(t)) { if (result === '*') result = t; continue; }
    sans.push(t);
  }
  return { tags, sans, result };
}

// Plays SAN moves from a start position; throws on the first one it can't read.
export function replay(startFen, sans) {
  const game = new Game(startFen);
  for (const raw of sans) {
    let s = raw.replace(/[+#!?]+$/g, '').replace(/^0-0-0$/, 'O-O-O').replace(/^0-0$/, 'O-O');
    s = s.replace(/^([a-h](?:x[a-h])?[18])([QRBN])$/, '$1=$2'); // e8Q -> e8=Q
    const legal = game.pos.legalMoves();
    const m = legal.find((x) => game.pos.san(x, legal).replace(/[+#]$/, '') === s);
    if (!m) throw new Error(`Could not read move ${game.moves.length + 1} ("${raw}").`);
    game.play(m);
  }
  return game;
}

function finish(info) {
  if (!RESULTS.includes(info.result)) {
    throw new NotFinished('This game has not finished. Reviews are only available once a game is over.');
  }
  info.game = replay(info.startFen, info.sans);
  return info;
}

export function fromPgn(text) {
  const { tags, sans, result } = parsePgn(text);
  if (tags.Variant && !/^(standard|from position)$/i.test(tags.Variant)) {
    throw new Error(`${tags.Variant} games are not supported.`);
  }
  return finish({
    site: 'pgn', white: tags.White || 'White', black: tags.Black || 'Black', result,
    startFen: tags.FEN || START_FEN, sans, url: tags.Link || tags.Site || '',
  });
}

// ---------------------------------------------------------------------------
// Lichess
// ---------------------------------------------------------------------------

const LICHESS_LIVE = ['created', 'started'];

export async function fromLichess(id) {
  const res = await fetch(`https://lichess.org/game/export/${encodeURIComponent(id)}?moves=true&tags=true&clocks=false&evals=false&opening=false`, {
    headers: { Accept: 'application/json' },
  });
  if (res.status === 404) throw new Error('Lichess has no game with this ID.');
  if (!res.ok) throw new Error(`Lichess answered HTTP ${res.status}. Try again in a minute.`);
  const g = await res.json();
  if (LICHESS_LIVE.includes(g.status)) {
    throw new NotFinished('This game is still being played. Reviews are only available once a game is over.');
  }
  if (!['standard', 'fromPosition'].includes(g.variant)) throw new Error(`${g.variant} games are not supported.`);
  const name = (p) => p?.user?.name || (p?.aiLevel ? `Lichess AI level ${p.aiLevel}` : 'Anonymous');
  const result = g.winner === 'white' ? '1-0' : g.winner === 'black' ? '0-1'
    : g.status === 'aborted' || g.status === 'noStart' ? 'aborted' : '1/2-1/2';
  if (result === 'aborted') throw new Error('This game was aborted, so there is nothing to review.');
  return finish({
    site: 'lichess', white: name(g.players?.white), black: name(g.players?.black), result,
    startFen: g.initialFen || START_FEN, sans: (g.moves || '').split(' ').filter(Boolean),
    url: `https://lichess.org/${g.id}`,
  });
}

// ---------------------------------------------------------------------------
// Chess.com
// ---------------------------------------------------------------------------

const ARCHIVE_MONTHS = 3;

// Looks the game up in the player's public archive of finished games.
export async function fromChessCom(id, username) {
  if (!username) throw new Error('Add your Chess.com username in the extension popup to review Chess.com games.');
  const user = encodeURIComponent(username.trim().toLowerCase());
  const list = await fetch(`https://api.chess.com/pub/player/${user}/games/archives`);
  if (list.status === 404) throw new Error(`Chess.com has no player called "${username}".`);
  if (!list.ok) throw new Error(`Chess.com answered HTTP ${list.status}. Try again in a minute.`);
  const months = ((await list.json()).archives || []).slice(-ARCHIVE_MONTHS).reverse();
  for (const month of months) {
    const res = await fetch(month);
    if (!res.ok) continue;
    const g = ((await res.json()).games || []).find((x) => String(x.url || '').endsWith(`/${id}`));
    if (!g) continue;
    if (g.rules && g.rules !== 'chess') throw new Error(`${g.rules} games are not supported.`);
    const info = fromPgn(g.pgn);
    return { ...info, site: 'chesscom', url: g.url };
  }
  throw new NotFinished(
    `This game isn't in ${username}'s finished games yet. If it just ended, wait a minute and try again. `
    + 'Games still in progress can\'t be reviewed.');
}
