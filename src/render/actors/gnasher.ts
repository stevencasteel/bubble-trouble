/**
 * src/render/actors/gnasher.ts — Gnasher, the sleepy piranha: a round teal
 * body, heavy-lidded eye with bags, and a huge underbite jaw with blunt
 * teeth that chomps (nibble) before popping a bubble. Drawn facing +x.
 */

import { Container, Graphics, GraphicsContext } from 'pixi.js';
import { Eye } from './eye';
import { arcStroke, bodyGrad, ellipsePts, grad, smoothClosed } from './paint';
import type { FishArt, FishPose } from './types';

const C = {
  top: 0x8fd6c8,
  base: 0x4f9a8f,
  belly: 0x2e6a62,
  fin: 0x3d847a,
  finDark: 0x285e57,
  ink: 0x123a36,
  light: 0xb8efe2,
  lid: 0x5fae9f,
  mouth: 0x3d0f1d,
};

let ctxs: Record<string, GraphicsContext> | null = null;

function contexts(): Record<string, GraphicsContext> {
  if (ctxs) return ctxs;
  const finFill = grad([
    [0, 0x63b2a5],
    [1, C.finDark],
  ]);
  const tail = new GraphicsContext();
  smoothClosed(tail, [0, -5, -13, -15, -17, -16, -11, 0, -17, 16, -13, 15, 0, 5]);
  tail.fill(finFill).stroke({ width: 2.2, color: C.ink, join: 'round' });
  tail.moveTo(-2, -1).lineTo(-12, -9).moveTo(-2, 1).lineTo(-12, 9).stroke({ width: 1.2, color: C.light, alpha: 0.35, cap: 'round' });

  const dorsal = new GraphicsContext();
  dorsal.moveTo(-10, -12).quadraticCurveTo(-6, -27, 4, -25).quadraticCurveTo(2, -18, 8, -13).closePath();
  dorsal.fill(finFill).stroke({ width: 2.2, color: C.ink, join: 'round' });

  const body = new GraphicsContext();
  const pts = ellipsePts(0, 0, 20.5, 17.5, 28, (x, y) => {
    // Heavier chin: push the lower front out for the underbite.
    const k = Math.max(0, x / 20.5) * Math.max(0, y / 17.5);
    return [x + k * 3.5, y + k * 2];
  });
  smoothClosed(body, pts);
  body.fill(bodyGrad(C.top, C.base, C.belly, 0.5)).stroke({ width: 2.4, color: C.ink, join: 'round' });
  // Paler belly.
  body.ellipse(-1, 9, 14, 6.5).fill({ color: C.light, alpha: 0.22 });
  // Scale arcs.
  for (let i = 0; i < 3; i++) arcStroke(body, -11 + i * 6, -1 + (i % 2) * 3, 4.5, 4.5, -0.9, 0.9, 1.3, C.light, 0.25);
  // Water bounce light along the bottom, specular on top.
  arcStroke(body, 0, 0, 18.4, 15.6, Math.PI * 0.55, Math.PI * 0.92, 2, 0xaaf6ff, 0.35);
  arcStroke(body, 0, 0, 17.5, 14.6, Math.PI * 1.12, Math.PI * 1.42, 2.6, 0xffffff, 0.4);
  body.ellipse(-7, -10, 5, 2.6).fill({ color: 0xffffff, alpha: 0.38 });
  // Eye bag.
  arcStroke(body, 8, -5, 7.6, 7.2, Math.PI * 0.15, Math.PI * 0.85, 1.4, C.ink, 0.35);

  const cavity = new GraphicsContext();
  cavity.moveTo(-3, 3).quadraticCurveTo(12, -1, 25, -3).quadraticCurveTo(22, 8, 8, 9).quadraticCurveTo(0, 8, -3, 3).closePath().fill(C.mouth);
  cavity.ellipse(12, 5, 5, 2).fill({ color: 0xc8506a, alpha: 0.8 });

  const jaw = new GraphicsContext();
  // Big blunt teeth first: the jaw covers their roots so they poke up over the lip.
  const toothFill = grad([
    [0, 0xffffff],
    [1, 0xe3e6d6],
  ]);
  const teeth = [
    [7.5, 1.4, 4.4, 6.6],
    [12.6, 0.4, 4.8, 7.6],
    [18, -0.8, 4.6, 7.2],
    [23, -2.2, 3.8, 5.8],
  ] as const;
  for (const [x, y, tw, th] of teeth) {
    jaw.roundRect(x, y - th + 1.5, tw, th + 2, 1.6).fill(toothFill).stroke({ width: 1.2, color: C.ink });
  }
  jaw.moveTo(-4, 3).quadraticCurveTo(10, 2.4, 25, -2.6).quadraticCurveTo(30.5, -2.5, 29, 4.5).quadraticCurveTo(25, 15.5, 8, 15.5).quadraticCurveTo(-2, 14, -4, 3).closePath();
  jaw.fill(grad([
    [0, 0x63ae9f],
    [0.55, 0x4a9185],
    [1, 0x2b645c],
  ])).stroke({ width: 2.3, color: C.ink, join: 'round' });
  // Chin highlight and bounce light.
  jaw.moveTo(4, 6.5).quadraticCurveTo(16, 6, 25.5, 1.5).stroke({ width: 1.6, color: 0xc6fff2, alpha: 0.4, cap: 'round' });
  jaw.moveTo(6, 13.6).quadraticCurveTo(18, 13.4, 25, 7).stroke({ width: 1.5, color: 0xaaf6ff, alpha: 0.3, cap: 'round' });

  const pec = new GraphicsContext();
  pec.moveTo(0, 0).quadraticCurveTo(-6, 9, -12, 9).quadraticCurveTo(-8, 3, 0, 0).closePath();
  pec.fill(finFill).stroke({ width: 1.8, color: C.ink, join: 'round' });

  ctxs = { tail, dorsal, body, cavity, jaw, pec };
  return ctxs;
}

export class GnasherArt implements FishArt {
  readonly root = new Container();
  readonly mouthX = 28;
  private readonly tail: Graphics;
  private readonly dorsal: Graphics;
  private readonly jaw: Graphics;
  private readonly pec: Graphics;
  private readonly eye: Eye;

  constructor() {
    const c = contexts();
    this.tail = new Graphics(c.tail);
    this.tail.position.set(-17, 0);
    this.dorsal = new Graphics(c.dorsal);
    this.dorsal.pivot.set(-2, -13);
    this.dorsal.position.set(-2, -13);
    const body = new Graphics(c.body);
    const cavity = new Graphics(c.cavity);
    this.jaw = new Graphics(c.jaw);
    this.jaw.pivot.set(-3, 4);
    this.jaw.position.set(-3, 4);
    this.pec = new Graphics(c.pec);
    this.pec.position.set(-3, 6);
    this.eye = new Eye({ r: 6.2, ink: C.ink, lid: C.lid, brow: 9, browColor: 0x1d4f49, iris: 0x3b2a1a, irisK: 0.6 });
    this.eye.root.position.set(8.5, -5.5);
    this.root.addChild(this.tail, this.dorsal, body, cavity, this.jaw, this.pec, this.eye.root);
  }

  pose(p: FishPose): void {
    const amp = 0.12 + 0.28 * p.swim;
    this.tail.rotation = Math.sin(p.wag) * amp;
    this.tail.scale.x = 1 - Math.abs(Math.sin(p.wag)) * 0.12 * p.swim;
    this.dorsal.rotation = Math.sin(p.wag - 1) * 0.06 * p.swim;
    // Squished: fins fold down so the pancake stays inside the bubble's span.
    this.dorsal.scale.y = 1 - p.flat * 0.6;
    this.tail.scale.y = 1 - p.flat * 0.35;
    this.pec.rotation = Math.sin(p.wag * 1.3 + 1) * (0.2 + 0.25 * p.swim);
    this.jaw.rotation = p.mouth * 0.42;
    this.eye.set(p.eye, p.lookX, p.lookY, p.lidTop, p.lidBot, p.angry * 0.5 - p.worry * 0.4, p.worry * 2, p.t);
  }
}
