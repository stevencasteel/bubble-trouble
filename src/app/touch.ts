/**
 * src/app/touch.ts — on-screen touch controls and the app's corner buttons.
 *
 * Owner: app agent. Drawn in `layers.overlays` at zIndex 1000+ (above every
 * ui screen), all vector so they stay crisp at any scale.
 *
 * Scheme (a grid game wants one clean direction at a time):
 * - LEFT half of the screen is a floating stick: put a thumb down anywhere,
 *   the stick base jumps under it, slide to steer, hold to keep swimming,
 *   lift to stop. The drag is quantised to its dominant axis with hysteresis
 *   (no diagonal jitter) and the base follows a thumb that drifts too far, so
 *   reversing is always a short flick. Each new direction is a press (turns
 *   and wriggles when trapped work like key taps).
 * - RIGHT half: tap anywhere to push / pop. A big push button in the corner
 *   shows where the thumb rests and flashes on every tap.
 * - A pause button in the top-right corner.
 * Controls rest in the screen corners, never over the arena (slid into the
 * side panels / letterbox margins on phones in landscape, below the arena on
 * tablets), respect the safe-area insets, and only show in mode 'play' with
 * no first-encounter card. At rest the stick is a small translucent ghost
 * ring; it grows to full size under a thumb.
 *
 * The fullscreen button (top-left on the title, centred under the menu on
 * pause / game over, under the pause button in touch play) is also here (Pixi events). Stick/push/pause input is read from DOM pointer events on the canvas, so
 * several fingers work at once and ui screens (which use Pixi events) are
 * never blocked: when the controls are hidden this module ignores pointers.
 */

import { Container, FillGradient, Graphics, Text } from 'pixi.js';
import type { RenderContext } from '../render/context';
import { FIELD_H, FIELD_W, FIELD_X, FIELD_Y } from '../sim/constants';
import type { Dir } from '../sim/types';
import type { InputSink } from './inputmix';

const ZERO: Dir = { x: 0, y: 0 };

/** Stick geometry (logical px). */
const BASE_R = 80;
const KNOB_R = 34;
const DEAD_ON = 16;
const DEAD_OFF = 10;
const FOLLOW = 64;
const PUSH_R = 66;
const PAUSE_R = 28;
const FS_R = 24;
/** The idle stick is a small ghost ring; it grows to full size under a thumb. */
const GHOST = 0.62;
const GHOST_ALPHA = 0.4;

const INK = 0x04121b;
const NAVY = 0x0a2740;
const RIM = 0x8fe3ee;
const FOAM = 0xeaf9fc;
const GOLD = 0xffd166;

function grad(stops: Array<[number, number, number?]>): FillGradient {
  const hex = (c: number, a = 1) => `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a})`;
  return new FillGradient({
    type: 'linear',
    start: { x: 0, y: 0 },
    end: { x: 0, y: 1 },
    colorStops: stops.map(([offset, c, a]) => ({ offset, color: hex(c, a ?? 1) })),
    textureSpace: 'local',
  });
}

function damp(cur: number, target: number, rate: number, dt: number): number {
  return target + (cur - target) * Math.exp(-rate * dt);
}

export interface SafeArea {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** Safe-area insets in CSS px (index.html mirrors env(safe-area-inset-*) into --sa-* vars). */
export function readSafeArea(): SafeArea {
  const cs = getComputedStyle(document.documentElement);
  const n = (v: string) => Number.parseFloat(cs.getPropertyValue(v)) || 0;
  return { top: n('--sa-top'), right: n('--sa-right'), bottom: n('--sa-bottom'), left: n('--sa-left') };
}

export interface TouchControlsOptions {
  ctx: RenderContext;
  sink: InputSink;
  /** Controls are live (mode play, touch on, no card, not covered). */
  isActive(): boolean;
  /**
   * Where the fullscreen button goes: 'title' = top-left corner of the visible
   * screen (mirrors the title's mute button), 'menu' = bottom-left corner
   * (pause / game over: free on those screens), 'play' = touch play, under
   * the pause button; false = hidden.
   */
  showFullscreen(): 'title' | 'menu' | 'play' | false;
  fullscreenSupported: boolean;
  isFullscreen(): boolean;
  onPause(): void;
  onPush(): void;
  onFullscreen(): void;
  /** A real finger touched the screen (switch the UI to touch mode). */
  onTouchSeen(): void;
}

export interface TouchControls {
  update(dt: number): void;
  layout(): void;
  /** Lift every finger (pause, card, mode change). */
  releaseAll(): void;
  readonly stickActive: boolean;
}

interface Finger {
  id: number;
  role: 'stick' | 'push' | 'pause';
}

export function createTouchControls(o: TouchControlsOptions): TouchControls {
  const { ctx, sink } = o;
  const canvas = ctx.app.canvas;

  // ------------------------------------------------------------ display
  const root = new Container({ label: 'app.touch' });
  root.zIndex = 1000;
  root.eventMode = 'none';
  root.alpha = 0;
  root.visible = false;
  ctx.layers.overlays.addChild(root);

  // Stick: base (floating), four chevrons, knob.
  const stick = new Container({ label: 'app.touch.stick' });
  const base = new Graphics();
  base.circle(0, 6, BASE_R + 4).fill({ color: INK, alpha: 0.28 });
  base.circle(0, 0, BASE_R).fill(grad([[0, 0x1f7891, 0.42], [1, 0x06212f, 0.62]]));
  base.circle(0, 0, BASE_R).stroke({ width: 3, color: RIM, alpha: 0.7 });
  base.circle(0, 0, BASE_R - 9).stroke({ width: 1.5, color: RIM, alpha: 0.22 });
  const chevrons: Graphics[] = [];
  for (let d = 0; d < 4; d++) {
    const c = new Graphics();
    const s = 13;
    c.poly([-s, s * 0.35, 0, -s * 0.65, s, s * 0.35, s * 0.62, s * 0.72, 0, -s * 0.05, -s * 0.62, s * 0.72]).fill({ color: 0xffffff });
    c.rotation = (d * Math.PI) / 2;
    const a = c.rotation;
    c.position.set(Math.sin(a) * (BASE_R - 24), -Math.cos(a) * (BASE_R - 24));
    c.tint = FOAM;
    c.alpha = 0.75;
    chevrons.push(c);
  }
  const wedge = new Graphics();
  wedge.moveTo(0, 0).arc(0, 0, BASE_R - 3, -Math.PI / 2 - 0.62, -Math.PI / 2 + 0.62).closePath().fill({ color: GOLD, alpha: 0.32 });
  wedge.arc(0, 0, BASE_R + 1, -Math.PI / 2 - 0.55, -Math.PI / 2 + 0.55).stroke({ width: 6, color: GOLD, cap: 'round' });
  wedge.visible = false;
  const knob = new Graphics();
  knob.circle(0, 5, KNOB_R).fill({ color: INK, alpha: 0.5 });
  knob.circle(0, 0, KNOB_R).fill(grad([[0, 0xf4fdff], [1, 0xa9d3de]]));
  knob.circle(0, 0, KNOB_R).stroke({ width: 2.5, color: NAVY, alpha: 0.85 });
  knob.circle(0, 0, KNOB_R - 9).stroke({ width: 2, color: NAVY, alpha: 0.16 });
  knob.ellipse(-6, -14, 15, 7).fill({ color: 0xffffff, alpha: 0.75 });
  stick.addChild(base, wedge, ...chevrons, knob);

  // Push button.
  const push = new Container({ label: 'app.touch.push' });
  const pushRing = new Graphics();
  pushRing.circle(0, 0, PUSH_R).stroke({ width: 5, color: 0xffd0b0 });
  pushRing.alpha = 0;
  const pushG = new Graphics();
  pushG.circle(0, 7, PUSH_R + 2).fill({ color: INK, alpha: 0.45 });
  pushG.circle(0, 0, PUSH_R).fill(grad([[0, 0xffc49a], [0.55, 0xf08a55], [1, 0xd9572d]]));
  pushG.circle(0, 0, PUSH_R).stroke({ width: 3, color: 0x4a1a0e, alpha: 0.9 });
  pushG.circle(0, 0, PUSH_R - 8).stroke({ width: 2, color: 0xffffff, alpha: 0.22 });
  pushG.ellipse(0, -PUSH_R * 0.5, PUSH_R * 0.62, PUSH_R * 0.26).fill({ color: 0xffffff, alpha: 0.42 });
  const pushLabel = new Text({
    text: 'PUSH',
    style: {
      fontFamily: 'Fredoka',
      fontWeight: '700',
      fontSize: 26,
      fill: 0xffffff,
      letterSpacing: 1.5,
      stroke: { color: 0x5a1f0c, width: 5, join: 'round' },
      dropShadow: { color: 0x2a0d05, alpha: 0.5, blur: 2, distance: 2, angle: Math.PI / 2 },
    },
    anchor: 0.5,
    resolution: ctx.view.textResolution,
  });
  pushLabel.y = 4;
  push.addChild(pushRing, pushG, pushLabel);

  // Pause button.
  const pause = new Container({ label: 'app.touch.pause' });
  const pauseG = new Graphics();
  pauseG.circle(0, 4, PAUSE_R + 1).fill({ color: INK, alpha: 0.5 });
  pauseG.circle(0, 0, PAUSE_R).fill(grad([[0, 0xeaf9fc], [1, 0xb7d9e2]]));
  pauseG.circle(0, 0, PAUSE_R).stroke({ width: 2, color: 0x0b2a38, alpha: 0.9 });
  pauseG.roundRect(-10, -11, 7, 22, 2).fill({ color: NAVY });
  pauseG.roundRect(3, -11, 7, 22, 2).fill({ color: NAVY });
  pause.addChild(pauseG);

  root.addChild(stick, push, pause);

  // Fullscreen button (its own root: it also shows outside play).
  const fs = new Container({ label: 'app.fullscreen' });
  fs.zIndex = 1001;
  fs.eventMode = 'none';
  fs.visible = false;
  fs.alpha = 0;
  const fsG = new Graphics();
  const fsGlyph = new Graphics();
  fsG.circle(0, 4, FS_R + 1).fill({ color: INK, alpha: 0.45 });
  fsG.circle(0, 0, FS_R).fill(grad([[0, 0x2a8aa3, 0.95], [1, 0x072836, 0.95]]));
  fsG.circle(0, 0, FS_R).stroke({ width: 2, color: RIM, alpha: 0.9 });
  fsG.ellipse(0, -FS_R * 0.52, FS_R * 0.6, FS_R * 0.24).fill({ color: 0xffffff, alpha: 0.16 });
  fs.addChild(fsG, fsGlyph);
  ctx.layers.overlays.addChild(fs);
  // Pixi events (not the DOM listener) so a tap on it never reaches the ui screen underneath
  // (the title starts the game on a tap anywhere). pointertap fires on pointerup, which is a
  // user activation, so requestFullscreen is allowed.
  fs.hitArea = { contains: (x: number, y: number) => x * x + y * y <= (FS_R + 10) * (FS_R + 10) };
  fs.cursor = 'pointer';
  fs.on('pointerdown', () => (fsHeld = 1));
  fs.on('pointerupoutside', () => (fsHeld = 0));
  fs.on('pointertap', () => {
    fsHeld = 0;
    o.onFullscreen();
  });
  let fsDrawn: boolean | null = null;
  function drawFsGlyph(on: boolean): void {
    if (fsDrawn === on) return;
    fsDrawn = on;
    const g = fsGlyph.clear();
    const a = 9;
    const l = 6;
    const w = { width: 3, color: FOAM, cap: 'round' as const, join: 'round' as const };
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      if (!on) {
        // Expand: corners pointing out.
        g.moveTo(sx * a, sy * (a - l)).lineTo(sx * a, sy * a).lineTo(sx * (a - l), sy * a).stroke(w);
      } else {
        // Exit: corners pointing in.
        g.moveTo(sx * (a - l), sy * 3).lineTo(sx * 3, sy * 3).lineTo(sx * 3, sy * (a - l)).stroke(w);
      }
    }
  }
  drawFsGlyph(false);

  // ------------------------------------------------------------ layout
  const home = { stick: { x: 0, y: 0 }, push: { x: 0, y: 0 }, pause: { x: 0, y: 0 }, fs: { x: 0, y: 0 } };
  let safe: SafeArea = readSafeArea();
  /** Edge of the screen in logical px, safe-area aware. */
  const edges = { l: 0, r: 0, t: 0, b: 0 };

  function layout(): void {
    safe = readSafeArea();
    const v = ctx.view.visible;
    const s = ctx.view.scale || 1;
    edges.l = Math.max(v.x, -320) + safe.left / s;
    edges.r = Math.min(v.x + v.w, 1600) - safe.right / s;
    edges.t = Math.max(v.y, -240) + safe.top / s;
    edges.b = Math.min(v.y + v.h, 960) - safe.bottom / s;
    // Bigger thumb targets when the stage is drawn small (phones).
    K = Math.max(1, Math.min(1.35, 0.62 / s));
    const k = K;
    const kb = Math.min(1.25, k);
    root.scale.set(1);
    push.scale.set(k);
    pause.scale.set(kb);
    fs.scale.set(kb);
    const inset = 16;
    // Resting places sit in the screen corners but never over the arena: a circle that would
    // overlap the playfield vertically is slid sideways into the side panel / letterbox margin.
    const gr = BASE_R * GHOST * k;
    home.stick.x = edges.l + gr + inset * k;
    home.stick.y = edges.b - gr - (inset + 8) * k;
    if (home.stick.y - gr < FIELD_Y + FIELD_H) home.stick.x = Math.min(home.stick.x, FIELD_X - gr - 10);
    const pr = PUSH_R * k;
    home.push.x = edges.r - pr - (inset + 8) * k;
    home.push.y = edges.b - pr - (inset + 12) * k;
    if (home.push.y - pr < FIELD_Y + FIELD_H) home.push.x = Math.max(home.push.x, FIELD_X + FIELD_W + pr + 10);
    // Pause top-right; the fullscreen button (touch play) stacks under it, in the same column.
    home.pause.x = edges.r - (PAUSE_R + 14) * kb;
    home.pause.y = edges.t + (PAUSE_R + 14) * kb;
    home.fs.x = home.pause.x;
    home.fs.y = home.pause.y + (PAUSE_R + FS_R + 18) * kb;
    push.position.set(home.push.x, home.push.y);
    pause.position.set(home.pause.x, home.pause.y);
    if (stickFinger === null) stick.position.set(home.stick.x, home.stick.y);
    pushLabel.resolution = ctx.view.textResolution;
  }

  function fsHome(where: 'title' | 'menu' | 'play'): void {
    const kb = Math.min(1.25, K);
    const m = (FS_R + 24) * kb;
    if (where === 'play') fs.position.set(home.fs.x, home.fs.y);
    // Title: top-left, mirroring the ui's mute button in the top-right corner.
    else if (where === 'title') fs.position.set(Math.max(edges.l, 0) + m, Math.max(edges.t, 0) + m);
    // Pause / game over: centred under the menu card / buttons (free on both screens).
    else fs.position.set(640, 652);
  }

  // ------------------------------------------------------------ pointers
  const fingers = new Map<number, Finger>();
  /** Layout scale for thumb targets (>= 1 on small screens). */
  let K = 1;
  let stickFinger: number | null = null;
  const origin = { x: 0, y: 0 };
  const thumb = { x: 0, y: 0 };
  let dir: Dir = ZERO;
  let pushFlash = 0;
  let pushHeld = 0;
  let pauseHeld = 0;
  let fsHeld = 0;

  function toLogical(ev: PointerEvent): { x: number; y: number } {
    const r = canvas.getBoundingClientRect();
    const s = ctx.view.scale || 1;
    return { x: (ev.clientX - r.left - ctx.view.offsetX) / s, y: (ev.clientY - r.top - ctx.view.offsetY) / s };
  }

  function hit(c: Container, p: { x: number; y: number }, r: number): boolean {
    const dx = p.x - c.x;
    const dy = p.y - c.y;
    const rr = r * c.scale.x + 14;
    return dx * dx + dy * dy <= rr * rr;
  }

  function setDir(d: Dir): void {
    if (d.x === dir.x && d.y === dir.y) return;
    dir = d;
    if (d.x !== 0 || d.y !== 0) sink.pressDir(d);
    sink.setHeld(d);
  }

  function quantise(dx: number, dy: number): Dir {
    const k = K;
    const mx = Math.abs(dx);
    const my = Math.abs(dy);
    const mag = Math.hypot(dx, dy);
    const engaged = dir.x !== 0 || dir.y !== 0;
    if (mag < (engaged ? DEAD_OFF : DEAD_ON) * k) return ZERO;
    if (engaged) {
      // Hysteresis: switch axis only once the other axis leads by ~20° past the diagonal.
      if (dir.x !== 0) return my > mx * 1.45 ? { x: 0, y: Math.sign(dy) } : { x: Math.sign(dx) || dir.x, y: 0 };
      return mx > my * 1.45 ? { x: Math.sign(dx), y: 0 } : { x: 0, y: Math.sign(dy) || dir.y };
    }
    return mx >= my ? { x: Math.sign(dx), y: 0 } : { x: 0, y: Math.sign(dy) };
  }

  function moveStick(p: { x: number; y: number }): void {
    let dx = p.x - origin.x;
    let dy = p.y - origin.y;
    const lim = FOLLOW * K;
    const m = Math.hypot(dx, dy);
    if (m > lim) {
      // Drag the base along so a reversal is always a short flick.
      origin.x = p.x - (dx / m) * lim;
      origin.y = p.y - (dy / m) * lim;
      dx = p.x - origin.x;
      dy = p.y - origin.y;
    }
    thumb.x = dx;
    thumb.y = dy;
    setDir(quantise(dx, dy));
  }

  function onDown(ev: PointerEvent): void {
    if (ev.pointerType === 'touch') o.onTouchSeen();
    const p = toLogical(ev);
    if (!o.isActive()) return;
    if (fs.visible && hit(fs, p, FS_R)) return; // Pixi handles the fullscreen button
    ev.preventDefault();
    if (hit(pause, p, PAUSE_R)) {
      fingers.set(ev.pointerId, { id: ev.pointerId, role: 'pause' });
      pauseHeld = 1;
      return;
    }
    const leftSide = p.x < 640 && !hit(push, p, PUSH_R);
    if (leftSide && stickFinger === null) {
      stickFinger = ev.pointerId;
      fingers.set(ev.pointerId, { id: ev.pointerId, role: 'stick' });
      // Keep the whole base on screen.
      const k = K;
      origin.x = Math.max(edges.l + BASE_R * k * 0.7, p.x);
      origin.y = Math.min(edges.b - BASE_R * k * 0.7, Math.max(edges.t + BASE_R * k * 0.7, p.y));
      thumb.x = p.x - origin.x;
      thumb.y = p.y - origin.y;
      moveStick(p);
      return;
    }
    if (!leftSide) {
      fingers.set(ev.pointerId, { id: ev.pointerId, role: 'push' });
      pushFlash = 1;
      pushHeld = 1;
      // A push/pop for the sim (latched, applied on the next play step) like Space or pad A;
      // onPush then handles the card (whose path drops this action again).
      sink.pressAction();
      o.onPush();
      try {
        navigator.vibrate?.(8);
      } catch {
        // ignore
      }
    }
  }

  function onMove(ev: PointerEvent): void {
    if (ev.pointerId !== stickFinger) return;
    ev.preventDefault();
    moveStick(toLogical(ev));
  }

  function onUp(ev: PointerEvent): void {
    const f = fingers.get(ev.pointerId);
    if (!f) return;
    fingers.delete(ev.pointerId);
    if (f.role === 'stick') {
      stickFinger = null;
      setDir(ZERO);
    } else if (f.role === 'push') {
      pushHeld = [...fingers.values()].some((x) => x.role === 'push') ? 1 : 0;
    } else if (f.role === 'pause') {
      pauseHeld = 0;
      if (ev.type === 'pointerup' && o.isActive()) o.onPause();
    }
  }

  canvas.addEventListener('pointerdown', onDown, { passive: false });
  window.addEventListener('pointermove', onMove, { passive: false });
  window.addEventListener('pointerup', onUp);
  window.addEventListener('pointercancel', onUp);
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  function releaseAll(): void {
    for (const f of fingers.values()) if (f.role === 'stick') setDir(ZERO);
    fingers.clear();
    stickFinger = null;
    dir = ZERO;
    sink.setHeld(ZERO);
    pushHeld = pauseHeld = 0;
  }

  // ------------------------------------------------------------ animation
  let shown = false;
  let pushScale = 1;
  let pauseScale = 1;
  let fsScale = 1;
  let fsWhere: 'title' | 'menu' | 'play' = 'title';
  let stickSize = GHOST;
  let stickGlow = 0;
  let idleT = 0;

  function update(dt: number): void {
    const active = o.isActive();
    if (!active && shown) releaseAll();
    shown = active;
    root.alpha = damp(root.alpha, active ? 1 : 0, 14, dt);
    root.visible = root.alpha > 0.01;

    const want = o.fullscreenSupported ? o.showFullscreen() : false;
    const fsOn = want !== false;
    if (want) fsWhere = want;
    fs.alpha = damp(fs.alpha, fsOn ? 1 : 0, 14, dt);
    fs.visible = fs.alpha > 0.01;
    fs.eventMode = fsOn ? 'static' : 'none';
    if (fs.visible) {
      fsHome(fsWhere);
      drawFsGlyph(o.isFullscreen());
      fsScale = damp(fsScale, fsHeld ? 0.88 : 1, 30, dt);
      fs.scale.set(Math.min(1.25, K) * fsScale);
    }
    if (!root.visible) return;

    idleT += dt;
    // Stick: a small ghost ring at rest; grows to full size and floats under the thumb.
    const k = K;
    stickSize = damp(stickSize, stickFinger !== null ? 1 : GHOST, stickFinger !== null ? 30 : 12, dt);
    stick.scale.set(k * stickSize);
    if (stickFinger !== null) {
      stick.x = damp(stick.x, origin.x, 40, dt);
      stick.y = damp(stick.y, origin.y, 40, dt);
      const m = Math.hypot(thumb.x, thumb.y);
      const lim = (BASE_R - KNOB_R + 6) * k;
      const f = m > lim ? lim / m : 1;
      knob.x = damp(knob.x, (thumb.x * f) / k, 50, dt);
      knob.y = damp(knob.y, (thumb.y * f) / k, 50, dt);
    } else {
      stick.x = damp(stick.x, home.stick.x, 10, dt);
      stick.y = damp(stick.y, home.stick.y, 10, dt);
      knob.x = damp(knob.x, 0, 18, dt);
      knob.y = damp(knob.y, 0, 18, dt);
    }
    const engaged = dir.x !== 0 || dir.y !== 0;
    stickGlow = damp(stickGlow, engaged ? 1 : 0, 20, dt);
    stick.alpha = stickFinger !== null ? 1 : GHOST_ALPHA + Math.sin(idleT * 2) * 0.04;
    wedge.visible = stickGlow > 0.02;
    wedge.alpha = stickGlow;
    if (engaged) wedge.rotation = dir.x > 0 ? Math.PI / 2 : dir.x < 0 ? -Math.PI / 2 : dir.y > 0 ? Math.PI : 0;
    for (let d = 0; d < 4; d++) {
      const c = chevrons[d];
      const on = engaged && ((d === 0 && dir.y < 0) || (d === 1 && dir.x > 0) || (d === 2 && dir.y > 0) || (d === 3 && dir.x < 0));
      c.tint = on ? GOLD : FOAM;
      c.alpha = on ? 1 : 0.7;
      c.scale.set(on ? 1.25 : 1);
    }

    // Push: squash while held, a ring flash on each tap.
    pushScale = damp(pushScale, pushHeld ? 0.88 : 1, 32, dt);
    push.scale.set(k * pushScale);
    pushG.tint = pushHeld ? 0xe8d0c4 : 0xffffff;
    push.alpha = pushHeld ? 1 : 0.82;
    if (pushFlash > 0) {
      pushFlash = Math.max(0, pushFlash - dt * 3.2);
      const t = 1 - pushFlash;
      pushRing.scale.set(1 + t * 0.5);
      pushRing.alpha = pushFlash * 0.85;
    } else pushRing.alpha = 0;

    pauseScale = damp(pauseScale, pauseHeld ? 0.86 : 1, 30, dt);
    pause.scale.set(Math.min(1.25, k) * pauseScale);
    pause.alpha = 0.85;
  }

  layout();
  return {
    update,
    layout,
    releaseAll,
    get stickActive() {
      return stickFinger !== null;
    },
  };
}
