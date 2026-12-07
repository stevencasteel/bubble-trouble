/**
 * src/audio/index.ts — sound effects and music on the Web Audio API.
 * Listens to sim events and app events; never touches sim state.
 *
 * Owner: audio agent (everything under src/audio/, tools/gen_audio.*,
 * public/assets/audio/).
 *
 * API (used by src/app — keep these signatures):
 *   createAudio(opts: AudioOptions): AudioManager
 *   audio.init(): Promise<void>     call from a user gesture (keydown / pointerdown);
 *                                   creates/resumes the AudioContext (safe to call repeatedly)
 *   audio.play(name, opts?)         one-shot sound (no-op until ready or when muted)
 *   audio.music(track | null)       force a loop ('title', 'shallows', 'reef', 'wreck',
 *                                   'abyss'), null = silence, 'auto' = back to automatic
 *   audio.setMuted(muted) / audio.muted
 *   audio.update(dt)                called once per frame by the app
 *
 * Behaviour:
 * - Assets: public/assets/audio/manifest.json + MP3s from `npm run gen:audio`
 *   (tools/gen_audio.mjs). Bytes are fetched and pre-decoded at boot with an
 *   OfflineAudioContext, so the first gesture has sound immediately.
 * - Music is automatic: title loop on the title screen; in a game the biome
 *   loop runs through the whole round, muffled (low-pass, lower) during the
 *   intro, the round clear and while Clawd is dying, opening up at GO. Each
 *   biome resumes where it was left (4-bar phrase), so rounds do not all
 *   start from bar 1. Hurry = +1 semitone tempo and a locked intensity
 *   layer; muffled under pause and the first-encounter card; ducked under
 *   jingles; a short dip on big hit-stops.
 * - Memory: only the loops about to be needed are decoded (engine prepare /
 *   retain): the current and next biome, the title when it can come next.
 * - Attract-mode (demo) gameplay on the title screen is silent under the
 *   title music, as in the prototype.
 * - Every sim event with an audible meaning has a sound (see the handlers
 *   below); 'impact' picks the stop sound (wall thud vs bubble knock),
 *   'hitstop' dips the music for the freeze frame, 'multiplierReset' plays a
 *   deflate after the death sound, chain stingers rise with the chain and
 *   choke each other. Silent by design: 'points' / 'callout' (the squish,
 *   pickup and jingle sounds already voice them), 'shake', 'flash',
 *   'livesChanged', 'extraLetter', 'invincible', 'bouncy' (their pickup /
 *   inflate / extraLife events carry the sound).
 * - Unlock: the app calls init() on its first gesture; audio also retries on
 *   every later pointer/key gesture while the context is suspended (a
 *   context created from a gamepad press or Escape starts suspended).
 *   `blocked` tells the app when a "tap for sound" hint is needed.
 * - Polled in update(): lit-fuse crackle, invincibility running-out warning,
 *   music track/hurry/muffle.
 * - Loops are seamless: see engine.ts (loop points + decoded seam blend).
 */

import type { AppEvent, AppMode, AppView } from '../app/types';
import { FIELD_W, biomeForRound } from '../sim/constants';
import type { Emitter, SimEvent } from '../sim/events';
import type { GameState, Vec2 } from '../sim/types';
import { AudioEngine } from './engine';
import { AMBIENCE_LEVEL, MUSIC_LEVEL } from './mix';

/** Every sound in the generated set (see tools/gen_audio.mjs and ./mix.ts). */
export const SOUND_NAMES = [
  'push', 'pop', 'stop', 'boing', 'squish', 'splat', 'egg', 'hatch', 'hatch_warn',
  'windup', 'nibble', 'trap_charge', 'trap_fire', 'trapped', 'capture', 'boom', 'boom_big',
  'fuse', 'fuse_light', 'death', 'crushed', 'letter', 'powerup', 'jewel', 'jewel_bonus',
  'round_start', 'round_clear', 'tick', 'coin', 'hurry', 'beep', 'wall', 'select',
  'game_over', 'extra_life', 'whiff', 'clunk', 'air', 'multiplier', 'go',
  'bump', 'wriggle', 'respawn', 'relocate', 'fizz', 'inflate', 'stun', 'pant', 'crackle', 'zap', 'surprise',
  'new_best', 'best_sting', 'jackpot', 'encounter', 'chain2', 'chain3', 'chain4', 'chain5', 'chain6',
  'ui_move', 'ui_confirm', 'ui_back', 'ui_toggle', 'pause', 'resume',
  'knock', 'power_end', 'card_close', 'mult_lost',
] as const;
export type SoundName = (typeof SOUND_NAMES)[number] | (string & {});

export type MusicTrack = 'title' | 'shallows' | 'reef' | 'wreck' | 'abyss' | 'auto' | (string & {});

export interface PlayOptions {
  /** Linear gain multiplier, default 1. */
  volume?: number;
  /** Playback rate, default 1. */
  pitch?: number;
  /** Stereo pan -1..1 (use arena x / FIELD_W * 2 - 1). */
  pan?: number;
}

export interface AudioOptions {
  events: Emitter<SimEvent>;
  appEvents: Emitter<AppEvent>;
  muted: boolean;
  /**
   * Live sim state (read-only) for continuous sounds polled in update(dt):
   * fuse crackle while any `bubbles[i].fuse >= 0` (every 0.22 s as in the
   * prototype), music by `hurry` / `biome` / `phase`.
   */
  getState(): Readonly<GameState>;
  /** App view (mode, card, muted…) for ducking under menus and the intro card. */
  getApp(): Readonly<AppView>;
}

export interface AudioManager {
  init(): Promise<void>;
  readonly ready: boolean;
  play(name: SoundName, opts?: PlayOptions): void;
  music(track: MusicTrack | null): void;
  setMuted(muted: boolean): void;
  readonly muted: boolean;
  update(dt: number): void;
  /**
   * Sound is on but the browser has not let it start yet (no gesture so far,
   * or the context was created by a gamepad press / Escape, which are not
   * user activation). Optional hint for the app: show "click or tap for
   * sound" while true.
   */
  readonly blocked?: boolean;
}

/** Debug surface (window.__audio) for Playwright checks. */
export interface AudioDebug {
  readonly ready: boolean;
  readonly state: string;
  readonly track: string | null;
  /** Music speed, hurry layer on, muffle cutoff (Hz), state level, live one-shot voices. */
  readonly music: { rate: number; layer: boolean; cutoff: number; level: number; voices: number; pos: number; saved: Record<string, number>; decoded: string[]; duck: number; sfxBus: number };
  /** See AudioManager.blocked. */
  readonly blocked: boolean;
  readonly counts: Record<string, number>;
  readonly errors: string[];
  play(name: string): void;
  /** Start (true) or read the output meter: peak and clipped-sample count since enabled. */
  meter(on?: boolean): { peak: number; peakDb: number; clips: number; frames: number };
  /** Test hook: force the hurry music on/off (null = follow the sim). */
  forceHurry(on: boolean | null): void;
}

const FUSE_EVERY = 0.22;
const PENTA = [0, 2, 4, 7, 9];
const semis = (n: number) => 2 ** (n / 12);

export function createAudio(opts: AudioOptions): AudioManager {
  const eng = new AudioEngine(opts.muted);
  let forced: string | null | undefined; // undefined = automatic
  let fuseT = 0;
  let fuseIdx = 0;
  /** Staggers several same-step events of one kind (Bouncy inflations). */
  const burst = new Map<string, number>();
  let mode: AppMode = 'boot';
  /** bubbleId → the stop that follows this impact hit a wall (true) or a bubble (false). */
  const impactWall = new Map<number, boolean>();
  /** Invincibility warning: last half-second bucket that played. */
  let invBucket = 0;
  /**
   * startPlay() flushes the new game's 'roundIntro' before it switches the
   * mode to 'play' (still 'title' then, where gameplay is silent), so the
   * start jingle is voiced by the mode change instead.
   */
  let introPending = false;
  /** A sourceReset arrived while paused: the next play mode is a restart. */
  let restarting = false;
  let hurryOverride: boolean | null = null;

  const pan = (p?: Vec2) => (p ? Math.max(-1, Math.min(1, (p.x / FIELD_W) * 2 - 1)) * 0.6 : 0);

  /** Gameplay sounds are silent during the attract demo and before boot. */
  function gameplayAudible(): boolean {
    const app = opts.getApp();
    if (app.mode === 'boot') return false;
    if (app.mode === 'title') return false;
    const st = opts.getState();
    // enterTitle() builds the demo game while still in 'over'/'pause'
    if (st.demo && app.mode !== 'play') return false;
    return true;
  }

  function sfx(name: string, o: { volume?: number; pitch?: number; pos?: Vec2; delay?: number; exact?: boolean } = {}): void {
    if (!gameplayAudible()) return;
    eng.play(name, { volume: o.volume, pitch: o.pitch, pan: pan(o.pos), delay: o.delay, exact: o.exact });
  }

  function staggered(key: string, step: number): number {
    const n = burst.get(key) ?? 0;
    burst.set(key, n + 1);
    return n * step;
  }

  // -------------------------------------------------------------- sim events
  const ev = opts.events;
  ev.on('launch', (e) => sfx('push', { pos: e.pos, volume: e.byPlayer ? 1 : 0.55, pitch: e.byPlayer ? 1 : 0.9 }));
  ev.on('bounce', (e) => impactWall.delete(e.bubbleId));
  ev.on('bounce', (e) => sfx('boing', { pos: e.pos, pitch: (e.kind === 'purple' ? 1.12 : 1) + 0.06 * e.bouncesLeft }));
  ev.on('impact', (e) => impactWall.set(e.bubbleId, e.wall));
  ev.on('stop', (e) => {
    const wall = impactWall.get(e.bubbleId) ?? true;
    impactWall.delete(e.bubbleId);
    // wall: deep thud; another bubble: hollow knock
    if (wall) sfx('stop', { pos: e.pos });
    else sfx('knock', { pos: e.pos });
  });
  ev.on('pop', (e) => {
    const delay = e.delay ?? 0;
    switch (e.cause) {
      case 'clear':
        sfx('pop', { pos: e.pos, volume: 0.45, pitch: 0.95 + Math.random() * 0.4, delay });
        break;
      case 'hurry':
        sfx('pop', { pos: e.pos, volume: 0.6, pitch: 0.75, delay });
        break;
      case 'blast':
        sfx('pop', { pos: e.pos, volume: 0.5, pitch: 0.85, delay });
        break;
      case 'respawn':
        break; // 'bubbleRelocated' covers it
      default:
        sfx('pop', { pos: e.pos, volume: e.byPlayer ? 1 : 0.75, delay });
    }
  });
  ev.on('bubbleKindChanged', (e) => sfx('fizz', { pos: e.pos, delay: staggered('fizz', 0.03) }));
  ev.on('bubbleRelocated', (e) => sfx('relocate', { pos: e.to }));
  ev.on('enemyRelocated', (e) => sfx('relocate', { pos: e.to, pitch: 0.85 }));
  ev.on('clunk', (e) => sfx('clunk', { pos: e.pos }));
  ev.on('whiff', (e) => sfx('whiff', { pos: e.pos }));
  ev.on('inflate', (e) => sfx('inflate', { pos: e.pos, delay: staggered('inflate', 0.07) }));
  ev.on('fuseLit', (e) => {
    sfx('fuse_light', { pos: e.pos, volume: e.chained ? 0.6 : 1, pitch: e.chained ? 1.2 : 1 });
    fuseT = Math.min(fuseT, 0.1);
  });
  ev.on('explode', (e) => impactWall.delete(e.bubbleId));
  ev.on('explode', (e) => sfx(e.radius >= 2 ? 'boom_big' : 'boom', { pos: e.pos }));
  // eggs and fish
  ev.on('hatchWarn', (e) => sfx('hatch_warn', { pos: e.pos }));
  ev.on('eggCracked', (e) => sfx('egg', { pos: e.pos }));
  ev.on('hatch', (e) => {
    sfx('hatch', { pos: e.pos });
    if (e.surprise) sfx('surprise', { pos: e.pos, delay: 0.05 });
  });
  ev.on('firstEncounter', (e) => {
    // With cards on, the app opens the card and the 'card' app event plays the stinger.
    if (!opts.getApp().params.cards) sfx('encounter', { pos: e.pos, volume: 0.6 });
  });
  ev.on('squish', (e) => {
    sfx('squish', { pos: e.pos, pitch: Math.min(2, 1 + 0.14 * (e.chain - 1)), exact: e.chain > 1 });
    if (e.chain >= 2) sfx(`chain${Math.min(6, e.chain)}`, { exact: true });
  });
  ev.on('splat', (e) => {
    if (e.kind !== 'clawd') sfx('splat', { pos: e.pos });
  });
  ev.on('enemyKilled', (e) => {
    switch (e.cause) {
      case 'blast':
        sfx('splat', { pos: e.pos, pitch: 1 + 0.08 * (e.chain - 1), exact: e.chain > 1 });
        if (e.chain >= 2) sfx(`chain${Math.min(6, e.chain)}`, { exact: true });
        break;
      case 'inflate':
        // Bouncy multi-kill: rises with the chain like a squish chain
        sfx('squish', { pos: e.pos, pitch: Math.min(2, 1 + 0.1 * (e.chain - 1)), exact: e.chain > 1 });
        if (e.chain >= 2) sfx(`chain${Math.min(6, e.chain)}`, { exact: true });
        break;
      case 'frozen':
        sfx('pop', { pos: e.pos, pitch: 0.8 });
        sfx('coin', { pos: e.pos, volume: 0.8 });
        break;
      default:
        sfx('squish', { pos: e.pos });
    }
  });
  ev.on('windup', (e) => {
    if (e.kind === 'voltz') sfx(e.push ? 'crackle' : 'zap', { pos: e.pos });
    else if (e.kind === 'gnasher') sfx(e.push ? 'windup' : 'nibble', { pos: e.pos });
    else if (e.push) sfx('windup', { pos: e.pos, pitch: e.kind === 'whirl' ? 1.5 : 1, volume: e.kind === 'whirl' ? 0.7 : 1 });
  });
  ev.on('trapCharge', (e) => sfx('trap_charge', { pos: e.pos }));
  ev.on('trapFire', (e) => sfx('trap_fire', { pos: e.pos }));
  ev.on('trapPop', (e) => sfx('pop', { pos: e.pos, pitch: 1.4, volume: 0.55 }));
  ev.on('enemyTrapped', (e) => sfx('capture', { pos: e.pos, pitch: 1.25, volume: 0.7 }));
  ev.on('enemyRest', (e) => sfx('pant', { pos: e.pos }));
  ev.on('stun', (e) => sfx('stun', { pos: e.pos, delay: staggered('stun', 0.05) }));
  ev.on('capture', (e) => sfx('capture', { pos: e.origin }));
  ev.on('release', (e) => sfx('pop', { pos: e.pos, pitch: 0.8, volume: 0.7 }));
  // Clawd
  ev.on('wallThump', (e) => sfx('wall', { pos: e.pos }));
  ev.on('playerBlocked', (e) => sfx('bump', { pos: e.pos }));
  ev.on('playerTrapped', (e) => sfx('trapped', { pos: e.pos }));
  ev.on('playerWriggle', (e) => sfx('wriggle', { pos: e.pos }));
  ev.on('playerFreed', (e) => {
    sfx('pop', { pos: e.pos, pitch: 0.85 });
    sfx('wriggle', { pos: e.pos, pitch: 1.4, delay: 0.04 });
  });
  ev.on('playerCrushed', (e) => sfx('crushed', { pos: e.pos }));
  ev.on('playerDied', (e) => sfx('death', { pos: e.pos, delay: e.cause === 'crush' ? 0.12 : 0 }));
  // the multiplier is lost with the life: a soft deflate once the death sound is over
  ev.on('multiplierReset', () => sfx('mult_lost', { delay: 0.9 }));
  ev.on('respawn', (e) => sfx('respawn', { pos: e.pos }));
  // pickups and bonuses
  ev.on('airSpawn', (e) => sfx('air', { pos: e.pos }));
  ev.on('pickup', (e) => {
    switch (e.prize) {
      case 'letter':
        sfx('letter', { pos: e.pos, pitch: semis(PENTA[Math.max(0, Math.min(4, e.letter))]), exact: true });
        break;
      case 'invincible':
        sfx('powerup', { pos: e.pos });
        break;
      case 'bouncy':
        sfx('powerup', { pos: e.pos, pitch: 1.2, exact: true });
        break;
      case 'capture':
        sfx('powerup', { pos: e.pos, pitch: 0.9, volume: 0.7, exact: true });
        break;
      default:
        sfx('coin', { pos: e.pos });
    }
  });
  ev.on('extraLife', () => sfx('extra_life'));
  ev.on('jewelTouch', (e) => sfx('jewel', { pos: e.pos }));
  ev.on('jewelsComplete', (e) => sfx('jewel_bonus', { pos: e.pos }));
  // scoring
  ev.on('multiplierUp', (e) => sfx('multiplier', { pitch: semis(Math.min(4, e.mult - 2) * 2), exact: true }));
  ev.on('bonusLow', () => sfx('beep'));
  ev.on('hurryStart', () => sfx('hurry'));
  // round flow
  ev.on('roundIntro', () => {
    if (gameplayAudible()) {
      introPending = false;
      sfx('round_start');
    } else {
      introPending = !opts.getState().demo;
    }
  });
  ev.on('roundGo', () => sfx('go'));
  ev.on('roundClear', () => sfx('round_clear'));
  // big hit-stops (death, big blasts): a crisp dip of the music so the freeze
  // frame lands as a beat of near-silence; the many small squish hit-stops
  // leave the music alone (no pumping in busy play)
  ev.on('hitstop', (e) => {
    if (e.seconds >= 0.1 && gameplayAudible()) eng.dip(6, e.seconds);
  });
  ev.on('tallyTick', (e) => sfx('tick', { pitch: 1 + e.progress * 0.6, exact: true }));
  ev.on('tallyDone', (e) => {
    if (e.big) sfx('jackpot');
    else if (e.total > 0) sfx('coin');
  });
  ev.on('gameOver', (e) => {
    sfx('game_over');
    if (e.newHi) sfx('new_best', { delay: 1.7 });
  });
  ev.on('newHiScore', () => sfx('best_sting'));

  // -------------------------------------------------------------- app events
  opts.appEvents.on('mode', (e) => {
    mode = e.mode;
    if (e.mode === 'play' && (e.prev === 'title' || e.prev === 'over' || e.prev === 'pause')) {
      if (e.prev === 'pause' && !restarting) eng.play('resume');
      else if (restarting) eng.play('select');
      else eng.play('ui_confirm');
      restarting = false;
      if (introPending && opts.getState().phase === 'intro') eng.play('round_start', { delay: 0.05 });
      introPending = false;
    } else if (e.mode === 'pause') {
      eng.play('pause');
    } else if (e.mode === 'title' && (e.prev === 'over' || e.prev === 'pause')) {
      eng.stopAll(0.1);
      eng.play('ui_back');
    }
  });
  opts.appEvents.on('card', (e) => {
    eng.play(e.kind ? 'encounter' : 'card_close');
  });
  opts.appEvents.on('mute', (e) => {
    if (!e.muted) eng.play('ui_toggle');
  });
  opts.appEvents.on('sourceReset', () => {
    fuseT = 0;
    invBucket = 0;
    impactWall.clear();
    const m = opts.getApp().mode;
    restarting = m === 'pause';
    // a new game cuts whatever the old one was still playing (death sting, tally…)
    if (m === 'pause' || m === 'over') eng.stopAll(0.06);
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => (document.hidden ? eng.suspend() : eng.resume()));
    // Retry the unlock on every real gesture while the context is stuck
    // suspended (created from a gamepad press or Escape, or iOS interrupted).
    const retry = (e: Event) => {
      if (e instanceof KeyboardEvent && (e.key === 'Escape' || e.metaKey || e.ctrlKey || e.altKey)) return;
      if (eng.ctx && eng.ctx.state !== 'running' && !eng.muted && !document.hidden) eng.unlock();
    };
    for (const type of ['pointerdown', 'pointerup', 'keydown', 'touchend'] as const) document.addEventListener(type, retry, { capture: true, passive: true });
  }

  // -------------------------------------------------------------- per frame

  /** Sim phases in which the biome loop runs (muffled outside 'play'). */
  const MUSIC_PHASES = new Set(['intro', 'play', 'dying', 'clear']);

  function desiredTrack(app: Readonly<AppView>, st: Readonly<GameState>): string | null {
    if (forced !== undefined) return forced;
    switch (app.mode) {
      case 'title':
        return 'title';
      case 'play':
      case 'pause':
        if (app.gallery) return st.biome;
        return MUSIC_PHASES.has(st.phase) ? st.biome : null;
      default:
        return null;
    }
  }

  /** Loops that should be decoded now: the wanted one and what can come next. */
  function upcoming(app: Readonly<AppView>, st: Readonly<GameState>, want: string | null): string[] {
    const out: string[] = [];
    const add = (t: string | null | undefined) => {
      if (!t || out.includes(t)) return;
      out.push(t);
      if (t !== 'title') out.push(`hurry_${t}`);
    };
    add(want);
    const startBiome = biomeForRound(app.params.round ?? 1);
    switch (app.mode) {
      case 'boot':
      case 'title':
        add('title');
        add(startBiome);
        break;
      case 'play':
        add(st.biome);
        if (st.phase === 'clear') add(biomeForRound(st.round + 1));
        break;
      case 'pause':
        // (the title loop is decoded on quit: its 1.2 s fade-in hides the wait)
        add(st.biome);
        break;
      case 'over':
        add('title');
        add(startBiome);
        break;
    }
    return out;
  }
  let prepT = 0;

  const mgr: AudioManager = {
    async init() {
      eng.unlock();
    },
    get ready() {
      return eng.running && eng.has('push');
    },
    play(name, o) {
      eng.play(name, { volume: o?.volume, pitch: o?.pitch, pan: o?.pan });
    },
    music(track) {
      forced = track === 'auto' ? undefined : track;
    },
    setMuted(m) {
      eng.setMuted(m);
    },
    get muted() {
      return eng.muted;
    },
    get blocked() {
      return eng.blocked;
    },
    update(dt) {
      burst.clear();
      const app = opts.getApp();
      const st = opts.getState();
      // decode what is about to be needed, drop what is not (also before the first gesture)
      prepT -= dt;
      if (prepT <= 0) {
        prepT = 0.25;
        const want0 = desiredTrack(app, st);
        const next = upcoming(app, st, want0);
        eng.prepare(next);
        // (every tick, not only on change: boot pre-decodes land after the first call)
        eng.retain(new Set(next));
      }
      if (!eng.ctx || !eng.running) return;
      eng.sampleMeter();
      mode = app.mode;

      // music selection (crossfades; waits for decoding)
      const want = desiredTrack(app, st);
      if (eng.track !== want) {
        const fadeOut = app.mode === 'over' ? 0.6 : st.phase === 'intro' ? 0.7 : 0.9;
        const fadeIn = want === 'title' ? 1.2 : st.phase === 'intro' ? 0.6 : 0.05;
        eng.music(want, fadeIn, fadeOut);
      }
      const inGame = app.mode === 'play' || app.mode === 'pause';
      eng.setHurry(hurryOverride ?? (inGame && st.hurry && (st.phase === 'play' || st.phase === 'dying')));

      // muffle + level by situation
      let cutoff = 20000;
      let level = 1;
      if (app.mode === 'pause') {
        cutoff = 650;
        level = 0.7;
      } else if (app.card) {
        cutoff = 900;
        level = 0.55;
      } else if (inGame && !app.gallery && st.phase === 'intro') {
        // under the round-start jingle; GO opens the filter
        cutoff = 800;
        level = 0.6;
      } else if (inGame && !app.gallery && st.phase === 'clear') {
        // a soft bed under the clear jingle and the bonus tally
        cutoff = 650;
        level = 0.55;
      } else if (inGame && st.phase === 'dying') {
        cutoff = 1300;
        level = 0.75;
      }
      eng.shape(cutoff, level);
      eng.pauseFx(app.mode === 'pause');
      eng.setMusicLevel(MUSIC_LEVEL);
      eng.ambience(inGame || app.mode === 'over', AMBIENCE_LEVEL);

      // lit-fuse crackle (prototype: every 0.22 s while any fuse burns)
      const live = app.mode === 'play' && !app.card && (st.phase === 'play' || st.phase === 'dying');
      if (live) {
        let lit = 0;
        for (const b of st.bubbles) if (b.fuse >= 0) lit++;
        if (lit > 0) {
          fuseT -= dt;
          if (fuseT <= 0) {
            fuseT += FUSE_EVERY;
            if (fuseT < 0) fuseT = FUSE_EVERY;
            let k = fuseIdx++ % lit;
            for (const b of st.bubbles) {
              if (b.fuse < 0) continue;
              if (k-- === 0) {
                const urgency = b.fuseTotal > 0 ? 1 - b.fuse / b.fuseTotal : 0;
                sfx('fuse', { pos: b.pos, pitch: 0.95 + urgency * 0.35 });
                break;
              }
            }
          }
        } else {
          fuseT = 0;
        }
        // Invincible power-up running out: a glassy warning every half second for the last 2 s
        const inv = st.player.invincible;
        const bucket = inv > 0 && inv <= 2 ? Math.ceil(inv / 0.5) : 0;
        if (bucket > 0 && bucket !== invBucket) sfx('power_end', { pos: st.player.pos, pitch: 1 + (4 - bucket) * 0.06, exact: true });
        invBucket = bucket;
      }
    },
  };

  const dbg: AudioDebug = {
    get ready() {
      return mgr.ready;
    },
    get state() {
      return eng.ctx?.state ?? 'none';
    },
    get track() {
      return eng.track;
    },
    get music() {
      return eng.musicInfo;
    },
    get blocked() {
      return eng.blocked;
    },
    counts: eng.counts,
    errors: eng.errors,
    play: (n) => eng.play(n),
    meter: (on) => eng.meter(on),
    forceHurry: (on) => {
      hurryOverride = on;
    },
  };
  if (typeof window !== 'undefined') (window as unknown as { __audio?: AudioDebug }).__audio = dbg;

  return mgr;
}
