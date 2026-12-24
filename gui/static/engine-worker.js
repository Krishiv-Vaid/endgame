// Runs the WebAssembly engine off the main thread. One search at a time; info
// lines are passed on while it runs. The page stops a search by terminating
// this worker.
let current = null; // { id, lines }

function parseInfo(line) {
  const t = line.split(/\s+/);
  const out = { multipv: 1 };
  for (let i = 1; i < t.length; i++) {
    const k = t[i];
    if (k === 'score') { out.score = { type: t[i + 1], value: parseInt(t[i + 2], 10) }; i += 2; }
    else if (k === 'pv') { out.pv = t.slice(i + 1); break; }
    else if (['depth', 'seldepth', 'multipv', 'nodes', 'nps', 'time'].includes(k)) { out[k] = parseInt(t[i + 1], 10); i++; }
  }
  return out;
}

function onLine(line) {
  if (!current || !line.startsWith('info') || !line.includes(' pv ')) return;
  const info = parseInfo(line);
  if (info.multipv === 1) current.best = info;
  if (current.live) postMessage({ type: 'info', id: current.id, info });
}

importScripts('engine/endgame.js');

EndgameModule({
  locateFile: (path) => 'engine/' + path,
  print: onLine,
  printErr: () => {},
}).then((M) => {
  M.ccall('eg_init', null, ['number'], [32]);
  const search = M.cwrap('eg_search', 'string', ['string', 'string', 'number', 'number', 'string']);
  self.onmessage = (e) => {
    const d = e.data;
    if (d.type === 'newgame') {
      M.ccall('eg_new_game', null, [], []);
    } else if (d.type === 'search') {
      current = { id: d.id, live: d.live, best: null };
      M.ccall('eg_set_multipv', null, ['number'], [d.multipv || 1]);
      const best = search(d.fen, (d.moves || []).join(' '), d.depth || 0, d.movetime || 0, d.exclude || '');
      postMessage({ type: 'result', id: d.id, bestmove: best || null, ...(current.best || {}) });
      current = null;
    }
  };
  postMessage({ type: 'ready' });
}, (err) => postMessage({ type: 'error', message: String(err) }));
