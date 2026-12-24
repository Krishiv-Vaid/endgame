// Wooden board sounds, synthesised (no audio files).
//
// A piece landing on a board is a very short impact (filtered noise) that
// excites a handful of inharmonic resonances in the wood, each dying away in
// a few tens of milliseconds, plus a low thump from the board's body. Every
// sound is built from those parts, then played through a small-room echo.
// The synthesis is plain math so it can also run outside the browser.

const MOVE = {
  thump: { f: 150, tau: 0.024, amp: 0.55 },
  modes: [
    { f: 690, tau: 0.040, amp: 1.0 },
    { f: 1475, tau: 0.026, amp: 0.5 },
    { f: 2330, tau: 0.015, amp: 0.3 },
    { f: 3560, tau: 0.008, amp: 0.16 },
  ],
  noise: { amp: 0.45, tau: 0.0016, cutoff: 3800 },
};

// Piece striking piece: smaller, harder bodies, so higher and shorter.
const CLACK = {
  thump: null,
  modes: [
    { f: 1880, tau: 0.018, amp: 1.0 },
    { f: 2960, tau: 0.011, amp: 0.55 },
    { f: 4420, tau: 0.006, amp: 0.3 },
  ],
  noise: { amp: 0.6, tau: 0.0010, cutoff: 6500 },
};

// Deterministic pseudo-random numbers, so variants are reproducible.
function rng(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    return ((s >>> 0) / 4294967296) * 2 - 1;
  };
}

// Adds one impact into `out` (Float32Array) at `start` seconds.
function hit(out, sr, start, model, { pitch = 1, gain = 1, decay = 1, seed = 1 } = {}) {
  const rand = rng(seed);
  const s0 = Math.floor(start * sr);
  const len = Math.min(out.length - s0, Math.floor(0.25 * sr));
  const attack = 0.0006 * sr;
  const parts = [...model.modes, ...(model.thump ? [model.thump] : [])].map((m) => ({
    w: (2 * Math.PI * m.f * pitch * (1 + rand() * 0.015)) / sr,
    k: 1 / (m.tau * decay * sr),
    amp: m.amp * (1 + rand() * 0.15),
  }));
  // One-pole low-pass for the impact noise.
  const a = Math.exp((-2 * Math.PI * model.noise.cutoff) / sr);
  let lp = 0;
  for (let i = 0; i < len; i++) {
    const env = Math.min(1, i / attack);
    let v = 0;
    for (const p of parts) v += p.amp * Math.exp(-i * p.k) * Math.sin(p.w * i);
    lp = a * lp + (1 - a) * rand();
    v += model.noise.amp * 4 * lp * Math.exp(-i / (model.noise.tau * sr));
    out[s0 + i] += gain * env * v;
  }
}

function normalize(buf, peak = 0.9) {
  let max = 0;
  for (const v of buf) max = Math.max(max, Math.abs(v));
  if (max > 0) for (let i = 0; i < buf.length; i++) buf[i] *= peak / max;
  return buf;
}

// Returns { name: [Float32Array variants] } at sample rate `sr`.
export function renderSounds(sr) {
  const make = (seconds, fn) => {
    const out = new Float32Array(Math.ceil(seconds * sr));
    fn(out);
    return normalize(out);
  };
  const variants = (n, fn) => Array.from({ length: n }, (_, v) => fn(v));
  return {
    move: variants(4, (v) => make(0.25, (o) => hit(o, sr, 0.002, MOVE, { pitch: 1 + (v - 1.5) * 0.03, seed: 11 + v }))),
    capture: variants(3, (v) => make(0.3, (o) => {
      hit(o, sr, 0.002, CLACK, { gain: 0.55, seed: 21 + v });
      hit(o, sr, 0.032, MOVE, { pitch: 0.9 + v * 0.02, gain: 1, decay: 1.15, seed: 31 + v });
    })),
    castle: [make(0.4, (o) => {
      hit(o, sr, 0.002, MOVE, { pitch: 1.0, seed: 41 });
      hit(o, sr, 0.13, MOVE, { pitch: 0.94, gain: 0.85, seed: 42 });
    })],
    check: [make(0.25, (o) => hit(o, sr, 0.002, MOVE, { pitch: 1.07, decay: 0.9, seed: 51 }))],
    start: [make(0.45, (o) => {
      hit(o, sr, 0.002, MOVE, { pitch: 1.04, gain: 0.7, seed: 61 });
      hit(o, sr, 0.15, MOVE, { pitch: 0.98, gain: 0.8, seed: 62 });
    })],
    end: [make(0.5, (o) => hit(o, sr, 0.002, MOVE, { pitch: 0.72, decay: 1.8, seed: 71 }))],
  };
}

// Volume of each sound relative to a normal move.
const LEVEL = { move: 0.5, capture: 0.62, castle: 0.5, check: 0.58, start: 0.35, end: 0.55 };

// Small-room echo: short, dark decaying noise.
function roomImpulse(ctx) {
  const len = Math.floor(0.25 * ctx.sampleRate);
  const ir = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch);
    const rand = rng(97 + ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      lp = 0.7 * lp + 0.3 * rand();
      d[i] = lp * Math.exp(-i / (0.07 * ctx.sampleRate));
    }
    // Unit energy, so the echo level is set by `wet` alone.
    let e = 0;
    for (const v of d) e += v * v;
    const k = 1 / Math.sqrt(e || 1);
    for (let i = 0; i < len; i++) d[i] *= k;
  }
  return ir;
}

let ctx = null;
let buffers = null;
let dry = null;
let wet = null;

function setup() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  const raw = renderSounds(ctx.sampleRate);
  buffers = {};
  for (const [name, list] of Object.entries(raw)) {
    buffers[name] = list.map((data) => {
      const b = ctx.createBuffer(1, data.length, ctx.sampleRate);
      b.getChannelData(0).set(data);
      return b;
    });
  }
  dry = ctx.createGain();
  dry.gain.value = 1;
  dry.connect(ctx.destination);
  const verb = ctx.createConvolver();
  verb.normalize = false;
  verb.buffer = roomImpulse(ctx);
  wet = ctx.createGain();
  wet.gain.value = 0.35;
  verb.connect(wet).connect(ctx.destination);
  dry.verb = verb;
  return ctx;
}

// Browsers only allow audio after a user gesture: call this from one.
export function unlock() {
  const c = setup();
  if (c && c.state === 'suspended') c.resume();
}

let lastVariant = -1;
export function play(name) {
  const c = setup();
  if (!c || !buffers[name]) return;
  if (c.state === 'suspended') c.resume();
  const list = buffers[name];
  let i = Math.floor(Math.random() * list.length);
  if (list.length > 1 && i === lastVariant) i = (i + 1) % list.length;
  lastVariant = i;
  const src = c.createBufferSource();
  src.buffer = list[i];
  src.playbackRate.value = 1 + (Math.random() - 0.5) * 0.04;
  const g = c.createGain();
  g.gain.value = LEVEL[name] ?? 0.5;
  src.connect(g);
  g.connect(dry);
  g.connect(dry.verb);
  src.start();
}
