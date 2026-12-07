/**
 * src/render/ui/sparks.ts — a tiny pooled particle system for screen-space ui
 * flourishes (multiplier up, EXTRA letters, GO!, bonus fanfare, new-best
 * confetti, title bubbles). World-space effects belong to fx; these live in
 * hud/overlay containers only.
 *
 * Owner: ui agent.
 */

import { Container, Graphics, GraphicsContext } from 'pixi.js';

export type SparkShape = 'star' | 'dot' | 'confetti' | 'ring' | 'bubble';

interface P {
  g: Graphics;
  x: number;
  y: number;
  vx: number;
  vy: number;
  life: number;
  max: number;
  spin: number;
  size: number;
  grav: number;
  drag: number;
  shape: SparkShape;
  wobble: number;
}

const contexts: Partial<Record<SparkShape, GraphicsContext>> = {};

function shapeContext(s: SparkShape): GraphicsContext {
  let c = contexts[s];
  if (c) return c;
  const g = new Graphics();
  if (s === 'star') {
    const pts: number[] = [];
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI * i) / 4;
      const r = i % 2 === 0 ? 10 : 2.6;
      pts.push(Math.cos(a) * r, Math.sin(a) * r);
    }
    g.poly(pts).fill({ color: 0xffffff });
    g.circle(0, 0, 3).fill({ color: 0xffffff });
  } else if (s === 'dot') {
    g.circle(0, 0, 6).fill({ color: 0xffffff, alpha: 0.35 });
    g.circle(0, 0, 3.5).fill({ color: 0xffffff });
  } else if (s === 'confetti') {
    g.roundRect(-5, -2.6, 10, 5.2, 1.5).fill({ color: 0xffffff });
  } else if (s === 'ring') {
    g.circle(0, 0, 10).stroke({ width: 2.5, color: 0xffffff });
  } else {
    g.circle(0, 0, 10).fill({ color: 0xffffff, alpha: 0.12 });
    g.circle(0, 0, 10).stroke({ width: 1.4, color: 0xffffff, alpha: 0.7 });
    g.moveTo(Math.cos(Math.PI * 1.1) * 6.5, Math.sin(Math.PI * 1.1) * 6.5)
      .arc(0, 0, 6.5, Math.PI * 1.1, Math.PI * 1.45)
      .stroke({ width: 1.8, color: 0xffffff, alpha: 0.9, cap: 'round' });
  }
  c = g.context;
  contexts[s] = c;
  return c;
}

export interface EmitOpts {
  count: number;
  color: number | number[];
  shape?: SparkShape;
  speed?: [number, number];
  /** Emission angle centre and spread (radians). Default full circle. */
  angle?: number;
  spread?: number;
  life?: [number, number];
  size?: [number, number];
  gravity?: number;
  drag?: number;
  /** Random start offset radius. */
  radius?: number;
}

export class Sparks {
  readonly root = new Container({ label: 'ui.sparks' });
  private live: P[] = [];
  private pool: Graphics[] = [];
  private seed = 12345;

  private rnd(): number {
    // Cosmetic only (render side), deterministic enough for screenshots.
    this.seed = (this.seed * 1103515245 + 12345) & 0x7fffffff;
    return this.seed / 0x7fffffff;
  }

  emit(x: number, y: number, o: EmitOpts): void {
    const shape = o.shape ?? 'star';
    const ctx = shapeContext(shape);
    const [s0, s1] = o.speed ?? [80, 260];
    const [l0, l1] = o.life ?? [0.5, 1.0];
    const [z0, z1] = o.size ?? [0.5, 1.1];
    const colors = Array.isArray(o.color) ? o.color : [o.color];
    for (let i = 0; i < o.count; i++) {
      let g = this.pool.pop();
      if (!g) g = new Graphics();
      g.context = ctx;
      g.tint = colors[Math.floor(this.rnd() * colors.length) % colors.length];
      const a = (o.angle ?? 0) + (o.spread === undefined ? this.rnd() * Math.PI * 2 : (this.rnd() - 0.5) * o.spread);
      const sp = s0 + (s1 - s0) * this.rnd();
      const rr = (o.radius ?? 0) * this.rnd();
      const ra = this.rnd() * Math.PI * 2;
      const max = l0 + (l1 - l0) * this.rnd();
      const p: P = {
        g,
        x: x + Math.cos(ra) * rr,
        y: y + Math.sin(ra) * rr,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        life: max,
        max,
        spin: (this.rnd() - 0.5) * (shape === 'confetti' ? 14 : 6),
        size: z0 + (z1 - z0) * this.rnd(),
        grav: o.gravity ?? 0,
        drag: o.drag ?? 2.2,
        shape,
        wobble: this.rnd() * 10,
      };
      g.rotation = this.rnd() * Math.PI;
      this.root.addChild(g);
      this.live.push(p);
    }
  }

  update(dt: number): void {
    for (let i = this.live.length - 1; i >= 0; i--) {
      const p = this.live[i];
      p.life -= dt;
      if (p.life <= 0) {
        p.g.removeFromParent();
        this.pool.push(p.g);
        this.live.splice(i, 1);
        continue;
      }
      const k = Math.exp(-p.drag * dt);
      p.vx *= k;
      p.vy = p.vy * k + p.grav * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.wobble += dt * 6;
      const t = p.life / p.max;
      const g = p.g;
      g.x = p.x + (p.shape === 'confetti' || p.shape === 'bubble' ? Math.sin(p.wobble) * 3 : 0);
      g.y = p.y;
      g.rotation += p.spin * dt;
      let sc = p.size;
      if (p.shape === 'ring') sc = p.size * (1 + (1 - t) * 2.5);
      else if (p.shape === 'star') sc = p.size * Math.sin(Math.min(1, (1 - t) * 4 + 0.15) * Math.PI * 0.5) * (0.4 + 0.6 * t);
      if (p.shape === 'confetti') g.scale.set(sc * Math.cos(p.wobble * 0.7), sc);
      else g.scale.set(sc);
      g.alpha = Math.min(1, t * 2.5);
    }
  }

  clear(): void {
    for (const p of this.live) {
      p.g.removeFromParent();
      this.pool.push(p.g);
    }
    this.live.length = 0;
  }

  get count(): number {
    return this.live.length;
  }
}
