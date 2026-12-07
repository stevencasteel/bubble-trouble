/**
 * src/render/actors/shell.ts — the soap-bubble shell drawn around a captured
 * or trapped fish and around Clawd when a Spitz trap catches him.
 *
 * back  : the bubble's tinted interior + denser rim (drawn behind the actor)
 * front : gloss, iridescent film arcs, rim line, timer ring (in front)
 *
 * Geometry is built once per variant in shared GraphicsContexts; animation
 * is wobble (opposed x/y scale), slow film rotation and alpha.
 */

import { Container, FillGradient, Graphics, GraphicsContext, Sprite } from 'pixi.js';
import { TAU, glowTexture } from './paint';

export type ShellVariant = 'capture' | 'trap';

export const SHELL_R = 29;

interface ShellLook {
  tint: string;
  rim: number;
  film: number[];
}

const LOOKS: Record<ShellVariant, ShellLook> = {
  capture: { tint: '200,240,255', rim: 0x0f4a5e, film: [0xff8fd8, 0x8ff0ff, 0xffe58f] },
  trap: { tint: '170,245,255', rim: 0x0a5a6e, film: [0x9ffcff, 0xd6a8ff, 0x9ffcff] },
};

const backCtx = new Map<ShellVariant, GraphicsContext>();
const frontCtx = new Map<ShellVariant, GraphicsContext>();
const filmCtx = new Map<ShellVariant, GraphicsContext>();

function build(v: ShellVariant): void {
  if (backCtx.has(v)) return;
  const L = LOOKS[v];
  const r = SHELL_R;
  const inner = new FillGradient({
    type: 'radial',
    center: { x: 0.5, y: 0.5 },
    innerRadius: 0,
    outerCenter: { x: 0.5, y: 0.5 },
    outerRadius: 0.5,
    colorStops: [
      { offset: 0, color: `rgba(${L.tint},0.05)` },
      { offset: 0.62, color: `rgba(${L.tint},0.12)` },
      { offset: 0.88, color: `rgba(${L.tint},0.3)` },
      { offset: 1, color: `rgba(${L.tint},0.55)` },
    ],
    textureSpace: 'local',
  });
  backCtx.set(v, new GraphicsContext().circle(0, 0, r).fill(inner));

  const f = new GraphicsContext();
  // Rim.
  f.circle(0, 0, r).stroke({ width: 2.2, color: L.rim, alpha: 0.75 });
  f.circle(0, 0, r - 1.6).stroke({ width: 1.2, color: 0xffffff, alpha: 0.35 });
  // Big gloss on the upper left.
  arcAt(f, r - 5, Math.PI * 1.08, Math.PI * 1.42).stroke({ width: 4.2, color: 0xffffff, alpha: 0.85, cap: 'round' });
  arcAt(f, r - 5, Math.PI * 1.5, Math.PI * 1.56).stroke({ width: 4.2, color: 0xffffff, alpha: 0.7, cap: 'round' });
  f.ellipse(-r * 0.42, -r * 0.42, 4.6, 2.8).fill({ color: 0xffffff, alpha: 0.55 });
  // Small catch light lower right.
  f.circle(r * 0.5, r * 0.46, 2.2).fill({ color: 0xffffff, alpha: 0.7 });
  arcAt(f, r - 4, Math.PI * 0.12, Math.PI * 0.32).stroke({ width: 2, color: 0xffffff, alpha: 0.35, cap: 'round' });
  frontCtx.set(v, f);

  const film = new GraphicsContext();
  L.film.forEach((c, i) => {
    const a0 = (i / L.film.length) * TAU + 0.4;
    arcAt(film, r - 2.6, a0, a0 + 1.25).stroke({ width: 3, color: c, alpha: 0.3, cap: 'round' });
  });
  filmCtx.set(v, film);
}

/** Arc around the origin that starts with a moveTo (no chord from the centre). */
function arcAt<T extends Graphics | GraphicsContext>(g: T, r: number, a0: number, a1: number): T {
  g.moveTo(Math.cos(a0) * r, Math.sin(a0) * r);
  g.arc(0, 0, r, a0, a1);
  return g;
}

export class Shell {
  readonly back = new Container();
  readonly front = new Container();
  private readonly ring = new Graphics();
  private readonly film: Graphics;
  private readonly glow: Sprite;
  private readonly warn = new Graphics();
  private variant: ShellVariant;
  private backG: Graphics;
  private frontG: Graphics;

  constructor(variant: ShellVariant) {
    this.variant = variant;
    build('capture');
    build('trap');
    this.glow = new Sprite(glowTexture());
    this.glow.anchor.set(0.5);
    this.glow.width = this.glow.height = SHELL_R * 2.6;
    this.glow.alpha = 0.18;
    this.glow.tint = 0x9ff4ff;
    this.glow.blendMode = 'add';
    this.backG = new Graphics(backCtx.get(variant)!);
    this.frontG = new Graphics(frontCtx.get(variant)!);
    this.film = new Graphics(filmCtx.get(variant)!);
    this.warn.circle(0, 0, SHELL_R + 2.5).stroke({ width: 3, color: 0xff5a47, alpha: 1 });
    this.warn.visible = false;
    this.back.addChild(this.glow, this.backG);
    this.front.addChild(this.film, this.frontG, this.warn, this.ring);
  }

  setVariant(v: ShellVariant): void {
    if (v === this.variant) return;
    this.variant = v;
    this.backG.context = backCtx.get(v)!;
    this.frontG.context = frontCtx.get(v)!;
    this.film.context = filmCtx.get(v)!;
  }

  /**
   * t: time, ring: 0..1 timer arc (or <0 for none), warn: 0..1 flashing
   * escape warning, pop: 0..1 extra inflation (wriggle jolt).
   */
  update(t: number, ring: number, warn: number, pop: number, ringColor = 0xffd166): void {
    const w = Math.sin(t * 6.3) * 0.035 + pop * 0.08;
    const sx = 1 + w, sy = 1 - w * 0.9;
    for (const c of [this.back, this.front]) c.scale.set(sx, sy);
    this.film.rotation = t * 0.7;
    this.glow.alpha = 0.14 + 0.06 * Math.sin(t * 3.1);
    this.warn.visible = warn > 0 && Math.sin(t * 22) > 0;
    this.warn.alpha = warn;
    const g = this.ring;
    g.clear();
    if (ring > 0) {
      const r = SHELL_R + 5;
      arcAt(g, r, -Math.PI / 2, -Math.PI / 2 + TAU * ring).stroke({ width: 4.5, color: 0x0d1b26, alpha: 0.55, cap: 'round' });
      arcAt(g, r, -Math.PI / 2, -Math.PI / 2 + TAU * ring).stroke({ width: 2.6, color: ringColor, alpha: 0.95, cap: 'round' });
    }
  }
}
