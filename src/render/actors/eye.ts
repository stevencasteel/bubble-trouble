/**
 * src/render/actors/eye.ts — glossy cartoon eye used by every fish: sclera,
 * iris/pupil with two catch-lights, top and bottom lids, brow, plus special
 * modes (spiral = dizzy, x = knocked out, wide = scared/googly).
 *
 * Static geometry is drawn once; per frame only transforms change, except
 * the lids, which redraw when their quantised value changes.
 */

import { Container, Graphics } from 'pixi.js';
import { Dyn, TAU, clamp, clamp01, grad, q } from './paint';

export type EyeMode = 'normal' | 'spiral' | 'x' | 'wide' | 'closed';

export interface EyeOptions {
  r: number;
  ink: number;
  /** Lid skin colour. */
  lid: number;
  /** Iris colour (dark by default). */
  iris?: number;
  /** Iris radius as a fraction of r. */
  irisK?: number;
  /** Brow length (0 = no brow). */
  brow?: number;
  browColor?: number;
  /** Draw lashes on the lid line (whirl). */
  lash?: boolean;
}

export class Eye {
  readonly root = new Container();
  private readonly sclera = new Graphics();
  private readonly pupil = new Graphics();
  private readonly spiral = new Graphics();
  private readonly cross = new Graphics();
  private readonly lids: Dyn;
  private readonly brow = new Graphics();
  private readonly r: number;

  constructor(private readonly o: EyeOptions) {
    const r = (this.r = o.r);
    const ink = o.ink;
    this.sclera
      .circle(0, 0, r + 1.25)
      .fill(ink)
      .circle(0, 0, r)
      .fill(grad([
        [0, 0xffffff],
        [0.7, 0xf2f6fa],
        [1, 0xc9d6e2],
      ]));
    const ir = r * (o.irisK ?? 0.56);
    const iris = o.iris ?? 0x15202b;
    this.pupil.circle(0, 0, ir).fill(iris);
    if (o.iris !== undefined) this.pupil.circle(0, 0, ir * 0.55).fill(0x0b0f16);
    this.pupil
      .circle(-ir * 0.38, -ir * 0.42, Math.max(0.9, ir * 0.36))
      .fill({ color: 0xffffff, alpha: 0.95 })
      .circle(ir * 0.42, ir * 0.38, Math.max(0.5, ir * 0.17))
      .fill({ color: 0xffffff, alpha: 0.75 });
    // Dizzy spiral.
    const sp = this.spiral;
    for (let i = 0; i <= 26; i++) {
      const a = (i / 26) * TAU * 2;
      const rr = (i / 26) * r * 0.82;
      if (i === 0) sp.moveTo(0, 0);
      else sp.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
    }
    sp.stroke({ width: Math.max(1.2, r * 0.22), color: ink, cap: 'round', join: 'round' });
    sp.visible = false;
    const k = r * 0.5;
    this.cross
      .moveTo(-k, -k)
      .lineTo(k, k)
      .moveTo(k, -k)
      .lineTo(-k, k)
      .stroke({ width: Math.max(1.6, r * 0.3), color: ink, cap: 'round' });
    this.cross.visible = false;
    this.lids = new Dyn(new Graphics());
    if (o.brow) {
      const b = o.brow;
      this.brow
        .moveTo(-b / 2, 0)
        .quadraticCurveTo(0, -1.4, b / 2, 0)
        .stroke({ width: Math.max(2, r * 0.42), color: o.browColor ?? ink, cap: 'round' });
      this.brow.y = -r - 2.2;
    }
    this.root.addChild(this.sclera, this.pupil, this.spiral, this.cross, this.lids.g, this.brow);
  }

  /**
   * look: -1..1 vector (eye-local), lidTop/lidBot 0 open → 1 shut,
   * brow: angle in radians (+ = angry, inner end down), browY offset.
   */
  set(mode: EyeMode, lookX: number, lookY: number, lidTop: number, lidBot: number, brow = 0, browLift = 0, t = 0): void {
    const r = this.r;
    const showPupil = mode === 'normal' || mode === 'wide';
    this.pupil.visible = showPupil;
    this.spiral.visible = mode === 'spiral';
    this.cross.visible = mode === 'x';
    this.sclera.visible = mode !== 'x';
    if (showPupil) {
      const ll = Math.hypot(lookX, lookY);
      const m = ll > 1 ? 1 / ll : 1;
      const reach = r * (mode === 'wide' ? 0.42 : 0.34);
      this.pupil.position.set(lookX * m * reach, lookY * m * reach);
      this.pupil.scale.set(mode === 'wide' ? 0.62 : 1);
    }
    if (mode === 'spiral') this.spiral.rotation = -t * 9;
    let top = lidTop, bot = lidBot;
    if (mode === 'closed') {
      top = 0.55;
      bot = 0.45;
    } else if (mode === 'wide' || mode === 'x' || mode === 'spiral') {
      top = Math.min(top, 0.05);
      bot = 0;
    }
    top = clamp01(top);
    bot = clamp(bot, 0, 1 - top);
    const key = q(top, 32) * 100 + q(bot, 32) + (mode === 'x' ? 5000 : 0);
    this.lids.draw(key, (g) => this.drawLids(g, top, bot, mode === 'x'));
    if (this.o.brow) {
      this.brow.rotation = brow;
      this.brow.y = -r - 2.2 - browLift + Math.max(0, top - 0.3) * r * 0.6;
    }
  }

  private drawLids(g: Graphics, top: number, bot: number, hidden: boolean): void {
    if (hidden) return;
    const rr = this.r + 0.5;
    const ink = this.o.ink;
    const lw = Math.max(1.3, this.r * 0.26);
    if (top > 0.02) {
      const cut = -rr + 2 * rr * top;
      const k = clamp(cut / rr, -0.999, 0.999);
      const a0 = Math.PI - Math.asin(k), a1 = TAU + Math.asin(k);
      const pts: number[] = [];
      for (let i = 0; i <= 14; i++) {
        const a = a0 + ((a1 - a0) * i) / 14;
        pts.push(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      g.poly(pts).fill(this.o.lid);
      g.moveTo(pts[0], pts[1]).lineTo(pts[28], pts[29]).stroke({ width: lw, color: ink, cap: 'round' });
      if (this.o.lash) {
        g.moveTo(pts[28], pts[29])
          .lineTo(pts[28] + 2.2, pts[29] - 2)
          .moveTo(pts[28] - 1.6, pts[29] - 0.2)
          .lineTo(pts[28] - 0.4, pts[29] - 3)
          .stroke({ width: 1.2, color: ink, cap: 'round' });
      }
    }
    if (bot > 0.02) {
      const cut = rr - 2 * rr * bot;
      const k = clamp(cut / rr, -0.999, 0.999);
      const a0 = Math.asin(k), a1 = Math.PI - Math.asin(k);
      const pts: number[] = [];
      for (let i = 0; i <= 12; i++) {
        const a = a0 + ((a1 - a0) * i) / 12;
        pts.push(Math.cos(a) * rr, Math.sin(a) * rr);
      }
      g.poly(pts).fill(this.o.lid);
      g.moveTo(pts[0], pts[1]).lineTo(pts[24], pts[25]).stroke({ width: lw * 0.85, color: ink, cap: 'round' });
    }
  }
}
