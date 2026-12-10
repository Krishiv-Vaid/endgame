// Engine access for the page. Prefers the WebAssembly build in a Web Worker,
// so the board works from any static host (and on phones); falls back to the
// local UCI server (gui/server.py) when the WebAssembly files are not built.

let mode = null; // 'wasm' | 'server'
let worker = null;
let pending = null; // { id, resolve, reject }
let nextId = 1;

class Stopped extends Error {}

function spawn() {
  return new Promise((resolve, reject) => {
    const w = new Worker('engine-worker.js');
    const timer = setTimeout(() => { w.terminate(); reject(new Error('engine load timed out')); }, 20000);
    w.onmessage = (e) => {
      const d = e.data;
      if (d.type === 'ready') { clearTimeout(timer); worker = w; resolve(); }
      else if (d.type === 'error') { clearTimeout(timer); w.terminate(); reject(new Error(d.message)); }
      else if (d.type === 'result' && pending && pending.id === d.id) {
        const p = pending;
        pending = null;
        p.resolve(d);
      }
    };
    w.onerror = (e) => {
      clearTimeout(timer);
      if (worker !== w) { w.terminate(); reject(new Error(e.message || 'engine failed to load')); }
      else if (pending) { const p = pending; pending = null; p.reject(new Error(e.message || 'engine crashed')); }
    };
  });
}

async function post(path, body) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

export async function init() {
  try {
    await spawn();
    mode = 'wasm';
  } catch (wasmError) {
    try {
      await post('/api/info');
      mode = 'server';
    } catch {
      throw wasmError;
    }
  }
  return mode;
}

// { fen, moves: [uci...], depth?, movetime? } -> { bestmove, score, depth, pv }
export async function search(params) {
  if (mode === 'server') return post('/api/search', params);
  if (mode !== 'wasm') throw new Error('engine not loaded');
  if (pending) await stop();
  if (!worker) await spawn();
  return new Promise((resolve, reject) => {
    const id = nextId++;
    pending = { id, resolve, reject };
    worker.postMessage({ type: 'search', id, ...params });
  });
}

// Abandons the current search, if any. In the worker that means restarting it.
export async function stop() {
  if (mode === 'server') { post('/api/stop', {}).catch(() => {}); return; }
  if (!pending) return;
  const p = pending;
  pending = null;
  worker.terminate();
  worker = null;
  p.reject(new Stopped('stopped'));
  await spawn();
}

export function newGame() {
  if (mode === 'server') post('/api/newgame', {}).catch(() => {});
  else if (worker && !pending) worker.postMessage({ type: 'newgame' });
}
