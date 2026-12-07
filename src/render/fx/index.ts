/**
 * src/render/fx/index.ts — one-shot effects driven by sim events: particles
 * (shards, splats, sparks, smoke, confetti), score popups, bounce rings,
 * explosions and shockwaves, splat/scorch decals, screen shake (moves
 * ctx.world), hit flash, vignette and bloom.
 *
 * Owner: bubbles+fx agent (src/render/fx/ and src/render/bubbles/).
 * Layers: fx (particles from particles.ts, popups), decals (splats, scorch),
 * post (vignette, flash); transform and filters on ctx.world are this
 * module's exclusive right (shake, punch zoom, shockwave filter).
 *
 * Bloom: additive particles, flares and the premultiplied "light" baked into
 * the bubble gloss/glow textures act as bloom on the bright highlights. It
 * costs nothing (no full-screen blur pass), which keeps 60 fps at 4K.
 *
 * Particles emit by rate × worldDt, never per tick (DESIGN fix 7).
 * World-space number popups come from 'points' only; 'callout' text is ui's.
 */

import { BlurFilter, Container, Rectangle, RenderTexture, Sprite, Text, TextStyle, type Texture } from 'pixi.js';
import { CELL, ENEMY_INFO, EXTRA_COLORS, FIELD_H, FIELD_W, PALETTE, VIEW_H, VIEW_W } from '../../sim/constants';
import type { SimEventOf } from '../../sim/events';
import type { BubbleKind, EnemyKind, GameState, PrizeKind, Vec2 } from '../../sim/types';
import { canvasTexture, pixelTexture, prng, setBakeRenderer, smoothstep } from '../bubbles/raster';
import type { RenderContext, RenderModule } from '../context';
import * as E from './effects';
import { getParticles, rand, TAU } from './particles';
import { MAX_WAVES, ShockwaveFilter } from './shockwave';

const KIND_COLOR: Record<BubbleKind, number> = {
  white: 0xdff8ff,
  blue: 0x8cc2ff,
  purple: 0xf0a8ff,
  dyn: 0xffb59a,
  bigdyn: 0xe2a8ff,
  jewel: PALETTE.jewel,
  egg: 0xfff3d6,
};

const PRIZE_COLOR: Record<PrizeKind, number> = {
  letter: 0xffffff,
  capture: 0x9feeff,
  invincible: 0xffd84a,
  bouncy: 0xb48cff,
  points: PALETTE.gold,
};

function fishColor(kind: EnemyKind | 'clawd'): number {
  return kind === 'clawd' ? PALETTE.clawd : ENEMY_INFO[kind].color;
}

interface Popup {
  text: Text;
  t: number;
  life: number;
  x: number;
  y: number;
  scale: number;
  spin: number;
}

interface Decal {
  sp: Sprite;
  t: number;
  life: number;
  alpha: number;
  grow: number;
  s: number;
}

interface Wave {
  x: number;
  y: number;
  t: number;
  life: number;
  r1: number;
  strength: number;
}

/** Above this many canvas pixels the shockwave pass runs at a reduced resolution. */
const SHOCK_MAX_PX = 4_200_000;

// ------------------------------------------------------------------ textures

function splatTextures(): Texture[] {
  const out: Texture[] = [];
  for (let v = 0; v < 3; v++) {
    const rnd = prng(91 + v * 7);
    out.push(
      canvasTexture(80, 80, (g) => {
        g.fillStyle = '#fff';
        g.beginPath();
        const n = 20;
        for (let i = 0; i <= n; i++) {
          const a = (i / n) * TAU;
          let r = 15 + rnd() * 8;
          if (i % 4 === 0) r += 5 + rnd() * 7;
          const x = Math.cos(a) * r;
          const y = Math.sin(a) * r;
          if (i === 0) g.moveTo(x, y);
          else g.lineTo(x, y);
        }
        g.closePath();
        g.fill();
        for (let i = 0; i < 9; i++) {
          const a = rnd() * TAU;
          const d = 26 + rnd() * 10;
          g.beginPath();
          g.ellipse(Math.cos(a) * d, Math.sin(a) * d, 2 + rnd() * 3.5, 1.6 + rnd() * 2.5, a, 0, TAU);
          g.fill();
        }
        // Darker core for depth.
        g.globalCompositeOperation = 'source-atop';
        const grad = g.createRadialGradient(-4, -4, 2, 0, 0, 26);
        grad.addColorStop(0, 'rgba(255,255,255,0)');
        grad.addColorStop(1, 'rgba(0,0,0,0.35)');
        g.fillStyle = grad;
        g.fillRect(-40, -40, 80, 80);
      }, 2),
    );
  }
  return out;
}

function scorchTexture(): Texture {
  return pixelTexture(96, 96, (x, y, acc) => {
    const r = Math.hypot(x, y) / 46;
    if (r > 1) return;
    const a = Math.atan2(y, x);
    const rays = 0.75 + 0.25 * Math.sin(a * 9) * Math.sin(a * 5 + 1);
    const k = (1 - smoothstep(0.15, 1, r / rays)) * 0.7;
    acc[0] = 0.02 * k;
    acc[1] = 0.03 * k;
    acc[2] = 0.04 * k;
    acc[3] = k;
  }, 1.5);
}

function vignetteTexture(): Texture {
  return pixelTexture(160, 90, (x, y, acc) => {
    const px = (x / 80) * 1.05;
    const py = y / 45;
    const d = Math.hypot(px, py);
    const v = smoothstep(0.62, 1.55, d) * 0.62;
    acc[0] = 0;
    acc[1] = 0.012 * v;
    acc[2] = 0.03 * v;
    acc[3] = v;
  }, 2);
}

function whiteTexture(): Texture {
  return pixelTexture(8, 8, (_x, _y, acc) => {
    acc[0] = acc[1] = acc[2] = acc[3] = 1;
  }, 1);
}

// ------------------------------------------------------------------ module

export async function createFx(ctx: RenderContext): Promise<RenderModule> {
  setBakeRenderer(ctx.app.renderer);
  const fx = getParticles(ctx);
  const root = new Container({ label: 'fx.root' });
  const popupRoot = new Container({ label: 'fx.popups' });
  root.addChild(popupRoot);
  ctx.layers.fx.addChild(root);

  // Bloom: the additive particles are re-rendered into a quarter-resolution
  // texture, blurred there and added back on top. All of it happens at
  // ~1/16 of the pixels, so it costs next to nothing even at 5K, and only runs
  // while something is glowing.
  const BLOOM_RES = 0.25;
  const bloomA = RenderTexture.create({ width: FIELD_W, height: FIELD_H, resolution: BLOOM_RES, label: 'fx.bloomA' });
  const bloomB = RenderTexture.create({ width: FIELD_W, height: FIELD_H, resolution: BLOOM_RES, label: 'fx.bloomB' });
  const bloomBlur = new BlurFilter({ strength: 10, quality: 3 });
  const bloomSrc = new Sprite(bloomA);
  bloomSrc.filters = [bloomBlur];
  const bloom = new Sprite(bloomB);
  bloom.label = 'fx.bloom';
  bloom.blendMode = 'add';
  bloom.alpha = 0.55;
  bloom.visible = false;
  root.addChildAt(bloom, 0);

  // Decals sit at the bottom of the decal layer (under every contact shadow).
  const decalRoot = new Container({ label: 'fx.decals' });
  ctx.layers.decals.addChildAt(decalRoot, 0);
  const splatTex = splatTextures();
  const scorchTex = scorchTexture();
  const decals: Decal[] = [];

  // Post: vignette + flash.
  const postRoot = new Container({ label: 'fx.post' });
  ctx.layers.post.addChildAt(postRoot, 0);
  const vignette = new Sprite(vignetteTexture());
  const flash = new Sprite(whiteTexture());
  flash.blendMode = 'add';
  flash.alpha = 0;
  postRoot.addChild(vignette, flash);
  let flashA = 0;
  let flashColor = 0xffffff;

  function layoutPost(): void {
    const v = ctx.view.visible;
    vignette.position.set(v.x, v.y);
    vignette.width = v.w;
    vignette.height = v.h;
    flash.position.set(v.x, v.y);
    flash.width = v.w;
    flash.height = v.h;
  }
  layoutPost();

  // Camera.
  const world = ctx.world;
  world.pivot.set(VIEW_W / 2, VIEW_H / 2);
  world.position.set(VIEW_W / 2, VIEW_H / 2);
  let trauma = 0;
  let kickX = 0;
  let kickY = 0;
  let kickVX = 0;
  let kickVY = 0;
  let zoom = 0;
  let zoomV = 0;

  // Shockwaves (WebGL only; WebGPU would need a WGSL twin, skip there).
  const glOk = (ctx.app.renderer as { name?: string }).name === 'webgl';
  const shock = glOk ? new ShockwaveFilter() : null;
  const waves: Wave[] = [];
  let filtered = false;
  const filterRect = new Rectangle();

  // Popups.
  const popups: Popup[] = [];
  const textPool: Text[] = [];
  const styles = new Map<string, TextStyle>();
  function style(size: number, gold: boolean, big: boolean): TextStyle {
    const key = `${size}|${gold}|${big}`;
    let s = styles.get(key);
    if (!s) {
      s = new TextStyle({
        fontFamily: 'Fredoka',
        fontWeight: '700',
        fontSize: size,
        fill: big ? 0xfff0a8 : gold ? PALETTE.gold : 0xffffff,
        stroke: { color: PALETTE.ink, width: Math.round(size * 0.24), join: 'round' },
        dropShadow: { color: 0x000000, alpha: 0.35, blur: 2, distance: 2, angle: Math.PI / 2 },
        letterSpacing: 0.5,
      });
      styles.set(key, s);
    }
    return s;
  }

  ctx.appEvents.on('resize', () => {
    layoutPost();
    for (const p of popups) p.text.resolution = ctx.view.textResolution;
  });

  // ---------------------------------------------------------------- helpers

  function addDecal(tex: Texture, x: number, y: number, color: number, scale: number, life: number, alpha: number): void {
    if (decals.length >= 48) {
      const old = decals.shift()!;
      old.sp.destroy();
    }
    const sp = new Sprite(tex);
    sp.anchor.set(0.5);
    sp.position.set(x, y);
    sp.rotation = rand(0, TAU);
    sp.tint = color;
    sp.alpha = 0;
    sp.scale.set(scale * 0.4);
    decalRoot.addChild(sp);
    decals.push({ sp, t: 0, life, alpha, grow: 0.12, s: scale });
  }

  function shockwave(pos: Vec2, radius: number, strength: number, life: number): void {
    // Pure decoration: skipped at 'low' quality (and on WebGPU, see above).
    if (!shock || ctx.getApp().quality === 'low') return;
    if (waves.length >= MAX_WAVES) waves.shift();
    waves.push({ x: pos.x, y: pos.y, t: 0, life, r1: radius, strength });
  }

  function popup(e: SimEventOf<'points'>): void {
    const big = e.points >= 1000;
    const gold = e.chain >= 2 || big;
    const size = Math.round(Math.min(40, 21 + Math.min(e.chain, 5) * 3 + (big ? 7 : 0)));
    const text = textPool.pop() ?? new Text({ text: '', anchor: 0.5 });
    text.style = style(size, gold, big);
    text.text = e.points.toLocaleString('en-US');
    text.resolution = ctx.view.textResolution;
    text.anchor.set(0.5);
    text.scale.set(1);
    text.rotation = 0;
    // Keep inside the arena (measured: big numbers are wide, and they swell
    // to 1.3× as they pop in) and nudge above recent popups at the same spot.
    const half = (text.width * 1.3) / 2 + 6;
    let x = half * 2 >= FIELD_W ? FIELD_W / 2 : Math.max(half, Math.min(FIELD_W - half, e.pos.x));
    // Low enough that its 46 px rise never leaves the arena at the top.
    let y = Math.max(56, Math.min(FIELD_H - 12, e.pos.y - 8));
    for (const p of popups) {
      if (p.t < 0.4 && Math.abs(p.x - x) < 50 && Math.abs(p.y - y) < 22) y = p.y - 24;
    }
    x = Math.max(half, Math.min(FIELD_W - half, x + rand(-3, 3)));
    text.position.set(x, y);
    text.alpha = 1;
    popupRoot.addChild(text);
    popups.push({ text, t: 0, life: big ? 1.35 : 1.0, x, y, scale: 1, spin: rand(-1, 1) });
    if (big) E.stars(fx, x, y, 6, 0xfff0b0, 30, { speed: 70, size: 0.5 });
  }

  // ---------------------------------------------------------------- events

  const offs: Array<() => void> = [];
  const on = <T extends Parameters<typeof ctx.events.on>[0]>(type: T, fn: (e: SimEventOf<T>) => void) => {
    offs.push(ctx.events.on(type, fn as never));
  };
  const state = () => ctx.getState();

  on('launch', (e) => E.pushPuff(fx, e.pos, e.dir));
  on('bounce', (e) => E.bounceBurst(fx, e.pos, e.dir, KIND_COLOR[e.kind]));
  on('impact', (e) => {
    E.impact(fx, e.pos, e.dir, e.wall ? 1.1 : 0.8);
    if (e.wall) {
      kickX += e.dir.x * 2.5;
      kickY += e.dir.y * 2.5;
    }
  });
  on('stop', (e) => {
    E.ring(fx, e.pos.x, e.pos.y, 20, 34, 0xe8fbff, 0.22, { alpha: 0.35 });
  });
  on('pop', (e) => {
    const col = KIND_COLOR[e.kind];
    // Bubbles burst by a blast pop with less light: a dozen full-strength
    // flashes on top of the fireball would wash the screen out.
    E.pop(fx, e.pos.x, e.pos.y, col, e.delay ?? 0, 1, e.cause === 'blast' ? 0.4 : 1);
    if (e.cause === 'blast') E.sparks(fx, e.pos.x, e.pos.y, 6, 0xffe0b0, [150, 320]);
    if (e.cause === 'enemy') E.dots(fx, e.pos.x, e.pos.y, 6, col, [60, 160], { size: [0.2, 0.4] });
  });
  on('bubbleKindChanged', (e) => {
    E.sparkle(fx, e.pos.x, e.pos.y, 0xffffff, 6, 18);
    E.ring(fx, e.pos.x, e.pos.y, 16, 40, 0xffffff, 0.3);
  });
  on('bubbleRelocated', (e) => {
    E.poof(fx, e.from.x, e.from.y);
    E.poof(fx, e.to.x, e.to.y);
    E.sparkle(fx, e.to.x, e.to.y, KIND_COLOR[e.kind], 5, 16);
  });
  on('clunk', (e) => {
    const hx = e.pos.x - e.dir.x * 26;
    const hy = e.pos.y - e.dir.y * 26;
    E.ring(fx, hx, hy, 6, 26, 0xb9c8d0, 0.22, { alpha: 0.6 });
    E.sparks(fx, hx, hy, 4, 0xc8d6de, [80, 160], { dir: { x: -e.dir.x, y: -e.dir.y }, spread: 1.2, size: 0.3 });
  });
  on('whiff', (e) => {
    for (let i = 0; i < 6; i++) {
      const s = rand(-1, 1);
      fx.emit({
        frame: 'dot', x: e.pos.x + e.dir.x * 20, y: e.pos.y + e.dir.y * 20, vx: e.dir.x * rand(60, 140) - e.dir.y * s * 50, vy: e.dir.y * rand(60, 140) + e.dir.x * s * 50,
        drag: 5, life: rand(0.2, 0.35), s0: rand(0.2, 0.35), s1: 0.05, color: E.WATER_LIGHT, alpha: 0.6,
      });
    }
    E.airBubbles(fx, e.pos.x + e.dir.x * 24, e.pos.y + e.dir.y * 24, 2, 6, [0.2, 0.35], [0.5, 0.8]);
  });
  on('inflate', (e) => {
    E.ring(fx, e.pos.x, e.pos.y, 46, 22, KIND_COLOR[e.kind], 0.3, { alpha: 0.8 });
    E.sparkle(fx, e.pos.x, e.pos.y, KIND_COLOR[e.kind], 5, 20);
    E.airBubbles(fx, e.pos.x, e.pos.y, 4, 14);
  });
  on('fuseLit', (e) => {
    E.flare(fx, e.pos.x - 4, e.pos.y - 18, 16, 0xffc070, 0.2, 1);
    E.sparks(fx, e.pos.x - 4, e.pos.y - 18, 10, 0xffd890, [100, 260], { size: 0.35, gravity: 200 });
    E.ring(fx, e.pos.x, e.pos.y, 22, 44, 0xff8a5a, 0.3, { alpha: 0.7 });
  });
  on('explode', (e) => {
    E.explosion(fx, e.pos, e.radius);
    const reach = CELL * (e.radius + 0.5);
    addDecal(scorchTex, e.pos.x, e.pos.y, 0xffffff, (reach * 2) / 96 * 0.9, 5, 0.75);
    shockwave(e.pos, reach * 2.6, e.radius === 2 ? 16 : 12, e.radius === 2 ? 0.75 : 0.6);
    const a = rand(0, TAU);
    kickX += Math.cos(a) * (4 + e.radius * 2);
    kickY += Math.sin(a) * (4 + e.radius * 2);
    zoomV += e.radius === 2 ? 0.9 : 0.6;
  });
  on('hatchWarn', (e) => {
    E.ring(fx, e.pos.x, e.pos.y, 24, 40, ENEMY_INFO[e.eggType].color, 0.35, { alpha: 0.6 });
  });
  on('eggCracked', (e) => {
    E.hatch(fx, e.pos, ENEMY_INFO[e.eggType].color);
  });
  on('hatch', (e) => {
    E.hatch(fx, e.pos, ENEMY_INFO[e.kind].color);
  });
  on('squish', (e) => {
    E.squish(fx, e.pos, e.dir, fishColor(e.kind), e.chain);
    if (e.chain >= 3) zoomV += 0.25;
  });
  on('splat', (e) => {
    const col = fishColor(e.kind);
    E.splat(fx, e.pos, e.dir, col);
    addDecal(splatTex[(Math.random() * splatTex.length) | 0], e.pos.x, e.pos.y, darken(col, 0.2), rand(0.7, 0.95), 6.5, 0.6);
  });
  on('enemyKilled', (e) => {
    const col = fishColor(e.kind);
    switch (e.cause) {
      case 'blast':
        E.dots(fx, e.pos.x, e.pos.y, 12, col, [80, 260], { size: [0.3, 0.6] });
        E.smoke(fx, e.pos.x, e.pos.y, 6, 0x1c2a30, { size: [0.3, 0.5], alpha: 0.5 });
        break;
      case 'frozen':
        E.sparks(fx, e.pos.x, e.pos.y, 12, 0xd8faff, [140, 320], { size: 0.45 });
        E.stars(fx, e.pos.x, e.pos.y, 8, 0xbff4ff, 16, { speed: 120 });
        E.ring(fx, e.pos.x, e.pos.y, 10, 44, 0xbff4ff, 0.3);
        E.dots(fx, e.pos.x, e.pos.y, 8, col, [60, 180]);
        break;
      case 'invincible':
        for (let i = 0; i < 5; i++) E.stars(fx, e.pos.x, e.pos.y, 2, EXTRA_COLORS[i], 12, { speed: 200 });
        E.ring(fx, e.pos.x, e.pos.y, 10, 50, 0xfff0a0, 0.3);
        E.dots(fx, e.pos.x, e.pos.y, 10, col, [80, 220]);
        break;
      default:
        E.pop(fx, e.pos.x, e.pos.y, col);
        E.dots(fx, e.pos.x, e.pos.y, 10, col, [80, 220]);
    }
    E.flare(fx, e.pos.x, e.pos.y, 20, 0xffffff, 0.15, 0.6);
  });
  on('trapFire', (e) => {
    E.ring(fx, e.pos.x + e.dir.x * 16, e.pos.y + e.dir.y * 16, 6, 22, 0xbff4ff, 0.22);
    E.airBubbles(fx, e.pos.x + e.dir.x * 16, e.pos.y + e.dir.y * 16, 3, 6, [0.2, 0.35], [0.4, 0.7]);
  });
  on('trapPop', (e) => E.pop(fx, e.pos.x, e.pos.y, 0xbff4ff, 0, 0.5));
  on('enemyTrapped', (e) => {
    E.ring(fx, e.pos.x, e.pos.y, 14, 38, 0xbff4ff, 0.3);
    E.sparkle(fx, e.pos.x, e.pos.y, 0xbff4ff, 5, 18);
  });
  on('stun', (e) => E.stars(fx, e.pos.x, e.pos.y - 10, 4, 0xfff0a0, 10, { speed: 90, size: 0.45 }));
  on('capture', (e) => {
    E.ring(fx, e.origin.x, e.origin.y, 20, 420, 0xbff4ff, 0.7, { thick: true, alpha: 0.55 });
    E.ring(fx, e.origin.x, e.origin.y, 20, 300, 0xffffff, 0.55, { delay: 0.08, alpha: 0.4 });
    const s = state();
    for (const id of e.enemyIds) {
      const en = s.enemies.find((x) => x.id === id);
      if (en) E.sparkle(fx, en.pos.x, en.pos.y, 0xbff4ff, 5, 16);
    }
  });
  on('release', (e) => E.poof(fx, e.pos.x, e.pos.y, 0xbff4ff, 5));
  on('enemyRelocated', (e) => {
    E.poof(fx, e.from.x, e.from.y);
    E.poof(fx, e.to.x, e.to.y);
  });
  on('wallThump', (e) => {
    const px = e.dir.y !== 0 ? 1 : 0;
    const py = e.dir.x !== 0 ? 1 : 0;
    const hx = e.pos.x + e.dir.x * 26;
    const hy = e.pos.y + e.dir.y * 26;
    for (let i = 0; i < 10; i++) {
      const s = rand(-1, 1);
      fx.emit({
        frame: 'dot', x: hx + px * s * 30, y: hy + py * s * 30, vx: -e.dir.x * rand(30, 120) + px * s * 60, vy: -e.dir.y * rand(30, 120) + py * s * 60,
        drag: 5, life: rand(0.3, 0.5), s0: rand(0.25, 0.5), s1: 0.05, color: 0xcfe9f0, alpha: 0.7,
      });
    }
    E.sparks(fx, hx, hy, 6, 0xe8fbff, [100, 240], { dir: { x: -e.dir.x, y: -e.dir.y }, spread: 1.3, size: 0.35 });
    kickX += e.dir.x * 3;
    kickY += e.dir.y * 3;
  });
  on('playerBlocked', (e) => {
    if (e.byBubbleId < 0) E.dots(fx, e.pos.x + e.dir.x * 20, e.pos.y + e.dir.y * 20, 3, E.WATER_LIGHT, [20, 60], { size: [0.15, 0.3], life: [0.2, 0.35] });
  });
  on('playerTrapped', (e) => {
    E.ring(fx, e.pos.x, e.pos.y, 12, 42, 0xbff4ff, 0.3);
    E.airBubbles(fx, e.pos.x, e.pos.y, 4, 10);
  });
  on('playerWriggle', (e) => {
    E.dots(fx, e.pos.x, e.pos.y, 3, 0xe8fbff, [60, 140], { size: [0.15, 0.3], offset: 16, life: [0.2, 0.3] });
  });
  on('playerFreed', (e) => E.pop(fx, e.pos.x, e.pos.y, 0xbff4ff, 0, 0.8));
  on('playerCrushed', (e) => {
    E.splat(fx, e.pos, e.dir, PALETTE.clawd);
  });
  on('playerDied', (e) => {
    E.dots(fx, e.pos.x, e.pos.y, 18, PALETTE.clawd, [80, 280], { size: [0.35, 0.7] });
    E.stars(fx, e.pos.x, e.pos.y, 8, 0xffe0c8, 18, { speed: 150 });
    E.ring(fx, e.pos.x, e.pos.y, 12, 60, 0xffc0a8, 0.4, { thick: true, alpha: 0.7 });
    E.flare(fx, e.pos.x, e.pos.y, 30, 0xffd0b8, 0.25, 0.8);
  });
  on('respawn', (e) => {
    E.ring(fx, e.pos.x, e.pos.y, 60, 16, 0xe8fbff, 0.4, { alpha: 0.8 });
    E.sparkle(fx, e.pos.x, e.pos.y, 0xffe8d8, 10, 24);
    E.airBubbles(fx, e.pos.x, e.pos.y + 10, 6, 16);
  });
  on('pickup', (e) => {
    const col = e.prize === 'letter' ? EXTRA_COLORS[Math.max(0, Math.min(4, e.letter))] : PRIZE_COLOR[e.prize];
    E.pop(fx, e.pos.x, e.pos.y, col, 0, 0.9);
    E.stars(fx, e.pos.x, e.pos.y, 10, col, 18, { speed: 180, size: 0.6 });
    E.ring(fx, e.pos.x, e.pos.y, 14, 58, col, 0.4, { thick: true, alpha: 0.7 });
    E.flare(fx, e.pos.x, e.pos.y, 26, col, 0.25, 0.9);
  });
  on('extraLife', (e) => {
    E.confetti(fx, e.pos.x, e.pos.y, 40);
    E.sparkle(fx, e.pos.x, e.pos.y, 0xfff0a0, 12, 30);
  });
  on('invincible', () => {
    const p = state().player.pos;
    for (let i = 0; i < 5; i++) E.ring(fx, p.x, p.y, 12, 70 + i * 10, EXTRA_COLORS[i], 0.5, { delay: i * 0.05, alpha: 0.8 });
    E.sparkle(fx, p.x, p.y, 0xfff0a0, 12, 24);
  });
  on('jewelTouch', (e) => {
    E.stars(fx, e.pos.x, e.pos.y, 5, PALETTE.jewel, 10, { speed: 100, size: 0.5 });
    E.flare(fx, e.pos.x, e.pos.y, 14, PALETTE.jewel, 0.2, 0.8);
  });
  on('jewelsComplete', (e) => {
    E.flare(fx, e.pos.x, e.pos.y, 60, 0xfff0c0, 0.4, 0.8, 140);
    E.sparkle(fx, e.pos.x, e.pos.y, 0xfff2b0, 16, 50);
    E.confetti(fx, e.pos.x, e.pos.y, 24);
    zoomV += 0.4;
  });
  on('points', (e) => {
    if (!e.quiet) popup(e);
  });
  on('shake', (e) => {
    trauma = Math.min(1, trauma + e.amount * 0.6);
  });
  on('flash', (e) => {
    flashColor = e.color;
    flashA = Math.max(flashA, Math.min(0.6, e.alpha));
  });

  ctx.appEvents.on('sourceReset', reset);

  function reset(): void {
    fx.clear();
    for (const p of popups) {
      p.text.removeFromParent();
      textPool.push(p.text);
    }
    popups.length = 0;
    for (const d of decals) d.sp.destroy();
    decals.length = 0;
    waves.length = 0;
    trauma = 0;
    kickX = kickY = kickVX = kickVY = 0;
    zoom = zoomV = 0;
    flashA = 0;
  }

  // ---------------------------------------------------------------- update

  return {
    update(dt: number, _state: Readonly<GameState>) {
      const wdt = ctx.time.worldDt;
      fx.step(wdt, ctx.time.frame);

      // Bloom pass (see above).
      // Skipped at 'low' adaptive quality (see QualityLevel).
      const glowing = fx.glowCount > 0 && ctx.getApp().quality !== 'low';
      if (glowing) {
        const r = ctx.app.renderer;
        r.render({ container: fx.glowContainer, target: bloomA, clear: true, clearColor: [0, 0, 0, 0] });
        r.render({ container: bloomSrc, target: bloomB, clear: true, clearColor: [0, 0, 0, 0] });
      }
      bloom.visible = glowing;

      // Popups: pop in with overshoot, float up, fade (world time: they freeze in a pause).
      for (let i = popups.length - 1; i >= 0; i--) {
        const p = popups[i];
        p.t += wdt;
        const k = p.t / p.life;
        if (k >= 1) {
          p.text.removeFromParent();
          textPool.push(p.text);
          popups.splice(i, 1);
          continue;
        }
        let s: number;
        if (k < 0.1) s = 0.35 + (1.3 - 0.35) * (k / 0.1);
        else if (k < 0.2) s = 1.3 - 0.3 * ((k - 0.1) / 0.1);
        else s = 1;
        const rise = 46 * (1 - (1 - Math.min(1, k * 1.4)) ** 3);
        p.text.position.set(p.x, p.y - rise);
        p.text.scale.set(s);
        p.text.rotation = Math.sin(p.t * 9) * 0.04 * (1 - k) + p.spin * 0.02;
        p.text.alpha = 1 - smoothstep(0.7, 1, k);
      }

      // Decals: splash in, hold, fade.
      for (let i = decals.length - 1; i >= 0; i--) {
        const d = decals[i];
        d.t += wdt;
        const k = d.t / d.life;
        if (k >= 1) {
          d.sp.destroy();
          decals.splice(i, 1);
          continue;
        }
        const g = Math.min(1, d.t / d.grow);
        d.sp.scale.set(d.s * (0.4 + 0.6 * (1 - (1 - g) ** 3)));
        d.sp.alpha = d.alpha * Math.min(1, d.t * 20) * (1 - smoothstep(0.7, 1, k));
      }

      // Camera: trauma shake + spring kick + punch zoom (real dt so it settles in hit-stop too).
      trauma = Math.max(0, trauma - dt * 1.7);
      const s = trauma * trauma;
      const t = ctx.time.now;
      const ox = (Math.sin(t * 47.3) + Math.sin(t * 31.7 + 1.3) * 0.6) * 7 * s;
      const oy = (Math.cos(t * 41.1) + Math.cos(t * 23.9 + 0.7) * 0.6) * 7 * s;
      const rot = Math.sin(t * 37.7 + 2.1) * 0.0035 * s;
      let left = dt;
      while (left > 1e-6) {
        const h = Math.min(left, 1 / 240);
        left -= h;
        kickVX += (-kickX * 260 - kickVX * 18) * h;
        kickVY += (-kickY * 260 - kickVY * 18) * h;
        kickX += kickVX * h;
        kickY += kickVY * h;
        zoomV += (-zoom * 300 - zoomV * 20) * h;
        zoom += zoomV * h * 0.1;
      }
      world.position.set(VIEW_W / 2 + ox + kickX, VIEW_H / 2 + oy + kickY);
      world.rotation = rot;
      // A hair of zoom while shaking so the edges never show.
      world.scale.set(1 + Math.max(0, zoom) + 0.012 * s + Math.min(0.006, (Math.abs(kickX) + Math.abs(kickY)) * 0.001));

      // Flash.
      flashA = Math.max(0, flashA - dt * (1.2 + flashA * 3));
      flash.alpha = flashA;
      flash.tint = flashColor;
      flash.visible = flashA > 0.003;

      // Shockwaves.
      if (shock) {
        for (let i = waves.length - 1; i >= 0; i--) {
          waves[i].t += wdt;
          if (waves[i].t >= waves[i].life) waves.splice(i, 1);
        }
        const active = waves.length > 0;
        if (active) {
          const scale = ctx.view.scale * world.scale.x;
          // Global px of the arena origin (filterArea = the visible rect, see below).
          for (let i = 0; i < MAX_WAVES; i++) {
            const w = waves[i];
            if (!w) {
              shock.setWave(i, 0, 0, 0, 0, 1);
              continue;
            }
            const k = w.t / w.life;
            const g = ctx.arena.toGlobal({ x: w.x, y: w.y });
            const r = w.r1 * (1 - (1 - k) ** 2.2) * scale;
            shock.setWave(i, g.x, g.y, r, w.strength * (1 - k) * ctx.view.scale, (18 + 26 * k) * scale);
          }
          // The filter must cover the whole visible world (a filter only draws
          // its own area). On huge canvases (5K) it runs at a capped
          // resolution instead, so an explosion, the busiest moment, never
          // costs a full-resolution extra pass of the whole screen.
          const v = ctx.view.visible;
          filterRect.x = v.x;
          filterRect.y = v.y;
          filterRect.width = v.w;
          filterRect.height = v.h;
          world.filterArea = filterRect;
          const rr = ctx.app.renderer.resolution;
          const px = ctx.app.renderer.width * ctx.app.renderer.height;
          shock.resolution = px > SHOCK_MAX_PX ? Math.max(1, rr * Math.sqrt(SHOCK_MAX_PX / px)) : rr;
          const o = world.toGlobal({ x: v.x, y: v.y });
          shock.setOrigin(Math.max(0, o.x), Math.max(0, o.y));
          if (!filtered) {
            world.filters = [shock];
            filtered = true;
          }
        } else if (filtered) {
          world.filters = null;
          world.filterArea = undefined as unknown as Rectangle;
          filtered = false;
        }
      }
    },
    reset,
    destroy() {
      for (const off of offs) off();
      reset();
      world.filters = null;
      root.destroy({ children: true });
      bloomSrc.destroy();
      bloomA.destroy(true);
      bloomB.destroy(true);
      decalRoot.destroy({ children: true });
      postRoot.destroy({ children: true });
    },
  };
}

function darken(hex: number, k: number): number {
  const r = ((hex >> 16) & 255) * (1 - k);
  const g = ((hex >> 8) & 255) * (1 - k);
  const b = (hex & 255) * (1 - k);
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(b);
}
