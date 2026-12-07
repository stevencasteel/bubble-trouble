/**
 * src/render/actors/paint.ts — shared painting kit for the actors renderer:
 * colour maths, cached gradients, soft textures (contact shadow, glow,
 * sparkle), eyes, springs and small easing helpers.
 *
 * Owner: actors agent. Everything here is cached at module level and shared
 * between characters so per-frame work is transforms, not tessellation.
 *
 * Art direction (all characters): soft vertical body gradient (light top →
 * base → shaded belly), a dark hue-matched outline (never pure black), a
 * cool water bounce light along the lower edge, a warm specular blob on the
 * upper-left, glossy eyes with two catch-lights.
 */

import { Container, FillGradient, Graphics, GraphicsContext, Texture } from 'pixi.js';

/** Anything with the Graphics path API (Graphics or a shared GraphicsContext). */
export type Path = Graphics | GraphicsContext;

// ------------------------------------------------------------------ maths

export const TAU = Math.PI * 2;
export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smooth = (a: number, b: number, x: number): number => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const frac = (x: number): number => x - Math.floor(x);
/** Frame-rate independent approach factor for exponential smoothing. */
export const damp = (rate: number, dt: number): number => 1 - Math.exp(-rate * dt);
export function approach(v: number, target: number, step: number): number {
  return v < target ? Math.min(target, v + step) : Math.max(target, v - step);
}
export function easeOutBack(x: number, s = 2.2): number {
  const t = clamp01(x) - 1;
  return 1 + t * t * ((s + 1) * t + s);
}
export function elastic(x: number): number {
  if (x >= 1) return 1;
  if (x <= 0) return 0;
  return Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * (TAU / 3)) + 1;
}
/** Cheap deterministic hash → 0..1 (blink timers, sparkle seeds). */
export function hash01(n: number): number {
  const s = Math.sin(n * 127.1 + 311.7) * 43758.5453;
  return s - Math.floor(s);
}

// ------------------------------------------------------------------ colour

export function mix(a: number, b: number, t: number): number {
  const k = clamp01(t);
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return (Math.round(ar + (br - ar) * k) << 16) | (Math.round(ag + (bg - ag) * k) << 8) | Math.round(ab + (bb - ab) * k);
}

export function hsv(h: number, s: number, v: number): number {
  const i = Math.floor(frac(h) * 6);
  const f = frac(h) * 6 - i;
  const p = v * (1 - s), q = v * (1 - f * s), t = v * (1 - (1 - f) * s);
  const [r, g, b] = [[v, t, p], [q, v, p], [p, v, t], [p, q, v], [t, p, v], [v, p, q]][i % 6];
  return (Math.round(r * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(b * 255);
}

// ------------------------------------------------------------------ gradients

const gradCache = new Map<string, FillGradient>();

/** Linear gradient in the shape's local bounding box (0..1), cached. */
export function grad(stops: Array<[number, number]>, x0 = 0, y0 = 0, x1 = 0, y1 = 1): FillGradient {
  const key = `${x0},${y0},${x1},${y1}|${stops.map((s) => s.join(':')).join('|')}`;
  let g = gradCache.get(key);
  if (!g) {
    g = new FillGradient({
      type: 'linear',
      start: { x: x0, y: y0 },
      end: { x: x1, y: y1 },
      colorStops: stops.map(([offset, color]) => ({ offset, color })),
      textureSpace: 'local',
    });
    gradCache.set(key, g);
  }
  return g;
}

/** Three-stop body gradient: light top, base, shaded belly. */
export function bodyGrad(top: number, base: number, bottom: number, mid = 0.45): FillGradient {
  return grad([
    [0, top],
    [mid, base],
    [1, bottom],
  ]);
}

// ------------------------------------------------------------------ textures

let softTex: Texture | null = null;
let glowTex: Texture | null = null;
let sparkTex: Texture | null = null;

function canvasTexture(size: number, paint: (c: CanvasRenderingContext2D, s: number) => void): Texture {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const c = cv.getContext('2d')!;
  paint(c, size);
  return Texture.from(cv);
}

/** Soft round blob, white, alpha falls off smoothly (contact shadows). */
export function softTexture(): Texture {
  if (!softTex) {
    softTex = canvasTexture(128, (c, s) => {
      const g = c.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.45, 'rgba(255,255,255,0.75)');
      g.addColorStop(0.75, 'rgba(255,255,255,0.25)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, s, s);
    });
  }
  return softTex;
}

/** Glow: hot centre, long tail (additive auras, electricity, highlights). */
export function glowTexture(): Texture {
  if (!glowTex) {
    glowTex = canvasTexture(128, (c, s) => {
      const g = c.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(0.18, 'rgba(255,255,255,0.7)');
      g.addColorStop(0.45, 'rgba(255,255,255,0.22)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, s, s);
    });
  }
  return glowTex;
}

/** Four-point twinkle star with a soft core. */
export function sparkTexture(): Texture {
  if (!sparkTex) {
    sparkTex = canvasTexture(64, (c, s) => {
      const h = s / 2;
      const g = c.createRadialGradient(h, h, 0, h, h, h * 0.5);
      g.addColorStop(0, 'rgba(255,255,255,1)');
      g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g;
      c.fillRect(0, 0, s, s);
      c.fillStyle = 'rgba(255,255,255,1)';
      c.beginPath();
      c.moveTo(h, 0);
      c.quadraticCurveTo(h + 3, h - 3, s, h);
      c.quadraticCurveTo(h + 3, h + 3, h, s);
      c.quadraticCurveTo(h - 3, h + 3, 0, h);
      c.quadraticCurveTo(h - 3, h - 3, h, 0);
      c.fill();
    });
  }
  return sparkTex;
}

// ------------------------------------------------------------------ shapes

/** Points of an ellipse as a flat array. */
export function ellipsePts(cx: number, cy: number, rx: number, ry: number, n = 28, warp?: (x: number, y: number, a: number) => [number, number]): number[] {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (TAU * i) / n;
    let x = cx + Math.cos(a) * rx;
    let y = cy + Math.sin(a) * ry;
    if (warp) [x, y] = warp(x, y, a);
    out.push(x, y);
  }
  return out;
}

/** Smooth closed curve through points (Catmull-Rom → quadratic midpoints). */
export function smoothClosed<T extends Path>(g: T, pts: number[]): T {
  const n = pts.length / 2;
  const mx = (i: number) => (pts[((i + n) % n) * 2] + pts[((i + 1 + n) % n) * 2]) / 2;
  const my = (i: number) => (pts[((i + n) % n) * 2 + 1] + pts[((i + 1 + n) % n) * 2 + 1]) / 2;
  g.moveTo(mx(-1), my(-1));
  for (let i = 0; i < n; i++) g.quadraticCurveTo(pts[i * 2], pts[i * 2 + 1], mx(i), my(i));
  g.closePath();
  return g;
}

/** Highlight arc along the top-left edge of an ellipse (rim/specular). */
export function arcStroke(g: Path, cx: number, cy: number, rx: number, ry: number, a0: number, a1: number, width: number, color: number, alpha: number): void {
  const n = 12;
  for (let i = 0; i <= n; i++) {
    const a = a0 + ((a1 - a0) * i) / n;
    const x = cx + Math.cos(a) * rx, y = cy + Math.sin(a) * ry;
    if (i === 0) g.moveTo(x, y);
    else g.lineTo(x, y);
  }
  g.stroke({ width, color, alpha, cap: 'round', join: 'round' });
}

/** Five-point (or n) star polygon with rounded tips via smoothing. */
export function starPts(rOut: number, rIn: number, points: number, rot: number, curl = 0): number[] {
  const out: number[] = [];
  for (let i = 0; i < points * 2; i++) {
    const tip = i % 2 === 0;
    const a = rot + (Math.PI * i) / points - Math.PI / 2 + (tip ? curl * 0.35 : 0);
    const r = tip ? rOut * (1 - curl * 0.22) : rIn;
    out.push(Math.cos(a) * r, Math.sin(a) * r);
  }
  return out;
}

/** Small 5-point star drawn into g (stunned stars, sparkles). */
export function drawStar(g: Path, cx: number, cy: number, r: number, color: number, outline: number): void {
  const pts: number[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / 5;
    const rr = i % 2 === 0 ? r : r * 0.48;
    pts.push(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
  }
  g.poly(pts).fill(color).stroke({ width: 1.4, color: outline, join: 'round' });
}

// ------------------------------------------------------------------ springs

/** 2-D squash spring (godot mover.gd punch/spring): sx/sy are scale offsets. */
export class Squash {
  x = 0;
  y = 0;
  vx = 0;
  vy = 0;
  tx = 0;
  ty = 0;
  punch(x: number, y: number): void {
    this.vx += x;
    this.vy += y;
  }
  step(dt: number, k = 420, d = 18): void {
    if (dt <= 0) return;
    const h = Math.min(dt, 1 / 30);
    this.vx += ((this.tx - this.x) * k - this.vx * d) * h;
    this.vy += ((this.ty - this.y) * k - this.vy * d) * h;
    this.x = clamp(this.x + this.vx * h, -0.45, 0.45);
    this.y = clamp(this.y + this.vy * h, -0.45, 0.45);
  }
  reset(): void {
    this.x = this.y = this.vx = this.vy = 0;
  }
}

/** Redraw a Graphics only when a quantised key changes. */
export class Dyn {
  key: string | number = NaN;
  constructor(readonly g: Graphics) {}
  draw(key: string | number, fn: (g: Graphics) => void): void {
    if (key === this.key) return;
    this.key = key;
    this.g.clear();
    fn(this.g);
  }
}

export const q = (x: number, steps = 24): number => Math.round(x * steps);

/**
 * Destroy a display tree node by node with no options, so Graphics free the
 * contexts they own but never the shared GraphicsContexts or textures.
 */
export function destroyTree(c: Container): void {
  for (const ch of [...c.children]) destroyTree(ch);
  c.destroy();
}
