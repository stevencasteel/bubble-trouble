/**
 * src/app/index.ts — boot and the main loop.
 *
 * Owner: app agent (everything under src/app/, src/main.ts, src/render/scene.ts,
 * src/render/context.ts, src/render/assets.ts, index.html, vite config, tools/shot.mjs).
 *
 * Responsibilities
 * - Build the scene + RenderContext and create the render modules in order
 *   env → bubbles → actors → fx → ui (a module that throws is logged and skipped).
 * - Fixed-step loop: accumulator of SIM_DT (1/120 s), at most
 *   MAX_STEPS_PER_FRAME steps per frame; frame dt clamped to 0.1 s.
 * - Hit-stop: a sim 'hitstop' event freezes stepping for that many real
 *   seconds; input edges stay latched in the InputLatch and are applied on the
 *   first step after the freeze (DESIGN fix 2). Render gets timeScale 0.15.
 * - Interpolation: after stepping, time.alpha = acc / SIM_DT (frozen while
 *   paused / hit-stop / card) so renderers can draw lerp(prevPos, pos, alpha).
 * - Input per sim phase: 'play' consumes the latch; 'intro' passes held-only
 *   input and KEEPS the edges (a push pressed during the intro fires at GO);
 *   other phases clear the edges (no stale push after a respawn/clear).
 * - First-encounter card: on 'firstEncounter' in mode 'play' the sim is held
 *   (AppView.card) until push/Enter/Esc (after CARD_MIN_TIME), a tap
 *   (commands.dismissCard) or the auto-dismiss timeout. The dismissing press
 *   is not delivered as a push; latched directions are kept.
 * - Save: hi score, mute and first-encounter flags (seen) persist
 *   (src/app/save.ts); demo games never touch them.
 * - Modes: boot → title (attract demo, bot drives) → play ⇄ pause → over → title.
 * - Input: keyboard (keyboard.ts), gamepads (gamepad.ts) and touch
 *   (touch.ts) feed one InputLatch through the InputMixer (inputmix.ts).
 *   AppView.touch follows the device actually used (finger vs keys/pad).
 * - Pause on tab hide / window blur / the portrait rotate prompt; fullscreen
 *   toggle (F, the corner button); adaptive quality (quality.ts) lowers the
 *   renderer resolution and flags 'low' for fx when the frame rate stays low.
 * - Boot progress is reported to main.ts for the loading screen.
 * - URL params (see params.ts), audio unlock on first gesture, high-score save,
 *   window.__game debug hooks for Playwright.
 */

import { createAudio } from '../audio';
import { Bot } from '../sim/bot';
import {
  CARD_AUTO_DISMISS,
  CARD_AUTO_DISMISS_BOT,
  CARD_MIN_TIME,
  GAME_OVER_INPUT_DELAY,
  MAX_STEPS_PER_FRAME,
  SIM_DT,
} from '../sim/constants';
import { Emitter, type SimEvent, type SimEventType } from '../sim/events';
import { Game, type SimSource } from '../sim/game';
import { emptyInput, InputLatch, type SimInput } from '../sim/input';
import { Gallery } from '../sim/mock';
import type { GameState } from '../sim/types';
import { createActors } from '../render/actors';
import { createAssets } from '../render/assets';
import { createBubbles } from '../render/bubbles';
import type { FrameTime, RenderContext, RenderModule, RenderModuleFactory } from '../render/context';
import { createEnv } from '../render/env';
import { createFx } from '../render/fx';
import { createScene } from '../render/scene';
import { createUi } from '../render/ui';
import { fullscreenSupported, isFullscreen, toggleFullscreen } from './fullscreen';
import { bindGamepads } from './gamepad';
import { InputMixer, type InputSource } from './inputmix';
import { bindKeyboard, type MetaKey } from './keyboard';
import { parseParams } from './params';
import { QUALITY_DPR_CAP, QualityGovernor } from './quality';
import { loadSave, writeSave } from './save';
import { createTouchControls, type TouchControls } from './touch';
import type { AppCommands, AppEvent, AppMode, AppView, CardInfo, QualityLevel } from './types';

/** window.__game — debug/test hooks (Playwright). */
export interface DebugHooks {
  /** True once the first frame has rendered. */
  ready: boolean;
  readonly state: GameState;
  readonly mode: AppMode;
  readonly app: AppView;
  readonly fps: number;
  readonly frame: number;
  /** App clock: real seconds since boot, summed per frame (clamped to 0.1 s a frame). */
  readonly now: number;
  /** Last 400 sim events (oldest first). */
  readonly events: SimEvent[];
  /** Count of every sim event type seen since boot. */
  readonly eventCounts: Record<string, number>;
  /** Raw access for tests. */
  readonly game: Game;
  /** Start play at a round (default: configured start round). */
  start(round?: number): void;
  title(): void;
  pause(): void;
  resume(): void;
  /** Step the sim synchronously by `seconds` (fixed steps, current input source). Returns steps run. */
  advance(seconds: number): number;
  /** Current first-encounter card, or null. */
  readonly card: Readonly<CardInfo> | null;
  dismissCard(): void;
  /** Gallery only: emit the sample event(s) for one SimEvent type right now. */
  sample(type: SimEventType): void;
}

declare global {
  interface Window {
    __game?: DebugHooks;
  }
}

const MODULES: Array<[string, RenderModuleFactory]> = [
  ['env', createEnv],
  ['bubbles', createBubbles],
  ['actors', createActors],
  ['fx', createFx],
  ['ui', createUi],
];

export interface BootOptions {
  /** Boot progress 0..1 for the loading screen (monotonic). */
  onProgress?(fraction: number): void;
}

/**
 * Portrait phones/tablets get a "rotate your device" prompt (index.html #rotate).
 * index.html tags <html> with .coarse for a coarse primary pointer and
 * .rotate-dismissed once the player chose "play in portrait anyway" this session.
 */
const ROTATE_KEY = 'cdd.rotateDismissed';

export async function boot(parent: HTMLElement, opts: BootOptions = {}): Promise<void> {
  let progress = 0;
  const report = (f: number) => {
    progress = Math.max(progress, Math.min(1, f));
    opts.onProgress?.(progress);
  };
  const params = parseParams();
  const save = loadSave();
  const persist = () => writeSave(save);
  const dpr = params.dpr ?? Math.min(window.devicePixelRatio || 1, 3);
  const scene = await createScene({ parent, renderer: params.renderer, dpr, followDpr: params.dpr === null });
  report(0.12);

  const events = new Emitter<SimEvent>();
  const appEvents = new Emitter<AppEvent>();
  const assets = createAssets();
  const seed = params.seed ?? ((Date.now() ^ (performance.now() * 1000)) >>> 0);
  const game = new Game(seed, { hiScore: save.hiScore, seen: save.seen });
  const gallery = params.gallery ? new Gallery(params.round ?? 3) : null;
  const bot = new Bot(seed);
  const latch = new InputLatch();
  const mixer = new InputMixer(latch);
  const startRound = Math.max(1, params.round ?? 1);

  let source: SimSource = gallery ?? game;
  let mode: AppMode = 'boot';
  let modeT = 0;
  let attractT = 0;
  let attractLoops = 0;
  let hiScore = save.hiScore;
  let newBest = false;
  let hitstop = 0;
  let acc = 0;
  let fps = 60;
  let card: CardInfo | null = null;
  /** Touch UI: pinned by ?touch=, else starts from the primary pointer and follows the device used. */
  const coarse =
    document.documentElement.classList.contains('coarse') ||
    (typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches);
  let touchUi = params.touch ?? coarse;
  let lastDevice: InputSource | null = null;
  let quality: QualityLevel = params.quality ?? 'high';
  /** The rotate prompt is covering the game (portrait touch screen). */
  const portraitMq = typeof matchMedia === 'function' ? matchMedia('(orientation: portrait)') : null;
  let rotateDismissed = document.documentElement.classList.contains('rotate-dismissed');
  const rotateCovering = () => coarse && !!portraitMq?.matches && !rotateDismissed;
  const eventLog: SimEvent[] = [];
  const eventCounts: Record<string, number> = {};

  const time: FrameTime = {
    now: 0,
    dt: 0,
    worldDt: 0,
    timeScale: 1,
    world: 0,
    frame: 0,
    hitstop: false,
    paused: false,
    held: false,
    alpha: 0,
  };
  const botDriving = () => !gallery && (mode === 'title' || (mode === 'play' && params.autoplay));
  const appView: AppView = {
    get mode() {
      return mode;
    },
    get modeT() {
      return modeT;
    },
    get muted() {
      return audio.muted;
    },
    get hiScore() {
      return hiScore;
    },
    get newBest() {
      return newBest;
    },
    get botDriving() {
      return botDriving();
    },
    gallery: !!gallery,
    get fps() {
      return fps;
    },
    get touch() {
      return touchUi;
    },
    get quality() {
      return quality;
    },
    get gamepad() {
      return lastDevice === 'gamepad';
    },
    get fullscreen() {
      return isFullscreen();
    },
    fullscreenSupported,
    get card() {
      return card;
    },
    params,
  };
  const audio = createAudio({
    events,
    appEvents,
    muted: params.mute || save.muted,
    getState: () => source.state,
    getApp: () => appView,
  });

  function setMode(m: AppMode): void {
    const prev = mode;
    mode = m;
    modeT = 0;
    latch.clearEdges();
    // A key / stick / thumb held while pausing must not stay latched as held after resume.
    if (m !== 'play') {
      keyboard.releaseAll();
      gamepads.releaseAll();
      touch?.releaseAll();
      mixer.releaseAll();
    }
    appEvents.emit({ type: 'mode', mode: m, prev });
  }

  function openCard(e: Extract<SimEvent, { type: 'firstEncounter' }>): void {
    card = {
      kind: e.kind,
      enemyId: e.enemyId,
      t: 0,
      autoDismiss: botDriving() || gallery ? CARD_AUTO_DISMISS_BOT : CARD_AUTO_DISMISS,
    };
    appEvents.emit({ type: 'card', kind: e.kind });
  }

  function closeCard(): void {
    if (!card) return;
    card = null;
    appEvents.emit({ type: 'card', kind: null });
  }

  function enterTitle(): void {
    closeCard();
    game.setDemo(true);
    game.newGame(1);
    bot.reset();
    source = game;
    attractT = 0;
    hitstop = 0;
    appEvents.emit({ type: 'sourceReset' });
    flushEvents();
    setMode('title');
  }

  function startPlay(round = startRound): void {
    closeCard();
    game.setDemo(params.autoplay);
    game.state.hiScore = hiScore;
    game.newGame(round);
    if (params.scenario) game.setupScenario(params.scenario);
    bot.reset();
    source = game;
    newBest = false;
    hitstop = 0;
    appEvents.emit({ type: 'sourceReset' });
    flushEvents();
    setMode('play');
  }

  function toggleMute(): void {
    if (coverMuted) return; // the rotate prompt covers the game; nothing to hear or see
    audio.setMuted(!audio.muted);
    save.muted = audio.muted;
    persist();
    appEvents.emit({ type: 'mute', muted: audio.muted });
  }

  const commands: AppCommands = {
    start: () => startPlay(),
    pause: () => mode === 'play' && setMode('pause'),
    resume: () => mode === 'pause' && setMode('play'),
    restart: () => startPlay(),
    quitToTitle: () => (gallery ? undefined : enterTitle()),
    toggleMute,
    dismissCard: () => closeCard(),
    toggleFullscreen: () => void toggleFullscreen(),
  };

  function onMeta(k: MetaKey): void {
    if (k === 'fullscreen') {
      void toggleFullscreen();
      return;
    }
    if (k === 'start') {
      // Gamepad Start: start from the title / game over, toggle pause in play.
      if (mode === 'title' || mode === 'over') k = 'push';
      else k = 'pause';
    }
    if (k === 'back') {
      // Gamepad B: close the card, leave the pause menu.
      if (card && mode === 'play') k = 'pause';
      else if (mode === 'pause') k = 'pause';
      else return;
    }
    if (card && mode === 'play' && (k === 'push' || k === 'pause')) {
      // The press that dismisses the card is not a push.
      latch.dropAction();
      if (card.t >= CARD_MIN_TIME) closeCard();
      return;
    }
    switch (k) {
      case 'mute':
        toggleMute();
        return;
      case 'pause':
        if (mode === 'play') setMode('pause');
        else if (mode === 'pause') setMode('play');
        return;
      case 'push':
        if (mode === 'title' && modeT > 0.25 && titleGestureSettled()) startPlay();
        else if (mode === 'pause') setMode('play');
        else if (mode === 'over' && modeT > GAME_OVER_INPUT_DELAY) enterTitle();
        return;
      case 'restart':
        if (mode === 'pause') startPlay();
        return;
      case 'quit':
        if (mode === 'pause' && !gallery) enterTitle();
        return;
    }
  }

  // The first gesture of a visit only wakes audio, so the title theme gets heard: a start
  // press arriving with (or just after) that gesture is swallowed on the title screen.
  let firstGestureAt = -1;
  const unlockAudio = () => {
    if (firstGestureAt < 0) firstGestureAt = performance.now();
    void audio.init();
  };
  const titleGestureSettled = () =>
    audio.muted || (firstGestureAt >= 0 && performance.now() - firstGestureAt > 350);
  const keyboard = bindKeyboard(mixer.sink('keyboard'), onMeta, unlockAudio);
  const gamepads = bindGamepads(mixer.sink('gamepad'), onMeta, unlockAudio);
  let touch: TouchControls | null = null;
  // Device switching: keys or a pad hide the touch UI, a finger shows it (unless pinned by ?touch=).
  mixer.onActivity = (src) => {
    lastDevice = src;
    if (params.touch === null && src !== 'touch') touchUi = false;
  };
  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    lastDevice = 'keyboard';
    if (params.touch === null) touchUi = false;
  });
  const onTouchSeen = () => {
    lastDevice = 'touch';
    if (params.touch === null) touchUi = true;
  };
  window.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'touch') onTouchSeen();
    unlockAudio();
  });
  window.addEventListener('touchend', unlockAudio);
  const autoPause = () => {
    if (mode === 'play' && !botDriving() && !gallery) setMode('pause');
  };
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) autoPause();
    governor.rewarm();
  });
  window.addEventListener('blur', autoPause);
  window.addEventListener('pagehide', autoPause);
  // Rotate prompt (portrait touch screens): while it covers the game, pause play, stop the
  // ticker (no simulating / rendering the attract demo behind an opaque screen) and silence
  // audio; everything resumes when the device turns or the player dismisses the prompt.
  let coverMuted = false;
  let coverStopped = false;
  function applyCover(): void {
    const cover = rotateCovering();
    if (cover) {
      autoPause();
      if (!audio.muted) {
        audio.setMuted(true);
        coverMuted = true;
      }
      if (ticking && !coverStopped) {
        scene.app.ticker.stop();
        coverStopped = true;
      }
    } else {
      if (coverMuted) {
        coverMuted = false;
        audio.setMuted(false);
      }
      if (coverStopped) {
        coverStopped = false;
        scene.app.ticker.start();
      }
    }
    governor.rewarm();
  }
  const rotateEl = document.getElementById('rotate');
  rotateEl?.querySelector('button')?.addEventListener('click', () => {
    rotateDismissed = true;
    document.documentElement.classList.add('rotate-dismissed');
    try {
      sessionStorage.setItem(ROTATE_KEY, '1');
    } catch {
      // storage blocked: the choice lasts for this page only
    }
    applyCover();
  });
  portraitMq?.addEventListener('change', applyCover);
  let ticking = false;

  // Adaptive quality: cap the renderer resolution, tell fx at 'low'.
  const governor = new QualityGovernor(params.quality, (lvl) => {
    quality = lvl;
    scene.setDprCap(QUALITY_DPR_CAP[lvl]);
    appEvents.emit({ type: 'quality', level: lvl });
    console.info(`[app] render quality -> ${lvl}`);
  });
  if (params.quality) scene.setDprCap(QUALITY_DPR_CAP[params.quality]);

  // Gamepad rumble on the big moments (no-op without a pad / actuator).
  events.on('squish', (e) => lastDevice === 'gamepad' && gamepads.rumble(0.25 + Math.min(0.5, e.chain * 0.12), 0.5, 90));
  events.on('playerDied', () => lastDevice === 'gamepad' && gamepads.rumble(0.9, 0.6, 320));
  events.on('explode', () => lastDevice === 'gamepad' && gamepads.rumble(1, 0.8, 240));

  // ---------------------------------------------------------------- events

  function dispatch(e: SimEvent): void {
    eventLog.push(e);
    if (eventLog.length > 400) eventLog.shift();
    eventCounts[e.type] = (eventCounts[e.type] ?? 0) + 1;
    if (e.type === 'hitstop') hitstop = Math.max(hitstop, e.seconds);
    if (e.type === 'gameOver' && mode === 'play' && !gallery) {
      newBest = e.score > hiScore;
      if (newBest) {
        hiScore = e.score;
        save.hiScore = hiScore;
        persist();
      }
      setMode('over');
    }
    if (e.type === 'firstEncounter' && mode === 'play') {
      if (source === game && !game.state.demo) {
        save.seen[e.kind] = true;
        persist();
      }
      if (params.cards) openCard(e);
    }
    events.emit(e);
  }

  function flushEvents(): void {
    for (const e of source.drainEvents()) dispatch(e);
  }

  function nextInput(): SimInput {
    if (botDriving()) return bot.getInput(source.state, SIM_DT);
    if (mode !== 'play') return emptyInput();
    const phase = source.state.phase;
    if (phase === 'play') return latch.consume();
    if (phase === 'intro') return latch.heldOnly(); // edges wait for GO
    latch.clearEdges();
    return latch.heldOnly();
  }

  function stepOnce(): void {
    source.step(SIM_DT, nextInput());
    flushEvents();
  }

  // ---------------------------------------------------------------- render modules

  const ctx: RenderContext = {
    app: scene.app,
    stage: scene.stage,
    world: scene.world,
    arena: scene.arena,
    layers: scene.layers,
    assets,
    getState: () => source.state,
    events,
    appEvents,
    time,
    view: scene.view,
    getApp: () => appView,
    commands,
  };

  const modules: Array<{ name: string; mod: RenderModule; dead: boolean }> = [];
  // Loading-screen progress: each module is a slice; textures it requests fill the slice.
  let created = 0;
  const tickProgress = () => {
    const st = assets.stats();
    const texFrac = st.requested ? st.settled / st.requested : 0;
    report(0.15 + 0.8 * Math.min(1, (created + texFrac * 0.9) / MODULES.length));
  };
  const progressTimer = setInterval(tickProgress, 50);
  for (const [name, factory] of MODULES) {
    try {
      modules.push({ name, mod: await factory(ctx), dead: false });
    } catch (err) {
      console.error(`[render:${name}] failed to create`, err);
    }
    created++;
    tickProgress();
  }
  clearInterval(progressTimer);

  touch = createTouchControls({
    ctx,
    sink: mixer.sink('touch'),
    isActive: () => touchUi && mode === 'play' && !card && !rotateCovering(),
    // Title: top-left (mirrors the mute button); pause / game over: under the menu;
    // touch play: under the pause button. Hidden during keyboard/pad play and cards.
    showFullscreen: () => {
      if (rotateCovering()) return false;
      if (mode === 'play') return touchUi && !card ? 'play' : false;
      if (mode === 'title') return modeT > 0.4 ? 'title' : false;
      return mode === 'pause' || mode === 'over' ? 'menu' : false;
    },
    fullscreenSupported,
    isFullscreen,
    onPause: () => mode === 'play' && setMode('pause'),
    onPush: () => onMeta('push'),
    onFullscreen: () => void toggleFullscreen(),
    onTouchSeen,
  });
  appEvents.on('resize', () => touch?.layout());
  appEvents.on('sourceReset', () => {
    for (const m of modules) m.mod.reset?.();
  });

  // ---------------------------------------------------------------- fps readout

  let fpsEl: HTMLDivElement | null = null;
  if (params.fps) {
    fpsEl = document.createElement('div');
    fpsEl.style.cssText =
      'position:fixed;top:6px;left:8px;font:600 12px/1.2 ui-monospace,monospace;color:#9fe3f2;background:rgba(0,0,0,.45);padding:3px 6px;border-radius:4px;pointer-events:none;z-index:10';
    document.body.appendChild(fpsEl);
  }

  // ---------------------------------------------------------------- loop

  function frame(rawDt: number): void {
    const dt = Math.min(Math.max(rawDt, 0), 0.1);
    time.now += dt;
    time.dt = dt;
    time.frame++;
    modeT += dt;
    if (scene.layout()) {
      appEvents.emit({ type: 'resize', width: scene.view.width, height: scene.view.height, scale: scene.view.scale });
      governor.rewarm(1);
    }
    gamepads.poll();
    // Measure only steady gameplay-like screens (not menus, cards, hidden tabs or the rotate prompt).
    governor.frame(rawDt, (mode === 'play' || mode === 'title') && !card && !document.hidden && !rotateCovering());

    // Portrait rotate prompt covering a live game: pause it (resume is the player's call).
    if (mode === 'play' && rotateCovering() && !botDriving() && !gallery) setMode('pause');
    const paused = mode === 'pause' || mode === 'boot';
    if (card && !paused) {
      card.t += dt;
      if (card.t >= card.autoDismiss) closeCard();
    }
    const held = !!card && !paused;
    let scale = 1;
    if (paused || held) {
      scale = 0;
    } else if (hitstop > 0) {
      hitstop = Math.max(0, hitstop - dt);
      scale = 0.15;
    } else {
      acc += dt;
      let steps = 0;
      while (acc >= SIM_DT && steps < MAX_STEPS_PER_FRAME) {
        stepOnce();
        acc -= SIM_DT;
        steps++;
        // Freeze right away (hit-stop or card); keep < 1 step of leftover so alpha stays continuous.
        if (hitstop > 0 || card) {
          acc = Math.min(acc, SIM_DT * 0.999);
          break;
        }
      }
      if (steps >= MAX_STEPS_PER_FRAME) acc = Math.min(acc, SIM_DT * 0.999);
    }
    time.timeScale = scale;
    time.worldDt = dt * scale;
    time.world += time.worldDt;
    time.hitstop = hitstop > 0;
    time.paused = paused;
    time.held = held;
    time.alpha = Math.min(1, Math.max(0, acc / SIM_DT));

    if (mode === 'title') {
      attractT += dt;
      const s = game.state;
      if ((s.phase === 'over' && s.phaseT > 2) || attractT > 90) {
        attractLoops++;
        game.newGame(1, (seed + attractLoops) >>> 0);
        attractT = 0;
        flushEvents();
      }
    }

    audio.update(dt);
    touch?.update(dt);
    const state = source.state;
    for (const m of modules) {
      if (m.dead) continue;
      try {
        m.mod.update(dt, state);
      } catch (err) {
        m.dead = true;
        console.error(`[render:${m.name}] update threw; module disabled`, err);
      }
    }

    if (rawDt > 0) fps += (1 / Math.max(rawDt, 1e-3) - fps) * 0.05;
    if (fpsEl && time.frame % 15 === 0) fpsEl.textContent = `${fps.toFixed(0)} fps`;
    hooks.ready = true;
  }

  // ---------------------------------------------------------------- debug hooks

  const hooks: DebugHooks = {
    ready: false,
    get state() {
      return source.state;
    },
    get mode() {
      return mode;
    },
    app: appView,
    get fps() {
      return fps;
    },
    get frame() {
      return time.frame;
    },
    get now() {
      return time.now;
    },
    events: eventLog,
    eventCounts,
    game,
    start: (round?: number) => startPlay(round ?? startRound),
    title: () => enterTitle(),
    pause: () => commands.pause(),
    resume: () => commands.resume(),
    advance(seconds: number): number {
      const n = Math.round(seconds / SIM_DT);
      for (let i = 0; i < n; i++) stepOnce();
      return n;
    },
    get card() {
      return card;
    },
    dismissCard: () => closeCard(),
    sample(type: SimEventType): void {
      if (!gallery) return;
      gallery.emitSample(type);
      flushEvents();
    },
  };
  window.__game = hooks;

  // ---------------------------------------------------------------- start

  if (gallery) {
    setMode('play');
  } else if (params.round !== null || params.autoplay || params.scenario) {
    startPlay();
  } else {
    enterTitle();
  }
  if (params.quality) appEvents.emit({ type: 'quality', level: params.quality });
  report(1);
  scene.app.ticker.add((tk) => {
    frame(tk.deltaMS / 1000);
    if (!ticking) {
      // After the first rendered frame (hooks ready, loader can fade): honour the rotate prompt.
      ticking = true;
      applyCover();
    }
  });
}
