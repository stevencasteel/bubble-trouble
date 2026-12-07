/**
 * src/render/ui/menus.ts — pause menu and game-over screen (overlays layer).
 *
 * Owner: ui agent. zIndex: pause 600, game over 700. Each screen sets
 * eventMode 'static' only while visible.
 */

import { Container, Graphics, Text } from 'pixi.js';
import type { AppView } from '../../app/types';
import { GAME_OVER_INPUT_DELAY } from '../../sim/constants';
import type { GameState } from '../../sim/types';
import type { RenderContext } from '../context';
import { Button } from './button';
import { drawSpeaker, glass, mixHex } from './draw';
import { Sparks } from './sparks';
import { type TextKit, UI, clamp01, easeOutBack, easeOutCubic, fmt, mix, setText, textStyle, vgrad } from './theme';

export interface Screen {
  update(dt: number, s: Readonly<GameState>, app: AppView): void;
  reset?(): void;
}

/** Full-bleed scrim that follows the visible rect (letterbox included). */
export class Scrim {
  readonly g = new Graphics();
  private key = '';
  constructor(
    private readonly ctx: RenderContext,
    private readonly top = 0.72,
    private readonly mid = 0.5,
    private readonly bottom = 0.8,
  ) {}
  sync(): void {
    const v = this.ctx.view.visible;
    const key = `${v.x}|${v.y}|${v.w}|${v.h}`;
    if (key === this.key) return;
    this.key = key;
    this.g.clear();
    this.g.rect(v.x - 2, v.y - 2, v.w + 4, v.h + 4).fill(
      vgrad([
        [0, UI.inkDeep, this.top],
        [0.5, UI.inkDeep, this.mid],
        [1, UI.inkDeep, this.bottom],
      ]),
    );
  }
}

function glyphs(kit: TextKit, text: string, size: number, color: number, parent: Container): Array<{ t: Text; x: number }> {
  const style = textStyle({
    size,
    fill: vgrad([
      [0, mixHex(color, 0xffffff, 0.6)],
      [0.55, color],
      [1, mixHex(color, 0x000000, 0.3)],
    ]),
    strokeW: Math.round(size * 0.13),
  });
  const out: Array<{ t: Text; x: number }> = [];
  const widths: number[] = [];
  const ts: Array<Text | null> = [];
  for (const ch of text) {
    if (ch === ' ') {
      widths.push(size * 0.3);
      ts.push(null);
      continue;
    }
    const t = new Text({ text: ch, style, resolution: kit.res });
    t.anchor.set(0.5, 0.55);
    widths.push(t.width - size * 0.11);
    ts.push(t);
  }
  let x = -widths.reduce((a, b) => a + b, 0) / 2;
  for (let i = 0; i < ts.length; i++) {
    const t = ts[i];
    const cx = x + widths[i] / 2;
    x += widths[i];
    if (!t) continue;
    t.x = cx;
    parent.addChild(t);
    out.push({ t, x: cx });
  }
  return out;
}

// ------------------------------------------------------------------ pause

export function createPause(ctx: RenderContext, kit: TextKit): Screen {
  const root = new Container({ label: 'ui.pause' });
  root.zIndex = 600;
  root.visible = false;
  root.eventMode = 'none';
  ctx.layers.overlays.addChild(root);
  const scrim = new Scrim(ctx, 0.7, 0.55, 0.78);
  root.addChild(scrim.g);
  // Swallow taps on the scrim so they never reach the game below.
  scrim.g.eventMode = 'static';

  const card = new Container();
  card.position.set(640, 372);
  root.addChild(card);
  const W = 440;
  const H = 436;
  const g = new Graphics();
  glass(g, -W / 2, -H / 2, W, H, { r: 30, seed: 21 });
  card.addChild(g);
  const titleRoot = new Container();
  titleRoot.y = -H / 2 + 62;
  card.addChild(titleRoot);
  const title = glyphs(kit, 'PAUSED', 66, 0x9fe8ff, titleRoot);
  const info = kit.make('', { size: 15, weight: '600', fill: UI.muted, stroke: null, shadow: false, spacing: 1.5 });
  info.y = -H / 2 + 116;
  card.addChild(info);

  const bw = 300;
  const resume = new Button(kit, { label: 'RESUME', key: 'ESC', w: bw, h: 58, primary: true, onTap: () => ctx.commands.resume() });
  const restart = new Button(kit, { label: 'RESTART', key: 'R', w: bw, onTap: () => ctx.commands.restart() });
  const sound = new Button(kit, { label: 'SOUND: ON', key: 'M', w: bw, onTap: () => ctx.commands.toggleMute() });
  const quit = new Button(kit, { label: 'QUIT TO TITLE', key: 'Q', w: bw, color: 0x3a6278, onTap: () => ctx.commands.quitToTitle() });
  const buttons = [resume, restart, sound, quit];
  buttons.forEach((b, i) => {
    b.root.y = -H / 2 + 174 + i * 66;
    card.addChild(b.root);
  });
  const speaker = new Graphics();
  speaker.scale.set(0.8);
  sound.root.addChild(speaker);

  let time = 0;
  let wasOn = false;
  let speakerMuted: boolean | null = null;

  return {
    update(dt, s, app) {
      const on = app.mode === 'pause';
      if (on !== wasOn) {
        wasOn = on;
        root.visible = on;
        root.eventMode = on ? 'static' : 'none';
      }
      if (!on) return;
      time += dt;
      scrim.sync();
      const t = app.modeT;
      root.alpha = clamp01(t / 0.18);
      const k = easeOutBack(clamp01(t / 0.32), 1.6);
      card.scale.set(0.86 + 0.14 * k);
      card.y = 372 + (1 - easeOutCubic(clamp01(t / 0.3))) * 24;
      title.forEach((gl, i) => {
        gl.t.y = Math.sin(time * 2.4 + i * 0.6) * 3;
        gl.t.rotation = Math.sin(time * 1.8 + i) * 0.03;
      });
      setText(info, `ROUND ${s.round} · ${s.roundName.toUpperCase()} · ${fmt(s.score)} PTS`);
      sound.setLabel(app.muted ? 'SOUND: OFF' : 'SOUND: ON');
      for (const b of buttons) b.showKey(!app.touch);
      if (speakerMuted !== app.muted) {
        speakerMuted = app.muted;
        drawSpeaker(speaker, app.muted, UI.white);
        speaker.x = -bw / 2 + 32;
      }
      buttons.forEach((b, i) => {
        const bk = clamp01((t - 0.06 - i * 0.05) / 0.28);
        b.root.alpha = bk;
        b.update(dt, i === 0 ? 0.015 * (0.5 + 0.5 * Math.sin(time * 4)) : 0);
        b.root.x = (1 - easeOutCubic(bk)) * 30;
      });
    },
  };
}

// ------------------------------------------------------------------ game over

export function createGameOver(ctx: RenderContext, kit: TextKit): Screen {
  const root = new Container({ label: 'ui.gameOver' });
  root.zIndex = 700;
  root.visible = false;
  root.eventMode = 'none';
  ctx.layers.overlays.addChild(root);
  const scrim = new Scrim(ctx, 0.78, 0.6, 0.85);
  scrim.g.eventMode = 'static';
  root.addChild(scrim.g);
  const sparks = new Sparks();

  const titleRoot = new Container();
  titleRoot.position.set(640, 170);
  root.addChild(titleRoot);
  const title = glyphs(kit, 'GAME OVER', 104, 0xff7a62, titleRoot);

  const panel = new Container();
  panel.position.set(640, 388);
  root.addChild(panel);
  const PW = 520;
  const PH = 236;
  const pg = new Graphics();
  glass(pg, -PW / 2, -PH / 2, PW, PH, { r: 28, seed: 31 });
  panel.addChild(pg);
  const lbl = kit.label('FINAL SCORE', 15);
  lbl.y = -PH / 2 + 34;
  const score = kit.make('0', { size: 72, strokeW: 9, fill: vgrad([[0, 0xffffff], [0.6, 0xd9f6ff], [1, 0x8fd8ee]]) });
  score.y = -PH / 2 + 92;
  const reached = kit.make('', { size: 17, weight: '600', fill: UI.muted, stroke: null, shadow: false });
  reached.y = -PH / 2 + 146;
  // Best line: either a NEW BEST ribbon or the standing best.
  const bestRoot = new Container();
  bestRoot.y = PH / 2 - 42;
  const ribbon = new Graphics();
  {
    const w = 300;
    const h = 46;
    ribbon.poly([-w / 2 - 26, -h / 2 + 6, -w / 2, -h / 2 + 6, -w / 2, h / 2 + 6, -w / 2 - 26, h / 2 + 6, -w / 2 - 12, 6]).fill({ color: 0xb8731c });
    ribbon.poly([w / 2 + 26, -h / 2 + 6, w / 2, -h / 2 + 6, w / 2, h / 2 + 6, w / 2 + 26, h / 2 + 6, w / 2 + 12, 6]).fill({ color: 0xb8731c });
    ribbon.roundRect(-w / 2, -h / 2, w, h, 8).fill(vgrad([[0, 0xffe599], [0.5, UI.gold], [1, 0xf09a2a]])).stroke({ width: 2.5, color: UI.ink });
    ribbon.roundRect(-w / 2 + 6, -h / 2 + 4, w - 12, h * 0.35, 5).fill({ color: 0xffffff, alpha: 0.35 });
  }
  const newBest = kit.make('NEW BEST!', { size: 30, strokeW: 5 });
  newBest.y = -1;
  const bestLine = kit.make('', { size: 20, strokeW: 4 });
  bestLine.tint = UI.gold;
  bestRoot.addChild(ribbon, newBest, bestLine);
  panel.addChild(lbl, score, reached, bestRoot);

  // SPACE / Enter / pad Start continue to the title, so that is the primary
  // (highlighted, pulsing) button; PLAY AGAIN is mouse / touch.
  const toTitle = new Button(kit, { label: 'TITLE SCREEN', key: 'SPACE', w: 290, h: 60, primary: true, onTap: () => ctx.commands.quitToTitle() });
  const again = new Button(kit, { label: 'PLAY AGAIN', w: 220, h: 54, color: 0x2b8fae, size: 21, onTap: () => ctx.commands.start() });
  toTitle.root.position.set(640 - 128, 568);
  again.root.position.set(640 + 140, 568);
  root.addChild(again.root, toTitle.root);
  root.addChild(sparks.root);

  let wasOn = false;
  let time = 0;
  let celebrated = false;
  let confettiT = 0;

  return {
    update(dt, s, app) {
      const on = app.mode === 'over';
      if (on !== wasOn) {
        wasOn = on;
        root.visible = on;
        root.eventMode = 'none';
        celebrated = false;
        confettiT = 0;
        sparks.clear();
      }
      if (!on) return;
      time += dt;
      scrim.sync();
      const t = app.modeT;
      scrim.g.alpha = clamp01(t / 0.6);
      const ready = t > GAME_OVER_INPUT_DELAY;
      root.eventMode = ready ? 'static' : 'none';

      title.forEach((gl, i) => {
        const lt = t - 0.1 - i * 0.06;
        const k = clamp01(lt / 0.45);
        const drop = (1 - easeOutBack(k, 2.4)) * -120;
        gl.t.y = drop + Math.sin(time * 2.2 + i * 0.5) * 4 * clamp01(lt - 0.5);
        gl.t.alpha = clamp01(lt / 0.1);
        gl.t.rotation = (1 - k) * (i % 2 ? 0.4 : -0.4) + Math.sin(time * 1.7 + i) * 0.03;
      });

      const pk = clamp01((t - 0.55) / 0.4);
      panel.alpha = pk;
      panel.scale.set(0.9 + 0.1 * easeOutBack(pk));
      const roll = easeOutCubic(clamp01((t - 0.75) / 1.3));
      setText(score, fmt(s.score * roll));
      score.scale.set(1 + (roll < 1 ? 0.02 * Math.sin(time * 40) : 0));
      setText(reached, `Reached round ${s.round} · ${s.roundName}`);
      const best = Math.max(app.hiScore, s.score);
      const isNew = app.newBest && s.score > 0;
      ribbon.visible = newBest.visible = isNew;
      bestLine.visible = !isNew;
      // Nothing banked yet (no points this game or ever): an encouraging line, not "BEST 0".
      const none = best <= 0;
      setText(bestLine, none ? 'Squish a fish to set a best!' : `BEST  ${fmt(best)}`);
      bestLine.tint = none ? UI.muted : UI.gold;
      const bk = clamp01((t - 2.05) / 0.35);
      bestRoot.alpha = bk;
      bestRoot.scale.set(isNew ? 0.6 + 0.4 * easeOutBack(bk, 3) : 1);
      if (isNew) {
        bestRoot.rotation = Math.sin(time * 3) * 0.025;
        newBest.tint = mix(0xffffff, 0xfff3c4, 0.5 + 0.5 * Math.sin(time * 8));
        if (bk > 0 && !celebrated) {
          celebrated = true;
          sparks.emit(640, panel.y + bestRoot.y, { count: 30, color: [UI.gold, 0xffffff], shape: 'star', speed: [160, 420], life: [0.5, 1.0], size: [0.5, 1.3], drag: 2.5 });
        }
        if (celebrated) {
          confettiT += dt;
          // A steady confetti drizzle from the top while the screen is up (rate based).
          while (confettiT > 0.06) {
            confettiT -= 0.06;
            const v = ctx.view.visible;
            sparks.emit(v.x + Math.random() * v.w, v.y - 10, {
              count: 1,
              color: [0xff5d73, 0xffa142, 0xffe04f, 0x5ee07a, 0x54b6ff, 0xd59bff],
              shape: 'confetti',
              speed: [30, 90],
              angle: Math.PI / 2,
              spread: 0.8,
              life: [3.5, 4.5],
              size: [0.8, 1.3],
              gravity: 40,
              drag: 0.4,
            });
          }
        }
      }

      toTitle.showKey(!app.touch);
      const btk = clamp01((t - GAME_OVER_INPUT_DELAY) / 0.35);
      for (const [i, b] of [toTitle, again].entries()) {
        const k = clamp01(btk - i * 0.15);
        b.root.alpha = k;
        b.root.y = 568 + (1 - easeOutCubic(k)) * 26;
        b.update(dt, i === 0 ? 0.03 * (0.5 + 0.5 * Math.sin(time * 4.2)) : 0);
      }
      sparks.update(dt);
    },
  };
}

