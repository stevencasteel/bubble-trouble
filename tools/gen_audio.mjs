#!/usr/bin/env node
/**
 * tools/gen_audio.mjs — `npm run gen:audio`. Owner: audio agent.
 *
 * Synthesizes every sound effect, jingle and music loop of Clawd's Deep Dive
 * offline and writes compact MP3s plus manifest.json into public/assets/audio/.
 *
 * Port and extension of godot/tools/gen_audio.py (same oscillators, envelopes,
 * one-pole filters and tiny sequencer), written in Node because plain Python
 * without numpy is far too slow for stereo loops with reverb. Additions:
 * band-limited (polyBLEP) oscillators, RBJ biquads, Karplus-Strong plucks,
 * FM bells, a Freeverb-style stereo reverb, a ping-pong delay, a lookahead
 * limiter and BS.1770 loudness normalisation.
 *
 * Seamless loops in every browser: each loop is rendered as one exact period
 * P (every note wraps modulo the period; reverb, delay and limiter run over
 * [P, P] and keep the second copy, so the effect tails wrap too). The file is
 * [last PAD of P] + P + [first PAD of P]. MP3 encoder/decoder delay only
 * shifts content by a few ms and differs per browser, but because the content
 * around loopStart and loopEnd is identical, playing loopStart → loopEnd with
 * AudioBufferSourceNode.loop is seamless whatever the shift. Every tempo is
 * chosen so one beat is an integer number of samples at 48 kHz AND 44.1 kHz.
 *
 *   node tools/gen_audio.mjs           generate everything
 *   node tools/gen_audio.mjs --check   also run ffmpeg ebur128/astats on every file
 *   node tools/gen_audio.mjs --check-only   only the checks, on the files already written
 *   node tools/gen_audio.mjs --only=reef,pop   regenerate a subset (manifest is merged)
 *   node tools/gen_audio.mjs --wav     keep the float WAV masters in $TMPDIR for listening
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'public', 'assets', 'audio');
const SR = 48000;
const TAU = Math.PI * 2;
/** Loop padding on both sides (integer samples at 48 kHz and 44.1 kHz). */
const PAD = 0.25;

const ARGS = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    return m ? [m[1], m[2] ?? true] : [a, true];
  }),
);
const ONLY = ARGS.only ? new Set(String(ARGS.only).split(',')) : null;

// ------------------------------------------------------------------ rng

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let rnd = mulberry32(1996);
const rr = (a, b) => a + (b - a) * rnd();

// ------------------------------------------------------------------ basics

const ns = (d) => Math.max(1, Math.round(d * SR));
const buf = (d) => new Float32Array(ns(d));
const midi = (n) => 440 * 2 ** ((n - 69) / 12);
const db = (x) => 10 ** (x / 20);

/** Mix src into dst at `at` seconds; grows dst if needed (returns the possibly new array). */
function mix(dst, src, at = 0, g = 1) {
  const o = Math.round(at * SR);
  if (o + src.length > dst.length) {
    const n = new Float32Array(o + src.length);
    n.set(dst);
    dst = n;
  }
  for (let i = 0; i < src.length; i++) dst[o + i] += src[i] * g;
  return dst;
}

function polyblep(t, dt) {
  if (t < dt) {
    t /= dt;
    return t + t - t * t - 1;
  }
  if (t > 1 - dt) {
    t = (t - 1) / dt;
    return t * t + t + t + 1;
  }
  return 0;
}

function osc(kind, ph, dt) {
  const p = ph - Math.floor(ph);
  switch (kind) {
    case 'sine':
      return Math.sin(TAU * p);
    case 'tri':
      return 4 * Math.abs(p - 0.5) - 1;
    case 'saw':
      return 2 * p - 1 - polyblep(p, dt);
    case 'square':
      return (p < 0.5 ? 1 : -1) + polyblep(p, dt) - polyblep((p + 0.5) % 1, dt);
    case 'pulse':
      return (p < 0.25 ? 1 : -1) + polyblep(p, dt) - polyblep((p + 0.75) % 1, dt) + 0.5;
    default:
      return 0;
  }
}

/**
 * Port of the prototype's tone(): f0 → f1 glide (u ** shape), attack, hold,
 * exponential decay, optional vibrato, 4 ms anti-click tail.
 */
function tone(dur, f0, o = {}) {
  const { f1 = f0, kind = 'sine', attack = 0.004, decay = 8, shape = 1, vib = 0, vibRate = 0, vibGrow = false, hold = 0, phase = 0 } = o;
  const n = ns(dur);
  const out = new Float32Array(n);
  let ph = phase;
  const tailN = 0.004 * SR;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const u = i / Math.max(1, n - 1);
    let f = f0 + (f1 - f0) * u ** shape;
    if (vib) f *= 1 + vib * (vibGrow ? u : 1) * Math.sin(TAU * vibRate * t);
    const dt = f / SR;
    ph += dt;
    const a = attack > 0 ? Math.min(1, t / attack) : 1;
    const e = t < hold ? 1 : Math.exp(-(t - hold) * decay);
    const tail = Math.min(1, (n - i) / tailN);
    out[i] = osc(kind, ph, Math.abs(dt)) * a * e * tail;
  }
  return out;
}

function noise(dur, o = {}) {
  const { attack = 0.002, decay = 10 } = o;
  const n = ns(dur);
  const out = new Float32Array(n);
  const tailN = 0.004 * SR;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const a = attack > 0 ? Math.min(1, t / attack) : 1;
    out[i] = (rnd() * 2 - 1) * a * Math.exp(-t * decay) * Math.min(1, (n - i) / tailN);
  }
  return out;
}

/** One-pole lowpass with a linear cutoff sweep fc0 → fc1 (prototype). */
function lowpass(x, fc0, fc1 = fc0) {
  const out = new Float32Array(x.length);
  let y = 0;
  const n = x.length;
  for (let i = 0; i < n; i++) {
    const fc = fc0 + (fc1 - fc0) * (i / Math.max(1, n - 1));
    const a = 1 - Math.exp((-TAU * fc) / SR);
    y += a * (x[i] - y);
    out[i] = y;
  }
  return out;
}
function highpass(x, fc) {
  const lp = lowpass(x, fc);
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = x[i] - lp[i];
  return out;
}
const bandpass = (x, lo, hi, hi1) => highpass(lowpass(x, hi, hi1), lo);

/** RBJ biquad, optional exponential cutoff sweep f0 → f1. type: lp | hp | bp | peak | notch */
function biquad(x, type, f0, q = 0.707, f1 = f0, gainDb = 0) {
  const out = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  let b0 = 0, b1 = 0, b2 = 0, a1 = 0, a2 = 0;
  const n = x.length;
  const A = 10 ** (gainDb / 40);
  for (let i = 0; i < n; i++) {
    if ((i & 15) === 0) {
      const u = i / Math.max(1, n - 1);
      const f = Math.min(SR * 0.45, f0 * (f1 / f0) ** u);
      const w = (TAU * f) / SR;
      const cs = Math.cos(w);
      const al = Math.sin(w) / (2 * q);
      let a0;
      if (type === 'lp') [b0, b1, b2, a0, a1, a2] = [(1 - cs) / 2, 1 - cs, (1 - cs) / 2, 1 + al, -2 * cs, 1 - al];
      else if (type === 'hp') [b0, b1, b2, a0, a1, a2] = [(1 + cs) / 2, -(1 + cs), (1 + cs) / 2, 1 + al, -2 * cs, 1 - al];
      else if (type === 'bp') [b0, b1, b2, a0, a1, a2] = [al, 0, -al, 1 + al, -2 * cs, 1 - al];
      else if (type === 'notch') [b0, b1, b2, a0, a1, a2] = [1, -2 * cs, 1, 1 + al, -2 * cs, 1 - al];
      else [b0, b1, b2, a0, a1, a2] = [1 + al * A, -2 * cs, 1 - al * A, 1 + al / A, -2 * cs, 1 - al / A];
      b0 /= a0; b1 /= a0; b2 /= a0; a1 /= a0; a2 /= a0;
    }
    const y = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y;
    out[i] = y;
  }
  return out;
}

const gain = (x, g) => x.map((v) => v * g);
function am(x, rate, depth) {
  return x.map((v, i) => v * (1 - depth + depth * (0.5 + 0.5 * Math.sin((TAU * rate * i) / SR))));
}
const softclip = (x, drive = 1) => x.map((v) => Math.tanh(v * drive));
function peak(x) {
  let m = 0;
  for (let i = 0; i < x.length; i++) m = Math.max(m, Math.abs(x[i]));
  return m;
}
function normalize(x, p = 0.9) {
  const m = peak(x);
  return m < 1e-9 ? x : gain(x, p / m);
}
/** Linear fade-out over the last `d` seconds. */
function fadeOut(x, d) {
  const r = Math.min(x.length, ns(d));
  for (let i = 0; i < r; i++) x[x.length - 1 - i] *= i / r;
  return x;
}
/** Envelope: attack, then hold, then exponential decay. */
function envelope(x, attack, hold, decay) {
  for (let i = 0; i < x.length; i++) {
    const t = i / SR;
    x[i] *= Math.min(1, t / Math.max(1e-4, attack)) * (t < attack + hold ? 1 : Math.exp(-(t - attack - hold) * decay));
  }
  return x;
}

// ------------------------------------------------------------- instruments

function marimba(f, dur = 0.5, vel = 1) {
  const a = tone(dur, f, { decay: 7, attack: 0.002 });
  const b = tone(dur, f * 4, { decay: 28, attack: 0.001 });
  const c = f * 10 < SR * 0.42 ? tone(dur, f * 10, { decay: 60, attack: 0.0005 }) : new Float32Array(a.length);
  const k = biquad(noise(0.006, { decay: 600 }), 'bp', Math.min(9000, f * 6), 1.5);
  const out = new Float32Array(a.length);
  for (let i = 0; i < out.length; i++) out[i] = (a[i] + 0.35 * b[i] + 0.08 * c[i]) * vel;
  return mix(out, k, 0, 0.25 * vel);
}

/** Bright FM "steel drum": partials ride a decaying modulation index. */
function steel(f, dur = 0.6, vel = 1) {
  const n = ns(dur);
  const out = new Float32Array(n);
  let pc = 0, pm = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const idx = 0.4 + 2.4 * Math.exp(-t * 14);
    pm += (f * 2) / SR;
    pc += f / SR;
    const m = Math.sin(TAU * pm) * idx;
    out[i] = Math.sin(TAU * pc + m) * Math.min(1, t / 0.002) * Math.exp(-t * 5.5) * Math.min(1, (n - i) / 200) * vel;
  }
  return out;
}

function vibes(f, dur = 1.2, vel = 1) {
  const a = tone(dur, f, { decay: 2.4, attack: 0.002 });
  const b = tone(dur, f * 4, { decay: 14, attack: 0.001 });
  const out = new Float32Array(a.length);
  for (let i = 0; i < out.length; i++) {
    const trem = 0.78 + 0.22 * Math.sin((TAU * 5.2 * i) / SR);
    out[i] = (a[i] * trem + 0.22 * b[i]) * vel;
  }
  return out;
}

/** Music-box / celesta: near-harmonic tines with a tiny tick. */
function celesta(f, dur = 1.4, vel = 1) {
  let x = tone(dur, f, { decay: 3.2, attack: 0.001 });
  x = mix(x, tone(dur, f * 2.0, { decay: 6, attack: 0.001 }), 0, 0.28);
  x = mix(x, tone(dur, f * 3.01, { decay: 11, attack: 0.001 }), 0, 0.12);
  if (f * 5.4 < 20000) x = mix(x, tone(0.2, f * 5.4, { decay: 40, attack: 0.0005 }), 0, 0.08);
  return gain(x, vel);
}

/** Karplus-Strong plucked string (harp / koto-ish). */
function pluck(f, dur = 1.2, vel = 1, bright = 0.55, loss = 0.996) {
  const n = ns(dur);
  const out = new Float32Array(n);
  const period = SR / f;
  const L = Math.ceil(period) + 2;
  const line = new Float32Array(L);
  // excitation: filtered noise burst
  let lp = 0;
  for (let i = 0; i < L; i++) {
    lp += bright * ((rnd() * 2 - 1) - lp);
    line[i] = lp;
  }
  let w = 0;
  let prev = 0;
  const frac = period - Math.floor(period);
  const D = Math.floor(period);
  for (let i = 0; i < n; i++) {
    const r0 = line[(w - D + L * 4) % L];
    const r1 = line[(w - D - 1 + L * 4) % L];
    const y = r0 + (r1 - r0) * frac;
    const s = loss * (0.5 * y + 0.5 * prev);
    prev = y;
    line[w] = s;
    w = (w + 1) % L;
    out[i] = y * vel * Math.min(1, (n - i) / 400);
  }
  return highpass(out, 40);
}

function pluckBass(f, dur = 0.4, vel = 1) {
  const a = tone(dur, f, { kind: 'tri', decay: 5, attack: 0.003 });
  const s = lowpass(tone(dur, f, { kind: 'saw', decay: 9, attack: 0.003 }), 900, 250);
  return a.map((v, i) => (v * 0.8 + s[i] * 0.6) * vel);
}

function slapBass(f, dur = 0.35, vel = 1) {
  const n = ns(dur);
  let x = tone(dur, f, { kind: 'tri', decay: 4, attack: 0.002, hold: dur * 0.4 });
  const saw = biquad(tone(dur, f, { kind: 'saw', decay: 6, attack: 0.002, hold: dur * 0.3 }), 'lp', 2600, 2.2, 260);
  x = mix(x, saw, 0, 0.7);
  x = mix(x, highpass(noise(0.01, { decay: 300 }), 2500), 0, 0.35);
  x = mix(x, tone(0.05, f * 2, { decay: 50 }), 0, 0.3);
  return fadeOut(gain(x.subarray(0, n), vel), 0.02);
}

function subBass(f, dur = 0.5, vel = 1) {
  const x = tone(dur, f, { kind: 'sine', attack: 0.006, hold: dur * 0.7, decay: 12 });
  const s = tone(dur, f, { kind: 'saw', attack: 0.006, hold: dur * 0.5, decay: 10 });
  const sl = biquad(s, 'lp', 700, 1.4, 180);
  return fadeOut(x.map((v, i) => Math.tanh((v * 0.9 + sl[i] * 0.5) * 1.4) * vel), 0.015);
}

function stab(freqs, dur = 0.16, vel = 1) {
  let out = buf(dur);
  for (const f of freqs) out = mix(out, lowpass(tone(dur, f, { kind: 'pulse', decay: 16, attack: 0.002 }), 2400, 900), 0, 0.3);
  return gain(out, vel);
}

function clav(freqs, dur = 0.14, vel = 1) {
  let out = buf(dur);
  for (const f of freqs) {
    const p = tone(dur, f, { kind: 'pulse', decay: 18, attack: 0.001 });
    out = mix(out, biquad(p, 'bp', 2400, 1.8, 900), 0, 0.42);
  }
  return fadeOut(gain(out, vel), 0.01);
}

function brass(freqs, dur = 0.5, vel = 1, bright = 1) {
  let out = buf(dur);
  for (const f of freqs) {
    for (const d of [-0.005, 0, 0.006]) {
      out = mix(out, tone(dur, f * (1 + d), { kind: 'saw', attack: 0.025, hold: dur * 0.5, decay: 5, vib: 0.004, vibRate: 5.5 }), 0, 0.16);
    }
  }
  out = biquad(out, 'lp', 700 * bright, 1.1, 3400 * bright);
  return fadeOut(gain(out, vel), 0.06);
}

/** Warm detuned-saw pad, stereo (returns [L, R]). */
function padStereo(freqs, dur, vel = 1, cutoff = 1100, attack = 0.25) {
  let L = buf(dur), R = buf(dur);
  for (const f of freqs) {
    L = mix(L, tone(dur, f * 0.9962, { kind: 'saw', attack, decay: 0.5 }), 0, 0.11);
    L = mix(L, tone(dur, f * 1.0021, { kind: 'saw', attack, decay: 0.5, phase: 0.3 }), 0, 0.08);
    R = mix(R, tone(dur, f * 1.0038, { kind: 'saw', attack, decay: 0.5, phase: 0.6 }), 0, 0.11);
    R = mix(R, tone(dur, f * 0.9979, { kind: 'saw', attack, decay: 0.5, phase: 0.1 }), 0, 0.08);
  }
  L = biquad(L, 'lp', cutoff, 0.8);
  R = biquad(R, 'lp', cutoff, 0.8);
  for (const x of [L, R]) fadeOut(x, Math.min(0.3, dur * 0.4));
  return [gain(L, vel), gain(R, vel)];
}

function lead(f, dur, vel = 1, cutoff = 2600) {
  let x = tone(dur, f, { kind: 'saw', attack: 0.012, hold: dur * 0.75, decay: 4, vib: 0.006, vibRate: 5.2, vibGrow: true });
  x = mix(x, tone(dur, f * 1.004, { kind: 'square', attack: 0.012, hold: dur * 0.75, decay: 4, phase: 0.25 }), 0, 0.5);
  x = biquad(x, 'lp', cutoff, 1.3);
  return fadeOut(gain(x, vel * 0.6), 0.04);
}

function glass(f, dur, vel = 1) {
  let x = tone(dur, f, { attack: 0.08, hold: dur * 0.6, decay: 3, vib: 0.005, vibRate: 4.6, vibGrow: true });
  x = mix(x, tone(dur, f * 2, { attack: 0.1, hold: dur * 0.4, decay: 5 }), 0, 0.18);
  return fadeOut(gain(x, vel), 0.08);
}

// ------------------------------------------------------------------ drums

function kick(vel = 1, f0 = 140, f1 = 42, dur = 0.28) {
  let x = tone(dur, f0, { f1, decay: 11, shape: 0.35, attack: 0.001 });
  x = mix(x, lowpass(noise(0.02, { decay: 120 }), 3000), 0, 0.6);
  return gain(x, vel);
}
function clap(vel = 1) {
  let out = buf(0.25);
  [0, 0.011, 0.022].forEach((off, k) => {
    out = mix(out, bandpass(noise(0.2, { decay: k === 2 ? 28 : 70 }), 800, 3200), off, 0.7);
  });
  return gain(out, vel);
}
const shaker = (vel = 1) => gain(highpass(noise(0.06, { attack: 0.006, decay: 60 }), 5000), vel);
const METAL = [205.3, 304.4, 369.6, 522.7, 540, 800];
function hat(vel = 1, open = false) {
  const dur = open ? 0.35 : 0.06;
  let x = buf(dur);
  for (const f of METAL) x = mix(x, tone(dur, f * 1.6, { kind: 'square', decay: open ? 9 : 70, attack: 0.0005 }), 0, 0.12);
  x = mix(x, noise(dur, { decay: open ? 10 : 80 }), 0, 0.5);
  return gain(biquad(x, 'hp', 7200, 0.8), vel);
}
function snare(vel = 1) {
  let x = tone(0.18, 210, { f1: 170, decay: 24, attack: 0.001 });
  x = mix(x, biquad(noise(0.22, { decay: 17 }), 'bp', 3200, 0.7), 0, 0.85);
  return gain(x, vel);
}
const rim = (vel = 1) => gain(mix(tone(0.04, 1700, { decay: 90 }), tone(0.04, 820, { decay: 70, kind: 'tri' }), 0, 0.6), vel);
function conga(f, vel = 1) {
  let x = tone(0.3, f * 1.25, { f1: f, shape: 0.15, decay: 11, attack: 0.001 });
  x = mix(x, biquad(noise(0.02, { decay: 200 }), 'bp', 1800, 1), 0, 0.3);
  return gain(x, vel);
}
const tom = (f, vel = 1) => gain(mix(tone(0.4, f * 1.7, { f1: f, shape: 0.25, decay: 8, attack: 0.001 }), lowpass(noise(0.04, { decay: 60 }), 2000), 0, 0.3), vel);
const woodblock = (f = 1250, vel = 1) => gain(biquad(tone(0.06, f, { kind: 'tri', decay: 60, attack: 0.0005 }), 'bp', f, 2), vel * 2);
function cowbell(vel = 1) {
  let x = mix(tone(0.3, 540, { kind: 'square', decay: 12 }), tone(0.3, 800, { kind: 'square', decay: 12 }), 0, 1);
  return gain(biquad(x, 'bp', 900, 2.5), vel * 0.8);
}
function crash(vel = 1, dur = 1.6) {
  let x = biquad(noise(dur, { decay: 2.6, attack: 0.001 }), 'hp', 4200, 0.6);
  for (const f of METAL) x = mix(x, tone(dur, f * 3.3, { kind: 'square', decay: 4 }), 0, 0.04);
  return gain(biquad(x, 'hp', 3000, 0.7), vel);
}
function heartbeat(vel = 1) {
  let x = kick(1, 90, 38, 0.3);
  x = lowpass(x, 600);
  return gain(x, vel);
}

// ------------------------------------------------------------------ fx bits

/** A bubble: sine with a fast rising pitch (Minnaert resonance as it sizes). */
function bloop(f, dur = 0.09, vel = 1, rise = 2.2) {
  return gain(tone(dur, f, { f1: f * rise, shape: 0.5, decay: 4 / dur, attack: 0.001 }), vel);
}
function blip(f, dur = 0.08, vel = 1) {
  return gain(tone(dur, f, { f1: f * 1.5, decay: 30 }), vel);
}
function sonar(f = 1480, dur = 1.6, vel = 1) {
  let x = tone(dur, f, { decay: 2.2, attack: 0.002 });
  x = mix(x, tone(dur, f * 2.01, { decay: 5, attack: 0.002 }), 0, 0.15);
  return gain(x, vel);
}
function riser(dur, vel = 1, lo = 300, hi = 6000) {
  const x = biquad(noise(dur, { attack: dur * 0.9, decay: 0 }), 'bp', lo, 2.5, hi);
  return fadeOut(gain(x, vel * 1.6), 0.02);
}
function creak(dur = 0.8, vel = 1, f = 380) {
  // pulse train (slip-stick) through resonant bands with a wandering pitch
  const n = ns(dur);
  const x = new Float32Array(n);
  let ph = 0;
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const rate = 28 + 22 * Math.sin(TAU * 0.9 * t + 1) + 8 * Math.sin(TAU * 3.1 * t);
    ph += rate / SR;
    if (ph >= 1) {
      ph -= 1;
      x[i] = 1;
    }
  }
  let y = mix(biquad(x, 'bp', f, 14), biquad(x, 'bp', f * 2.3, 10), 0, 0.6);
  y = mix(y, biquad(x, 'bp', f * 4.1, 8), 0, 0.3);
  const env = Math.min(1, dur / 4);
  for (let i = 0; i < n; i++) y[i] *= Math.sin((Math.PI * i) / n) ** 0.7 * env;
  return gain(y, vel * 3);
}
function electric(dur = 0.4, vel = 1, density = 900) {
  const n = ns(dur);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) if (rnd() < density / SR) x[i] = rnd() * 2 - 1;
  let y = mix(biquad(x, 'bp', 3800, 0.9), highpass(x, 6000), 0, 0.6);
  // mains-like buzz under the crackle
  const buzz = biquad(tone(dur, 120, { kind: 'saw', decay: 0, attack: 0.01 }), 'lp', 1800, 2);
  y = mix(y, buzz, 0, 0.06);
  return gain(y, vel * 4);
}

// ----------------------------------------------------------------- effects

const FV_COMB = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617].map((v) => Math.round((v * SR) / 44100));
const FV_AP = [556, 441, 341, 225].map((v) => Math.round((v * SR) / 44100));
const FV_SPREAD = Math.round((23 * SR) / 44100);

/** Freeverb-style stereo reverb; mono-summed input, returns wet [L, R]. */
function freeverb(inL, inR, { room = 0.82, damp = 0.45, width = 1 } = {}) {
  const n = inL.length;
  const fb = room * 0.28 + 0.7;
  const dmp = damp * 0.4;
  const chan = (spread) => {
    const combs = FV_COMB.map((d) => ({ b: new Float32Array(d + spread), i: 0, s: 0 }));
    const aps = FV_AP.map((d) => ({ b: new Float32Array(d + spread), i: 0 }));
    const out = new Float32Array(n);
    for (let k = 0; k < n; k++) {
      const input = (inL[k] + inR[k]) * 0.015;
      let acc = 0;
      for (const c of combs) {
        const y = c.b[c.i];
        c.s = y * (1 - dmp) + c.s * dmp;
        c.b[c.i] = input + c.s * fb;
        if (++c.i >= c.b.length) c.i = 0;
        acc += y;
      }
      for (const a of aps) {
        const bo = a.b[a.i];
        a.b[a.i] = acc + bo * 0.5;
        acc = bo - acc;
        if (++a.i >= a.b.length) a.i = 0;
      }
      out[k] = acc;
    }
    return out;
  };
  const wl = chan(0);
  const wr = chan(FV_SPREAD);
  const w1 = width / 2 + 0.5;
  const w2 = (1 - width) / 2;
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let k = 0; k < n; k++) {
    L[k] = (wl[k] * w1 + wr[k] * w2) * 3;
    R[k] = (wr[k] * w1 + wl[k] * w2) * 3;
  }
  return [L, R];
}

/** Ping-pong delay with a darkening feedback loop; returns wet [L, R]. */
function pingpong(inL, inR, time, fb = 0.4, cutoff = 3000) {
  const n = inL.length;
  const d = Math.round(time * SR);
  const L = new Float32Array(n), R = new Float32Array(n);
  let lpL = 0, lpR = 0;
  const a = 1 - Math.exp((-TAU * cutoff) / SR);
  for (let i = 0; i < n; i++) {
    const inp = (inL[i] + inR[i]) * 0.5;
    const dl = i >= d ? L[i - d] : 0;
    const dr = i >= d ? R[i - d] : 0;
    lpL += a * (dr * fb + inp - lpL);
    lpR += a * (dl * fb - lpR);
    L[i] = lpL;
    R[i] = lpR;
  }
  return [L, R];
}

function dcBlock(x, fc = 18) {
  const out = new Float32Array(x.length);
  const R = 1 - (TAU * fc) / SR;
  let x1 = 0, y1 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = x[i] - x1 + R * y1;
    x1 = x[i];
    y1 = y;
    out[i] = y;
  }
  return out;
}

/** Lookahead peak limiter (sliding min + moving average + release). Stereo in place. */
function limiter(chs, ceiling = db(-1), look = 0.003, release = 0.12) {
  const n = chs[0].length;
  const L = Math.max(2, Math.round(look * SR));
  const req = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let p = 0;
    for (const c of chs) p = Math.max(p, Math.abs(c[i]));
    req[i] = p > ceiling ? ceiling / p : 1;
  }
  // m[i] = min(req[i .. i+L])
  const m = new Float32Array(n);
  const dq = [];
  for (let i = n - 1; i >= 0; i--) {
    while (dq.length && req[dq[dq.length - 1]] >= req[i]) dq.pop();
    dq.push(i);
    while (dq[0] > i + L) dq.shift();
    m[i] = req[dq[0]];
  }
  // g[i] = mean(m[i-L .. i]) <= req[i]
  const g = new Float32Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += m[i];
    if (i >= L + 1) sum -= m[i - L - 1];
    g[i] = sum / Math.min(i + 1, L + 1);
  }
  const rel = 1 - Math.exp(-1 / (release * SR));
  let e = 1;
  for (let i = 0; i < n; i++) {
    e = Math.min(g[i], e + (1 - e) * rel);
    for (const c of chs) c[i] = Math.max(-ceiling, Math.min(ceiling, c[i] * e));
  }
  return chs;
}

// ------------------------------------------------------------- loudness

/** BS.1770 K-weighting at 48 kHz. */
function kweight(x) {
  const s1 = { b: [1.53512485958697, -2.69169618940638, 1.19839281085285], a: [-1.69065929318241, 0.73248077421585] };
  const s2 = { b: [1, -2, 1], a: [-1.99004745483398, 0.99007225036621] };
  let out = x;
  for (const s of [s1, s2]) {
    const y = new Float32Array(out.length);
    let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < out.length; i++) {
      const v = s.b[0] * out[i] + s.b[1] * x1 + s.b[2] * x2 - s.a[0] * y1 - s.a[1] * y2;
      x2 = x1; x1 = out[i]; y2 = y1; y1 = v;
      y[i] = v;
    }
    out = y;
  }
  return out;
}
/** Loudness: integrated (gated) and max over `win`-second windows (stereo or mono). */
function loudness(chs, win = 0.4) {
  const k = chs.map(kweight);
  const n = k[0].length;
  const W = Math.min(n, Math.round(win * SR));
  const hop = Math.max(1, Math.round(W / 4));
  const blocks = [];
  for (let s = 0; s + W <= n; s += hop) {
    let ms = 0;
    for (const c of k) {
      let a = 0;
      for (let i = s; i < s + W; i++) a += c[i] * c[i];
      ms += a / W;
    }
    blocks.push(ms);
  }
  if (!blocks.length) blocks.push(0);
  const lk = (ms) => -0.691 + 10 * Math.log10(Math.max(ms, 1e-12));
  const max = Math.max(...blocks.map(lk));
  const abs = blocks.filter((ms) => lk(ms) > -70);
  const mean = (a) => a.reduce((p, q) => p + q, 0) / Math.max(1, a.length);
  const rel = lk(mean(abs)) - 10;
  const gated = abs.filter((ms) => lk(ms) > rel);
  return { integrated: lk(mean(gated)), max };
}

// ------------------------------------------------------------------ output

const TMP = mkdtempSync(join(tmpdir(), 'cdd-audio-'));
const manifest = { version: 1, sampleRate: SR, sounds: {}, music: {} };

function writeWavFloat(path, chs) {
  const n = chs[0].length;
  const C = chs.length;
  const data = Buffer.alloc(n * C * 4);
  for (let i = 0; i < n; i++) for (let c = 0; c < C; c++) data.writeFloatLE(chs[c][i], (i * C + c) * 4);
  const fmt = Buffer.alloc(16);
  fmt.writeUInt16LE(3, 0);
  fmt.writeUInt16LE(C, 2);
  fmt.writeUInt32LE(SR, 4);
  fmt.writeUInt32LE(SR * C * 4, 8);
  fmt.writeUInt16LE(C * 4, 12);
  fmt.writeUInt16LE(32, 14);
  const chunk = (id, b) => {
    const h = Buffer.alloc(8);
    h.write(id, 0, 'ascii');
    h.writeUInt32LE(b.length, 4);
    return Buffer.concat([h, b]);
  };
  const body = Buffer.concat([Buffer.from('WAVE'), chunk('fmt ', fmt), chunk('data', data)]);
  const head = Buffer.alloc(8);
  head.write('RIFF', 0, 'ascii');
  head.writeUInt32LE(body.length, 4);
  writeFileSync(path, Buffer.concat([head, body]));
}

function encode(name, chs, quality) {
  const wav = join(TMP, `${name}.wav`);
  writeWavFloat(wav, chs);
  const out = join(OUT, `${name}.mp3`);
  execFileSync('ffmpeg', [
    '-y', '-v', 'error', '-i', wav,
    '-c:a', 'libmp3lame', '-q:a', String(quality), '-ar', String(SR),
    '-map_metadata', '-1', '-id3v2_version', '0', '-write_id3v1', '0',
    out,
  ]);
  if (!ARGS.wav) rmSync(wav);
  return `${name}.mp3`;
}

const want = (name) => !ONLY || ONLY.has(name);

/**
 * One-shot: DC-blocked, loudness-normalised (max 200 ms loudness → target),
 * peak-capped at -1 dBFS, 3 ms fade-out.
 */
function writeSound(name, chs, { target = -14, kind = 'sfx' } = {}) {
  if (!want(name)) return;
  if (!Array.isArray(chs)) chs = [chs];
  chs = chs.map((c) => dcBlock(Float32Array.from(c)));
  // trim trailing silence below -70 dBFS
  let end = chs[0].length;
  while (end > 1 && chs.every((c) => Math.abs(c[end - 1]) < 3e-4)) end--;
  chs = chs.map((c) => fadeOut(c.slice(0, Math.min(c.length, end + ns(0.01))), 0.003));
  const L0 = loudness(chs, 0.2).max;
  let g = db(target - L0);
  // -1.5 dBFS sample peak leaves room for MP3 inter-sample overs (true peak stays under -1)
  const pk = Math.max(...chs.map(peak)) * g;
  if (pk > db(-1.5)) g *= db(-1.5) / pk;
  chs = chs.map((c) => gain(c, g));
  const L1 = loudness(chs, 0.2).max;
  const file = encode(name, chs, chs.length > 1 ? 4 : 5);
  manifest.sounds[name] = { file, dur: +(chs[0].length / SR).toFixed(3), ch: chs.length, kind, lufs: +L1.toFixed(1) };
  console.log(`  ${name.padEnd(16)} ${(chs[0].length / SR).toFixed(2).padStart(5)}s  ${chs.length === 2 ? 'st' : 'mo'}  ${L1.toFixed(1)} LUFS(200ms)  peak ${(20 * Math.log10(Math.max(...chs.map(peak)))).toFixed(1)} dB`);
}

// ------------------------------------------------------------ loop "song"

/**
 * Periodic multitrack: every add() wraps modulo the period, so notes that ring
 * past the loop end continue at its start. render() runs effects over two
 * periods and keeps the second, so reverb and delay tails wrap as well.
 */
class Song {
  constructor({ bpm, bars, beatsPerBar = 4, swing = 0, seconds = 0 }) {
    this.bpm = bpm;
    this.beat = 60 / bpm;
    this.bars = bars;
    this.bpb = beatsPerBar;
    this.swing = swing;
    this.N = seconds ? Math.round(seconds * SR) : Math.round(bars * beatsPerBar * this.beat * SR);
    const mk = () => [new Float32Array(this.N), new Float32Array(this.N)];
    this.main = mk();
    this.pad = mk();
    this.rev = mk();
    this.dly = mk();
    this.kicks = [];
  }
  /** Beats → seconds, with optional 16th swing. */
  t(beats) {
    if (this.swing) {
      const q = beats * 4;
      const qi = Math.round(q);
      if (Math.abs(q - qi) < 1e-6 && qi % 2 === 1) beats += (this.swing * 0.25) / 1;
    }
    return beats * this.beat;
  }
  bar(b, beat = 0) {
    return this.t(b * this.bpb + beat);
  }
  /** Add mono (or [L, R]) at `at` seconds. */
  add(x, at, { g = 1, pan = 0, rev = 0.15, dly = 0, bus = 'main' } = {}) {
    const stereo = Array.isArray(x);
    const th = ((Math.max(-1, Math.min(1, pan)) + 1) * Math.PI) / 4;
    const gl = Math.cos(th) * Math.SQRT2;
    const gr = Math.sin(th) * Math.SQRT2;
    const o = Math.round(at * SR);
    const N = this.N;
    const dst = this[bus];
    const xl = stereo ? x[0] : x;
    const xr = stereo ? x[1] : x;
    const n = xl.length;
    for (let i = 0; i < n; i++) {
      const j = (((o + i) % N) + N) % N;
      const l = xl[i] * g * gl;
      const r = xr[i] * g * gr;
      dst[0][j] += l;
      dst[1][j] += r;
      if (rev) {
        this.rev[0][j] += l * rev;
        this.rev[1][j] += r * rev;
      }
      if (dly) {
        this.dly[0][j] += l * dly;
        this.dly[1][j] += r * dly;
      }
    }
  }
  /** Register a kick time (seconds) for the pad bus sidechain pump. */
  pump(at) {
    this.kicks.push(at);
  }
  render({ room = 0.82, damp = 0.45, revGain = 1, delay = 0.375, delayFb = 0.38, pumpDepth = 0.45, pumpTime = 0.16, lufs = -16, padGain = 1 } = {}) {
    const N = this.N;
    const two = (x) => {
      const y = new Float32Array(N * 2);
      y.set(x);
      y.set(x, N);
      return y;
    };
    const second = (x) => x.slice(N);
    // sidechain pump on the pad bus (periodic)
    const env = new Float32Array(N).fill(1);
    if (this.kicks.length) {
      const ks = this.kicks.map((k) => Math.round(k * SR)).sort((a, b) => a - b);
      for (let i = 0; i < N; i++) {
        // distance since the latest kick (wrapping)
        let best = Infinity;
        for (const k of ks) {
          const d = (((i - k) % N) + N) % N;
          if (d < best) best = d;
        }
        const t = best / SR;
        const att = Math.min(1, t / 0.006);
        env[i] = 1 - pumpDepth * att * Math.exp(-t / pumpTime) - pumpDepth * (1 - att);
      }
    }
    const [rl, rr2] = freeverb(two(this.rev[0]), two(this.rev[1]), { room, damp });
    const [dl, dr] = pingpong(two(this.dly[0]), two(this.dly[1]), delay, delayFb, 3200);
    const wet = [second(rl), second(rr2)];
    const dwet = [second(dl), second(dr)];
    let out = [0, 1].map((c) => {
      const o = new Float32Array(N);
      for (let i = 0; i < N; i++) o[i] = this.main[c][i] + this.pad[c][i] * env[i] * padGain + wet[c][i] * revGain + dwet[c][i];
      return o;
    });
    out = out.map((c) => second(dcBlock(two(c))));
    const L0 = loudness(out, 3).integrated;
    out = out.map((c) => gain(c, db(lufs - L0)));
    const lim = limiter(out.map(two), db(-1.2));
    out = lim.map(second);
    return out;
  }
}

function writeLoop(name, song, opts = {}, meta = {}) {
  if (!want(name)) return;
  const t0 = Date.now();
  let P = song.render(opts);
  // mono layers (hurry, ambience) halve the file size and the decoded memory
  if (opts.mono) {
    // played on both channels, it reads 3 dB louder than one channel measures
    const m = P[0].map((v, i) => (v + P[1][i]) * 0.5);
    const g = Math.min(db((opts.lufs ?? -16) - 3 - loudness([m], 3).integrated), db(-1.2) / peak(m));
    P = [gain(m, g)];
  }
  const N = P[0].length;
  const pad = Math.round(PAD * SR);
  const file = P.map((c) => {
    const f = new Float32Array(N + pad * 2);
    f.set(c.subarray(N - pad), 0);
    f.set(c, pad);
    f.set(c.subarray(0, pad), pad + N);
    return f;
  });
  const lu = loudness(P, 3);
  const fname = encode(name, file, opts.quality ?? 5);
  manifest.music[name] = {
    file: fname,
    loopStart: pad / SR,
    loopEnd: (pad + N) / SR,
    loopStartSample: pad,
    loopEndSample: pad + N,
    bpm: song.bpm,
    bars: song.bars,
    beatsPerBar: song.bpb,
    ch: P.length,
    lufs: +lu.integrated.toFixed(1),
    ...meta,
  };
  console.log(`  ${name.padEnd(16)} ${(N / SR).toFixed(2).padStart(6)}s  ${song.bpm} bpm  ${lu.integrated.toFixed(1)} LUFS  (${Date.now() - t0} ms)`);
}

// =================================================================== SFX

function sfx() {
  const S = (name, x, o) => writeSound(name, x, o);
  let x;

  // ---- ported from the prototype (godot/tools/gen_audio.py), lightly sweetened
  x = tone(0.2, 150, { f1: 540, decay: 14, shape: 0.55 });
  x = mix(x, lowpass(noise(0.16, { decay: 22 }), 1600), 0, 0.3);
  x = mix(x, bloop(320, 0.12, 0.25, 2.6), 0.02);
  S('push', x);

  x = tone(0.07, 1100, { f1: 2400, decay: 45, shape: 0.5 });
  x = mix(x, highpass(noise(0.02, { decay: 200 }), 3000), 0, 0.6);
  x = mix(x, tone(0.05, 1900, { f1: 2600, decay: 60 }), 0.025, 0.4);
  S('pop', x);

  x = tone(0.22, 280, { f1: 115, decay: 16, shape: 0.4 });
  x = mix(x, tone(0.12, 70, { f1: 55, decay: 25 }), 0, 0.8);
  x = mix(x, lowpass(noise(0.05, { decay: 60 }), 500), 0, 0.5);
  S('stop', x);

  x = tone(0.45, 210, { f1: 560, decay: 6, shape: 0.35, vib: 0.18, vibRate: 19 });
  x = mix(x, tone(0.06, 120, { f1: 80, decay: 40 }), 0, 0.6);
  S('boing', x);

  x = bandpass(noise(0.26, { decay: 12 }), 300, 2600, 500);
  x = mix(x, am(tone(0.26, 340, { f1: 110, decay: 10 }), 32, 0.7), 0, 0.8);
  x = mix(x, tone(0.12, 1320, { decay: 22, kind: 'tri' }), 0.04, 0.35);
  S('squish', x);

  x = lowpass(noise(0.22, { decay: 16 }), 1100, 300);
  x = mix(x, tone(0.18, 110, { f1: 60, decay: 18 }), 0, 0.9);
  S('splat', x);

  x = highpass(noise(0.02, { decay: 250 }), 2000);
  x = mix(x, highpass(noise(0.02, { decay: 250 }), 2000), 0.035);
  x = mix(x, tone(0.16, 1500, { f1: 650, decay: 14 }), 0.04, 0.6);
  S('egg', x);

  x = highpass(noise(0.03, { decay: 150 }), 1800);
  x = mix(x, tone(0.2, 280, { f1: 760, decay: 12, shape: 0.6 }), 0.02, 0.9);
  x = mix(x, bloop(500, 0.1, 0.4), 0.05);
  S('hatch', x);

  x = buf(0.3);
  x = mix(x, tone(0.03, 1500, { decay: 90 }), 0);
  x = mix(x, tone(0.03, 1500, { decay: 90 }), 0.14);
  S('hatch_warn', x);

  S('windup', tone(0.32, 480, { f1: 920, decay: 4, vib: 0.05, vibRate: 30, attack: 0.04 }));

  x = buf(0.22);
  for (let k = 0; k < 2; k++) {
    x = mix(x, lowpass(noise(0.05, { decay: 60 }), 1400), k * 0.1);
    x = mix(x, tone(0.04, 300, { f1: 180, decay: 60 }), k * 0.1, 0.6);
  }
  S('nibble', x);

  x = buf(0.6);
  for (let k = 0; k < 7; k++) x = mix(x, blip(600 + k * 140, 0.06), k * 0.075, 0.5 + k * 0.07);
  S('trap_charge', x);

  x = highpass(noise(0.06, { decay: 50 }), 1500);
  x = mix(x, tone(0.12, 900, { f1: 260, decay: 18 }), 0, 0.9);
  x = mix(x, bloop(260, 0.14, 0.5, 1.8), 0.01);
  S('trap_fire', x);

  S('trapped', lowpass(tone(0.35, 420, { f1: 140, decay: 6, vib: 0.12, vibRate: 14 }), 900));

  x = buf(0.5);
  for (const f of [523, 659, 784]) x = mix(x, tone(0.45, f * 0.85, { f1: f, decay: 5, shape: 0.25, vib: 0.02, vibRate: 8 }), 0, 0.35);
  S('capture', x);

  const boom = (dur, f0, f1, cut) => {
    let b = lowpass(noise(dur, { attack: 0.002, decay: 4 }), cut, 160);
    b = mix(b, tone(dur * 0.6, f0, { f1, decay: 5, shape: 0.4 }), 0, 1.3);
    let cr = buf(dur * 0.5);
    for (let i = 0; i < 40; i++) cr = mix(cr, highpass(noise(0.004, { decay: 900 }), 1500), rnd() * dur * 0.45, rnd());
    b = mix(b, cr, 0.05, 0.4);
    return softclip(b, 1.6);
  };
  S('boom', boom(0.9, 95, 35, 3200), { target: -11 });
  x = boom(1.4, 75, 24, 2600);
  x = mix(x, boom(1.0, 60, 22, 1500), 0.09, 0.7);
  S('boom_big', x, { target: -10 });

  x = buf(0.22);
  for (let i = 0; i < 14; i++) x = mix(x, highpass(noise(0.004, { decay: 600 }), 2500), rnd() * 0.2, rnd());
  S('fuse', x);

  x = bandpass(noise(0.18, { decay: 14 }), 1200, 6000);
  x = mix(x, highpass(noise(0.4, { attack: 0.05, decay: 6 }), 4000), 0.05, 0.4);
  S('fuse_light', x);

  x = tone(0.8, 520, { f1: 70, decay: 2.2, shape: 0.7, vib: 0.16, vibRate: 9, vibGrow: true });
  x = mix(x, tone(0.07, 1400, { f1: 2400, decay: 45 }), 0.72, 0.7);
  S('death', x);

  x = tone(0.18, 900, { f1: 1700, decay: 10, shape: 0.5 });
  x = mix(x, bandpass(noise(0.3, { decay: 10 }), 400, 2000), 0.08, 0.7);
  x = mix(x, tone(0.3, 220, { f1: 90, decay: 9 }), 0.08, 0.8);
  S('crushed', x);

  x = buf(0.45);
  [84, 88, 91].forEach((n, k) => (x = mix(x, marimba(midi(n), 0.3), k * 0.07)));
  S('letter', x);

  x = buf(0.9);
  [72, 76, 79, 84, 88, 91].forEach((n, k) => {
    x = mix(x, marimba(midi(n), 0.4), k * 0.06);
    x = mix(x, tone(0.4, midi(n) * 2, { decay: 8, kind: 'tri' }), k * 0.06, 0.12);
  });
  S('powerup', x);

  x = buf(1.0);
  for (const [f, g] of [[1568, 0.5], [2349, 0.35], [3136, 0.25], [1572, 0.3]]) x = mix(x, tone(0.95, f, { decay: 4, attack: 0.001 }), 0, g);
  S('jewel', x);

  S('tick', tone(0.025, 2100, { decay: 120 }));

  x = tone(0.1, midi(83), { kind: 'square', decay: 10 });
  x = mix(x, tone(0.3, midi(88), { kind: 'square', decay: 9 }), 0.07);
  S('coin', lowpass(x, 5000));

  x = buf(0.9);
  for (let k = 0; k < 4; k++) x = mix(x, lowpass(tone(0.18, k % 2 === 0 ? 880 : 660, { kind: 'square', decay: 3 }), 3000), k * 0.2, 0.6);
  S('hurry', x);

  S('beep', tone(0.07, 1000, { decay: 25 }));

  x = am(tone(0.5, 70, { f1: 55, decay: 5 }), 13, 0.8);
  x = mix(x, lowpass(noise(0.08, { decay: 40 }), 600), 0, 0.7);
  S('wall', x);

  S('select', tone(0.09, 660, { f1: 990, decay: 20, kind: 'tri' }));
  S('whiff', bandpass(noise(0.12, { attack: 0.03, decay: 20 }), 600, 2400));

  x = tone(0.12, 190, { f1: 170, decay: 30 });
  x = mix(x, tone(0.08, 270, { decay: 40 }), 0, 0.6);
  x = mix(x, lowpass(noise(0.03, { decay: 100 }), 1200), 0, 0.4);
  S('clunk', x);

  S('air', tone(0.2, 380, { f1: 900, decay: 10, shape: 0.6, vib: 0.05, vibRate: 25 }));

  x = buf(0.9);
  [67, 72, 76, 79, 84].forEach((n, k) => (x = mix(x, stab([midi(n), midi(n + 7)], 0.2), k * 0.07)));
  for (const n of [72, 79, 84]) x = mix(x, tone(0.5, midi(n), { kind: 'saw', decay: 4 }), 0.35, 0.15);
  S('multiplier', lowpass(x, 5000));

  x = tone(0.45, 1200, { decay: 5 });
  x = mix(x, tone(0.45, 1800, { decay: 6 }), 0, 0.6);
  x = mix(x, tone(0.45, 2400, { decay: 9 }), 0, 0.3);
  x = mix(x, riser(0.12, 0.25, 800, 5000), 0);
  S('go', x);

  // ---- new for the web remake
  // soft rubbery bump when Clawd presses into a wall or a stuck bubble
  x = tone(0.09, 170, { f1: 110, decay: 34, shape: 0.6 });
  x = mix(x, lowpass(noise(0.03, { decay: 120 }), 900), 0, 0.4);
  S('bump', x, { target: -18 });

  // rubber squeak while wriggling in a trap bubble
  x = tone(0.11, 520, { f1: 860, decay: 18, shape: 0.5, vib: 0.06, vibRate: 40, kind: 'tri' });
  x = mix(x, biquad(noise(0.08, { decay: 40 }), 'bp', 2200, 2), 0, 0.15);
  S('wriggle', x);

  x = buf(0.9);
  [72, 79, 84, 88, 91].forEach((n, k) => (x = mix(x, celesta(midi(n), 0.6, 0.5), k * 0.045)));
  x = mix(x, bloop(400, 0.12, 0.5), 0);
  x = mix(x, riser(0.25, 0.15, 2000, 9000), 0);
  S('respawn', x);

  x = bloop(300, 0.12, 0.8, 2.6);
  x = mix(x, biquad(noise(0.18, { attack: 0.05, decay: 14 }), 'bp', 900, 1.2, 3500), 0.02, 0.4);
  S('relocate', x, { target: -17 });

  x = biquad(noise(0.3, { decay: 9 }), 'hp', 5000, 0.7);
  for (let i = 0; i < 5; i++) x = mix(x, blip(2400 + rnd() * 1600, 0.04, 0.4), rnd() * 0.18);
  S('fizz', x, { target: -18 });

  x = tone(0.32, 190, { f1: 720, decay: 7, shape: 0.45, vib: 0.06, vibRate: 22 });
  x = mix(x, bloop(600, 0.1, 0.5), 0.2);
  S('inflate', x);

  x = buf(0.5);
  for (let k = 0; k < 4; k++) x = mix(x, tone(0.07, k % 2 ? 2900 : 2500, { f1: k % 2 ? 3500 : 3100, decay: 30 }), k * 0.1, 0.6);
  S('stun', x, { target: -16 });

  x = buf(0.3);
  for (let k = 0; k < 2; k++) x = mix(x, biquad(noise(0.1, { attack: 0.02, decay: 24 }), 'bp', 1400 - k * 300, 1.6), k * 0.15, 1);
  S('pant', x, { target: -20 });

  x = electric(0.42, 1, 1100);
  x = mix(x, tone(0.42, 240, { f1: 480, kind: 'saw', decay: 3, attack: 0.05 }), 0, 0.05);
  S('crackle', x, { target: -16 });

  S('zap', mix(electric(0.09, 1, 2400), tone(0.06, 1800, { f1: 600, decay: 40, kind: 'square' }), 0, 0.08), { target: -17 });

  x = tone(0.5, 330, { f1: 880, decay: 4, shape: 0.3 });
  x = mix(x, stab([midi(79), midi(83), midi(86)], 0.25), 0.18, 1.2);
  x = mix(x, crash(0.3, 0.5), 0.18);
  S('surprise', x);

  // UI
  S('ui_move', bloop(820, 0.06, 1, 1.5), { target: -18 });
  x = bloop(520, 0.08, 0.8, 2.2);
  x = mix(x, marimba(midi(84), 0.35, 0.6), 0.03);
  x = mix(x, marimba(midi(91), 0.4, 0.5), 0.09);
  S('ui_confirm', x, { target: -14 });
  x = tone(0.16, 700, { f1: 380, decay: 18, shape: 0.6, kind: 'tri' });
  S('ui_back', x, { target: -17 });
  x = mix(marimba(midi(84), 0.3, 0.8), marimba(midi(77), 0.4, 0.8), 0.09);
  S('pause', x, { target: -16 });
  x = mix(marimba(midi(77), 0.3, 0.8), marimba(midi(84), 0.4, 0.8), 0.08);
  S('resume', x, { target: -16 });
  S('ui_toggle', mix(blip(1100, 0.05), blip(1650, 0.06), 0.05, 0.8), { target: -17 });

  // ---- added in the polish pass (appended so the rng stream above is unchanged)
  // bubble stopping against another bubble: hollow woody knock (wall stops keep 'stop')
  x = biquad(tone(0.16, 420, { f1: 300, decay: 26, shape: 0.5, kind: 'tri' }), 'peak', 900, 3, 900, 6);
  x = mix(x, woodblock(980, 0.35), 0, 1);
  x = mix(x, tone(0.1, 95, { f1: 70, decay: 30 }), 0, 0.7);
  x = mix(x, lowpass(noise(0.03, { decay: 110 }), 1400), 0, 0.35);
  S('knock', x, { target: -15 });

  // invincibility running out: a glassy two-note "tink-tonk" warning
  x = mix(glass(midi(93), 0.16, 0.8), glass(midi(88), 0.2, 0.7), 0.07);
  S('power_end', x, { target: -17 });

  // first-encounter card closes: a short bubbly swish back into the action
  x = biquad(noise(0.22, { attack: 0.05, decay: 16 }), 'bp', 700, 1.4, 3200);
  x = mix(x, bloop(480, 0.1, 0.6, 2), 0.06);
  S('card_close', x, { target: -18 });

  // multiplier lost (death resets it): a soft deflating slide down
  x = tone(0.3, midi(79), { f1: midi(67), decay: 8, shape: 0.6, kind: 'tri', vib: 0.03, vibRate: 11 });
  x = mix(x, tone(0.3, midi(74), { f1: midi(62), decay: 9, shape: 0.6, kind: 'tri' }), 0.02, 0.5);
  S('mult_lost', lowpass(x, 3500), { target: -18 });
}

// ============================================================== jingles

/** Small stereo scene for one-shot jingles: notes + reverb tail. */
class Jingle {
  constructor(dur) {
    this.s = new Song({ bpm: 120, bars: 1, seconds: dur + 2.5 });
    this.dur = dur;
  }
  add(x, at, o) {
    this.s.add(x, at, o);
  }
  render(target = -14, room = 0.8) {
    const s = this.s;
    const N = s.N;
    const [rl, rr2] = freeverb(s.rev[0], s.rev[1], { room, damp: 0.5 });
    const [dl, dr] = pingpong(s.dly[0], s.dly[1], 0.18, 0.35);
    const out = [0, 1].map((c) => {
      const o = new Float32Array(N);
      for (let i = 0; i < N; i++) o[i] = s.main[c][i] + s.pad[c][i] + [rl, rr2][c][i] + [dl, dr][c][i];
      return o;
    });
    return { out, target };
  }
}
function writeJingle(name, j, target = -14, room = 0.8) {
  if (!want(name)) return;
  const { out } = j.render(target, room);
  // trim to the reverb tail and soft fade
  writeSound(name, limiter(out, db(-1)), { target, kind: 'jingle' });
}

function jingles() {
  // ---- round start (fits the 2.3 s intro): rising marimba run + pad bloom + snare roll
  let j = new Jingle(2.2);
  [[0, 72], [0.15, 76], [0.3, 79], [0.45, 84], [0.75, 79], [0.9, 84], [1.05, 88]].forEach(([at, n], k) => {
    j.add(marimba(midi(n), 0.45), at, { pan: -0.3 + k * 0.1, rev: 0.25 });
    j.add(steel(midi(n), 0.4, 0.35), at, { pan: 0.3 - k * 0.1, rev: 0.2 });
  });
  for (let k = 0; k < 12; k++) j.add(snare(0.08 + k * 0.025), 0.4 + k * 0.055, { pan: 0.1, rev: 0.1 });
  j.add(padStereo([60, 64, 67, 72].map(midi), 1.1, 1.4, 1800), 1.05, { rev: 0.3 });
  j.add(kick(0.9), 1.05, { rev: 0.05 });
  j.add(crash(0.25), 1.05, { rev: 0.2 });
  j.add(pluckBass(midi(41), 0.6, 0.8), 1.05);
  writeJingle('round_start', j);

  // ---- round clear: brass + marimba fanfare, big F major landing
  j = new Jingle(2.6);
  const seq = [[0, 72], [0.12, 76], [0.24, 79], [0.36, 84], [0.6, 81], [0.72, 84], [0.84, 88], [1.1, 91]];
  for (const [at, n] of seq) {
    j.add(marimba(midi(n), 0.5), at, { pan: -0.25, rev: 0.25 });
    j.add(brass([midi(n - 12)], 0.18, 0.55), at, { pan: 0.25, rev: 0.2 });
  }
  j.add(brass([65, 69, 72, 77].map(midi), 1.4, 0.9, 1.2), 1.1, { rev: 0.35 });
  j.add(padStereo([65, 69, 72, 77].map(midi), 1.4, 1.2, 2000), 1.1, { rev: 0.3 });
  j.add(kick(1), 1.1);
  j.add(crash(0.4), 1.1, { rev: 0.25 });
  j.add(pluckBass(midi(41), 0.8, 0.9), 1.1);
  for (let k = 0; k < 6; k++) j.add(bloop(500 + rnd() * 900, 0.08, 0.3), 1.2 + k * 0.12, { pan: rr(-0.8, 0.8), rev: 0.3 });
  writeJingle('round_clear', j);

  // ---- extra life: sparkling 1-up arpeggio
  j = new Jingle(1.3);
  [76, 79, 88, 84, 86, 91].forEach((n, k) => {
    j.add(lowpass(tone(0.22, midi(n), { kind: 'square', decay: 8 }), 4500), k * 0.09, { g: 0.5, pan: -0.2 + 0.08 * k, rev: 0.2, dly: 0.25 });
    j.add(celesta(midi(n + 12), 0.5, 0.35), k * 0.09, { pan: 0.3, rev: 0.25 });
  });
  j.add(padStereo([72, 76, 79, 84].map(midi), 0.8, 1, 2400, 0.05), 0.54, { rev: 0.3 });
  writeJingle('extra_life', j);

  // ---- game over: gentle descending marimba + sinking bubbles, minor landing
  j = new Jingle(2.6);
  [[72, 0.35], [71, 0.35], [70, 0.35], [69, 1.1]].forEach(([n, d], k) => {
    j.add(marimba(midi(n), d + 0.4), k * 0.34, { rev: 0.3, pan: -0.15 });
    j.add(tone(d + 0.3, midi(n - 12), { kind: 'tri', decay: 3 }), k * 0.34, { g: 0.4, rev: 0.2, pan: 0.15 });
  });
  j.add(padStereo([53, 57, 60, 62].map(midi), 1.6, 1.3, 900, 0.1), 1.02, { rev: 0.4 });
  j.add(pluckBass(midi(38), 1.0, 0.8), 1.02);
  for (let k = 0; k < 6; k++) j.add(bloop(900 - k * 110, 0.12, 0.25, 0.6), 1.1 + k * 0.17, { pan: rr(-0.6, 0.6), rev: 0.4 });
  writeJingle('game_over', j);

  // ---- new best: triumphant fanfare with sparkle shower
  j = new Jingle(2.4);
  [[0, 72], [0.1, 77], [0.2, 81], [0.3, 84], [0.5, 84], [0.6, 86], [0.75, 89]].forEach(([at, n]) => {
    j.add(brass([midi(n - 12), midi(n - 5)], 0.22, 0.7, 1.2), at, { rev: 0.25, pan: -0.15 });
    j.add(steel(midi(n), 0.5, 0.5), at, { rev: 0.25, pan: 0.2 });
  });
  j.add(brass([65, 69, 72, 77, 81].map(midi), 1.3, 1, 1.3), 0.95, { rev: 0.35 });
  j.add(kick(1), 0.95);
  j.add(crash(0.45), 0.95, { rev: 0.3 });
  for (let k = 0; k < 12; k++) j.add(celesta(midi(84 + [0, 4, 7, 12][k % 4] + (k > 7 ? 12 : 0)), 0.5, 0.25), 1.0 + k * 0.06, { pan: rr(-0.9, 0.9), rev: 0.35 });
  writeJingle('new_best', j);

  // ---- short "you just beat the high score" sting (mid-game)
  j = new Jingle(1.0);
  [84, 88, 91, 96].forEach((n, k) => j.add(celesta(midi(n), 0.6, 0.6), k * 0.06, { pan: -0.3 + 0.2 * k, rev: 0.3, dly: 0.2 }));
  j.add(brass([72, 76, 79].map(midi), 0.5, 0.6, 1.3), 0.18, { rev: 0.3 });
  writeJingle('best_sting', j);

  // ---- bonus jackpot (big multiplied cash-out): coin cascade + fanfare
  j = new Jingle(2.0);
  for (let k = 0; k < 14; k++) {
    const c = mix(lowpass(tone(0.08, midi(83 + (k % 3) * 2), { kind: 'square', decay: 12 }), 5000), lowpass(tone(0.2, midi(88 + (k % 3) * 2), { kind: 'square', decay: 10 }), 5000), 0.05);
    j.add(c, k * 0.06, { g: 0.35, pan: rr(-0.7, 0.7), rev: 0.15 });
  }
  j.add(brass([65, 69, 72, 77].map(midi), 1.1, 1, 1.3), 0.7, { rev: 0.35 });
  j.add(kick(1), 0.7);
  j.add(crash(0.45), 0.7, { rev: 0.3 });
  [77, 81, 84, 89].forEach((n, k) => j.add(steel(midi(n), 0.6, 0.6), 0.7 + k * 0.08, { rev: 0.3, pan: 0.2 }));
  writeJingle('jackpot', j);

  // ---- jewel bonus (prototype jingle, now stereo)
  j = new Jingle(1.8);
  [72, 74, 76, 79, 81, 84, 86, 88, 91, 93].forEach((n, k) => j.add(marimba(midi(n), 0.35), k * 0.05, { g: 0.8, pan: -0.6 + k * 0.12, rev: 0.25 }));
  for (const n of [84, 88, 91, 96]) j.add(tone(1.1, midi(n), { decay: 2.8, attack: 0.01 }), 0.5, { g: 0.25, rev: 0.35 });
  j.add(sonar(midi(96), 1.2, 0.2), 0.5, { rev: 0.3, dly: 0.3 });
  writeJingle('jewel_bonus', j);

  // ---- first encounter: low "dun-dun" + shimmer, then a sonar ping
  j = new Jingle(1.6);
  j.add(brass([midi(38), midi(45)], 0.22, 1, 0.8), 0, { rev: 0.3 });
  j.add(brass([midi(39), midi(46)], 0.6, 1, 1.0), 0.24, { rev: 0.35 });
  j.add(kick(1, 90, 35, 0.5), 0, { g: 0.8 });
  j.add(kick(1, 90, 35, 0.5), 0.24, { g: 0.9 });
  j.add(tom(70, 0.7), 0.24, { rev: 0.3 });
  j.add(riser(0.5, 0.3, 1200, 8000), 0.24, { rev: 0.2 });
  j.add(sonar(1320, 1.2, 0.35), 0.6, { rev: 0.25, dly: 0.35 });
  j.add(celesta(midi(87), 0.8, 0.3), 0.62, { pan: 0.4, rev: 0.4 });
  writeJingle('encounter', j);

  // ---- chain stingers: each bigger and higher than the last
  const chainNotes = {
    2: [72, 79],
    3: [72, 76, 79],
    4: [72, 76, 79, 84],
    5: [74, 77, 81, 86, 89],
    6: [76, 79, 83, 88, 91, 95],
  };
  for (const [k, notes] of Object.entries(chainNotes)) {
    const c = Number(k);
    j = new Jingle(0.5 + c * 0.08);
    const step = 0.055 - c * 0.004;
    notes.forEach((n, i) => {
      j.add(steel(midi(n), 0.5, 0.6), i * step, { pan: -0.4 + (0.8 * i) / notes.length, rev: 0.2 });
      j.add(marimba(midi(n), 0.4, 0.5), i * step, { pan: 0.2, rev: 0.15 });
    });
    const top = notes[notes.length - 1];
    const land = notes.length * step;
    if (c >= 3) j.add(stab([midi(top - 12), midi(top - 8), midi(top - 5)], 0.25, 1.1), land, { rev: 0.25 });
    if (c >= 4) {
      j.add(brass([midi(top - 24), midi(top - 12)], 0.4, 0.7, 1.2), land, { rev: 0.3 });
      j.add(crash(0.12 + 0.05 * (c - 4)), land, { rev: 0.2 });
      j.add(kick(0.7), land);
    }
    if (c >= 5) for (let i = 0; i < c + 2; i++) j.add(celesta(midi(top + [0, 5, 7, 12][i % 4]), 0.4, 0.2), land + 0.05 + i * 0.04, { pan: rr(-0.9, 0.9), rev: 0.35 });
    writeJingle(`chain${c}`, j, -14 + Math.min(3, (c - 2) * 0.8));
  }
}

// ================================================================ music

const CH = {
  F: [53, 57, 60], Dm: [50, 53, 57], Bb: [46, 50, 53], C: [48, 52, 55], Am: [45, 48, 52], Gm: [43, 46, 50],
};
const PROG = ['F', 'Dm', 'Bb', 'C', 'F', 'Am', 'Bb', 'C', 'F', 'Dm', 'Bb', 'C', 'F', 'Dm', 'Bb', 'F'];
const MEL_A = [
  [0, .5, 72], [.5, .5, 69], [1, .5, 72], [1.5, .5, 77], [2.5, .5, 76], [3, 1, 74],
  [4, .5, 74], [4.5, .5, 77], [5, .5, 81], [5.5, 1, 79], [7, .5, 77], [7.5, .5, 76],
  [8, 1, 74], [9, .5, 70], [9.5, .5, 74], [10, 1, 77], [11, .5, 76], [11.5, .5, 74],
  [12, 1.5, 72], [13.5, .5, 76], [14, .5, 79], [14.5, .5, 76], [15, 1, 72],
  [16, .5, 77], [16.5, .5, 81], [17, .5, 84], [17.5, 1, 81], [19, .5, 79], [19.5, .5, 77],
  [20, 1, 76], [21, .5, 72], [21.5, .5, 76], [22, 1, 81], [23, 1, 79],
  [24, .5, 77], [24.5, .5, 74], [25, .5, 70], [25.5, .5, 74], [26, 1, 77], [27, .5, 79], [27.5, .5, 81],
  [28, 1.5, 79], [29.5, .5, 76], [30, 2, 72],
];
const MEL_B = [
  [0, .5, 84], [.5, .5, 81], [1, .5, 77], [1.5, .5, 81], [2, 1, 84], [3, 1, 81],
  [4, .5, 81], [4.5, .5, 77], [5, .5, 74], [5.5, .5, 77], [6, 1, 81], [7, 1, 77],
  [8, 1, 74], [9, .5, 77], [9.5, .5, 74], [10, .5, 70], [10.5, .5, 74], [11, 1, 77],
  [12, .5, 76], [12.5, .5, 79], [13, .5, 84], [13.5, .5, 79], [14, 1, 76], [15, 1, 72],
  [16, .5, 84], [16.5, .5, 81], [17, .5, 77], [17.5, .5, 81], [18, 1, 84], [19, 1, 81],
  [20, .5, 81], [20.5, .5, 77], [21, .5, 74], [21.5, .5, 77], [22, 1, 81], [23, 1, 77],
  [24, 1, 74], [25, 1, 77], [26, .5, 79], [26.5, .5, 76], [27, 1, 72],
  [28, 2, 77], [30, .5, 72], [30.5, .5, 74], [31, 1, 76],
];

/** Title: dreamy, inviting. 90 bpm, 16 bars, F major: MEL_A on celesta, MEL_B on marimba + vibes. */
function musicTitle() {
  rnd = mulberry32(11);
  const s = new Song({ bpm: 90, bars: 16 });
  const b = s.beat;
  for (let bar = 0; bar < 16; bar++) {
    const name = PROG[bar % 8 === 7 && bar === 15 ? 15 : bar % 8];
    const ch = CH[name];
    const t0 = s.bar(bar);
    s.add(padStereo([...ch.map((n) => midi(n + 12)), midi(ch[0])], 4 * b + 0.6, 0.55, 1300, 0.5), t0, { bus: 'pad', rev: 0.35 });
    s.add(pluckBass(midi(ch[0] - 12), 1.5 * b, 0.55), t0, { rev: 0.05 });
    s.add(pluckBass(midi(ch[0] - 5), 1.0 * b, 0.35), t0 + 2.5 * b, { rev: 0.05 });
    for (let k = 0; k < 8; k++) s.add(shaker(k % 2 ? 1 : 0.5), t0 + k * 0.5 * b, { g: bar >= 8 ? 0.1 : 0.06, pan: 0.35, rev: 0.05 });
    for (let k = 0; k < 8; k++) {
      const arp = ch[[0, 1, 2, 1][k % 4]] + 24 + (k >= 4 ? 12 : 0);
      s.add(pluck(midi(arp), 0.8, 0.22, 0.5), t0 + k * 0.5 * b, { pan: k % 2 ? 0.45 : -0.45, rev: 0.25, dly: 0.12 });
    }
    if (bar >= 8) {
      s.add(kick(0.55, 120, 45), t0, { g: 0.6, rev: 0.03 });
      s.add(kick(0.45, 120, 45), t0 + 2.5 * b, { g: 0.5, rev: 0.03 });
      s.add(rim(0.5), t0 + b, { g: 0.25, pan: -0.2, rev: 0.12 });
      s.add(rim(0.5), t0 + 3 * b, { g: 0.25, pan: -0.2, rev: 0.12 });
      s.pump(t0);
      s.pump(t0 + 2.5 * b);
    }
  }
  for (const [at, d, n] of MEL_A) {
    s.add(celesta(midi(n), d * b + 0.9, 0.42), at * b, { pan: -0.1, rev: 0.3, dly: 0.18 });
  }
  for (const [at, d, n] of MEL_B) {
    s.add(marimba(midi(n), d * b + 0.4, 0.42), (32 + at) * b, { pan: -0.15, rev: 0.25, dly: 0.12 });
    s.add(vibes(midi(n - 12), d * b + 0.8, 0.22), (32 + at) * b, { pan: 0.25, rev: 0.3 });
  }
  for (let k = 0; k < 14; k++) s.add(bloop(700 + rnd() * 900, 0.08, 0.12), rnd() * s.N / SR, { pan: rr(-0.9, 0.9), rev: 0.4 });
  return s;
}

/**
 * Every biome loop is 16 bars: an 8-bar A section and a contrasting 8-bar B
 * section (new chords, new melody, new texture), so nothing repeats inside
 * one loop. HARM holds each bar's harmonic root (pitch class) and fifth for
 * the hurry layers, which follow the same 16 bars.
 */
const HARM = {
  // F Dm Bb C F Am Bb C | Bb C Am Dm Gm Am Bb C
  shallows: [5, 2, 10, 0, 5, 9, 10, 0, 10, 0, 9, 2, 7, 9, 10, 0].map((r) => [r, 7]),
  // Dm9 G13 Dm9 G13 Bbmaj7 C7sus Am7 Dm9 | Gm9 C13 Fmaj7 Bbmaj7 Em7b5 A7b9 Dm9 A7
  reef: [2, 7, 2, 7, 10, 0, 9, 2, 7, 0, 5, 10, 4, 9, 2, 9].map((r, i) => [r, i === 12 ? 6 : 7]),
  // Dm A/C# Bb A Gm Dm/F A7 Dm | F C/E Dm Bb Gm Edim Asus4 A7
  wreck: [2, 9, 10, 9, 7, 2, 9, 2, 5, 0, 2, 10, 7, 4, 9, 9].map((r, i) => [r, i === 13 ? 6 : 7]),
  // Em Em F Em C C Bm Bm | Am Am G G F F B B
  abyss: [4, 4, 5, 4, 0, 0, 11, 11, 9, 9, 7, 7, 5, 5, 11, 11].map((r) => [r, 7]),
};

/** Shallows B section: Bb C Am Dm | Gm Am Bb C (resolves to F at the loop start). */
const PROG_B = ['Bb', 'C', 'Am', 'Dm', 'Gm', 'Am', 'Bb', 'C'];
const MEL_C = [
  [0, 1.5, 74], [1.5, .5, 77], [2, 1, 82], [3, 1, 81],
  [4, 1.5, 79], [5.5, .5, 76], [6, 2, 72],
  [8, 1.5, 76], [9.5, .5, 72], [10, 1, 76], [11, 1, 79],
  [12, 3, 77], [15, .5, 74], [15.5, .5, 76],
  [16, 1.5, 77], [17.5, .5, 74], [18, 1, 70], [19, 1, 74],
  [20, 1.5, 76], [21.5, .5, 72], [22, 1, 69], [23, 1, 72],
  [24, 1, 74], [25, 1, 77], [26, 1, 82], [27, .5, 81], [27.5, .5, 79],
  [28, 1.5, 79], [29.5, .5, 77], [30, 1, 76], [31, 1, 74],
];

/** Sunlit Shallows: bright and bouncy. 120 bpm, 16 bars, F major (the prototype's main theme, re-orchestrated). */
function musicShallows() {
  rnd = mulberry32(21);
  const s = new Song({ bpm: 120, bars: 16 });
  const b = s.beat;
  const prog = [...PROG.slice(0, 8), ...PROG_B];
  prog.forEach((name, bar) => {
    const t0 = s.bar(bar);
    const ch = CH[name];
    const B = bar >= 8;
    s.add(padStereo(ch.map((n) => midi(n + 12)), 4 * b + 0.3, B ? 0.38 : 0.42, B ? 1800 : 1400, 0.12), t0, { bus: 'pad', rev: 0.2 });
    const root = ch[0] - 12;
    const line = B
      ? [[0, .5, root], [.5, .5, root + 12], [1.5, .5, root + 12], [2, .5, root + 7], [2.5, .5, root], [3, .5, root + 12], [3.5, .5, root + 7]]
      : [[0, .75, root], [1.5, .5, root + 12], [2, .5, root + 7], [3, .5, root], [3.5, .5, bar % 2 ? root + 10 : root + 12]];
    for (const [at, d, n] of line) s.add(pluckBass(midi(n), d * b + 0.1, 0.6), t0 + at * b, { rev: 0.02 });
    for (let k = 0; k < 4; k++) s.add(stab(ch.map((n) => midi(n + 12)), 0.14), t0 + (k + 0.5) * b, { g: B ? 0.26 : 0.32, pan: 0.3, rev: 0.12 });
    // A: two-step kick; B: four on the floor
    for (const k of B ? [0, 1, 2, 3] : [0, 2]) {
      s.add(kick(), t0 + k * b, { g: 0.6, rev: 0.02 });
      s.pump(t0 + k * b);
    }
    if (!B && bar % 2 === 1) s.add(kick(0.6), t0 + 2.5 * b, { g: 0.6, rev: 0.02 });
    for (const k of [1, 3]) s.add(clap(), t0 + k * b, { g: 0.3, pan: -0.05, rev: 0.15 });
    for (let k = 0; k < 16; k++) s.add(shaker(k % 2 ? 1 : 0.55), t0 + k * 0.25 * b, { g: B ? 0.08 : 0.11, pan: 0.4, rev: 0.03 });
    for (let k = 0; k < 8; k++) s.add(hat(k % 2 ? 0.6 : 0.3, B && k % 2 === 1), t0 + (k * 0.5 + 0.25) * b, { g: B ? 0.1 : 0.12, pan: -0.4, rev: 0.02 });
    if (B) {
      // harp counter-line on the chord tones
      for (let k = 0; k < 8; k++) {
        const n = ch[[0, 1, 2, 1, 0, 2, 1, 2][k]] + 24 + (k === 2 || k === 5 ? 12 : 0);
        s.add(pluck(midi(n), 0.7, 0.2, 0.5), t0 + k * 0.5 * b, { pan: k % 2 ? 0.5 : -0.5, rev: 0.25, dly: 0.12 });
      }
    }
    if (bar % 4 === 3) for (let k = 0; k < 4; k++) s.add(bloop(900 + k * 220, 0.07, 0.4), t0 + (3 + k * 0.25) * b, { g: 0.25, pan: -0.6 + k * 0.4, rev: 0.25 });
    if (bar === 0 || bar === 8) s.add(crash(0.25), t0, { rev: 0.2, pan: 0.3 });
  });
  for (const [at, d, n] of MEL_A) {
    s.add(marimba(midi(n), d * b + 0.35, 0.5), at * b, { pan: -0.2, rev: 0.18, dly: 0.1 });
    s.add(steel(midi(n), d * b + 0.3, 0.26), at * b, { pan: 0.25, rev: 0.2 });
  }
  for (const [at, d, n] of MEL_C) {
    const t = (32 + at) * b;
    s.add(marimba(midi(n), d * b + 0.4, 0.48), t, { pan: -0.15, rev: 0.2, dly: 0.12 });
    s.add(steel(midi(n + 12), d * b + 0.3, 0.16), t, { pan: 0.35, rev: 0.25, dly: 0.1 });
    s.add(vibes(midi(n - 12), d * b + 0.6, 0.16), t, { pan: 0.1, rev: 0.2 });
  }
  return s;
}

/** Bass interval sets by chord quality (groove written in m7 terms: 3, 7, 10). */
const QUAL = {
  m7: { 3: 3, 7: 7, 10: 10 }, dom: { 3: 4, 7: 7, 10: 10 }, maj7: { 3: 4, 7: 7, 10: 11 },
  sus: { 3: 5, 7: 7, 10: 10 }, hd: { 3: 3, 7: 6, 10: 10 },
};

/** Coral Reef: groovy. 100 bpm swung 16ths, D dorian: slap bass, clav, congas, vibes lead; B section modulates via Gm9–C13–Fmaj7. */
function musicReef() {
  rnd = mulberry32(31);
  const s = new Song({ bpm: 100, bars: 16, swing: 0.16 });
  const b = s.beat;
  // A: Dm9 G13 Dm9 G13 | Bbmaj7 C7sus Am7 Dm9   B: Gm9 C13 Fmaj7 Bbmaj7 | Em7b5 A7b9 Dm9 A7(9)
  const chords = [
    [[50, 53, 57, 60, 64], 'm7'], [[43, 47, 52, 53, 57], 'dom'], [[50, 53, 57, 60, 64], 'm7'], [[43, 47, 52, 53, 57], 'dom'],
    [[46, 50, 53, 57, 60], 'maj7'], [[48, 53, 55, 58, 62], 'sus'], [[45, 48, 52, 55, 59], 'm7'], [[50, 53, 57, 60, 64], 'm7'],
    [[43, 46, 50, 53, 57], 'm7'], [[48, 52, 57, 58, 62], 'dom'], [[41, 45, 48, 52, 57], 'maj7'], [[46, 50, 53, 57, 60], 'maj7'],
    [[40, 43, 46, 50, 55], 'hd'], [[45, 49, 52, 55, 58], 'dom'], [[50, 53, 57, 60, 64], 'm7'], [[45, 49, 52, 55, 59], 'dom'],
  ];
  const mel = [
    [0.5, .5, 81], [1, .5, 84], [1.5, .75, 86], [2.5, .5, 84], [3, .5, 81], [3.5, .5, 79],
    [4.5, .5, 77], [5, .5, 79], [5.5, 1, 81], [7, .5, 76], [7.5, .5, 77],
    [8.5, .5, 81], [9, .5, 84], [9.5, .75, 86], [10.5, .5, 88], [11, 1, 86],
    [12.5, .5, 84], [13, .5, 83], [13.5, .5, 81], [14, 1.5, 79],
    [16.5, .5, 77], [17, .5, 81], [17.5, .5, 84], [18, 1, 86], [19, .5, 84], [19.5, .5, 81],
    [20.5, .5, 79], [21, .5, 84], [21.5, .75, 88], [22.5, .5, 86], [23, 1, 84],
    [24.5, .5, 84], [25, .5, 81], [25.5, .5, 79], [26, .5, 76], [26.5, 1, 79],
    [28, .5, 77], [28.5, .5, 76], [29, 1.5, 74],
  ];
  const melB = [
    [0, .5, 74], [.5, .5, 77], [1, .5, 81], [1.5, 1, 82], [2.5, .5, 81], [3, .5, 77], [3.5, .5, 74],
    [4.5, .5, 76], [5, .5, 79], [5.5, .5, 81], [6, 1.5, 82], [7.5, .5, 81],
    [8, 1.5, 81], [9.5, .5, 79], [10, .5, 77], [10.5, 1, 76], [11.5, .5, 72],
    [12, .5, 74], [12.5, .5, 77], [13, .5, 81], [13.5, 1.5, 86], [15, .5, 84], [15.5, .5, 81],
    [16.5, .5, 79], [17, .5, 82], [17.5, 1, 86], [18.5, .5, 82], [19, 1, 79],
    [20, .5, 81], [20.5, .5, 82], [21, .5, 85], [21.5, 1, 88], [22.5, .5, 85], [23, 1, 82],
    [24.5, .5, 81], [25, .5, 84], [25.5, 1, 86], [26.5, .5, 88], [27, 1.5, 86],
    [28.5, .5, 85], [29, .5, 88], [29.5, .5, 85], [30, .5, 81], [30.5, 1.5, 79],
  ];
  for (let bar = 0; bar < 16; bar++) {
    const [ch, q] = chords[bar];
    const iv = (n) => QUAL[q][n] ?? n;
    const B = bar >= 8;
    const t0 = bar * 4;
    const root = ch[0] - 12 + (ch[0] < 46 ? 12 : 0);
    // pad (soft, sidechained)
    s.add(padStereo(ch.slice(1).map((n) => midi(n + 12)), 4 * b + 0.3, 0.3, B ? 2000 : 1600, 0.2), s.t(t0), { bus: 'pad', rev: 0.25 });
    // slap bass groove (16ths)
    const groove = bar % 2 === 0
      ? [[0, .5, 0, 1], [0.75, .25, 12, 0.7], [1.5, .25, 0, 0.6], [2, .5, 7, 0.9], [2.75, .25, 10, 0.6], [3.25, .25, 12, 0.7], [3.5, .5, 7, 0.8]]
      : [[0, .5, 0, 1], [0.75, .25, 0, 0.6], [1, .25, 12, 0.7], [1.75, .25, 10, 0.6], [2.5, .5, 7, 0.9], [3, .25, 5, 0.7], [3.5, .25, 3, 0.7], [3.75, .25, 2, 0.7]];
    for (const [at, d, n, v] of groove) s.add(slapBass(midi(root + iv(n)), d * b + 0.05, v * 0.62), s.t(t0 + at), { rev: 0.02 });
    // clav chops
    for (const at of [0.5, 1.25, 2.5, 3.25, 3.75]) s.add(clav(ch.slice(1, 4).map((n) => midi(n + 12)), 0.12, 0.55), s.t(t0 + at), { pan: 0.4, rev: 0.12 });
    // B: horn-section stabs
    if (B) {
      const hits = bar % 2 === 0 ? [0] : [0, 2.75];
      for (const at of hits) s.add(brass(ch.slice(1, 4).map((n) => midi(n + 12)), 0.24, 0.5, 1.3), s.t(t0 + at), { g: 0.2, pan: -0.3, rev: 0.18 });
    }
    // drums
    for (const at of [0, 1.75, 2.5]) {
      s.add(kick(0.9, 130, 45), s.t(t0 + at), { g: 0.55, rev: 0.02 });
      s.pump(s.t(t0 + at));
    }
    for (const at of [1, 3]) s.add(snare(0.8), s.t(t0 + at), { g: 0.32, pan: -0.05, rev: 0.18 });
    if (bar % 4 === 3) s.add(snare(0.35), s.t(t0 + 3.75), { g: 0.25, rev: 0.15 });
    for (let k = 0; k < 16; k++) s.add(hat(k % 4 === 2 ? 0.8 : k % 2 ? 0.55 : 0.35, k === 14 || (B && k === 6)), s.t(t0 + k * 0.25), { g: 0.12, pan: -0.35, rev: 0.03 });
    const cong = B
      ? [[0.25, 300, 0.6], [0.75, 220, 0.7], [1.5, 165, 0.8], [2, 300, 0.6], [2.25, 300, 0.5], [3, 220, 0.8], [3.75, 165, 0.6]]
      : [[0.5, 220, 0.8], [0.75, 220, 0.5], [1.5, 300, 0.7], [2.25, 220, 0.6], [2.75, 300, 0.7], [3.5, 165, 0.8]];
    for (const [at, f, v] of cong) s.add(conga(f, v), s.t(t0 + at), { g: 0.3, pan: 0.5, rev: 0.12 });
    if (bar % 8 === 0) s.add(crash(0.22), s.t(t0), { rev: 0.2, pan: -0.3 });
    if (bar % 2 === 1) s.add(bloop(600 + rnd() * 500, 0.08, 0.25), s.t(t0 + 3.5), { pan: rr(-0.8, 0.8), rev: 0.3 });
  }
  for (const [at, d, n] of mel) s.add(vibes(midi(n), d * b + 0.9, 0.5), s.t(at), { pan: -0.15, rev: 0.22, dly: 0.14 });
  for (const [at, d, n] of melB) {
    s.add(vibes(midi(n), d * b + 0.9, 0.46), s.t(32 + at), { pan: -0.15, rev: 0.22, dly: 0.14 });
    s.add(marimba(midi(n - 12), d * b + 0.3, 0.32), s.t(32 + at), { pan: 0.3, rev: 0.15 });
  }
  return s;
}

/** Sunken Wreck: mysterious. 90 bpm, D harmonic minor: harp arpeggios, music box, creaks, ship-clock ticks; B section turns to F major and back. */
function musicWreck() {
  rnd = mulberry32(41);
  const s = new Song({ bpm: 90, bars: 16 });
  const b = s.beat;
  // A: Dm | A/C# | Bb | A | Gm | Dm/F | A7 | Dm     B: F | C/E | Dm | Bb | Gm | Edim | Asus4 | A7
  const chords = [
    [50, 53, 57], [49, 52, 57], [46, 50, 53], [45, 49, 52], [43, 46, 50], [41, 50, 53], [45, 49, 55], [50, 53, 57],
    [53, 57, 60], [52, 55, 60], [50, 53, 57], [46, 50, 53], [43, 46, 50], [52, 55, 58], [45, 50, 52], [45, 49, 55],
  ];
  const mel = [
    [0, 1, 81], [1, 1, 77], [2, 1, 81], [3, 1, 86],
    [4, 1.5, 85], [5.5, .5, 81], [6, 2, 82],
    [8, 1, 79], [9, 1, 82], [10, 1, 86], [11, 1, 84],
    [12, 3, 81], [15, 1, 76],
    [16, 1, 79], [17, 1, 82], [18, 1.5, 86], [19.5, .5, 84],
    [20, 1, 82], [21, 1, 81], [22, 2, 77],
    [24, 1, 76], [25, 1, 79], [26, 1, 82], [27, 1, 81],
    [28, 4, 74],
  ];
  const melB = [
    [0, 1.5, 81], [1.5, .5, 79], [2, 1, 77], [3, 1, 72],
    [4, 2, 79], [6, 1, 76], [7, 1, 72],
    [8, 1, 74], [9, 1, 77], [10, 1, 81], [11, 1, 86],
    [12, 3, 86], [15, 1, 84],
    [16, 1, 82], [17, 1, 79], [18, 1, 74], [19, 1, 82],
    [20, 2, 79], [22, 1, 76], [23, 1, 82],
    [24, 2, 81], [26, 2, 74],
    [28, 1, 73], [29, 1, 76], [30, 1, 79], [31, 1, 76],
  ];
  for (let bar = 0; bar < 16; bar++) {
    const ch = chords[bar];
    const B = bar >= 8;
    const t0 = s.bar(bar);
    s.add(padStereo([midi(ch[0] - 12), ...ch.map((n) => midi(n + 12))], 4 * b + 0.8, 0.5, B ? 1000 : 800, 0.8), t0, { bus: 'pad', rev: 0.45 });
    s.add(subBass(midi(ch[0] - 12), 2.2 * b, 0.5), t0, { rev: 0.05 });
    s.add(subBass(midi(ch[0] - 12), 1.2 * b, 0.32), t0 + 2.5 * b, { rev: 0.05 });
    // harp arpeggio (8ths): A rolls up and down, B leaps
    const tones = [ch[0], ch[1], ch[2], ch[0] + 12, ch[1] + 12];
    const pat = B ? [0, 2, 1, 3, 2, 4, 3, 1] : [0, 1, 2, 3, 4, 3, 2, 1];
    pat.forEach((i, k) => s.add(pluck(midi(tones[i] + 12), 1.4, 0.3, 0.42, 0.997), t0 + k * 0.5 * b, { pan: -0.5 + k * 0.12, rev: 0.4 }));
    // deep thuds and the ship clock
    s.add(kick(0.8, 80, 32, 0.6), t0, { g: 0.55, rev: 0.25 });
    if (bar % 2 === 1 || B) s.add(kick(0.5, 80, 32, 0.6), t0 + 2.5 * b, { g: 0.45, rev: 0.25 });
    for (let k = 0; k < 4; k++) s.add(woodblock(k % 2 ? 1500 : 1150, 0.5), t0 + k * b, { g: 0.12, pan: 0.6, rev: 0.25 });
    if (B) for (const k of [1.5, 3.5]) s.add(woodblock(1900, 0.35), t0 + k * b, { g: 0.08, pan: -0.5, rev: 0.3 });
    if (bar % 2 === 1) {
      // metallic hull clank
      let cl = mix(tone(1.2, 311, { decay: 4, kind: 'sine' }), tone(1.2, 311 * 2.76, { decay: 6 }), 0, 0.5);
      cl = mix(cl, tone(1.2, 311 * 5.4, { decay: 9 }), 0, 0.25);
      s.add(cl, t0 + 3 * b, { g: 0.12, pan: -0.6, rev: 0.6 });
    }
    if (bar % 4 === 2) s.add(creak(1.6, 0.2, 300 + rnd() * 200), t0 + rr(0, 2) * b, { pan: rr(-0.8, 0.8), rev: 0.5 });
  }
  for (const [at, d, n] of mel) s.add(celesta(midi(n), d * b + 1.2, 0.45), at * b, { pan: 0.15, rev: 0.4, dly: 0.2 });
  for (const [at, d, n] of melB) {
    s.add(glass(midi(n - 12), d * b + 0.3, 0.32), (32 + at) * b, { pan: -0.1, rev: 0.45 });
    s.add(celesta(midi(n + 12), d * b + 0.8, 0.12), (32 + at) * b, { pan: 0.5, rev: 0.5, dly: 0.25 });
  }
  // a whale-ish moan far away
  s.add(glass(midi(57), 3.2, 0.18), s.bar(10, 1), { pan: -0.7, rev: 0.7 });
  for (let k = 0; k < 10; k++) s.add(bloop(500 + rnd() * 700, 0.1, 0.12), rnd() * s.N / SR, { pan: rr(-0.9, 0.9), rev: 0.5 });
  return s;
}

/** Abyss: tense. 125 bpm, E phrygian: pulsing ostinato, heartbeat kick, tremolo strings, sonar; B section climbs A–G–F to a B-major dominant. */
function musicAbyss() {
  rnd = mulberry32(51);
  const s = new Song({ bpm: 125, bars: 16 });
  const b = s.beat;
  // [bass root, chord, ostinato third]
  const E = [64, 67, 71], F = [65, 69, 72], C = [64, 67, 72], Bm = [62, 66, 71], Am = [64, 69, 72], G = [62, 67, 71], Bmaj = [63, 66, 71];
  const bars = [
    [40, E, 3], [40, E, 3], [41, F, 4], [40, E, 3], [36, C, 4], [36, C, 4], [35, Bm, 3], [35, Bm, 3],
    [45, Am, 3], [45, Am, 3], [43, G, 4], [43, G, 4], [41, F, 4], [41, F, 4], [47, Bmaj, 4], [47, Bmaj, 4],
  ];
  const lead1 = [[0, 2, 76], [2, 2, 77], [4, 1, 79], [5, 1, 77], [6, 2, 76], [8, 3, 72], [11, 1, 71], [12, 4, 76], [16, 2, 79], [18, 2, 77], [20, 1, 76], [21, 1, 74], [22, 2, 72], [24, 2, 71], [26, 2, 74], [28, 4, 76]];
  const lead2 = [[0, 3, 76], [3, 1, 77], [4, 2, 76], [6, 1, 72], [7, 1, 71], [8, 3, 74], [11, 1, 71], [12, 2, 74], [14, 1, 79], [15, 1, 77], [16, 3, 77], [19, 1, 76], [20, 2, 72], [22, 2, 69], [24, 2, 71], [26, 2, 75], [28, 2, 78], [30, 2, 75]];
  for (let bar = 0; bar < 16; bar++) {
    const [r, ch, third] = bars[bar];
    const t0 = s.bar(bar);
    const ost = [0, 0, 1, 0, third, 0, 1, 0];
    ost.forEach((iv, k) => s.add(subBass(midi(r + iv), 0.45 * b, k % 2 ? 0.55 : 0.75), t0 + k * 0.5 * b, { rev: 0.02 }));
    // tremolo strings with a filter swell over 4 bars
    const sw = 900 + 1400 * ((bar % 4) / 3);
    const [pl, pr] = padStereo(ch.map(midi), 4 * b + 0.1, 0.42, sw, 0.05);
    s.add([am(pl, 1 / (0.25 * b), 0.6), am(pr, 1 / (0.25 * b), 0.6)], t0, { bus: 'pad', rev: 0.3 });
    // heartbeat kick: lub-dub
    for (const at of [0, 0.5, 2, 2.5]) {
      s.add(heartbeat(at % 1 ? 0.6 : 1), t0 + at * b, { g: 0.7, rev: 0.05 });
      if (at % 1 === 0) s.pump(t0 + at * b);
    }
    for (let k = 0; k < 16; k++) s.add(hat(k % 4 === 2 ? 0.9 : 0.4, bar >= 8 && k % 4 === 2), t0 + k * 0.25 * b, { g: bar >= 8 ? 0.13 : 0.09, pan: 0.35, rev: 0.03 });
    s.add(rim(0.6), t0 + 3 * b, { g: 0.2, pan: -0.3, rev: 0.3 });
    if (bar % 4 === 3) [0, 1, 2, 3].forEach((k) => s.add(tom(140 - k * 22, 0.8), t0 + (3 + k * 0.25) * b, { g: 0.45, pan: 0.4 - k * 0.25, rev: 0.15 }));
    if (bar % 2 === 0) s.add(sonar(1480, 1.6, 0.3), t0 + 1 * b, { pan: -0.4, rev: 0.4, dly: 0.45 });
    if (bar >= 8) {
      // 16th arpeggiator on chord tones
      for (let k = 0; k < 16; k++) {
        const n = ch[[0, 1, 2, 1][k % 4]] + (k >= 8 ? 12 : 0);
        const p = biquad(tone(0.2 * b + 0.05, midi(n), { kind: 'saw', decay: 22 }), 'lp', 3200, 1.6, 900);
        s.add(p, t0 + k * 0.25 * b, { g: 0.12, pan: k % 2 ? 0.5 : -0.5, rev: 0.15, dly: 0.1 });
      }
    }
    if (bar === 0 || bar === 8) s.add(crash(0.25), t0, { rev: 0.3, pan: -0.2 });
  }
  for (const [at, d, n] of lead1) s.add(lead(midi(n), d * b + 0.05, 0.42, 2200), at * b, { pan: 0.05, rev: 0.28, dly: 0.16 });
  for (const [at, d, n] of lead2) {
    s.add(lead(midi(n + 12), d * b + 0.05, 0.32, 3400), (32 + at) * b, { pan: 0.05, rev: 0.28, dly: 0.16 });
    s.add(lead(midi(n), d * b + 0.05, 0.16, 1600), (32 + at) * b, { pan: -0.2, rev: 0.3 });
  }
  s.add(riser(3.8, 0.12, 300, 5000), s.bar(7), { rev: 0.3 });
  s.add(riser(3.8, 0.15, 300, 7000), s.bar(15), { rev: 0.3 });
  return s;
}

/**
 * Hurry-up intensity layers: as long as the biome loop (same bpm, 16 bars,
 * sample-locked), with the saw pulse and the high alarm on each bar's
 * harmonic root (HARM), so they never clash with the chords.
 */
function hurryLayer(biome) {
  rnd = mulberry32(61);
  const bpm = { shallows: 120, reef: 100, wreck: 90, abyss: 125 }[biome];
  const s = new Song({ bpm, bars: 16 });
  const b = s.beat;
  HARM[biome].forEach(([pc, fifth], bar) => {
    const root = 36 + pc;
    const t0 = s.bar(bar);
    for (let k = 0; k < 16; k++) s.add(hat(k % 2 ? 0.9 : 0.5), t0 + k * 0.25 * b, { g: 0.22, pan: k % 2 ? 0.45 : -0.45, rev: 0.02 });
    for (let k = 0; k < 8; k++) {
      const n = k % 4 === 3 ? root + fifth : root;
      const p = biquad(tone(0.4 * b, midi(n + 12), { kind: 'saw', decay: 9 }), 'lp', 1400, 2.5, 300);
      s.add(p, t0 + k * 0.5 * b, { g: 0.3, rev: 0.02 });
    }
    for (const at of [0.5, 1.5, 2.5, 3.5]) {
      if (biome === 'reef') s.add(conga(300, 0.8), t0 + at * b, { g: 0.35, pan: 0.4, rev: 0.05 });
      else if (biome === 'shallows') s.add(cowbell(0.7), t0 + at * b, { g: 0.25, pan: 0.3, rev: 0.05 });
      else s.add(woodblock(1700, 0.7), t0 + at * b, { g: 0.2, pan: 0.3, rev: 0.08 });
    }
    // alarm-ish high tremolo on the root
    const tr = am(tone(4 * b, midi(root + 36), { attack: 0.05, decay: 0.6, kind: 'tri' }), 2 / b, 0.9);
    s.add(tr, t0, { g: 0.05, pan: bar % 2 ? 0.6 : -0.6, rev: 0.2 });
    s.add(snare(0.5), t0 + 3.5 * b, { g: bar % 2 ? 0.25 : 0, rev: 0.1 });
  });
  return s;
}


/** Ambient sea bed: brown-ish rumble, distant swells and stray bubbles. 8 s periodic. */
function ambience() {
  rnd = mulberry32(71);
  const s = new Song({ bpm: 120, bars: 4 }); // 8 s
  const N = s.N;
  for (const c of [0, 1]) {
    const w = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) w[i] = w[i + N] = rnd() * 2 - 1;
    let y = biquad(w, 'lp', 220, 0.6);
    y = biquad(y, 'hp', 35, 0.7);
    const per = y.slice(N);
    for (let i = 0; i < N; i++) {
      const sw = 0.6 + 0.4 * Math.sin((TAU * 2 * i) / N + c * 1.3) * Math.sin((TAU * 1 * i) / N);
      s.main[c][i] += per[i] * 0.9 * sw;
    }
  }
  for (let k = 0; k < 18; k++) s.add(bloop(400 + rnd() * 1100, 0.06 + rnd() * 0.06, 0.05 + rnd() * 0.08), rnd() * N / SR, { pan: rr(-0.9, 0.9), rev: 0.5 });
  return s;
}

// ================================================================= main

function main() {
  mkdirSync(OUT, { recursive: true });
  const mfPath = join(OUT, 'manifest.json');
  if (ONLY && existsSync(mfPath)) {
    try {
      const old = JSON.parse(readFileSync(mfPath, 'utf8'));
      Object.assign(manifest.sounds, old.sounds ?? {});
      Object.assign(manifest.music, old.music ?? {});
    } catch {
      // ignore
    }
  } else {
    for (const f of readdirSync(OUT)) if (/\.(mp3|wav|ogg|m4a)$/.test(f)) rmSync(join(OUT, f));
  }
  const t0 = Date.now();
  console.log('effects:');
  rnd = mulberry32(1996);
  sfx();
  console.log('jingles:');
  rnd = mulberry32(2024);
  jingles();
  console.log('music:');
  writeLoop('title', musicTitle(), { room: 0.86, lufs: -17, delay: (60 / 90) * 0.75, pumpDepth: 0.25 });
  writeLoop('shallows', musicShallows(), { room: 0.78, lufs: -16, delay: 0.375, pumpDepth: 0.35 });
  writeLoop('reef', musicReef(), { room: 0.8, lufs: -16, delay: 0.45, pumpDepth: 0.3 });
  writeLoop('wreck', musicWreck(), { room: 0.9, damp: 0.35, lufs: -17, delay: (60 / 90) * 0.75, delayFb: 0.45, pumpDepth: 0.15 });
  writeLoop('abyss', musicAbyss(), { room: 0.86, lufs: -16, delay: 0.36, delayFb: 0.45, pumpDepth: 0.45 });
  for (const bi of ['shallows', 'reef', 'wreck', 'abyss']) writeLoop(`hurry_${bi}`, hurryLayer(bi), { room: 0.6, lufs: -18, pumpDepth: 0, mono: true, quality: 6 }, { layerOf: bi });
  writeLoop('ambience', ambience(), { room: 0.9, lufs: -24, pumpDepth: 0, quality: 7 });

  manifest.generated = 'tools/gen_audio.mjs';
  writeFileSync(mfPath, JSON.stringify(manifest, null, 1) + '\n');
  let total = 0;
  for (const f of readdirSync(OUT)) total += statSync(join(OUT, f)).size;
  console.log(`\n${Object.keys(manifest.sounds).length} sounds, ${Object.keys(manifest.music).length} loops, ${(total / 1048576).toFixed(2)} MB total, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  if (ARGS.check) check();
  if (!ARGS.wav) rmSync(TMP, { recursive: true, force: true });
  else console.log(`WAV masters kept in ${TMP}`);
}

/** ffmpeg sanity pass: loudness (ebur128), true peak, DC offset; loop-seam periodicity of decoded MP3s. */
function check() {
  console.log('\ncheck (decoded MP3 via ffmpeg):');
  const rows = [];
  const all = [...Object.entries(manifest.sounds), ...Object.entries(manifest.music)];
  for (const [name, d] of all) {
    const f = join(OUT, d.file);
    // pad short one-shots with silence so ebur128 has full 400 ms momentary blocks
    const res = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', f, '-af', 'apad=pad_dur=0.45,ebur128=peak=true,astats=measure_overall=DC_offset+Peak_level:measure_perchannel=none', '-f', 'null', '-'], { encoding: 'utf8' });
    const out = res.stderr ?? '';
    const sum = out.split('Summary:')[1] ?? '';
    const I = /I:\s+(-?[\d.]+) LUFS/.exec(sum)?.[1];
    const M = Math.max(...[...out.matchAll(/M:\s*(-?[\d.]+)/g)].map((m) => Number(m[1])));
    const TP = /Peak:\s+(-?[\d.inf]+) dBFS/.exec(sum)?.[1];
    const dc = /DC offset:\s+(-?[\d.e-]+)/.exec(out)?.[1];
    rows.push({ name, I, M: M.toFixed(1), TP, dc, err: res.status !== 0 });
  }
  const problems = [];
  for (const r of rows) {
    const flags = [];
    if (r.err) flags.push('ERR');
    if (Number(r.TP) > -1) flags.push('TRUE-PEAK>-1');
    if (Math.abs(Number(r.dc)) > 1e-3) flags.push('DC');
    if (!(Number(r.M) > -30)) flags.push('QUIET');
    if (flags.length) problems.push(`${r.name}: ${flags.join(' ')}`);
    console.log(`  ${r.name.padEnd(16)} I ${String(r.I).padStart(6)}  Mmax ${r.M.padStart(6)}  TP ${String(r.TP).padStart(6)} dBFS  DC ${r.dc}${flags.length ? '  <- ' + flags.join(' ') : ''}`);
  }
  const ms = rows.map((r) => Number(r.M)).filter(Number.isFinite);
  console.log(`\nmomentary-max spread: ${Math.min(...ms).toFixed(1)} .. ${Math.max(...ms).toFixed(1)} LUFS; ${problems.length ? 'PROBLEMS: ' + problems.join('; ') : 'no clipping, DC or silent files'}`);
  // loop seams: decode to raw float and compare the content just after loopStart and just after loopEnd
  console.log('\nloop seams (rms of x[loopStart+k] - x[loopEnd+k] relative to signal, decoded MP3):');
  for (const [name, d] of Object.entries(manifest.music)) {
    const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', join(OUT, d.file), '-f', 'f32le', '-ac', '1', '-ar', String(SR), '-'], { maxBuffer: 1 << 30 });
    const x = new Float32Array(raw.buffer, raw.byteOffset, raw.byteLength / 4);
    const a = d.loopStartSample, e = d.loopEndSample;
    let diff = 0, sig = 0;
    const W = 4800;
    for (let k = -W; k < W; k++) {
      const p = x[a + k] ?? 0, q = x[e + k] ?? 0;
      diff += (p - q) ** 2;
      sig += p * p;
    }
    const rel = 10 * Math.log10(diff / Math.max(sig, 1e-12));
    // what the player does at runtime (engine.ts blendSeam): crossfade the 30 ms before loopEnd into the copy before loopStart
    const M = Math.round(SR * 0.03);
    const y = x.slice(e - M, e);
    for (let k = 0; k < M; k++) {
      const w = (k + 1) / M;
      y[k] = y[k] * (1 - w) + x[a - M + k] * w;
    }
    const jump = Math.abs(y[M - 1] - x[a]);
    // typical sample-to-sample step around the loop start, for scale
    let st = 0;
    for (let k = -2400; k < 2400; k++) st = Math.max(st, Math.abs(x[a + k + 1] - x[a + k]));
    console.log(`  ${name.padEnd(16)} seam diff ${rel.toFixed(1)} dB   wrap step ${jump.toFixed(4)} (largest local step ${st.toFixed(4)})   decoded ${(x.length / SR).toFixed(3)}s vs loopEnd+pad ${(d.loopEnd + PAD).toFixed(3)}s`);
  }
}

if (ARGS['check-only']) {
  Object.assign(manifest, JSON.parse(readFileSync(join(OUT, 'manifest.json'), 'utf8')));
  check();
  rmSync(TMP, { recursive: true, force: true });
} else {
  main();
}
