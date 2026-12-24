import { gameFromUrl } from './games.js';

const $ = (id) => document.getElementById(id);
const api = globalThis.browser ?? globalThis.chrome;
const SITE_NAMES = { lichess: 'Lichess', chesscom: 'Chess.com' };

function openReview(params) {
  api.tabs.create({ url: api.runtime.getURL(`review.html?${new URLSearchParams(params)}`) });
  window.close();
}

const saved = await api.storage.local.get(['chesscomUser', 'lichessUser']);
$('chesscom').value = saved.chesscomUser || '';
$('lichess').value = saved.lichessUser || '';
if (!saved.chesscomUser) $('accounts').open = true;
for (const [id, key] of [['chesscom', 'chesscomUser'], ['lichess', 'lichessUser']]) {
  $(id).addEventListener('input', () => api.storage.local.set({ [key]: $(id).value.trim() }));
}

const [tab] = await api.tabs.query({ active: true, currentWindow: true });
const found = tab?.url ? gameFromUrl(tab.url) : null;
if (found) {
  $('detected').textContent = `${SITE_NAMES[found.site]} game found on this tab.`;
  $('detected').classList.add('yes');
  $('review').disabled = false;
  $('review').addEventListener('click', () => openReview({ src: found.site, id: found.id }));
} else {
  $('detected').textContent = 'Open a finished game on Lichess or Chess.com, or paste one.';
}
$('paste').addEventListener('click', () => openReview({ src: 'pgn' }));
