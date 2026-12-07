/**
 * src/render/actors/fish.ts — FishView: one fish on screen. Turns an
 * EnemyState into a FishPose for the per-kind art and draws everything that
 * is common to all fish: facing flip/tilt, swim bob, squash spring, blink,
 * hatching from the egg, stunned stars, capture/trap shells, the push
 * wind-up badge, Whirl's dizzy bubbles, squished pancake with googly eyes,
 * and the contact shadow (decals).
 */

import { Container, Graphics, GraphicsContext, Sprite } from 'pixi.js';
import { CELL, ENEMY_PARAMS, HATCH_GROW, SPITZ_CHARGE_TIME, WHIRL_REST_TIME } from '../../sim/constants';
import type { EnemyKind, EnemyState, Vec2 } from '../../sim/types';
import type { EyeMode } from './eye';
import { GnasherArt } from './gnasher';
import { Squash, approach, easeOutBack, clamp01, damp, destroyTree, drawStar, elastic, glowTexture, grad, hash01, lerp, mix, smooth, softTexture } from './paint';
import { SHELL_R, Shell } from './shell';
import { SpitzArt } from './spitz';
import type { FishArt, FishPose } from './types';
import { VoltzArt } from './voltz';
import { WhirlArt } from './whirl';

function makeArt(kind: EnemyKind): FishArt {
  switch (kind) {
    case 'gnasher':
      return new GnasherArt();
    case 'voltz':
      return new VoltzArt();
    case 'spitz':
      return new SpitzArt();
    case 'whirl':
      return new WhirlArt();
  }
}

/** Per-kind resting look. */
const LOOK: Record<EnemyKind, { lidTop: number; lidBot: number; shadowW: number; scale: number; len: number }> = {
  gnasher: { lidTop: 0.5, lidBot: 0.08, shadowW: 46, scale: 1.0, len: 58 },
  voltz: { lidTop: 0.12, lidBot: 0.12, shadowW: 50, scale: 1.0, len: 72 },
  spitz: { lidTop: 0.42, lidBot: 0.24, shadowW: 46, scale: 1.0, len: 54 },
  whirl: { lidTop: 0.0, lidBot: 0.0, shadowW: 44, scale: 1.0, len: 44 },
};
/** A squished fish's pancake never spans more than this across the bubble face. */
const PANCAKE_SPAN = 54;

let shared: Record<string, GraphicsContext> | null = null;
function sharedCtx(): Record<string, GraphicsContext> {
  if (shared) return shared;
  const badge = new GraphicsContext();
  badge.circle(0, 0, 9).fill(0x0d1b26).circle(0, 0, 7.4).fill(grad([
    [0, 0xffc56b],
    [1, 0xff6a3d],
  ]));
  badge.roundRect(-1.4, -5.2, 2.8, 6.4, 1.3).fill(0xffffff).circle(0, 3.4, 1.5).fill(0xffffff);
  const star = new GraphicsContext();
  drawStar(star, 0, 0, 4.6, 0xffe066, 0x7a4a00);
  const sweat = new GraphicsContext();
  sweat.moveTo(0, -4).quadraticCurveTo(3.4, 0.5, 2.6, 2.4).quadraticCurveTo(0, 5, -2.6, 2.4).quadraticCurveTo(-3.4, 0.5, 0, -4).closePath();
  sweat.fill(0x9fe6ff).stroke({ width: 1.2, color: 0x1b4f6e, join: 'round' });
  sweat.circle(-0.9, 1.2, 0.9).fill({ color: 0xffffff, alpha: 0.9 });
  const bub = new GraphicsContext();
  bub.circle(0, 0, 3).fill({ color: 0xcff6ff, alpha: 0.25 }).stroke({ width: 1.2, color: 0xe8fbff, alpha: 0.9 });
  bub.circle(-1, -1, 0.8).fill({ color: 0xffffff, alpha: 0.95 });
  const googly = new GraphicsContext();
  googly.circle(0, 0, 6.2).fill(0x0d1b26).circle(0, 0, 5.1).fill(grad([
    [0, 0xffffff],
    [1, 0xdde6ee],
  ]));
  const pupil = new GraphicsContext();
  pupil.circle(0, 0, 2.5).fill(0x0d1b26).circle(-0.8, -0.8, 0.7).fill(0xffffff);
  shared = { badge, star, sweat, bub, googly, pupil };
  return shared;
}

export interface FishFrame {
  dt: number;
  pos: Vec2;
  player: Vec2;
  /** y of the bubble a squished fish is stuck to (NaN if none). */
  bubbleY: number;
  /** Squished: 0 = pressed on the bubble itself, 1+ = stacked further out. */
  stack: number;
}

export class FishView {
  readonly root = new Container();
  readonly shadow: Sprite;
  private readonly squashC = new Container();
  private readonly rig = new Container();
  private readonly art: FishArt;
  private readonly overlay = new Container();
  private shell: Shell | null = null;
  private googly: Container | null = null;
  private googlyPupils: Graphics[] = [];
  private readonly stars: Graphics[] = [];
  private readonly badge: Graphics;
  private readonly sweat: Graphics;
  private readonly bubs: Graphics[] = [];
  private readonly hurryGlow: Sprite;
  private readonly sq = new Squash();
  private readonly pose: FishPose = {
    t: 0, dt: 0, swim: 0, wag: 0, lookX: 1, lookY: 0, mouth: 0, lidTop: 0, lidBot: 0, angry: 0, worry: 0,
    eye: 'normal', coil: 0, crackle: 0, charge: 0, rest: 0, spin: 0, pant: 0, headTurn: 0, flat: 0, lod: 0,
  };
  private t = 0;
  private flip = 1;
  private tilt = 0;
  private swim = 0;
  private lookX = 1;
  private lookY = 0;
  private mouth = 0;
  private rage = 0;
  private blinkT: number;
  private blink = 0;
  private chomp = 0;
  private appear = 1;
  private lastState = '';
  private spin = 0;
  private restK = 0;
  private coil = 0;
  /** Seconds since this view saw the current state (view-side clock). */
  private stT = 0;
  private lastStateT = 0;

  constructor(readonly id: number, readonly kind: EnemyKind, private readonly phase: number) {
    const c = sharedCtx();
    this.art = makeArt(kind);
    this.shadow = new Sprite(softTexture());
    this.shadow.anchor.set(0.5);
    this.shadow.tint = 0x00121c;
    this.hurryGlow = new Sprite(glowTexture());
    this.hurryGlow.anchor.set(0.5);
    this.hurryGlow.tint = 0xff4030;
    this.hurryGlow.blendMode = 'add';
    this.hurryGlow.width = this.hurryGlow.height = 76;
    this.hurryGlow.visible = false;
    this.badge = new Graphics(c.badge);
    this.badge.visible = false;
    this.sweat = new Graphics(c.sweat);
    this.sweat.visible = false;
    for (let i = 0; i < 3; i++) {
      const s = new Graphics(c.star);
      s.visible = false;
      this.stars.push(s);
      const b = new Graphics(c.bub);
      b.visible = false;
      this.bubs.push(b);
    }
    this.rig.addChild(this.art.root);
    this.squashC.addChild(this.rig);
    this.overlay.addChild(...this.bubs, ...this.stars, this.sweat, this.badge);
    this.root.addChild(this.hurryGlow, this.squashC, this.overlay);
    this.blinkT = 1 + hash01(id) * 3;
    this.spin = phase * 6;
  }

  /** Event hooks from index.ts. */
  punch(x: number, y: number): void {
    this.sq.punch(x, y);
  }
  snap(): void {
    this.chomp = 0.45;
  }
  reappear(): void {
    this.appear = 0;
    this.sq.reset();
  }

  private ensureShell(v: 'capture' | 'trap'): Shell {
    if (!this.shell) {
      this.shell = new Shell(v);
      this.root.addChildAt(this.shell.back, 1);
      this.root.addChildAt(this.shell.front, this.root.getChildIndex(this.squashC) + 1);
    }
    this.shell.setVariant(v);
    return this.shell;
  }

  private ensureGoogly(): Container {
    if (!this.googly) {
      const c = sharedCtx();
      this.googly = new Container();
      for (let i = 0; i < 2; i++) {
        const e = new Container();
        const w = new Graphics(c.googly);
        const p = new Graphics(c.pupil);
        e.addChild(w, p);
        this.googlyPupils.push(p);
        this.googly.addChild(e);
      }
      this.overlay.addChild(this.googly);
    }
    return this.googly;
  }

  update(e: EnemyState, f: FishFrame): void {
    const dt = f.dt;
    const st = e.state;
    // A new state, or the same state restarted (its sim clock jumped back).
    if (st !== this.lastState || e.stateT + 0.05 < this.lastStateT) {
      this.onEnter(st);
      this.lastState = st;
      this.stT = 0;
    }
    this.lastStateT = e.stateT;
    this.stT += dt;
    const berserk = e.berserk;
    const rate = berserk ? 1.6 : 1;
    this.t += dt * rate;
    const t = this.t;
    const P = this.pose;
    const look = LOOK[this.kind];
    const isWhirl = this.kind === 'whirl';

    // ---------------------------------------------------------- facing
    if (e.facing.x !== 0) this.flip = approach(this.flip, e.facing.x, dt * 11);
    const flipSign = this.flip >= 0 ? 1 : -1;
    // Vertical facing tilts the body nose-up / nose-down. Exceptions: Whirl is
    // radial, a squished fish lies flat on the bubble, and a coiling Voltz
    // stays level so its S-spring reads (its head alone turns to the push).
    const level = isWhirl || st === 'squished' || (this.kind === 'voltz' && st === 'windup' && !!e.windup?.push);
    const tiltTarget = !level && e.facing.y !== 0 ? e.facing.y * 0.55 * flipSign : 0;
    this.tilt = st === 'squished' ? 0 : lerp(this.tilt, tiltTarget, damp(12, dt));
    // Look at Clawd (eyes follow him), eased.
    let lx = f.player.x - f.pos.x, ly = f.player.y - f.pos.y;
    const ll = Math.hypot(lx, ly);
    if (ll > 1) {
      lx /= ll;
      ly /= ll;
    } else {
      lx = e.facing.x;
      ly = e.facing.y;
    }
    if (st === 'windup' || st === 'charge') {
      lx = e.facing.x;
      ly = e.facing.y;
    }
    const lxa = isWhirl ? lx : lx * flipSign;
    this.lookX = lerp(this.lookX, lxa, damp(8, dt));
    this.lookY = lerp(this.lookY, ly, damp(8, dt));

    // ---------------------------------------------------------- baseline pose
    const moving = e.moving;
    this.swim = lerp(this.swim, moving ? 1 : 0.25, damp(6, dt));
    P.wag += dt * rate * (moving ? 6 + e.speed * 1.8 : 3.2);
    P.t = t;
    P.dt = dt;
    P.swim = this.swim;
    P.lookX = this.lookX;
    P.lookY = this.lookY;
    P.lidTop = look.lidTop;
    P.lidBot = look.lidBot;
    P.angry = 0;
    P.worry = 0;
    P.eye = 'normal';
    P.charge = 0;
    P.rest = 0;
    P.pant = 0;
    P.crackle = 0;
    P.headTurn = 0;
    P.flat = 0;
    P.lod = moving ? 0 : 1 / 30;
    let coilTarget = 0;
    let mouthTarget = 0;
    let bob = Math.sin(t * 3.6 + this.phase * 6) * 1.3;
    let lift = -4; // fish hover a little above the floor
    let rot = 0;
    let artScale = look.scale;
    let shellOn: 'capture' | 'trap' | null = null;
    let shellWarn = 0;
    let shadowK = 1;
    let shadowDY = 17;
    this.sq.tx = 0;
    this.sq.ty = 0;
    let badge = false;
    let starsOn = false;
    let sweatOn = false;
    let bubsOn = false;
    let googlyOn = false;
    let ox = 0, oy = 0;

    if (st === 'wander') {
      P.lidTop = look.lidTop + (this.kind === 'gnasher' ? 0.1 : 0.05);
      bob *= 1.2;
      if (moving) {
        const ax = Math.abs(e.moveDir.x);
        this.sq.tx = ax * 0.04 - (1 - ax) * 0.03;
        this.sq.ty = (1 - ax) * 0.04 - ax * 0.03;
      }
    } else if (st === 'chase') {
      P.lidTop = Math.max(0, look.lidTop - 0.18);
      P.angry = 0.75;
      mouthTarget = this.kind === 'gnasher' ? 0.18 + 0.12 * Math.sin(t * 9) : this.kind === 'voltz' ? 0.25 : 0.1;
      if (moving) {
        const ax = Math.abs(e.moveDir.x);
        this.sq.tx = ax * 0.08 - (1 - ax) * 0.05;
        this.sq.ty = (1 - ax) * 0.08 - ax * 0.05;
      }
      rot = isWhirl ? 0 : 0.06 * flipSign * (moving ? 1 : 0.3);
      bob *= 0.6;
    } else if (st === 'windup' && e.windup) {
      const total = e.stateTotal > 0 ? e.stateTotal : e.windup.push ? ENEMY_PARAMS[this.kind].pushWind : ENEMY_PARAMS[this.kind].popWind;
      const k = clamp01(e.stateT / total);
      const d = e.windup.dir;
      const ax = Math.abs(d.x), ay = Math.abs(d.y);
      if (e.windup.push) {
        P.angry = 1;
        P.lidTop = Math.max(0, look.lidTop - 0.25);
        // Brace: compress along the push axis, bulge across, lean back.
        ox = -d.x * 4 * k;
        oy = -d.y * 4 * k;
        if (this.kind === 'voltz') {
          coilTarget = k;
          P.crackle = 0.35 + 0.65 * k;
          P.lod = 0;
          // Level body, head turned toward a vertical push.
          P.headTurn = d.y * 0.6 * smooth(0, 0.4, k);
          ox = -d.x * 4 * k;
          oy = -d.y * 2.5 * k;
        } else {
          this.sq.tx = -ax * 0.2 * k + ay * 0.1 * k;
          this.sq.ty = -ay * 0.2 * k + ax * 0.1 * k;
          badge = true;
          const shake = Math.sin(t * 55) * 1.2 * k;
          ox += shake * (1 - ax);
          oy += shake * ax;
        }
      } else {
        // Pop: a quick snapping bite / nibble at the bubble.
        const chew = 0.5 + 0.5 * Math.sin(e.stateT * (this.kind === 'gnasher' ? 20 : 30));
        mouthTarget = chew;
        P.lidTop = this.kind === 'gnasher' ? 0.35 : look.lidTop;
        ox = d.x * (2 + chew * 2.5);
        oy = d.y * (2 + chew * 2.5);
      }
      bob *= 0.3;
    } else if (st === 'charge') {
      const k = clamp01(e.stateT / (e.stateTotal > 0 ? e.stateTotal : SPITZ_CHARGE_TIME));
      P.charge = smooth(0, 0.85, k);
      P.angry = 0.6;
      P.lidTop = 0.3;
      P.lidBot = 0.3;
      if (e.aim) {
        ox = -e.aim.dir.x * 3 * k;
        oy = -e.aim.dir.y * 3 * k;
      }
      bob *= 0.4;
    } else if (st === 'rest') {
      const total = e.stateTotal > 0 ? e.stateTotal : WHIRL_REST_TIME;
      const k = smooth(0, 0.12, e.stateT) * (1 - smooth(total - 0.15, total, e.stateT));
      this.restK = k;
      P.rest = k;
      P.pant = k;
      P.worry = 0.5 * k;
      bubsOn = k > 0.2;
      sweatOn = k > 0.4;
      bob *= 0.4;
      lift = -2;
    } else if (st === 'stunned') {
      P.eye = 'spiral';
      mouthTarget = 0.55;
      starsOn = true;
      rot = Math.sin(t * 7) * 0.16;
      this.swim = lerp(this.swim, 0, damp(8, dt));
      bob = Math.sin(t * 2.5) * 0.8;
      lift = -1;
      if (this.kind === 'whirl') P.rest = 0.3;
    } else if (st === 'captured' || st === 'trapped') {
      const trapped = st === 'trapped';
      shellOn = trapped ? 'trap' : 'capture';
      artScale = 0.72;
      P.eye = 'wide';
      P.worry = 1;
      mouthTarget = trapped ? 0.35 + 0.3 * Math.sin(t * 13) : 0.35;
      this.swim = trapped ? 1 : 0.65;
      P.wag += dt * (trapped ? 14 : 4);
      rot = trapped ? Math.sin(t * 11) * 0.18 : Math.sin(t * 1.3 + this.phase * 5) * 0.35;
      bob = Math.sin(t * 2.2 + this.phase * 4) * 2.2;
      lift = -8;
      shadowK = 1.15;
      shadowDY = 24;
      sweatOn = trapped || e.stateLeft < 2.2;
      if (trapped) P.lod = 0;
      if (e.stateLeft > 0 && e.stateLeft < 1.5) shellWarn = 1;
      if (this.kind === 'whirl') P.spin = this.spin;
    } else if (st === 'squished') {
      googlyOn = true;
      P.eye = 'closed';
      P.flat = Math.min(1, this.stT / 0.09);
      P.lod = Infinity;
      mouthTarget = 0.8;
      this.swim = 0;
      bob = 0;
      lift = 0;
      shadowK = 0;
    } else if (st === 'hatching') {
      // The egg bubble (bubbles + fx) shatters on 'hatch'; the fish springs
      // out of it from the silhouette's size: a stretched pop with overshoot,
      // eyes squeezed shut, then a surprised wide-eyed blink and a shake-off.
      const u = this.stT;
      const grow = clamp01(u / 0.3);
      artScale *= lerp(0.55, 1, easeOutBack(grow, 3.2));
      P.eye = u < 0.12 ? 'closed' : u < 0.36 ? 'wide' : 'normal';
      P.lidTop = u < 0.36 ? 0 : look.lidTop;
      mouthTarget = u > 0.1 && u < 0.4 ? 0.5 : 0;
      const shake = smooth(0.26, 0.32, u) * (1 - smooth(0.42, 0.55, u));
      rot = Math.sin(u * 46) * 0.16 * shake;
      ox = Math.sin(u * 46 + 1) * 1.2 * shake;
      shadowK = 0.4 + 0.6 * grow;
      lift = -4 * grow;
      bob *= grow;
    }

    // Hurry berserk: angry, red-tinged, faster.
    this.rage = lerp(this.rage, berserk ? 1 : 0, damp(3, dt));
    if (this.rage > 0.02 && P.eye === 'normal') {
      P.angry = Math.max(P.angry, this.rage);
      P.lidTop = Math.max(0, P.lidTop - 0.15 * this.rage);
    }
    this.rig.tint = this.rage > 0.02 ? mix(0xffffff, 0xff9a8c, this.rage * 0.7) : 0xffffff;
    this.hurryGlow.visible = this.rage > 0.05 && st !== 'squished' && st !== 'captured' && st !== 'trapped';
    if (this.hurryGlow.visible) this.hurryGlow.alpha = this.rage * (0.22 + 0.1 * Math.sin(t * 9));

    // Blink (never while the eye has a special mode).
    this.blinkT -= dt;
    if (this.blinkT <= 0) {
      this.blink = 1;
      this.blinkT = 1.8 + hash01(this.id + t) * 3.2;
    }
    this.blink = Math.max(0, this.blink - dt * 7);
    if (P.eye === 'normal' && this.blink > 0) P.lidTop = Math.max(P.lidTop, Math.min(1, this.blink * 1.6));

    // Mouth: event chomp snaps it shut hard.
    if (this.chomp > 0) {
      this.chomp -= dt;
      mouthTarget = this.chomp > 0.25 ? 1 : 0;
    }
    this.mouth = lerp(this.mouth, mouthTarget, damp(22, dt));
    P.mouth = this.mouth;
    this.coil = lerp(this.coil, coilTarget, damp(14, dt));
    P.coil = this.coil;
    if (st !== 'rest') this.restK = 0;

    // Whirl spin: races when moving, idles slowly, nearly stops at rest.
    if (isWhirl) {
      const sp = st === 'rest' ? 0.4 : st === 'stunned' ? 5 : st === 'captured' || st === 'trapped' ? 1 : moving ? 9 * rate : 1.4;
      this.spin += dt * sp * (e.facing.x < 0 ? -1 : 1);
      P.spin = this.spin;
    }

    // ---------------------------------------------------------- transforms
    this.sq.step(dt);
    this.appear = Math.min(1, this.appear + dt * 4);
    const ap = this.appear < 1 ? Math.max(0.05, elastic(this.appear)) : 1;
    this.root.position.set(f.pos.x, f.pos.y);
    // Squished stacks: the fish pressed on the bubble draws over the ones
    // further out, so every pair of googly eyes stays visible.
    this.root.zIndex = (Number.isNaN(f.bubbleY) ? f.pos.y : Math.max(f.pos.y, f.bubbleY + 3) - f.stack * 0.01) + 0.5;
    this.rig.scale.set(isWhirl ? artScale : this.flip * artScale, artScale);
    if (!isWhirl && Math.abs(this.flip) < 0.999) {
      // Mid-turn: squash a little so the flip reads as a turn, not a pop.
      this.rig.scale.y = artScale * (1 + (1 - Math.abs(this.flip)) * 0.12);
    }
    this.rig.rotation = this.tilt + rot;
    this.art.pose(P);

    if (googlyOn) {
      // Pancake: flattened along the push axis, slightly widened across it
      // (fins fold, see FishPose.flat) so it stays inside the bubble's span,
      // and pressed a couple of pixels into the bubble film.
      const d = e.squashDir;
      const ax = Math.abs(d.x) > 0 ? 1 : 0;
      const k = Math.min(1, this.stT / 0.09);
      const jig = Math.sin(this.stT * 34) * Math.exp(-this.stT * 5) * 0.12;
      // Across the push axis: a fish crushed sideways spreads up to 1.16× its
      // height; one crushed from above / below lies along its length, which
      // is squeezed to fit the bubble face.
      const across = ax ? 1.16 : Math.min(1.1, PANCAKE_SPAN / look.len);
      const thin = lerp(1, 0.3, k) * (1 - jig), wide = lerp(1, across, k) * (1 + jig * 0.6);
      this.squashC.scale.set(ax ? thin : wide, ax ? wide : thin);
      this.squashC.position.set(-d.x * 2 * k, -d.y * 2 * k);
      this.rig.rotation = 0;
    } else {
      this.squashC.scale.set((1 + this.sq.x) * ap, (1 + this.sq.y) * ap);
      this.squashC.position.set(ox, oy + lift + bob);
    }

    // Shell.
    if (shellOn) {
      const s = this.ensureShell(shellOn);
      s.back.visible = s.front.visible = true;
      s.back.position.set(0, lift + bob - 1);
      s.front.position.copyFrom(s.back.position);
      s.update(t, -1, shellWarn, 0);
    } else if (this.shell) {
      this.shell.back.visible = this.shell.front.visible = false;
    }

    // Overlays.
    const headY = lift + bob - 24 * (artScale / look.scale);
    this.badge.visible = badge;
    if (badge) {
      const pulse = 1 + 0.18 * Math.abs(Math.sin(t * 14));
      this.badge.scale.set(pulse);
      this.badge.position.set(0, headY - 4);
    }
    for (let i = 0; i < 3; i++) {
      const s = this.stars[i];
      s.visible = starsOn;
      if (starsOn) {
        const a = t * 4.5 + (i * Math.PI * 2) / 3;
        const depth = Math.sin(a);
        s.position.set(Math.cos(a) * 15, headY - 4 + depth * 4.5);
        s.scale.set(0.8 + depth * 0.25);
        s.rotation = t * 3;
        s.alpha = 0.75 + 0.25 * depth;
      }
      const b = this.bubs[i];
      b.visible = bubsOn;
      if (bubsOn) {
        const u = (t * 0.9 + i / 3) % 1;
        const a = t * 3 + i * 2.1;
        b.position.set(Math.cos(a) * 9 * (1 - u * 0.4) + (i - 1) * 4, headY + 4 - u * 18);
        b.scale.set(0.6 + u * 0.7);
        b.alpha = Math.min(1, (1 - u) * 2.2) * Math.min(1, u * 6) * this.restK;
      }
    }
    this.sweat.visible = sweatOn && Math.sin(t * 2.6 + this.phase * 9) > -0.4;
    if (this.sweat.visible) {
      const u = (t * 1.3) % 1;
      this.sweat.position.set(-flipSign * 15, headY + 10 + u * 6);
      this.sweat.alpha = 1 - u * 0.6;
    }

    if (googlyOn) {
      const g = this.ensureGoogly();
      g.visible = true;
      const d = e.squashDir;
      const horiz = Math.abs(d.x) > 0;
      const out = 2;
      const [e0, e1] = g.children as Container[];
      // Fish stacked further out on the same bubble put their eyes off-centre
      // so neighbours' googly eyes never sit on top of each other.
      const stack = f.stack > 0 ? (f.stack % 2 === 1 ? 5 : -5) : 0;
      if (horiz) {
        e0.position.set(d.x * out, -6.5 + stack);
        e1.position.set(d.x * out + d.x * 1.5, 5.5 + stack);
      } else {
        e0.position.set(-6.5 + stack, d.y * out);
        e1.position.set(5.5 + stack, d.y * out + d.y * 1.5);
      }
      const pop = Math.min(1, this.stT / 0.12);
      e0.scale.set(easeOutBack(pop, 3) * (f.stack > 0 ? 0.86 : 1));
      e1.scale.set(easeOutBack(pop, 3) * 0.86 * (f.stack > 0 ? 0.86 : 1));
      this.googlyPupils.forEach((p, i) => {
        const j = t * (29 + i * 7) + i * 2;
        p.position.set(Math.sin(j) * 2.1 + d.x * 0.8, Math.cos(j * 0.83) * 2.1 + 0.6 + d.y * 0.8);
      });
    } else if (this.googly) this.googly.visible = false;

    // Contact shadow (decals).
    const sh = this.shadow;
    sh.visible = shadowK > 0.01;
    if (sh.visible) {
      const hover = -(lift + bob);
      sh.position.set(f.pos.x, f.pos.y + shadowDY);
      sh.width = look.shadowW * shadowK * (1 - hover * 0.012);
      sh.height = 13 * shadowK * (1 - hover * 0.01);
      sh.alpha = 0.42 * (1 - hover * 0.02) * ap;
    }
  }

  private onEnter(st: string): void {
    if (st === 'stunned') this.sq.punch(3, -3);
    else if (st === 'windup') this.sq.punch(-1.5, 1.5);
    else if (st === 'chase' && this.lastState === 'wander') this.sq.punch(1.5, -1.5);
    else if (st === 'charge') this.sq.punch(-1, 2);
    else if (st === 'hatching') this.sq.punch(-3.5, 4.5);
    else if (this.lastState === 'captured' || this.lastState === 'trapped' || this.lastState === 'stunned') this.sq.punch(4, -4);
  }

  /** Spitz aim line along its locked axis (drawn by index into a floor-level Graphics). */
  drawAim(g: Graphics, e: EnemyState, pos: Vec2, time: number): void {
    if (e.state !== 'charge' || !e.aim) return;
    const k = clamp01(e.stateT / (e.stateTotal > 0 ? e.stateTotal : SPITZ_CHARGE_TIME));
    const d = e.aim.dir;
    const len = Math.max(0.5, e.aim.cells) * CELL;
    const sx = pos.x + d.x * 26, sy = pos.y + d.y * 26;
    const ex = pos.x + d.x * len, ey = pos.y + d.y * len;
    const a = smooth(0, 0.35, k);
    const L = Math.max(0, len - 26);
    // Lane wash.
    const hw = 15;
    if (d.x !== 0) g.rect(Math.min(sx, ex), sy - hw, Math.abs(ex - sx), hw * 2);
    else g.rect(sx - hw, Math.min(sy, ey), hw * 2, Math.abs(ey - sy));
    g.fill({ color: 0xc0f7ff, alpha: 0.07 * a });
    // Marching dots.
    const gap = 11;
    const off = (time * 70) % gap;
    for (let s = off; s < L * Math.min(1, k * 2.5); s += gap) {
      const x = sx + d.x * s, y = sy + d.y * s;
      const fade = 1 - (s / L) * 0.5;
      g.circle(x, y, 3.3).fill({ color: 0x062430, alpha: 0.35 * a * fade });
      g.circle(x, y, 2.1).fill({ color: 0xc0f7ff, alpha: 0.95 * a * fade });
    }
    // Target reticle at the end of the clear lane.
    if (k > 0.3) {
      const r = 10 + 3 * Math.sin(time * 14);
      const ra = smooth(0.3, 0.6, k);
      g.circle(ex, ey, r).stroke({ width: 4, color: 0x062430, alpha: 0.35 * ra });
      g.circle(ex, ey, r).stroke({ width: 2, color: 0xc0f7ff, alpha: 0.95 * ra });
      for (let i = 0; i < 4; i++) {
        const an = (i * Math.PI) / 2 + time * 2;
        g.moveTo(ex + Math.cos(an) * (r + 2), ey + Math.sin(an) * (r + 2))
          .lineTo(ex + Math.cos(an) * (r + 6), ey + Math.sin(an) * (r + 6))
          .stroke({ width: 2, color: 0xc0f7ff, alpha: 0.9 * ra, cap: 'round' });
      }
    }
  }

  destroy(): void {
    destroyTree(this.root);
    this.shadow.destroy();
  }
}

export { SHELL_R };
export type { EyeMode };
