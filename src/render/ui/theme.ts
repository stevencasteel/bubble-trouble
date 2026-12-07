/**
 * src/render/ui/theme.ts — the ui design system: colour palette, type scale,
 * easing curves and a Text factory that keeps every label crisp at any
 * window scale / device pixel ratio.
 *
 * Owner: ui agent.
 *
 * Rules used across every ui screen (keep them consistent):
 * - One family: Fredoka. Display/numbers 700, labels 600 + letter spacing,
 *   body 500.
 * - Type scale (logical px): display 120 · hero 84 · h1 60 · h2 40 · h3 28 ·
 *   num 30 · body 18 · small 14 · label 12.
 * - Bright text always carries the ink outline + soft drop shadow so it reads
 *   over any water colour.
 * - Motion: things enter with easeOutBack (≈0.35 s), leave with easeInCubic
 *   (≈0.22 s), idle with slow sines. Dynamic colours are applied with `tint`
 *   on white text (no re-rasterising per frame).
 */

import { FillGradient, Text, type TextStyleOptions } from 'pixi.js';
import type { RenderContext } from '../context';

export const FONT = 'Fredoka';

export const UI = {
  ink: 0x0d1b26,
  inkDeep: 0x03101a,
  navy: 0x0a2740,
  glassHi: 0x2a8aa3,
  glassLo: 0x072836,
  rim: 0x8fe3ee,
  rimSoft: 0x59bfd9,
  foam: 0xe9fbff,
  text: 0xf4fbfc,
  muted: 0x9fc6cf,
  label: 0x8cc7d3,
  gold: 0xffd166,
  goldDeep: 0xf2a33a,
  coral: 0xff8a65,
  clawd: 0xda7758,
  danger: 0xff5a47,
  good: 0x6ef0a8,
  cyan: 0x7fe6ff,
  power: 0xc58cff,
  white: 0xffffff,
} as const;

export const TYPE = {
  display: 120,
  hero: 84,
  h1: 60,
  h2: 40,
  h3: 28,
  num: 30,
  body: 18,
  small: 14,
  label: 12,
} as const;

/** Arena centre / bounds in stage px. */
export const ARENA = { x: 190, y: 30, w: 900, h: 660, cx: 640, cy: 360 } as const;

// ------------------------------------------------------------------ easing

export const clamp01 = (x: number): number => (x < 0 ? 0 : x > 1 ? 1 : x);
export const clamp = (x: number, a: number, b: number): number => (x < a ? a : x > b ? b : x);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const easeOutCubic = (x: number): number => 1 - Math.pow(1 - clamp01(x), 3);
export const easeInCubic = (x: number): number => Math.pow(clamp01(x), 3);
export const easeOutExpo = (x: number): number => (x >= 1 ? 1 : 1 - Math.pow(2, -10 * clamp01(x)));
export const easeInOutSine = (x: number): number => -(Math.cos(Math.PI * clamp01(x)) - 1) / 2;
export function easeOutBack(x: number, s = 1.9): number {
  const t = clamp01(x) - 1;
  return 1 + (s + 1) * t * t * t + s * t * t;
}
export function easeOutElastic(x: number): number {
  const t = clamp01(x);
  if (t === 0 || t === 1) return t;
  return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
}
/** Frame-rate independent exponential approach. */
export function damp(current: number, target: number, rate: number, dt: number): number {
  return lerp(target, current, Math.exp(-rate * dt));
}
/** 0→1→0 envelope with `fadeIn`/`fadeOut` seconds over `dur`. */
export function envelope(t: number, dur: number, fadeIn: number, fadeOut: number): number {
  if (t < 0 || t > dur) return 0;
  return Math.min(1, t / Math.max(1e-4, fadeIn), (dur - t) / Math.max(1e-4, fadeOut));
}

/** Damped spring (for bumps and pops with a natural overshoot). */
export class Spring {
  v = 0;
  constructor(
    public x: number,
    public target: number = x,
    public k = 260,
    public c = 16,
  ) {}
  step(dt: number): number {
    // Sub-step for stability at low frame rates.
    const n = Math.max(1, Math.ceil(dt / (1 / 120)));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += ((this.target - this.x) * this.k - this.v * this.c) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
  kick(v: number): void {
    this.v += v;
  }
  snap(x: number): void {
    this.x = this.target = x;
    this.v = 0;
  }
}

/** Mix two 0xRRGGBB colours. */
export function mix(a: number, b: number, t: number): number {
  const k = clamp01(t);
  const r = Math.round(lerp((a >> 16) & 255, (b >> 16) & 255, k));
  const g = Math.round(lerp((a >> 8) & 255, (b >> 8) & 255, k));
  const bl = Math.round(lerp(a & 255, b & 255, k));
  return (r << 16) | (g << 8) | bl;
}

export function rgba(c: number, a: number): string {
  return `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a})`;
}

/**
 * Shared gradients. Each FillGradient owns a canvas and a GPU texture, so
 * identical stop sets are built once and reused (they are local-space, so one
 * instance serves any shape). Never destroy a gradient returned by vgrad().
 */
const gradCache = new Map<string, FillGradient>();

/** Vertical linear gradient in local (0..1) space (memoised by its stops). */
export function vgrad(stops: Array<[number, number, number?]>): FillGradient {
  let key = '';
  for (const [o, c, a] of stops) key += `${o},${c},${a ?? 1};`;
  let g = gradCache.get(key);
  if (!g) {
    g = new FillGradient({
      type: 'linear',
      start: { x: 0, y: 0 },
      end: { x: 0, y: 1 },
      colorStops: stops.map(([offset, c, a]) => ({ offset, color: rgba(c, a ?? 1) })),
      textureSpace: 'local',
    });
    gradCache.set(key, g);
  }
  return g;
}

/** Number of distinct gradients built so far (debug / leak checks). */
export const gradientCount = (): number => gradCache.size;

export const fmt = (n: number): string => Math.floor(Math.max(0, n)).toLocaleString('en-US');

// ------------------------------------------------------------------ text

export interface TextOpts {
  size: number;
  weight?: '400' | '500' | '600' | '700';
  fill?: TextStyleOptions['fill'];
  /** Outline colour (null = none). Default ink. */
  stroke?: number | null;
  /** Outline width; default size × 0.16 (min 2). */
  strokeW?: number;
  /** Soft drop shadow (default true when outlined). */
  shadow?: boolean;
  align?: 'left' | 'center' | 'right';
  spacing?: number;
  wrap?: number;
  lineHeight?: number;
  anchor?: number | [number, number];
}

export function textStyle(o: TextOpts): TextStyleOptions {
  const stroke = o.stroke === undefined ? UI.ink : o.stroke;
  const sw = o.strokeW ?? Math.max(2, Math.round(o.size * 0.16));
  const shadow = o.shadow ?? stroke !== null;
  const style: TextStyleOptions = {
    fontFamily: FONT,
    fontSize: o.size,
    fontWeight: o.weight ?? '700',
    fill: o.fill ?? UI.white,
    align: o.align ?? 'center',
    letterSpacing: o.spacing ?? 0,
    padding: Math.ceil(o.size * 0.25) + 4,
  };
  if (stroke !== null) style.stroke = { color: stroke, width: sw, join: 'round' };
  if (shadow) {
    style.dropShadow = { color: UI.inkDeep, alpha: 0.55, blur: Math.max(2, o.size * 0.08), distance: Math.max(1.5, o.size * 0.06), angle: Math.PI / 2 };
  }
  if (o.wrap) {
    style.wordWrap = true;
    style.wordWrapWidth = o.wrap;
  }
  if (o.lineHeight) style.lineHeight = o.lineHeight;
  return style;
}

/**
 * Creates Text objects and keeps their resolution in sync with
 * ctx.view.textResolution (updated on 'resize', which also fires on DPR changes).
 */
export class TextKit {
  private readonly live = new Set<Text>();

  constructor(private readonly ctx: RenderContext) {
    ctx.appEvents.on('resize', () => {
      const r = this.res;
      for (const t of this.live) {
        if (t.destroyed) this.live.delete(t);
        else t.resolution = r;
      }
    });
  }

  get res(): number {
    return Math.max(1, this.ctx.view.textResolution);
  }

  make(text: string, o: TextOpts): Text {
    const t = new Text({ text, style: textStyle(o), resolution: this.res });
    const a = o.anchor ?? 0.5;
    if (typeof a === 'number') t.anchor.set(a);
    else t.anchor.set(a[0], a[1]);
    this.live.add(t);
    t.on('destroyed', () => this.live.delete(t));
    return t;
  }

  /** Small caps section label (muted, spaced, no outline). */
  label(text: string, size: number = TYPE.label, color: number = UI.label): Text {
    return this.make(text, { size, weight: '600', fill: color, stroke: null, shadow: false, spacing: 2 });
  }
}

/** Set text only when it changed (avoids re-rasterising). */
export function setText(t: Text, s: string): void {
  if (t.text !== s) t.text = s;
}
