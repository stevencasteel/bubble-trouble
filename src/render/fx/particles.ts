/**
 * src/render/fx/particles.ts — pooled particle system (owner: bubbles+fx).
 *
 * Two ParticleContainers share one procedural atlas: `normal` (smoke,
 * droplets, debris, mini bubbles) and `add` (sparks, glows, stars, light
 * rings) with additive blending. Everything is pooled and stepped with
 * ctx.time.worldDt (slows in hit-stop, stops when paused). Both the bubbles
 * and the fx module emit into the same instance via getParticles(ctx).
 */

import { Container, Particle, ParticleContainer, Rectangle, Texture, CanvasSource } from 'pixi.js';
import type { RenderContext } from '../context';

const ATLAS_RES = 3;

export type FrameName =
  | 'dot'
  | 'glow'
  | 'ring'
  | 'ringThick'
  | 'spark'
  | 'star'
  | 'shard'
  | 'smoke'
  | 'bubble'
  | 'chunk'
  | 'drop'
  | 'shell'
  | 'flare'
  | 'square'
  | 'puff'
  | 'puff2'
  | 'puff3';

interface FrameDef {
  x: number;
  y: number;
  w: number;
  h: number;
  draw(g: CanvasRenderingContext2D, w: number, h: number): void;
}

function radial(g: CanvasRenderingContext2D, r: number, stops: Array<[number, string]>): void {
  const grad = g.createRadialGradient(0, 0, 0, 0, 0, r);
  for (const [k, c] of stops) grad.addColorStop(k, c);
  g.fillStyle = grad;
  g.beginPath();
  g.arc(0, 0, r, 0, Math.PI * 2);
  g.fill();
}

const FRAMES: Record<FrameName, FrameDef> = {
  dot: { x: 0, y: 0, w: 16, h: 16, draw: (g) => radial(g, 7.6, [[0, '#fff'], [0.7, '#fff'], [1, 'rgba(255,255,255,0)']]) },
  glow: { x: 16, y: 0, w: 48, h: 48, draw: (g) => radial(g, 23.5, [[0, 'rgba(255,255,255,1)'], [0.25, 'rgba(255,255,255,0.55)'], [0.6, 'rgba(255,255,255,0.14)'], [1, 'rgba(255,255,255,0)']]) },
  ring: {
    x: 64, y: 0, w: 64, h: 64,
    draw: (g) => {
      g.strokeStyle = '#fff';
      g.lineWidth = 2.6;
      g.beginPath();
      g.arc(0, 0, 29.5, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = 'rgba(255,255,255,0.25)';
      g.lineWidth = 6;
      g.stroke();
    },
  },
  ringThick: {
    x: 128, y: 0, w: 64, h: 64,
    draw: (g) => {
      const grad = g.createRadialGradient(0, 0, 18, 0, 0, 31);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(0.55, 'rgba(255,255,255,0.9)');
      grad.addColorStop(0.75, 'rgba(255,255,255,1)');
      grad.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = grad;
      g.beginPath();
      g.arc(0, 0, 31, 0, Math.PI * 2);
      g.fill();
    },
  },
  spark: {
    x: 192, y: 0, w: 32, h: 8,
    draw: (g, w) => {
      const grad = g.createLinearGradient(-w / 2, 0, w / 2, 0);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(0.75, 'rgba(255,255,255,0.85)');
      grad.addColorStop(1, 'rgba(255,255,255,1)');
      g.fillStyle = grad;
      g.beginPath();
      g.moveTo(-w / 2, 0);
      g.quadraticCurveTo(w / 2 - 3, -2.6, w / 2 - 1, 0);
      g.quadraticCurveTo(w / 2 - 3, 2.6, -w / 2, 0);
      g.fill();
    },
  },
  star: {
    x: 224, y: 0, w: 32, h: 32,
    draw: (g) => {
      radial(g, 6, [[0, 'rgba(255,255,255,1)'], [1, 'rgba(255,255,255,0)']]);
      g.fillStyle = '#fff';
      for (let i = 0; i < 4; i++) {
        g.save();
        g.rotate((i * Math.PI) / 2);
        g.beginPath();
        g.moveTo(0, -15);
        g.quadraticCurveTo(1.2, -2, 0, 0);
        g.quadraticCurveTo(-1.2, -2, 0, -15);
        g.fill();
        g.restore();
      }
    },
  },
  shard: {
    x: 0, y: 64, w: 32, h: 32,
    draw: (g) => {
      g.strokeStyle = '#fff';
      g.lineWidth = 3;
      g.beginPath();
      g.arc(0, 10, 13, -Math.PI * 0.78, -Math.PI * 0.22);
      g.stroke();
    },
  },
  smoke: {
    x: 32, y: 64, w: 64, h: 64,
    draw: (g) => {
      for (let i = 0; i < 7; i++) {
        const a = (i / 7) * Math.PI * 2;
        g.save();
        g.translate(Math.cos(a) * 8, Math.sin(a) * 8);
        radial(g, 18, [[0, 'rgba(255,255,255,0.34)'], [1, 'rgba(255,255,255,0)']]);
        g.restore();
      }
      radial(g, 22, [[0, 'rgba(255,255,255,0.5)'], [1, 'rgba(255,255,255,0)']]);
    },
  },
  bubble: {
    x: 96, y: 64, w: 16, h: 16,
    draw: (g) => {
      g.fillStyle = 'rgba(200,240,255,0.18)';
      g.beginPath();
      g.arc(0, 0, 6.6, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = 'rgba(235,250,255,0.95)';
      g.lineWidth = 1.3;
      g.stroke();
      g.fillStyle = '#fff';
      g.beginPath();
      g.arc(-2.4, -2.4, 1.6, 0, Math.PI * 2);
      g.fill();
    },
  },
  chunk: {
    x: 112, y: 64, w: 16, h: 16,
    draw: (g) => {
      g.fillStyle = '#fff';
      g.beginPath();
      g.roundRect(-6, -3.6, 12, 7.2, 2);
      g.fill();
    },
  },
  drop: {
    x: 96, y: 80, w: 16, h: 16,
    draw: (g) => {
      g.fillStyle = '#fff';
      g.beginPath();
      g.moveTo(7, 0);
      g.quadraticCurveTo(0, -4.6, -5, 0);
      g.arc(-3, 0, 3.6, Math.PI * 0.5, Math.PI * 1.5, false);
      g.quadraticCurveTo(0, 4.6, 7, 0);
      g.fill();
    },
  },
  shell: {
    x: 112, y: 80, w: 16, h: 16,
    draw: (g) => {
      g.fillStyle = '#fff';
      g.strokeStyle = 'rgba(60,45,20,0.8)';
      g.lineWidth = 1.2;
      g.beginPath();
      g.moveTo(-6, -2);
      g.lineTo(-1, -6);
      g.lineTo(5, -3);
      g.lineTo(6, 3);
      g.lineTo(0, 5);
      g.lineTo(-5, 4);
      g.closePath();
      g.fill();
      g.stroke();
    },
  },
  flare: {
    x: 128, y: 64, w: 64, h: 64,
    draw: (g) => radial(g, 31, [[0, 'rgba(255,255,255,1)'], [0.12, 'rgba(255,255,255,0.9)'], [0.35, 'rgba(255,255,255,0.3)'], [1, 'rgba(255,255,255,0)']]),
  },
  square: { x: 192, y: 64, w: 8, h: 8, draw: (g) => { g.fillStyle = '#fff'; g.fillRect(-3, -3, 6, 6); } },
  // Cartoon puffs: crisp-edged, cel-shaded lumps lit from the upper left (tint
  // them: fireballs, smoke clouds). Three shapes so a cloud never looks like
  // a pile of identical discs.
  puff: { x: 202, y: 72, w: 48, h: 48, draw: (g) => celPuff(g, [[0, 0, 21.5]]) },
  puff2: { x: 0, y: 128, w: 48, h: 48, draw: (g) => celPuff(g, [[-6, -4, 14], [7, -6, 12.5], [4, 7, 14], [-8, 8, 10]]) },
  puff3: { x: 48, y: 128, w: 48, h: 48, draw: (g) => celPuff(g, [[-4, -8, 12.5], [8, -1, 14], [-7, 5, 13.5], [5, 11, 10]]) },
};

/** A union of circles, filled light with a darker cel-shaded crescent on the lower right of each lump. */
function celPuff(g: CanvasRenderingContext2D, lumps: Array<[number, number, number]>): void {
  g.fillStyle = '#ffffff';
  g.beginPath();
  for (const [x, y, r] of lumps) {
    g.moveTo(x + r, y);
    g.arc(x, y, r, 0, Math.PI * 2);
  }
  g.fill();
  g.globalCompositeOperation = 'source-atop';
  g.fillStyle = '#9a9a9a';
  g.fillRect(-24, -24, 48, 48);
  g.fillStyle = '#ffffff';
  for (const [x, y, r] of lumps) {
    g.beginPath();
    g.arc(x - r * 0.16, y - r * 0.2, r * 0.9, 0, Math.PI * 2);
    g.fill();
  }
  // A soft hot spot on the lit side of the biggest lump.
  const [bx, by, br] = lumps.reduce((a, b) => (b[2] > a[2] ? b : a));
  const grad = g.createRadialGradient(bx - br * 0.35, by - br * 0.4, 0, bx - br * 0.35, by - br * 0.4, br * 0.7);
  grad.addColorStop(0, 'rgba(255,255,255,1)');
  grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad;
  g.fillRect(-24, -24, 48, 48);
  g.globalCompositeOperation = 'source-over';
}

let atlasCache: Record<FrameName, Texture> | null = null;

export function particleFrames(): Record<FrameName, Texture> {
  if (atlasCache) return atlasCache;
  const W = 256;
  const H = 192;
  const canvas = document.createElement('canvas');
  canvas.width = W * ATLAS_RES;
  canvas.height = H * ATLAS_RES;
  const g = canvas.getContext('2d')!;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  for (const def of Object.values(FRAMES)) {
    g.save();
    g.setTransform(ATLAS_RES, 0, 0, ATLAS_RES, (def.x + def.w / 2) * ATLAS_RES, (def.y + def.h / 2) * ATLAS_RES);
    g.beginPath();
    g.rect(-def.w / 2, -def.h / 2, def.w, def.h);
    g.clip();
    def.draw(g, def.w, def.h);
    g.restore();
  }
  const source = new CanvasSource({ resource: canvas, resolution: ATLAS_RES, autoGenerateMipmaps: true, label: 'fx.atlas' });
  const out = {} as Record<FrameName, Texture>;
  for (const [name, def] of Object.entries(FRAMES) as Array<[FrameName, FrameDef]>) {
    // Inset half a texel so neighbours never bleed in.
    out[name] = new Texture({ source, frame: new Rectangle(def.x + 0.2, def.y + 0.2, def.w - 0.4, def.h - 0.4), label: `fx.${name}` });
  }
  atlasCache = out;
  return out;
}

// ------------------------------------------------------------------ particles

export interface PartOpts {
  frame: FrameName;
  x: number;
  y: number;
  vx?: number;
  vy?: number;
  /** Constant acceleration (px/s²). Negative ay = buoyant. */
  ax?: number;
  ay?: number;
  /** Velocity damping per second (v /= 1 + drag·dt). */
  drag?: number;
  life: number;
  delay?: number;
  /** Scale at birth and at death. */
  s0?: number;
  s1?: number;
  /**
   * Ease of the scale curve: 'lin', 'out' grows fast then settles (rings),
   * 'pop' swells from s0 to s1 in the first fifth of its life with a little
   * overshoot, then shrinks to nothing (cartoon fireballs and smoke puffs).
   */
  ease?: 'lin' | 'out' | 'pop';
  rot?: number;
  vr?: number;
  /** Rotate to face velocity and stretch by speed (sparks, drops). */
  align?: boolean;
  stretch?: number;
  color?: number;
  /** Optional colour at death: the tint blends color → color1 over the life (fire cooling to smoke). */
  color1?: number;
  /** Peak alpha. */
  alpha?: number;
  /** Alpha curve: 'fade' (1→0), 'late' (holds then fades), 'flash' (quadratic out), 'end' (opaque until the last 15%). */
  fade?: 'fade' | 'late' | 'flash' | 'end';
  /** Side-to-side wobble amplitude (px/s) for rising bubbles. */
  wobble?: number;
  add?: boolean;
}

interface Part {
  sp: Particle;
  x: number;
  y: number;
  vx: number;
  vy: number;
  ax: number;
  ay: number;
  drag: number;
  life: number;
  max: number;
  delay: number;
  s0: number;
  s1: number;
  ease: 0 | 1 | 2;
  rot: number;
  vr: number;
  align: boolean;
  stretch: number;
  bgr: number;
  /** End colour as BGR, or -1 for a constant tint. */
  bgr1: number;
  alpha: number;
  fade: 0 | 1 | 2 | 3;
  wobble: number;
  seed: number;
  baseW: number;
}

class Pool {
  readonly container: ParticleContainer;
  private active: Part[] = [];
  private free: Part[] = [];
  private count = -1;

  constructor(
    private readonly max: number,
    add: boolean,
    label: string,
  ) {
    this.container = new ParticleContainer({
      label,
      dynamicProperties: { position: true, rotation: true, vertex: true, color: true, uvs: true },
      texture: particleFrames().dot,
    });
    if (add) this.container.blendMode = 'add';
  }

  get size(): number {
    return this.active.length;
  }

  spawn(o: PartOpts, frames: Record<FrameName, Texture>): void {
    let p: Part | undefined;
    if (this.active.length >= this.max) {
      // Recycle the oldest.
      p = this.active.shift()!;
    } else p = this.free.pop();
    if (!p) {
      const sp = new Particle({ texture: frames[o.frame], anchorX: 0.5, anchorY: 0.5 });
      p = {
        sp, x: 0, y: 0, vx: 0, vy: 0, ax: 0, ay: 0, drag: 0, life: 0, max: 1, delay: 0, s0: 1, s1: 0, ease: 0,
        rot: 0, vr: 0, align: false, stretch: 0, bgr: 0xffffff, bgr1: -1, alpha: 1, fade: 0, wobble: 0, seed: 0, baseW: 1,
      };
    }
    const tex = frames[o.frame];
    p.sp.texture = tex;
    p.x = o.x;
    p.y = o.y;
    p.vx = o.vx ?? 0;
    p.vy = o.vy ?? 0;
    p.ax = o.ax ?? 0;
    p.ay = o.ay ?? 0;
    p.drag = o.drag ?? 0;
    p.life = p.max = Math.max(0.01, o.life);
    p.delay = o.delay ?? 0;
    p.s0 = o.s0 ?? 1;
    p.s1 = o.s1 ?? p.s0;
    p.ease = o.ease === 'out' ? 1 : o.ease === 'pop' ? 2 : 0;
    p.rot = o.rot ?? 0;
    p.vr = o.vr ?? 0;
    p.align = !!o.align;
    p.stretch = o.stretch ?? 0;
    const c = o.color ?? 0xffffff;
    p.bgr = ((c & 0xff) << 16) | (c & 0xff00) | ((c >> 16) & 0xff);
    const c1 = o.color1;
    p.bgr1 = c1 === undefined ? -1 : ((c1 & 0xff) << 16) | (c1 & 0xff00) | ((c1 >> 16) & 0xff);
    p.alpha = o.alpha ?? 1;
    p.fade = o.fade === 'late' ? 1 : o.fade === 'flash' ? 2 : o.fade === 'end' ? 3 : 0;
    p.wobble = o.wobble ?? 0;
    p.seed = Math.random() * 100;
    p.baseW = tex.frame.width;
    p.sp.color = 0;
    this.active.push(p);
  }

  step(dt: number, time: number): void {
    const list = this.active;
    let w = 0;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (p.delay > 0) {
        p.delay -= dt;
        p.sp.color = 0;
        list[w++] = p;
        continue;
      }
      p.life -= dt;
      if (p.life <= 0) {
        this.free.push(p);
        continue;
      }
      if (dt > 0) {
        p.vx += p.ax * dt;
        p.vy += p.ay * dt;
        if (p.drag) {
          const k = 1 / (1 + p.drag * dt);
          p.vx *= k;
          p.vy *= k;
        }
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        if (p.wobble) p.x += Math.sin(time * 4 + p.seed) * p.wobble * dt;
        p.rot += p.vr * dt;
      }
      const k = 1 - p.life / p.max;
      let s: number;
      if (p.ease === 2) {
        if (k < 0.2) {
          const u = k / 0.2;
          s = p.s0 + (p.s1 * 1.08 - p.s0) * (1 - (1 - u) ** 3);
        } else {
          const u = (k - 0.2) / 0.8;
          s = p.s1 * 1.08 * (1 - u * u);
        }
      } else {
        const e = p.ease === 1 ? 1 - (1 - k) ** 3 : k;
        s = p.s0 + (p.s1 - p.s0) * e;
      }
      let a: number;
      if (p.fade === 0) a = 1 - k;
      else if (p.fade === 1) a = k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4;
      else if (p.fade === 2) a = (1 - k) * (1 - k);
      else a = k < 0.85 ? 1 : 1 - (k - 0.85) / 0.15;
      // Quick fade-in avoids popping on.
      a *= Math.min(1, (p.max - p.life) * 30 + 0.25);
      const sp = p.sp;
      sp.x = p.x;
      sp.y = p.y;
      if (p.align) {
        const v = Math.hypot(p.vx, p.vy);
        sp.rotation = Math.atan2(p.vy, p.vx);
        sp.scaleX = s * (1 + v * p.stretch);
        sp.scaleY = s;
      } else {
        sp.rotation = p.rot;
        sp.scaleX = sp.scaleY = s;
      }
      let bgr = p.bgr;
      if (p.bgr1 >= 0) {
        const u = k * k * k;
        const b0 = p.bgr;
        const b1 = p.bgr1;
        const r = ((b0 & 0xff) + ((b1 & 0xff) - (b0 & 0xff)) * u) | 0;
        const g = (((b0 >> 8) & 0xff) + (((b1 >> 8) & 0xff) - ((b0 >> 8) & 0xff)) * u) | 0;
        const b = (((b0 >> 16) & 0xff) + (((b1 >> 16) & 0xff) - ((b0 >> 16) & 0xff)) * u) | 0;
        bgr = (b << 16) | (g << 8) | r;
      }
      sp.color = bgr + (((Math.max(0, Math.min(1, a * p.alpha)) * 255) | 0) << 24);
      list[w++] = p;
    }
    list.length = w;
    const children = this.container.particleChildren;
    if (children.length !== w || this.count !== w) {
      children.length = 0;
      for (let i = 0; i < w; i++) children.push(list[i].sp);
      this.count = w;
      this.container.update();
    } else {
      // Same count: refresh order cheaply (recycling may have reordered).
      for (let i = 0; i < w; i++) children[i] = list[i].sp;
    }
  }

  clear(): void {
    for (const p of this.active) this.free.push(p);
    this.active.length = 0;
    this.container.particleChildren.length = 0;
    this.count = 0;
    this.container.update();
  }
}

export class Particles {
  readonly root = new Container({ label: 'fx.particles' });
  readonly frames = particleFrames();
  private normal = new Pool(1400, false, 'fx.particles.normal');
  private add = new Pool(1400, true, 'fx.particles.add');
  private accum = new Map<string | number, number>();
  private lastFrame = -1;
  time = 0;

  constructor() {
    this.root.addChild(this.normal.container, this.add.container);
  }

  get count(): number {
    return this.normal.size + this.add.size;
  }

  /** The additive pool (sparks, flares, stars, light rings): the bloom source. */
  get glowContainer(): ParticleContainer {
    return this.add.container;
  }

  get glowCount(): number {
    return this.add.size;
  }

  emit(o: PartOpts): void {
    (o.add ? this.add : this.normal).spawn(o, this.frames);
  }

  /**
   * Frame-rate independent emission: call every frame with dt; returns how
   * many particles to emit now for `perSecond` (DESIGN fix 7).
   */
  rate(key: string | number, dt: number, perSecond: number): number {
    const v = (this.accum.get(key) ?? Math.random()) + dt * perSecond;
    const n = Math.floor(v);
    this.accum.set(key, v - n);
    return n;
  }

  forget(key: string | number): void {
    this.accum.delete(key);
  }

  step(dt: number, frame: number): void {
    if (frame === this.lastFrame) return;
    this.lastFrame = frame;
    this.time += dt;
    this.normal.step(dt, this.time);
    this.add.step(dt, this.time);
  }

  clear(): void {
    this.normal.clear();
    this.add.clear();
    this.accum.clear();
  }
}

const registry = new WeakMap<RenderContext, Particles>();

/** The shared particle system for this render context (created and attached to ctx.layers.fx on first use). */
export function getParticles(ctx: RenderContext): Particles {
  let p = registry.get(ctx);
  if (!p) {
    p = new Particles();
    registry.set(ctx, p);
    ctx.layers.fx.addChild(p.root);
  }
  return p;
}

// ------------------------------------------------------------------ helpers

export const rand = (a: number, b: number) => a + Math.random() * (b - a);
export const TAU = Math.PI * 2;
