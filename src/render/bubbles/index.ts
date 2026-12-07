/**
 * src/render/bubbles/index.ts — bubbles (every kind, incl. dynamite, jewels,
 * eggs and their contents), Spitz trap bubbles (state.projectiles), air bubbles
 * (state.airs), the lit-dynamite danger floor, jewel links, speed streaks and
 * Clawd's push/pop target hint.
 *
 * Owner: bubbles+fx agent (src/render/bubbles/ and src/render/fx/).
 *
 * Look: each bubble is one Container in `entities` (y-sorted) holding
 *   lens (refracted seabed snapshot, see lens.ts) → tinted glass body →
 *   contents → two counter-rotating thin-film layers → gloss → flash/glint.
 * All layers are shared pre-rendered textures (textures.ts) and the lens
 * meshes are force-batched, so a full board stays at a few draw calls.
 * Motion: a damped 2D squash spring per bubble (launch stretch, impact
 * squash, bounce, settle wobble, sympathetic jiggle of neighbours), breathing,
 * elastic spawn pop-in, fuse/hatch jitter, and a short pop-out when removed.
 *
 * Layers: entities (bubbles, trap bubbles, air bubbles), danger (blast floor,
 * also refracted by the lenses; target hint), decals (contact shadows),
 * bubbleOverlay (jewel links, speed lines). Particles go through the shared
 * fx particle system (fx/particles.ts).
 */

import { Container, Graphics, Sprite, TilingSprite, type Texture } from 'pixi.js';
import {
  BUBBLE_R,
  CELL,
  EGG_CRACK_STAGES,
  ENEMY_INFO,
  EXTRA_COLORS,
  FIELD_H,
  FIELD_W,
  H,
  PALETTE,
  W,
  eggVisibility,
} from '../../sim/constants';
import type { SimEventOf } from '../../sim/events';
import { lerpPos } from '../../sim/grid';
import type { AirBubbleState, BiomeId, BubbleKind, BubbleState, Dir, GameState, ProjectileState, Vec2 } from '../../sim/types';
import type { RenderContext, RenderModule } from '../context';
import { flare, fuseSpark, ring, sparks, stars } from '../fx/effects';
import { getParticles, rand, TAU } from '../fx/particles';
import { createLens, SeabedSnapshot, type Lens } from './lens';
import { setBakeRenderer } from './raster';
import { BIGDYN_STICKS, DYN_STICK, buildBubbleTextures, readTexturePixels, stickTop, type BubbleTextures, type GlassKind } from './textures';

const R = BUBBLE_R;
const SPRING_K = 340;
const SPRING_D = 13;
const POP_OUT = 0.09;

/**
 * Lens tint per biome: the refracted seabed is a little darker and cooler than
 * the floor around it (light is lost in the glass). Bright floors need more,
 * so a white bubble never turns into a flat porcelain disc.
 */
const LENS_TINT: Record<BiomeId, number> = { shallows: 0xbfd5df, reef: 0xd3e3ea, wreck: 0xdbe8ee, abyss: 0xe8f2f6 };

/** Pip colours (blue / purple bubbles). */
const PIP_TINT: Partial<Record<BubbleKind, number>> = { blue: 0x8fe0ff, purple: 0xff9cf4 };
/** Pip positions (bubble-local px) for 1, 2 and 3 bounces. */
const PIP_LAYOUT: Array<Array<[number, number]>> = [
  [[0, 1]],
  [[-7, 6], [7, -6]],
  [[0, -9], [-9, 6], [9, 6]],
];

function elastic(x: number): number {
  if (x >= 1) return 1;
  if (x <= 0) return 0;
  return 2 ** (-10 * x) * Math.sin((x * 10 - 0.75) * (TAU / 3)) + 1;
}

// ------------------------------------------------------------------ sprite records

interface Spring {
  sx: number;
  sy: number;
  vx: number;
  vy: number;
}

interface BubbleSprite {
  id: number;
  kind: BubbleKind | null;
  root: Container;
  body: Container;
  lens: Lens;
  glass: Sprite;
  inner: Sprite;
  contents: Container;
  filmA: Sprite;
  filmB: Sprite;
  gloss: Sprite;
  flash: Sprite;
  glint: Sprite;
  shadow: Sprite;
  // kind specific
  pips: Sprite[];
  sockets: Sprite[];
  /** Per pip: time since it was lost (pops and fades), -1 = alive. */
  pipLost: number[];
  stick: Sprite | null;
  wick: Graphics | null;
  fuseRing: Graphics | null;
  fuseSpark: Sprite | null;
  fuseGlow: Sprite | null;
  gem: Sprite | null;
  lockRing: Sprite | null;
  fishSil: Sprite | null;
  fishCol: Sprite | null;
  crack: Sprite | null;
  // animation
  spring: Spring;
  flashA: number;
  spawnT: number;
  wasHidden: boolean;
  bounces: number;
  locked: boolean;
  joined: boolean;
  pulse: number;
  lockT: number;
  glintT: number;
  glintNext: number;
  phase: number;
  x: number;
  y: number;
  sx: number;
  sy: number;
  wasLit: boolean;
  popOut: number;
}

interface SmallSprite {
  id: number;
  root: Container;
  body: Container;
  halo: Sprite | null;
  icon: Sprite | null;
  filmA: Sprite;
  filmB: Sprite;
  shadow: Sprite;
  spawnT: number;
  key: string;
  popOut: number;
  x: number;
  y: number;
}

export async function createBubbles(ctx: RenderContext): Promise<RenderModule> {
  // Optional generated film texture; procedural fallback otherwise.
  let filmImage: ImageData | null = null;
  try {
    const t = ctx.assets.has('bubble_film') ? await ctx.assets.get('bubble_film') : null;
    if (t) filmImage = readTexturePixels(t);
  } catch {
    filmImage = null;
  }
  setBakeRenderer(ctx.app.renderer);
  const tex: BubbleTextures = buildBubbleTextures(filmImage);
  const fx = getParticles(ctx);

  // ---------------------------------------------------------------- layers
  const shadowRoot = new Container({ label: 'bubbles.shadows' });
  ctx.layers.decals.addChild(shadowRoot);
  const dangerRoot = new Container({ label: 'bubbles.danger' });
  const dangerG = new Graphics({ label: 'bubbles.danger.floor' });
  const stripePool: TilingSprite[] = [];
  const stripeRoot = new Container({ label: 'bubbles.danger.stripes' });
  dangerRoot.addChild(dangerG, stripeRoot);
  const hint = new Graphics({ label: 'bubbles.hint' });
  ctx.layers.danger.addChild(dangerRoot, hint);
  const overlay = new Container({ label: 'bubbles.overlay' });
  ctx.layers.bubbleOverlay.addChild(overlay);
  const linkRoot = new Container({ label: 'bubbles.links' });
  const streakRoot = new Container({ label: 'bubbles.streaks' });
  overlay.addChild(streakRoot, linkRoot);
  const entities = ctx.layers.entities;

  // Seabed snapshot for the lenses.
  // Its resolution follows the screen (sharper refraction on big displays) but
  // drops at 'low' adaptive quality.
  const snapRes = () => {
    const q = ctx.getApp().quality;
    const cap = q === 'low' ? 0.75 : q === 'medium' ? 1.25 : 2;
    return Math.max(0.5, Math.min(cap, ctx.view.dpr * ctx.view.scale * 0.85));
  };
  const snapshot = new SeabedSnapshot(snapRes());
  ctx.appEvents.on('resize', () => snapshot.setResolution(snapRes()));
  ctx.appEvents.on('quality', () => snapshot.setResolution(snapRes()));

  // ---------------------------------------------------------------- bubble sprites
  const sprites = new Map<number, BubbleSprite>();
  const pool: BubbleSprite[] = [];
  const dying: BubbleSprite[] = [];
  const popping = new Set<number>();
  const pendingInflate = new Set<number>();

  const mk = (t: Texture, alpha = 1): Sprite => {
    const s = new Sprite(t);
    s.anchor.set(0.5);
    s.alpha = alpha;
    return s;
  };

  function newBubbleSprite(): BubbleSprite {
    const root = new Container({ label: 'bubble' });
    const body = new Container({ label: 'bubble.body' });
    const lens = createLens(snapshot.texture);
    const glass = mk(tex.glass.white);
    const inner = mk(tex.glow, 0);
    inner.scale.set(0.9);
    const contents = new Container({ label: 'bubble.contents' });
    const filmA = mk(tex.film[0], 0.95);
    const filmB = mk(tex.film[1], 0.7);
    const gloss = mk(tex.gloss);
    const flash = mk(tex.disc, 0);
    const glint = mk(tex.star, 0);
    glint.position.set(-10, -12);
    body.addChild(lens.mesh, glass, inner, contents, filmA, filmB, gloss, flash, glint);
    root.addChild(body);
    const shadow = mk(tex.shadow, 0.8);
    return {
      id: 0, kind: null, root, body, lens, glass, inner, contents, filmA, filmB, gloss, flash, glint, shadow,
      pips: [], sockets: [], pipLost: [], stick: null, wick: null, fuseRing: null, fuseSpark: null, fuseGlow: null, gem: null, lockRing: null,
      fishSil: null, fishCol: null, crack: null,
      spring: { sx: 0, sy: 0, vx: 0, vy: 0 }, flashA: 0, spawnT: 1, wasHidden: false, bounces: 0, locked: false, joined: false,
      pulse: 0, lockT: 0, glintT: 0, glintNext: 2, phase: 0, x: 0, y: 0, sx: 1, sy: 1, wasLit: false, popOut: 0,
    };
  }

  function clearContents(s: BubbleSprite): void {
    for (const c of s.contents.removeChildren()) c.destroy();
    // These live outside `contents` (crack/lock ring on the shell, fuse ring unsquashed).
    s.crack?.destroy();
    s.lockRing?.destroy();
    s.fuseRing?.destroy();
    s.pips = [];
    s.sockets = [];
    s.pipLost = [];
    s.stick = s.wick = s.fuseRing = s.fuseSpark = s.fuseGlow = s.gem = s.lockRing = s.fishSil = s.fishCol = s.crack = null;
  }

  function buildContents(s: BubbleSprite, b: BubbleState): void {
    clearContents(s);
    s.kind = b.kind;
    const glassKind: GlassKind = b.kind;
    s.glass.texture = tex.glass[glassKind];
    s.inner.alpha = 0;
    s.filmA.alpha = b.kind === 'blue' || b.kind === 'purple' ? 0.75 : 0.95;
    s.filmB.alpha = b.kind === 'blue' || b.kind === 'purple' ? 0.5 : 0.7;
    s.bounces = b.bounces;
    s.locked = b.locked;
    s.joined = b.joined;
    const c = s.contents;
    switch (b.kind) {
      case 'blue':
      case 'purple': {
        for (let i = 0; i < Math.max(1, b.maxBounces); i++) {
          const so = mk(tex.pipSocket);
          const p = mk(tex.pip[b.kind]);
          s.sockets.push(so);
          s.pips.push(p);
          s.pipLost.push(i < b.bounces ? -1 : 1);
          c.addChild(so, p);
        }
        break;
      }
      case 'dyn':
      case 'bigdyn': {
        s.fuseGlow = mk(tex.glow, 0);
        s.fuseGlow.tint = b.kind === 'dyn' ? 0xff6a3a : 0xc86bff;
        s.fuseGlow.scale.set(1.1);
        s.stick = mk(b.kind === 'dyn' ? tex.dyn : tex.bigdyn);
        s.wick = new Graphics();
        s.fuseSpark = mk(tex.star, 0);
        c.addChild(s.fuseGlow, s.stick, s.wick, s.fuseSpark);
        s.wasLit = false;
        drawWick(s, b, 1, false);
        break;
      }
      case 'jewel': {
        s.inner.tint = PALETTE.jewel;
        s.gem = mk(b.locked ? tex.jewelLocked : tex.jewel);
        c.addChild(s.gem);
        break;
      }
      case 'egg': {
        if (b.egg) {
          s.fishSil = mk(tex.fishSil[b.egg.type]);
          s.fishCol = mk(tex.fish[b.egg.type]);
          s.inner.tint = ENEMY_INFO[b.egg.type].color;
          c.addChild(s.fishSil, s.fishCol);
        }
        s.crack = mk(tex.cracks[0], 0);
        // Cracks sit on the shell surface: above the film, below the gloss.
        s.body.addChildAt(s.crack, s.body.getChildIndex(s.gloss));
        break;
      }
      default:
        break;
    }
  }

  function wickPoints(b: BubbleState): { ax: number; ay: number; bx: number; by: number; cx: number; cy: number } {
    let a: { x: number; y: number };
    if (b.kind === 'dyn') a = stickTop(DYN_STICK.cx, DYN_STICK.cy, DYN_STICK.rot, 1);
    else {
      const m = BIGDYN_STICKS[2];
      a = stickTop(m.cx, m.cy, m.rot, m.s);
    }
    return { ax: a.x, ay: a.y, bx: a.x + 1.5, by: a.y - 5, cx: a.x + 6.5, cy: a.y - 7.5 };
  }

  /** Draw the wick up to fraction f (1 = full) and return the tip position. */
  function drawWick(s: BubbleSprite, b: BubbleState, f: number, lit: boolean): Vec2 {
    const g = s.wick!;
    const w = wickPoints(b);
    g.clear();
    const steps = 8;
    const n = Math.max(1, Math.round(steps * f));
    let tx = w.ax;
    let ty = w.ay;
    const pts: number[] = [w.ax, w.ay];
    for (let i = 1; i <= n; i++) {
      const t = (i / steps) * (f * steps / n);
      const u = 1 - t;
      tx = u * u * w.ax + 2 * u * t * w.bx + t * t * w.cx;
      ty = u * u * w.ay + 2 * u * t * w.by + t * t * w.cy;
      pts.push(tx, ty);
    }
    g.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
    g.stroke({ width: 3.2, color: PALETTE.ink, cap: 'round', join: 'round' });
    g.moveTo(pts[0], pts[1]);
    for (let i = 2; i < pts.length; i += 2) g.lineTo(pts[i], pts[i + 1]);
    g.stroke({ width: 1.8, color: 0x8a5a36, cap: 'round', join: 'round' });
    if (!lit) g.circle(tx, ty, 1.3).fill(0xd8c2a0);
    return { x: tx, y: ty };
  }

  function acquire(b: BubbleState): BubbleSprite {
    const s = pool.pop() ?? newBubbleSprite();
    s.id = b.id;
    s.kind = null;
    s.phase = b.phase;
    s.spring.sx = s.spring.sy = s.spring.vx = s.spring.vy = 0;
    s.flashA = 0;
    s.pulse = 0;
    s.lockT = 0;
    s.popOut = 0;
    s.glintT = 0;
    s.glintNext = 1 + b.phase * 6;
    s.root.visible = true;
    s.root.alpha = 1;
    s.shadow.visible = true;
    // Pooled sprites must not carry visual state over from their last bubble.
    s.glint.alpha = 0;
    s.inner.scale.set(0.9);
    s.inner.tint = 0xffffff;
    s.flash.alpha = 0;
    s.body.scale.set(1);
    // Pop in if it is new (round start ripple, inflate) or still hidden.
    s.spawnT = b.spawnDelay > 0 || b.age < 0.35 || pendingInflate.has(b.id) ? 0 : 1;
    s.wasHidden = b.spawnDelay > 0;
    pendingInflate.delete(b.id);
    buildContents(s, b);
    entities.addChild(s.root);
    shadowRoot.addChild(s.shadow);
    return s;
  }

  function release(s: BubbleSprite): void {
    s.root.removeFromParent();
    s.shadow.removeFromParent();
    clearContents(s);
    if (pool.length < 220) pool.push(s);
    else {
      s.root.destroy({ children: true });
      s.shadow.destroy();
    }
  }

  // ---------------------------------------------------------------- impulses

  function kick(s: BubbleSprite | undefined, d: Dir, amount: number, stretch = false): void {
    if (!s) return;
    const ax = Math.abs(d.x);
    const ay = Math.abs(d.y);
    const sp = s.spring;
    if (stretch) {
      sp.vx += (ax * 2.2 - ay * 1.4) * amount;
      sp.vy += (ay * 2.2 - ax * 1.4) * amount;
    } else {
      sp.vx += (-ax * 2.6 + ay * 1.7) * amount;
      sp.vy += (-ay * 2.6 + ax * 1.7) * amount;
    }
  }

  function jiggleAround(x: number, y: number, d: Dir, amount: number, except: number[]): void {
    for (const s of sprites.values()) {
      if (except.includes(s.id)) continue;
      const dx = s.x - x;
      const dy = s.y - y;
      const dist = Math.hypot(dx, dy);
      if (dist > CELL * 1.75 || dist < 1) continue;
      const fall = 1 - dist / (CELL * 1.75);
      // Neighbours along the hit axis get squashed, side ones wobble across.
      const along = Math.abs(dx * d.x + dy * d.y) > Math.abs(dx * d.y - dy * d.x);
      kick(s, along ? d : { x: d.y, y: d.x }, amount * fall * (along ? 1 : 0.6));
    }
  }

  const offs: Array<() => void> = [];
  const on = <T extends Parameters<typeof ctx.events.on>[0]>(type: T, fn: (e: SimEventOf<T>) => void) => {
    offs.push(ctx.events.on(type, fn as never));
  };

  on('launch', (e) => {
    const s = sprites.get(e.bubbleId);
    kick(s, e.dir, 1.1, true);
    if (s) s.flashA = Math.max(s.flashA, 0.25);
  });
  on('bounce', (e) => {
    const s = sprites.get(e.bubbleId);
    kick(s, e.dir, 1.3);
    if (s) s.flashA = Math.max(s.flashA, 0.45);
    jiggleAround(e.pos.x - e.dir.x * 30, e.pos.y - e.dir.y * 30, e.dir, 0.5, [e.bubbleId]);
  });
  on('impact', (e) => {
    const s = sprites.get(e.bubbleId);
    kick(s, e.dir, 1.2);
    if (s) s.flashA = Math.max(s.flashA, 0.35);
    if (!e.wall && e.struckId > 0) {
      const t = sprites.get(e.struckId);
      kick(t, e.dir, 0.9);
      if (t) t.flashA = Math.max(t.flashA, 0.3);
    }
    jiggleAround(e.pos.x + e.dir.x * 40, e.pos.y + e.dir.y * 40, e.dir, 0.45, [e.bubbleId, e.struckId]);
  });
  on('stop', (e) => {
    kick(sprites.get(e.bubbleId), e.dir, 0.9);
    jiggleAround(e.pos.x, e.pos.y, e.dir, 0.3, [e.bubbleId]);
  });
  on('clunk', (e) => {
    const s = sprites.get(e.bubbleId);
    kick(s, e.dir, 0.5);
    if (s) s.flashA = Math.max(s.flashA, 0.2);
  });
  on('playerBlocked', (e) => {
    if (e.byBubbleId > 0) kick(sprites.get(e.byBubbleId), e.dir, 0.3);
  });
  on('fuseLit', (e) => {
    const s = sprites.get(e.bubbleId);
    if (s) {
      s.flashA = Math.max(s.flashA, 0.6);
      s.pulse = 1;
    }
  });
  on('inflate', (e) => {
    const s = sprites.get(e.bubbleId);
    if (s) s.spawnT = 0;
    else pendingInflate.add(e.bubbleId);
  });
  on('hatchWarn', (e) => {
    const s = sprites.get(e.bubbleId);
    if (s) {
      s.pulse = 1;
      s.flashA = Math.max(s.flashA, 0.3);
    }
  });
  on('jewelTouch', (e) => {
    for (const id of e.ids) {
      const s = sprites.get(id);
      if (s) {
        s.pulse = 1;
        s.flashA = Math.max(s.flashA, 0.35);
      }
    }
  });
  on('jewelsComplete', (e) => {
    for (const id of e.ids) {
      const s = sprites.get(id);
      if (!s) continue;
      s.lockT = 1;
      s.flashA = 1;
      s.pulse = 1;
      kick(s, { x: 1, y: 0 }, 0.8);
      kick(s, { x: 0, y: 1 }, 0.8);
      ring(fx, s.x, s.y, 20, 70, 0xfff0a0, 0.5, { thick: true });
      ring(fx, s.x, s.y, 16, 50, 0xffffff, 0.35, { delay: 0.08 });
      stars(fx, s.x, s.y, 8, 0xfff2b0, 22, { speed: 160, size: 0.6 });
      flare(fx, s.x, s.y, 34, 0xfff0c0, 0.3, 0.9);
    }
  });
  on('bubbleKindChanged', (e) => {
    const s = sprites.get(e.bubbleId);
    if (s) {
      s.kind = null; // rebuild next update
      s.flashA = 1;
      s.pulse = 1;
    }
  });
  on('pop', (e) => {
    popping.add(e.bubbleId);
  });

  ctx.appEvents.on('sourceReset', reset);

  function reset(): void {
    for (const s of sprites.values()) release(s);
    sprites.clear();
    for (const s of dying) release(s);
    dying.length = 0;
    for (const s of smalls.values()) releaseSmall(s);
    smalls.clear();
    popping.clear();
    pendingInflate.clear();
    dangerAt.clear();
  }

  // ---------------------------------------------------------------- per-frame bubble update

  const p: Vec2 = { x: 0, y: 0 };

  function stepSpring(s: BubbleSprite, dt: number, moving: boolean, dir: Dir): void {
    const sp = s.spring;
    let tx = 0;
    let ty = 0;
    if (moving) {
      const ax = Math.abs(dir.x);
      const ay = Math.abs(dir.y);
      tx = ax * 0.1 - ay * 0.075;
      ty = ay * 0.1 - ax * 0.075;
    }
    let left = dt;
    while (left > 1e-6) {
      const h = Math.min(left, 1 / 240);
      left -= h;
      sp.vx += ((tx - sp.sx) * SPRING_K - sp.vx * SPRING_D) * h;
      sp.vy += ((ty - sp.sy) * SPRING_K - sp.vy * SPRING_D) * h;
      sp.sx += sp.vx * h;
      sp.sy += sp.vy * h;
    }
    sp.sx = Math.max(-0.35, Math.min(0.35, sp.sx));
    sp.sy = Math.max(-0.35, Math.min(0.35, sp.sy));
  }

  function updateBubble(s: BubbleSprite, b: BubbleState, wdt: number, now: number): void {
    if (s.kind !== b.kind || (b.kind === 'jewel' && s.locked !== b.locked) || ((b.kind === 'blue' || b.kind === 'purple') && s.pips.length !== Math.max(1, b.maxBounces))) {
      buildContents(s, b);
    }
    const hidden = b.spawnDelay > 0;
    if (hidden) {
      s.root.visible = false;
      s.shadow.visible = false;
      s.spawnT = 0;
      s.wasHidden = true;
      lerpPos(b, ctx.time.alpha, p);
      s.x = p.x;
      s.y = p.y;
      return;
    }
    s.root.visible = true;
    s.shadow.visible = true;
    if (s.spawnT < 1) s.spawnT = Math.min(1, s.spawnT + wdt * 2.4);

    stepSpring(s, wdt, b.moving, b.dir);
    s.flashA = Math.max(0, s.flashA - wdt * 3.2);
    s.pulse = Math.max(0, s.pulse - wdt * 2.2);
    s.lockT = Math.max(0, s.lockT - wdt * 1.6);

    const age = b.age + b.phase * 10;
    const breathe = Math.sin(age * 2.2 + b.phase * TAU) * 0.014;
    const grow = elastic(s.spawnT) * (1 + s.pulse * 0.06 * Math.sin(s.pulse * 18));
    const sx = (1 + s.spring.sx + breathe) * grow;
    const sy = (1 + s.spring.sy - breathe) * grow;

    lerpPos(b, ctx.time.alpha, p);
    let jx = 0;
    let jy = 0;
    const lit = b.fuse >= 0;
    if (lit) {
      const prog = b.fuseTotal > 0 ? 1 - b.fuse / b.fuseTotal : 1;
      const amp = 0.5 + prog * 1.4;
      jx += Math.sin(now * 61 + b.phase * 9) * amp;
      jy += Math.cos(now * 53 + b.phase * 7) * amp;
    }
    if (b.egg?.hatching) {
      const k = Math.max(0, Math.min(1, (b.egg.progress - 0.75) / 0.25));
      jx += Math.sin(now * 55) * (1 + k * 2.8);
      jy += Math.cos(now * 47) * (0.6 + k * 1.6);
    }
    s.x = p.x;
    s.y = p.y;
    s.sx = sx;
    s.sy = sy;
    s.root.position.set(p.x + jx, p.y + jy);
    s.root.zIndex = p.y;
    s.body.scale.set(sx, sy);
    s.lens.update(p.x + jx, p.y + jy, sx, sy);
    if (s.lens.mesh.tint !== lensTint) s.lens.mesh.tint = lensTint;

    // Contact shadow: down-right of the bubble so a soft crescent shows below
    // the rim (the lens also refracts it, see snapSources), follows squash.
    s.shadow.position.set(p.x + 5, p.y + 14);
    s.shadow.scale.set(0.9 * sx, 0.84 * sy);
    s.shadow.alpha = 0.75 * Math.min(1, s.spawnT * 2);

    // Film drift.
    s.filmA.rotation = age * 0.22 + b.phase * TAU;
    s.filmB.rotation = -age * 0.15 + b.phase * 4;

    // Flash overlay and glint.
    s.flash.alpha = s.flashA * 0.55;
    s.glintT += wdt;
    if (s.glintT > s.glintNext) {
      const k = (s.glintT - s.glintNext) / 0.45;
      if (k >= 1) {
        s.glintT = 0;
        s.glintNext = rand(3, 8);
        s.glint.alpha = 0;
      } else {
        const a = Math.sin(k * Math.PI);
        s.glint.alpha = a;
        s.glint.scale.set(0.25 + 0.4 * a);
        s.glint.rotation = k * 0.8;
      }
    }

    // Contents.
    switch (b.kind) {
      case 'blue':
      case 'purple':
        updatePips(s, b, age, wdt);
        break;
      case 'dyn':
      case 'bigdyn':
        updateDynamite(s, b, wdt, now, jx, jy);
        break;
      case 'jewel':
        updateJewel(s, b, age, now);
        break;
      case 'egg':
        updateEgg(s, b, now);
        break;
      default:
        break;
    }

    // Moving: trailing micro bubbles (by rate, frame-rate independent).
    if (b.moving) {
      const n = fx.rate(b.id, wdt, 22);
      for (let i = 0; i < n; i++) {
        fx.emit({
          frame: 'bubble', x: p.x - b.dir.x * 24 + rand(-9, 9) * Math.abs(b.dir.y) + rand(-4, 4), y: p.y - b.dir.y * 24 + rand(-9, 9) * Math.abs(b.dir.x) + rand(-4, 4),
          vx: -b.dir.x * rand(20, 60), vy: -b.dir.y * rand(20, 60) - 20, ay: -30, drag: 3, life: rand(0.4, 0.75),
          s0: rand(0.18, 0.38), wobble: 10, alpha: 0.75, fade: 'late',
        });
      }
    } else fx.forget(b.id);
  }

  function updatePips(s: BubbleSprite, b: BubbleState, age: number, wdt: number): void {
    const n = s.pips.length;
    // Laid out like dice faces (centre, diagonal, triangle): the count reads
    // at a glance and two pips never look like a pair of eyes.
    for (let i = 0; i < n; i++) {
      const pip = s.pips[i];
      const so = s.sockets[i];
      const slot = PIP_LAYOUT[Math.min(PIP_LAYOUT.length, n) - 1][i] ?? [0, 0];
      const x = slot[0];
      const y = slot[1] + Math.sin(age * 2.6 + i * 1.7 + b.phase * TAU) * 1.2;
      pip.position.set(x, y);
      so.position.set(x, y);
      const alive = i < b.bounces;
      if (alive) {
        s.pipLost[i] = -1;
        pip.alpha = 1;
        pip.scale.set(1 + 0.07 * Math.sin(age * 5 + i * 2));
        so.alpha = 0;
      } else {
        if (s.pipLost[i] < 0) s.pipLost[i] = 0;
        s.pipLost[i] += wdt;
        const k = Math.min(1, s.pipLost[i] / 0.22);
        pip.alpha = 1 - k;
        pip.scale.set(1 + k * 0.9);
        so.alpha = k;
        so.scale.set(1);
      }
    }
    if (b.bounces < s.bounces) {
      // Lost a pip: it bursts with a spark from where it was.
      const i = Math.min(n - 1, b.bounces);
      const pip = s.pips[i];
      const wx = s.x + pip.x * s.sx;
      const wy = s.y + pip.y * s.sy;
      const col = PIP_TINT[b.kind] ?? 0xffffff;
      s.pipLost[i] = 0;
      sparks(fx, wx, wy, 10, col, [140, 320], { size: 0.45, life: [0.15, 0.3] });
      stars(fx, wx, wy, 3, 0xffffff, 4, { speed: 90, size: 0.5, life: [0.25, 0.4], delay: 0 });
      flare(fx, wx, wy, 12, col, 0.2, 1, 26);
      ring(fx, wx, wy, 3, 18, col, 0.25);
    }
    s.bounces = b.bounces;
  }

  function updateDynamite(s: BubbleSprite, b: BubbleState, wdt: number, now: number, jx: number, jy: number): void {
    const lit = b.fuse >= 0;
    const prog = lit && b.fuseTotal > 0 ? Math.max(0, Math.min(1, 1 - b.fuse / b.fuseTotal)) : 0;
    const big = b.kind === 'bigdyn';
    const hot = big ? 0xf0b8ff : 0xffcf70;
    if (lit) {
      const tip = drawWick(s, b, Math.max(0.05, 1 - prog), true);
      const fl = 0.75 + Math.random() * 0.5;
      s.fuseSpark!.position.set(tip.x, tip.y);
      s.fuseSpark!.alpha = 1;
      s.fuseSpark!.tint = hot;
      s.fuseSpark!.scale.set(0.42 * fl);
      s.fuseSpark!.rotation = now * 9;
      // Heartbeat glow that speeds up towards detonation.
      const freq = 2.5 + prog * prog * 11;
      const beat = 0.5 + 0.5 * Math.sin(now * freq * TAU);
      s.fuseGlow!.alpha = 0.35 + 0.5 * beat * (0.4 + 0.6 * prog);
      s.inner.tint = big ? PALETTE.superDanger : PALETTE.danger;
      s.inner.alpha = 0.25 + 0.45 * beat * prog;
      if (prog > 0.8) s.flashA = Math.max(s.flashA, beat * 0.35 * (prog - 0.8) * 5);
      // Fuse sparks by rate, from the wick tip in arena space.
      const n = fx.rate(`fuse${b.id}`, wdt, 38);
      const wx = s.x + jx + tip.x * s.sx;
      const wy = s.y + jy + tip.y * s.sy;
      for (let i = 0; i < n; i++) fuseSpark(fx, wx, wy, hot);
      drawFuseRing(s, prog, big);
      s.wasLit = true;
    } else if (s.wasLit) {
      drawWick(s, b, 1, false);
      s.fuseSpark!.alpha = 0;
      s.fuseGlow!.alpha = 0;
      s.inner.alpha = 0;
      s.fuseRing?.clear();
      s.wasLit = false;
    }
  }

  function drawFuseRing(s: BubbleSprite, prog: number, big: boolean): void {
    if (!s.fuseRing) {
      s.fuseRing = new Graphics({ label: 'bubble.fuseRing' });
      s.root.addChild(s.fuseRing);
    }
    const g = s.fuseRing;
    g.clear();
    const left = 1 - prog;
    const r = R + 4.5;
    const a0 = -Math.PI / 2;
    const a1 = a0 + left * TAU;
    const col = big ? 0xd88bff : prog > 0.66 ? 0xff5a47 : prog > 0.33 ? 0xffa142 : 0xffe04f;
    g.circle(0, 0, r).stroke({ width: 4.5, color: PALETTE.ink, alpha: 0.35 });
    if (left > 0.002) {
      // moveTo first: an arc on an empty path would otherwise start with a line from the origin.
      const sx = Math.cos(a0) * r;
      const sy = Math.sin(a0) * r;
      g.moveTo(sx, sy).arc(0, 0, r, a0, a1).stroke({ width: 4.5, color: PALETTE.ink, alpha: 0.8, cap: 'round' });
      g.moveTo(sx, sy).arc(0, 0, r, a0, a1).stroke({ width: 2.6, color: col, cap: 'round' });
      // Bright ember at the burning end of the countdown.
      const ex = Math.cos(a1) * r;
      const ey = Math.sin(a1) * r;
      g.circle(ex, ey, 3.2).fill({ color: 0xffffff, alpha: 0.95 });
      g.circle(ex, ey, 5.5).fill({ color: col, alpha: 0.35 });
    }
  }

  function updateJewel(s: BubbleSprite, b: BubbleState, age: number, now: number): void {
    const gem = s.gem!;
    gem.rotation = Math.sin(age * 1.1 + b.phase * 5) * 0.12;
    gem.position.set(0, Math.sin(age * 1.7 + b.phase * 3) * 1.2);
    const glowing = b.joined || b.locked;
    const beat = 0.5 + 0.5 * Math.sin(now * (b.locked ? 3 : 4.5) + b.phase * 4);
    s.inner.tint = b.locked ? 0xffe27a : PALETTE.jewel;
    const target = glowing ? 0.35 + 0.35 * beat : 0.08;
    s.inner.alpha += (target + s.pulse * 0.5 - s.inner.alpha) * Math.min(1, ctx.time.worldDt * 10);
    gem.scale.set(1 + s.lockT * 0.25 + (glowing ? 0.03 * beat : 0));
    if (b.locked) {
      if (!s.lockRing) {
        s.lockRing = mk(tex.ring, 0.8);
        s.lockRing.tint = 0xffd166;
        s.body.addChildAt(s.lockRing, s.body.getChildIndex(s.gloss));
      }
      s.lockRing.alpha = 0.45 + 0.35 * beat + s.lockT * 0.5;
      s.lockRing.scale.set(1.02 + s.lockT * 0.15);
    } else if (s.lockRing) {
      s.lockRing.destroy();
      s.lockRing = null;
    }
    if (b.joined !== s.joined) {
      s.joined = b.joined;
      if (b.joined) {
        s.pulse = 1;
        stars(fx, s.x, s.y, 4, PALETTE.jewel, 16, { speed: 60, size: 0.45 });
      }
    }
  }

  function updateEgg(s: BubbleSprite, b: BubbleState, now: number): void {
    const egg = b.egg;
    if (!egg || !s.fishCol || !s.fishSil) return;
    const vis = eggVisibility(egg);
    const curl = 0.92 + 0.04 * Math.sin(now * 2 + b.phase * 6);
    const rot = 0.25 * Math.sin(now * 1.3 + b.phase * 5);
    for (const f of [s.fishSil, s.fishCol]) {
      f.scale.set(curl);
      f.rotation = rot;
      f.position.set(0, 1);
    }
    s.fishCol.alpha = vis;
    s.fishSil.alpha = 0.55 * (1 - vis) + 0.1;
    const stage = EGG_CRACK_STAGES.filter((k) => egg.progress >= k).length;
    if (stage > 0) {
      s.crack!.texture = tex.cracks[stage - 1];
      s.crack!.alpha = 1;
    } else s.crack!.alpha = 0;
    if (egg.hatching) {
      const k = Math.max(0, Math.min(1, (egg.progress - 0.75) / 0.25));
      const beat = 0.5 + 0.5 * Math.sin(now * (8 + k * 14));
      s.inner.alpha = (0.25 + 0.5 * beat) * (0.4 + 0.6 * k);
      s.inner.scale.set(0.8 + 0.25 * k);
      // Chips flake off the shell as it shakes.
      const n = fx.rate(`egg${b.id}`, ctx.time.worldDt, 3 + k * 10);
      for (let i = 0; i < n; i++) {
        const a = rand(0, TAU);
        fx.emit({
          frame: 'shell', x: s.x + Math.cos(a) * 24, y: s.y + Math.sin(a) * 24, vx: Math.cos(a) * rand(30, 90), vy: Math.sin(a) * rand(30, 90) - 20,
          ay: 120, drag: 2, life: rand(0.3, 0.5), s0: rand(0.35, 0.6), s1: 0.2, rot: rand(0, TAU), vr: rand(-10, 10), color: 0xfaf1d6,
        });
      }
    } else if (egg.hatchIn >= 0 && egg.hatchWait > 0) {
      // Scheduled: a slow, growing heartbeat inside.
      const beat = 0.5 + 0.5 * Math.sin(now * (2 + egg.progress * 6));
      s.inner.alpha = 0.12 * beat * (egg.progress / 0.75);
      s.inner.scale.set(0.75);
    } else s.inner.alpha = 0;
  }

  // ---------------------------------------------------------------- trap + air bubbles

  const smalls = new Map<number, SmallSprite>();
  const smallPool: SmallSprite[] = [];

  function newSmall(): SmallSprite {
    const root = new Container({ label: 'smallBubble' });
    const body = new Container();
    const filmA = mk(tex.film[0], 0.9);
    const filmB = mk(tex.film[1], 0.7);
    root.addChild(body);
    const shadow = mk(tex.shadow, 0.5);
    return { id: 0, root, body, halo: null, icon: null, filmA, filmB, shadow, spawnT: 0, key: '', popOut: 0, x: 0, y: 0 };
  }

  function buildSmall(s: SmallSprite, key: string, glassKind: GlassKind, icon: Texture | null, halo: number | null): void {
    for (const c of s.body.removeChildren()) if (c !== s.filmA && c !== s.filmB) c.destroy();
    s.halo = null;
    s.icon = null;
    if (halo !== null) {
      s.halo = mk(tex.glow, 0.5);
      s.halo.tint = halo;
      s.halo.scale.set(1.25);
      s.body.addChild(s.halo);
    }
    s.body.addChild(mk(tex.glass[glassKind]));
    if (icon) {
      s.icon = mk(icon);
      s.body.addChild(s.icon);
    }
    s.body.addChild(s.filmA, s.filmB, mk(tex.gloss));
    s.key = key;
  }

  function acquireSmall(id: number): SmallSprite {
    const s = smallPool.pop() ?? newSmall();
    s.id = id;
    s.key = '';
    s.spawnT = 0;
    s.popOut = 0;
    s.root.alpha = 1;
    entities.addChild(s.root);
    shadowRoot.addChild(s.shadow);
    return s;
  }

  function releaseSmall(s: SmallSprite): void {
    s.root.removeFromParent();
    s.shadow.removeFromParent();
    if (smallPool.length < 40) smallPool.push(s);
    else {
      s.root.destroy({ children: true });
      s.shadow.destroy();
    }
  }

  function prizeIcon(a: AirBubbleState): { key: string; icon: Texture; halo: number } {
    switch (a.prize) {
      case 'letter':
        return { key: `L${a.letter}`, icon: tex.letters[Math.max(0, Math.min(4, a.letter))], halo: EXTRA_COLORS[Math.max(0, Math.min(4, a.letter))] };
      case 'capture':
        return { key: 'cap', icon: tex.capture, halo: 0x9feeff };
      case 'invincible':
        return { key: 'inv', icon: tex.invincible, halo: 0xffd84a };
      case 'bouncy':
        return { key: 'bnc', icon: tex.bouncy, halo: 0xb48cff };
      default:
        return { key: `P${a.value}`, icon: tex.coin(a.value), halo: PALETTE.gold };
    }
  }

  function updateTrap(s: SmallSprite, pr: ProjectileState, wdt: number): void {
    if (!s.key) buildSmall(s, 'trap', 'trap', null, 0x9feeff);
    lerpPos(pr, ctx.time.alpha, p);
    s.spawnT = Math.min(1, s.spawnT + wdt * 5);
    const k = 11 / R;
    const w = Math.sin(pr.age * 30) * 0.12;
    const ax = Math.abs(pr.dir.x);
    const ay = Math.abs(pr.dir.y);
    const g = elastic(s.spawnT) * k;
    s.body.scale.set(g * (1 + ax * w - ay * w), g * (1 + ay * w - ax * w));
    s.root.position.set(p.x, p.y);
    s.root.zIndex = p.y + 2;
    s.filmA.rotation = pr.age * 2;
    s.filmB.rotation = -pr.age * 1.4;
    if (s.halo) s.halo.alpha = 0.35 + 0.15 * Math.sin(pr.age * 20);
    s.shadow.position.set(p.x + 3, p.y + 9);
    s.shadow.scale.set(0.32);
    s.x = p.x;
    s.y = p.y;
    const n = fx.rate(`trap${pr.id}`, wdt, 30);
    for (let i = 0; i < n; i++) {
      fx.emit({
        frame: 'bubble', x: p.x - pr.dir.x * 12 + rand(-4, 4), y: p.y - pr.dir.y * 12 + rand(-4, 4), vx: -pr.dir.x * rand(10, 40), vy: -pr.dir.y * rand(10, 40) - 10,
        ay: -25, drag: 2, life: rand(0.3, 0.55), s0: rand(0.15, 0.32), wobble: 8, alpha: 0.8, fade: 'late',
      });
    }
  }

  function updateAir(s: SmallSprite, a: AirBubbleState, wdt: number, now: number): void {
    const ic = prizeIcon(a);
    if (s.key !== ic.key) buildSmall(s, ic.key, 'air', ic.icon, ic.halo);
    lerpPos(a, ctx.time.alpha, p);
    s.spawnT = Math.min(1, s.spawnT + wdt * 2.2);
    const k = (22 + Math.sin(a.age * 3) * 1.1) / R;
    const w = Math.sin(a.age * 2.3) * 0.04;
    const g = elastic(s.spawnT) * k;
    s.body.scale.set(g * (1 + w), g * (1 - w));
    s.root.position.set(p.x, p.y);
    s.root.zIndex = p.y + 1000; // air bubbles float above the maze
    s.filmA.rotation = a.age * 0.5;
    s.filmB.rotation = -a.age * 0.35;
    s.filmA.alpha = 1;
    s.filmB.alpha = 0.85;
    if (s.halo) {
      s.halo.alpha = 0.45 + 0.2 * Math.sin(now * 5 + a.id);
      s.halo.scale.set(1.3 + 0.06 * Math.sin(now * 3 + a.id));
    }
    if (s.icon) {
      s.icon.rotation = Math.sin(a.age * 2.1) * 0.12;
      s.icon.scale.set((1 / k) * 0.82 * (1 + 0.04 * Math.sin(a.age * 4)));
      s.icon.y = Math.sin(a.age * 2.6) * 1.2;
    }
    // Floating: shadow far below and faint.
    s.shadow.position.set(p.x + 8, p.y + 26);
    s.shadow.scale.set(0.55 * elastic(s.spawnT));
    s.shadow.alpha = 0.32;
    s.x = p.x;
    s.y = p.y;
    if (fx.rate(`air${a.id}`, wdt, 2.2) > 0) {
      stars(fx, p.x + rand(-14, 14), p.y + rand(-14, 14), 1, ic.halo, 4, { speed: 30, size: 0.35, life: [0.4, 0.7], delay: 0 });
    }
  }

  // ---------------------------------------------------------------- overlays

  const beams: Sprite[] = [];
  const motes: Sprite[] = [];
  const streaks: Sprite[] = [];

  function beam(i: number): Sprite {
    let b = beams[i];
    if (!b) {
      b = new Sprite(tex.beam);
      b.anchor.set(0, 0.5);
      beams.push(b);
      linkRoot.addChild(b);
    }
    b.visible = true;
    return b;
  }
  function mote(i: number): Sprite {
    let m = motes[i];
    if (!m) {
      m = mk(tex.glow);
      motes.push(m);
      linkRoot.addChild(m);
    }
    m.visible = true;
    return m;
  }
  function streak(i: number): Sprite {
    let s = streaks[i];
    if (!s) {
      s = new Sprite(tex.streak);
      s.anchor.set(1, 0.5);
      streaks.push(s);
      streakRoot.addChild(s);
    }
    s.visible = true;
    return s;
  }

  function updateLinks(state: Readonly<GameState>, now: number): void {
    let bi = 0;
    let mi = 0;
    for (const [ida, idb] of state.jewels.links) {
      const a = sprites.get(ida);
      const b = sprites.get(idb);
      if (!a || !b || !a.root.visible || !b.root.visible) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d < 1) continue;
      const ux = dx / d;
      const uy = dy / d;
      const inset = 17;
      const len = Math.max(4, d - inset * 2);
      const locked = state.bubbles.find((x) => x.id === ida)?.locked ?? false;
      const col = locked ? 0xffe27a : PALETTE.jewel;
      const beat = 0.5 + 0.5 * Math.sin(now * 5 + ida);
      const bm = beam(bi++);
      bm.position.set(a.x + ux * inset, a.y + uy * inset);
      bm.rotation = Math.atan2(dy, dx);
      bm.scale.set(len / 16, 0.75 + 0.25 * beat);
      bm.tint = col;
      bm.alpha = 0.6 + 0.35 * beat;
      // Energy motes travelling both ways.
      for (let k = 0; k < 2; k++) {
        const t = (now * 0.9 + k * 0.5 + ida * 0.13) % 1;
        const tt = k === 0 ? t : 1 - t;
        const m = mote(mi++);
        m.position.set(a.x + ux * (inset + len * tt), a.y + uy * (inset + len * tt));
        m.scale.set(0.22 + 0.08 * Math.sin(t * Math.PI));
        m.tint = col;
        m.alpha = Math.sin(t * Math.PI);
      }
    }
    for (let i = bi; i < beams.length; i++) beams[i].visible = false;
    for (let i = mi; i < motes.length; i++) motes[i].visible = false;
  }

  function updateStreaks(state: Readonly<GameState>, now: number): void {
    let si = 0;
    for (const b of state.bubbles) {
      if (!b.moving || b.spawnDelay > 0) continue;
      const s = sprites.get(b.id);
      if (!s) continue;
      const speed = Math.hypot(b.pos.x - b.prevPos.x, b.pos.y - b.prevPos.y) * 120; // px/s
      if (speed < 60) continue;
      const k = Math.min(1, speed / 700);
      const ang = Math.atan2(b.dir.y, b.dir.x);
      const offs = [-17, -5, 9, 19];
      for (let i = 0; i < offs.length; i++) {
        const st = streak(si++);
        const flick = 0.75 + 0.25 * Math.sin(now * 40 + i * 2.1 + b.id);
        const len = (26 + 34 * k) * (i % 2 === 0 ? 1 : 0.65) * flick;
        // Head just behind the bubble's back edge, offset across the lane.
        const back = 14 + (i % 2) * 6;
        st.position.set(s.x - b.dir.x * back - b.dir.y * offs[i], s.y - b.dir.y * back + b.dir.x * offs[i]);
        st.rotation = ang;
        st.scale.set(len / 64, i % 2 === 0 ? 0.9 : 0.6);
        st.alpha = (0.45 + 0.25 * k) * (1 - Math.abs(offs[i]) / 40);
      }
    }
    for (let i = si; i < streaks.length; i++) streaks[i].visible = false;
  }

  // Danger floor: the footprint sits on whole cells (the blast always resolves
  // on the grid). While lit dynamite slides it hops cell to cell with a short
  // ease, so it never shows cells that cannot be hit.
  const dangerAt = new Map<number, { x: number; y: number }>();
  function updateDanger(state: Readonly<GameState>, now: number, dt: number): void {
    const g = dangerG;
    g.clear();
    let si = 0;
    const ease = 1 - Math.exp(-dt / 0.06);
    for (const id of dangerAt.keys()) {
      if (!state.bubbles.some((b) => b.id === id && b.fuse >= 0)) dangerAt.delete(id);
    }
    for (const b of state.bubbles) {
      if (b.fuse < 0 || b.blastRadius === 0) continue;
      const s = sprites.get(b.id);
      const bx = s ? s.x : b.pos.x;
      const by = s ? s.y : b.pos.y;
      // Nearest cell centre to where the bubble is drawn.
      const gx = (Math.max(0, Math.min(W - 1, Math.floor(bx / CELL))) + 0.5) * CELL;
      const gy = (Math.max(0, Math.min(H - 1, Math.floor(by / CELL))) + 0.5) * CELL;
      let at = dangerAt.get(b.id);
      if (!at) {
        at = { x: gx, y: gy };
        dangerAt.set(b.id, at);
      }
      at.x += (gx - at.x) * ease;
      at.y += (gy - at.y) * ease;
      if (Math.abs(gx - at.x) < 0.2) at.x = gx;
      if (Math.abs(gy - at.y) < 0.2) at.y = gy;
      const cx = at.x;
      const cy = at.y;
      const r = b.blastRadius;
      const prog = b.fuseTotal > 0 ? Math.max(0, Math.min(1, 1 - b.fuse / b.fuseTotal)) : 1;
      const col = r === 2 ? PALETTE.superDanger : PALETTE.danger;
      const freq = 1.5 + prog * prog * 9;
      const beat = 0.5 + 0.5 * Math.sin(now * freq * TAU);
      const half = (r + 0.5) * CELL;
      const x0 = Math.max(0, cx - half);
      const y0 = Math.max(0, cy - half);
      const x1 = Math.min(FIELD_W, cx + half);
      const y1 = Math.min(FIELD_H, cy + half);
      // Grow in when lit: tiles swell from 70% and fade in over the first moments.
      const intro = Math.min(1, (b.fuseTotal - b.fuse) / 0.35);
      const grow = 0.7 + 0.3 * (1 - (1 - intro) ** 3);
      // Cell tiles.
      for (let j = -r; j <= r; j++) {
        for (let i = -r; i <= r; i++) {
          const tx = cx + i * CELL;
          const ty = cy + j * CELL;
          if (tx < 0 || ty < 0 || tx > FIELD_W || ty > FIELD_H) continue;
          const hs = (CELL / 2 - 3) * grow;
          const ring = Math.max(Math.abs(i), Math.abs(j));
          if (ring === 0) continue; // under the bubble itself
          const a = (0.14 + 0.16 * prog + 0.1 * beat) * intro;
          g.roundRect(tx - hs, ty - hs, hs * 2, hs * 2, 9).fill({ color: col, alpha: a });
          g.roundRect(tx - hs, ty - hs, hs * 2, hs * 2, 9).stroke({ width: 1.5, color: col, alpha: (0.25 + 0.3 * beat * prog) * intro });
        }
      }
      // Bright pulsing border around the whole footprint, with corner brackets.
      const bw = 2.5 + beat * 1.5 * prog;
      g.roundRect(x0 + 1.5, y0 + 1.5, x1 - x0 - 3, y1 - y0 - 3, 12).stroke({ width: bw, color: col, alpha: (0.5 + 0.4 * beat) * intro });
      const cl = 14;
      for (const [x, y, sx, sy] of [[x0, y0, 1, 1], [x1, y0, -1, 1], [x0, y1, 1, -1], [x1, y1, -1, -1]] as const) {
        g.moveTo(x + sx * 3, y + sy * (3 + cl)).lineTo(x + sx * 3, y + sy * 3).lineTo(x + sx * (3 + cl), y + sy * 3);
      }
      g.stroke({ width: 3.5, color: 0xffffff, alpha: (0.35 + 0.5 * beat * prog) * intro, cap: 'round', join: 'round' });
      // Marching hazard stripes.
      let st = stripePool[si];
      if (!st) {
        st = new TilingSprite({ texture: tex.stripes, width: 10, height: 10 });
        stripePool.push(st);
        stripeRoot.addChild(st);
      }
      si++;
      st.visible = true;
      st.position.set(x0 + 4, y0 + 4);
      st.width = Math.max(0, x1 - x0 - 8);
      st.height = Math.max(0, y1 - y0 - 8);
      st.tilePosition.set(now * 18, 0);
      st.tint = col;
      st.alpha = (0.06 + 0.1 * prog) * (0.7 + 0.3 * beat);
    }
    for (let i = si; i < stripePool.length; i++) stripePool[i].visible = false;
  }

  // Clawd's push / pop target hint.
  let hintKey = '';
  let hintT = 0;
  function updateHint(state: Readonly<GameState>, now: number, dt: number): void {
    hint.clear();
    const pl = state.player;
    const t = pl.target;
    const show = state.phase === 'play' && pl.state === 'alive' && !pl.moving && t.action !== 'none' && t.action !== 'thump' && t.bubbleId > 0;
    if (!show) {
      hintKey = '';
      return;
    }
    const key = `${t.cell.x},${t.cell.y},${t.action},${pl.facing.x},${pl.facing.y}`;
    if (key !== hintKey) {
      hintKey = key;
      hintT = 0;
    }
    hintT += dt;
    const fade = Math.min(1, hintT * 6);
    const cx = (t.cell.x + 0.5) * CELL;
    const cy = (t.cell.y + 0.5) * CELL;
    const beat = 0.5 + 0.5 * Math.sin(now * 5);
    const d = pl.facing;
    const INK = PALETTE.ink;
    if (t.action === 'push') {
      // Lane: where the bubble would slide. Blue and purple bubbles bounce off
      // whatever stops them and slide back, once per bounce left, so trace
      // each leg (the bubble's own cell is empty once it moves).
      const tb = state.bubbles.find((b) => b.id === t.bubbleId);
      const free = (x: number, y: number) =>
        x >= 0 && y >= 0 && x < W && y < H && (state.grid[y * W + x] === 0 || (x === t.cell.x && y === t.cell.y));
      const legs: Array<{ x0: number; y0: number; x1: number; y1: number; dx: number; dy: number }> = [];
      let lx = t.cell.x;
      let ly = t.cell.y;
      let dx = d.x;
      let dy = d.y;
      let bounces = tb ? tb.bounces : 0;
      for (let leg = 0; leg < 3; leg++) {
        let ex = lx;
        let ey = ly;
        while (free(ex + dx, ey + dy)) {
          ex += dx;
          ey += dy;
        }
        legs.push({ x0: lx, y0: ly, x1: ex, y1: ey, dx, dy });
        if (bounces <= 0 || (ex === lx && ey === ly && leg > 0)) break;
        bounces--;
        lx = ex;
        ly = ey;
        dx = -dx;
        dy = -dy;
        if (!free(lx + dx, ly + dy)) break;
      }
      const off = ((now * 1.4) % 1) * CELL;
      const bounceCol = PIP_TINT[tb?.kind ?? 'white'] ?? 0xf2fdff;
      for (let li = 0; li < legs.length; li++) {
        const L = legs[li];
        const steps = Math.abs(L.x1 - L.x0) + Math.abs(L.y1 - L.y0);
        const lcx = (L.x0 + 0.5) * CELL;
        const lcy = (L.y0 + 0.5) * CELL;
        const ld: Dir = { x: L.dx, y: L.dy };
        // Return legs run beside the outgoing lane so they stay readable.
        const side = li === 0 ? 0 : 10 * (li % 2 === 1 ? 1 : -1);
        const sx = -L.dy * side;
        const sy = L.dx * side;
        const col = li === 0 ? 0xf2fdff : bounceCol;
        const start = li === 0 ? CELL * 0.75 : CELL * 0.25;
        if (li === 0) {
          // Chevrons march along the lane towards the landing cell.
          for (let i = 0; i < steps; i++) {
            const k = (i * CELL + off) / (steps * CELL);
            if (k > 1) continue;
            const px = lcx + L.dx * (start + i * CELL + off);
            const py = lcy + L.dy * (start + i * CELL + off);
            const a = Math.sin(Math.min(1, k) * Math.PI) * 0.7 * fade;
            chevron(hint, px, py, ld, 7, INK, a * 0.45, 5.5);
            chevron(hint, px, py, ld, 7, col, a, 3);
          }
        } else if (steps > 0) {
          // Return legs: a marching dotted line beside the lane, ending in an arrowhead.
          const len = steps * CELL;
          const gap = 15;
          const ph = ((now * 40) % gap);
          for (let u = start + ph; u < len - 10; u += gap) {
            const px = lcx + L.dx * u + sx;
            const py = lcy + L.dy * u + sy;
            hint.circle(px, py, 3.4).fill({ color: INK, alpha: 0.3 * fade });
            hint.circle(px, py, 2.1).fill({ color: col, alpha: 0.85 * fade });
          }
          const hx = lcx + L.dx * (len - 4) + sx;
          const hy = lcy + L.dy * (len - 4) + sy;
          chevron(hint, hx, hy, ld, 6, INK, 0.45 * fade, 5.5);
          chevron(hint, hx, hy, ld, 6, col, 0.9 * fade, 3);
        }
        if (li + 1 < legs.length) {
          // Bounce-back mark at the obstacle: a U-turn arc in the bubble's colour.
          const wx = (L.x1 + 0.5) * CELL + L.dx * (CELL * 0.5 - 4);
          const wy = (L.y1 + 0.5) * CELL + L.dy * (CELL * 0.5 - 4);
          const ang = Math.atan2(L.dy, L.dx);
          const rr = 9 + beat * 1.5;
          for (const [w, c, a] of [[5.5, INK, 0.4 * fade], [3, bounceCol, (0.75 + 0.2 * beat) * fade]] as const) {
            const a0 = ang - Math.PI / 2 - 0.15;
            hint.moveTo(wx - L.dx * 6 + Math.cos(a0) * rr, wy - L.dy * 6 + Math.sin(a0) * rr)
              .arc(wx - L.dx * 6, wy - L.dy * 6, rr, a0, a0 + Math.PI + 0.3);
            hint.stroke({ width: w, color: c, alpha: a, cap: 'round' });
          }
        }
      }
      const last = legs[legs.length - 1];
      const moved = legs.length > 1 || last.x1 !== t.cell.x || last.y1 !== t.cell.y;
      if (moved) {
        // Landing marker: corner brackets on the cell where it will stop.
        const px = (last.x1 + 0.5) * CELL;
        const py = (last.y1 + 0.5) * CELL;
        const hs = 23 + beat * 1.5;
        const cl = 9;
        const lc = legs.length > 1 ? bounceCol : 0xf2fdff;
        for (const [w, c, a] of [[5, INK, 0.35 * fade], [2.5, lc, (0.5 + 0.25 * beat) * fade]] as const) {
          for (const [bx, by] of [[-1, -1], [1, -1], [-1, 1], [1, 1]] as const) {
            hint.moveTo(px + bx * hs, py + by * (hs - cl)).lineTo(px + bx * hs, py + by * hs).lineTo(px + bx * (hs - cl), py + by * hs);
          }
          hint.stroke({ width: w, color: c, alpha: a, cap: 'round', join: 'round' });
        }
      }
      hint.circle(cx, cy, R + 5).stroke({ width: 5, color: INK, alpha: 0.3 * fade });
      hint.circle(cx, cy, R + 5).stroke({ width: 2.5, color: 0xf2fdff, alpha: (0.55 + 0.2 * beat) * fade });
    } else {
      const col = t.action === 'pop' ? 0xf2fdff : t.action === 'light' ? 0xffb347 : t.action === 'crack' ? 0xfff0c8 : 0xa9bcc6;
      const strong = t.action !== 'clunk';
      const alpha = (strong ? 0.8 : 0.4) * fade;
      // Dashed ring that slowly turns: "this one will pop / light / crack".
      const n = 12;
      const r = R + 5 + beat * 1.5;
      for (const [w, c, a] of [[5.5, INK, alpha * 0.4], [2.8, col, alpha]] as const) {
        for (let i = 0; i < n; i++) {
          const a0 = (i / n) * TAU + now * 0.8;
          hint.moveTo(cx + Math.cos(a0) * r, cy + Math.sin(a0) * r).arc(cx, cy, r, a0, a0 + (TAU / n) * 0.55);
        }
        hint.stroke({ width: w, color: c, alpha: a, cap: 'round' });
      }
      if (strong) {
        // Burst ticks pulse outwards.
        const pulse = (now * 1.8) % 1;
        const r0 = R + 9 + pulse * 5;
        for (const [w, c, a] of [[5, INK, alpha * 0.35], [2.5, col, alpha]] as const) {
          for (let i = 0; i < 8; i++) {
            const an = (i / 8) * TAU + Math.PI / 8;
            hint.moveTo(cx + Math.cos(an) * r0, cy + Math.sin(an) * r0).lineTo(cx + Math.cos(an) * (r0 + 5), cy + Math.sin(an) * (r0 + 5));
          }
          hint.stroke({ width: w, color: c, alpha: a * (1 - pulse * 0.7), cap: 'round' });
        }
      }
    }
  }

  function chevron(g: Graphics, x: number, y: number, d: Dir, s: number, color: number, alpha: number, width = 3): void {
    const px = -d.y;
    const py = d.x;
    g.moveTo(x - d.x * s + px * s, y - d.y * s + py * s)
      .lineTo(x, y)
      .lineTo(x - d.x * s - px * s, y - d.y * s - py * s);
    g.stroke({ width, color, alpha, cap: 'round', join: 'round' });
  }

  // ---------------------------------------------------------------- module

  const seenIds = new Set<number>();
  let lensTint = 0xffffff;
  // What the lenses refract: the floor, its caustics, the danger floor and the
  // decals (splats, scorch marks and contact shadows), in scene order.
  const snapSources = () => [ctx.layers.seabed, ctx.layers.caustics, dangerRoot, ctx.layers.decals];

  return {
    update(dt: number, state: Readonly<GameState>) {
      const wdt = ctx.time.worldDt;
      const now = ctx.time.world;
      lensTint = LENS_TINT[state.biome] ?? 0xffffff;

      // Danger floor first: it is part of the refraction snapshot.
      updateDanger(state, now, dt);
      // Re-render the seabed snapshot the lenses sample. The danger floor goes
      // in faint, so a white bubble inside a lit footprint keeps its colour
      // (bubble kinds are told apart by tint).
      dangerG.alpha = stripeRoot.alpha = 0.3;
      snapshot.render(ctx.app.renderer, snapSources());
      dangerG.alpha = stripeRoot.alpha = 1;

      seenIds.clear();
      for (const b of state.bubbles) {
        seenIds.add(b.id);
        let s = sprites.get(b.id);
        if (!s) {
          s = acquire(b);
          sprites.set(b.id, s);
        }
        updateBubble(s, b, wdt, now);
      }
      for (const [id, s] of sprites) {
        if (seenIds.has(id)) continue;
        sprites.delete(id);
        fx.forget(id);
        fx.forget(`fuse${id}`);
        fx.forget(`egg${id}`);
        if (popping.has(id) && s.root.visible) {
          s.popOut = POP_OUT;
          dying.push(s);
        } else release(s);
        popping.delete(id);
      }
      popping.clear();
      // Pop-out: a quick swell and fade where the bubble was.
      for (let i = dying.length - 1; i >= 0; i--) {
        const s = dying[i];
        s.popOut -= ctx.time.worldDt;
        if (s.popOut <= 0) {
          dying.splice(i, 1);
          release(s);
          continue;
        }
        const k = 1 - s.popOut / POP_OUT;
        s.body.scale.set(s.sx * (1 + k * 0.28), s.sy * (1 + k * 0.28));
        s.root.alpha = 1 - k;
        s.shadow.alpha = 0.75 * (1 - k);
      }

      // Trap bubbles and air bubbles.
      seenIds.clear();
      for (const pr of state.projectiles) {
        seenIds.add(-pr.id);
        let s = smalls.get(-pr.id);
        if (!s) {
          s = acquireSmall(-pr.id);
          smalls.set(-pr.id, s);
        }
        updateTrap(s, pr, wdt);
      }
      for (const a of state.airs) {
        seenIds.add(a.id);
        let s = smalls.get(a.id);
        if (!s) {
          s = acquireSmall(a.id);
          smalls.set(a.id, s);
        }
        updateAir(s, a, wdt, now);
      }
      for (const [id, s] of smalls) {
        if (seenIds.has(id)) continue;
        smalls.delete(id);
        fx.forget(`trap${-id}`);
        fx.forget(`air${id}`);
        releaseSmall(s);
      }

      updateLinks(state, now);
      updateStreaks(state, now);
      updateHint(state, now, dt);
    },
    reset,
    destroy() {
      for (const off of offs) off();
      reset();
      shadowRoot.destroy({ children: true });
      dangerRoot.destroy({ children: true });
      hint.destroy();
      overlay.destroy({ children: true });
      snapshot.texture.destroy(true);
    },
  };
}
