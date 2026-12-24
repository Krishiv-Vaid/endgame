// Wooden board sounds, synthesised (no audio files).
//
// A felted wooden piece set down on a wooden board: a soft, low knock that is
// over in a few hundredths of a second. What makes such a sound metallic is
// high tones that ring on, or an echo, so there are neither: the resonances
// are low and die within milliseconds, and the contact noise is dull.
// The synthesis is plain math so it can also run outside the browser.

const KNOCK = {
  modes: [
    { f: 185, tau: 0.016, amp: 0.7 },
    { f: 390, tau: 0.011, amp: 1.0 },
    { f: 720, tau: 0.006, amp: 0.5 },
    { f: 1150, tau: 0.003, amp: 0.2 },
  ],
  noise: { amp: 0.5, tau: 0.003, cutoff: 1100 },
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
function hit(out, sr, start, { pitch = 1, gain = 1, decay = 1, seed = 1 } = {}) {
  const rand = rng(seed);
  const s0 = Math.floor(start * sr);
  const len = Math.min(out.length - s0, Math.floor(0.25 * sr));
  const attack = 0.001 * sr;
  const parts = KNOCK.modes.map((m) => ({
    w: (2 * Math.PI * m.f * pitch * (1 + rand() * 0.015)) / sr,
    k: 1 / (m.tau * decay * sr),
    amp: m.amp * (1 + rand() * 0.15),
  }));
  // One-pole low-pass for the impact noise.
  const a = Math.exp((-2 * Math.PI * KNOCK.noise.cutoff) / sr);
  let lp = 0;
  for (let i = 0; i < len; i++) {
    const env = Math.min(1, i / attack);
    let v = 0;
    for (const p of parts) v += p.amp * Math.exp(-i * p.k) * Math.sin(p.w * i);
    lp = a * lp + (1 - a) * rand();
    v += KNOCK.noise.amp * 4 * lp * Math.exp(-i / (KNOCK.noise.tau * sr));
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
    move: variants(4, (v) => make(0.15, (o) => hit(o, sr, 0.002, { pitch: 1 + (v - 1.5) * 0.03, seed: 11 + v }))),
    // A capture is the same knock, heavier.
    capture: variants(3, (v) => make(0.18, (o) => hit(o, sr, 0.002, { pitch: 0.86 + v * 0.02, decay: 1.2, seed: 31 + v }))),
    castle: [make(0.3, (o) => {
      hit(o, sr, 0.002, { seed: 41 });
      hit(o, sr, 0.12, { pitch: 0.94, gain: 0.85, seed: 42 });
    })],
  };
}

// Volume of each sound.
const LEVEL = { move: 0.5, capture: 0.65, castle: 0.5 };

let ctx = null;
let buffers = null;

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
  g.gain.value = LEVEL[name];
  src.connect(g);
  g.connect(c.destination);
  src.start();
}
