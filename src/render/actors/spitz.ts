/**
 * src/render/actors/spitz.ts — Spitz, the pufferish shark: a chubby slate
 * body with a white belly, shark fins, a smug half-lidded squint and pursed
 * lips. Charging a trap bubble puffs the cheeks and body, pops little
 * spines out and rounds the lips into an "O" with a bubble forming inside.
 * Drawn facing +x.
 */

import { Container, Graphics, GraphicsContext } from 'pixi.js';
import { Eye } from './eye';
import { arcStroke, bodyGrad, ellipsePts, grad, smoothClosed } from './paint';
import type { FishArt, FishPose } from './types';

const C = {
  top: 0x9fbbd6,
  base: 0x6f8fae,
  dark: 0x4f6d8b,
  fin: 0x5c7c9c,
  ink: 0x1b2c40,
  belly: 0xeef4f7,
  bellyShade: 0xc3d2df,
  lid: 0x7f9fbf,
  blush: 0xff9aa8,
};

let ctxs: Record<string, GraphicsContext> | null = null;

function contexts(): Record<string, GraphicsContext> {
  if (ctxs) return ctxs;
  const finFill = grad([
    [0, 0x86a6c4],
    [1, 0x46637f],
  ]);
  const tail = new GraphicsContext();
  tail.moveTo(0, -4).quadraticCurveTo(-8, -8, -15, -18).quadraticCurveTo(-11, -4, -12, 0).quadraticCurveTo(-11, 6, -14, 14).quadraticCurveTo(-7, 6, 0, 4).closePath();
  tail.fill(finFill).stroke({ width: 2.2, color: C.ink, join: 'round' });

  const dorsal = new GraphicsContext();
  dorsal.moveTo(-9, -11).quadraticCurveTo(-5, -20, 0, -28).quadraticCurveTo(2, -18, 8, -12).closePath();
  dorsal.fill(finFill).stroke({ width: 2.2, color: C.ink, join: 'round' });

  const spikes = new GraphicsContext();
  for (let i = 0; i < 13; i++) {
    const a = -Math.PI * 0.95 + (i / 12) * Math.PI * 1.9;
    const cx = Math.cos(a) * 19, cy = Math.sin(a) * 14 + 1;
    const ox = Math.cos(a) * 6, oy = Math.sin(a) * 6;
    const px = -Math.sin(a) * 2.2, py = Math.cos(a) * 2.2;
    spikes.moveTo(cx + px, cy + py).lineTo(cx + ox, cy + oy).lineTo(cx - px, cy - py).closePath();
  }
  spikes.fill(0xd7e4ef).stroke({ width: 1.3, color: C.ink, join: 'round' });

  const body = new GraphicsContext();
  const pts = ellipsePts(0, 1, 21, 15.5, 30, (x, y) => {
    // Blunt rounded snout, tapering rump.
    const f = x > 0 ? 1 - (x / 21) * 0.12 : 1 + (x / 21) * 0.22;
    return [x, (y - 1) * f + 1];
  });
  smoothClosed(body, pts);
  body.fill(bodyGrad(C.top, C.base, C.dark, 0.5)).stroke({ width: 2.4, color: C.ink, join: 'round' });
  // White belly.
  body.moveTo(-17, 6).quadraticCurveTo(0, 1.5, 20, 4).quadraticCurveTo(14, 16, 0, 16.2).quadraticCurveTo(-12, 15, -17, 6).closePath();
  body.fill(grad([
    [0, C.belly],
    [1, C.bellyShade],
  ]));
  arcStroke(body, 0, 1, 19.2, 14, Math.PI * 0.25, Math.PI * 0.8, 1.6, 0xa8f2ff, 0.45);
  // Top spots, gills, highlight.
  for (const [x, y, r] of [[-8, -9, 1.3], [-3, -11.5, 1.1], [-12, -5, 1.0], [2, -12, 0.9], [-6, -4.5, 0.9]] as const) body.circle(x, y, r).fill({ color: 0x3e5a76, alpha: 0.55 });
  for (let i = 0; i < 2; i++) arcStroke(body, 1 - i * 3.6, 1, 5, 5.4, -0.95, 0.95, 1.3, C.ink, 0.45);
  arcStroke(body, 0, 1, 18.5, 13.5, Math.PI * 1.15, Math.PI * 1.45, 2.6, 0xffffff, 0.42);
  body.ellipse(-6, -8.5, 5, 2.3).fill({ color: 0xffffff, alpha: 0.35 });

  const cheek = new GraphicsContext();
  cheek.circle(0, 0, 6.2).fill(bodyGrad(0xb7cde2, 0x8eaccb, 0x6a89a8, 0.5)).stroke({ width: 1.9, color: C.ink });
  cheek.ellipse(-0.5, 1.5, 3.2, 1.8).fill({ color: C.blush, alpha: 0.5 });
  cheek.ellipse(-1.5, -2.6, 2.4, 1.2).fill({ color: 0xffffff, alpha: 0.5 });

  const pec = new GraphicsContext();
  pec.moveTo(0, 0).quadraticCurveTo(-5, 10, -12, 11).quadraticCurveTo(-7, 3, 0, 0).closePath();
  pec.fill(finFill).stroke({ width: 1.8, color: C.ink, join: 'round' });

  const lips = new GraphicsContext();
  lips.ellipse(0, 0, 3, 2.6).fill(0xb87c8e).stroke({ width: 1.6, color: C.ink });
  lips.ellipse(0.4, 0, 1.3, 1.2).fill(0x3b1424);

  const spit = new GraphicsContext();
  spit.circle(0, 0, 3.4).fill({ color: 0xc0f7ff, alpha: 0.45 }).stroke({ width: 1.2, color: 0x0a5a6e, alpha: 0.9 });
  spit.circle(-1.1, -1.1, 0.9).fill({ color: 0xffffff, alpha: 0.95 });

  ctxs = { tail, dorsal, spikes, body, cheek, pec, lips, spit };
  return ctxs;
}

export class SpitzArt implements FishArt {
  readonly root = new Container();
  readonly mouthX = 23;
  private readonly tail: Graphics;
  private readonly dorsal: Graphics;
  private readonly spikes: Graphics;
  private readonly puff = new Container();
  private readonly cheek: Graphics;
  private readonly pec: Graphics;
  private readonly lips: Graphics;
  private readonly spit: Graphics;
  private readonly eye: Eye;

  constructor() {
    const c = contexts();
    this.tail = new Graphics(c.tail);
    this.tail.position.set(-18, 1);
    this.dorsal = new Graphics(c.dorsal);
    this.dorsal.pivot.set(-1, -11);
    this.dorsal.position.set(-1, -11);
    this.spikes = new Graphics(c.spikes);
    const body = new Graphics(c.body);
    this.cheek = new Graphics(c.cheek);
    this.cheek.position.set(14, 6);
    this.pec = new Graphics(c.pec);
    this.pec.position.set(-2, 8);
    this.lips = new Graphics(c.lips);
    this.lips.position.set(21.5, 3.5);
    this.spit = new Graphics(c.spit);
    this.spit.position.set(24, 3.5);
    this.eye = new Eye({ r: 5, ink: C.ink, lid: C.lid, brow: 9, browColor: C.ink, iris: 0x1c2735, irisK: 0.58 });
    this.eye.root.position.set(9.5, -3.5);
    this.puff.addChild(this.spikes, body, this.cheek, this.lips, this.spit, this.eye.root);
    this.root.addChild(this.tail, this.dorsal, this.puff, this.pec);
  }

  pose(p: FishPose): void {
    const ch = p.charge;
    const amp = 0.14 + 0.3 * p.swim;
    this.tail.rotation = Math.sin(p.wag) * amp * (1 - ch * 0.5);
    this.dorsal.rotation = Math.sin(p.wag - 1) * 0.05 * p.swim;
    // Squished: the tall dorsal folds flat, the tail tucks in.
    this.dorsal.scale.set(1 + p.flat * 0.15, 1 - p.flat * 0.65);
    this.tail.scale.y = 1 - p.flat * 0.35;
    this.pec.rotation = Math.sin(p.wag * 1.2 + 1) * (0.2 + 0.3 * p.swim) - ch * 0.4;
    const tremble = ch > 0.6 ? Math.sin(p.t * 70) * 0.012 * ch : 0;
    const puff = 1 + ch * 0.2 + tremble;
    this.puff.scale.set(puff, 1 + ch * 0.26 - tremble);
    this.spikes.scale.set(0.82 + ch * 0.32);
    this.spikes.visible = ch > 0.05;
    this.cheek.scale.set(1 + ch * 0.75);
    this.cheek.position.set(13.5 + ch * 1.5, 6 + ch * 0.5);
    // Lips: pursed pout at rest, round "O" when spitting, chatter when chasing.
    const o = Math.max(ch, p.mouth * 0.7);
    this.lips.scale.set(1 + o * 0.35, 1 + o * 0.6);
    this.spit.visible = ch > 0.45;
    this.spit.scale.set(Math.min(1, (ch - 0.45) * 2.2));
    this.spit.position.set(24 + ch * 2.5, 3.5);
    this.eye.set(p.eye, p.lookX, p.lookY, p.lidTop, p.lidBot, p.angry * 0.55 - p.worry * 0.4, p.worry * 2, p.t);
  }
}
