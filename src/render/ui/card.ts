/**
 * src/render/ui/card.ts — the first-encounter card shown while
 * ctx.getApp().card is set (the app holds the sim): a bubble-framed portrait
 * (ctx.assets portrait_<kind>, or a procedural fish on rays), NEW FISH tag,
 * name, species, one-line tip, dismiss prompt and an auto-dismiss timer bar.
 * Click/tap anywhere calls ctx.commands.dismissCard().
 *
 * Owner: ui agent. Overlays zIndex 500.
 */

import { Container, Graphics, Sprite, type Text, type Texture } from 'pixi.js';
import type { AppView } from '../../app/types';
import { CARD_MIN_TIME, ENEMY_INFO, ENEMY_KINDS } from '../../sim/constants';
import type { EnemyKind, GameState } from '../../sim/types';
import type { RenderContext } from '../context';
import { arc, fishContext, glass, keycap, mixHex, pill, touchIcon } from './draw';
import { Scrim } from './menus';
import { Sparks } from './sparks';
import { type TextKit, UI, clamp01, easeInCubic, easeOutBack, easeOutCubic, setText, vgrad } from './theme';

const W = 680;
const H = 320;
const PR = 124; // portrait radius
const PX = -W / 2 + 40 + PR; // portrait centre x

export function createCard(ctx: RenderContext, kit: TextKit) {
  const root = new Container({ label: 'ui.card' });
  root.zIndex = 500;
  root.visible = false;
  root.eventMode = 'none';
  ctx.layers.overlays.addChild(root);
  const scrim = new Scrim(ctx, 0.62, 0.5, 0.7);
  root.addChild(scrim.g);
  root.on('pointertap', () => {
    const c = ctx.getApp().card;
    if (c && c.t >= CARD_MIN_TIME) ctx.commands.dismissCard();
  });

  const card = new Container();
  card.position.set(640, 360);
  root.addChild(card);
  const body = new Graphics();
  card.addChild(body);

  // Portrait.
  const portrait = new Container();
  portrait.position.set(PX, 0);
  card.addChild(portrait);
  const disc = new Graphics();
  const rays = new Graphics();
  const art = new Container();
  const mask = new Graphics().circle(0, 0, PR - 4).fill({ color: 0xffffff });
  const fallback = new Graphics();
  fallback.scale.set(3.4);
  const sprite = new Sprite();
  sprite.anchor.set(0.5);
  art.addChild(rays, fallback, sprite);
  art.mask = mask;
  const rim = new Graphics();
  portrait.addChild(disc, art, mask, rim);

  // Text column.
  const colX = PX + PR + 40;
  const tagRoot = new Container();
  const tagG = new Graphics();
  pill(tagG, 0, -16, 132, 32, UI.gold, 1, UI.ink);
  const tag = kit.make('NEW FISH!', { size: 17, strokeW: 3.5, anchor: [0.5, 0.5] });
  tag.position.set(66, 0);
  tagRoot.addChild(tagG, tag);
  tagRoot.position.set(colX, -H / 2 + 46);
  card.addChild(tagRoot);
  let name: Text = kit.make('', { size: 64, anchor: [0, 0.5] });
  name.position.set(colX - 2, -H / 2 + 108);
  card.addChild(name);
  const species = kit.make('', { size: 19, weight: '600', fill: UI.muted, stroke: null, shadow: false, anchor: [0, 0.5] });
  species.position.set(colX, -H / 2 + 152);
  card.addChild(species);
  const tip = kit.make('', { size: 20, weight: '500', fill: UI.foam, stroke: null, shadow: false, align: 'left', wrap: W / 2 - colX - 30, lineHeight: 26, anchor: [0, 0] });
  tip.position.set(colX, -H / 2 + 176);
  card.addChild(tip);
  const prompt = new Container();
  const promptCap = keycap(kit, 'SPACE', { w: 64, h: 24, size: 12 });
  promptCap.x = 32;
  const promptText = kit.make('or tap to dive back in', { size: 15, weight: '600', fill: UI.muted, stroke: null, shadow: false, anchor: [0, 0.5] });
  promptText.x = 74;
  const promptTap = touchIcon('tap', 24);
  promptTap.x = 12;
  prompt.addChild(promptCap, promptTap, promptText);
  prompt.position.set(colX, H / 2 - 34);
  card.addChild(prompt);
  const timer = new Graphics();
  card.addChild(timer);
  const sparks = new Sparks();
  card.addChild(sparks.root);

  // Portrait textures (optional art).
  const textures = new Map<EnemyKind, Texture | null>();
  void (async () => {
    await ctx.assets.ready;
    for (const k of ENEMY_KINDS) {
      const name = `portrait_${k}`;
      if (!ctx.assets.has(name)) continue;
      textures.set(k, await ctx.assets.get(name));
    }
  })();

  let kind: EnemyKind | null = null;
  let builtKind: EnemyKind | null = null;
  let builtTex: Texture | null = null;
  let openT = 0;
  let closeT = -1;
  let time = 0;
  let lastT = 0;
  let auto = 6;

  function build(k: EnemyKind): void {
    builtKind = k;
    const info = ENEMY_INFO[k];
    const c = info.color;
    body.clear();
    glass(body, -W / 2, -H / 2, W, H, { r: 34, seed: 41, top: mixHex(0x1d7089, c, 0.12), bottom: 0x041a25 });
    // Kind-coloured accent bar along the top.
    body.roundRect(-W / 2 + 30, -H / 2 + 1, W - 60, 5, 2.5).fill({ color: c, alpha: 0.9 });

    disc.clear();
    disc.circle(0, 0, PR + 10).fill({ color: c, alpha: 0.18 });
    disc.circle(0, 0, PR).fill(
      vgrad([
        [0, mixHex(c, 0xffffff, 0.45)],
        [0.55, c],
        [1, mixHex(c, 0x000000, 0.55)],
      ]),
    );
    rays.clear();
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      rays.poly([0, 0, Math.cos(a - 0.12) * PR * 1.5, Math.sin(a - 0.12) * PR * 1.5, Math.cos(a + 0.12) * PR * 1.5, Math.sin(a + 0.12) * PR * 1.5]).fill({ color: 0xffffff, alpha: 0.12 });
    }
    rim.clear();
    rim.circle(0, 0, PR).stroke({ width: 7, color: UI.ink, alpha: 0.95 });
    rim.circle(0, 0, PR - 3).stroke({ width: 3, color: mixHex(c, 0xffffff, 0.55), alpha: 0.9 });
    arc(rim, 0, 0, PR - 18, Math.PI * 1.08, Math.PI * 1.42, 7, 0xffffff, 0.6);
    arc(rim, 0, 0, PR - 18, Math.PI * 0.12, Math.PI * 0.22, 5, 0xffffff, 0.35);
    rim.circle(-PR * 0.42, -PR * 0.62, 5).fill({ color: 0xffffff, alpha: 0.75 });

    fallback.context = fishContext(k);
    const tex = textures.get(k) ?? null;
    builtTex = tex;
    if (tex) {
      sprite.texture = tex;
      const s = ((PR - 4) * 2 * 1.08) / Math.max(tex.width, tex.height);
      sprite.scale.set(s);
      sprite.visible = true;
      fallback.visible = false;
    } else {
      sprite.visible = false;
      fallback.visible = true;
    }

    // Name: gradient in the fish colour.
    name.destroy();
    name = kit.make(info.name, {
      size: 64,
      anchor: [0, 0.5],
      strokeW: 9,
      fill: vgrad([
        [0, mixHex(c, 0xffffff, 0.88)],
        [0.5, mixHex(c, 0xffffff, 0.5)],
        [1, mixHex(c, 0xffffff, 0.12)],
      ]),
    });
    name.position.set(colX - 2, -H / 2 + 108);
    card.addChildAt(name, card.getChildIndex(species));
    setText(species, info.species.replace(/^\w/, (m) => m.toUpperCase()));
    setText(tip, info.tip);
  }

  function update(dt: number, _s: Readonly<GameState>, app: AppView): void {
    time += dt;
    const c = app.mode === 'play' ? app.card : null;
    if (c) {
      if (kind !== c.kind || c.t < lastT) {
        kind = c.kind;
        openT = 0;
        closeT = -1;
        sparks.clear();
      }
      lastT = c.t;
      auto = c.autoDismiss;
      if (builtKind !== kind || (builtTex === null && (textures.get(kind) ?? null) !== null)) build(kind);
      openT += dt;
      if (openT - dt <= 0.2 && openT > 0.2) {
        sparks.emit(PX, 0, { count: 22, color: [ENEMY_INFO[kind].color, 0xffffff, UI.gold], shape: 'star', speed: [180, 380], life: [0.4, 0.9], size: [0.5, 1.2], drag: 2.8 });
        sparks.emit(PX, 0, { count: 10, color: [0xffffff], shape: 'bubble', speed: [60, 180], angle: -Math.PI / 2, spread: 2.4, life: [0.8, 1.4], size: [0.3, 0.8], gravity: -120 });
      }
    } else if (kind && closeT < 0) {
      closeT = 0;
    }
    if (!kind) {
      root.visible = false;
      root.eventMode = 'none';
      return;
    }
    root.visible = true;
    root.eventMode = c ? 'static' : 'none';
    scrim.sync();

    let alpha = clamp01(openT / 0.2);
    let k = easeOutBack(clamp01(openT / 0.45), 1.7);
    let y = 360 + (1 - easeOutCubic(clamp01(openT / 0.4))) * 120;
    if (closeT >= 0) {
      closeT += dt;
      const o = clamp01(closeT / 0.22);
      alpha *= 1 - o;
      k *= 1 - easeInCubic(o) * 0.12;
      y -= easeInCubic(o) * 30;
      if (o >= 1) {
        kind = null;
        root.visible = false;
        root.eventMode = 'none';
        return;
      }
    }
    root.alpha = alpha;
    card.scale.set(k);
    card.y = y;

    const pk = clamp01((openT - 0.12) / 0.4);
    portrait.scale.set(easeOutBack(pk, 2.4));
    portrait.rotation = (1 - pk) * -0.5;
    rays.rotation = time * 0.25;
    fallback.y = Math.sin(time * 2.2) * 4;
    fallback.rotation = Math.sin(time * 1.6) * 0.06;
    sprite.y = Math.sin(time * 2.2) * 3;
    sprite.rotation = Math.sin(time * 1.4) * 0.025;

    const tk = clamp01((openT - 0.18) / 0.3);
    tagRoot.scale.set(easeOutBack(tk, 2.5));
    tagRoot.rotation = -0.05 + Math.sin(time * 3) * 0.02;
    const nk = clamp01((openT - 0.24) / 0.35);
    name.alpha = nk;
    name.scale.set(0.7 + 0.3 * easeOutBack(nk, 2.2));
    species.alpha = clamp01((openT - 0.34) / 0.25);
    tip.alpha = clamp01((openT - 0.42) / 0.3);
    tip.x = colX + (1 - easeOutCubic(clamp01((openT - 0.42) / 0.3))) * 16;
    // Touch players get a tap prompt instead of the SPACE key cap.
    promptCap.visible = !app.touch;
    promptTap.visible = app.touch;
    setText(promptText, app.touch ? 'Tap to dive back in' : 'or click to dive back in');
    promptText.x = app.touch ? 34 : 74;
    const ready = (c?.t ?? 0) >= CARD_MIN_TIME;
    prompt.alpha = ready ? 0.78 + 0.22 * Math.sin(time * 4.5) : 0.3;

    // Auto-dismiss timer along the bottom edge.
    timer.clear();
    const frac = c ? clamp01(1 - c.t / Math.max(0.1, auto)) : 0;
    const tw = W - 80;
    timer.roundRect(-tw / 2, H / 2 - 12, tw, 5, 2.5).fill({ color: 0x000a12, alpha: 0.6 });
    if (frac > 0) timer.roundRect(-tw / 2, H / 2 - 12, tw * frac, 5, 2.5).fill({ color: ENEMY_INFO[kind].color, alpha: 0.9 });

    sparks.update(dt);
  }

  return { update };
}
