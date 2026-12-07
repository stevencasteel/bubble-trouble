/**
 * src/render/ui/draw.ts — procedural ui drawing: sea-glass frames, inset
 * wells, pills, key caps, tiny Clawd and fish icons, the speaker glyph.
 * Everything is vector (crisp at any scale) and has no image dependency.
 *
 * Owner: ui agent.
 */

import { Container, Graphics, GraphicsContext, Texture } from 'pixi.js';
import type { EnemyKind } from '../../sim/types';
import { type TextKit, UI, rgba, vgrad } from './theme';

// ------------------------------------------------------------------ glass

export interface GlassOpts {
  /** Corner radius. */
  r?: number;
  /** Body opacity multiplier (default 1). */
  alpha?: number;
  /** Top / bottom body colours. */
  top?: number;
  bottom?: number;
  /** Rim colour. */
  rim?: number;
  /** Outer soft shadow. */
  shadow?: boolean;
  /** Frosted grain dots. */
  grain?: boolean;
  /** Seed for the grain pattern. */
  seed?: number;
}

/** Sea-glass slab: soft shadow, frosted gradient body, bevelled rim and glints. */
export function glass(g: Graphics, x: number, y: number, w: number, h: number, o: GlassOpts = {}): Graphics {
  const r = o.r ?? 18;
  const a = o.alpha ?? 1;
  const top = o.top ?? 0x1f7891;
  const bottom = o.bottom ?? 0x06212f;
  const rim = o.rim ?? UI.rim;
  if (o.shadow !== false) {
    for (let i = 1; i <= 7; i++) {
      const e = i * 1.8;
      g.roundRect(x - e, y - e + 5, w + e * 2, h + e * 2, r + e).fill({ color: 0x00060c, alpha: 0.045 * a });
    }
  }
  // Body: deep glass gradient.
  g.roundRect(x, y, w, h, r).fill(
    vgrad([
      [0, top, 0.86 * a],
      [0.42, mixHex(top, bottom, 0.55), 0.84 * a],
      [1, bottom, 0.9 * a],
    ]),
  );
  // Frosted sheen on the upper part.
  g.roundRect(x + 3, y + 3, w - 6, Math.min(h * 0.45, 140), Math.max(4, r - 3)).fill(
    vgrad([
      [0, 0xffffff, 0.13 * a],
      [1, 0xffffff, 0],
    ]),
  );
  // Diagonal light band (sea glass catches light at an angle).
  const bw = Math.min(w, h) * 0.22;
  g.poly([x + w * 0.58, y + 2, x + w * 0.58 + bw, y + 2, x + w * 0.2 + bw, y + Math.min(h, w * 1.1), x + w * 0.2, y + Math.min(h, w * 1.1)]).fill({
    color: 0xffffff,
    alpha: 0.025 * a,
  });
  if (o.grain !== false) {
    let s = (o.seed ?? 7) * 9301 + 49297;
    const rnd = () => {
      s = (s * 9301 + 49297) % 233280;
      return s / 233280;
    };
    const n = Math.floor((w * h) / 900);
    for (let i = 0; i < n; i++) {
      const px = x + 6 + rnd() * (w - 12);
      const py = y + 6 + rnd() * (h - 12);
      g.circle(px, py, 0.6 + rnd() * 1.1).fill({ color: 0xcff6ff, alpha: (0.025 + rnd() * 0.05) * a });
    }
  }
  // Rim: dark outer line, bright bevel, inner hairline.
  g.roundRect(x - 1, y - 1, w + 2, h + 2, r + 1).stroke({ width: 2, color: 0x021018, alpha: 0.65 * a });
  g.roundRect(x + 0.5, y + 0.5, w - 1, h - 1, r).stroke({ width: 2, color: rim, alpha: 0.55 * a });
  g.roundRect(x + 4, y + 4, w - 8, h - 8, Math.max(2, r - 4)).stroke({ width: 1, color: 0xffffff, alpha: 0.12 * a });
  // Bottom inner shade.
  g.roundRect(x + 4, y + h - 10, w - 8, 6, 3).fill({ color: 0x000a12, alpha: 0.18 * a });
  // Corner glints.
  arc(g, x + r, y + r, r - 4, Math.PI * 1.08, Math.PI * 1.42, 2.6, 0xffffff, 0.7 * a);
  arc(g, x + w - r, y + h - r, r - 4, Math.PI * 0.1, Math.PI * 0.32, 2, rim, 0.45 * a);
  g.circle(x + r * 0.55 + 6, y + r * 0.55 + 1, 1.6).fill({ color: 0xffffff, alpha: 0.8 * a });
  return g;
}

/** Inset well inside a glass slab (holds a readout). */
export function well(g: Graphics, x: number, y: number, w: number, h: number, r = 12, alpha = 1): Graphics {
  g.roundRect(x, y, w, h, r).fill(
    vgrad([
      [0, 0x010b12, 0.62 * alpha],
      [1, 0x031823, 0.45 * alpha],
    ]),
  );
  g.roundRect(x, y, w, h, r).stroke({ width: 1.5, color: 0x000508, alpha: 0.55 * alpha });
  // Light catches the lower lip of the inset.
  arcLine(g, x + r, y + h - 0.5, x + w - r, y + h - 0.5, 0x9fe8f5, 0.22 * alpha, 1.5);
  return g;
}

/** Rounded pill (chips, tags, button bodies). */
export function pill(g: Graphics, x: number, y: number, w: number, h: number, color: number, alpha = 1, rim: number | null = null): Graphics {
  const r = h / 2;
  g.roundRect(x, y, w, h, r).fill(
    vgrad([
      [0, mixHex(color, 0xffffff, 0.22), alpha],
      [1, mixHex(color, 0x000000, 0.25), alpha],
    ]),
  );
  g.roundRect(x + 3, y + 2, w - 6, h * 0.42, r * 0.8).fill({ color: 0xffffff, alpha: 0.18 * alpha });
  g.roundRect(x, y, w, h, r).stroke({ width: 2, color: rim ?? mixHex(color, 0x000000, 0.55), alpha: 0.9 * alpha });
  return g;
}

export function arc(g: Graphics, cx: number, cy: number, r: number, a0: number, a1: number, width: number, color: number, alpha: number): void {
  g.moveTo(cx + Math.cos(a0) * r, cy + Math.sin(a0) * r);
  g.arc(cx, cy, r, a0, a1);
  g.stroke({ width, color, alpha, cap: 'round' });
}

function arcLine(g: Graphics, x0: number, y0: number, x1: number, y1: number, color: number, alpha: number, width: number): void {
  g.moveTo(x0, y0).lineTo(x1, y1).stroke({ width, color, alpha, cap: 'round' });
}

export function mixHex(a: number, b: number, t: number): number {
  const r = Math.round(((a >> 16) & 255) + ((((b >> 16) & 255) - ((a >> 16) & 255)) * t));
  const gg = Math.round(((a >> 8) & 255) + ((((b >> 8) & 255) - ((a >> 8) & 255)) * t));
  const bb = Math.round((a & 255) + (((b & 255) - (a & 255)) * t));
  return (r << 16) | (gg << 8) | bb;
}

// ------------------------------------------------------------------ key caps

/** A keyboard key cap with its label; origin at the cap centre. */
export function keycap(kit: TextKit, label: string, opts: { w?: number; h?: number; size?: number } = {}): Container {
  const h = opts.h ?? 26;
  const size = opts.size ?? 13;
  const w = opts.w ?? Math.max(h, label.length * size * 0.62 + 14);
  const c = new Container();
  const g = new Graphics();
  g.roundRect(-w / 2, -h / 2 + 3, w, h, 7).fill({ color: 0x04121b, alpha: 0.85 });
  g.roundRect(-w / 2, -h / 2, w, h, 7).fill(
    vgrad([
      [0, 0xeaf9fc, 1],
      [1, 0xb7d9e2, 1],
    ]),
  );
  g.roundRect(-w / 2, -h / 2, w, h, 7).stroke({ width: 1.5, color: 0x0b2a38, alpha: 0.9 });
  g.roundRect(-w / 2 + 3, -h / 2 + 2, w - 6, h * 0.35, 4).fill({ color: 0xffffff, alpha: 0.55 });
  c.addChild(g);
  const t = kit.make(label, { size, weight: '700', fill: UI.navy, stroke: null, shadow: false });
  t.y = -0.5;
  c.addChild(t);
  return c;
}

/** Arrow glyph for a key cap (dir: 0 up, 1 right, 2 down, 3 left). */
export function arrowCap(dir: number, h = 26): Container {
  const c = new Container();
  const w = h;
  const g = new Graphics();
  g.roundRect(-w / 2, -h / 2 + 3, w, h, 7).fill({ color: 0x04121b, alpha: 0.85 });
  g.roundRect(-w / 2, -h / 2, w, h, 7).fill(
    vgrad([
      [0, 0xeaf9fc, 1],
      [1, 0xb7d9e2, 1],
    ]),
  );
  g.roundRect(-w / 2, -h / 2, w, h, 7).stroke({ width: 1.5, color: 0x0b2a38, alpha: 0.9 });
  g.roundRect(-w / 2 + 3, -h / 2 + 2, w - 6, h * 0.35, 4).fill({ color: 0xffffff, alpha: 0.55 });
  const a = new Graphics();
  const s = h * 0.2;
  a.poly([0, -s * 1.1, s * 1.05, s * 0.55, -s * 1.05, s * 0.55]).fill({ color: UI.navy });
  a.rotation = (dir * Math.PI) / 2;
  c.addChild(g, a);
  return c;
}

// ------------------------------------------------------------------ touch hints

/** Touch hint glyphs (same visual weight as a key cap), origin at the centre, ~h tall. */
export function touchIcon(kind: 'pad' | 'push' | 'pause' | 'tap', h = 26): Container {
  const c = new Container();
  const g = new Graphics();
  const r = h / 2;
  if (kind === 'pad') {
    const t = h * 0.36;
    const cross = (dy: number, color: number | ReturnType<typeof vgrad>, alpha = 1) => {
      g.roundRect(-t / 2, -r + dy, t, h, 4).fill(typeof color === 'number' ? { color, alpha } : color);
      g.roundRect(-r, -t / 2 + dy, h, t, 4).fill(typeof color === 'number' ? { color, alpha } : color);
    };
    cross(3, 0x04121b, 0.85);
    cross(0, vgrad([[0, 0xeaf9fc], [1, 0xb7d9e2]]));
    g.roundRect(-t / 2, -r, t, h, 4).stroke({ width: 1.5, color: 0x0b2a38, alpha: 0.9 });
    g.roundRect(-r, -t / 2, h, t, 4).stroke({ width: 1.5, color: 0x0b2a38, alpha: 0.9 });
    g.roundRect(-t / 2 + 1, -t / 2 + 1, t - 2, t - 2, 2).fill(vgrad([[0, 0xeaf9fc], [1, 0xc8e6ee]]));
    const s = h * 0.1;
    for (let d = 0; d < 4; d++) {
      const a = (d * Math.PI) / 2;
      const cx = Math.sin(a) * r * 0.68;
      const cy = -Math.cos(a) * r * 0.68;
      const pts = [0, -s, s, s * 0.6, -s, s * 0.6];
      const out: number[] = [];
      for (let i = 0; i < pts.length; i += 2) {
        out.push(cx + pts[i] * Math.cos(a) - pts[i + 1] * Math.sin(a), cy + pts[i] * Math.sin(a) + pts[i + 1] * Math.cos(a));
      }
      g.poly(out).fill({ color: UI.navy });
    }
  } else if (kind === 'push') {
    g.circle(0, 3, r).fill({ color: 0x04121b, alpha: 0.85 });
    g.circle(0, 0, r).fill(vgrad([[0, 0xffc49a], [1, 0xe86a3c]]));
    g.circle(0, 0, r).stroke({ width: 1.5, color: 0x4a1a0e, alpha: 0.9 });
    g.ellipse(0, -r * 0.45, r * 0.6, r * 0.28).fill({ color: 0xffffff, alpha: 0.45 });
    g.circle(0, r * 0.1, r * 0.32).stroke({ width: 2, color: 0xffffff, alpha: 0.9 });
  } else if (kind === 'pause') {
    g.circle(0, 3, r).fill({ color: 0x04121b, alpha: 0.85 });
    g.circle(0, 0, r).fill(vgrad([[0, 0xeaf9fc], [1, 0xb7d9e2]]));
    g.circle(0, 0, r).stroke({ width: 1.5, color: 0x0b2a38, alpha: 0.9 });
    g.roundRect(-r * 0.36, -r * 0.42, r * 0.24, r * 0.84, 1.5).fill({ color: UI.navy });
    g.roundRect(r * 0.12, -r * 0.42, r * 0.24, r * 0.84, 1.5).fill({ color: UI.navy });
  } else {
    // A fingertip tap: dot with two ripples.
    g.circle(0, 0, r * 0.32).fill({ color: 0xeaf9fc }).stroke({ width: 1.5, color: 0x0b2a38 });
    g.circle(0, 0, r * 0.62).stroke({ width: 2, color: 0xeaf9fc, alpha: 0.75 });
    g.circle(0, 0, r * 0.95).stroke({ width: 1.5, color: 0xeaf9fc, alpha: 0.4 });
  }
  c.addChild(g);
  return c;
}

// ------------------------------------------------------------------ Clawd

const CW = 3.4;
const RH = 6.4;
const BODY = { x: -20.4, y: -16, w: 40.8, h: 25.6 };
const CLAWD_OUT = 0x5a2414;

/** Clawd facing the viewer, ~55×32 px, origin at the body centre. `look` shifts the eyes. */
export function drawClawd(g: Graphics, opts: { look?: number; blink?: boolean; legs?: number } = {}): Graphics {
  const look = opts.look ?? 0;
  const legs = opts.legs ?? 0;
  const cols = [1, 3, 8, 10];
  for (let i = 0; i < 4; i++) {
    const dy = i % 2 === 0 ? -Math.abs(Math.sin(legs)) * 2.5 : -Math.abs(Math.cos(legs)) * 2.5;
    g.roundRect(BODY.x + cols[i] * CW, 4 + dy, CW, 12, 1.5).fill({ color: 0xbd5a3b }).stroke({ width: 2, color: CLAWD_OUT });
  }
  const armGrad = vgrad([
    [0, 0xda7758],
    [1, 0xbd5a3b],
  ]);
  g.roundRect(BODY.x - 2 * CW, -3.4, 2 * CW + 3, RH + 0.4, 3).fill(armGrad).stroke({ width: 2.2, color: CLAWD_OUT });
  g.roundRect(BODY.x + BODY.w - 3, -3.4, 2 * CW + 3, RH + 0.4, 3).fill(armGrad).stroke({ width: 2.2, color: CLAWD_OUT });
  g.roundRect(BODY.x, BODY.y, BODY.w, BODY.h, 4.5)
    .fill(
      vgrad([
        [0, 0xf0977a],
        [0.5, 0xda7758],
        [1, 0xbd5a3b],
      ]),
    )
    .stroke({ width: 2.4, color: CLAWD_OUT });
  g.roundRect(BODY.x + 3.5, BODY.y + 2.2, BODY.w - 7, 2.8, 1.4).fill({ color: 0xffe0cc, alpha: 0.5 });
  for (const ex of [BODY.x + 2 * CW, BODY.x + 9 * CW]) {
    const h = opts.blink ? 1.4 : RH;
    const y = BODY.y + RH + (RH - h) / 2;
    g.roundRect(ex + look * 1.7, y, CW, h, 1.2).fill({ color: 0x1c0f0b });
    if (!opts.blink) g.rect(ex + look * 1.7 + 0.5, y + 0.7, 1.3, 1.7).fill({ color: 0xffffff, alpha: 0.85 });
  }
  return g;
}

let clawdCtx: GraphicsContext | null = null;
/** Shared context for many small Clawds. */
export function clawdContext(): GraphicsContext {
  if (!clawdCtx) {
    const g = new Graphics();
    drawClawd(g);
    clawdCtx = g.context;
  }
  return clawdCtx;
}

// ------------------------------------------------------------------ fish

function eye(g: Graphics, x: number, y: number, r: number, lid = 0, lidColor = 0x74c9b9): void {
  g.circle(x, y, r + 1.2).fill({ color: UI.ink });
  g.circle(x, y, r).fill({ color: 0xfafdff });
  g.circle(x + r * 0.38, y, r * 0.52).fill({ color: 0x101820 });
  g.circle(x + r * 0.2, y - r * 0.22, r * 0.17).fill({ color: 0xffffff });
  if (lid > 0) {
    // Upper lid: a chord-closed cap covering the top `lid` fraction.
    const rr = r + 0.6;
    const cut = y - rr + 2 * rr * lid;
    const k = Math.max(-0.999, Math.min(0.999, (cut - y) / rr));
    const a0 = Math.PI - Math.asin(k);
    const a1 = Math.PI * 2 + Math.asin(k);
    const pts: number[] = [];
    for (let i = 0; i <= 10; i++) {
      const a = a0 + ((a1 - a0) * i) / 10;
      pts.push(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    }
    g.poly(pts).fill({ color: lidColor });
    g.moveTo(pts[0], pts[1]).lineTo(pts[20], pts[21]).stroke({ width: 1.6, color: UI.ink });
  }
}

const OUT = 2.4;

function piranha(g: Graphics): void {
  const ink = UI.ink;
  g.poly([-14, 0, -29, -13, -24, 0, -29, 13]).fill({ color: 0x3a8077 }).stroke({ width: OUT, color: ink, join: 'round' });
  g.poly([-9, -12, -2, -23, 7, -12]).fill({ color: 0x3a8077 }).stroke({ width: OUT, color: ink, join: 'round' });
  g.ellipse(0, 0, 19, 15.5)
    .fill(
      vgrad([
        [0, 0x8fded0],
        [0.55, 0x4f9a8f],
        [1, 0xff8a5c],
      ]),
    )
    .stroke({ width: OUT, color: ink });
  for (let i = 0; i < 3; i++) {
    const cx = -10 + i * 6;
    g.moveTo(cx + Math.cos(-0.9) * 5, -1 + Math.sin(-0.9) * 5)
      .arc(cx, -1, 5, -0.9, 0.9)
      .stroke({ width: 1.6, color: 0xffffff, alpha: 0.25 });
  }
  g.poly([-4, 5, -12, 13, 1, 9]).fill({ color: 0x3a8077 }).stroke({ width: 1.8, color: ink, join: 'round' });
  g.poly([8, 3, 22, -1, 23.5, 6, 11, 12]).fill({ color: 0xef5a3c }).stroke({ width: OUT, color: ink, join: 'round' });
  for (let i = 0; i < 4; i++) {
    const x = 11.5 + i * 2.9;
    g.poly([x, 2.8 - i * 0.6, x + 1.45, -2 - i * 0.6, x + 2.9, 2.5 - i * 0.6]).fill({ color: 0xffffff }).stroke({ width: 1.1, color: ink, join: 'round' });
  }
  eye(g, 7, -5, 5.6, 0.42, 0x74c9b9);
}

function eel(g: Graphics): void {
  const ink = UI.ink;
  const n = 14;
  const spine: Array<[number, number]> = [];
  for (let i = 0; i < n; i++) {
    const s = i / (n - 1);
    spine.push([-31 + 40 * s, Math.sin(0.8 - s * 3.6) * 6.5 * (1 - s * 0.6)]);
  }
  const left: number[] = [];
  const right: number[] = [];
  for (let i = 0; i < n; i++) {
    const s = i / (n - 1);
    const a = spine[Math.max(i - 1, 0)];
    const b = spine[Math.min(i + 1, n - 1)];
    const tx = b[0] - a[0];
    const ty = b[1] - a[1];
    const l = Math.hypot(tx, ty) || 1;
    const nx = -ty / l;
    const ny = tx / l;
    const w = 2 + 6.6 * smooth(0, 0.55, s);
    left.push(spine[i][0] + nx * w, spine[i][1] + ny * w);
    right.push(spine[i][0] - nx * w, spine[i][1] - ny * w);
  }
  const body = left.slice();
  for (let i = n - 1; i >= 0; i--) body.push(right[i * 2], right[i * 2 + 1]);
  g.poly(body)
    .fill(
      vgrad([
        [0, 0xb89bf7],
        [1, 0x5a389f],
      ]),
    )
    .stroke({ width: OUT, color: ink, join: 'round' });
  const [hx0, hy0] = spine[n - 1];
  const hx = hx0 + 6;
  const hy = hy0;
  g.poly([hx - 6, hy - 8, hx - 1, hy - 15, hx + 3, hy - 8]).fill({ color: 0x7e5cd0 }).stroke({ width: 1.8, color: ink, join: 'round' });
  g.ellipse(hx, hy, 12.5, 10)
    .fill(
      vgrad([
        [0, 0xc6b0f8],
        [1, 0x6a47b6],
      ]),
    )
    .stroke({ width: OUT, color: ink });
  g.moveTo(hx + 3, hy + 4).lineTo(hx + 8, hy + 5).lineTo(hx + 11.5, hy + 2.5).stroke({ width: 1.8, color: ink, cap: 'round', join: 'round' });
  eye(g, hx + 3.5, hy - 2.5, 4);
  g.moveTo(hx - 1, hy - 8).lineTo(hx + 7, hy - 6).stroke({ width: 2.2, color: ink, cap: 'round' });
  // Electric accents.
  const zap = (x: number, y: number, s: number) =>
    g
      .moveTo(x, y)
      .lineTo(x + 3 * s, y - 4 * s)
      .lineTo(x + 1 * s, y - 4.5 * s)
      .lineTo(x + 4 * s, y - 9 * s)
      .stroke({ width: 2, color: 0xffe04f, cap: 'round', join: 'round' });
  zap(-24, -6, 1);
  zap(-8, 12, -1);
}

function shark(g: Graphics): void {
  const ink = UI.ink;
  const dark = 0x4d6f8f;
  g.poly([-17, -3, -32, -16, -26, 0, -32, 14, -17, 3]).fill({ color: dark }).stroke({ width: OUT, color: ink, join: 'round' });
  g.poly([-7, -9, -2, -26, 9, -9]).fill({ color: dark }).stroke({ width: OUT, color: ink, join: 'round' });
  const pts: number[] = [];
  for (let i = 0; i < 30; i++) {
    const a = (Math.PI * 2 * i) / 30;
    const x = Math.cos(a) * 23;
    let y = Math.sin(a) * 12.5;
    if (x > 0) y *= 1 - (x / 23) * 0.32;
    pts.push(x + 1, y);
  }
  g.poly(pts)
    .fill(
      vgrad([
        [0, 0x8fb0cf],
        [0.55, 0x6f8fae],
        [1, 0xeef4f7],
      ]),
    )
    .stroke({ width: OUT, color: ink, join: 'round' });
  for (let i = 0; i < 3; i++) {
    const cx = 2 + i * 3.4;
    g.moveTo(cx + Math.cos(-1.1) * 5, Math.sin(-1.1) * 5)
      .arc(cx, 0, 5, -1.1, 1.1)
      .stroke({ width: 1.4, color: 0x203040, alpha: 0.5 });
  }
  g.poly([-2, 6, -11, 17, 5, 9]).fill({ color: dark }).stroke({ width: 1.8, color: ink, join: 'round' });
  g.moveTo(9, 5).lineTo(15, 7.5).lineTo(22, 4).stroke({ width: 2, color: ink, cap: 'round', join: 'round' });
  for (let i = 0; i < 3; i++) {
    const x = 11 + i * 3.4;
    g.poly([x, 5.5 + i * 0.5, x + 1.5, 9 + i * 0.3, x + 3, 6 + i * 0.6]).fill({ color: 0xffffff }).stroke({ width: 1, color: ink, join: 'round' });
  }
  g.circle(13, -4, 3.4).fill({ color: ink });
  g.circle(13.8, -4, 2).fill({ color: 0x0b0f14 });
  g.circle(12.4, -5, 0.9).fill({ color: 0xffffff });
  g.moveTo(8, -9.5).lineTo(17, -6.5).stroke({ width: 2.4, color: ink, cap: 'round' });
}

function star(g: Graphics): void {
  const ink = UI.ink;
  const pts: number[] = [];
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / 5;
    const r = i % 2 === 0 ? 24 : 11.5;
    pts.push(Math.cos(a) * r, Math.sin(a) * r);
  }
  g.poly(pts)
    .fill(
      vgrad([
        [0, 0xffb3c8],
        [0.5, 0xff6b8f],
        [1, 0xd63a66],
      ]),
    )
    .stroke({ width: OUT, color: ink, join: 'round' });
  for (let i = 0; i < 5; i++) {
    const a = (Math.PI * 2 * i) / 5 - Math.PI / 2;
    g.circle(Math.cos(a) * 15.5, Math.sin(a) * 15.5, 1.9).fill({ color: 0xffdbe5, alpha: 0.85 });
    g.circle(Math.cos(a) * 19.5, Math.sin(a) * 19.5, 1.2).fill({ color: 0xffdbe5, alpha: 0.65 });
  }
  for (const s of [-1, 1]) {
    const cx = 5 * s;
    g.circle(cx, -3, 4.4).fill({ color: ink });
    g.circle(cx, -3, 3.4).fill({ color: 0xffffff });
    g.circle(cx + 1.2, -3, 1.8).fill({ color: 0x12070b });
    g.moveTo(9.5 * s, -9).lineTo(2 * s, -6.2).stroke({ width: 2.3, color: ink, cap: 'round' });
  }
  g.poly([-6, 2.5, 6, 2.5, 3, 7.5, -3, 7.5]).fill({ color: 0x3b0b18 }).stroke({ width: 1.6, color: ink, join: 'round' });
  g.poly([-4, 2.8, -3, 5.2, -2, 2.8]).fill({ color: 0xffffff });
  g.poly([2, 2.8, 3, 5.2, 4, 2.8]).fill({ color: 0xffffff });
}

function smooth(e0: number, e1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

const fishCtx = new Map<EnemyKind, GraphicsContext>();

/** Shared vector context for a fish icon (facing right, ~60 px wide, origin at its centre). */
export function fishContext(kind: EnemyKind): GraphicsContext {
  let c = fishCtx.get(kind);
  if (!c) {
    const g = new Graphics();
    if (kind === 'gnasher') piranha(g);
    else if (kind === 'voltz') eel(g);
    else if (kind === 'spitz') shark(g);
    else star(g);
    c = g.context;
    fishCtx.set(kind, c);
  }
  return c;
}

/** Egg icon (for fish still in their eggs). */
export function drawEgg(g: Graphics, color: number): Graphics {
  g.ellipse(0, 1, 12, 14.5)
    .fill(
      vgrad([
        [0, 0xfffbea],
        [1, 0xe6dcbc],
      ]),
    )
    .stroke({ width: 2, color: UI.ink });
  g.circle(-4, -3, 2.6).fill({ color, alpha: 0.9 });
  g.circle(4, 4, 2.2).fill({ color, alpha: 0.9 });
  g.circle(3, -6, 1.6).fill({ color, alpha: 0.9 });
  g.ellipse(-4, -6, 3, 4).fill({ color: 0xffffff, alpha: 0.7 });
  return g;
}

/** Speaker glyph (on or muted), ~26 px. */
export function drawSpeaker(g: Graphics, muted: boolean, color: number = UI.foam): Graphics {
  g.clear();
  g.poly([-11, -4, -6, -4, 1, -10, 1, 10, -6, 4, -11, 4]).fill({ color }).stroke({ width: 1.5, color, join: 'round' });
  if (muted) {
    g.moveTo(5, -5).lineTo(13, 5).stroke({ width: 2.6, color: UI.danger, cap: 'round' });
    g.moveTo(13, -5).lineTo(5, 5).stroke({ width: 2.6, color: UI.danger, cap: 'round' });
  } else {
    arc(g, 1, 0, 6, -0.8, 0.8, 2.4, color, 1);
    arc(g, 1, 0, 11, -0.85, 0.85, 2.4, color, 0.8);
  }
  return g;
}

/** Glossy bubble disc (title decorations, letters). */
export function bubble(g: Graphics, x: number, y: number, r: number, tint = 0xbff4ff, alpha = 1): Graphics {
  g.circle(x, y, r).fill({ color: tint, alpha: 0.12 * alpha });
  g.circle(x, y, r).stroke({ width: Math.max(1, r * 0.08), color: tint, alpha: 0.55 * alpha });
  arc(g, x, y, r * 0.72, Math.PI * 1.08, Math.PI * 1.45, Math.max(1, r * 0.12), 0xffffff, 0.75 * alpha);
  g.circle(x + r * 0.35, y + r * 0.42, r * 0.08).fill({ color: 0xffffff, alpha: 0.5 * alpha });
  return g;
}

export { rgba };

let bandTex: Texture | null = null;
/**
 * White soft band (alpha fades to 0 at all four edges, smooth in both axes),
 * generated once on a 2D canvas. Tint it and stretch it for banner ribbons.
 */
export function softBandTexture(): Texture {
  if (bandTex) return bandTex;
  const w = 512;
  const h = 128;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const v = g.createLinearGradient(0, 0, 0, h);
  v.addColorStop(0, 'rgba(255,255,255,0)');
  v.addColorStop(0.22, 'rgba(255,255,255,1)');
  v.addColorStop(0.78, 'rgba(255,255,255,1)');
  v.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = v;
  g.fillRect(0, 0, w, h);
  g.globalCompositeOperation = 'destination-in';
  const hz = g.createLinearGradient(0, 0, w, 0);
  hz.addColorStop(0, 'rgba(255,255,255,0)');
  hz.addColorStop(0.18, 'rgba(255,255,255,1)');
  hz.addColorStop(0.82, 'rgba(255,255,255,1)');
  hz.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = hz;
  g.fillRect(0, 0, w, h);
  bandTex = Texture.from(c);
  return bandTex;
}

let discTex: Texture | null = null;
/**
 * White radial soft disc (opaque centre easing to transparent at the rim),
 * generated once. Tint and stretch it for vignettes behind text blocks.
 */
export function softDiscTexture(): Texture {
  if (discTex) return discTex;
  const s = 256;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  for (let i = 0; i <= 10; i++) {
    const t = i / 10;
    // Smooth falloff (no visible edge): (1 - t²)².
    const a = Math.pow(1 - t * t, 2);
    r.addColorStop(t, `rgba(255,255,255,${a.toFixed(3)})`);
  }
  g.fillStyle = r;
  g.fillRect(0, 0, s, s);
  discTex = Texture.from(c);
  return discTex;
}
