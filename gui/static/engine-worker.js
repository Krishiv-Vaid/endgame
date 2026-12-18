// Runs the WebAssembly engine off the main thread. One search at a time;
// the page stops a search by terminating this worker.
let lines = [];

function parseInfo(line) {
  const t = line.split(/\s+/);
  const out = {};
  for (let i = 1; i < t.length; i++) {
    const k = t[i];
    if (k === 'score') { out.score = { type: t[i + 1], value: parseInt(t[i + 2], 10) }; i += 2; }
    else if (k === 'pv') { out.pv = t.slice(i + 1); break; }
    else if (['depth', 'seldepth', 'nodes', 'nps', 'time'].includes(k)) { out[k] = parseInt(t[i + 1], 10); i++; }
  }
  return out;
}

importScripts('engine/endgame.js');

EndgameModule({
  locateFile: (path) => 'engine/' + path,
  print: (line) => lines.push(line),
  printErr: () => {},
}).then((M) => {
  M.ccall('eg_init', null, ['number'], [32]);
  const search = M.cwrap('eg_search', 'string', ['string', 'string', 'number', 'number', 'string']);
  self.onmessage = (e) => {
    const d = e.data;
    if (d.type === 'newgame') {
      M.ccall('eg_new_game', null, [], []);
    } else if (d.type === 'search') {
      lines = [];
      const best = search(d.fen, (d.moves || []).join(' '), d.depth || 0, d.movetime || 0, d.exclude || '');
      const info = [...lines].reverse().find((l) => l.startsWith('info') && l.includes(' pv '));
      postMessage({ type: 'result', id: d.id, bestmove: best || null, ...(info ? parseInfo(info) : {}) });
    }
  };
  postMessage({ type: 'ready' });
}, (err) => postMessage({ type: 'error', message: String(err) }));
