/**
 * src/render/actors/whirl.ts — Whirl, the starfish: plump coral-pink arms
 * dotted with pale bumps, huge sparkly eyes and a small happy mouth. The
 * body spins as it races while the face stays upright. Resting = pale
 * colour, tips curled in, panting mouth. Not flipped (radially symmetric).
 */

import { Container, FillGradient, Graphics, Sprite } from 'pixi.js';
import { Eye } from './eye';
import { Dyn, TAU, glowTexture, mix, q, smoothClosed } from './paint';
import type { FishArt, FishPose } from './types';

const C = {
  hi: 0xffb3c6,
  base: 0xff6b8f,
  shade: 0xd23d66,
  ink: 0x5c1027,
  bump: 0xffd0dc,
  pale: 0xf7d3dc,
  paleShade: 0xd9a3b2,
  lid: 0xff8aa6,
  blush: 0xff3d6e,
};

const gradCache = new Map<number, FillGradient>();
function radial(k: number): FillGradient {
  let g = gradCache.get(k);
  if (!g) {
    const t = k / 8;
    g = new FillGradient({
      type: 'radial',
      center: { x: 0.5, y: 0.5 },
      innerRadius: 0,
      outerCenter: { x: 0.5, y: 0.5 },
      outerRadius: 0.5,
      colorStops: [
        { offset: 0, color: mix(C.hi, 0xfff0f4, t) },
        { offset: 0.42, color: mix(C.base, C.pale, t) },
        { offset: 1, color: mix(C.shade, C.paleShade, t) },
      ],
      textureSpace: 'local',
    });
    gradCache.set(k, g);
  }
  return g;
}

const R_OUT = 25;
const R_IN = 11.5;

export class WhirlArt implements FishArt {
  readonly root = new Container();
  readonly mouthX = 6;
  private readonly spinC = new Container();
  private readonly body: Dyn;
  private readonly face = new Container();
  private readonly eyes: [Eye, Eye];
  private readonly mouth: Dyn;
  private readonly blush = new Graphics();
  private readonly sheen: Sprite;

  constructor() {
    this.body = new Dyn(new Graphics());
    this.spinC.addChild(this.body.g);
    this.sheen = new Sprite(glowTexture());
    this.sheen.anchor.set(0.5);
    this.sheen.width = 20;
    this.sheen.height = 12;
    this.sheen.position.set(-5, -9);
    this.sheen.alpha = 0.4;
    this.blush.ellipse(-9.5, 3.5, 3.2, 1.9).fill({ color: C.blush, alpha: 0.35 }).ellipse(9.5, 3.5, 3.2, 1.9).fill({ color: C.blush, alpha: 0.35 });
    const mk = () => new Eye({ r: 5.6, ink: C.ink, lid: C.lid, brow: 7, browColor: C.ink, iris: 0x46708f, irisK: 0.7, lash: true });
    this.eyes = [mk(), mk()];
    this.eyes[0].root.position.set(-5.6, -3.5);
    this.eyes[1].root.position.set(5.6, -3.5);
    this.eyes[0].root.scale.x = -1;
    this.mouth = new Dyn(new Graphics());
    this.mouth.g.position.set(0, 5);
    this.face.addChild(this.blush, this.eyes[0].root, this.eyes[1].root, this.mouth.g);
    this.root.addChild(this.spinC, this.sheen, this.face);
  }

  private drawBody(g: Graphics, curl: number, pale: number): void {
    const pts: number[] = [];
    for (let i = 0; i < 5; i++) {
      const a = (TAU * i) / 5 - Math.PI / 2;
      const va = a - Math.PI / 5;
      pts.push(Math.cos(va) * R_IN, Math.sin(va) * R_IN);
      const ro = R_OUT * (1 - curl * 0.2);
      const bend = curl * 0.32;
      const spread = 0.16 + curl * 0.06;
      pts.push(Math.cos(a - spread + bend) * ro, Math.sin(a - spread + bend) * ro);
      pts.push(Math.cos(a + spread + bend) * ro, Math.sin(a + spread + bend) * ro);
    }
    smoothClosed(g, pts);
    g.fill(radial(q(pale, 8))).stroke({ width: 2.4, color: mix(C.ink, 0x7a4a58, pale * 0.5), join: 'round' });
    const bump = mix(C.bump, 0xffffff, pale * 0.5);
    for (let i = 0; i < 5; i++) {
      const a = (TAU * i) / 5 - Math.PI / 2 + curl * 0.2;
      const ca = Math.cos(a), sa = Math.sin(a);
      g.circle(ca * 12.5 - sa * 2, sa * 12.5 + ca * 2, 1.7).fill({ color: bump, alpha: 0.85 });
      g.circle(ca * 16.5 + sa * 1.6, sa * 16.5 - ca * 1.6, 1.4).fill({ color: bump, alpha: 0.8 });
      g.circle(ca * 20 * (1 - curl * 0.2), sa * 20 * (1 - curl * 0.2), 1.1).fill({ color: bump, alpha: 0.7 });
      if (curl > 0.25) {
        // Curled-up tip shows its darker underside.
        const ro = R_OUT * (1 - curl * 0.2) - 2.5;
        const ta = a + curl * 0.12;
        g.ellipse(Math.cos(ta) * ro, Math.sin(ta) * ro, 3.4 * curl, 3.4 * curl).fill({ color: mix(C.shade, 0x9a2b4c, 0.5), alpha: 0.8 });
      }
    }
  }

  pose(p: FishPose): void {
    const curl = p.rest;
    const pale = p.rest;
    this.body.draw(q(curl, 12) * 100 + q(pale, 8), (g) => this.drawBody(g, curl, pale));
    this.spinC.rotation = p.spin;
    // Breathing / panting heave.
    const heave = 1 + Math.sin(p.t * (p.pant > 0 ? 16 : 3)) * (0.018 + p.pant * 0.04);
    this.spinC.scale.set(heave);
    this.face.position.set(p.lookX * 2.2, p.lookY * 1.6 + (p.pant > 0 ? Math.sin(p.t * 16) * 0.6 : 0));
    const lt = p.lidTop + p.rest * 0.35, lb = p.lidBot;
    this.eyes[0].set(p.eye, -p.lookX, p.lookY, lt, lb, p.angry * 0.5 - p.worry * 0.45, p.worry * 2, p.t);
    this.eyes[1].set(p.eye, p.lookX, p.lookY, lt, lb, p.angry * 0.5 - p.worry * 0.45, p.worry * 2, p.t);
    // Mouth shapes.
    const pantOpen = p.pant > 0 ? 0.45 + 0.55 * Math.abs(Math.sin(p.t * 16)) : 0;
    const mode = p.pant > 0 ? 3 : p.angry > 0.5 ? 2 : p.worry > 0.5 ? 4 : p.mouth > 0.3 ? 1 : 0;
    const open = Math.max(pantOpen, p.mouth);
    this.mouth.draw(mode * 100 + q(open, 10), (g) => {
      if (mode === 0) {
        g.moveTo(-3.4, 0).quadraticCurveTo(0, 4.4, 3.4, 0).quadraticCurveTo(0, 1.2, -3.4, 0).closePath().fill(0x4a0d1f).stroke({ width: 1.5, color: C.ink, join: 'round' });
        g.ellipse(0, 2, 1.6, 0.8).fill(0xff8fa8);
      } else if (mode === 2) {
        g.roundRect(-4.5, -0.5, 9, 4, 1.8).fill(0xffffff).stroke({ width: 1.5, color: C.ink });
        g.moveTo(-4.3, 1.5).lineTo(4.3, 1.5).stroke({ width: 0.9, color: C.ink });
      } else if (mode === 4) {
        g.moveTo(-3.5, 1.5).quadraticCurveTo(-1.8, -0.5, 0, 1.2).quadraticCurveTo(1.8, 2.6, 3.5, 0.6).stroke({ width: 1.6, color: C.ink, cap: 'round' });
      } else {
        const h = 1.2 + open * 3.6;
        g.ellipse(0, 1, 2.6 + open * 0.8, h).fill(0x4a0d1f).stroke({ width: 1.5, color: C.ink });
        if (open > 0.4) g.ellipse(0, 1 + h * 0.45, 1.6, h * 0.35).fill(0xff8fa8);
      }
    });
    this.sheen.alpha = 0.35 * (1 - p.rest * 0.4);
  }
}
