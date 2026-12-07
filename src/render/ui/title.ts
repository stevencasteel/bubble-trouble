/**
 * src/render/ui/title.ts — the title screen: key art (keyart_title, slow
 * Ken Burns) alternating with the live attract demo behind a scrim (demo
 * only when the art is missing), the code-built "Clawd's Deep Dive" logo
 * (bubbly Fredoka letterforms with outline, extrude and a travelling shine),
 * tagline, pulsing start button, best score, mute toggle, controls strip and
 * the unofficial fan-game credit.
 *
 * Owner: ui agent. Overlays zIndex 100. Tap anywhere (or the button) starts.
 */

import { Container, Graphics, Rectangle, type Renderer, Sprite, Text, type Texture } from 'pixi.js';
import type { AppView } from '../../app/types';
import type { GameState } from '../../sim/types';
import type { RenderContext } from '../context';
import { Button } from './button';
import { arrowCap, bubble, drawSpeaker, glass, keycap, mixHex, softDiscTexture, touchIcon } from './draw';
import { Sparks } from './sparks';
import { type TextKit, UI, clamp01, damp, easeInOutSine, easeOutBack, easeOutCubic, fmt, lerp, setText, textStyle, vgrad } from './theme';

interface Palette {
  top: number;
  mid: number;
  bottom: number;
  outline: number;
  rim: number;
}

const AQUA: Palette = { top: 0xf2feff, mid: 0x7fe6ff, bottom: 0x2b8fd0, outline: 0x0a2a48, rim: 0xeafcff };
const CORAL: Palette = { top: 0xffe2d2, mid: 0xff9a72, bottom: 0xd9573a, outline: 0x4a1a0e, rim: 0xfff1e8 };

interface Letter {
  /** Transform holder (not displayed): animate it, then call apply(). */
  root: Container;
  /** One container per layer (drop, rim, extrude, outline, face, gloss). */
  parts: Container[];
  shine: Graphics;
  x: number;
  w: number;
  size: number;
}

const LAYERS = 6;

function applyLetter(L: Letter): void {
  const r = L.root;
  for (const p of L.parts) {
    p.position.copyFrom(r.position);
    p.rotation = r.rotation;
    p.scale.copyFrom(r.scale);
    p.alpha = r.alpha;
  }
}

/**
 * One bubbly glyph split over shared layers (drop shadow, light rim, dark
 * extrude, dark outline, gradient face, masked gloss) so neighbouring letters
 * merge into a single sticker instead of cutting into each other.
 */
function bubblyLetter(kit: TextKit, renderer: Renderer, ch: string, size: number, p: Palette, rimK = 0.34): Letter {
  const res = kit.res;
  const mk = (fill: Parameters<typeof textStyle>[0]['fill'], stroke: number | null, sw: number) => {
    const t = new Text({ text: ch, style: textStyle({ size, fill, stroke, strokeW: sw, shadow: false }), resolution: res });
    t.anchor.set(0.5, 0.56);
    return t;
  };
  const drop = mk(0x000000, 0x000000, size * rimK);
  drop.alpha = 0.3;
  drop.y = size * 0.12;
  const rim = mk(p.rim, p.rim, size * rimK);
  const extrude = mk(p.outline, p.outline, size * 0.2);
  extrude.y = size * 0.075;
  const outline = mk(p.outline, p.outline, size * 0.2);
  const face = mk(
    vgrad([
      [0, p.top],
      [0.48, p.mid],
      [1, p.bottom],
    ]),
    mixHex(p.mid, 0xffffff, 0.5),
    size * 0.035,
  );
  // Text masks become rectangle stencils in Pixi v8, so bake the glyph into a sprite (alpha mask).
  const maskText = mk(0xffffff, null, 0);
  const mb = maskText.getLocalBounds();
  const maskTex = renderer.generateTexture({ target: maskText, resolution: res, antialias: true });
  maskText.destroy();
  const mask = new Sprite(maskTex);
  mask.position.set(mb.x, mb.y);
  const gloss = new Graphics();
  gloss.ellipse(-size * 0.1, -size * 0.27, size * 0.26, size * 0.075).fill({ color: 0xffffff, alpha: 0.75 });
  gloss.circle(size * 0.2, -size * 0.3, size * 0.035).fill({ color: 0xffffff, alpha: 0.8 });
  const shine = new Graphics();
  shine.poly([-size * 0.12, -size, size * 0.12, -size, size * 0.02, size, -size * 0.22, size]).fill({ color: 0xffffff, alpha: 0.6 });
  const glossRoot = new Container();
  glossRoot.addChild(gloss, shine);
  glossRoot.mask = mask;
  const glossPart = new Container();
  glossPart.addChild(glossRoot, mask);
  const parts = [drop, rim, extrude, outline, face].map((t) => {
    const c = new Container();
    c.addChild(t);
    return c;
  });
  parts.push(glossPart);
  const w = face.width - size * 0.035;
  return { root: new Container(), parts, shine, x: 0, w, size };
}

function bubblyWord(kit: TextKit, renderer: Renderer, word: string, size: number, p: Palette, tight: number, rimK = 0.34): { root: Container; letters: Letter[] } {
  const root = new Container();
  const layers: Container[] = [];
  for (let i = 0; i < LAYERS; i++) {
    const c = new Container();
    layers.push(c);
    root.addChild(c);
  }
  const letters: Letter[] = [];
  const widths: number[] = [];
  for (const ch of word) {
    if (ch === ' ') {
      letters.push(null as unknown as Letter);
      widths.push(size * 0.34);
      continue;
    }
    const L = bubblyLetter(kit, renderer, ch, size, p, rimK);
    letters.push(L);
    widths.push(L.w - size * tight);
  }
  const total = widths.reduce((a, b) => a + b, 0);
  let x = -total / 2;
  for (let i = 0; i < letters.length; i++) {
    const L = letters[i];
    const cx = x + widths[i] / 2;
    x += widths[i];
    if (!L) continue;
    L.x = cx;
    L.root.x = cx;
    L.parts.forEach((part, li) => layers[li].addChild(part));
    applyLetter(L);
  }
  return { root, letters: letters.filter(Boolean) };
}

export function createTitle(ctx: RenderContext, kit: TextKit) {
  const root = new Container({ label: 'ui.title' });
  root.zIndex = 100;
  root.visible = false;
  root.eventMode = 'none';
  ctx.layers.overlays.addChild(root);
  root.on('pointertap', () => {
    if (ctx.getApp().mode === 'title' && ctx.getApp().modeT > 0.3) ctx.commands.start();
  });

  // ------------------------------------------------------------ backdrop
  const artRoot = new Container();
  const art = new Sprite();
  art.anchor.set(0.5);
  artRoot.addChild(art);
  artRoot.visible = false;
  // Scrim: two fixed gradients (key-art level and demo level) cross-faded by
  // alpha, rebuilt only when the visible rect changes.
  const scrim = new Container();
  const scrimArt = new Graphics();
  const scrimDemo = new Graphics();
  scrim.addChild(scrimArt, scrimDemo);
  root.addChild(artRoot, scrim);
  let artTex: Texture | null = null;
  void (async () => {
    await ctx.assets.ready;
    if (!ctx.assets.has('keyart_title')) return;
    artTex = await ctx.assets.get('keyart_title');
    if (artTex) art.texture = artTex;
  })();

  const sparks = new Sparks();
  root.addChild(sparks.root);

  // ------------------------------------------------------------ logo
  const logo = new Container();
  logo.position.set(640, 178);
  root.addChild(logo);
  // Soft ink vignette behind the logo + tagline so they read on busy key art.
  const halo = new Sprite(softDiscTexture());
  halo.anchor.set(0.5);
  halo.width = 1120;
  halo.height = 470;
  halo.y = 26;
  halo.tint = UI.inkDeep;
  halo.alpha = 0.5;
  logo.addChild(halo);
  const deco = new Container();
  logo.addChild(deco);
  const renderer = ctx.app.renderer;
  const top = bubblyWord(kit, renderer, "Clawd's", 76, CORAL, 0.0, 0.26);
  top.root.position.set(-118, -74);
  top.root.rotation = -0.06;
  const main = bubblyWord(kit, renderer, 'DEEP DIVE', 128, AQUA, 0.0);
  main.root.position.set(0, 46);
  logo.addChild(main.root, top.root);
  const tagline = new Container();
  {
    const t = kit.make('A PUSH-AND-SQUISH UNDERSEA ARCADE', { size: 17, weight: '600', fill: UI.foam, strokeW: 4, spacing: 3 });
    const w = t.width / 2 + 22;
    const g = new Graphics();
    // Frosted pill under the words.
    g.roundRect(-w + 4, -17, (w - 4) * 2, 34, 17).fill({ color: UI.inkDeep, alpha: 0.42 }).stroke({ width: 1, color: UI.rim, alpha: 0.18 });
    for (const s of [-1, 1]) {
      g.moveTo(s * w, 0).lineTo(s * (w + 70), 0).stroke({ width: 2, color: UI.rim, alpha: 0.7, cap: 'round' });
      g.poly([s * w, -5, s * (w - 6), 0, s * w, 5, s * (w + 6), 0]).fill({ color: UI.gold });
    }
    tagline.addChild(g, t);
  }
  tagline.position.set(0, 146);
  logo.addChild(tagline);
  const logoBubbles = [
    { x: -400, y: -40, r: 22, ph: 0 },
    { x: -360, y: 30, r: 11, ph: 1.3 },
    { x: 392, y: -66, r: 26, ph: 2.1 },
    { x: 430, y: 8, r: 12, ph: 0.7 },
    { x: 360, y: 70, r: 8, ph: 2.9 },
    { x: 150, y: -110, r: 14, ph: 1.9 },
  ].map((b) => {
    // Drawn once; the idle drift only moves and scales them.
    const g = bubble(new Graphics(), 0, 0, b.r, 0xc9f6ff, 1);
    deco.addChild(g);
    return { ...b, g };
  });

  // ------------------------------------------------------------ start button
  const start = new Button(kit, { label: 'PRESS SPACE TO DIVE IN', w: 440, h: 62, primary: true, size: 26, onTap: () => ctx.commands.start() });
  start.root.position.set(640, 584);
  root.addChild(start.root);

  // ------------------------------------------------------------ chips
  const bestChip = new Container();
  const bestBg = new Graphics();
  const bestLbl = kit.label('BEST', 12, UI.gold);
  bestLbl.anchor.set(0, 0.5);
  const bestVal = kit.make('0', { size: 24, strokeW: 4.5, anchor: [0, 0.5] });
  bestVal.tint = UI.gold;
  const star = new Graphics();
  {
    const pts: number[] = [];
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 ? 5.2 : 12;
      pts.push(Math.cos(a) * r, Math.sin(a) * r);
    }
    star.poly(pts).fill(vgrad([[0, 0xfff1b8], [1, 0xf2a33a]])).stroke({ width: 2, color: UI.ink, join: 'round' });
  }
  bestChip.addChild(bestBg, star, bestLbl, bestVal);
  root.addChild(bestChip);

  const muteBtn = new Container();
  const muteBg = new Graphics();
  glass(muteBg, -26, -26, 52, 52, { r: 26, grain: false, shadow: true });
  const muteIcon = new Graphics();
  muteBtn.addChild(muteBg, muteIcon);
  muteBtn.eventMode = 'static';
  muteBtn.cursor = 'pointer';
  muteBtn.hitArea = new Rectangle(-28, -28, 56, 56);
  muteBtn.on('pointertap', (e) => {
    e.stopPropagation();
    ctx.commands.toggleMute();
  });
  root.addChild(muteBtn);

  const demoChip = new Container();
  {
    const g = new Graphics();
    g.roundRect(-44, -14, 88, 28, 14).fill({ color: UI.inkDeep, alpha: 0.55 }).stroke({ width: 1.5, color: UI.rim, alpha: 0.6 });
    g.circle(-28, 0, 4.5).fill({ color: UI.danger });
    const t = kit.label('DEMO', 13, UI.foam);
    t.x = 8;
    demoChip.addChild(g, t);
  }
  // Sits where the tagline was, under the compact logo, while the demo plays.
  demoChip.y = 146;
  logo.addChild(demoChip);

  // ------------------------------------------------------------ controls strip
  // Two variants (keyboard / touch), swapped by AppView.touch.
  const strip = new Container();
  strip.position.set(640, 656);
  root.addChild(strip);
  function buildStrip(items: Array<[Container, string]>): Container {
    const c = new Container();
    const W = 780;
    const g = new Graphics();
    glass(g, -W / 2, -24, W, 48, { r: 24, grain: false, alpha: 0.9 });
    c.addChild(g);
    const groups: Container[] = [];
    for (const [cap, label] of items) {
      const gr = new Container();
      const b = cap.getLocalBounds();
      cap.x = -b.x;
      const t = kit.make(label, { size: 16, weight: '600', fill: UI.foam, stroke: null, shadow: false, anchor: [0, 0.5] });
      t.x = b.width + 10;
      t.y = 1;
      gr.addChild(cap, t);
      groups.push(gr);
    }
    const gap = 44;
    const total = groups.reduce((a, g2) => a + g2.width, 0) + gap * (groups.length - 1);
    let x = -total / 2;
    for (const gr of groups) {
      gr.x = x;
      x += gr.width + gap;
      c.addChild(gr);
    }
    return c;
  }
  const arrows = new Container();
  [3, 0, 2, 1].forEach((d, i) => {
    const a = arrowCap(d, 24);
    a.x = i * 27;
    arrows.addChild(a);
  });
  const kbStrip = buildStrip([
    [arrows, 'Swim'],
    [keycap(kit, 'SPACE', { w: 72, h: 24, size: 12 }), 'Push / pop'],
    [keycap(kit, 'ESC', { w: 42, h: 24, size: 12 }), 'Pause'],
    [keycap(kit, 'M', { w: 26, h: 24, size: 12 }), 'Sound'],
  ]);
  const touchStrip = buildStrip([
    [touchIcon('pad', 28), 'Swim'],
    [touchIcon('push', 28), 'Push / pop'],
    [touchIcon('pause', 26), 'Pause'],
  ]);
  strip.addChild(kbStrip, touchStrip);
  // Fan-game credit on a small dark pill so it reads on light sand art.
  const credit = new Container();
  {
    const t = kit.make('Unofficial fan game · not affiliated with or endorsed by Anthropic', { size: 13, weight: '500', fill: 0xcfe6ec, stroke: null, shadow: false, anchor: [1, 0.5] });
    t.x = -12;
    const g = new Graphics();
    g.roundRect(-t.width - 24, -12, t.width + 24, 24, 12).fill({ color: UI.inkDeep, alpha: 0.62 });
    credit.addChild(g, t);
  }
  root.addChild(credit);

  // ------------------------------------------------------------ state
  let time = 0;
  let wasOn = false;
  let cycle = 0;
  let artMix = 1; // 1 = key art, 0 = demo
  let artSettled = false;
  let bubbleAcc = 0;
  let muteKey = '';
  let scrimKey = '';
  let hitKey = '';
  let bestW = -1;
  const ART_FOR = 18;
  const DEMO_FOR = 14;

  function layoutEdges(fullscreenBtn: boolean): void {
    const v = ctx.view.visible;
    // Corner chips mirror the app's fullscreen button (top-left, inside the
    // stage, 48 px in), so the two top corners stay symmetric.
    const x0 = Math.max(v.x, 0);
    const x1 = Math.min(v.x + v.w, 1280);
    const y0 = Math.max(v.y, 0);
    // BEST sits right of the fullscreen button when there is one.
    bestChip.position.set(x0 + (fullscreenBtn ? 96 : 34), y0 + 48);
    muteBtn.position.set(x1 - 48, y0 + 48);
    credit.position.set(x1 - 12, Math.min(v.y + v.h, 760) - 20);
  }

  const scrimGrad = (level: number) =>
    vgrad([
      [0, UI.inkDeep, lerp(0.5, 0.78, level)],
      [0.36, UI.inkDeep, lerp(0.06, 0.5, level)],
      [0.62, UI.inkDeep, lerp(0.0, 0.45, level)],
      [1, UI.inkDeep, lerp(0.62, 0.8, level)],
    ]);
  const DEMO_LEVEL = 0.85;

  /** level 0 = over the key art, DEMO_LEVEL = over the attract demo. */
  function drawScrim(level: number): void {
    const v = ctx.view.visible;
    const key = `${v.x}|${v.y}|${v.w}|${v.h}`;
    if (key !== scrimKey) {
      scrimKey = key;
      scrimArt.clear().rect(v.x - 2, v.y - 2, v.w + 4, v.h + 4).fill(scrimGrad(0));
      scrimDemo.clear().rect(v.x - 2, v.y - 2, v.w + 4, v.h + 4).fill(scrimGrad(DEMO_LEVEL));
    }
    const k = clamp01(level / DEMO_LEVEL);
    scrimArt.alpha = 1 - k;
    scrimDemo.alpha = k;
  }

  function update(dt: number, _s: Readonly<GameState>, app: AppView): void {
    const on = app.mode === 'title';
    if (on !== wasOn) {
      wasOn = on;
      root.visible = on;
      root.eventMode = on ? 'static' : 'none';
      cycle = 0;
      artMix = 1;
      sparks.clear();
    }
    if (!on) return;
    time += dt;
    const t = app.modeT;
    layoutEdges(app.fullscreenSupported);
    const v = ctx.view.visible;
    const hk = `${v.x}|${v.y}|${v.w}|${v.h}`;
    if (hk !== hitKey) {
      hitKey = hk;
      root.hitArea = new Rectangle(v.x, v.y, v.w, v.h);
    }

    // Key art ⇄ attract demo.
    const hasArt = !!artTex;
    if (hasArt) {
      cycle = (cycle + dt) % (ART_FOR + DEMO_FOR);
      const want = cycle < ART_FOR ? 1 : 0;
      // The texture usually lands a beat after the title opens: bring it up
      // quickly the first time so the board never ghosts through the art.
      if (artMix > 0.995) artSettled = true;
      artMix = damp(artMix, want, artSettled ? 2.2 : 9, dt);
    } else {
      artMix = 0;
    }
    artRoot.visible = hasArt && artMix > 0.01;
    if (artRoot.visible && artTex) {
      const cover = Math.max(v.w / artTex.width, v.h / artTex.height);
      const kb = 1.04 + 0.035 * easeInOutSine((time / 24) % 1 < 0.5 ? ((time / 24) % 1) * 2 : 2 - ((time / 24) % 1) * 2);
      art.scale.set(cover * kb);
      art.position.set(640 + Math.sin(time * 0.05) * 14, 360 + Math.cos(time * 0.04) * 8);
      artRoot.alpha = artMix;
    }
    const demo = 1 - artMix;
    drawScrim(hasArt ? demo * DEMO_LEVEL : DEMO_LEVEL);
    // Without key art the full title always sits over the demo: no chip needed.
    demoChip.visible = hasArt && demo > 0.5;
    demoChip.alpha = clamp01((demo - 0.5) * 4) * (0.75 + 0.25 * Math.sin(time * 3));

    // Logo: drops in on entry; compact at the top while the demo plays (with art).
    const compact = hasArt ? demo : 0;
    logo.scale.set(lerp(1, 0.62, compact));
    logo.y = lerp(178, 118, compact);
    tagline.alpha = 1 - compact;
    halo.alpha = 0.5 * (1 - compact);
    // The chip keeps its own size under the shrunken logo.
    demoChip.scale.set(1 / logo.scale.x);
    demoChip.y = 146 - 14 * compact;
    const words = [top, main];
    let idx = 0;
    for (const wd of words) {
      wd.letters.forEach((L, i) => {
        const lt = t - 0.08 - idx * 0.055;
        idx++;
        const k = clamp01(lt / 0.5);
        const drop = (1 - easeOutBack(k, 2.0)) * -160;
        const bob = Math.sin(time * 2.1 + i * 0.62 + (wd === top ? 1.7 : 0)) * (wd === top ? 3 : 5);
        L.root.y = drop + bob * clamp01(lt - 0.4);
        L.root.alpha = clamp01(lt / 0.12);
        L.root.rotation = (1 - k) * (i % 2 ? 0.35 : -0.35) + Math.sin(time * 1.6 + i * 0.8) * 0.035;
        const sq = 1 + Math.sin(time * 4.2 + i * 0.62) * 0.015;
        L.root.scale.set(sq, 2 - sq);
        // Shine sweep every 4 s, travelling left to right across the logo.
        const sweep = ((time - 1.2) % 4) / 4;
        const gx = wd.root.x + L.x;
        const sx = lerp(-700, 700, sweep * 1.6) - gx;
        L.shine.x = sx;
        L.shine.visible = Math.abs(sx) < L.size;
        applyLetter(L);
      });
    }
    // Decorative bubbles around the logo.
    deco.alpha = clamp01((t - 0.6) / 0.6);
    for (const b of logoBubbles) {
      b.g.position.set(b.x + Math.cos(time * 0.9 + b.ph) * 4, b.y + Math.sin(time * 1.3 + b.ph) * 8);
      b.g.scale.set(0.96 + 0.04 * Math.sin(time * 3 + b.ph));
    }
    const tk = clamp01((t - 0.55) / 0.4);
    tagline.scale.set(0.85 + 0.15 * easeOutBack(tk));
    tagline.alpha *= tk;

    // Start button.
    start.setLabel(app.touch ? 'TAP TO DIVE IN' : 'PRESS SPACE TO DIVE IN');
    kbStrip.visible = !app.touch;
    touchStrip.visible = app.touch;
    const bk = clamp01((t - 0.8) / 0.4);
    start.root.alpha = bk;
    start.root.y = 584 + (1 - easeOutCubic(bk)) * 30;
    start.update(dt, 0.035 * (0.5 + 0.5 * Math.sin(time * 4.2)));
    start.root.scale.set(start.root.scale.x * (1 - 0.08 * compact));

    // Best + mute.
    setText(bestVal, fmt(app.hiScore));
    bestLbl.position.set(28, -9);
    bestVal.position.set(27, 10);
    star.position.set(14, 0);
    const bw = Math.max(bestVal.width, bestLbl.width) + 50;
    if (bw !== bestW) {
      bestW = bw;
      bestBg.clear();
      glass(bestBg, -6, -26, bw, 52, { r: 26, grain: false });
    }
    // No score yet: no chip (a "BEST 0" badge reads as placeholder).
    bestChip.visible = app.hiScore > 0;
    bestChip.alpha = clamp01((t - 1.0) / 0.4);
    const mk = `${app.muted}`;
    if (mk !== muteKey) {
      muteKey = mk;
      drawSpeaker(muteIcon, app.muted);
    }
    muteBtn.alpha = bestChip.alpha;

    strip.alpha = clamp01((t - 1.1) / 0.5);
    strip.y = 656 + (1 - easeOutCubic(clamp01((t - 1.1) / 0.5))) * 20;
    credit.alpha = 0.85 * strip.alpha;

    // Ambient rising bubbles (rate based).
    bubbleAcc += dt * 3.2;
    while (bubbleAcc >= 1) {
      bubbleAcc -= 1;
      const x = v.x + Math.random() * v.w;
      sparks.emit(x, v.y + v.h + 20, { count: 1, color: [0xd8f8ff, 0xbfefff], shape: 'bubble', speed: [50, 110], angle: -Math.PI / 2, spread: 0.3, life: [6, 9], size: [0.3, 1.1], drag: 0.05 });
    }
    sparks.update(dt);
  }

  return { update };
}
