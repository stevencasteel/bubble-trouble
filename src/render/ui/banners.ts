/**
 * src/render/ui/banners.ts — screen banners and every sim 'callout':
 * ROUND n + name intro, READY? / GO!, HURRY UP!, ROUND CLEAR! with the
 * animated bonus tally panel, NEW BEST, and tone-styled callouts (centre
 * ribbons, or small anchored pops when the callout carries a `pos` hint).
 *
 * Owner: ui agent. Lives in `layers.hud` (screen space, above post).
 */

import { Container, Graphics, Sprite, Text } from 'pixi.js';
import type { AppView } from '../../app/types';
import { BIOME_NAMES, FIELD_X, FIELD_Y } from '../../sim/constants';
import { lerpPos } from '../../sim/grid';
import type { CalloutTone } from '../../sim/events';
import type { BiomeId, GameState } from '../../sim/types';
import type { RenderContext } from '../context';
import { glass, mixHex, pill, softBandTexture } from './draw';
import { Sparks } from './sparks';
import {
  ARENA,
  type TextKit,
  UI,
  clamp,
  clamp01,
  damp,
  easeInCubic,
  easeOutBack,
  easeOutCubic,
  easeOutExpo,
  fmt,
  mix,
  setText,
  textStyle,
  vgrad,
} from './theme';

type Kind = 'ribbon' | 'pop' | 'go' | 'round';

interface Glyph {
  t: Text;
  x: number;
  y: number;
}

interface Banner {
  kind: Kind;
  root: Container;
  glyphs: Glyph[];
  glyphRoot: Container;
  sub: Container | null;
  ribbon: Container | null;
  extra: Container | null;
  t: number;
  dur: number;
  /** Seconds the exit takes. */
  out: number;
  color: number;
  tone: CalloutTone | 'flow';
  shake: number;
  rainbow: boolean;
  /** Anchored pops rise. */
  rise: number;
  /** Sticky banners stay until released (round clear). */
  sticky: boolean;
  text: string;
  subY: number;
  /** Pops glide here when a centre ribbon claims their spot (null = stay). */
  ty: number | null;
  /** Width of the headline row (logical px, before root scale). */
  w: number;
  /** Centre banners: the screen band they cover (y0..y1). */
  band: Band | null;
}

/** Screen area a centre banner claims (x defaults to the full arena width). */
interface Band {
  y0: number;
  y1: number;
  x0?: number;
  x1?: number;
}

interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const overlaps = (a: Rect, b: Rect) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

const TONE: Record<CalloutTone, { color: number; size: number }> = {
  info: { color: 0x9fe8ff, size: 58 },
  good: { color: 0x7dffc6, size: 62 },
  great: { color: 0xffd166, size: 72 },
  danger: { color: 0xff5a47, size: 66 },
  power: { color: 0xd59bff, size: 64 },
};

/** Centre banners sit on the upper third of the arena so Clawd's start cell stays visible. */
const LINE_Y = ARENA.y + 214;

const BIOME_TINT: Record<BiomeId, number> = {
  shallows: 0x8ff0ff,
  reef: 0xff9ec0,
  wreck: 0xd8b68a,
  abyss: 0xa59bff,
};

const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

export interface Banners {
  update(dt: number, s: Readonly<GameState>, app: AppView): void;
  reset(): void;
}

export function createBanners(ctx: RenderContext, kit: TextKit): Banners {
  const root = new Container({ label: 'ui.banners' });
  ctx.layers.hud.addChild(root);
  const back = new Container();
  const front = new Container();
  const sparks = new Sparks();
  root.addChild(back, front, sparks.root);

  const live: Banner[] = [];
  const recent = new Map<string, number>();
  let time = 0;
  let pendingHurry = false;
  let readyShown = false;
  let introRound = -1;
  let fade = 1;

  // ------------------------------------------------------------ builders

  function glyphRow(text: string, size: number, color: number, parent: Container, opts: { top?: number; bottom?: number; spacing?: number } = {}): { glyphs: Glyph[]; width: number } {
    const top = opts.top ?? mixHex(color, 0xffffff, 0.65);
    const bottom = opts.bottom ?? mixHex(color, 0x000000, 0.28);
    // vgrad() memoises: banners come and go all game long on a few colour sets.
    const fill = vgrad([
      [0, top],
      [0.55, color],
      [1, bottom],
    ]);
    const style = textStyle({
      size,
      fill,
      strokeW: Math.max(4, Math.round(size * 0.13)),
    });
    const glyphs: Glyph[] = [];
    let x = 0;
    const spacing = opts.spacing ?? size * 0.02;
    const widths: number[] = [];
    for (const ch of text) {
      if (ch === ' ') {
        widths.push(size * 0.28);
        glyphs.push({ t: null as unknown as Text, x: 0, y: 0 });
        continue;
      }
      const t = new Text({ text: ch, style, resolution: kit.res });
      t.anchor.set(0.5, 0.55);
      widths.push(Math.max(size * 0.2, t.width - size * 0.13) + spacing);
      glyphs.push({ t, x: 0, y: 0 });
    }
    const total = widths.reduce((a, b) => a + b, 0);
    x = -total / 2;
    for (let i = 0; i < glyphs.length; i++) {
      const g = glyphs[i];
      g.x = x + widths[i] / 2;
      x += widths[i];
      if (g.t) parent.addChild(g.t);
    }
    return { glyphs: glyphs.filter((g) => g.t), width: total };
  }

  function ribbonGraphics(color: number, h: number, w = ARENA.w - 40): Container {
    const c = new Container();
    const band = new Sprite(softBandTexture());
    band.anchor.set(0.5);
    band.width = w;
    band.height = h;
    band.tint = UI.inkDeep;
    band.alpha = 0.72;
    const g = new Graphics();
    const lw = w - 120;
    for (const sy of [-1, 1]) {
      const y = sy * (h / 2 - h * 0.17);
      const line = new Sprite(softBandTexture());
      line.anchor.set(0.5);
      line.width = lw;
      line.height = 7;
      line.tint = color;
      line.y = y;
      c.addChild(line);
      g.poly([0, y - 6, 6, y, 0, y + 6, -6, y]).fill({ color, alpha: 0.95 });
      g.poly([0, y - 6, 6, y, 0, y + 6, -6, y]).stroke({ width: 1.5, color: UI.ink, alpha: 0.6 });
    }
    c.addChildAt(band, 0);
    c.addChild(g);
    return c;
  }

  function make(kind: Kind, text: string, opts: Omit<Partial<Banner>, 'sub'> & { size: number; color: number; sub?: string; y?: number; x?: number }): Banner {
    const r = new Container();
    r.position.set(opts.x ?? ARENA.cx, opts.y ?? LINE_Y);
    const glyphRoot = new Container();
    let ribbon: Container | null = null;
    if (kind === 'ribbon' || kind === 'round') {
      ribbon = ribbonGraphics(opts.color, kind === 'round' ? 230 : opts.size * 2.3 + (opts.sub ? 34 : 0));
      ribbon.y = kind === 'round' ? 22 : opts.sub ? 16 : 0;
      r.addChild(ribbon);
    }
    r.addChild(glyphRoot);
    const row = glyphRow(text, opts.size, opts.color, glyphRoot);
    const glyphs = row.glyphs;
    let sub: Container | null = null;
    if (opts.sub) {
      sub = new Container();
      const st = kit.make(opts.sub, { size: kind === 'pop' ? 15 : 20, weight: '600', strokeW: kind === 'pop' ? 4 : 5 });
      if (kind === 'pop') {
        const w = st.width + 26;
        const bg = new Graphics();
        bg.roundRect(-w / 2, -13, w, 26, 13).fill({ color: UI.inkDeep, alpha: 0.72 }).stroke({ width: 1.5, color: opts.color, alpha: 0.6 });
        sub.addChild(bg);
      }
      sub.addChild(st);
      sub.y = opts.size * 0.62 + (kind === 'pop' ? 8 : 10);
      r.addChild(sub);
    }
    // A centre banner waits for the one it replaces to finish leaving, so two
    // headlines never cross-fade on top of each other.
    let wait = 0;
    if (kind !== 'pop' && kind !== 'go') {
      for (const o of live) if (o.kind !== 'pop') wait = Math.max(wait, o.dur - o.t);
      wait = Math.min(0.24, wait * 0.8);
    }
    const b: Banner = {
      kind,
      root: r,
      glyphs,
      glyphRoot,
      sub,
      ribbon,
      extra: null,
      t: -wait,
      dur: opts.dur ?? 1.6,
      out: opts.out ?? 0.25,
      color: opts.color,
      tone: opts.tone ?? 'info',
      shake: opts.shake ?? 0,
      rainbow: opts.rainbow ?? false,
      rise: opts.rise ?? 0,
      sticky: opts.sticky ?? false,
      text,
      subY: sub ? sub.y : 0,
      ty: null,
      w: row.width,
      band: opts.band ?? null,
    };
    (kind === 'pop' ? front : back).addChild(r);
    live.push(b);
    return b;
  }

  /** Send a banner out now (quick exit), unless it is already leaving. */
  function retire(b: Banner, out = 0.2): void {
    b.sticky = false;
    if (b.t < 0) {
      b.dur = b.t; // never shown: drop it
      return;
    }
    if (b.t >= b.dur - b.out) return;
    b.out = Math.min(b.out, out);
    b.dur = b.t + b.out;
  }

  /** Screen band covered by a centre ribbon of `size` (with or without a sub line) at y. */
  function ribbonBand(y: number, size: number, sub: boolean): Band {
    const h = size * 2.3 + (sub ? 34 : 0);
    const cy = y + (sub ? 16 : 0);
    return { y0: cy - h / 2, y1: cy + h / 2 };
  }

  /** Vertical extent of a pop around its root y over its whole life (it rises). */
  function popExtent(size: number, hasSub: boolean, rise: number): { up: number; down: number } {
    return { up: size * 0.62 + rise + 4, down: hasSub ? size * 0.62 + 8 + 15 : size * 0.5 };
  }

  /** The pop's on-screen rect now (glyphs have risen, root may be scaled). */
  function popRect(b: Banner): Rect {
    const k = b.root.scale.x;
    const size = b.glyphs.length ? (b.glyphs[0].t.style.fontSize as number) : 44;
    const half = (b.w * k) / 2 + 6;
    const e = popExtent(size, !!b.sub, 0);
    const y = b.ty ?? b.root.y;
    return { x0: b.root.x - half, x1: b.root.x + half, y0: y + b.glyphRoot.y * k - e.up * k, y1: y + (b.sub ? b.sub.y : 0) * k + e.down * k };
  }

  /**
   * Centre banners are exclusive: a new one sends the previous ones out
   * quickly. Anchored pops inside its band glide just above or below it
   * (whichever side has room), or leave when neither does.
   */
  function retireCentre(band: Band): void {
    for (const b of live) {
      if (b.kind !== 'pop') {
        retire(b);
        continue;
      }
      if (b.t >= b.dur - b.out) continue;
      const r = popRect(b);
      if (r.y1 < band.y0 - 4 || r.y0 > band.y1 + 4) continue;
      if (band.x0 !== undefined && band.x1 !== undefined && (r.x1 < band.x0 || r.x0 > band.x1)) continue;
      const y = b.ty ?? b.root.y;
      const upY = y - (r.y1 - band.y0) - 10;
      const downY = y + (band.y1 - r.y0) + 10;
      const upOk = upY - (y - r.y0) > ARENA.y + 8;
      const downOk = downY + (r.y1 - y) < ARENA.y + ARENA.h - 8;
      const preferUp = (r.y0 + r.y1) / 2 < (band.y0 + band.y1) / 2;
      if (upOk && (preferUp || !downOk)) b.ty = upY;
      else if (downOk) b.ty = downY;
      else retire(b, 0.12);
    }
  }

  /**
   * Every anchored pop leaves now (round clear owns the screen). Returns the
   * freshest one still on screen, so the tally can carry it as its badge
   * (the squish that ends a round keeps its moment).
   */
  function retirePops(out = 0.15): Banner | null {
    let fresh: Banner | null = null;
    for (const b of live) {
      if (b.kind !== 'pop') continue;
      if (b.t >= 0 && b.t < b.dur - b.out && (!fresh || b.t < fresh.t)) fresh = b;
      retire(b, out);
    }
    return fresh;
  }

  function liveBands(): Band[] {
    const out: Band[] = [];
    for (const b of live) if (b.kind !== 'pop' && b.band && b.t < b.dur - b.out) out.push(b.band);
    if (tallyOn && tallyOutT < 0) out.push({ y0: tally.y - 120, y1: tally.y + 96 });
    return out;
  }

  function seen(text: string): boolean {
    const k = norm(text);
    const at = recent.get(k);
    recent.set(k, time);
    return at !== undefined && time - at < 1.2;
  }

  function showRound(round: number, name: string, biome: BiomeId): void {
    const y = LINE_Y - 56;
    const band = { y0: y + 22 - 115, y1: y + 22 + 115 };
    retireCentre(band);
    seen(`ROUND ${round}`);
    const tint = BIOME_TINT[biome] ?? 0x8ff0ff;
    const b = make('round', `ROUND ${round}`, { size: 84, color: 0x9fe8ff, dur: 1.55, out: 0.28, tone: 'flow', y, band });
    const extra = new Container();
    const nm = glyphRow(name.toUpperCase(), 36, UI.gold, extra, { top: 0xfff3c4, bottom: 0xf0a030 }).glyphs;
    for (const g of nm) b.glyphs.push({ t: g.t, x: g.x, y: 62 });
    for (const g of nm) {
      g.t.removeFromParent();
      b.glyphRoot.addChild(g.t);
    }
    // Biome chip.
    const chip = new Container();
    const label = kit.label(BIOME_NAMES[biome].toUpperCase(), 13, mixHex(tint, 0xffffff, 0.4));
    const w = label.width + 64;
    const g = new Graphics();
    g.roundRect(-w / 2, -13, w, 26, 13).fill({ color: UI.inkDeep, alpha: 0.6 }).stroke({ width: 1.5, color: tint, alpha: 0.7 });
    g.circle(-w / 2 + 16, 0, 3.5).fill({ color: tint });
    g.circle(w / 2 - 16, 0, 3.5).fill({ color: tint });
    chip.addChild(g, label);
    chip.y = 112;
    b.root.addChild(chip);
    b.extra = chip;
  }

  function showReady(): void {
    const band = ribbonBand(LINE_Y, 72, false);
    retireCentre(band);
    make('ribbon', 'READY?', { size: 72, color: 0x9fe8ff, dur: 0.95, out: 0.15, tone: 'flow', band });
  }

  function showGo(): void {
    // GO! slams in on the same frame: whatever headline is up (READY?) vanishes
    // instead of ghosting behind the new glyphs; only its ribbon band fades.
    for (const b of live) {
      if (b.kind === 'pop') continue;
      b.glyphRoot.visible = false;
      if (b.sub) b.sub.visible = false;
      if (b.extra) b.extra.visible = false;
      retire(b, 0.08);
    }
    // GO! claims only its glyphs (the rays are decoration).
    const band = { y0: LINE_Y - 86, y1: LINE_Y + 86, x0: ARENA.cx - 190, x1: ARENA.cx + 190 };
    retireCentre(band);
    const b = make('go', 'GO!', { size: 140, color: UI.gold, dur: 0.85, out: 0.3, tone: 'flow', band });
    const rays = new Graphics();
    for (let i = 0; i < 14; i++) {
      const a = (i / 14) * Math.PI * 2;
      const a0 = a - 0.07;
      const a1 = a + 0.07;
      rays.poly([0, 0, Math.cos(a0) * 420, Math.sin(a0) * 420, Math.cos(a1) * 420, Math.sin(a1) * 420]).fill({ color: 0xfff1b8, alpha: 0.16 });
    }
    b.root.addChildAt(rays, 0);
    b.extra = rays;
    sparks.emit(ARENA.cx, LINE_Y, { count: 26, color: [UI.gold, 0xffffff, 0xffa142], shape: 'star', speed: [220, 520], life: [0.4, 0.8], size: [0.6, 1.3], drag: 3 });
  }

  function showHurry(sub: string): void {
    const band = ribbonBand(LINE_Y, 76, true);
    retireCentre(band);
    make('ribbon', 'HURRY UP!', { size: 76, color: UI.danger, sub, dur: 1.9, tone: 'danger', shake: 1, band });
  }

  function showClear(round: number): Banner | null {
    const y = ARENA.y + 170;
    const band = ribbonBand(y, 74, true);
    retireCentre(band);
    // The tally panel takes the middle of the arena: action pops bow out.
    const fresh = retirePops();
    const b = make('ribbon', 'ROUND CLEAR!', { size: 74, color: 0x7dffc6, sub: `Round ${round} complete`, dur: 99, out: 0.3, tone: 'good', sticky: true, y, band });
    sparks.emit(ARENA.cx, b.root.y, { count: 30, color: [0x7dffc6, 0xffffff, UI.gold], shape: 'star', speed: [180, 460], life: [0.5, 1.0], size: [0.5, 1.2], drag: 2.6 });
    return fresh;
  }

  const playerAt = { x: 0, y: 0 };

  /**
   * Anchored pop near the action: sized to fit the arena, placed above or
   * below the action (away from Clawd and clear of any centre ribbon), and it
   * supersedes any pop it would land on (DOUBLE! → TRIPLE SQUISH! escalates).
   */
  function pop(text: string, sub: string, tone: CalloutTone, c: number, dur: number, pos: { x: number; y: number }): void {
    const size = tone === 'great' ? 46 : 40;
    const rise = 30;
    const b = make('pop', text, { size, color: c, sub, dur: Math.max(0.9, dur), out: 0.25, tone, x: 0, y: 0, rise, rainbow: tone === 'power' });
    // Fit: the row (and its sub pill) never spill past the arena rim.
    const subW = b.sub ? b.sub.width : 0;
    const maxW = ARENA.w - 48;
    const k = Math.min(1, maxW / Math.max(b.w, subW, 1));
    b.root.scale.set(k);
    const half = (Math.max(b.w, subW) * k) / 2;
    const xMin = ARENA.x + half + 18;
    const xMax = ARENA.x + ARENA.w - half - 18;
    const ax = clamp(FIELD_X + pos.x, xMin, xMax);
    const ext = popExtent(size, !!b.sub, rise);
    const up = ext.up * k;
    const down = ext.down * k;
    const minY = ARENA.y + 8 + up;
    const maxY = ARENA.y + ARENA.h - 8 - down;
    const ay = FIELD_Y + pos.y;
    // Clawd's body plus a little clearance (screen space).
    const s = ctx.getState();
    lerpPos(s.player, ctx.time.alpha, playerAt);
    const px = FIELD_X + playerAt.x;
    const py = FIELD_Y + playerAt.y;
    const pr: Rect = { x0: px - 52, x1: px + 52, y0: py - 56, y1: py + 44 };
    const showPlayer = s.player.state !== 'dead';
    const bands = liveBands();
    const rectAt = (x: number, y: number): Rect => ({ x0: x - half, x1: x + half, y0: y - up, y1: y + down });
    const clear = (x: number, y: number, avoidPlayer: boolean): boolean => {
      if (y < minY || y > maxY) return false;
      const r = rectAt(x, y);
      for (const bd of bands) if (r.y0 < bd.y1 && bd.y0 < r.y1 && r.x0 < (bd.x1 ?? 1e9) && (bd.x0 ?? -1e9) < r.x1) return false;
      return !(avoidPlayer && showPlayer && overlaps(r, pr));
    };
    // Same row as the action but slid sideways, away from Clawd.
    const awayX = clamp(px < ax ? Math.max(ax, pr.x1 + half + 8) : Math.min(ax, pr.x0 - half - 8), xMin, xMax);
    // Candidates, nearest first: above / below the action, then slid away
    // from Clawd, then further out.
    const ys = [ay - 24 - down, ay + 30 + up, ay - 84 - down, ay + 90 + up, ay - 150 - down, ay + 150 + up];
    let at: { x: number; y: number } | undefined;
    for (const y of ys.slice(0, 2)) {
      if (!at && clear(ax, y, true)) at = { x: ax, y };
      if (!at && clear(awayX, y, true)) at = { x: awayX, y };
    }
    for (const y of ys.slice(2)) if (!at && clear(ax, y, true)) at = { x: ax, y };
    for (const y of ys) if (!at && clear(ax, y, false)) at = { x: ax, y };
    const x = at?.x ?? ax;
    const y = at?.y ?? clamp(ys[0], minY, maxY);
    b.root.position.set(x, y);
    // Supersede any live pop this one lands on.
    const mine = rectAt(x, y);
    for (const o of live) if (o !== b && o.kind === 'pop' && o.t < o.dur - o.out && overlaps(popRect(o), mine)) retire(o, 0.08);
    if (tone === 'great') sparks.emit(x, y, { count: 12, color: [c, 0xffffff], shape: 'star', speed: [120, 280], life: [0.35, 0.7], size: [0.5, 1.0] });
  }

  function callout(text: string, sub: string, tone: CalloutTone, color: number, dur: number, pos?: { x: number; y: number }): void {
    if (seen(text)) return;
    const preset = TONE[tone] ?? TONE.info;
    const c = color || preset.color;
    const short = text.length <= 16;
    if (tallyOn && tallyOutT < 0) {
      // Round clear is up: callouts become a badge on the tally panel's top edge.
      showBadge(text, c);
      return;
    }
    if (pos && short) {
      pop(text, sub, tone, c, dur, pos);
      return;
    }
    const size = Math.min(preset.size, text.length > 12 ? 58 : preset.size);
    const band = ribbonBand(LINE_Y, size, !!sub);
    retireCentre(band);
    const b = make('ribbon', text, { size, color: c, sub, dur: Math.max(1.0, dur), tone, shake: tone === 'danger' ? 1 : 0, rainbow: tone === 'power', band });
    // Long lines shrink to fit inside the ribbon.
    const k = Math.min(1, (ARENA.w - 120) / Math.max(1, b.w));
    if (k < 1) b.glyphRoot.scale.set(k);
    if (tone === 'great' || tone === 'power') {
      sparks.emit(ARENA.cx, LINE_Y, { count: 22, color: [c, 0xffffff, UI.gold], shape: 'star', speed: [160, 420], life: [0.45, 0.9], size: [0.5, 1.2], drag: 2.6 });
    }
  }

  // ------------------------------------------------------------ tally panel

  const tally = new Container({ label: 'ui.tally' });
  tally.position.set(ARENA.cx, ARENA.y + 400);
  tally.visible = false;
  root.addChildAt(tally, 1);
  {
    const g = new Graphics();
    // Opaque-ish backing so the board (and Clawd) don't ghost through the glass.
    g.roundRect(-230, -92, 460, 184, 26).fill({ color: UI.inkDeep, alpha: 0.55 });
    glass(g, -230, -92, 460, 184, { r: 26, seed: 5, top: 0x217d95, bottom: 0x062330 });
    tally.addChild(g);
  }
  const tLabel = kit.label('TIME BONUS', 14, UI.label);
  tLabel.position.set(-70, -58);
  const tValue = kit.make('0', { size: 60, strokeW: 8, fill: vgrad([[0, 0xfff6cf], [0.55, UI.gold], [1, 0xf09a2a]]) });
  tValue.position.set(-70, -8);
  const multChip = new Container();
  {
    const g = new Graphics();
    pill(g, -46, -24, 92, 48, 0xff8a3a, 1, UI.ink);
    multChip.addChild(g);
  }
  const tMult = kit.make('×1', { size: 34, strokeW: 6 });
  multChip.addChild(tMult);
  multChip.position.set(140, -14);
  const tAdded = kit.make('+0', { size: 26, strokeW: 5 });
  tAdded.position.set(0, 58);
  const tStamp = kit.make('', { size: 64, strokeW: 9, fill: vgrad([[0, 0xffffff], [0.5, 0x9ff7cf], [1, 0x2fc488]]) });
  tStamp.position.set(0, -10);
  tStamp.visible = false;
  tally.addChild(tLabel, tValue, multChip, tAdded, tStamp);
  const badge = new Container();
  badge.y = -92;
  badge.visible = false;
  tally.addChild(badge);
  let badgeT = -1;
  let badgeOn = false;
  let badgeColor: number = UI.gold;
  /** Stamp a callout on the tally's top edge (it lands once the panel is up). */
  function showBadge(text: string, color: number): void {
    badge.removeChildren().forEach((c) => c.destroy({ children: true }));
    const t = kit.make(text, { size: 24, strokeW: 5 });
    const w = t.width + 48;
    const g = new Graphics();
    pill(g, -w / 2, -21, w, 42, color === UI.gold || !color ? UI.gold : color, 1, UI.ink);
    badge.addChild(g, t);
    badge.visible = true;
    badge.scale.set(0);
    badgeOn = true;
    badgeColor = color || UI.gold;
    // Wait for the panel's entrance (it pops in 0.55 s after round clear).
    badgeT = Math.min(-1e-4, tallyT - 0.75);
  }

  let tallyOn = false;
  let tallyT = 0;
  let tallyOutT = -1;
  let tallyTotal = 0;
  let tallyLeft = 0;
  let tallyMult = 1;
  let tallyDoneT = -1;
  let tallyBig = false;
  let tallyFinal = 0;
  let lastLeft = -1;
  const tickBump = { v: 0 };

  function openTally(bonus: number, mult: number): void {
    tallyOn = true;
    tallyT = 0;
    tallyOutT = -1;
    tallyTotal = bonus;
    tallyLeft = bonus;
    tallyMult = mult;
    tallyDoneT = -1;
    tallyBig = false;
    tallyFinal = bonus * mult;
    lastLeft = -1;
    tStamp.visible = false;
    badge.visible = false;
    badgeOn = false;
    badgeT = -1;
    tValue.visible = tLabel.visible = multChip.visible = true;
    tally.visible = true;
  }

  function closeTally(): void {
    if (tallyOn && tallyOutT < 0) tallyOutT = 0;
  }

  // ------------------------------------------------------------ events
  ctx.events.on('roundIntro', (e) => {
    closeTally();
    for (const b of live) b.sticky = false;
    introRound = e.round;
    readyShown = false;
    showRound(e.round, e.name, e.biome);
  });
  ctx.events.on('roundGo', () => {
    readyShown = true;
    showGo();
  });
  ctx.events.on('hurryStart', () => {
    pendingHurry = true;
  });
  ctx.events.on('roundClear', (e) => {
    const fresh = showClear(e.round);
    openTally(e.bonus, e.mult);
    if (fresh) showBadge(fresh.text, fresh.color);
  });
  ctx.events.on('tallyTick', (e) => {
    tallyLeft = e.left;
    tickBump.v = 1;
  });
  ctx.events.on('tallyDone', (e) => {
    tallyDoneT = 0;
    tallyBig = e.big;
    tallyFinal = e.total;
    tallyLeft = 0;
    tStamp.visible = true;
    setText(tStamp, `+${fmt(e.total)}`);
    sparks.emit(ARENA.cx, tally.y - 10, { count: e.big ? 40 : 18, color: [UI.gold, 0xffffff, 0x7dffc6], shape: 'star', speed: [160, e.big ? 520 : 320], life: [0.5, 1.1], size: [0.5, 1.3], drag: 2.4 });
    if (e.big) {
      sparks.emit(ARENA.cx, tally.y - 40, { count: 50, color: [0xff5d73, 0xffa142, 0xffe04f, 0x5ee07a, 0x54b6ff, 0xd59bff], shape: 'confetti', speed: [200, 520], angle: -Math.PI / 2, spread: 2.2, life: [1.2, 2.0], size: [0.8, 1.3], gravity: 420, drag: 1.6 });
    }
  });
  ctx.events.on('callout', (e) => {
    if (/HURRY/i.test(e.text)) {
      pendingHurry = false;
      if (seen(e.text)) return;
      showHurry(e.sub || 'no more eggs will hatch');
      return;
    }
    if (/ROUND\s*CLEAR/i.test(e.text) && live.some((b) => b.sticky)) return;
    callout(e.text, e.sub, e.tone, e.color, e.duration, e.pos);
  });

  function clearAll(): void {
    for (const b of live) b.root.destroy({ children: true });
    live.length = 0;
    sparks.clear();
    tally.visible = false;
    tallyOn = false;
    pendingHurry = false;
    recent.clear();
  }

  // ------------------------------------------------------------ update

  function update(rawDt: number, s: Readonly<GameState>, app: AppView): void {
    const frozen = ctx.time.paused || ctx.time.held;
    const dt = frozen ? 0 : rawDt;
    time += dt;
    root.visible = app.mode === 'play' || app.mode === 'pause';
    // Banners step aside while the pause menu is up (they are frozen anyway).
    fade = damp(fade, app.mode === 'pause' ? 0 : 1, 14, rawDt);
    root.alpha = fade;
    if (app.mode === 'title') {
      if (live.length) clearAll();
      return;
    }

    if (pendingHurry) {
      pendingHurry = false;
      if (!seen('HURRY UP!')) showHurry('no more eggs will hatch');
    }
    if (s.phase === 'intro' && !readyShown && s.round === introRound && s.timers.intro > 0 && s.timers.intro <= 0.8) {
      readyShown = true;
      showReady();
    }
    if (tallyOn && s.phase !== 'clear' && s.phase !== 'idle' && !app.gallery) closeTally();
    for (const b of live) if (b.sticky && s.phase !== 'clear' && !app.gallery) b.sticky = false;

    for (let i = live.length - 1; i >= 0; i--) {
      const b = live[i];
      b.t += dt;
      if (b.sticky) b.dur = Math.max(b.dur, b.t + b.out + 0.1);
      if (b.t >= b.dur) {
        b.root.destroy({ children: true });
        live.splice(i, 1);
        continue;
      }
      animate(b, dt);
    }

    // Tally panel.
    if (tallyOn) {
      tallyT += dt;
      if (s.tally.active) {
        tallyLeft = s.tally.left;
        tallyTotal = Math.max(tallyTotal, s.tally.total);
        tallyMult = s.tally.mult;
      }
      const delay = 0.55;
      const k = tallyT - delay;
      let sc = k <= 0 ? 0 : easeOutBack(k / 0.4);
      let alpha = clamp01(k / 0.15);
      if (tallyOutT >= 0) {
        tallyOutT += dt;
        const o = clamp01(tallyOutT / 0.3);
        sc *= 1 - easeInCubic(o) * 0.3;
        alpha *= 1 - o;
        if (o >= 1) {
          tallyOn = false;
          tally.visible = false;
        }
      }
      tally.scale.set(sc);
      tally.alpha = alpha;
      if (tallyLeft !== lastLeft) {
        lastLeft = tallyLeft;
        setText(tValue, fmt(tallyLeft));
        setText(tAdded, `SCORE  +${fmt((tallyTotal - tallyLeft) * tallyMult)}`);
      }
      setText(tMult, `×${tallyMult}`);
      // No multiplier: no chip, the value takes the centre.
      const solo = tallyMult <= 1;
      multChip.visible = !solo;
      tValue.x = tLabel.x = solo ? 0 : -70;
      tickBump.v = Math.max(0, tickBump.v - dt * 8);
      tValue.scale.set(1 + tickBump.v * 0.05);
      tValue.tint = mix(0xffffff, 0xfff0b0, tickBump.v);
      if (badgeOn) {
        const before = badgeT;
        badgeT += dt;
        if (before < 0 && badgeT >= 0) {
          sparks.emit(ARENA.cx, tally.y - 92, { count: 24, color: [badgeColor, 0xffffff], shape: 'star', speed: [140, 360], life: [0.4, 0.9], size: [0.5, 1.2], drag: 2.6 });
        }
        badge.scale.set(easeOutBack(clamp01(badgeT / 0.35), 2.6));
        badge.rotation = -0.03 + Math.sin(time * 4) * 0.02;
      }
      multChip.rotation = Math.sin(time * 3) * 0.05;
      multChip.scale.set(1 + 0.04 * Math.sin(time * 6));
      if (tallyDoneT >= 0) {
        tallyDoneT += dt;
        const d = tallyDoneT;
        const fadeOld = clamp01(d / 0.15);
        tValue.alpha = tLabel.alpha = multChip.alpha = 1 - fadeOld;
        tStamp.scale.set(d < 0.12 ? 2.2 - (d / 0.12) * 1.2 : 1 + Math.sin(time * 5) * 0.03);
        tStamp.alpha = clamp01(d / 0.08);
        tStamp.rotation = -0.04;
        setText(tAdded, tallyMult > 1 ? `TIME BONUS × ${tallyMult}` : 'TIME BONUS');
        tAdded.tint = tallyBig ? mix(UI.gold, 0xffffff, 0.5 + 0.5 * Math.sin(time * 10)) : 0xffffff;
      } else {
        tValue.alpha = tLabel.alpha = multChip.alpha = 1;
        tAdded.tint = 0xffffff;
      }
      void tallyFinal;
    }

    sparks.update(dt);
  }

  function animate(b: Banner, dt: number): void {
    const t = b.t;
    const outK = clamp01((t - (b.dur - b.out)) / b.out);
    const out = easeInCubic(outK);
    if (b.kind === 'go') {
      const inK = clamp01(t / 0.16);
      const s = t < 0.16 ? 2.4 - 1.4 * easeOutCubic(inK) : 1 + 0.04 * Math.sin(t * 20) * (1 - clamp01((t - 0.16) / 0.3));
      b.glyphRoot.scale.set(s * (1 + out * 0.5));
      b.glyphRoot.alpha = clamp01(t / 0.06) * (1 - out);
      for (const g of b.glyphs) {
        g.t.position.set(g.x, g.y);
      }
      if (b.extra) {
        b.extra.rotation = t * 0.6;
        b.extra.alpha = (1 - clamp01(t / b.dur)) * clamp01(t / 0.08);
        b.extra.scale.set(0.6 + easeOutExpo(t / 0.5) * 0.6);
      }
      return;
    }
    const stagger = b.kind === 'pop' ? 0.025 : 0.035;
    const n = b.glyphs.length;
    for (let i = 0; i < n; i++) {
      const g = b.glyphs[i];
      const lt = t - i * stagger;
      const inK = clamp01(lt / 0.34);
      const s = lt <= 0 ? 0 : easeOutBack(inK, 2.2);
      const drop = (1 - easeOutCubic(inK)) * -36;
      const bob = Math.sin(time * 5 + i * 0.55) * (b.kind === 'pop' ? 1.5 : 3);
      let jx = 0;
      let jy = 0;
      if (b.shake > 0) {
        jx = Math.sin(time * 61 + i * 7.3) * 2.2 * b.shake;
        jy = Math.cos(time * 53 + i * 3.1) * 2.2 * b.shake;
      }
      g.t.position.set(g.x + jx, g.y + drop + bob + jy - out * 18);
      g.t.scale.set(s * (1 + out * 0.25));
      g.t.rotation = Math.sin(time * 4 + i) * 0.045;
      g.t.alpha = clamp01(lt / 0.1) * (1 - out);
      if (b.rainbow) g.t.tint = hsv((time * 0.6 + i * 0.09) % 1, 0.35, 1);
    }
    if (b.sub) {
      const k = clamp01((t - 0.22) / 0.25);
      b.sub.alpha = k * (1 - out);
      b.sub.scale.set(0.9 + 0.1 * easeOutCubic(k));
    }
    if (b.ribbon) {
      const k = easeOutExpo(clamp01(t / 0.35));
      b.ribbon.scale.set(k, 1 - out);
      b.ribbon.alpha = clamp01(t / 0.12) * (1 - out);
    }
    if (b.extra && b.kind === 'round') {
      const k = clamp01((t - 0.45) / 0.3);
      b.extra.alpha = k * (1 - out);
      b.extra.scale.set(0.8 + 0.2 * easeOutBack(k));
    }
    if (b.kind === 'pop') {
      if (b.ty !== null) b.root.y = damp(b.root.y, b.ty, 16, dt);
      const rise = easeOutCubic(clamp01(t / b.dur)) * b.rise;
      b.glyphRoot.y = -rise;
      if (b.sub) b.sub.y = b.subY - rise;
    }
  }

  function reset(): void {
    clearAll();
    introRound = -1;
    readyShown = false;
  }

  return { update, reset };
}

function hsv(h: number, s: number, v: number): number {
  const i = Math.floor(h * 6);
  const f = h * 6 - i;
  const p = v * (1 - s);
  const q = v * (1 - f * s);
  const t = v * (1 - (1 - f) * s);
  let r = 0;
  let g = 0;
  let b = 0;
  switch (i % 6) {
    case 0: r = v; g = t; b = p; break;
    case 1: r = q; g = v; b = p; break;
    case 2: r = p; g = v; b = t; break;
    case 3: r = p; g = q; b = v; break;
    case 4: r = t; g = p; b = v; break;
    default: r = v; g = p; b = q;
  }
  return (Math.round(r * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(b * 255);
}
