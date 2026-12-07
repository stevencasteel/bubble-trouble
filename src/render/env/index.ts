/**
 * src/render/env/index.ts — environment: background vista, full-bleed water,
 * seabed floor, animated caustics, god rays, ambient motes, decor props,
 * biome crossfades and the springy arena rim.
 *
 * Owner: environment agent (src/render/env/**, tools/process-art.mjs,
 * public/assets/img/**).
 *
 * Layers used
 *   background  water gradient (fills the letterbox), vista art, distant fish,
 *               decor props (behind the arena and panel glass), rising motes
 *   seabed      baked floor per biome (RenderTexture), hurry tint, springy rim
 *   caustics    animated caustic light (low-res RenderTexture, additive) and a
 *               few very faint drifting specks
 *   post        god rays (screen space, low-res RenderTexture, additive)
 *
 * Readability: the floor is mid-dark and low contrast; caustics and rays are
 * additive and faint, and caustics fade out toward the rim. Nothing env draws
 * sits above the entities layer except the rays in post, which are very soft.
 *
 * Biome change (state.biome): the new biome's vista and floor fade in over
 * the old ones (TRANSITION seconds), decor crossfades, and every colour /
 * strength (caustics, rays, motes, rim) blends smoothly.
 *
 * Images are optional: every `vista_*`, `seabed_*` and `decor_*` has a
 * procedural fallback. On a non-WebGL renderer the shader effects fall back
 * to plain sprites (no caustics / rays).
 */

import { Container, Graphics, RenderTexture, RendererType, Sprite, Texture } from 'pixi.js';
import { BIOMES, FIELD_H, FIELD_W, VIEW_H, VIEW_W } from '../../sim/constants';
import type { WallSide } from '../../sim/events';
import type { BiomeId, GameState } from '../../sim/types';
import type { RenderContext, RenderModule } from '../context';
import { DECOR_NAMES, LOOKS, type BiomeLook } from './biomes';
import { createDecorSet, decorTexture, type DecorSet } from './decor';
import { createRim } from './rim';
import { createSeabedBake, type SeabedBake } from './seabed';
import { FRAG, makeQuadMesh, quadGeometry } from './shaders';
import { fishSilhouette, lerp, lerpColor, makeRng, rgb01, smoothstep, softDot } from './util';
import { vistaTexture } from './vista';

const TRANSITION = 1.8;

interface Slot {
  biome: BiomeId;
  k: number;
  ready: boolean;
  vista: Sprite;
  seabed: SeabedBake;
  decor: DecorSet | null;
  dead: boolean;
}

type Look = Pick<
  BiomeLook,
  'caustic' | 'causticStrength' | 'rays' | 'rayStrength' | 'mote' | 'moteAlpha' | 'rim' | 'rimLight' | 'rimDark' | 'waterTop' | 'waterBottom' | 'fog'
>;

function pickLook(l: BiomeLook): Look {
  return {
    caustic: l.caustic,
    causticStrength: l.causticStrength,
    rays: l.rays,
    rayStrength: l.rayStrength,
    mote: l.mote,
    moteAlpha: l.moteAlpha,
    rim: l.rim,
    rimLight: l.rimLight,
    rimDark: l.rimDark,
    waterTop: l.waterTop,
    waterBottom: l.waterBottom,
    fog: l.fog,
  };
}

const COLOR_KEYS = ['caustic', 'rays', 'mote', 'rim', 'rimLight', 'rimDark', 'waterTop', 'waterBottom', 'fog'] as const;
const NUM_KEYS = ['causticStrength', 'rayStrength', 'moteAlpha'] as const;

function blendLook(out: Look, a: Look, b: Look, k: number): void {
  for (const key of COLOR_KEYS) out[key] = lerpColor(a[key], b[key], k);
  for (const key of NUM_KEYS) out[key] = lerp(a[key], b[key], k);
}

export async function createEnv(ctx: RenderContext): Promise<RenderModule> {
  const renderer = ctx.app.renderer;
  const useShader = renderer.type === RendererType.WEBGL;

  // ------------------------------------------------------------ containers
  const bgRoot = new Container({ label: 'env.background' });
  const water = new Graphics();
  const vistaLayer = new Container({ label: 'env.vista' });
  const vistaShade = new Graphics();
  const fishLayer = new Container({ label: 'env.fish' });
  const decorLayer = new Container({ label: 'env.decor' });
  const moteLayer = new Container({ label: 'env.motes' });
  bgRoot.addChild(water, vistaLayer, vistaShade, fishLayer, decorLayer, moteLayer);
  ctx.layers.background.addChild(bgRoot);

  const seabedRoot = new Container({ label: 'env.seabed' });
  const floorLayer = new Container({ label: 'env.floor' });
  const hurryTint = new Graphics().rect(0, 0, FIELD_W, FIELD_H).fill(0xff3b2e);
  hurryTint.alpha = 0;
  const rim = createRim();
  seabedRoot.addChild(floorLayer, hurryTint, rim.root);
  ctx.layers.seabed.addChild(seabedRoot);

  const causticRoot = new Container({ label: 'env.caustics' });
  const causticSprite = new Sprite();
  causticSprite.blendMode = 'add';
  const snowLayer = new Container({ label: 'env.snow' });
  causticRoot.addChild(causticSprite, snowLayer);
  ctx.layers.caustics.addChild(causticRoot);

  const raysRoot = new Container({ label: 'env.rays' });
  const raysSprite = new Sprite();
  raysSprite.blendMode = 'add';
  raysRoot.addChild(raysSprite);
  ctx.layers.post.addChild(raysRoot);

  // ------------------------------------------------------------ shader effects
  let causticRT: RenderTexture | null = null;
  let raysRT: RenderTexture | null = null;
  const causticMesh = useShader
    ? makeQuadMesh(FRAG.caustic, { x: 0, y: 0, w: FIELD_W, h: FIELD_H }, {
        uTime: { value: 0, type: 'f32' },
        uLight: { value: new Float32Array([1, 1, 1]), type: 'vec3<f32>' },
        uStrength: { value: 0.2, type: 'f32' },
        uField: { value: new Float32Array([FIELD_W, FIELD_H]), type: 'vec2<f32>' },
        uHurry: { value: 0, type: 'f32' },
      })
    : null;
  const raysMesh = useShader
    ? makeQuadMesh(FRAG.rays, { x: 0, y: 0, w: VIEW_W, h: VIEW_H }, {
        uTime: { value: 0, type: 'f32' },
        uLight: { value: new Float32Array([1, 1, 1]), type: 'vec3<f32>' },
        uStrength: { value: 0.1, type: 'f32' },
      })
    : null;
  const causticU = causticMesh ? (causticMesh.shader!.resources as any).envUniforms.uniforms : null;
  const raysU = raysMesh ? (raysMesh.shader!.resources as any).envUniforms.uniforms : null;

  // ------------------------------------------------------------ state
  const slots: Slot[] = [];
  let target: BiomeId | null = null;
  const look: Look = pickLook(LOOKS.shallows);
  let lookFrom: Look = pickLook(LOOKS.shallows);
  let lookK = 1;
  let hurryAmt = 0;
  let layoutDirty = true;
  let floorRes = 0;

  ctx.appEvents.on('resize', () => (layoutDirty = true));

  function floorResolution(): number {
    return Math.min(3, Math.max(1, Math.ceil(ctx.view.dpr * ctx.view.scale * 4) / 4));
  }

  // ------------------------------------------------------------ slots
  async function makeSlot(biome: BiomeId): Promise<Slot> {
    const lk = LOOKS[biome];
    const vista = new Sprite();
    vista.anchor.set(0.5);
    vista.tint = lk.vistaTint;
    const seabed = createSeabedBake(renderer, lk, useShader);
    const slot: Slot = { biome, k: 0, ready: false, vista, seabed, decor: null, dead: false };
    const res = floorResolution();
    seabed.bake(null, res); // procedural right away; the texture replaces it below
    const [vtex, stex, decor] = await Promise.all([
      vistaTexture(ctx.assets, biome),
      ctx.assets.get(`seabed_${biome}`),
      createDecorSet(ctx.assets, biome, lk),
    ]);
    if (slot.dead) {
      decor.destroy();
      return slot;
    }
    vista.texture = vtex;
    if (stex) seabed.bake(stex, floorResolution());
    slot.decor = decor;
    slot.ready = true;
    layoutDirty = true;
    return slot;
  }

  function attach(slot: Slot): void {
    vistaLayer.addChild(slot.vista);
    floorLayer.addChild(slot.seabed.sprite);
    if (slot.decor) decorLayer.addChild(slot.decor.root);
  }

  function destroySlot(slot: Slot): void {
    slot.dead = true;
    slot.vista.destroy();
    slot.seabed.destroy();
    slot.decor?.destroy();
  }

  async function setBiome(biome: BiomeId, instant: boolean): Promise<void> {
    target = biome;
    lookFrom = { ...look };
    lookK = instant ? 1 : 0;
    if (instant) blendLook(look, lookFrom, pickLook(LOOKS[biome]), 1);
    const slot = await makeSlot(biome);
    if (slot.dead) return;
    if (target !== biome) {
      // Superseded while loading.
      destroySlot(slot);
      return;
    }
    slot.k = instant ? 1 : 0;
    slots.push(slot);
    attach(slot);
    slot.vista.alpha = slot.k;
    slot.seabed.sprite.alpha = slot.k;
    if (slot.decor) slot.decor.root.alpha = slot.k;
  }

  // Preload every biome's art so round changes crossfade without a hitch.
  void (async () => {
    await ctx.assets.ready;
    const names = BIOMES.flatMap((b) => [`vista_${b}`, `seabed_${b}`]);
    await ctx.assets.load(names);
    await Promise.all(DECOR_NAMES.map((n) => decorTexture(ctx.assets, n)));
  })();

  const initial = ctx.getState().biome;
  await setBiome(initial, true);

  // ------------------------------------------------------------ motes and fish
  const rng = makeRng(424242);
  interface Mote {
    s: Sprite;
    x: number;
    y: number;
    speed: number;
    ph: number;
    size: number;
    tw: number;
  }
  const motes: Mote[] = [];
  for (let i = 0; i < 70; i++) {
    const s = new Sprite(softDot());
    s.anchor.set(0.5);
    moteLayer.addChild(s);
    motes.push({ s, x: rng() * VIEW_W, y: rng() * VIEW_H, speed: 6 + rng() * 18, ph: rng() * 6.28, size: 2 + rng() * 5, tw: 0.6 + rng() * 1.6 });
  }
  const snow: Mote[] = [];
  for (let i = 0; i < 18; i++) {
    const s = new Sprite(softDot());
    s.anchor.set(0.5);
    snowLayer.addChild(s);
    snow.push({ s, x: rng() * FIELD_W, y: rng() * FIELD_H, speed: 3 + rng() * 6, ph: rng() * 6.28, size: 2 + rng() * 2.5, tw: 0.4 + rng() * 0.8 });
  }

  const school: Array<{ s: Sprite; ox: number; oy: number; ph: number }> = [];
  let schoolX = -260;
  let schoolY = 180;
  let schoolDir = 1;
  for (let i = 0; i < 11; i++) {
    const s = new Sprite(fishSilhouette());
    s.anchor.set(0.5);
    const k = 0.35 + rng() * 0.25;
    s.scale.set(k);
    fishLayer.addChild(s);
    school.push({ s, ox: (rng() - 0.5) * 140, oy: (rng() - 0.5) * 56, ph: rng() * 6.28 });
  }

  // ------------------------------------------------------------ events
  const SIDE_FROM_DIR = (x: number, y: number): WallSide => (y < 0 ? 'top' : x > 0 ? 'right' : y > 0 ? 'bottom' : 'left');
  const offs = [
    ctx.events.on('wallThump', (e) => rim.thump(e.side, e.pos, 1)),
    ctx.events.on('impact', (e) => {
      if (e.wall) rim.thump(e.side ?? SIDE_FROM_DIR(e.dir.x, e.dir.y), e.pos, 0.6);
    }),
    ctx.events.on('explode', (e) => {
      const reach = (e.radius + 0.5) * 60;
      const s = e.radius === 2 ? 1.1 : 0.7;
      if (e.pos.y < reach) rim.thump('top', e.pos, s);
      if (FIELD_H - e.pos.y < reach) rim.thump('bottom', e.pos, s);
      if (e.pos.x < reach) rim.thump('left', e.pos, s);
      if (FIELD_W - e.pos.x < reach) rim.thump('right', e.pos, s);
    }),
    ctx.events.on('capture', () => rim.flash(1)),
    ctx.events.on('jewelsComplete', () => rim.flash(1.2)),
    ctx.events.on('roundClear', () => rim.flash(0.8)),
    ctx.appEvents.on('sourceReset', () => rim.reset()),
  ];

  // ------------------------------------------------------------ layout
  function layout(): void {
    const v = ctx.view.visible;
    // Bleed beyond the visible rect so camera shake / zoom never shows an edge.
    const bleed = 60;
    const x = v.x - bleed, y = v.y - bleed, w = v.w + bleed * 2, h = v.h + bleed * 2;
    water.clear();
    const bands = 32;
    for (let i = 0; i < bands; i++) {
      const k = i / (bands - 1);
      water.rect(x, y + (h * i) / bands, w, h / bands + 1).fill(lerpColor(look.waterTop, look.waterBottom, k));
    }
    // Vista: cover the visible area, centred on the stage.
    for (const s of slots) {
      const tex = s.vista.texture;
      if (!tex || tex === Texture.EMPTY) continue;
      const k = Math.max(w / tex.width, h / tex.height, VIEW_W / tex.width, VIEW_H / tex.height) * 1.02;
      s.vista.scale.set(k);
      s.vista.position.set(v.x + v.w / 2, v.y + v.h / 2);
    }
    for (const s of slots) s.decor?.layout(v);
    // A gentle shade so the panel glass and HUD read over the vista.
    vistaShade.clear();
    vistaShade.rect(x, y, w, h).fill({ color: 0x020a12, alpha: 0.16 });
    vistaShade.rect(x, VIEW_H - 120, w, h).fill({ color: 0x020a12, alpha: 0.1 });

    // Rebake floors if the resolution changed noticeably.
    const res = floorResolution();
    if (Math.abs(res - floorRes) > 0.2) {
      floorRes = res;
      for (const s of slots) {
        if (!s.ready) continue;
        const tex = ctx.assets.texture(`seabed_${s.biome}`);
        s.seabed.bake(tex, res);
      }
    }

    if (useShader) {
      const cres = Math.min(0.8, Math.max(0.4, 0.42 * ctx.view.dpr * ctx.view.scale));
      if (!causticRT || Math.abs(causticRT.source.resolution - cres) > 0.05) {
        causticRT?.destroy(true);
        causticRT = RenderTexture.create({ width: FIELD_W, height: FIELD_H, resolution: cres });
        causticSprite.texture = causticRT;
      }
      const rw = Math.ceil(v.w + 4), rh = Math.ceil(v.h + 4);
      if (!raysRT || raysRT.width !== rw || raysRT.height !== rh) {
        raysRT?.destroy(true);
        raysRT = RenderTexture.create({ width: rw, height: rh, resolution: 0.3 });
        raysSprite.texture = raysRT;
        raysMesh!.geometry = quadGeometry(v.x - 2, v.y - 2, rw, rh);
      }
      raysSprite.position.set(v.x - 2, v.y - 2);
    }
  }

  // ------------------------------------------------------------ update
  let lastWaterKey = '';
  let lastFxKey = '';

  return {
    update(dt: number, state: Readonly<GameState>) {
      const wdt = ctx.time.worldDt;
      const t = ctx.time.world;

      if (state.biome !== target) void setBiome(state.biome, false);

      // Transition progress (real time so it also completes while held).
      const top = slots[slots.length - 1];
      if (top && top.k < 1) {
        top.k = Math.min(1, top.k + dt / TRANSITION);
        const e = smoothstep(0, 1, top.k);
        top.vista.alpha = e;
        top.seabed.sprite.alpha = e;
        if (top.decor) top.decor.root.alpha = e;
        for (const s of slots) if (s !== top && s.decor) s.decor.root.alpha = Math.min(s.decor.root.alpha, 1 - e);
        lookK = top.k;
        if (top.k >= 1) {
          while (slots.length > 1) destroySlot(slots.shift()!);
        }
      }
      if (lookK <= 1 && target) {
        blendLook(look, lookFrom, pickLook(LOOKS[target]), smoothstep(0, 1, Math.min(1, lookK)));
      }
      const waterKey = `${look.waterTop}|${look.waterBottom}`;
      if (layoutDirty || waterKey !== lastWaterKey) {
        layout();
        layoutDirty = false;
        lastWaterKey = waterKey;
      }

      // Hurry: the floor flushes warm and the rim pulses.
      hurryAmt = Math.max(0, Math.min(1, hurryAmt + (state.hurry ? dt : -dt) * 1.5));
      hurryTint.alpha = hurryAmt * (0.05 + 0.05 * Math.sin(t * 5));

      rim.update(wdt, t, { band: look.rim, light: look.rimLight, dark: look.rimDark }, hurryAmt);
      for (const s of slots) s.decor?.update(wdt, t);

      // Caustics + rays (shader → low-res render textures). Frozen world time
      // (pause, card hold) with a settled look needs no re-render.
      const fxKey = `${t}|${look.caustic}|${look.rays}|${look.causticStrength}|${look.rayStrength}|${hurryAmt}|${causticRT?.uid}|${raysRT?.uid}`;
      const fxDirty = fxKey !== lastFxKey;
      lastFxKey = fxKey;
      if (fxDirty && causticMesh && causticRT) {
        causticU.uTime = t;
        (causticU.uLight as Float32Array).set(rgb01(look.caustic));
        causticU.uStrength = look.causticStrength;
        causticU.uHurry = hurryAmt * 0.6;
        renderer.render({ container: causticMesh, target: causticRT, clear: true, clearColor: [0, 0, 0, 0] });
      }
      if (fxDirty && raysMesh && raysRT) {
        raysU.uTime = t;
        (raysU.uLight as Float32Array).set(rgb01(look.rays));
        raysU.uStrength = look.rayStrength;
        renderer.render({ container: raysMesh, target: raysRT, clear: true, clearColor: [0, 0, 0, 0] });
      }

      // Motes rising through the water behind everything.
      const v = ctx.view.visible;
      for (const m of motes) {
        m.y -= m.speed * wdt;
        if (m.y < v.y - 20) {
          m.y = v.y + v.h + 20;
          m.x = v.x + rng() * v.w;
        }
        const sx = m.x + Math.sin(t * 0.7 + m.ph) * 10;
        m.s.position.set(sx, m.y);
        m.s.width = m.s.height = m.size;
        m.s.tint = look.mote;
        m.s.alpha = look.moteAlpha * (0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * m.tw + m.ph)));
      }
      // Very faint marine snow over the floor (under every entity).
      for (const m of snow) {
        m.y -= m.speed * wdt;
        m.x += Math.sin(t * 0.3 + m.ph) * 4 * wdt;
        if (m.y < 8) {
          m.y = FIELD_H - 8;
          m.x = 12 + rng() * (FIELD_W - 24);
        }
        m.s.position.set(m.x, m.y);
        m.s.width = m.s.height = m.size;
        m.s.tint = look.mote;
        const edge = Math.min(m.y, FIELD_H - m.y) / 60;
        m.s.alpha = look.moteAlpha * 0.2 * Math.min(1, edge) * (0.5 + 0.5 * Math.sin(t * m.tw + m.ph));
      }

      // A distant school of fish drifting across the background.
      schoolX += schoolDir * 34 * wdt;
      if (schoolX > v.x + v.w + 260 || schoolX < v.x - 260) {
        schoolDir = -schoolDir;
        schoolY = v.y + 80 + rng() * Math.max(100, v.h - 220);
        schoolX = schoolDir > 0 ? v.x - 250 : v.x + v.w + 250;
      }
      const fishCol = lerpColor(look.waterBottom, 0x000000, 0.25);
      for (const f of school) {
        f.s.position.set(schoolX + f.ox, schoolY + f.oy + Math.sin(t * 2 + f.ph) * 4);
        f.s.scale.x = Math.abs(f.s.scale.x) * schoolDir;
        f.s.tint = fishCol;
        f.s.alpha = 0.5;
      }
    },
    reset() {
      rim.reset();
    },
    destroy() {
      for (const off of offs) off();
      for (const s of slots) destroySlot(s);
      slots.length = 0;
      causticRT?.destroy(true);
      raysRT?.destroy(true);
      causticMesh?.destroy();
      raysMesh?.destroy();
      bgRoot.destroy({ children: true });
      seabedRoot.destroy({ children: true });
      causticRoot.destroy({ children: true });
      raysRoot.destroy({ children: true });
    },
  };
}
