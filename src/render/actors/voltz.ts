/**
 * src/render/actors/voltz.ts — Voltz, the electric eel: a lavender ribbon
 * body on a swimming spine with a rippling back frill, glowing yellow
 * electric spots, and a cheeky grinning head. Push wind-up = the body winds
 * into a tight S coil while yellow lightning crackles around it; pop wind-up
 * = a quick snapping bite. Drawn facing +x.
 */

import { Container, FillGradient, Graphics, GraphicsContext, Sprite } from 'pixi.js';
import { Eye } from './eye';
import { Dyn, bodyGrad, ellipsePts, glowTexture, grad, hash01, lerp, mix, smooth, smoothClosed } from './paint';
import type { FishArt, FishPose } from './types';

const C = {
  top: 0xc4adf8,
  base: 0x8a63d2,
  belly: 0x55369c,
  frill: 0xb69bf2,
  frillDark: 0x7a55c6,
  ink: 0x2c1857,
  stripe: 0xe4d8ff,
  spot: 0xffe04f,
  zap: 0xffe04f,
};

const N = 18;

let ctxs: Record<string, GraphicsContext> | null = null;

function contexts(): Record<string, GraphicsContext> {
  if (ctxs) return ctxs;
  const head = new GraphicsContext();
  // Crest frill on top of the head.
  head.moveTo(-3, -6).quadraticCurveTo(0, -14, 5, -12).quadraticCurveTo(7, -16, 11, -10).lineTo(10, -6).closePath();
  head.fill(grad([
    [0, C.frill],
    [1, C.frillDark],
  ])).stroke({ width: 1.8, color: C.ink, join: 'round' });
  const pts = ellipsePts(8, 0.5, 13, 9.2, 26, (x, y) => {
    const f = Math.max(0, (x - 8) / 13);
    return [x + f * f * 2.5, y * (1 - f * 0.28) + f * 1.2];
  });
  smoothClosed(head, pts);
  head.fill(bodyGrad(C.top, 0x9c79e0, C.belly, 0.5)).stroke({ width: 2.3, color: C.ink, join: 'round' });
  // Cheek highlight + bounce light.
  head.ellipse(5, -4.5, 5, 2.4).fill({ color: 0xffffff, alpha: 0.35 });
  head.moveTo(0, 7).quadraticCurveTo(8, 10.5, 16, 7).stroke({ width: 1.6, color: 0xb8f4ff, alpha: 0.35, cap: 'round' });
  // Grin.
  head.moveTo(9, 3.2).quadraticCurveTo(15, 5.6, 21, 1.4).stroke({ width: 1.8, color: C.ink, cap: 'round' });
  head.moveTo(14.5, 4.2).lineTo(15.6, 7).lineTo(16.8, 4).closePath().fill(0xffffff).stroke({ width: 0.9, color: C.ink, join: 'round' });
  head.moveTo(18, 3.1).lineTo(18.8, 5.2).lineTo(19.7, 2.6).closePath().fill(0xffffff).stroke({ width: 0.9, color: C.ink, join: 'round' });
  head.circle(19.5, -2.2, 0.9).fill(C.ink);
  // Gill frill.
  head.moveTo(1, 2).quadraticCurveTo(-3, 8, 1, 11).quadraticCurveTo(4, 8, 5, 3).closePath();
  head.fill(C.frill).stroke({ width: 1.5, color: C.ink, join: 'round' });

  const mouth = new GraphicsContext();
  mouth.moveTo(9.5, 0).quadraticCurveTo(15, 7, 21.5, 0).quadraticCurveTo(15, 2.5, 9.5, 0).closePath();
  mouth.fill(0x3a0f2a).stroke({ width: 1.4, color: C.ink, join: 'round' });
  mouth.moveTo(13, 1.6).lineTo(14, 4).lineTo(15, 1.9).closePath().fill(0xffffff);
  mouth.moveTo(17, 1.5).lineTo(17.9, 3.6).lineTo(18.8, 1.3).closePath().fill(0xffffff);
  ctxs = { head, mouth };
  frillFill = grad([
    [0, C.frill],
    [1, C.frillDark],
  ]);
  ribbonFill = bodyGrad(C.top, C.base, C.belly, 0.45);
  return ctxs;
}

let frillFill: FillGradient;
let ribbonFill: FillGradient;

export class VoltzArt implements FishArt {
  readonly root = new Container();
  readonly mouthX = 26;
  private readonly body = new Graphics();
  private readonly head: Container = new Container();
  private readonly mouth: Graphics;
  private readonly eye: Eye;
  private readonly zap: Dyn;
  private readonly glows: Sprite[] = [];
  private readonly sx = new Float32Array(N);
  private readonly sy = new Float32Array(N);
  private readonly nx = new Float32Array(N);
  private readonly ny = new Float32Array(N);
  private readonly w = new Float32Array(N);
  // Reused path buffers (no per-frame allocation).
  private readonly fr: number[] = [];
  private readonly vf: number[] = [];
  private readonly bp: number[] = [];
  private readonly bb: number[] = [];
  private readonly zp: number[] = [];
  /** Body cache: last rebuild time and the inputs it was built from. */
  private builtT = -1e9;
  private builtCoil = -1;
  private builtCrackle = -1;
  private builtFlat = -1;

  constructor() {
    const c = contexts();
    const headG = new Graphics(c.head);
    this.mouth = new Graphics(c.mouth);
    this.mouth.pivot.set(9.5, 1);
    this.mouth.position.set(9.5, 1.8);
    this.eye = new Eye({ r: 4.6, ink: C.ink, lid: 0xa685ea, brow: 7, browColor: C.ink, iris: 0x2a1b47, irisK: 0.6 });
    this.eye.root.position.set(10, -3);
    this.head.addChild(headG, this.mouth, this.eye.root);
    this.head.scale.set(0.98);
    this.zap = new Dyn(new Graphics());
    for (let i = 0; i < 2; i++) {
      const s = new Sprite(glowTexture());
      s.anchor.set(0.5);
      s.tint = C.zap;
      s.blendMode = 'add';
      s.alpha = 0;
      this.glows.push(s);
    }
    this.root.addChild(this.glows[0], this.body, this.head, this.zap.g, this.glows[1]);
  }

  pose(p: FishPose): void {
    const { sx, sy, w } = this;
    const coil = p.coil;
    // Rebuilding the ribbon is the expensive part: calm states (idle,
    // captured, stunned, hatching) rebuild at 30 Hz, squished freezes, and any
    // change of coil / crackle / flatness forces a rebuild.
    const stale =
      Math.abs(coil - this.builtCoil) > 0.01 || Math.abs(p.crackle - this.builtCrackle) > 0.03 || Math.abs(p.flat - this.builtFlat) > 0.01;
    if (stale || p.lod <= 0 || p.t - this.builtT >= p.lod || p.t < this.builtT) {
      this.builtT = p.t;
      this.builtCoil = coil;
      this.builtCrackle = p.crackle;
      this.builtFlat = p.flat;
      this.buildBody(p);
    }

    // Head follows the neck (and turns toward a vertical push).
    const { nx, ny } = this;
    const ex = sx[N - 1], ey = sy[N - 1];
    this.head.position.set(ex - 2, ey);
    this.head.rotation = (Math.atan2(ny[N - 1], nx[N - 1]) - Math.PI / 2) * (1 - coil * 0.7) - coil * 0.12 + p.headTurn;
    this.mouth.scale.y = Math.max(0.02, p.mouth);
    this.mouth.visible = p.mouth > 0.04;
    this.eye.set(p.eye, p.lookX, p.lookY, p.lidTop, p.lidBot, p.angry * 0.5 - p.worry * 0.4, p.worry * 2, p.t);

    // Lightning.
    const cr = p.crackle;
    this.glows[0].visible = this.glows[1].visible = cr > 0.02;
    if (cr > 0.02) {
      const pulse = 0.75 + 0.25 * Math.sin(p.t * 40);
      this.glows[0].position.set(sx[N >> 1], sy[N >> 1]);
      this.glows[0].width = this.glows[0].height = 70 * (0.6 + 0.4 * cr);
      this.glows[0].alpha = 0.45 * cr * pulse;
      this.glows[1].position.set(sx[5], sy[5]);
      this.glows[1].width = this.glows[1].height = 34;
      this.glows[1].alpha = 0.35 * cr * pulse;
    }
    const frame = Math.floor(p.t * 22);
    this.zap.draw(cr > 0.02 ? frame * 16 + Math.round(cr * 8) : -1, (z) => {
      if (cr <= 0.02) return;
      const pts = this.zp;
      // At most two short bolts, kept off the neck so the face always reads.
      const bolts = cr > 0.5 ? 2 : 1;
      const hi = N - 7;
      for (let b = 0; b < bolts; b++) {
        const seed = frame * 7.13 + b * 3.7;
        const i0 = Math.min(hi, 2 + Math.floor(((b + hash01(seed) * 0.8) / bolts) * (hi - 2)));
        const side = (b + frame) % 2 === 0 ? -1 : 1;
        const len = (7 + hash01(seed + 2) * 6) * (0.6 + cr * 0.5);
        let x = sx[i0] + nx[i0] * w[i0] * side, y = sy[i0] + ny[i0] * w[i0] * side;
        pts.length = 0;
        pts.push(x, y);
        const segs = 4;
        for (let k = 1; k <= segs; k++) {
          const j = (k % 2 === 0 ? 1 : -1) * (2.5 + hash01(seed + k * 1.9) * 3);
          x += nx[i0] * side * (len / segs) - ny[i0] * j;
          y += ny[i0] * side * (len / segs) + nx[i0] * j;
          pts.push(x, y);
        }
        zapStroke(z, pts, 4.6, 2.8, 1);
      }
      // Arc jumping along the back (tail half only).
      if (cr > 0.55 && frame % 3 !== 0) {
        const a = 2 + (frame % 4), bI = Math.min(hi, a + 6);
        pts.length = 0;
        // Jagged: alternate kinks along the arc so it reads as a spark, not a handle.
        const SEG = 8;
        for (let k = 0; k <= SEG; k++) {
          const u = k / SEG;
          const fi = lerp(a, bI, u);
          const i = Math.min(N - 2, Math.floor(fi)), f = fi - i;
          const px = lerp(sx[i], sx[i + 1], f), py = lerp(sy[i], sy[i + 1], f);
          const qx = lerp(nx[i], nx[i + 1], f), qy = lerp(ny[i], ny[i + 1], f);
          const kink = k === 0 || k === SEG ? 0 : (k % 2 === 0 ? 1 : -1) * (1.5 + hash01(frame + k * 5.1) * 2.5);
          const lift = Math.sin(u * Math.PI) * (3 + cr * 3) + kink;
          const ww = lerp(w[i], w[i + 1], f);
          pts.push(px - qx * (ww + lift), py - qy * (ww + lift));
        }
        zapStroke(z, pts, 4.2, 2.4, 0.9);
      }
    });
  }

  /** Spine + full ribbon body (frill, belly fin, ribbon, belly band, rims, spots). */
  private buildBody(p: FishPose): void {
    const { sx, sy, nx, ny, w, fr, vf, bp, bb } = this;
    const coil = p.coil;
    const fold = 1 - p.flat * 0.6;
    // Displacement spine from the tail tip (i = 0) to the neck (i = N-1): a
    // travelling S-wave that grows toward the tail. The coil compresses the
    // body and cranks the wave into a tight, trembling S-spring.
    const tremble = Math.sin(p.t * 64) * 0.9 * coil;
    const ph = p.wag * (1 - coil * 0.65);
    const lenK = 1 - coil * 0.3;
    const amp = lerp(4 + 3.2 * p.swim, 8.5, coil) * (1 - p.flat * 0.7);
    const k = lerp(4.2, 6.6, coil);
    for (let i = 0; i < N; i++) {
      const s = i / (N - 1);
      const env = lerp(1 - s * 0.72, Math.sin(Math.PI * (0.18 + s * 0.7)), coil);
      sx[i] = lerp(-32, 8, s) * lenK + coil * 5;
      sy[i] = Math.sin(ph - s * k) * amp * env + (i < N - 1 ? tremble * (1 - s) : 0);
      w[i] = lerp(1.4, 8.6, smooth(0, 0.55, s)) * (1 - coil * 0.14);
    }
    for (let i = 0; i < N; i++) {
      const a = Math.max(0, i - 1), b = Math.min(N - 1, i + 1);
      const tx = sx[b] - sx[a], ty = sy[b] - sy[a];
      const l = Math.hypot(tx, ty) || 1;
      nx[i] = -ty / l;
      ny[i] = tx / l;
    }
    const g = this.body;
    g.clear();
    // Back frill: a scalloped ridge along the back that sweeps into the
    // leaf-shaped tail paddle.
    fr.length = 0;
    for (let i = 0; i < N; i++) {
      const s = i / (N - 1);
      const wave = 1 + 0.45 * Math.sin(s * 26 - p.t * 10);
      const h = (3.2 * wave * smooth(0.12, 0.3, s) * (1 - smooth(0.78, 0.95, s)) + (1 - smooth(0, 0.26, s)) * 6.5) * fold;
      fr.push(sx[i] - nx[i] * (w[i] + h), sy[i] - ny[i] * (w[i] + h));
    }
    for (let i = N - 1; i >= 0; i--) fr.push(sx[i] - nx[i] * w[i] * 0.5, sy[i] - ny[i] * w[i] * 0.5);
    smoothClosed(g, fr);
    g.fill(frillFill).stroke({ width: 2, color: C.ink, join: 'round' });
    // Belly fin: mirrors the tail half of the frill.
    vf.length = 0;
    const VN = 9;
    for (let i = 0; i < VN; i++) {
      const s = i / (N - 1);
      const h = ((1 - smooth(0, 0.42, s)) * 6.5 + 1.1 * Math.sin(s * 24 - p.t * 10)) * fold;
      vf.push(sx[i] + nx[i] * (w[i] + Math.max(0.5, h)), sy[i] + ny[i] * (w[i] + Math.max(0.5, h)));
    }
    for (let i = VN - 1; i >= 0; i--) vf.push(sx[i] + nx[i] * w[i] * 0.4, sy[i] + ny[i] * w[i] * 0.4);
    smoothClosed(g, vf);
    g.fill(C.frillDark).stroke({ width: 1.8, color: C.ink, join: 'round' });
    // Fin rays.
    for (let i = 2; i < N - 3; i += 2) {
      const s = i / (N - 1);
      const h = (3.2 * smooth(0.12, 0.3, s) + (1 - smooth(0, 0.26, s)) * 5) * fold;
      g.moveTo(sx[i] - nx[i] * (w[i] + 0.5), sy[i] - ny[i] * (w[i] + 0.5)).lineTo(sx[i] - nx[i] * (w[i] + h * 0.8), sy[i] - ny[i] * (w[i] + h * 0.8));
    }
    g.stroke({ width: 1, color: C.ink, alpha: 0.35, cap: 'round' });
    // Body ribbon.
    bp.length = 0;
    for (let i = 0; i < N; i++) bp.push(sx[i] - nx[i] * w[i], sy[i] - ny[i] * w[i]);
    for (let i = N - 1; i >= 0; i--) bp.push(sx[i] + nx[i] * w[i], sy[i] + ny[i] * w[i]);
    g.poly(bp).fill(ribbonFill).stroke({ width: 2.4, color: C.ink, join: 'round' });
    // Pale belly band (lower half of the ribbon).
    bb.length = 0;
    for (let i = 1; i < N; i++) bb.push(sx[i] + nx[i] * w[i] * 0.15, sy[i] + ny[i] * w[i] * 0.15);
    for (let i = N - 1; i >= 1; i--) bb.push(sx[i] + nx[i] * (w[i] - 1.6), sy[i] + ny[i] * (w[i] - 1.6));
    g.poly(bb).fill({ color: C.stripe, alpha: 0.42 });
    if (p.crackle > 0.3) {
      // Electrified rim: flickers on the outline while the coil charges.
      const fl = 0.55 + 0.45 * Math.sin(p.t * 47) * Math.sin(p.t * 31);
      g.poly(bp).stroke({ width: 1.4, color: C.zap, alpha: smooth(0.3, 0.9, p.crackle) * fl, join: 'round' });
    }
    // Back highlight (rim light on top).
    for (let i = 3; i < N; i++) {
      const kk = 0.58;
      if (i === 3) g.moveTo(sx[i] - nx[i] * w[i] * kk, sy[i] - ny[i] * w[i] * kk);
      else g.lineTo(sx[i] - nx[i] * w[i] * kk, sy[i] - ny[i] * w[i] * kk);
    }
    g.stroke({ width: 2, color: 0xffffff, alpha: 0.4, cap: 'round', join: 'round' });
    // Cool bounce light along the belly edge.
    for (let i = 3; i < N; i++) {
      const kk = 0.84;
      if (i === 3) g.moveTo(sx[i] + nx[i] * w[i] * kk, sy[i] + ny[i] * w[i] * kk);
      else g.lineTo(sx[i] + nx[i] * w[i] * kk, sy[i] + ny[i] * w[i] * kk);
    }
    g.stroke({ width: 1.3, color: 0xb8f4ff, alpha: 0.4, cap: 'round', join: 'round' });
    // Electric organ spots: glow brighter with the crackle.
    const spot = mix(0xf6e9a0, C.spot, 0.4 + p.crackle * 0.6);
    for (let i = 3; i < N - 1; i += 2) {
      const r = 0.9 + w[i] * 0.1 + p.crackle * 0.9;
      const cx = sx[i] - nx[i] * w[i] * 0.22, cy = sy[i] - ny[i] * w[i] * 0.22;
      g.circle(cx, cy, r + 0.8).fill({ color: C.ink, alpha: 0.25 });
      g.circle(cx, cy, r).fill({ color: spot, alpha: 0.75 + p.crackle * 0.25 });
    }
  }
}

/** Dark halo, yellow core, white-hot centre. */
function zapStroke(z: Graphics, pts: number[], w0: number, w1: number, w2: number): void {
  z.poly(pts, false).stroke({ width: w0, color: 0x3a1d00, alpha: 0.33, join: 'round', cap: 'round' });
  z.poly(pts, false).stroke({ width: w1, color: C.zap, alpha: 1, join: 'miter', cap: 'round' });
  z.poly(pts, false).stroke({ width: w2, color: 0xffffff, alpha: 1, join: 'miter', cap: 'round' });
}
