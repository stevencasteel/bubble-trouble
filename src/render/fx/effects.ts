/**
 * src/render/fx/effects.ts — composite particle effects (owner: bubbles+fx).
 * Each function emits a burst into the shared Particles system. Positions are
 * arena px. Colours are 0xRRGGBB. Additive particles use light colours: they
 * add to whatever is below, which is our "HDR" bloom.
 */

import { CELL } from '../../sim/constants';
import type { Dir, Vec2 } from '../../sim/types';
import { rand, TAU, type Particles } from './particles';

export const WATER_LIGHT = 0xd8f6ff;

/** Expanding ring. r0/r1 are radii in px. */
export function ring(p: Particles, x: number, y: number, r0: number, r1: number, color: number, life = 0.35, opts: { thick?: boolean; add?: boolean; alpha?: number; delay?: number } = {}): void {
  const base = opts.thick ? 31 : 29.5;
  p.emit({
    frame: opts.thick ? 'ringThick' : 'ring',
    x, y, life, delay: opts.delay,
    s0: r0 / base, s1: r1 / base, ease: 'out',
    color, alpha: opts.alpha ?? 0.9, fade: 'fade', add: opts.add ?? true,
  });
}

/** Soft additive light flash (bloom blob). r = radius px. */
export function flare(p: Particles, x: number, y: number, r: number, color: number, life = 0.18, alpha = 0.9, r1 = r * 1.4, delay = 0): void {
  p.emit({ frame: 'flare', x, y, life, delay, s0: r / 31, s1: r1 / 31, ease: 'out', color, alpha, fade: 'flash', add: true });
}

export function sparks(p: Particles, x: number, y: number, n: number, color: number, speed: [number, number], opts: { dir?: Vec2; spread?: number; life?: [number, number]; size?: number; drag?: number; gravity?: number; offset?: number } = {}): void {
  const base = opts.dir ? Math.atan2(opts.dir.y, opts.dir.x) : 0;
  const spread = opts.dir ? (opts.spread ?? 0.9) : Math.PI;
  for (let i = 0; i < n; i++) {
    const a = base + rand(-spread, spread);
    const v = rand(speed[0], speed[1]);
    const off = opts.offset ?? 0;
    p.emit({
      frame: 'spark', x: x + Math.cos(a) * off, y: y + Math.sin(a) * off,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v, ay: opts.gravity ?? 0,
      drag: opts.drag ?? 6, life: rand(...(opts.life ?? [0.16, 0.32])),
      s0: (opts.size ?? 0.45) * rand(0.7, 1.2), s1: 0.1, align: true, stretch: 0.0022,
      color, fade: 'fade', add: true,
    });
  }
}

export function stars(p: Particles, x: number, y: number, n: number, color: number, spread = 24, opts: { speed?: number; size?: number; life?: [number, number]; delay?: number } = {}): void {
  for (let i = 0; i < n; i++) {
    const a = rand(0, TAU);
    const d = rand(0, spread);
    const v = rand(15, opts.speed ?? 90);
    p.emit({
      frame: 'star', x: x + Math.cos(a) * d, y: y + Math.sin(a) * d,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v - 15, drag: 2.5,
      life: rand(...(opts.life ?? [0.35, 0.7])), delay: rand(0, opts.delay ?? 0.12),
      s0: (opts.size ?? 0.55) * rand(0.6, 1.2), s1: 0.05, rot: rand(0, 0.6), vr: rand(-2, 2),
      color, fade: 'late', add: true,
    });
  }
}

export function dots(p: Particles, x: number, y: number, n: number, color: number, speed: [number, number], opts: { dir?: Vec2; push?: number; size?: [number, number]; life?: [number, number]; drag?: number; gravity?: number; add?: boolean; offset?: number } = {}): void {
  for (let i = 0; i < n; i++) {
    const a = rand(0, TAU);
    const v = rand(speed[0], speed[1]);
    const off = opts.offset ?? 0;
    const push = opts.push ?? 0;
    const s = rand(...(opts.size ?? [0.25, 0.55]));
    p.emit({
      frame: 'dot', x: x + Math.cos(a) * off, y: y + Math.sin(a) * off,
      vx: Math.cos(a) * v + (opts.dir?.x ?? 0) * push, vy: Math.sin(a) * v + (opts.dir?.y ?? 0) * push,
      ay: opts.gravity ?? 0, drag: opts.drag ?? 4.5, life: rand(...(opts.life ?? [0.3, 0.55])),
      s0: s, s1: s * 0.15, color, fade: 'fade', add: opts.add,
    });
  }
}

/** Little rising air bubbles. */
export function airBubbles(p: Particles, x: number, y: number, n: number, spread = 12, size: [number, number] = [0.25, 0.55], life: [number, number] = [0.8, 1.4]): void {
  for (let i = 0; i < n; i++) {
    p.emit({
      frame: 'bubble', x: x + rand(-spread, spread), y: y + rand(-spread * 0.7, spread * 0.7),
      vx: rand(-18, 18), vy: rand(-70, -35), ay: -40, drag: 1.2, life: rand(...life),
      s0: rand(...size), s1: rand(...size) * 1.1, wobble: 14, alpha: 0.85, fade: 'late',
    });
  }
}

export function smoke(p: Particles, x: number, y: number, n: number, color: number, opts: { spread?: number; speed?: [number, number]; size?: [number, number]; grow?: number; life?: [number, number]; alpha?: number; rise?: number; delay?: number; add?: boolean } = {}): void {
  for (let i = 0; i < n; i++) {
    const a = rand(0, TAU);
    const d = rand(0, opts.spread ?? 10);
    const v = rand(...(opts.speed ?? [20, 80]));
    const s = rand(...(opts.size ?? [0.4, 0.8]));
    p.emit({
      frame: 'smoke', x: x + Math.cos(a) * d, y: y + Math.sin(a) * d,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v, ay: -(opts.rise ?? 20), drag: 3.5,
      life: rand(...(opts.life ?? [0.5, 0.9])), delay: opts.delay ? rand(0, opts.delay) : 0,
      s0: s, s1: s * (opts.grow ?? 2.2), ease: 'out', rot: rand(0, TAU), vr: rand(-1.5, 1.5),
      color, alpha: opts.alpha ?? 0.5, fade: 'fade', add: opts.add,
    });
  }
}

export function chunks(p: Particles, x: number, y: number, n: number, color: number | number[], speed: [number, number], opts: { frame?: 'chunk' | 'shell' | 'square'; gravity?: number; life?: [number, number]; size?: [number, number]; up?: boolean } = {}): void {
  for (let i = 0; i < n; i++) {
    const a = opts.up ? rand(-Math.PI * 0.95, -Math.PI * 0.05) : rand(0, TAU);
    const v = rand(speed[0], speed[1]);
    const c = Array.isArray(color) ? color[i % color.length] : color;
    p.emit({
      frame: opts.frame ?? 'chunk', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v,
      ay: opts.gravity ?? 0, drag: 3, life: rand(...(opts.life ?? [0.5, 0.9])),
      s0: rand(...(opts.size ?? [0.5, 0.9])), s1: 0.2, rot: rand(0, TAU), vr: rand(-14, 14),
      color: c, fade: 'late',
    });
  }
}

// ------------------------------------------------------------------ composites

/** A bubble popping: film shards flying out, droplets, a light ring, a few air bubbles. */
export function pop(p: Particles, x: number, y: number, tint: number, delay = 0, scale = 1, light = 1): void {
  // The membrane tears: curved film shards fly out from the rim.
  const n = 12;
  for (let i = 0; i < n; i++) {
    const a = (TAU * i) / n + rand(-0.2, 0.2);
    const v = rand(150, 270) * scale;
    p.emit({
      frame: 'shard', x: x + Math.cos(a) * 20 * scale, y: y + Math.sin(a) * 20 * scale,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 7, life: rand(0.18, 0.3), delay,
      s0: rand(0.7, 1.0) * scale, s1: 0.25, rot: a + Math.PI / 2, vr: rand(-10, 10),
      color: i % 3 === 0 ? 0xffffff : tint, alpha: Math.min(1, light * 1.4), fade: 'fade', add: true,
    });
  }
  // Water droplets spray.
  for (let i = 0; i < 12; i++) {
    const a = rand(0, TAU);
    const v = rand(80, 240) * scale;
    p.emit({
      frame: 'drop', x: x + Math.cos(a) * 16 * scale, y: y + Math.sin(a) * 16 * scale,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v, ay: 120, drag: 4.5, life: rand(0.25, 0.45), delay,
      s0: rand(0.45, 0.75) * scale, s1: 0.1, align: true, stretch: 0.002, color: 0xe6fbff, alpha: 0.95, fade: 'fade',
    });
  }
  // A bright snap: flash, crisp ring, and a soft tinted after-ring.
  if (light >= 0.99) flare(p, x, y, 18 * scale, 0xffffff, 0.08, 0.8, 30 * scale, delay);
  ring(p, x, y, 22 * scale, 44 * scale, 0xf2fdff, 0.22, { delay, alpha: 0.95 * light });
  ring(p, x, y, 18 * scale, 54 * scale, tint, 0.34, { delay: delay + 0.03, alpha: 0.45 * light, thick: true });
  for (let i = 0; i < 4; i++) {
    p.emit({
      frame: 'bubble', x: x + rand(-12, 12), y: y + rand(-8, 8), vx: rand(-15, 15), vy: rand(-60, -30), ay: -40, drag: 1,
      life: rand(0.8, 1.3), delay, s0: rand(0.3, 0.6), wobble: 12, alpha: 0.9, fade: 'late',
    });
  }
}

/** Bubble hits something: sideways sparks at the contact point and a small ring. */
export function impact(p: Particles, pos: Vec2, dir: Dir, strength = 1, color = 0xe8fbff): void {
  const hx = pos.x + dir.x * 27;
  const hy = pos.y + dir.y * 27;
  const side = { x: -dir.y, y: dir.x };
  const n = Math.round(5 * strength) + 2;
  for (let i = 0; i < n; i++) {
    const s = i % 2 === 0 ? 1 : -1;
    const v = rand(120, 280) * (0.7 + 0.3 * strength);
    const back = rand(10, 80);
    p.emit({
      frame: 'spark', x: hx, y: hy, vx: side.x * s * v - dir.x * back, vy: side.y * s * v - dir.y * back,
      drag: 7, life: rand(0.14, 0.26), s0: rand(0.3, 0.5), s1: 0.08, align: true, stretch: 0.0025, color, add: true,
    });
  }
  ring(p, hx, hy, 4, 24 * strength, color, 0.22, { alpha: 0.7 });
  flare(p, hx, hy, 10 * strength, color, 0.1, 0.6);
}

export function bounceBurst(p: Particles, pos: Vec2, dir: Dir, color: number): void {
  const hx = pos.x - dir.x * 26;
  const hy = pos.y - dir.y * 26;
  ring(p, hx, hy, 8, 40, color, 0.3);
  ring(p, hx, hy, 8, 54, 0xffffff, 0.38, { delay: 0.05, alpha: 0.5 });
  stars(p, hx, hy, 7, color, 10, { speed: 170, size: 0.4, life: [0.25, 0.4], delay: 0 });
  flare(p, hx, hy, 18, color, 0.16, 0.7);
}

export function pushPuff(p: Particles, pos: Vec2, dir: Dir): void {
  const bx = pos.x - dir.x * 26;
  const by = pos.y - dir.y * 26;
  for (let i = 0; i < 7; i++) {
    const s = rand(-1, 1);
    p.emit({
      frame: 'dot', x: bx - dir.y * s * 12, y: by + dir.x * s * 12,
      vx: -dir.x * rand(40, 120) - dir.y * s * 70, vy: -dir.y * rand(40, 120) + dir.x * s * 70,
      drag: 6, life: rand(0.25, 0.4), s0: rand(0.22, 0.45), s1: 0.05, color: WATER_LIGHT, alpha: 0.7,
    });
  }
  ring(p, pos.x, pos.y, 22, 36, 0xe8fbff, 0.2, { alpha: 0.45 });
  airBubbles(p, bx, by, 2, 8, [0.2, 0.4], [0.5, 0.9]);
}

/** Fish squished on the front of a bubble. */
export function squish(p: Particles, pos: Vec2, dir: Dir, color: number, chain: number): void {
  dots(p, pos.x, pos.y, 10 + chain * 3, color, [80, 300], { dir, push: 80, size: [0.3, 0.7], drag: 4.5 });
  sparks(p, pos.x, pos.y, 6 + chain * 2, 0xfff2c0, [250, 480], { size: 0.6 });
  ring(p, pos.x, pos.y, 10, 46 + chain * 8, 0xffe7a0, 0.3);
  flare(p, pos.x, pos.y, 22 + chain * 4, 0xfff0d0, 0.16, 0.8);
  stars(p, pos.x, pos.y, 3 + chain, 0xfff2b0, 14, { speed: 140, size: 0.5 });
}

export function splat(p: Particles, pos: Vec2, dir: Dir, color: number): void {
  dots(p, pos.x, pos.y, 16, color, [60, 240], { dir: { x: -dir.x, y: -dir.y }, push: 110, size: [0.3, 0.75], drag: 4 });
  for (let i = 0; i < 8; i++) {
    const a = rand(0, TAU);
    const v = rand(80, 260);
    p.emit({
      frame: 'drop', x: pos.x, y: pos.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 4.5, life: rand(0.3, 0.55),
      s0: rand(0.5, 0.9), s1: 0.2, align: true, stretch: 0.002, color,
    });
  }
  airBubbles(p, pos.x, pos.y, 5, 14);
  ring(p, pos.x, pos.y, 12, 44, color, 0.3, { alpha: 0.75 });
}

const PUFFS = ['puff', 'puff2', 'puff3'] as const;

/**
 * Cartoon explosion. Draw order (all in the normal pool, emitted back to
 * front): lingering smoke → ink under-puffs (one slightly bigger dark copy of
 * every fire puff, moving with it, so the whole cloud reads as one outlined
 * toon silhouette) → fire puffs, outer ring first so the hot core is on top.
 * Fire puffs stay opaque, cool from white-hot to smoke and shrink away
 * instead of fading into translucent discs.
 */
export function explosion(p: Particles, pos: Vec2, radius: 1 | 2): void {
  const big = radius >= 2;
  const reach = CELL * (radius + 0.5);
  const x = pos.x;
  const y = pos.y;
  // Palette, core → edge. Big dynamite burns hot magenta and white.
  const fire = big ? [0xffd6f8, 0xff7ae6, 0xff2fc0, 0xb8168c] : [0xfff09a, 0xffd23a, 0xff9a22, 0xf2561c];
  // Cools through deep red / violet to soot (never through olive or grey).
  const cool = big ? 0x3a1a50 : 0x4a2018;
  const ink = big ? 0x2a0838 : 0x3a1208;
  const smokeCol = big ? 0x2e1a44 : 0x3a3a42;
  const hot = big ? 0xffd8fa : 0xffe6a8;

  // 1. Lingering smoke: behind everything, rolls out and rises after the fire.
  const nSmoke = 8 + radius * 5;
  for (let i = 0; i < nSmoke; i++) {
    const a = rand(0, TAU);
    const v = rand(40, 120) * (big ? 1.2 : 1);
    p.emit({
      frame: PUFFS[i % 3], x: x + Math.cos(a) * reach * 0.3, y: y + Math.sin(a) * reach * 0.3,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v - 25, ay: -45, drag: 2.4,
      life: rand(0.75, 1.05), delay: rand(0.16, 0.26),
      s0: 0.25, s1: rand(0.5, 0.75) * (reach / 75), ease: 'pop',
      rot: rand(0, TAU), vr: rand(-1.2, 1.2), color: smokeCol, alpha: 0.62, fade: 'end',
    });
  }

  // 2. Fireball puffs: generated once, emitted twice (ink under-pass, then fire).
  const nPuff = 14 + radius * 7;
  const puffs: Array<{ f: (typeof PUFFS)[number]; px: number; py: number; vx: number; vy: number; life: number; delay: number; s1: number; rot: number; vr: number; col: number }> = [];
  for (let i = 0; i < nPuff; i++) {
    const a = rand(0, TAU);
    const ring = 2 - Math.floor((i * 3) / nPuff); // outer first so the hot core draws on top
    const d = (rand(0, 0.2) + ring * 0.12) * reach;
    const v = rand(60, 150) * (0.6 + ring * 0.55) * (big ? 1.2 : 1);
    puffs.push({
      f: PUFFS[(Math.random() * 3) | 0],
      px: x + Math.cos(a) * d, py: y + Math.sin(a) * d,
      vx: Math.cos(a) * v, vy: Math.sin(a) * v - 10,
      life: rand(0.42, 0.62) * (big ? 1.15 : 1) * (1 - ring * 0.12),
      delay: ring * 0.02 + rand(0, 0.03),
      s1: (rand(0.85, 1.25) - ring * 0.12) * (reach / 75),
      rot: rand(0, TAU), vr: rand(-2, 2),
      col: fire[Math.min(3, ring + (Math.random() < 0.35 ? 1 : 0))],
    });
  }
  for (const q of puffs) {
    p.emit({
      frame: q.f, x: q.px, y: q.py, vx: q.vx, vy: q.vy, ay: -40, drag: 4.5, life: q.life, delay: q.delay,
      s0: 0.3 * 1.2, s1: q.s1 * 1.16 + 0.08, ease: 'pop', rot: q.rot, vr: q.vr,
      color: ink, alpha: 1, fade: 'end',
    });
  }
  for (const q of puffs) {
    p.emit({
      frame: q.f, x: q.px, y: q.py, vx: q.vx, vy: q.vy, ay: -40, drag: 4.5, life: q.life, delay: q.delay,
      s0: 0.3, s1: q.s1, ease: 'pop', rot: q.rot, vr: q.vr,
      color: q.col, color1: cool, alpha: 1, fade: 'end',
    });
  }

  // 3. Light: a small soft white-hot core and a coloured bloom (additive, short).
  flare(p, x, y, reach * 0.18, 0xffffff, 0.07, 0.7, reach * 0.36);
  flare(p, x, y, reach * 0.36, hot, 0.2, 0.3, reach * 1.0);

  // 4. Sparks, embers and debris.
  sparks(p, x, y, 20 + radius * 12, big ? 0xffd8fa : 0xffe8b0, [320, 760 * (1 + radius * 0.25)], { size: 0.8, life: [0.22, 0.45], drag: 4 });
  for (let i = 0; i < 10 + radius * 6; i++) {
    const a = rand(-Math.PI, 0);
    const v = rand(120, 360);
    p.emit({
      frame: 'dot', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, ay: 380, drag: 1.6,
      life: rand(0.5, 0.9), s0: rand(0.22, 0.38), s1: 0.05, color: big ? 0xff9cf0 : 0xffb040, fade: 'late', add: true,
    });
  }
  chunks(p, x, y, 10, big ? [0xff4fd0, 0x5a1a7a, 0xffd166] : [0xff5a44, 0xb81f17, 0xfff0dc], [150, 380], { life: [0.5, 0.9] });

  // 5. Rings: a crisp hot shock ring and a fainter water ring behind it.
  // Normal blend (not additive): crisp rings that the bloom pass does not smear into a white-out.
  ring(p, x, y, 12, reach * 1.15, hot, 0.28, { thick: true, alpha: 0.7, add: false });
  ring(p, x, y, 10, reach * 1.45, 0xe8fbff, 0.45, { delay: 0.06, alpha: 0.4, add: false });
  airBubbles(p, x, y, 12 + radius * 8, reach * 0.6, [0.3, 0.8], [1, 1.8]);
}

export function sparkle(p: Particles, x: number, y: number, color: number, n = 8, spread = 26): void {
  stars(p, x, y, n, color, spread, { speed: 90, size: 0.55, delay: 0.15 });
}

export function confetti(p: Particles, x: number, y: number, n = 30): void {
  const cols = [0xff5d73, 0xffa142, 0xffe04f, 0x5ee07a, 0x54b6ff, 0xc77dff];
  for (let i = 0; i < n; i++) {
    const a = rand(-Math.PI, 0);
    const v = rand(150, 420);
    p.emit({
      frame: 'square', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, ay: 260, drag: 1.8,
      life: rand(0.9, 1.6), s0: rand(0.8, 1.3), s1: 0.6, rot: rand(0, TAU), vr: rand(-12, 12),
      color: cols[i % cols.length], fade: 'late',
    });
  }
}

/** Egg shell breaking open. */
export function hatch(p: Particles, pos: Vec2, color: number): void {
  pop(p, pos.x, pos.y, 0xfff5dc);
  chunks(p, pos.x, pos.y, 10, [0xfaf1d6, 0xf0e2b8], [90, 230], { frame: 'shell', life: [0.45, 0.7], size: [0.7, 1.1] });
  stars(p, pos.x, pos.y, 6, color, 20, { speed: 110 });
  flare(p, pos.x, pos.y, 26, color, 0.2, 0.8);
}

export function fuseSpark(p: Particles, x: number, y: number, hot = 0xffd27a): void {
  const a = rand(-Math.PI, 0);
  const v = rand(60, 180);
  p.emit({
    frame: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, ay: 120, drag: 4, life: rand(0.12, 0.25),
    s0: rand(0.2, 0.32), s1: 0.05, align: true, stretch: 0.003, color: hot, add: true,
  });
}

/** Soft water poof (relocations, whiffs). */
export function poof(p: Particles, x: number, y: number, color = WATER_LIGHT, n = 8): void {
  smoke(p, x, y, n, color, { spread: 10, speed: [30, 90], size: [0.3, 0.55], grow: 1.8, life: [0.35, 0.6], alpha: 0.35, rise: 10 });
  ring(p, x, y, 10, 34, color, 0.3, { alpha: 0.5 });
  airBubbles(p, x, y, 3, 10);
}
