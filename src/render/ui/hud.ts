/**
 * src/render/ui/hud.ts — the two sea-glass side panels (frames in
 * `layers.panels`) and their live readouts (in `layers.hud`):
 *
 *   left : wordmark · SCORE (roll-up) + BEST · ROUND n + name · ENEMIES LEFT
 *          (one row per kind: icon, count, swimming/egg pips) · controls
 *   right: BONUS (drain bar, low-time pulse, HURRY) · MULTIPLIER ring ·
 *          LIVES (tiny Clawds) · EXTRA letters · power-up timers · tips
 *
 * Owner: ui agent.
 */

import { Container, Graphics, type Text } from 'pixi.js';
import type { AppView } from '../../app/types';
import { BONUS_BEEP_BELOW, CAPTURE_TIME, ENEMY_INFO, ENEMY_KINDS, EXTRA_COLORS, EXTRA_LETTERS, INVINCIBLE_TIME, MULT_MAX, PANEL_LEFT, PANEL_RIGHT } from '../../sim/constants';
import type { EnemyKind, GameState } from '../../sim/types';
import type { RenderContext } from '../context';
import { arc, arrowCap, clawdContext, fishContext, glass, keycap, mixHex, touchIcon, well } from './draw';
import { Sparks } from './sparks';
import { Spring, type TextKit, TYPE, UI, clamp01, damp, easeOutBack, fmt, mix, setText, vgrad } from './theme';

const LX = PANEL_LEFT.x;
const LW = PANEL_LEFT.w;
const LCX = LX + LW / 2;
const RX = PANEL_RIGHT.x;
const RW = PANEL_RIGHT.w;
const RCX = RX + RW / 2;
const PAD = 10;

const TIPS = [
  'Line up 3+ fish in one push to raise the multiplier.',
  'Push a blocked bubble to pop it.',
  'Swim over a frozen fish for 100 × multiplier.',
  'Join every jewel bubble for a big bonus.',
  'Blue bubbles bounce once, purple twice.',
  'Thump a wall to stun fish touching it.',
  'Dynamite bubbles go boom. Mind the red zone!',
];

interface KindRow {
  kind: EnemyKind;
  root: Container;
  icon: Graphics;
  count: Text;
  pips: Graphics;
  check: Graphics;
  pop: Spring;
  shown: number;
  key: string;
  alpha: number;
}

export interface Hud {
  update(dt: number, s: Readonly<GameState>, app: AppView): void;
  reset(): void;
}

export function createHud(ctx: RenderContext, kit: TextKit): Hud {
  const frames = new Container({ label: 'ui.panelFrames' });
  ctx.layers.panels.addChild(frames);
  const hud = new Container({ label: 'ui.readouts' });
  ctx.layers.hud.addChild(hud);
  const sparks = new Sparks();

  // ------------------------------------------------------------ static frames
  const fg = new Graphics();
  glass(fg, LX, PANEL_LEFT.y, LW, PANEL_LEFT.h, { r: 22, seed: 3 });
  glass(fg, RX, PANEL_RIGHT.y, RW, PANEL_RIGHT.h, { r: 22, seed: 11 });
  const WX = LX + PAD;
  const WW = LW - PAD * 2;
  const RWX = RX + PAD;
  well(fg, WX, 118, WW, 118);
  well(fg, WX, 246, WW, 110);
  well(fg, RWX, 42, WW, 102);
  well(fg, RWX, 154, WW, 148);
  well(fg, RWX, 312, WW, 88);
  well(fg, RWX, 410, WW, 78);
  well(fg, RWX, 498, WW, 84);
  // Score divider.
  fg.moveTo(WX + 16, 190).lineTo(WX + WW - 16, 190).stroke({ width: 1, color: UI.rim, alpha: 0.18 });
  frames.addChild(fg);
  well(fg, WX, 366, WW, 206);
  // The controls well is dropped in compact mode (small touch screens, where
  // the on-screen pad sits over the panel's lower corner anyway).
  const ctlWell = new Graphics();
  well(ctlWell, WX, 582, WW, 98);
  frames.addChild(ctlWell);
  /** Section labels: their font grows in compact mode (base size kept here). */
  const scalable: Array<{ t: Text; size: number }> = [];
  const grow = (t: Text): Text => {
    scalable.push({ t, size: t.style.fontSize as number });
    return t;
  };

  // ------------------------------------------------------------ wordmark
  const brand = new Container();
  brand.position.set(LCX, 76);
  const b1 = kit.make("Clawd's", { size: 22, fill: vgrad([[0, 0xffc3a8], [1, 0xf0805c]]), strokeW: 5 });
  b1.position.set(-6, -18);
  b1.rotation = -0.06;
  const b2 = kit.make('DEEP DIVE', { size: 25, fill: vgrad([[0, 0xe9fdff], [0.6, 0x86e8ff], [1, 0x3aa8d8]]), strokeW: 5, spacing: 1 });
  b2.position.set(0, 10);
  brand.addChild(b1, b2);
  hud.addChild(brand);

  // ------------------------------------------------------------ left readouts
  const lbl = (s: string, x: number, y: number, size?: number) => {
    const t = grow(kit.label(s, size));
    t.position.set(x, y);
    hud.addChild(t);
    return t;
  };
  lbl('SCORE', LCX, 134);
  const score = kit.make('0', { size: TYPE.num + 2, strokeW: 5 });
  score.position.set(LCX, 165);
  hud.addChild(score);
  const bestLbl = lbl('BEST', LCX, 205, 11);
  const best = kit.make('0', { size: 19, strokeW: 4 });
  best.tint = UI.gold;
  best.position.set(LCX, 224);
  hud.addChild(best);

  lbl('ROUND', LCX, 262);
  const round = kit.make('1', { size: 46, strokeW: 6 });
  round.position.set(LCX, 300);
  hud.addChild(round);
  const roundName = kit.make('', { size: 14, weight: '600', fill: UI.muted, stroke: null, shadow: false, wrap: WW - 8, lineHeight: 15 });
  grow(roundName);
  roundName.position.set(LCX, 337);
  hud.addChild(roundName);

  lbl('ENEMIES LEFT', LCX, 382);
  const rowsRoot = new Container();
  hud.addChild(rowsRoot);
  const allClear = kit.make('ALL CLEAR!', { size: 18, fill: UI.good, strokeW: 4 });
  allClear.position.set(LCX, 470);
  allClear.visible = false;
  hud.addChild(allClear);
  const rows = new Map<EnemyKind, KindRow>();
  for (const kind of ENEMY_KINDS) {
    // Row origin is the well's centre so the whole row can scale up in place.
    const root = new Container();
    root.x = LCX;
    const icon = new Graphics(fishContext(kind));
    icon.scale.set(0.62);
    icon.position.set(-WW / 2 + 30, 0);
    const count = kit.make('×0', { size: 21, strokeW: 4 });
    count.anchor.set(0, 0.5);
    count.position.set(-WW / 2 + 50, 0);
    const pips = new Graphics();
    // Placed right after the count each time it changes (see update).
    pips.position.set(0, 0);
    const check = new Graphics();
    check.moveTo(-7, 0).lineTo(-2, 5).lineTo(8, -6).stroke({ width: 4.5, color: UI.ink, cap: 'round', join: 'round' });
    check.moveTo(-7, 0).lineTo(-2, 5).lineTo(8, -6).stroke({ width: 2.6, color: UI.good, cap: 'round', join: 'round' });
    check.position.set(WW / 2 - 24, 0);
    root.addChild(icon, count, pips, check);
    root.visible = false;
    rowsRoot.addChild(root);
    rows.set(kind, { kind, root, icon, count, pips, check, pop: new Spring(1, 1, 300, 14), shown: -1, key: '', alpha: 1 });
  }
  const roundKinds = new Set<EnemyKind>();

  // Controls (bottom of the left panel).
  const ctl = new Container();
  ctl.position.set(LCX, 0);
  hud.addChild(ctl);
  {
    const y0 = 600;
    const small = { size: 13, weight: '600' as const, fill: UI.muted, stroke: null, shadow: false, anchor: [0, 0.5] as [number, number] };
    const arrows = new Container();
    const up = arrowCap(0, 20);
    up.position.set(0, -11);
    const l = arrowCap(3, 20);
    l.position.set(-22, 11);
    const d = arrowCap(2, 20);
    d.position.set(0, 11);
    const r = arrowCap(1, 20);
    r.position.set(22, 11);
    arrows.addChild(up, l, d, r);
    arrows.position.set(-30, y0);
    const swim = kit.make('swim', small);
    swim.position.set(8, y0 + 1);
    const sp = keycap(kit, 'SPACE', { w: 58, h: 20, size: 10 });
    sp.position.set(-30, y0 + 40);
    const push = kit.make('push', small);
    push.position.set(8, y0 + 41);
    const esc = keycap(kit, 'ESC', { w: 32, h: 20, size: 10 });
    esc.position.set(-50, y0 + 70);
    const ps = kit.make('pause', { ...small, size: 12 });
    ps.position.set(-31, y0 + 71);
    const m = keycap(kit, 'M', { w: 20, h: 20, size: 10 });
    m.position.set(16, y0 + 70);
    const mu = kit.make('mute', { ...small, size: 12 });
    mu.position.set(29, y0 + 71);
    ctl.addChild(arrows, swim, sp, push, esc, ps, m, mu);
  }
  // Touch variant of the same block.
  const ctlTouch = new Container();
  ctlTouch.position.set(LCX, 0);
  ctlTouch.visible = false;
  hud.addChild(ctlTouch);
  {
    const small = { size: 13, weight: '600' as const, fill: UI.muted, stroke: null, shadow: false, anchor: [0, 0.5] as [number, number] };
    const rowsT: Array<[Container, string]> = [
      [touchIcon('pad', 30), 'swim'],
      [touchIcon('push', 26), 'push'],
      [touchIcon('pause', 22), 'pause'],
    ];
    rowsT.forEach(([icon, label], i) => {
      const y = 598 + i * 34;
      icon.position.set(-30, y);
      const t = kit.make(label, small);
      t.position.set(8, y + 1);
      ctlTouch.addChild(icon, t);
    });
  }

  // ------------------------------------------------------------ right readouts
  lbl('BONUS', RCX, 58);
  const bonus = kit.make('0', { size: 34, strokeW: 6 });
  bonus.position.set(RCX, 94);
  bonus.tint = UI.gold;
  hud.addChild(bonus);
  const hurryTxt = kit.make('HURRY!', { size: 32, strokeW: 6 });
  hurryTxt.position.set(RCX, 94);
  hurryTxt.tint = UI.danger;
  hurryTxt.visible = false;
  hud.addChild(hurryTxt);
  const bonusBar = new Graphics();
  hud.addChild(bonusBar);

  lbl('MULTIPLIER', RCX, 170);
  const ringC = { x: RCX, y: 238 };
  const ring = new Graphics();
  hud.addChild(ring);
  const multTxt = kit.make('×1', { size: 34, strokeW: 6 });
  multTxt.position.set(ringC.x, ringC.y + 1);
  hud.addChild(multTxt);

  lbl('LIVES', RCX, 328);
  const livesRoot = new Container();
  hud.addChild(livesRoot);
  // Up to 4 tiny Clawds; from 5 lives on, 3 of them plus a "+n" count.
  const LIFE_ICONS = 4;
  const LIFE_GAP = 33;
  const lifeIcons: Array<{ c: Container; s: Spring }> = [];
  for (let i = 0; i < LIFE_ICONS; i++) {
    const c = new Container();
    const g = new Graphics(clawdContext());
    g.scale.set(0.5);
    c.addChild(g);
    c.position.set(RCX + (i - 1.5) * LIFE_GAP, 362);
    c.scale.set(0);
    livesRoot.addChild(c);
    lifeIcons.push({ c, s: new Spring(0, 0, 320, 15) });
  }
  const livesMore = kit.make('', { size: 20, strokeW: 4.5, anchor: [0, 0.5] });
  livesMore.position.set(RCX + 42, 364);
  hud.addChild(livesMore);
  const livesShown = (lives: number) => (lives > LIFE_ICONS ? 3 : Math.max(0, lives));

  lbl('EXTRA', RCX, 426);
  const letters: Array<{ c: Container; g: Graphics; t: Text; s: Spring; lit: boolean | null }> = [];
  for (let i = 0; i < 5; i++) {
    const c = new Container();
    c.position.set(RCX + (i - 2) * 27, 458);
    const g = new Graphics();
    const t = kit.make(EXTRA_LETTERS[i], { size: 15, strokeW: 3.5 });
    t.y = 0.5;
    c.addChild(g, t);
    hud.addChild(c);
    letters.push({ c, g, t, s: new Spring(1, 1, 320, 12), lit: null });
  }

  // Power-up timers.
  const powerRoot = new Container();
  hud.addChild(powerRoot);
  const powerBars: Array<{ label: Text; bar: Graphics; a: number; color: number }> = [];
  for (const [name, color] of [
    ['INVINCIBLE', UI.gold],
    ['FROZEN FISH', UI.cyan],
  ] as Array<[string, number]>) {
    const label = grow(kit.label(name, 11, color));
    const bar = new Graphics();
    powerRoot.addChild(label, bar);
    powerBars.push({ label, bar, a: 0, color });
  }
  const powerHead = grow(kit.label('POWER-UPS', 12));
  powerHead.position.set(RCX, 514);
  const powerNone = grow(kit.make('none active', { size: 13, weight: '500', fill: UI.muted, stroke: null, shadow: false }));
  powerNone.position.set(RCX, 548);
  powerNone.alpha = 0.6;
  hud.addChild(powerHead, powerNone);

  // Tips.
  const tipFrame = new Graphics();
  well(tipFrame, RWX, 592, WW, 88);
  frames.addChild(tipFrame);
  const tipHead = kit.label('TIP', 11, UI.gold);
  tipHead.position.set(RCX, 606);
  hud.addChild(tipHead);
  const tip = kit.make(TIPS[0], { size: 13, weight: '500', fill: UI.foam, stroke: null, shadow: false, wrap: WW - 14, lineHeight: 16 });
  tip.position.set(RCX, 642);
  hud.addChild(tip);

  hud.addChild(sparks.root);

  // ------------------------------------------------------------ state
  let shownScore = 0;
  let lastScore = 0;
  const scoreBump = new Spring(1, 1, 380, 13);
  const roundBump = new Spring(1, 1, 300, 12);
  const bonusBump = new Spring(1, 1, 300, 12);
  const multBump = new Spring(1, 1, 260, 10);
  let scoreFlash = 0;
  let multFill = 0;
  let multFlash = 0;
  let lastMult = 1;
  let ringKey = '';
  let tipIdx = 0;
  let tipT = 0;
  let time = 0;
  let newBestShown = false;
  let lastLives = -1;
  let lastLivesRaw = 0;
  let lastBonusDrawn = -1;
  let prevHurry = false;
  let waveT = -1;

  const off: Array<() => void> = [];
  off.push(
    ctx.events.on('points', (e) => {
      if (e.quiet) return;
      scoreBump.kick(e.points >= 1000 ? 7 : 4);
      scoreFlash = 1;
    }),
    ctx.events.on('multiplierUp', () => {
      multBump.kick(9);
      multFlash = 1;
      sparks.emit(ringC.x, ringC.y, { count: 14, color: [UI.gold, 0xffffff, UI.coral], shape: 'star', speed: [80, 200], life: [0.4, 0.8], size: [0.5, 1.0] });
    }),
    ctx.events.on('multiplierReset', () => {
      multBump.kick(-4);
    }),
    ctx.events.on('extraLetter', (e) => {
      const L = letters[e.letter];
      if (L) {
        L.s.kick(10);
        sparks.emit(L.c.x, L.c.y, { count: 8, color: [EXTRA_COLORS[e.letter], 0xffffff], shape: 'star', speed: [60, 160], life: [0.35, 0.7], size: [0.4, 0.8] });
        sparks.emit(L.c.x, L.c.y, { count: 1, color: EXTRA_COLORS[e.letter], shape: 'ring', speed: [0, 0], life: [0.45, 0.45], size: [1.2, 1.2] });
      }
      if (e.complete) waveT = -0.001;
    }),
    ctx.events.on('roundIntro', () => {
      roundBump.kick(8);
      roundKinds.clear();
    }),
    ctx.events.on('livesChanged', (e) => {
      if (e.delta > 0) {
        const i = Math.min(livesShown(e.lives), LIFE_ICONS) - 1;
        const ic = lifeIcons[i];
        if (ic) sparks.emit(ic.c.x, ic.c.y, { count: 10, color: [UI.clawd, UI.gold, 0xffffff], shape: 'star', speed: [60, 180], life: [0.4, 0.8] });
      }
    }),
    ctx.events.on('bonusLow', () => bonusBump.kick(6)),
    ctx.events.on('hurryStart', () => bonusBump.kick(10)),
  );

  function reset(): void {
    const s = ctx.getState();
    shownScore = s.score;
    lastScore = s.score;
    roundKinds.clear();
    sparks.clear();
    lastLives = -1;
    newBestShown = false;
    multFill = (s.mult - 1) / (MULT_MAX - 1);
    lastMult = s.mult;
    for (const ic of lifeIcons) ic.s.snap(0);
  }

  /** Small screens (phone landscape): bigger labels, no controls / tip wells. */
  let compact: boolean | null = null;
  function setCompact(on: boolean): void {
    if (on === compact) return;
    compact = on;
    const k = on ? 1.38 : 1;
    for (const { t, size } of scalable) t.style.fontSize = Math.round(size * k);
    roundName.style.wordWrapWidth = WW - 8;
    roundName.style.lineHeight = Math.round(15 * k);
    ctlWell.visible = !on;
    tipFrame.visible = !on;
    tipHead.visible = tip.visible = !on;
  }

  // ------------------------------------------------------------ drawing helpers
  function drawRing(fill: number, mult: number, flash: number): void {
    // Redrawn only when what it shows changes (fill, step, flash); nothing here animates with time.
    const key = `${fill.toFixed(3)}|${mult}|${flash.toFixed(2)}`;
    if (key === ringKey) return;
    ringKey = key;
    const g = ring;
    g.clear();
    const { x, y } = ringC;
    const R = 46;
    const heat = clamp01((mult - 1) / (MULT_MAX - 1));
    // Glow disc.
    const glow = mix(0x2a8fd0, 0xff7a3a, heat);
    g.circle(x, y, R + 6).fill({ color: glow, alpha: 0.08 + 0.1 * heat + 0.25 * flash });
    g.circle(x, y, R - 9).fill(vgrad([[0, mix(0x1d6d8c, 0x8c3a1d, heat), 0.9], [1, mix(0x072838, 0x2b0f08, heat), 0.95]]));
    g.circle(x, y, R - 9).stroke({ width: 2, color: 0x000a10, alpha: 0.7 });
    // Track + segments (one per multiplier step above ×1).
    const segs = MULT_MAX - 1;
    const gap = 0.16;
    const a0 = -Math.PI / 2;
    const span = (Math.PI * 2) / segs;
    const segColors = [0x5fd8ff, 0xffd166, 0xffa142, 0xff5d4a];
    for (let i = 0; i < segs; i++) {
      const s0 = a0 + i * span + gap / 2;
      const s1 = a0 + (i + 1) * span - gap / 2;
      arc(g, x, y, R, s0, s1, 10, 0x020c12, 0.85);
      arc(g, x, y, R, s0, s1, 7, 0x16485a, 0.6);
      const f = clamp01(fill * segs - i);
      if (f > 0.001) {
        const e = s0 + (s1 - s0) * f;
        const c = segColors[i];
        arc(g, x, y, R, s0, e, 8, c, 1);
        arc(g, x, y, R - 1.5, s0, e, 2.5, mixHex(c, 0xffffff, 0.6), 0.9);
      }
    }
    // Rim and gloss.
    g.circle(x, y, R + 6).stroke({ width: 1.5, color: UI.rim, alpha: 0.35 });
    arc(g, x, y, R - 14, Math.PI * 1.1, Math.PI * 1.45, 3, 0xffffff, 0.55);
    if (flash > 0.01) g.circle(x, y, R + 6 + (1 - flash) * 14).stroke({ width: 3 * flash, color: UI.gold, alpha: flash });
  }

  function drawLetter(i: number, lit: boolean): void {
    const L = letters[i];
    const g = L.g;
    g.clear();
    const c = EXTRA_COLORS[i];
    const r = 12;
    if (lit) {
      g.circle(0, 0, r + 3).fill({ color: c, alpha: 0.25 });
      g.circle(0, 0, r).fill(vgrad([[0, mixHex(c, 0xffffff, 0.35)], [1, mixHex(c, 0x000000, 0.2)]]));
      g.circle(0, 0, r).stroke({ width: 2, color: UI.ink });
      arc(g, 0, 0, r * 0.68, Math.PI * 1.1, Math.PI * 1.45, 2.4, 0xffffff, 0.85);
      L.t.alpha = 1;
      L.t.tint = 0xffffff;
    } else {
      g.circle(0, 0, r).fill({ color: 0xbff4ff, alpha: 0.06 });
      g.circle(0, 0, r).stroke({ width: 1.5, color: c, alpha: 0.45 });
      L.t.alpha = 0.4;
      L.t.tint = mixHex(c, 0xffffff, 0.4);
    }
  }

  function drawPips(row: KindRow, alive: number, eggs: number): void {
    const g = row.pips;
    g.clear();
    const n = Math.min(6, alive + eggs);
    // Swimming fish first (kind-coloured dots), then eggs (cream ovals with
    // kind spots). 1-3 in a row; 4 as 2×2; 5-6 as 3 + 2/3.
    const cols = n <= 3 ? n : n === 4 ? 2 : 3;
    const rowsN = Math.ceil(n / Math.max(1, cols));
    const STEP = 13.5;
    const color = ENEMY_INFO[row.kind].color;
    for (let i = 0; i < n; i++) {
      const col = i % cols;
      const r = Math.floor(i / cols);
      const x = 5.5 + col * STEP;
      const y = (rowsN > 1 ? -STEP / 2 : 0) + r * STEP;
      if (i < alive) {
        g.circle(x, y, 5.6).fill({ color: mixHex(color, 0xffffff, 0.2) }).stroke({ width: 1.8, color: UI.ink });
        g.circle(x - 1.8, y - 1.9, 1.7).fill({ color: 0xffffff, alpha: 0.75 });
      } else {
        g.ellipse(x, y, 4.6, 6).fill({ color: 0xf6efd6 }).stroke({ width: 1.6, color: UI.ink });
        g.circle(x - 1.3, y - 1, 1.5).fill({ color });
        g.circle(x + 1.6, y + 2.2, 1.1).fill({ color });
      }
    }
  }

  function drawPower(s: Readonly<GameState>, dt: number): void {
    const vals = [s.player.invincible / INVINCIBLE_TIME, s.captureTotal > 0 ? s.captureLeft / s.captureTotal : s.captureLeft / CAPTURE_TIME];
    let y = 512;
    let any = 0;
    for (let i = 0; i < powerBars.length; i++) {
      const pb = powerBars[i];
      const v = clamp01(vals[i]);
      pb.a = damp(pb.a, v > 0 ? 1 : 0, 10, dt);
      const vis = pb.a > 0.01;
      pb.label.visible = pb.bar.visible = vis;
      if (!vis) continue;
      const slide = (1 - pb.a) * 20;
      pb.label.alpha = pb.bar.alpha = pb.a;
      pb.label.position.set(RCX + slide, y);
      const g = pb.bar;
      g.clear();
      const bx = RWX + 8 + slide;
      const bw = WW - 16;
      g.roundRect(bx, y + 9, bw, 12, 6).fill({ color: 0x010b12, alpha: 0.7 }).stroke({ width: 1.2, color: pb.color, alpha: 0.5 });
      const low = v < 0.25 ? 0.5 + 0.5 * Math.sin(time * 18) : 1;
      if (v > 0) {
        g.roundRect(bx + 2, y + 11, Math.max(8, (bw - 4) * v), 8, 4).fill({ color: pb.color, alpha: low });
        g.roundRect(bx + 4, y + 12, Math.max(4, (bw - 8) * v), 2.5, 1.2).fill({ color: 0xffffff, alpha: 0.45 * low });
      }
      y += 34 * pb.a;
      any = Math.max(any, pb.a);
    }
    powerHead.alpha = 1 - any;
    powerNone.alpha = 0.6 * (1 - any);
  }

  // ------------------------------------------------------------ update
  function update(dt: number, s: Readonly<GameState>, app: AppView): void {
    time += dt;

    // Score roll-up: fast exponential approach, integer display.
    if (s.score < shownScore || Math.abs(s.score - shownScore) > 2e6) shownScore = s.score;
    if (s.score !== lastScore) lastScore = s.score;
    const diff = s.score - shownScore;
    if (diff > 0) shownScore = Math.min(s.score, shownScore + Math.max(diff * (1 - Math.exp(-9 * dt)), 60 * dt * 10));
    setText(score, fmt(shownScore));
    const sb = scoreBump.step(dt);
    score.scale.set(Math.min(1.35, Math.max(0.85, sb)));
    scoreFlash = Math.max(0, scoreFlash - dt * 3);
    score.tint = mix(0xffffff, UI.gold, scoreFlash);
    if (score.width > LW - 28) score.scale.set(score.scale.x * ((LW - 28) / score.width));

    // The attract demo never touches the player's best.
    // Follows the rolled score so BEST never runs ahead of SCORE mid roll-up.
    const hi = s.demo ? app.hiScore : Math.max(app.hiScore, Math.floor(shownScore));
    // No best yet: a dash, not a placeholder-looking "0".
    setText(best, hi > 0 ? fmt(hi) : '—');
    const beating = !s.demo && app.hiScore > 0 && s.score > app.hiScore;
    if (beating && !newBestShown) {
      newBestShown = true;
      sparks.emit(LCX, 222, { count: 12, color: [UI.gold, 0xffffff], shape: 'star', speed: [50, 150], life: [0.4, 0.8] });
    }
    setText(bestLbl, beating ? 'NEW BEST!' : 'BEST');
    bestLbl.tint = beating ? mix(UI.gold, 0xffffff, 0.5 + 0.5 * Math.sin(time * 8)) : 0xffffff;

    setText(round, String(s.round));
    round.scale.set(roundBump.step(dt));
    setText(roundName, s.roundName);

    // Enemies by kind.
    for (const k of ENEMY_KINDS) if (s.enemiesLeft.byKind[k] > 0) roundKinds.add(k);
    let anyRow = false;
    const order = ENEMY_KINDS.filter((k) => roundKinds.has(k));
    // Few kinds: bigger rows that fill the well.
    const big = order.length <= 2 ? 1.12 : order.length === 3 ? 1.05 : 1;
    const step = order.length > 3 ? 40 : 46;
    let ry = 478 - ((order.length - 1) * step * big) / 2;
    for (const k of ENEMY_KINDS) {
      const row = rows.get(k)!;
      const on = roundKinds.has(k);
      row.root.visible = on;
      if (!on) continue;
      anyRow = true;
      const n = s.enemiesLeft.byKind[k];
      let alive = 0;
      let eggs = 0;
      for (const r of s.roster) {
        if (r.kind !== k) continue;
        if (r.status === 'alive') alive++;
        else eggs++;
      }
      const key = `${alive}|${eggs}`;
      if (row.shown !== n) {
        if (row.shown > n) {
          row.pop.kick(8);
          sparks.emit(LCX + row.icon.x * big, ry, { count: 6, color: [ENEMY_INFO[k].color, 0xffffff], shape: 'dot', speed: [40, 120], life: [0.3, 0.6], size: [0.3, 0.6] });
        }
        row.shown = n;
        setText(row.count, `×${n}`);
        row.pips.x = Math.min(WW / 2 - 42, row.count.x + row.count.width + 6);
      }
      if (row.key !== key) {
        row.key = key;
        drawPips(row, alive, eggs);
      }
      const done = n === 0;
      row.alpha = damp(row.alpha, done ? 0.55 : 1, 8, dt);
      row.icon.alpha = row.count.alpha = row.alpha;
      row.check.visible = done;
      row.pips.visible = !done;
      row.root.y = ry;
      const ps = row.pop.step(dt);
      row.icon.scale.set(0.62 * ps);
      row.root.scale.set(big);
      row.icon.rotation = Math.sin(time * 2 + ry) * 0.05;
      row.icon.y = Math.sin(time * 2.4 + ry * 0.1) * 1.5;
      ry += step * big;
    }
    allClear.visible = !anyRow && s.phase === 'clear';

    // Bonus.
    const tallying = s.tally.active;
    const bonusVal = tallying ? s.tally.left : s.bonus;
    const hurry = s.hurry && !tallying;
    if (hurry !== prevHurry) prevHurry = hurry;
    bonus.visible = !hurry;
    hurryTxt.visible = hurry;
    const bscale = bonusBump.step(dt);
    if (hurry) {
      hurryTxt.scale.set(bscale * (1 + 0.06 * Math.sin(time * 14)));
      hurryTxt.tint = mix(UI.danger, 0xffe0d8, 0.5 + 0.5 * Math.sin(time * 10));
      hurryTxt.rotation = Math.sin(time * 23) * 0.03;
    } else {
      setText(bonus, fmt(bonusVal));
      const low = bonusVal < BONUS_BEEP_BELOW && !tallying && s.phase === 'play';
      if (low) {
        const p = 0.5 + 0.5 * Math.sin(time * 9);
        bonus.tint = mix(UI.gold, UI.danger, p);
        bonus.scale.set(bscale * (1 + 0.07 * p));
      } else {
        bonus.tint = tallying ? mix(UI.gold, 0xffffff, 0.5 + 0.5 * Math.sin(time * 20)) : UI.gold;
        bonus.scale.set(bscale);
      }
    }
    const frac = s.bonusStart > 0 ? clamp01(bonusVal / s.bonusStart) : 0;
    const bkey = Math.round(frac * 400) + (hurry ? 1000 : 0) + (bonusVal < BONUS_BEEP_BELOW ? 2000 : 0);
    if (bkey !== lastBonusDrawn || bonusVal < BONUS_BEEP_BELOW) {
      lastBonusDrawn = bkey;
      const g = bonusBar;
      g.clear();
      const bx = RWX + 14;
      const bw = WW - 28;
      const by = 122;
      g.roundRect(bx, by, bw, 9, 4.5).fill({ color: 0x010b12, alpha: 0.75 });
      const col = hurry ? UI.danger : bonusVal < BONUS_BEEP_BELOW ? mix(UI.goldDeep, UI.danger, 0.5 + 0.5 * Math.sin(time * 9)) : UI.gold;
      if (!hurry && frac > 0) {
        g.roundRect(bx + 1.5, by + 1.5, Math.max(6, (bw - 3) * frac), 6, 3).fill({ color: col });
        g.roundRect(bx + 3, by + 2, Math.max(3, (bw - 6) * frac), 2, 1).fill({ color: 0xffffff, alpha: 0.5 });
      } else if (hurry) {
        const p = 0.5 + 0.5 * Math.sin(time * 10);
        g.roundRect(bx + 1.5, by + 1.5, bw - 3, 6, 3).fill({ color: UI.danger, alpha: 0.35 + 0.5 * p });
      }
    }

    // Multiplier ring.
    if (s.mult !== lastMult) {
      if (s.mult < lastMult) multFill = Math.min(multFill, (s.mult - 1) / (MULT_MAX - 1) + 0.0001);
      lastMult = s.mult;
    }
    multFill = damp(multFill, (s.mult - 1) / (MULT_MAX - 1), 7, dt);
    multFlash = Math.max(0, multFlash - dt * 1.6);
    const mb = multBump.step(dt);
    drawRing(multFill, s.mult, multFlash);
    setText(multTxt, `×${s.mult}`);
    multTxt.scale.set(mb);
    const heat = clamp01((s.mult - 1) / (MULT_MAX - 1));
    multTxt.tint = mix(0xd8f6ff, 0xffd166, heat);

    // Lives: up to 4 tiny Clawds, from 5 on 3 of them plus "+n".
    const shownLives = livesShown(s.lives);
    if (lastLives < 0) {
      for (let i = 0; i < LIFE_ICONS; i++) lifeIcons[i].s.snap(i < shownLives ? 1 : 0);
    } else if (shownLives !== lastLives) {
      for (let i = 0; i < LIFE_ICONS; i++) {
        const want = i < shownLives ? 1 : 0;
        if (lifeIcons[i].s.target !== want) {
          lifeIcons[i].s.target = want;
          lifeIcons[i].s.kick(want ? 6 : -2);
          if (!want && s.lives < lastLivesRaw) sparks.emit(lifeIcons[i].c.x, lifeIcons[i].c.y, { count: 8, color: [UI.clawd, 0xffffff], shape: 'dot', speed: [60, 150], life: [0.3, 0.6], size: [0.3, 0.6] });
        }
      }
    }
    lastLives = shownLives;
    lastLivesRaw = s.lives;
    const more = s.lives > LIFE_ICONS ? s.lives - 3 : 0;
    setText(livesMore, more > 0 ? `+${more}` : '');
    const moreW = more > 0 ? livesMore.width + 4 : 0;
    const n = Math.max(1, shownLives);
    const groupW = (n - 1) * LIFE_GAP + 26 + moreW;
    const x0 = RCX - groupW / 2 + 13;
    for (let i = 0; i < LIFE_ICONS; i++) {
      const ic = lifeIcons[i];
      const v = Math.max(0, ic.s.step(dt));
      ic.c.scale.set(v);
      ic.c.visible = v > 0.01;
      ic.c.x = damp(ic.c.x, x0 + i * LIFE_GAP, 14, dt);
      ic.c.y = 362 + Math.sin(time * 3 + i * 0.9) * 1.5;
      ic.c.rotation = Math.sin(time * 2 + i) * 0.04;
    }
    livesMore.x = x0 + (n - 1) * LIFE_GAP + 19;
    livesMore.y = 363;

    // EXTRA letters (a celebratory wave when the word completes).
    if (waveT > -0.5) {
      const before = waveT;
      waveT += dt;
      for (let i = 0; i < 5; i++) if (before < i * 0.07 && waveT >= i * 0.07) letters[i].s.kick(12);
      if (waveT > 0.5) waveT = -1;
    }
    for (let i = 0; i < 5; i++) {
      const L = letters[i];
      const lit = !!s.extra[i];
      if (L.lit !== lit) {
        L.lit = lit;
        drawLetter(i, lit);
      }
      const sc = L.s.step(dt);
      L.c.scale.set(sc);
      L.c.y = 458 + (lit ? Math.sin(time * 3 + i * 0.8) * 1.6 : 0);
    }

    drawPower(s, dt);

    // Tips rotate every 9 s with a soft cross-fade.
    tipT += dt;
    if (tipT > 9) {
      tipT = 0;
      tipIdx = (tipIdx + 1) % TIPS.length;
    }
    const tf = Math.min(1, tipT / 0.4, (9 - tipT) / 0.4);
    if (tipT < 0.05) setText(tip, TIPS[tipIdx]);
    tip.alpha = tf;
    tip.y = 642 + (1 - easeOutBack(Math.min(1, tipT / 0.4))) * 6;

    setCompact(ctx.view.scale < 0.75);
    ctl.visible = !app.touch && !compact;
    ctlTouch.visible = app.touch && !compact;

    // Brand idle.
    b1.y = -18 + Math.sin(time * 2) * 1.5;
    b2.y = 10 - Math.sin(time * 2) * 1.5;

    sparks.update(dt);
  }

  return { update, reset };
}
