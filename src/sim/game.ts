/**
 * src/sim/game.ts — the deterministic game simulation: a port of
 * godot/scripts/game.gd + enemy.gd + clawd.gd + mover.gd + projectile.gd +
 * air_bubble.gd (+ the state parts of bubble.gd), with every fix and design
 * change from DESIGN.md. No DOM, no Pixi, no audio, no Math.random.
 *
 * Owner: sim agent.
 *
 * PUBLIC API (used by app, render, tests — keep these signatures):
 *   new Game(seed: number, options?: GameOptions)
 *   game.newGame(round = 1, seed?)     reset score/lives, RESEED the gameplay RNG
 *                                      (from `seed` or the constructor seed) and start a round
 *   game.startRound(n)                 (re)build round n, keeps score/lives
 *   game.step(dt, input)               advance by exactly dt (the app always passes SIM_DT)
 *   game.state: GameState              live state object (read-only for callers)
 *   game.events: EventQueue<SimEvent>  events produced by the last step(s)
 *   game.drainEvents(): SimEvent[]     empty the queue (app re-emits on the bus)
 *   game.setupScenario(name)           staged test set-ups: 'chain' | 'bounce' | 'boom'
 *   game.setDemo(on)                   attract mode: Clawd can't die, no first-encounter flags/events
 *   game.setSeen(flags)                first-encounter flags loaded from the save (persist across games)
 *
 * Changes from the prototype (DESIGN.md "Gameplay changes"):
 * 1 Jewels: touching jewels glow (`joined`) but stay pushable; the whole set
 *   locks only when every jewel is connected (bonus awarded).
 * 2 Hit-stop: input edges are latched by the app (InputLatch); here a press
 *   consumed while moving is buffered (PLAYER_INPUT_BUFFER / ACTION_BUFFER)
 *   and applied at the next cell centre, never dropped.
 * 3 Respawn: jewels/eggs on or around the start cell move to a free
 *   non-border cell ('bubbleRelocated') before Clawd respawns.
 * 4 Bonus tally: integer chunks every TALLY_TICK of SIM time (frame-rate
 *   independent), the readout counts down to exactly 0.
 * 5 Dynamite AI: lit (and about-to-chain / in-flight) dynamite is impassable
 *   for the fish, they flee its blast cells, never wind up on it, and never
 *   push bouncy or dynamite bubbles into short dead ends that rebound on them.
 * 6 Crush: lane-aligned capsule (CRUSH_REACH/BACK/HALF_WIDTH) plus a final
 *   check when a bubble stops (anything left in the stop cell is crushed, an
 *   immune Clawd is nudged out), so nothing ever overlaps a stationary bubble.
 * 7 Rate-based emission: the sim emits no per-tick cosmetic events.
 * + Frozen fish (captured/stunned/trapped) touched by Clawd: FROZEN_FISH_POINTS × mult.
 * + Bouncy power-up inflates 4–5 NEW blue/purple bubbles in empty cells ≥ 2
 *   from Clawd, crushing fish standing there.
 * + First-encounter events, callouts for multi-squishes / big cash-outs,
 *   bucket-queue distance field (field.ts).
 */

import {
  AIR_EVERY_MAX,
  AIR_EVERY_MIN,
  AIR_FIRST_MAX,
  AIR_FIRST_MIN,
  AIR_POINT_VALUES,
  AIR_RISE_SPEED,
  AIR_SWAY_FREQ,
  AIR_SWAY_PX,
  ATTACH_OFFSET,
  ATTACH_SPACING,
  BONUS_BEEP_BELOW,
  BONUS_DRAIN,
  BOUNCES,
  BOUNCY_COUNT_MAX,
  BOUNCY_COUNT_MIN,
  BOUNCY_MIN_DIST,
  BUBBLE_HIT_AIR,
  BUBBLE_HIT_TRAP,
  BUBBLE_SPEED,
  CAPTURE_TIME,
  CELL,
  CHAIN_FUSE,
  CLEAR_POP_SPREAD,
  CLEAR_POP_START,
  CLEAR_TALLY_START,
  CLEAR_TIME,
  CRUSH_BACK,
  CRUSH_HALF_WIDTH,
  CRUSH_REACH,
  DEATH_TIME,
  EGG_CRACK_SCHEDULED,
  EGG_POINTS,
  EGG_REVEAL,
  EGG_REVEAL_DECAY,
  ENEMY_INFO,
  ENEMY_PARAMS,
  ENEMY_TRAP_TIME,
  EXTRA_LETTERS,
  EXTRA_LIFE_POINTS,
  FIELD_RECOMPUTE,
  FROZEN_FISH_POINTS,
  FUSE_TIME,
  GAME_OVER_INPUT_DELAY,
  H,
  HATCH_FIRST_WAIT,
  HATCH_GROW,
  HATCH_LETHAL_AFTER,
  HATCH_REFILL_WAIT,
  HATCH_RETRY_WAIT,
  HATCH_SHAKE,
  HATCH_WAIT_STEP,
  INTRO_TIME,
  INVINCIBLE_TIME,
  JEWEL_WALL_POINTS,
  MULT_BUMP_CHAIN,
  MULT_MAX,
  PICKUP_DIST,
  PLAYER_ACTION_BUFFER,
  PLAYER_ID,
  PLAYER_INPUT_BUFFER,
  PLAYER_SPEED,
  PLAYER_TRAP_TIME,
  PLAYER_WRIGGLE,
  POP_POINTS,
  RESPAWN_ENEMY_MIN_DIST,
  RESPAWN_INVULN,
  SPITZ_CHARGE_TIME,
  SPITZ_COOLDOWN_MAX,
  SPITZ_COOLDOWN_MIN,
  SPITZ_RANGE,
  SQUISH_BASE,
  SQUISH_EXTRA_FROM_CHAIN,
  SQUISH_EXTRA_POINTS,
  START_CELL,
  START_LIVES,
  STUN_TIME,
  SURPRISE_WHIRL_MAX_LEFT,
  TALLY_TICK,
  TOUCH_DIST,
  TRAP_HIT_ENEMY,
  TRAP_HIT_PLAYER,
  TRAP_SPAWN_OFFSET,
  TRAP_SPEED,
  W,
  WALL_THUMP_COOLDOWN,
  WHIRL_REST_EVERY_MAX,
  WHIRL_REST_EVERY_MIN,
  WHIRL_REST_SPEED,
  WHIRL_REST_TIME,
  jewelBonus,
} from './constants';
import { EventQueue, type CalloutTone, type KillCause, type PickupBy, type PopCause, type SimEvent, type TrapPopReason, type WallSide } from './events';
import { bfs, dialField, UNREACHABLE } from './field';
import { cheb, DIRS, idx, inBounds, isBorder, manhattan } from './grid';
import type { SimInput } from './input';
import { generateBoard, getRound } from './levels';
import { advance, here, place, reverse, startMove } from './mover';
import { Rng } from './rng';
import {
  byKind,
  makeAir,
  makeBubble,
  makeEggInfo,
  makeEmptyState,
  makeEnemy,
  makePlayer,
  makeProjectile,
  refreshCapture,
  refreshRoster,
  snapshotPrev,
} from './state';
import type {
  AirBubbleState,
  BoardCell,
  BubbleKind,
  BubbleState,
  Cell,
  Dir,
  EnemyKind,
  EnemyMode,
  EnemyState,
  GameState,
  MoverState,
  PlayerTargetAction,
  PrizeKind,
  ProjectileState,
  RoundConfig,
  Vec2,
} from './types';

export interface GameOptions {
  /** Attract-mode demo (title screen, ?autoplay=1): Clawd can die on screen but never loses a life (no game over); never sets `seen` or the hi-score. */
  demo?: boolean;
  /** Loaded high score (the app persists it). */
  hiScore?: number;
  /** Loaded first-encounter flags (the app persists them; see GameState.seen). */
  seen?: Partial<Record<EnemyKind, boolean>>;
}

/** Anything the app can drive and the renderer can read (Game or the gallery mock). */
export interface SimSource {
  readonly state: GameState;
  step(dt: number, input: SimInput): void;
  drainEvents(): SimEvent[];
}

export type ScenarioName = 'chain' | 'bounce' | 'boom';

/**
 * Exact layout for tests and tools (`game.stage(spec)`): replaces the board
 * and starts phase 'play' immediately. Eggs stay dormant unless `active` > 0;
 * no air bubble spawns unless `airT` is given.
 */
export interface StageSpec {
  cells?: BoardCell[];
  player?: Cell;
  facing?: Dir;
  enemies?: Array<{ kind: EnemyKind; cell: Cell; state?: EnemyMode; time?: number }>;
  airs?: Array<{ prize: PrizeKind; pos: Vec2; letter?: number; value?: number }>;
  /** Jewel set size (default: number of jewel cells). */
  jewels?: number;
  /** Max fish swimming at once (hatch scheduling); default 0 = eggs never hatch. */
  active?: number;
  round?: number;
  bonus?: number;
  mult?: number;
  score?: number;
  /** Seconds until the first air bubble (default: never). */
  airT?: number;
}

/** Per-fish AI memory that renderers do not need (enemy.gd fields). */
interface Brain {
  wanderT: number;
  actBubble: number;
  actDir: Dir;
  actPush: boolean;
  actTotal: number;
  trapCd: number;
  commit: number;
  pauseT: number;
  chaseClock: number;
  restEvery: number;
  /** Lowest distance-field value reached since the last dig (progress tracking). */
  bestField: number;
  /** Seconds chasing without getting closer: past STALL_DIG the fish digs through bubbles. */
  stall: number;
}

/**
 * A chasing fish that has not got closer to Clawd for this long starts
 * digging (fixes fish patrolling a closed bubble wall forever: the prototype's
 * dig cost made a sideways step always look slightly better).
 */
const STALL_DIG = 2.0;
/** Field-score penalty for swimming into a cell another fish occupies (keeps fish from stacking). */
const FISH_CROWD_COST = 2.2;

const N = W * H;
const INF = Number.POSITIVE_INFINITY;

/** Multi-squish callouts (original lines). Index = chain length. */
const SQUISH_CALLOUTS: Record<number, string> = {
  2: 'DOUBLE!',
  3: 'TRIPLE SQUISH!',
  4: 'FISH FRY!',
  5: 'FIN-TASTIC FIVE!',
  6: 'SEAFOOD PLATTER!',
};
const BLAST_CALLOUTS: Record<number, string> = {
  2: 'DOUBLE BOOM!',
  3: 'TRIPLE BOOM!',
  4: 'KABOOMERANG!',
};
/** A tally cash-out is "big" (fanfare + callout) from this many points (after the multiplier)… */
const BIG_CASHOUT_POINTS = 12000;
/** …or with at least this multiplier. */
const BIG_CASHOUT_MULT = 3;

const COLOR = {
  gold: 0xffd166,
  danger: 0xff5a47,
  trap: 0xb3f2ff,
  jewel: 0x7dffc6,
  power: 0xcc99ff,
  mult: 0xffbf4d,
  white: 0xffffff,
};

const v = (p: Vec2): Vec2 => ({ x: p.x, y: p.y });
const d2 = (d: Dir): Dir => ({ x: d.x, y: d.y });
const ctr = (c: Cell): Vec2 => ({ x: (c.x + 0.5) * CELL, y: (c.y + 0.5) * CELL });
const sameCell = (a: Cell, b: Cell) => a.x === b.x && a.y === b.y;
const sideOf = (d: Dir): WallSide => (d.x < 0 ? 'left' : d.x > 0 ? 'right' : d.y < 0 ? 'top' : 'bottom');

export class Game implements SimSource {
  readonly events = new EventQueue<SimEvent>();
  private s: GameState;
  /** Gameplay rolls. Reseeded by newGame(). */
  private rng: Rng;
  /** Cosmetic-only rolls (phase offsets). Never affects gameplay. */
  private cos: Rng;
  private readonly baseSeed: number;
  private nextId = PLAYER_ID + 1;
  private cfg: RoundConfig;

  // ---- world indexes
  private bubbleById = new Map<number, BubbleState>();
  private brains = new Map<number, Brain>();
  /** Moving bubbles reserve the cell they are in and the next one (game.gd reserve). */
  private reserve = new Int32Array(N);
  /** Hatch waits that could not be given to an egg yet (all eggs busy): retried. */
  private hatchRetries: number[] = [];

  // ---- AI fields
  private field = new Int32Array(N).fill(UNREACHABLE);
  private fieldT = 0;
  private fieldCost = new Int8Array(N);
  /** Seconds until each cell is hit by a blast (lit, chained or in-flight dynamite), INF if safe. */
  private blastAt = new Float64Array(N).fill(INF);
  private anyBlast = false;
  /** Steps from each cell to the nearest open cell outside every blast. */
  private escape = new Int32Array(N).fill(0);
  private passable = new Uint8Array(N);

  // ---- round state not exposed to renderers
  private bonusF = 0;
  private beepT = 0;
  private airT = 12;
  private wallCd = 0;
  private deadClock = -1;
  private clearPopped = false;
  private popAt = new Map<number, number>();
  private tallyT = 0;
  private tallyStarted = false;
  private airBaseX = new Map<number, number>();
  private startHi = 0;
  private hiAnnounced = false;

  // ---- Clawd input buffering (clawd.gd)
  private bufferedDir: Dir = { x: 0, y: 0 };
  private bufferT = 0;
  private actionT = 0;

  constructor(seed: number, options: GameOptions = {}) {
    this.baseSeed = seed >>> 0;
    this.rng = new Rng(this.baseSeed);
    this.cos = new Rng(this.baseSeed ^ 0x9e3779b9);
    this.s = makeEmptyState(this.baseSeed);
    this.s.demo = !!options.demo;
    this.s.hiScore = options.hiScore ?? 0;
    if (options.seen) this.setSeen(options.seen);
    this.cfg = getRound(1);
  }

  get state(): GameState {
    return this.s;
  }

  drainEvents(): SimEvent[] {
    return this.events.drain();
  }

  setDemo(on: boolean): void {
    this.s.demo = on;
  }

  /** Replace the first-encounter flags (missing kinds = false). */
  setSeen(flags: Partial<Record<EnemyKind, boolean>>): void {
    const next = byKind(false);
    for (const k of Object.keys(next) as EnemyKind[]) next[k] = !!flags[k];
    this.s.seen = next;
  }

  private emit(e: SimEvent): void {
    this.events.push(e);
  }

  private id(): number {
    return this.nextId++;
  }

  private callout(text: string, sub: string, tone: CalloutTone, color: number, duration: number, pos?: Vec2): void {
    this.emit(pos ? { type: 'callout', text, sub, tone, color, duration, pos: v(pos) } : { type: 'callout', text, sub, tone, color, duration });
  }

  // ================================================================ round setup

  newGame(round = 1, seed: number = this.baseSeed): void {
    const s = this.s;
    this.rng = new Rng(seed >>> 0);
    this.cos = new Rng((seed >>> 0) ^ 0x9e3779b9);
    s.seed = seed >>> 0;
    s.score = 0;
    s.lives = START_LIVES;
    s.mult = 1;
    s.extra = [false, false, false, false, false];
    s.time = 0;
    s.tick = 0;
    this.startHi = s.hiScore;
    this.hiAnnounced = false;
    this.startRound(round);
  }

  startRound(n: number): void {
    const s = this.s;
    this.cfg = getRound(n);
    const cfg = this.cfg;
    s.round = cfg.round;
    s.roundName = cfg.name;
    s.biome = cfg.biome;
    s.lap = cfg.lap;
    s.speedMult = cfg.speedMult;
    this.bonusF = cfg.bonus;
    s.bonus = Math.floor(cfg.bonus);
    s.bonusStart = s.bonus;
    s.hurry = false;
    s.tally = { active: false, left: 0, total: 0, mult: 1 };
    s.jewels = { total: cfg.jewels, links: [], done: false };
    s.bubbles.length = 0;
    s.enemies.length = 0;
    s.projectiles.length = 0;
    s.airs.length = 0;
    s.danger.length = 0;
    s.grid.fill(0);
    s.captureLeft = 0;
    s.captureTotal = 0;
    this.bubbleById.clear();
    this.brains.clear();
    this.reserve.fill(0);
    this.popAt.clear();
    this.airBaseX.clear();
    this.blastAt.fill(INF);
    this.anyBlast = false;

    const board = generateBoard(cfg, new Rng(cfg.seed));
    for (const bc of board.cells) {
      if (!inBounds(bc.cell) || s.grid[idx(bc.cell)]) continue;
      const b = makeBubble(this.id(), bc.kind, bc.cell, this.cos.next());
      if (bc.kind === 'egg') b.egg = makeEggInfo(bc.eggType ?? 'gnasher', bc.eggOrder ?? 0, EGG_REVEAL);
      const dx = bc.cell.x - board.start.x;
      const dy = bc.cell.y - board.start.y;
      b.spawnDelay = 0.15 + Math.hypot(dx, dy) * 0.045;
      b.inflated = true;
      this.addBubble(b);
    }
    const keepDistance = s.player.distance;
    s.player = makePlayer(board.start);
    s.player.distance = keepDistance;
    s.player.invuln = 0;
    this.bufferT = 0;
    this.actionT = 0;
    this.hatchRetries = [];
    const eggs = s.bubbles.filter((b) => b.egg).length;
    for (let i = 0; i < Math.min(cfg.active, eggs); i++) this.queueHatch(HATCH_FIRST_WAIT + i * HATCH_WAIT_STEP);
    this.airT = this.rng.range(AIR_FIRST_MIN, AIR_FIRST_MAX);
    this.wallCd = 0;
    this.beepT = 0;
    this.deadClock = -1;
    this.clearPopped = false;
    this.tallyT = 0;
    this.tallyStarted = false;
    s.timers.clear = 0;
    s.timers.death = 0;
    s.timers.gameOver = 0;
    this.refreshJewels(false);
    this.computeField();
    this.fieldT = FIELD_RECOMPUTE;
    refreshRoster(s);
    this.setPhase('intro');
    s.timers.intro = INTRO_TIME;
    this.emit({ type: 'roundIntro', round: cfg.round, name: cfg.name, biome: cfg.biome });
  }

  /** Staged set-ups for checking effects (?scenario=NAME); port of game.gd setup_scenario. */
  setupScenario(name: ScenarioName | string): void {
    const s = this.s;
    for (let x = 6; x < W; x++) this.removeBubbleAt({ x, y: 5 });
    for (const b of s.bubbles.filter((x) => x.egg)) this.removeBubble(b, false);
    this.hatchRetries = [];
    const lane = makeBubble(this.id(), name === 'bounce' ? 'purple' : 'white', { x: 8, y: 5 }, this.cos.next());
    this.addBubble(lane);
    for (const x of [10, 12, 13]) {
      const e = this.spawnEnemy('gnasher', { x, y: 5 }, false);
      this.setEnemyState(e, 'stunned', 6);
    }
    if (name === 'boom') {
      // The 5×5 footprint (x 8–12, y 6–10) stays clear of Clawd's start cell
      // and the row-5 lane, so a viewer standing still is never caught.
      this.removeBubbleAt({ x: 10, y: 8 });
      const d = makeBubble(this.id(), 'bigdyn', { x: 10, y: 8 }, this.cos.next());
      this.addBubble(d);
      d.fuse = FUSE_TIME;
      d.fuseTotal = FUSE_TIME;
      // A dozing fish inside the blast keeps the round going until the boom (and shows a blast kill).
      // It sits in a vault (every neighbour and every push spot behind them is a bubble), so no
      // shot can reach it before the fuse runs out.
      this.removeBubbleAt({ x: 11, y: 9 });
      for (const c of [{ x: 10, y: 9 }, { x: 12, y: 9 }, { x: 11, y: 8 }, { x: 11, y: 10 }, { x: 9, y: 9 }, { x: 13, y: 9 }, { x: 11, y: 7 }]) {
        if (!s.grid[idx(c)]) this.addBubble(makeBubble(this.id(), 'white', c, this.cos.next()));
      }
      const e = this.spawnEnemy('gnasher', { x: 11, y: 9 }, false);
      this.setEnemyState(e, 'stunned', 6);
    }
    s.player = makePlayer({ x: 7, y: 5 });
    s.player.facing = { x: 1, y: 0 };
    s.player.invuln = 0;
    this.refreshJewels(false);
    this.computeField();
    refreshRoster(s);
    this.updateDanger();
  }

  /** Replace the board with an exact layout and start playing (tests, tools). */
  stage(spec: StageSpec): void {
    const s = this.s;
    const round = spec.round ?? s.round ?? 1;
    this.startRound(round);
    this.drainEvents();
    for (const b of s.bubbles.slice()) this.removeBubble(b, false);
    this.drainEvents();
    const cells = spec.cells ?? [];
    let jewelCount = 0;
    for (const bc of cells) {
      if (!inBounds(bc.cell) || s.grid[idx(bc.cell)]) continue;
      const b = makeBubble(this.id(), bc.kind, bc.cell, this.cos.next());
      if (bc.kind === 'egg') b.egg = makeEggInfo(bc.eggType ?? 'gnasher', bc.eggOrder ?? 0, 0);
      if (bc.kind === 'jewel') jewelCount++;
      this.addBubble(b);
    }
    this.cfg = { ...this.cfg, active: spec.active ?? 0, jewels: spec.jewels ?? jewelCount };
    s.jewels = { total: this.cfg.jewels, links: [], done: false };
    this.hatchRetries = [];
    if (this.cfg.active > 0) {
      const eggs = s.bubbles.filter((b) => b.egg).length;
      for (let i = 0; i < Math.min(this.cfg.active, eggs); i++) this.queueHatch(HATCH_FIRST_WAIT + i * HATCH_WAIT_STEP);
    }
    s.player = makePlayer(spec.player ?? { x: START_CELL.x, y: START_CELL.y });
    if (spec.facing) s.player.facing = d2(spec.facing);
    s.player.invuln = 0;
    for (const en of spec.enemies ?? []) {
      const e = this.spawnEnemy(en.kind, en.cell, false);
      const st = en.state ?? 'chase';
      const timed = st === 'captured' ? CAPTURE_TIME : st === 'trapped' ? ENEMY_TRAP_TIME : st === 'stunned' ? STUN_TIME : st === 'hatching' ? HATCH_GROW : 0;
      this.setEnemyState(e, st, en.time ?? timed);
    }
    for (const a of spec.airs ?? []) {
      const air = makeAir(this.id(), a.prize, a.pos.x, a.letter ?? (a.prize === 'letter' ? 0 : -1), a.value ?? 0);
      air.pos.y = air.prevPos.y = a.pos.y;
      s.airs.push(air);
      this.airBaseX.set(air.id, a.pos.x);
    }
    if (spec.bonus !== undefined) {
      this.bonusF = spec.bonus;
      s.bonus = Math.ceil(spec.bonus);
      s.bonusStart = s.bonus;
    }
    if (spec.mult !== undefined) s.mult = spec.mult;
    if (spec.score !== undefined) s.score = spec.score;
    this.airT = spec.airT ?? INF;
    this.refreshJewels(false);
    this.computeField();
    refreshRoster(s);
    this.updateDanger();
    this.setPhase('play');
    s.timers.intro = 0;
  }

  // ================================================================ main step

  step(dt: number, input: SimInput): void {
    const s = this.s;
    snapshotPrev(s);
    s.time += dt;
    s.tick++;
    s.phaseT += dt;
    for (const b of s.bubbles) {
      b.age += dt;
      if (b.spawnDelay > 0) b.spawnDelay = Math.max(0, b.spawnDelay - dt);
      if (b.egg && b.egg.reveal > 0) b.egg.reveal = Math.max(0, b.egg.reveal - dt * EGG_REVEAL_DECAY);
    }
    switch (s.phase) {
      case 'intro':
        // Clawd is frozen during the intro (game.gd); input is ignored here
        // (the app keeps latched edges and delivers them at GO).
        s.timers.intro = Math.max(0, s.timers.intro - dt);
        s.player.push.t += dt;
        if (s.timers.intro <= 0) {
          this.setPhase('play');
          this.emit({ type: 'roundGo', round: s.round });
        }
        break;
      case 'play':
        this.playStep(dt, input);
        break;
      case 'dying':
        this.dyingStep(dt);
        break;
      case 'clear':
        this.clearStep(dt);
        break;
      case 'over':
        s.timers.gameOver = Math.max(0, s.timers.gameOver - dt);
        this.updateBubbles(dt);
        this.positionAttached();
        break;
      default:
        break;
    }
    this.updateDanger();
    refreshRoster(s);
    refreshCapture(s);
  }

  private setPhase(p: GameState['phase']): void {
    this.s.phase = p;
    this.s.phaseT = 0;
  }

  private playStep(dt: number, input: SimInput): void {
    const s = this.s;
    this.wallCd = Math.max(0, this.wallCd - dt);
    if (this.bonusF > 0) {
      this.bonusF = Math.max(0, this.bonusF - BONUS_DRAIN * dt);
      s.bonus = Math.ceil(this.bonusF - 1e-9);
      if (this.bonusF < BONUS_BEEP_BELOW) {
        this.beepT -= dt;
        if (this.beepT <= 0) {
          this.beepT = 1;
          if (this.bonusF > 0) this.emit({ type: 'bonusLow', bonus: s.bonus });
        }
      }
      if (this.bonusF <= 0) {
        s.bonus = 0;
        this.startHurry();
      }
    }
    this.airT -= dt;
    if (this.airT <= 0) {
      this.airT = this.rng.range(AIR_EVERY_MIN, AIR_EVERY_MAX);
      if (s.airs.length === 0) this.spawnAir();
    }
    this.updateHatching(dt);
    this.computeBlast();
    this.fieldT -= dt;
    if (this.fieldT <= 0) {
      this.fieldT = FIELD_RECOMPUTE;
      this.computeField();
    }
    this.tickPlayer(dt, input);
    for (const e of s.enemies.slice()) {
      if (this.brains.has(e.id)) this.tickEnemy(e, dt);
    }
    this.updateBubbles(dt);
    this.updateProjectiles(dt);
    this.updateAirs(dt);
    this.checkCrushes();
    this.positionAttached();
    this.checkTouch();
    this.updatePanic();
    this.checkClear();
  }

  private dyingStep(dt: number): void {
    const s = this.s;
    const p = s.player;
    p.push.t += dt;
    if (p.state === 'crushed' || p.state === 'dying') p.deathT += dt;
    this.computeBlast();
    this.updateBubbles(dt);
    this.updateProjectiles(dt);
    this.updateAirs(dt);
    this.checkCrushes();
    this.positionAttached();
    s.timers.death = this.deadClock >= 0 ? Math.max(0, DEATH_TIME - this.deadClock) : DEATH_TIME;
    if (this.deadClock >= 0) {
      this.deadClock += dt;
      if (this.deadClock >= DEATH_TIME) {
        this.deadClock = -1;
        // The attract demo shows its deaths but never runs out of lives.
        if (!s.demo) {
          s.lives -= 1;
          this.emit({ type: 'livesChanged', lives: s.lives, delta: -1 });
        }
        if (s.lives <= 0) {
          this.gameOver();
        } else {
          this.respawn();
        }
      }
    }
  }

  private gameOver(): void {
    const s = this.s;
    this.setPhase('over');
    s.timers.gameOver = GAME_OVER_INPUT_DELAY;
    s.timers.death = 0;
    s.player.state = 'dead';
    s.player.moving = false;
    const newHi = !s.demo && s.score > this.startHi;
    if (s.score > s.hiScore && !s.demo) s.hiScore = s.score;
    this.emit({ type: 'gameOver', score: s.score, round: s.round, newHi });
  }

  private clearStep(dt: number): void {
    const s = this.s;
    s.timers.clear = Math.max(0, CLEAR_TIME - s.phaseT);
    s.player.push.t += dt;
    this.computeBlast();
    this.updateBubbles(dt);
    this.positionAttached();
    if (s.phaseT > CLEAR_POP_START && !this.clearPopped) {
      this.clearPopped = true;
      const o = s.player.pos;
      for (const b of s.bubbles) {
        b.spawnDelay = 0;
        this.popAt.set(b.id, CLEAR_POP_START + Math.hypot(b.pos.x - o.x, b.pos.y - o.y) / CLEAR_POP_SPREAD);
      }
    }
    if (this.clearPopped) {
      for (const b of s.bubbles.slice()) {
        const at = this.popAt.get(b.id);
        if (at !== undefined && s.phaseT >= at) {
          const pos = v(b.pos);
          this.removeBubble(b, false);
          this.emit({ type: 'pop', bubbleId: b.id, kind: b.kind, pos, byPlayer: false, cause: 'clear' });
        }
      }
    }
    // Integer, frame-rate independent tally (DESIGN fix 4).
    const t = s.tally;
    if (!this.tallyStarted && s.phaseT >= CLEAR_TALLY_START) {
      this.tallyStarted = true;
      if (t.total > 0) {
        t.active = true;
        this.tallyT = 0;
      } else {
        this.finishTally();
      }
    }
    if (t.active) {
      this.tallyT -= dt;
      while (this.tallyT <= 0 && t.left > 0) {
        this.tallyT += TALLY_TICK;
        const chunk = Math.min(t.left, Math.max(40, Math.ceil(t.total * 0.9 * TALLY_TICK)));
        t.left -= chunk;
        s.bonus = t.left;
        const added = chunk * t.mult;
        s.score += added;
        this.checkHi();
        this.emit({ type: 'tallyTick', left: t.left, added, score: s.score, progress: 1 - t.left / t.total });
        if (t.left <= 0) {
          t.active = false;
          this.bonusF = 0;
          s.bonus = 0;
          this.finishTally();
        }
      }
    }
    if (s.phaseT >= CLEAR_TIME) this.startRound(s.round + 1);
  }

  private finishTally(): void {
    const s = this.s;
    const total = s.tally.total * s.tally.mult;
    const big = total > 0 && (total >= BIG_CASHOUT_POINTS || (s.tally.mult >= BIG_CASHOUT_MULT && total >= 3000));
    this.emit({ type: 'tallyDone', total, big });
    if (big) {
      this.callout('BONUS JACKPOT!', `+${total.toLocaleString('en-US')}`, 'great', COLOR.gold, 2.2);
      this.emit({ type: 'shake', amount: 0.35 });
      this.emit({ type: 'flash', color: COLOR.gold, alpha: 0.18 });
    }
  }

  private respawn(): void {
    const s = this.s;
    for (const b of s.bubbles.slice()) if (b.moving && this.bubbleById.has(b.id)) this.stopBubble(b, true);
    for (const p of s.projectiles.slice()) this.popProjectile(p, 'hit');
    // Clear Clawd's start area: pop plain bubbles, relocate jewels and eggs (DESIGN fix 3).
    // A completed (locked) jewel set stays put: it is a permanent wall, and
    // moving one jewel would break the glowing cluster. If it covers the start
    // cell itself, Clawd respawns in the nearest free cell instead.
    let start: Cell = { x: START_CELL.x, y: START_CELL.y };
    const startBubble = this.bubbleAt(start);
    if (startBubble && startBubble.locked) start = this.nearestOpenCell(start) ?? start;
    const area: Cell[] = [start, ...DIRS.map((d) => ({ x: start.x + d.x, y: start.y + d.y }))];
    for (const c of area) {
      if (!inBounds(c)) continue;
      const b = this.bubbleAt(c);
      if (!b || b.locked) continue;
      if (b.kind === 'egg' || b.kind === 'jewel') {
        // Never next to another jewel: a relocation must not complete the set
        // behind the player's back (only a push cashes it in).
        const to = this.findRelocationCell(b.kind === 'egg' ? 4 : 2, b.kind === 'jewel' ? b.id : -1);
        if (to) {
          const from = v(b.pos);
          s.grid[idx(b.cell)] = 0;
          b.cell = { x: to.x, y: to.y };
          b.pos.x = b.prevPos.x = (to.x + 0.5) * CELL;
          b.pos.y = b.prevPos.y = (to.y + 0.5) * CELL;
          s.grid[idx(to)] = b.id;
          this.emit({ type: 'bubbleRelocated', bubbleId: b.id, kind: b.kind, from, to: v(b.pos) });
          continue;
        }
      }
      this.popBubble(b, false, 'respawn');
    }
    if (s.jewels.total > 0) this.refreshJewels(false);
    const p = s.player;
    place(p, start);
    p.state = 'alive';
    p.trapped = 0;
    p.wriggleT = 99;
    p.invincible = 0;
    p.invuln = RESPAWN_INVULN;
    p.attachedTo = -1;
    p.deathT = 0;
    p.squashDir = { x: 0, y: 0 };
    p.facing = { x: 0, y: 1 };
    p.blockedDir = { x: 0, y: 0 };
    p.speed = PLAYER_SPEED;
    this.bufferT = 0;
    this.actionT = 0;
    this.computeField();
    const far: Cell[] = [];
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const c = { x, y };
        if (!s.grid[idx(c)] && !this.reserve[idx(c)] && manhattan(c, start) >= RESPAWN_ENEMY_MIN_DIST) far.push(c);
      }
    for (const e of s.enemies.slice()) {
      if (this.isGone(e) || !far.length) continue;
      const k = this.rng.int(0, far.length - 1);
      const c = far[k];
      far.splice(k, 1);
      const from = v(e.pos);
      place(e, c);
      this.setEnemyState(e, 'hatching', HATCH_GROW);
      e.windup = null;
      e.aim = null;
      e.fleeing = false;
      const br = this.brains.get(e.id);
      if (br) {
        br.actBubble = -1;
        br.pauseT = 0;
        br.wanderT = 1;
      }
      this.emit({ type: 'enemyRelocated', enemyId: e.id, kind: e.kind, from, to: v(e.pos) });
    }
    this.setPhase('play');
    s.timers.death = 0;
    this.emit({ type: 'respawn', pos: v(p.pos), lives: s.lives });
  }

  /**
   * A free, non-border cell away from the start area (respawn relocation).
   * `jewelId` ≥ 0: also keep clear of every other jewel, so the move cannot
   * join (and silently complete) the set.
   */
  private findRelocationCell(minDist: number, jewelId = -1): Cell | null {
    const s = this.s;
    const out: Cell[] = [];
    const nextToJewel = (c: Cell) =>
      DIRS.some((d) => {
        const o = this.bubbleAt({ x: c.x + d.x, y: c.y + d.y });
        return !!o && o.kind === 'jewel' && o.id !== jewelId;
      });
    for (let pass = 0; pass < 2 && !out.length; pass++) {
      for (let y = 1; y < H - 1; y++)
        for (let x = 1; x < W - 1; x++) {
          const c = { x, y };
          const i = idx(c);
          if (s.grid[i] || this.reserve[i]) continue;
          if (cheb(c, START_CELL) < 2 || (pass === 0 && manhattan(c, START_CELL) < minDist)) continue;
          if (jewelId >= 0 && nextToJewel(c)) continue;
          if (this.cellHasCharacter(c)) continue;
          out.push(c);
        }
    }
    return out.length ? out[this.rng.int(0, out.length - 1)] : null;
  }

  private cellHasCharacter(c: Cell): boolean {
    for (const e of this.s.enemies) {
      if (this.isGone(e)) continue;
      if (sameCell(here(e), c) || (e.moving && (sameCell(e.toCell, c) || sameCell(e.fromCell, c)))) return true;
    }
    return false;
  }

  // ================================================================ hatching

  /** Pending egg (not scheduled, not hatching, not moving) farthest from Clawd; ties → lower order. */
  private pickEgg(): BubbleState | null {
    const pc = here(this.s.player);
    let best: BubbleState | null = null;
    let bd = -1;
    for (const b of this.s.bubbles) {
      if (!b.egg || b.egg.hatching || b.egg.hatchIn >= 0 || b.moving) continue;
      const d = manhattan(b.cell, pc);
      if (d > bd || (d === bd && best && b.egg.order < best.egg!.order)) {
        bd = d;
        best = b;
      }
    }
    return best;
  }

  private pendingEggs(): number {
    let n = 0;
    for (const b of this.s.bubbles) if (b.egg && !b.egg.hatching) n++;
    return n;
  }

  private unscheduledEggs(): boolean {
    return this.s.bubbles.some((b) => b.egg && !b.egg.hatching && b.egg.hatchIn < 0);
  }

  private scheduledCount(): number {
    let n = this.hatchRetries.length;
    for (const b of this.s.bubbles) if (b.egg && !b.egg.hatching && b.egg.hatchIn >= 0) n++;
    return n;
  }

  private hatchingCount(): number {
    let n = 0;
    for (const b of this.s.bubbles) if (b.egg && b.egg.hatching) n++;
    return n;
  }

  private aliveEnemies(): number {
    let n = 0;
    for (const e of this.s.enemies) if (!this.isGone(e)) n++;
    return n;
  }

  private remainingEnemies(): number {
    let n = this.aliveEnemies();
    for (const b of this.s.bubbles) if (b.egg) n++;
    return n;
  }

  /** Queue a hatch wait: assign it to an egg now (EggInfo schedule) or retry later. */
  private queueHatch(wait: number): void {
    if (this.s.hurry) return;
    const b = this.pickEgg();
    if (b && b.egg) {
      b.egg.hatchIn = wait;
      b.egg.hatchWait = wait;
      b.egg.progress = 0;
    } else if (this.unscheduledEggs()) {
      this.hatchRetries.push(HATCH_RETRY_WAIT);
    }
  }

  private updateHatching(dt: number): void {
    const s = this.s;
    for (let i = this.hatchRetries.length - 1; i >= 0; i--) {
      this.hatchRetries[i] -= dt;
      if (this.hatchRetries[i] <= 0) {
        this.hatchRetries.splice(i, 1);
        this.queueHatch(HATCH_RETRY_WAIT);
      }
    }
    for (const b of s.bubbles.slice()) {
      const egg = b.egg;
      if (!egg || b.moving || !this.bubbleById.has(b.id)) continue;
      if (!egg.hatching && egg.hatchIn >= 0) {
        egg.hatchIn = Math.max(0, egg.hatchIn - dt);
        egg.progress = EGG_CRACK_SCHEDULED * (egg.hatchWait > 0 ? 1 - egg.hatchIn / egg.hatchWait : 1);
        if (egg.hatchIn <= 0) {
          egg.hatching = true;
          egg.progress = EGG_CRACK_SCHEDULED;
          this.emit({ type: 'hatchWarn', bubbleId: b.id, eggType: egg.type, pos: v(b.pos) });
        }
        continue;
      }
      if (!egg.hatching) continue;
      egg.progress = Math.min(1, egg.progress + (dt / HATCH_SHAKE) * (1 - EGG_CRACK_SCHEDULED));
      if (egg.progress >= 1 - 1e-9) this.hatch(b);
    }
    // Safety net (game.gd): keep the active cap filled.
    if (!s.hurry && this.scheduledCount() === 0 && this.unscheduledEggs()) {
      if (this.aliveEnemies() + this.hatchingCount() < this.cfg.active) this.queueHatch(HATCH_REFILL_WAIT);
    }
  }

  private hatch(b: BubbleState): void {
    const kind = b.egg!.type;
    const c = { x: b.cell.x, y: b.cell.y };
    this.removeBubble(b, false);
    const e = this.spawnEnemy(kind, c, false);
    this.emit({ type: 'hatch', enemyId: e.id, kind, pos: v(e.pos), cell: { ...c }, surprise: false });
    this.announce(e);
  }

  private announce(e: EnemyState): void {
    const s = this.s;
    if (!s.demo && !s.seen[e.kind]) {
      s.seen[e.kind] = true;
      this.emit({ type: 'firstEncounter', enemyId: e.id, kind: e.kind, pos: v(e.pos) });
    }
  }

  private spawnEnemy(kind: EnemyKind, c: Cell, _surprise: boolean): EnemyState {
    const e = makeEnemy(this.id(), kind, c, this.cos.next());
    this.setEnemyState(e, 'hatching', HATCH_GROW);
    e.berserk = this.s.hurry;
    e.facing = { x: this.cos.next() < 0.5 ? 1 : -1, y: 0 };
    this.s.enemies.push(e);
    this.brains.set(e.id, {
      wanderT: this.s.hurry ? 0 : ENEMY_PARAMS[kind].wander,
      actBubble: -1,
      actDir: { x: 0, y: 0 },
      actPush: false,
      actTotal: 1,
      trapCd: this.rng.range(1.5, 2.5),
      commit: 2,
      pauseT: 0,
      chaseClock: 0,
      restEvery: this.rng.range(WHIRL_REST_EVERY_MIN, WHIRL_REST_EVERY_MAX),
      bestField: UNREACHABLE,
      stall: 0,
    });
    return e;
  }

  /** A fish (or egg) is gone: top the active cap back up (game.gd on_enemy_dead). */
  private onEnemyDead(): void {
    if (this.s.hurry || !this.unscheduledEggs()) return;
    if (this.aliveEnemies() + this.hatchingCount() + this.scheduledCount() < this.cfg.active) this.queueHatch(HATCH_REFILL_WAIT);
  }

  private startHurry(): void {
    const s = this.s;
    if (s.hurry) return;
    s.hurry = true;
    this.hatchRetries = [];
    this.emit({ type: 'hurryStart' });
    this.callout('HURRY UP!', 'no more eggs will hatch', 'danger', COLOR.danger, 1.6);
    this.emit({ type: 'shake', amount: 0.5 });
    for (const b of s.bubbles.slice()) {
      if (b.egg && !b.egg.hatching && this.bubbleById.has(b.id)) {
        const pos = v(b.pos);
        this.removeBubble(b, false);
        this.emit({ type: 'pop', bubbleId: b.id, kind: 'egg', pos, byPlayer: false, cause: 'hurry' });
      }
    }
    for (const b of s.bubbles) {
      if (b.kind === 'jewel') {
        b.kind = 'white';
        b.joined = false;
        b.locked = false;
        this.emit({ type: 'bubbleKindChanged', bubbleId: b.id, from: 'jewel', to: 'white', pos: v(b.pos) });
      }
    }
    s.jewels.links = [];
    for (const e of s.enemies) e.berserk = true;
    this.fieldT = 0;
  }

  // ================================================================ Clawd

  private isPlayerAlive(): boolean {
    const st = this.s.player.state;
    return st === 'alive' || st === 'trapped';
  }

  /** Immune to death (respawn blink, Invincible). Demo Clawd can die (honestly, on screen) but never loses a life. */
  private playerImmune(): boolean {
    const p = this.s.player;
    return p.invuln > 0 || p.invincible > 0;
  }

  private tickPlayer(dt: number, input: SimInput): void {
    const s = this.s;
    const p = s.player;
    p.push.t += dt;
    if (!this.isPlayerAlive()) {
      if (p.state === 'crushed' || p.state === 'dying') p.deathT += dt;
      return;
    }
    p.invuln = Math.max(0, p.invuln - dt);
    p.invincible = Math.max(0, p.invincible - dt);
    if (p.state === 'trapped') {
      p.speed = 0;
      p.trapped -= dt;
      p.wriggleT += dt;
      const presses = Math.max(input.presses, input.pressed.x || input.pressed.y ? 1 : 0);
      for (let i = 0; i < presses; i++) {
        p.trapped -= PLAYER_WRIGGLE;
        p.wriggleT = 0;
        this.emit({ type: 'playerWriggle', pos: v(p.pos) });
      }
      if (p.trapped <= 0) {
        p.trapped = 0;
        p.state = 'alive';
        p.wriggleT = 99;
        this.emit({ type: 'playerFreed', pos: v(p.pos) });
      }
      this.updateTarget();
      return;
    }

    const pressed = input.pressed;
    if (pressed.x || pressed.y) {
      this.bufferedDir = d2(pressed);
      this.bufferT = PLAYER_INPUT_BUFFER;
    } else {
      this.bufferT -= dt;
    }
    if (input.action) this.actionT = PLAYER_ACTION_BUFFER;
    else this.actionT -= dt;

    let want: Dir = input.held;
    if (!want.x && !want.y && this.bufferT > 0) want = this.bufferedDir;
    p.speed = PLAYER_SPEED;

    let rem = dt;
    for (let i = 0; i < 4; i++) {
      if (p.moving) {
        if (want.x === -p.moveDir.x && want.y === -p.moveDir.y && (want.x || want.y)) reverse(p);
        // Back out if a bubble settled in front of us.
        if (p.t < 0.5 && this.gridAt(p.toCell)) reverse(p);
        const left = advance(p, rem);
        if (left < 0) break;
        rem = left;
        continue;
      }
      if ((want.x || want.y) && (p.facing.x !== want.x || p.facing.y !== want.y)) p.facing = d2(want);
      if (this.actionT > 0) {
        this.actionT = 0;
        this.playerAction();
        break;
      }
      if (want.x || want.y) {
        const nc = { x: p.cell.x + want.x, y: p.cell.y + want.y };
        if (this.canWalk(nc)) {
          startMove(p, want);
          p.blockedDir = { x: 0, y: 0 };
          if (want.x === this.bufferedDir.x && want.y === this.bufferedDir.y) this.bufferT = 0;
          continue;
        } else if (p.blockedDir.x !== want.x || p.blockedDir.y !== want.y) {
          p.blockedDir = d2(want);
          const by = inBounds(nc) ? s.grid[idx(nc)] || -1 : -1;
          this.emit({ type: 'playerBlocked', dir: d2(want), pos: v(p.pos), byBubbleId: by });
        }
      } else {
        p.blockedDir = { x: 0, y: 0 };
      }
      break;
    }
    if (p.moving) p.blockedDir = { x: 0, y: 0 };
    this.updateTarget();
  }

  /** What pressing push right now would do (renderer target hint). */
  private updateTarget(): void {
    const p = this.s.player;
    const tc = { x: p.cell.x + p.facing.x, y: p.cell.y + p.facing.y };
    p.target.cell = tc;
    if (!inBounds(tc)) {
      p.target.bubbleId = 0;
      p.target.action = 'thump';
      return;
    }
    const b = this.bubbleAt(tc);
    p.target.bubbleId = b ? b.id : 0;
    p.target.action = b ? this.actionOn(b, p.facing) : 'none';
  }

  private actionOn(b: BubbleState, d: Dir): PlayerTargetAction {
    if (b.locked) return 'clunk';
    if (!this.blockedFor({ x: b.cell.x + d.x, y: b.cell.y + d.y }, b)) return 'push';
    switch (b.kind) {
      case 'jewel':
        return 'clunk';
      case 'dyn':
      case 'bigdyn':
        return b.fuse < 0 ? 'light' : 'none';
      case 'egg':
        return 'crack';
      default:
        return 'pop';
    }
  }

  private playerAction(): void {
    const s = this.s;
    const p = s.player;
    const d = d2(p.facing);
    const c = { x: p.cell.x + d.x, y: p.cell.y + d.y };
    p.push = { t: 0, dir: d2(d), result: 'none' };
    if (!inBounds(c)) {
      p.push.result = 'thump';
      this.wallThump(d);
      return;
    }
    const b = this.bubbleAt(c);
    if (!b) {
      this.emit({ type: 'whiff', pos: v(p.pos), dir: d2(d) });
      return;
    }
    p.push.result = this.actionOn(b, d);
    this.pushOrPop(b, d, PLAYER_ID);
  }

  private wallThump(d: Dir): void {
    const s = this.s;
    const p = s.player;
    if (this.wallCd > 0) return;
    this.wallCd = WALL_THUMP_COOLDOWN;
    const stunned: number[] = [];
    for (const e of s.enemies) {
      if (!this.isLethal(e)) continue;
      const c = here(e);
      const onWall = (d.x < 0 && c.x === 0) || (d.x > 0 && c.x === W - 1) || (d.y < 0 && c.y === 0) || (d.y > 0 && c.y === H - 1);
      if (onWall) {
        this.stunEnemy(e, STUN_TIME);
        stunned.push(e.id);
      }
    }
    this.emit({ type: 'wallThump', side: sideOf(d), pos: v(p.pos), dir: d2(d), stunnedIds: stunned });
    this.emit({ type: 'shake', amount: 0.35 });
    for (const id of stunned) {
      const e = this.enemy(id);
      if (e) this.emit({ type: 'stun', enemyId: id, pos: v(e.pos) });
    }
  }

  private trapPlayer(): void {
    const p = this.s.player;
    if (p.moving) place(p, here(p));
    p.state = 'trapped';
    p.trapped = PLAYER_TRAP_TIME;
    p.wriggleT = 99;
    p.speed = 0;
    p.blockedDir = { x: 0, y: 0 };
    this.actionT = 0;
    this.bufferT = 0;
    this.emit({ type: 'playerTrapped', pos: v(p.pos) });
    this.emit({ type: 'shake', amount: 0.3 });
    this.callout('TRAPPED!', 'mash the arrows to wriggle free', 'danger', COLOR.trap, 1.0, p.pos);
  }

  private killPlayer(cause: 'enemy' | 'blast', killerId?: number): void {
    const s = this.s;
    const p = s.player;
    if (!this.isPlayerAlive() || s.phase !== 'play') return;
    p.state = 'dying';
    p.deathT = 0;
    if (p.moving) {
      p.moving = false;
      p.cell = { ...here(p) };
    }
    p.speed = 0;
    this.setPhase('dying');
    this.deadClock = 0;
    s.timers.death = DEATH_TIME;
    this.resetMult();
    this.emit(killerId !== undefined ? { type: 'playerDied', pos: v(p.pos), cause, killerId } : { type: 'playerDied', pos: v(p.pos), cause });
    this.emit({ type: 'hitstop', seconds: 0.14 });
    this.emit({ type: 'shake', amount: 0.9 });
    this.emit({ type: 'flash', color: 0xff4d33, alpha: 0.35 });
  }

  private crushPlayer(b: BubbleState): void {
    const s = this.s;
    const p = s.player;
    if (s.phase !== 'play') return;
    p.state = 'crushed';
    p.deathT = 0;
    p.moving = false;
    p.speed = 0;
    p.squashDir = d2(b.dir);
    p.attachedTo = b.id;
    b.attached.push(PLAYER_ID);
    this.emit({ type: 'playerCrushed', pos: v(p.pos), dir: d2(b.dir), bubbleId: b.id });
    this.emit({ type: 'hitstop', seconds: 0.12 });
    this.emit({ type: 'shake', amount: 0.9 });
    this.emit({ type: 'flash', color: 0xff4d33, alpha: 0.35 });
    this.setPhase('dying');
    s.timers.death = DEATH_TIME;
    this.deadClock = -1;
    this.resetMult();
  }

  private playerSplat(dir: Dir): void {
    const p = this.s.player;
    this.emit({ type: 'splat', targetId: PLAYER_ID, kind: 'clawd', pos: v(p.pos), dir: d2(dir) });
    this.emit({ type: 'playerDied', pos: v(p.pos), cause: 'crush' });
    p.state = 'dying';
    p.deathT = 0.25;
    p.attachedTo = -1;
    this.deadClock = 0;
  }

  private updatePanic(): void {
    const p = this.s.player;
    if (!this.isPlayerAlive()) {
      p.panic = 0;
      return;
    }
    let best = INF;
    for (const e of this.s.enemies) {
      if (!this.isLethal(e)) continue;
      const d = Math.hypot(e.pos.x - p.pos.x, e.pos.y - p.pos.y);
      if (d < best) best = d;
    }
    const far = CELL * 2.6;
    p.panic = best >= far ? 0 : Math.min(1, Math.max(0, 1 - (best - TOUCH_DIST) / (far - TOUCH_DIST)));
  }

  /** If an immune Clawd ended up inside a bubble that just stopped, nudge him to open water. */
  private displacePlayer(stopCell: Cell): void {
    const p = this.s.player;
    if (p.moving && !sameCell(p.fromCell, stopCell)) {
      // Heading into the stop cell: turn back to where he came from.
      if (sameCell(p.toCell, stopCell)) reverse(p);
      return;
    }
    let best: Cell | null = null;
    let bd = INF;
    for (const d of DIRS) {
      const c = { x: stopCell.x + d.x, y: stopCell.y + d.y };
      if (!this.canWalk(c)) continue;
      const score = (sameCell(c, p.toCell) ? -1 : 0) + Math.hypot((c.x + 0.5) * CELL - p.pos.x, (c.y + 0.5) * CELL - p.pos.y);
      if (score < bd) {
        bd = score;
        best = c;
      }
    }
    if (!best) best = this.nearestOpenCell(stopCell);
    if (best) place(p, best);
  }

  private nearestOpenCell(from: Cell): Cell | null {
    let best: Cell | null = null;
    let bd = INF;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const c = { x, y };
        if (!this.canWalk(c) || this.reserve[idx(c)]) continue;
        const d = manhattan(c, from);
        if (d < bd) {
          bd = d;
          best = c;
        }
      }
    return best;
  }

  // ================================================================ fish

  private enemy(id: number): EnemyState | undefined {
    return this.s.enemies.find((e) => e.id === id);
  }

  private isGone(e: EnemyState): boolean {
    return e.state === 'squished' || e.state === 'dead';
  }

  private isLethal(e: EnemyState): boolean {
    switch (e.state) {
      case 'wander':
      case 'chase':
      case 'windup':
      case 'charge':
      case 'rest':
        return true;
      case 'hatching':
        return e.stateT > HATCH_LETHAL_AFTER;
      default:
        return false;
    }
  }

  private isFrozen(e: EnemyState): boolean {
    return e.state === 'captured' || e.state === 'stunned' || e.state === 'trapped';
  }

  private setEnemyState(e: EnemyState, st: EnemyMode, total = 0): void {
    e.state = st;
    e.stateT = 0;
    e.stateTotal = total;
    e.stateLeft = total;
    if (st !== 'windup') e.windup = null;
    if (st !== 'charge') e.aim = null;
  }

  private captureEnemy(e: EnemyState, dur: number, st: 'captured' | 'trapped'): void {
    if (this.isGone(e)) return;
    if (e.moving) place(e, here(e));
    this.setEnemyState(e, st, dur);
    e.fleeing = false;
    const br = this.brains.get(e.id);
    if (br) br.actBubble = -1;
  }

  private stunEnemy(e: EnemyState, dur: number): void {
    if (!this.isLethal(e)) return;
    if (e.moving) place(e, here(e));
    this.setEnemyState(e, 'stunned', dur);
    e.fleeing = false;
    const br = this.brains.get(e.id);
    if (br) br.actBubble = -1;
  }

  private captureAll(reason: 'powerup' | 'jewels' | 'extra'): void {
    const ids: number[] = [];
    for (const e of this.s.enemies) {
      if (this.isGone(e)) continue;
      this.captureEnemy(e, CAPTURE_TIME, 'captured');
      ids.push(e.id);
    }
    this.emit({ type: 'capture', enemyIds: ids, origin: v(this.s.player.pos), reason });
  }

  private tickEnemy(e: EnemyState, dt: number): void {
    const s = this.s;
    const br = this.brains.get(e.id)!;
    const pr = ENEMY_PARAMS[e.kind];
    e.stateT += dt;
    if (e.stateTotal > 0) e.stateLeft = Math.max(0, e.stateLeft - dt);
    e.berserk = s.hurry;
    switch (e.state) {
      case 'hatching':
        if (e.stateT >= HATCH_GROW) {
          this.setEnemyState(e, 'wander');
          br.wanderT = s.hurry ? 0 : pr.wander;
        }
        return;
      case 'stunned':
        if (e.stateLeft <= 0) this.setEnemyState(e, 'chase');
        return;
      case 'captured':
      case 'trapped':
        if (e.stateLeft <= 0) {
          this.emit({ type: 'release', enemyId: e.id, pos: v(e.pos) });
          this.setEnemyState(e, 'chase');
          br.pauseT = 0.3;
        }
        return;
      case 'squished':
      case 'dead':
        return;
      case 'windup': {
        const b = this.bubbleById.get(br.actBubble);
        if (!b || !this.windupValid(e, br, b)) {
          this.setEnemyState(e, 'chase');
          br.actBubble = -1;
          br.pauseT = 0.2;
          return;
        }
        if (e.stateT >= br.actTotal) {
          br.actBubble = -1;
          this.setEnemyState(e, 'chase');
          br.pauseT = e.kind === 'whirl' ? 0.3 : 0.2;
          if (br.actPush) {
            if (this.canPush(b, br.actDir) && this.safePush(b, br.actDir)) this.pushOrPop(b, br.actDir, e.id);
            else this.enemyPop(b, e);
          } else {
            this.enemyPop(b, e);
          }
        }
        return;
      }
      case 'charge':
        if (e.stateT >= SPITZ_CHARGE_TIME) {
          this.fireTrap(e, e.facing);
          br.trapCd = this.rng.range(SPITZ_COOLDOWN_MIN, SPITZ_COOLDOWN_MAX);
          this.setEnemyState(e, 'chase');
          br.pauseT = 0.25;
        }
        return;
      case 'rest':
        if (e.stateT >= WHIRL_REST_TIME) {
          this.setEnemyState(e, 'chase');
          br.chaseClock = 0;
        }
        break;
      default:
        break;
    }

    if (e.state === 'wander') {
      br.wanderT -= dt;
      if (br.wanderT <= 0) this.setEnemyState(e, 'chase');
    } else if (e.state === 'chase' && e.kind === 'whirl' && !s.hurry) {
      br.chaseClock += dt;
      if (this.whirlMustRest(e, br)) {
        this.setEnemyState(e, 'rest', WHIRL_REST_TIME);
        this.emit({ type: 'enemyRest', enemyId: e.id, pos: v(e.pos) });
        return;
      }
    }
    br.trapCd -= dt;
    if (e.state === 'chase') br.stall += dt;
    else br.stall = 0;
    if (br.pauseT > 0 && !e.moving) {
      br.pauseT -= dt;
      // Never idle inside a blast zone.
      if (!(this.anyBlast && this.blastAt[idx(e.cell)] < INF)) return;
      br.pauseT = 0;
    }
    this.updateEnemySpeed(e);
    let rem = dt;
    for (let i = 0; i < 3; i++) {
      if (e.moving) {
        if (e.t < 0.5 && this.gridAt(e.toCell)) reverse(e);
        else if (
          this.anyBlast &&
          e.t < 0.5 &&
          this.blastAt[idx(e.toCell)] < INF &&
          this.blastAt[idx(e.fromCell)] === INF
        )
          reverse(e);
        const left = advance(e, rem);
        if (left < 0) break;
        rem = left;
        // A Whirl pants as soon as it reaches a centre with its chase clock run
        // out. (The prototype only checked between moves, so a Whirl chasing
        // without a pause never rested at all: "must rest and pant" broken.)
        if (this.whirlMustRest(e, br)) {
          this.setEnemyState(e, 'rest', WHIRL_REST_TIME);
          this.emit({ type: 'enemyRest', enemyId: e.id, pos: v(e.pos) });
          break;
        }
        if (e.kind === 'spitz' && e.state === 'chase') {
          br.commit -= 1;
          if (br.commit <= 0) {
            br.commit = this.rng.int(1, 3);
            br.pauseT = this.rng.range(0.12, 0.28);
            break;
          }
        }
        continue;
      }
      if (!this.think(e, br)) break;
    }
  }

  private whirlMustRest(e: EnemyState, br: Brain): boolean {
    return e.kind === 'whirl' && e.state === 'chase' && !this.s.hurry && !e.moving && br.chaseClock >= br.restEvery;
  }

  private updateEnemySpeed(e: EnemyState): void {
    const pr = ENEMY_PARAMS[e.kind];
    let sp = pr.speed;
    if (e.kind === 'voltz' && this.field[idx(e.cell)] >= 6) sp = pr.far;
    if (this.s.hurry) sp = pr.hurry;
    if (e.state === 'wander') sp *= 0.8;
    else if (e.state === 'rest') sp = WHIRL_REST_SPEED;
    e.speed = sp * this.s.speedMult;
  }

  private windupValid(e: EnemyState, br: Brain, b: BubbleState): boolean {
    if (b.moving || b.fuse >= 0) return false;
    return b.cell.x === e.cell.x + br.actDir.x && b.cell.y === e.cell.y + br.actDir.y;
  }

  private beginWindup(e: EnemyState, br: Brain, b: BubbleState, d: Dir, push: boolean): void {
    const pr = ENEMY_PARAMS[e.kind];
    br.actBubble = b.id;
    br.actDir = d2(d);
    br.actPush = push;
    br.actTotal = push ? pr.pushWind : pr.popWind;
    e.facing = d2(d);
    this.setEnemyState(e, 'windup', br.actTotal);
    e.windup = { push, dir: d2(d), bubbleId: b.id };
    this.emit({ type: 'windup', enemyId: e.id, kind: e.kind, pos: v(e.pos), dir: d2(d), push, duration: br.actTotal });
  }

  /** Enemies never pop/push jewels, eggs, moving bubbles or lit dynamite (DESIGN fix 5). */
  private enemyMayTouch(b: BubbleState): boolean {
    return b.kind !== 'jewel' && b.kind !== 'egg' && !b.moving && b.fuse < 0 && this.blastAt[idx(b.cell)] === INF;
  }

  /**
   * DESIGN fix 5: never push a bouncy bubble into a short dead end (it comes
   * straight back at the pusher) or dynamite into a lane so short that its
   * impact blast reaches the pusher.
   */
  private safePush(b: BubbleState, d: Dir): boolean {
    const L = this.laneLen(b.cell, d, b);
    if (L <= 0) return false;
    if (b.bounces > 0 && L < 5) return false;
    if (b.blastRadius > 0 && L < b.blastRadius + 2) return false;
    return true;
  }

  /** Choose what to do at a cell centre (enemy.gd _think). Returns true if a move started. */
  private think(e: EnemyState, br: Brain): boolean {
    const s = this.s;
    const pr = ENEMY_PARAMS[e.kind];
    const resting = e.state === 'rest';
    const c = e.cell;
    const ci = idx(c);

    // Flee lit dynamite's blast cells (DESIGN fix 5).
    if (this.anyBlast && this.blastAt[ci] < INF) {
      e.fleeing = true;
      let best: Dir | null = null;
      let bs = INF;
      for (const d of DIRS) {
        const n = { x: c.x + d.x, y: c.y + d.y };
        if (!inBounds(n) || s.grid[idx(n)] || this.reserve[idx(n)]) continue;
        const sc = this.escape[idx(n)] * 10 + (this.blastAt[idx(n)] < INF ? 0 : -5) + this.rng.next();
        if (sc < bs) {
          bs = sc;
          best = d;
        }
      }
      if (!best) {
        br.pauseT = 0.1;
        return false;
      }
      startMove(e, best);
      return true;
    }
    e.fleeing = false;

    // Spitz spits a trap bubble along a clear line.
    if (e.kind === 'spitz' && e.state === 'chase' && br.trapCd <= 0) {
      const d = this.clearLineToPlayer(c, SPITZ_RANGE);
      if (d) {
        e.facing = d2(d);
        this.setEnemyState(e, 'charge', SPITZ_CHARGE_TIME);
        e.aim = { dir: d2(d), cells: this.laneLen(c, d, null) };
        this.emit({ type: 'trapCharge', enemyId: e.id, pos: v(e.pos), dir: d2(d), duration: SPITZ_CHARGE_TIME });
        return false;
      }
    }
    // Opportunistic shots: shove a bubble down a lane Clawd is standing in.
    if (pr.push && e.state === 'chase' && this.rng.chance(pr.attack)) {
      for (const d of DIRS) {
        const b = this.bubbleAt({ x: c.x + d.x, y: c.y + d.y });
        if (b && this.enemyMayTouch(b) && this.canPush(b, d) && this.safePush(b, d) && this.laneThreatensPlayer(b, d)) {
          this.beginWindup(e, br, b, d, true);
          return false;
        }
      }
    }

    const hereField = this.field[ci];
    if (hereField < br.bestField) {
      br.bestField = hereField;
      br.stall = 0;
    }
    const frustrated = e.state === 'chase' && br.stall > STALL_DIG;
    const opts: Array<{ d: Readonly<Dir>; score: number; b: BubbleState | null }> = [];
    for (const d of DIRS) {
      const n = { x: c.x + d.x, y: c.y + d.y };
      if (!inBounds(n)) continue;
      const ni = idx(n);
      const b = this.bubbleAt(n);
      let score: number;
      if (!b) {
        score = this.field[ni];
      } else if (resting || !this.enemyMayTouch(b)) {
        continue;
      } else {
        score = this.field[ni] + (frustrated ? -2 : pr.dig);
      }
      if (d.x === -e.moveDir.x && d.y === -e.moveDir.y) score += 1.6;
      // Readability: fish shy away from swimming into each other (no two fish stacked in one cell).
      if (!b && this.fishIn(n, e)) score += FISH_CROWD_COST;
      if (this.rng.chance(pr.aware) && this.laneDanger(n, 4)) score += 60;
      if (this.anyBlast && this.blastAt[ni] < INF) score += 80;
      score += this.rng.next() * 0.4;
      opts.push({ d, score, b });
    }
    if (!opts.length) {
      br.pauseT = 0.25;
      return false;
    }
    let pick = opts[0];
    if (e.state === 'wander' || this.rng.chance(pr.rand)) {
      let pool = opts.filter((o) => !o.b && !(o.d.x === -e.moveDir.x && o.d.y === -e.moveDir.y) && o.score < 60);
      if (!pool.length) pool = opts;
      pick = this.rng.pick(pool);
    } else {
      for (const o of opts) if (o.score < pick.score) pick = o;
    }
    const dir = pick.d;
    e.facing = d2(dir);
    if (pick.b) {
      const b = pick.b;
      br.stall = 0;
      br.bestField = UNREACHABLE;
      let push = false;
      if (pr.push && this.canPush(b, dir) && this.safePush(b, dir)) push = this.laneThreatensPlayer(b, dir) || this.rng.chance(0.3);
      this.beginWindup(e, br, b, dir, push);
      return false;
    }
    startMove(e, dir);
    return true;
  }

  /** Another live fish's body is in (or entering) cell c. */
  private fishIn(c: Cell, self: EnemyState): boolean {
    for (const o of this.s.enemies) {
      if (o === self || this.isGone(o)) continue;
      if (sameCell(here(o), c) || (o.moving && sameCell(o.toCell, c))) return true;
    }
    return false;
  }

  private fireTrap(e: EnemyState, d: Dir): void {
    const p = makeProjectile(this.id(), e.pos.x + d.x * TRAP_SPAWN_OFFSET, e.pos.y + d.y * TRAP_SPAWN_OFFSET, d, e.id);
    this.s.projectiles.push(p);
    this.emit({ type: 'trapFire', projectileId: p.id, enemyId: e.id, pos: v(p.pos), dir: d2(d) });
  }

  private enemyPop(b: BubbleState, e: EnemyState): void {
    if (!this.bubbleById.has(b.id) || b.moving) return;
    if (b.blastRadius > 0) {
      if (b.fuse < 0) this.lightFuse(b, false);
      return;
    }
    if (b.kind === 'jewel' || b.kind === 'egg') return;
    this.popBubble(b, false, 'enemy', e.id);
  }

  private killEnemy(e: EnemyState, chain: number, cause: KillCause, dir: Dir, points: number): void {
    const pos = v(e.pos);
    this.emit({ type: 'enemyKilled', enemyId: e.id, kind: e.kind, pos, dir: d2(dir), cause, chain, points });
    this.award(points, { x: pos.x, y: pos.y - 18 }, cause === 'frozen' ? 0 : chain, false);
    this.removeEnemy(e);
    this.onEnemyDead();
    this.checkClear();
  }

  private removeEnemy(e: EnemyState): void {
    e.state = 'dead';
    e.moving = false;
    const i = this.s.enemies.indexOf(e);
    if (i >= 0) this.s.enemies.splice(i, 1);
    this.brains.delete(e.id);
  }

  // ================================================================ queries

  private gridAt(c: Cell): number {
    return inBounds(c) ? this.s.grid[idx(c)] : 0;
  }

  private bubbleAt(c: Cell): BubbleState | null {
    if (!inBounds(c)) return null;
    const id = this.s.grid[idx(c)];
    return id ? this.bubbleById.get(id) ?? null : null;
  }

  private movingAt(c: Cell): BubbleState | null {
    if (!inBounds(c)) return null;
    const id = this.reserve[idx(c)];
    return id ? this.bubbleById.get(id) ?? null : null;
  }

  private canWalk(c: Cell): boolean {
    return inBounds(c) && this.s.grid[idx(c)] === 0;
  }

  private blockedFor(c: Cell, b: BubbleState | null): boolean {
    if (!inBounds(c)) return true;
    const i = idx(c);
    if (this.s.grid[i]) return true;
    const r = this.reserve[i];
    return r !== 0 && (!b || r !== b.id);
  }

  private canPush(b: BubbleState, d: Dir): boolean {
    if (b.moving || b.locked || !this.bubbleById.has(b.id)) return false;
    return !this.blockedFor({ x: b.cell.x + d.x, y: b.cell.y + d.y }, b);
  }

  /** Number of free cells in front of `from` along `d` (grid + reserve). */
  private laneLen(from: Cell, d: Dir, self: BubbleState | null): number {
    let n = 0;
    let x = from.x + d.x;
    let y = from.y + d.y;
    while (x >= 0 && y >= 0 && x < W && y < H) {
      const i = y * W + x;
      if (this.s.grid[i]) break;
      if (this.reserve[i] && (!self || this.reserve[i] !== self.id)) break;
      n++;
      x += d.x;
      y += d.y;
    }
    return n;
  }

  private laneThreatensPlayer(b: BubbleState, d: Dir): boolean {
    const p = this.s.player;
    if (!this.isPlayerAlive()) return false;
    const pc = here(p);
    let x = b.cell.x + d.x;
    let y = b.cell.y + d.y;
    let any = false;
    while (x >= 0 && y >= 0 && x < W && y < H && !this.s.grid[y * W + x]) {
      any = true;
      if ((pc.x === x && pc.y === y) || (p.moving && p.toCell.x === x && p.toCell.y === y)) return true;
      x += d.x;
      y += d.y;
    }
    return false;
  }

  private laneDanger(c: Cell, horizon: number): boolean {
    for (const b of this.s.bubbles) {
      if (!b.moving) continue;
      if (sameCell(b.cell, c) || (b.cell.x + b.dir.x === c.x && b.cell.y + b.dir.y === c.y)) return true;
      if (b.dir.x !== 0 && b.cell.y === c.y) {
        const dx = c.x - b.cell.x;
        if (Math.sign(dx) === b.dir.x && Math.abs(dx) <= horizon) return true;
      } else if (b.dir.y !== 0 && b.cell.x === c.x) {
        const dy = c.y - b.cell.y;
        if (Math.sign(dy) === b.dir.y && Math.abs(dy) <= horizon) return true;
      }
    }
    return false;
  }

  private clearLineToPlayer(from: Cell, maxD: number): Dir | null {
    const p = this.s.player;
    if (p.state !== 'alive' || p.invuln > 0) return null;
    const pc = here(p);
    let d: Dir;
    if (pc.y === from.y && pc.x !== from.x) d = { x: Math.sign(pc.x - from.x), y: 0 };
    else if (pc.x === from.x && pc.y !== from.y) d = { x: 0, y: Math.sign(pc.y - from.y) };
    else return null;
    if (manhattan(pc, from) > maxD) return null;
    let x = from.x + d.x;
    let y = from.y + d.y;
    while (x !== pc.x || y !== pc.y) {
      if (this.s.grid[y * W + x]) return null;
      x += d.x;
      y += d.y;
    }
    return d;
  }

  // ================================================================ AI fields

  /** Enemies' distance-to-Clawd field (game.gd compute_field), bucket queue. */
  private computeField(): void {
    const s = this.s;
    const cost = this.fieldCost;
    for (let i = 0; i < N; i++) {
      const id = s.grid[i];
      let c = 1;
      if (id) {
        const b = this.bubbleById.get(id);
        if (!b || b.kind === 'jewel' || b.kind === 'egg' || b.fuse >= 0) c = 0;
        else c = 3;
      }
      if (c > 0 && this.blastAt[i] < INF) c += 6;
      cost[i] = c;
    }
    dialField(this.field, idx(here(s.player)), cost);
  }

  /**
   * Seconds until each cell is blasted: lit fuses, dynamite in flight (it
   * explodes where it stops) and dynamite that a blast will chain-light.
   */
  private computeBlast(): void {
    const s = this.s;
    const dyns: Array<{ b: BubbleState; at: Cell; t: number }> = [];
    for (const b of s.bubbles) {
      if (b.blastRadius === 0) continue;
      if (b.moving) {
        let c = { x: b.cell.x, y: b.cell.y };
        let n = 0;
        while (!this.blockedFor({ x: c.x + b.dir.x, y: c.y + b.dir.y }, b) && n < W + H) {
          c = { x: c.x + b.dir.x, y: c.y + b.dir.y };
          n++;
        }
        dyns.push({ b, at: c, t: Math.max(0, (n + 1 - b.t) / BUBBLE_SPEED) });
      } else {
        dyns.push({ b, at: b.cell, t: b.fuse >= 0 ? b.fuse : INF });
      }
    }
    const was = this.anyBlast;
    this.anyBlast = false;
    if (!dyns.some((d) => d.t < INF)) {
      if (was) this.blastAt.fill(INF);
      return;
    }
    // Chain lighting.
    for (let pass = 0; pass < dyns.length; pass++) {
      let changed = false;
      for (const a of dyns) {
        if (a.t === INF) continue;
        for (const o of dyns) {
          if (o === a || o.b.moving) continue;
          if (cheb(o.at, a.at) <= a.b.blastRadius && a.t + CHAIN_FUSE < o.t) {
            o.t = a.t + CHAIN_FUSE;
            changed = true;
          }
        }
      }
      if (!changed) break;
    }
    this.blastAt.fill(INF);
    for (const a of dyns) {
      if (a.t === INF) continue;
      const r = a.b.blastRadius;
      for (let y = a.at.y - r; y <= a.at.y + r; y++)
        for (let x = a.at.x - r; x <= a.at.x + r; x++) {
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          const i = y * W + x;
          if (a.t < this.blastAt[i]) this.blastAt[i] = a.t;
          this.anyBlast = true;
        }
    }
    if (this.anyBlast) {
      const safe: number[] = [];
      for (let i = 0; i < N; i++) {
        this.passable[i] = s.grid[i] ? 0 : 1;
        if (this.passable[i] && this.blastAt[i] === INF) safe.push(i);
      }
      bfs(this.escape, safe, this.passable);
    }
    if (!was && this.anyBlast) this.fieldT = 0;
  }

  // ================================================================ bubbles

  private addBubble(b: BubbleState): void {
    this.s.bubbles.push(b);
    this.bubbleById.set(b.id, b);
    if (!b.moving) this.s.grid[idx(b.cell)] = b.id;
  }

  private reserveCell(c: Cell, b: BubbleState): void {
    if (inBounds(c)) this.reserve[idx(c)] = b.id;
  }

  private unreserveCell(c: Cell, b: BubbleState): void {
    if (inBounds(c) && this.reserve[idx(c)] === b.id) this.reserve[idx(c)] = 0;
  }

  private clearReserve(b: BubbleState): void {
    for (let i = 0; i < N; i++) if (this.reserve[i] === b.id) this.reserve[i] = 0;
  }

  /** @param handOver pass a scheduled egg's remaining wait to the next egg (EggInfo schedule). */
  private removeBubble(b: BubbleState, handOver = true): void {
    const s = this.s;
    if (!this.bubbleById.has(b.id)) return;
    this.bubbleById.delete(b.id);
    const i = s.bubbles.indexOf(b);
    if (i >= 0) s.bubbles.splice(i, 1);
    if (inBounds(b.cell) && s.grid[idx(b.cell)] === b.id) s.grid[idx(b.cell)] = 0;
    this.clearReserve(b);
    this.release(b);
    this.popAt.delete(b.id);
    if (handOver && b.egg && !b.egg.hatching && b.egg.hatchIn >= 0) this.queueHatch(b.egg.hatchIn);
    this.fieldT = 0;
  }

  private removeBubbleAt(c: Cell): void {
    const b = this.bubbleAt(c);
    if (b) this.removeBubble(b, false);
  }

  private pushOrPop(b: BubbleState, d: Dir, whoId: number): void {
    if (!this.bubbleById.has(b.id) || b.moving) return;
    const byPlayer = whoId === PLAYER_ID;
    if (b.locked) {
      this.emit({ type: 'clunk', bubbleId: b.id, pos: v(b.pos), dir: d2(d) });
      return;
    }
    if (!this.blockedFor({ x: b.cell.x + d.x, y: b.cell.y + d.y }, b)) {
      this.launch(b, d, whoId);
      return;
    }
    switch (b.kind) {
      case 'jewel':
        this.emit({ type: 'clunk', bubbleId: b.id, pos: v(b.pos), dir: d2(d) });
        return;
      case 'dyn':
      case 'bigdyn':
        if (b.fuse < 0) this.lightFuse(b, false);
        else this.emit({ type: 'clunk', bubbleId: b.id, pos: v(b.pos), dir: d2(d) });
        return;
      case 'egg':
        if (byPlayer) this.killEgg(b, true);
        else this.emit({ type: 'clunk', bubbleId: b.id, pos: v(b.pos), dir: d2(d) });
        return;
      default:
        this.popBubble(b, byPlayer, byPlayer ? 'push' : 'enemy', byPlayer ? undefined : whoId);
    }
  }

  private launch(b: BubbleState, d: Dir, whoId: number): void {
    const s = this.s;
    s.grid[idx(b.cell)] = 0;
    b.moving = true;
    b.dir = d2(d);
    b.t = 0;
    b.pusherId = whoId;
    b.byPlayer = whoId === PLAYER_ID;
    b.kills = 0;
    b.spawnDelay = 0;
    this.reserveCell(b.cell, b);
    this.reserveCell({ x: b.cell.x + d.x, y: b.cell.y + d.y }, b);
    this.emit({ type: 'launch', bubbleId: b.id, kind: b.kind, pos: v(b.pos), dir: d2(d), byPlayer: b.byPlayer, pusherId: whoId });
    this.emit({ type: 'shake', amount: b.byPlayer ? 0.12 : 0.06 });
    this.fieldT = 0;
    if (b.kind === 'jewel') this.refreshJewels(false);
  }

  private popBubble(b: BubbleState, byPlayer: boolean, cause: PopCause, enemyId?: number): void {
    if (!this.bubbleById.has(b.id)) return;
    const pos = v(b.pos);
    this.removeBubble(b);
    this.emit(enemyId !== undefined ? { type: 'pop', bubbleId: b.id, kind: b.kind, pos, byPlayer, cause, enemyId } : { type: 'pop', bubbleId: b.id, kind: b.kind, pos, byPlayer, cause });
    if (byPlayer) this.award(POP_POINTS, pos, 0, true);
  }

  private killEgg(b: BubbleState, byPlayer: boolean): void {
    if (!this.bubbleById.has(b.id) || !b.egg) return;
    const pos = v(b.pos);
    const kind = b.egg.type;
    this.removeBubble(b);
    this.emit({ type: 'eggCracked', bubbleId: b.id, eggType: kind, pos, byPlayer, points: byPlayer ? EGG_POINTS : 0 });
    if (byPlayer) this.award(EGG_POINTS, pos, 1, false);
    this.emit({ type: 'hitstop', seconds: 0.05 });
    this.emit({ type: 'shake', amount: 0.3 });
    this.onEnemyDead();
    this.checkClear();
  }

  private lightFuse(b: BubbleState, chained: boolean): void {
    b.fuse = chained ? CHAIN_FUSE : FUSE_TIME;
    b.fuseTotal = b.fuse;
    this.emit({ type: 'fuseLit', bubbleId: b.id, pos: v(b.pos), fuse: b.fuse, chained });
    this.fieldT = 0;
  }

  private updateBubbles(dt: number): void {
    const s = this.s;
    for (const b of s.bubbles.slice()) {
      if (!this.bubbleById.has(b.id)) continue;
      if (b.fuse >= 0) {
        b.fuse -= dt;
        if (b.fuse <= 0) {
          b.fuse = 0;
          this.explode(b);
          continue;
        }
      }
      if (b.moving) this.moveBubble(b, dt);
    }
  }

  private moveBubble(b: BubbleState, dt: number): void {
    b.t += BUBBLE_SPEED * dt;
    let guard = 0;
    while (b.moving && this.bubbleById.has(b.id) && b.t >= 1 && guard < 4) {
      guard++;
      b.t -= 1;
      this.unreserveCell(b.cell, b);
      b.cell = { x: b.cell.x + b.dir.x, y: b.cell.y + b.dir.y };
      this.reserveCell(b.cell, b);
      const nxt = { x: b.cell.x + b.dir.x, y: b.cell.y + b.dir.y };
      if (this.blockedFor(nxt, b)) this.impact(b, nxt);
      else this.reserveCell(nxt, b);
    }
    if (!this.bubbleById.has(b.id)) return;
    if (b.moving) {
      b.pos.x = (b.cell.x + 0.5) * CELL + b.dir.x * CELL * b.t;
      b.pos.y = (b.cell.y + 0.5) * CELL + b.dir.y * CELL * b.t;
    } else {
      b.pos.x = (b.cell.x + 0.5) * CELL;
      b.pos.y = (b.cell.y + 0.5) * CELL;
    }
  }

  private impact(b: BubbleState, nxt: Cell): void {
    const d = d2(b.dir);
    const struck = this.bubbleAt(nxt) ?? this.movingAt(nxt);
    const wall = !inBounds(nxt);
    b.pos.x = (b.cell.x + 0.5) * CELL;
    b.pos.y = (b.cell.y + 0.5) * CELL;
    this.emit(
      wall
        ? { type: 'impact', bubbleId: b.id, pos: v(b.pos), dir: d, struckId: -1, wall: true, side: sideOf(d) }
        : { type: 'impact', bubbleId: b.id, pos: v(b.pos), dir: d, struckId: struck && struck !== b ? struck.id : -1, wall: false },
    );
    if (b.blastRadius > 0) {
      // Final crush check where it stops, then boom.
      this.finalCrush(b);
      this.release(b);
      this.explode(b);
      return;
    }
    if (b.bounces > 0) {
      b.bounces -= 1;
      // Crush anything left in the turning cell before heading back.
      this.finalCrush(b);
      b.dir = { x: -b.dir.x, y: -b.dir.y };
      b.t = 0;
      this.flipAttached(b);
      this.emit({ type: 'bounce', bubbleId: b.id, kind: b.kind, pos: v(b.pos), dir: d2(b.dir), bouncesLeft: b.bounces });
      this.emit({ type: 'shake', amount: 0.22 });
      const n2 = { x: b.cell.x + b.dir.x, y: b.cell.y + b.dir.y };
      if (this.blockedFor(n2, b)) this.stopBubble(b);
      else this.reserveCell(n2, b);
      return;
    }
    this.stopBubble(b);
  }

  /** After a bounce the squished fish ride on the new front: teleport them (no smear). */
  private flipAttached(b: BubbleState): void {
    for (let i = 0; i < b.attached.length; i++) {
      const id = b.attached[i];
      const m: MoverState | undefined = id === PLAYER_ID ? this.s.player : this.enemy(id);
      if (!m) continue;
      m.pos.x = m.prevPos.x = b.pos.x + b.dir.x * (ATTACH_OFFSET + i * ATTACH_SPACING);
      m.pos.y = m.prevPos.y = b.pos.y + b.dir.y * (ATTACH_OFFSET + i * ATTACH_SPACING);
      if (id === PLAYER_ID) this.s.player.squashDir = d2(b.dir);
      else (m as EnemyState).squashDir = d2(b.dir);
    }
  }

  private stopBubble(b: BubbleState, quiet = false): void {
    const s = this.s;
    const d = d2(b.dir);
    b.pos.x = (b.cell.x + 0.5) * CELL;
    b.pos.y = (b.cell.y + 0.5) * CELL;
    // Final crush check at the moment it stops (DESIGN fix 6).
    this.finalCrush(b);
    this.release(b);
    this.clearReserve(b);
    b.moving = false;
    b.t = 0;
    s.grid[idx(b.cell)] = b.id;
    if (!quiet) {
      this.emit({ type: 'stop', bubbleId: b.id, kind: b.kind, pos: v(b.pos), dir: d });
      this.emit({ type: 'shake', amount: 0.16 });
    }
    b.pusherId = -1;
    b.byPlayer = false;
    b.kills = 0;
    this.fieldT = 0;
    // Nobody may be left inside a stationary bubble.
    const p = s.player;
    if (this.isPlayerAlive() && this.overlapsCell(p, b.cell)) this.displacePlayer(b.cell);
    if (b.kind === 'jewel') this.refreshJewels(true);
  }

  /** True if a character's body is mostly in cell c (or about to be). */
  private overlapsCell(m: MoverState, c: Cell): boolean {
    const h = here(m);
    if (sameCell(h, c)) return true;
    return m.moving && sameCell(m.toCell, c) && m.t >= 0.5;
  }

  private release(b: BubbleState): void {
    if (!b.attached.length) return;
    const s = this.s;
    const ids = b.attached.slice();
    b.attached.length = 0;
    for (const id of ids) {
      if (id === PLAYER_ID) {
        this.playerSplat(b.dir);
        continue;
      }
      const e = this.enemy(id);
      if (!e) continue;
      this.emit({ type: 'splat', targetId: e.id, kind: e.kind, pos: v(e.pos), dir: d2(b.dir) });
      e.attachedTo = -1;
      this.removeEnemy(e);
    }
    this.emit({ type: 'shake', amount: 0.3 });
    if (s.phase === 'play') this.checkClear();
  }

  private explode(b: BubbleState): void {
    const s = this.s;
    if (!this.bubbleById.has(b.id)) return;
    const c = { x: b.cell.x, y: b.cell.y };
    const r = (b.blastRadius || 1) as 1 | 2;
    const pos = ctr(c);
    const cells: Cell[] = [];
    for (let y = c.y - r; y <= c.y + r; y++) for (let x = c.x - r; x <= c.x + r; x++) if (inBounds({ x, y })) cells.push({ x, y });
    this.removeBubble(b);
    this.emit({ type: 'explode', bubbleId: b.id, pos, cell: { ...c }, radius: r, cells });
    this.emit({ type: 'shake', amount: r === 1 ? 0.85 : 1.3 });
    this.emit({ type: 'hitstop', seconds: 0.06 });
    this.emit(r === 1 ? { type: 'flash', color: 0xffb366, alpha: 0.25 } : { type: 'flash', color: 0xcc80ff, alpha: 0.3 });
    let chain = 0;
    let lastPos = pos;
    for (const e of s.enemies.slice()) {
      if (this.isGone(e) || !this.inBlast(e.pos, c, r)) continue;
      chain++;
      lastPos = v(e.pos);
      const dx = e.pos.x - pos.x;
      const dy = e.pos.y - pos.y;
      const len = Math.hypot(dx, dy) || 1;
      this.killEnemy(e, chain, 'blast', { x: Math.round(dx / len), y: Math.round(dy / len) }, SQUISH_BASE * 2 ** (chain - 1));
    }
    const p = s.player;
    if (this.isPlayerAlive() && p.invuln <= 0 && p.invincible <= 0 && this.inBlast(p.pos, c, r)) this.killPlayer('blast');
    for (const cc of cells) {
      for (const o of [this.bubbleAt(cc), this.movingAt(cc)]) {
        if (!o || o === b || !this.bubbleById.has(o.id)) continue;
        if (o.kind === 'jewel') continue;
        if (o.blastRadius > 0) {
          if (o.fuse < 0 || o.fuse > CHAIN_FUSE) this.lightFuse(o, true);
        } else if (o.kind === 'egg') {
          this.killEgg(o, true);
        } else {
          this.popBubble(o, false, 'blast');
        }
      }
    }
    for (const a of s.airs.slice()) if (this.inBlast(a.pos, c, r)) this.collectAir(a, 'blast');
    for (const pj of s.projectiles.slice()) if (this.inBlast(pj.pos, c, r)) this.popProjectile(pj, 'blast');
    if (chain >= 2) {
      const text = BLAST_CALLOUTS[Math.min(chain, 4)];
      this.callout(text, `${chain} fish in one blast`, 'great', COLOR.gold, 1.3, lastPos);
    }
    if (chain >= 3) this.bumpMult(chain - 2);
    this.fieldT = 0;
  }

  private inBlast(p: Vec2, c: Cell, r: number): boolean {
    const fx = p.x / CELL - (c.x + 0.5);
    const fy = p.y / CELL - (c.y + 0.5);
    return Math.max(Math.abs(fx), Math.abs(fy)) <= r + 0.45;
  }

  // ================================================================ collisions

  /** Lane-aligned crush capsule (DESIGN fix 6). */
  private inCapsule(b: BubbleState, p: Vec2): boolean {
    const rx = p.x - b.pos.x;
    const ry = p.y - b.pos.y;
    const along = rx * b.dir.x + ry * b.dir.y;
    const across = Math.abs(rx * b.dir.y - ry * b.dir.x);
    return along >= -CRUSH_BACK && along <= CRUSH_REACH && across <= CRUSH_HALF_WIDTH;
  }

  private checkCrushes(): void {
    const s = this.s;
    for (const b of s.bubbles.slice()) {
      if (!b.moving || !this.bubbleById.has(b.id)) continue;
      for (const e of s.enemies.slice()) {
        if (this.isGone(e)) continue;
        if (this.inCapsule(b, e.pos)) this.squishEnemy(e, b);
      }
      const p = s.player;
      if (this.isPlayerAlive() && !this.playerImmune() && this.inCapsule(b, p.pos)) this.crushPlayer(b);
      for (const a of s.airs.slice()) {
        if (Math.hypot(a.pos.x - b.pos.x, a.pos.y - b.pos.y) < BUBBLE_HIT_AIR) this.collectAir(a, 'bubble');
      }
      for (const pj of s.projectiles.slice()) {
        if (Math.hypot(pj.pos.x - b.pos.x, pj.pos.y - b.pos.y) < BUBBLE_HIT_TRAP) this.popProjectile(pj, 'crushed');
      }
    }
  }

  /** Final crush at a stop/turn cell: the capsule plus anything whose body sits in that cell. */
  private finalCrush(b: BubbleState): void {
    const s = this.s;
    for (const e of s.enemies.slice()) {
      if (this.isGone(e)) continue;
      if (this.inCapsule(b, e.pos) || this.overlapsCell(e, b.cell)) this.squishEnemy(e, b);
    }
    const p = s.player;
    if (this.isPlayerAlive() && !this.playerImmune() && (this.inCapsule(b, p.pos) || this.overlapsCell(p, b.cell))) this.crushPlayer(b);
  }

  private squishEnemy(e: EnemyState, b: BubbleState): void {
    const s = this.s;
    e.moving = false;
    e.speed = 0;
    this.setEnemyState(e, 'squished');
    e.fleeing = false;
    e.squashDir = d2(b.dir);
    e.attachedTo = b.id;
    e.attachIndex = b.attached.length;
    b.attached.push(e.id);
    b.kills += 1;
    this.brains.delete(e.id);
    const k = b.kills;
    const base = SQUISH_BASE * 2 ** (k - 1);
    const pos = v(e.pos);
    this.emit({ type: 'squish', enemyId: e.id, kind: e.kind, bubbleId: b.id, pos, dir: d2(b.dir), chain: k, points: base });
    this.award(base, { x: pos.x, y: pos.y - 18 }, k, false);
    if (s.mult >= MULT_MAX && k >= SQUISH_EXTRA_FROM_CHAIN) {
      const extra = SQUISH_EXTRA_POINTS[s.lap > 0 ? 1 : 0];
      s.score += extra;
      this.checkHi();
      this.emit({ type: 'points', points: extra, total: s.score, pos: { x: pos.x, y: pos.y - 44 }, chain: k, quiet: false });
    }
    if (k >= 2) this.callout(SQUISH_CALLOUTS[Math.min(k, 6)], `${k} in one push`, k >= 4 ? 'great' : 'good', COLOR.gold, 1.2 + 0.1 * k, pos);
    if (b.byPlayer && k >= MULT_BUMP_CHAIN) this.bumpMult(1);
    this.emit({ type: 'hitstop', seconds: 0.035 + 0.012 * k });
    this.emit({ type: 'shake', amount: 0.35 + 0.1 * k });
    this.onEnemyDead();
  }

  /** Squished fish (and a crushed Clawd) ride on the front of their bubble. */
  private positionAttached(): void {
    for (const b of this.s.bubbles) {
      for (let i = 0; i < b.attached.length; i++) {
        const id = b.attached[i];
        const m: MoverState | undefined = id === PLAYER_ID ? this.s.player : this.enemy(id);
        if (!m) continue;
        m.pos.x = b.pos.x + b.dir.x * (ATTACH_OFFSET + i * ATTACH_SPACING);
        m.pos.y = b.pos.y + b.dir.y * (ATTACH_OFFSET + i * ATTACH_SPACING);
        if (id !== PLAYER_ID) (m as EnemyState).attachIndex = i;
      }
    }
  }

  private checkTouch(): void {
    const s = this.s;
    const p = s.player;
    if (!this.isPlayerAlive()) return;
    for (const e of s.enemies.slice()) {
      if (this.isGone(e)) continue;
      const dx = e.pos.x - p.pos.x;
      const dy = e.pos.y - p.pos.y;
      const dist = Math.hypot(dx, dy);
      if (dist >= TOUCH_DIST) continue;
      const len = dist || 1;
      const dir = { x: Math.round(dx / len), y: Math.round(dy / len) };
      if (this.isFrozen(e)) {
        if (p.state === 'alive') this.killEnemy(e, 1, 'frozen', dir, FROZEN_FISH_POINTS);
        continue;
      }
      if (!this.isLethal(e)) continue;
      if (p.invincible > 0) {
        this.killEnemy(e, 1, 'invincible', dir, SQUISH_BASE);
        this.emit({ type: 'shake', amount: 0.4 });
        continue;
      }
      if (p.invuln > 0) continue;
      this.killPlayer('enemy', e.id);
      return;
    }
  }

  private checkClear(): void {
    const s = this.s;
    if (s.phase !== 'play') return;
    if (this.remainingEnemies() > 0) return;
    for (const e of s.enemies) if (e.state === 'squished') return;
    this.setPhase('clear');
    s.timers.clear = CLEAR_TIME;
    const p = s.player;
    if (p.moving) place(p, here(p));
    p.state = p.state === 'trapped' ? 'alive' : p.state;
    p.trapped = 0;
    for (const pj of s.projectiles.slice()) this.popProjectile(pj, 'hit');
    s.tally = { active: false, left: s.bonus, total: s.bonus, mult: s.mult };
    this.tallyT = 0;
    this.tallyStarted = false;
    this.emit({ type: 'roundClear', round: s.round, bonus: s.bonus, mult: s.mult });
    this.emit({ type: 'shake', amount: 0.3 });
  }

  // ================================================================ projectiles

  private updateProjectiles(dt: number): void {
    const s = this.s;
    const p = s.player;
    for (const pj of s.projectiles.slice()) {
      pj.age += dt;
      pj.pos.x += pj.dir.x * TRAP_SPEED * CELL * dt;
      pj.pos.y += pj.dir.y * TRAP_SPEED * CELL * dt;
      const cx = Math.floor(pj.pos.x / CELL);
      const cy = Math.floor(pj.pos.y / CELL);
      if (cx < 0 || cy < 0 || cx >= W || cy >= H) {
        this.popProjectile(pj, 'wall');
        continue;
      }
      if (s.grid[cy * W + cx]) {
        this.popProjectile(pj, 'bubble');
        continue;
      }
      if (p.state === 'alive' && p.invuln <= 0 && p.invincible <= 0 && s.phase === 'play') {
        if (Math.hypot(p.pos.x - pj.pos.x, p.pos.y - pj.pos.y) < TRAP_HIT_PLAYER) {
          this.popProjectile(pj, 'hit');
          this.trapPlayer();
          continue;
        }
      }
      for (const e of s.enemies) {
        if (e.id === pj.shooterId && pj.age < 0.4) continue;
        if (!this.isLethal(e)) continue;
        if (Math.hypot(e.pos.x - pj.pos.x, e.pos.y - pj.pos.y) < TRAP_HIT_ENEMY) {
          this.popProjectile(pj, 'hit');
          this.captureEnemy(e, ENEMY_TRAP_TIME, 'trapped');
          this.emit({ type: 'enemyTrapped', enemyId: e.id, kind: e.kind, pos: v(e.pos), shooterId: pj.shooterId });
          break;
        }
      }
    }
  }

  private popProjectile(pj: ProjectileState, reason: TrapPopReason): void {
    const i = this.s.projectiles.indexOf(pj);
    if (i < 0) return;
    this.s.projectiles.splice(i, 1);
    this.emit({ type: 'trapPop', projectileId: pj.id, pos: v(pj.pos), reason });
  }

  // ================================================================ bonuses

  private spawnAir(): void {
    const s = this.s;
    const r = this.rng.next();
    let prize: PrizeKind;
    if (r < 0.42) prize = 'letter';
    else if (r < 0.56) prize = 'capture';
    else if (r < 0.7) prize = 'invincible';
    else if (r < 0.82) prize = 'bouncy';
    else prize = 'points';
    const col = this.rng.int(1, W - 2);
    const x = (col + 0.5) * CELL;
    let letter = -1;
    let value = 0;
    if (prize === 'letter') {
      const missing: number[] = [];
      for (let i = 0; i < 5; i++) if (!s.extra[i]) missing.push(i);
      letter = missing.length ? this.rng.pick(missing) : this.rng.int(0, 4);
    } else if (prize === 'points') {
      value = this.rng.pick(AIR_POINT_VALUES);
    }
    const a = makeAir(this.id(), prize, x, letter, value);
    s.airs.push(a);
    this.airBaseX.set(a.id, x);
    this.emit({ type: 'airSpawn', airId: a.id, prize, letter, pos: v(a.pos) });
  }

  private updateAirs(dt: number): void {
    const s = this.s;
    const p = s.player;
    for (const a of s.airs.slice()) {
      a.age += dt;
      a.pos.y -= AIR_RISE_SPEED * dt;
      a.pos.x = (this.airBaseX.get(a.id) ?? a.pos.x) + Math.sin(a.age * AIR_SWAY_FREQ) * AIR_SWAY_PX;
      if (a.pos.y < -40) {
        s.airs.splice(s.airs.indexOf(a), 1);
        this.airBaseX.delete(a.id);
        continue;
      }
      if (this.isPlayerAlive() && s.phase === 'play' && Math.hypot(p.pos.x - a.pos.x, p.pos.y - a.pos.y) < PICKUP_DIST) this.collectAir(a, 'player');
    }
  }

  private collectAir(a: AirBubbleState, by: PickupBy): void {
    const s = this.s;
    const i = s.airs.indexOf(a);
    if (i < 0) return;
    s.airs.splice(i, 1);
    this.airBaseX.delete(a.id);
    this.emit({ type: 'pickup', airId: a.id, prize: a.prize, letter: a.letter, value: a.value, pos: v(a.pos), by });
    switch (a.prize) {
      case 'letter': {
        const li = Math.max(0, Math.min(4, a.letter));
        s.extra[li] = true;
        const complete = s.extra.every(Boolean);
        this.emit({ type: 'extraLetter', letter: li, complete });
        if (complete) this.extraComplete();
        else this.callout(EXTRA_LETTERS[li], 'collect E X T R A', 'power', COLOR.gold, 0.9, a.pos);
        break;
      }
      case 'capture':
        this.captureAll('powerup');
        this.callout('CAPTURE!', 'swim over a frozen fish to pop it', 'power', COLOR.trap, 1.4);
        break;
      case 'invincible':
        s.player.invincible = INVINCIBLE_TIME;
        this.emit({ type: 'invincible', duration: INVINCIBLE_TIME });
        this.callout('INVINCIBLE!', 'nothing can stop you', 'power', COLOR.gold, 1.2);
        break;
      case 'bouncy':
        this.bouncy();
        this.callout('BOUNCY BUBBLES!', 'new bouncers popped up', 'power', COLOR.power, 1.2);
        break;
      case 'points':
        this.bonusF += a.value;
        s.bonus = Math.ceil(this.bonusF - 1e-9);
        break;
    }
  }

  private extraComplete(): void {
    const s = this.s;
    s.extra = [false, false, false, false, false];
    s.lives += 1;
    s.score += EXTRA_LIFE_POINTS;
    this.checkHi();
    this.emit({ type: 'livesChanged', lives: s.lives, delta: 1 });
    this.emit({ type: 'extraLife', lives: s.lives, pos: v(s.player.pos) });
    this.emit({ type: 'points', points: EXTRA_LIFE_POINTS, total: s.score, pos: { x: s.player.pos.x, y: s.player.pos.y - 30 }, chain: 0, quiet: false });
    this.captureAll('extra');
    this.callout('EXTRA!', '+1 life  ·  10,000 points', 'great', COLOR.gold, 2.0);
  }

  /** Bouncy power-up (design change): inflate 4–5 new blue/purple bubbles in empty cells ≥ 2 from Clawd. */
  private bouncy(): void {
    const s = this.s;
    const p = s.player;
    const ph = here(p);
    const cand: Array<{ c: Cell; launch: number; r: number }> = [];
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const c = { x, y };
        const i = idx(c);
        if (s.grid[i] || this.reserve[i]) continue;
        if (cheb(c, ph) < BOUNCY_MIN_DIST || cheb(c, p.toCell) < BOUNCY_MIN_DIST) continue;
        let launch = 0;
        for (const d of DIRS) {
          const a = { x: c.x - d.x, y: c.y - d.y };
          const bb = { x: c.x + d.x, y: c.y + d.y };
          if (this.canWalk(a) && this.canWalk(bb)) launch++;
        }
        cand.push({ c, launch, r: this.rng.next() });
      }
    cand.sort((a, b) => (b.launch > 0 ? 1 : 0) - (a.launch > 0 ? 1 : 0) || a.r - b.r);
    const count = Math.min(cand.length, this.rng.int(BOUNCY_COUNT_MIN, BOUNCY_COUNT_MAX));
    const ids: number[] = [];
    const crushed: number[] = [];
    let chain = 0;
    for (let k = 0; k < count; k++) {
      const c = cand[k].c;
      // Crush fish standing there.
      for (const e of s.enemies.slice()) {
        if (this.isGone(e)) continue;
        if (sameCell(here(e), c) || (e.moving && sameCell(e.toCell, c))) {
          chain++;
          crushed.push(e.id);
          this.killEnemy(e, chain, 'inflate', { x: 0, y: 0 }, SQUISH_BASE * 2 ** (chain - 1));
        }
      }
      for (const pj of s.projectiles.slice()) {
        if (Math.floor(pj.pos.x / CELL) === c.x && Math.floor(pj.pos.y / CELL) === c.y) this.popProjectile(pj, 'bubble');
      }
      const kind: BubbleKind = k % 2 === 0 ? 'purple' : 'blue';
      const b = makeBubble(this.id(), kind, c, this.cos.next());
      b.inflated = true;
      b.bounces = b.maxBounces = BOUNCES[kind];
      this.addBubble(b);
      ids.push(b.id);
      this.emit({ type: 'inflate', bubbleId: b.id, kind, pos: v(b.pos) });
    }
    this.emit({ type: 'bouncy', bubbleIds: ids, crushedIds: crushed });
    this.fieldT = 0;
  }

  // ================================================================ jewels

  /**
   * Recompute jewel links / glow (DESIGN fix 1: touching jewels glow but stay
   * pushable) and lock + award the set only when every jewel is connected.
   */
  private refreshJewels(announce: boolean): void {
    const s = this.s;
    if (s.hurry) {
      s.jewels.links = [];
      return;
    }
    const js = s.bubbles.filter((b) => b.kind === 'jewel' && !b.moving);
    const links: Array<[number, number]> = [];
    const prev = new Set(s.jewels.links.map(([a, b]) => (a < b ? `${a}:${b}` : `${b}:${a}`)));
    const joined = new Set<number>();
    for (const j of js) {
      for (const d of [DIRS[0], DIRS[2]]) {
        const o = this.bubbleAt({ x: j.cell.x + d.x, y: j.cell.y + d.y });
        if (o && o.kind === 'jewel' && !o.moving) {
          links.push([j.id, o.id]);
          joined.add(j.id);
          joined.add(o.id);
        }
      }
    }
    for (const b of s.bubbles) if (b.kind === 'jewel') b.joined = joined.has(b.id) || b.locked;
    s.jewels.links = links;
    if (s.jewels.done) return;
    if (announce) {
      const fresh = links.filter(([a, b]) => !prev.has(a < b ? `${a}:${b}` : `${b}:${a}`));
      if (fresh.length) {
        const ids = [...new Set(fresh.flat())];
        let x = 0;
        let y = 0;
        for (const id of ids) {
          const b = this.bubbleById.get(id)!;
          x += b.pos.x;
          y += b.pos.y;
        }
        this.emit({ type: 'jewelTouch', ids, pos: { x: x / ids.length, y: y / ids.length } });
      }
    }
    if (js.length < 2 || js.length < this.cfg.jewels) return;
    // All jewels in one connected group?
    const seen = new Set<number>([js[0].id]);
    const queue = [js[0]];
    while (queue.length) {
      const j = queue.pop()!;
      for (const d of DIRS) {
        const o = this.bubbleAt({ x: j.cell.x + d.x, y: j.cell.y + d.y });
        if (o && o.kind === 'jewel' && !o.moving && !seen.has(o.id)) {
          seen.add(o.id);
          queue.push(o);
        }
      }
    }
    if (seen.size < js.length) return;
    if (!announce) return; // only a push can complete the set
    s.jewels.done = true;
    let onWall = false;
    let cx = 0;
    let cy = 0;
    for (const j of js) {
      j.locked = true;
      j.joined = true;
      if (isBorder(j.cell)) onWall = true;
      cx += j.pos.x;
      cy += j.pos.y;
    }
    const pos = { x: cx / js.length, y: cy / js.length };
    const pts = onWall ? JEWEL_WALL_POINTS : jewelBonus(s.round);
    this.emit({ type: 'jewelsComplete', ids: js.map((j) => j.id), pos, points: pts, onWall });
    this.award(pts, { x: pos.x, y: pos.y - 24 }, 4, false);
    this.callout('JEWEL BONUS!', `${(pts * s.mult).toLocaleString('en-US')} points${onWall ? '  (on the wall)' : ''}`, 'great', COLOR.jewel, 2.0, pos);
    this.emit({ type: 'shake', amount: 0.4 });
    this.captureAll('jewels');
    if (this.remainingEnemies() <= SURPRISE_WHIRL_MAX_LEFT) this.surpriseWhirl();
  }

  private surpriseWhirl(): void {
    const s = this.s;
    const pc = here(s.player);
    let best: Cell | null = null;
    let bd = -1;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const c = { x, y };
        if (s.grid[idx(c)] || this.reserve[idx(c)] || this.cellHasCharacter(c)) continue;
        const d = manhattan(c, pc);
        if (d > bd) {
          bd = d;
          best = c;
        }
      }
    if (!best) return;
    const e = this.spawnEnemy('whirl', best, true);
    this.emit({ type: 'hatch', enemyId: e.id, kind: 'whirl', pos: v(e.pos), cell: { ...best }, surprise: true });
    this.callout('SURPRISE!', `a ${ENEMY_INFO.whirl.name} burst out of the jewels`, 'danger', 0xff6b8f, 1.6, e.pos);
    this.announce(e);
  }

  // ================================================================ scoring

  private award(points: number, pos: Vec2, chain: number, quiet: boolean): void {
    const s = this.s;
    const total = points * s.mult;
    s.score += total;
    this.emit({ type: 'points', points: total, total: s.score, pos: v(pos), chain, quiet });
    this.checkHi();
  }

  private checkHi(): void {
    const s = this.s;
    if (s.demo) return;
    if (s.score > s.hiScore) {
      s.hiScore = s.score;
      if (!this.hiAnnounced && this.startHi > 0) {
        this.hiAnnounced = true;
        this.emit({ type: 'newHiScore', score: s.score });
        this.callout('NEW HIGH SCORE!', 'keep it going', 'great', COLOR.gold, 1.6);
      }
    }
  }

  private bumpMult(n: number): void {
    const s = this.s;
    const before = s.mult;
    s.mult = Math.min(MULT_MAX, s.mult + n);
    if (s.mult !== before) {
      this.emit({ type: 'multiplierUp', mult: s.mult });
      this.callout(`x${s.mult} MULTIPLIER`, 'every point is multiplied', 'power', COLOR.mult, 1.4);
    }
  }

  private resetMult(): void {
    if (this.s.mult !== 1) {
      this.s.mult = 1;
      this.emit({ type: 'multiplierReset' });
    }
  }

  // ================================================================ danger floor

  private updateDanger(): void {
    const s = this.s;
    s.danger.length = 0;
    for (const b of s.bubbles) {
      if (b.fuse < 0 || b.blastRadius === 0) continue;
      const r = b.blastRadius;
      for (let y = b.cell.y - r; y <= b.cell.y + r; y++)
        for (let x = b.cell.x - r; x <= b.cell.x + r; x++) {
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          s.danger.push({
            cell: { x, y },
            bubbleId: b.id,
            radius: r,
            fuse: b.fuse,
            progress: b.fuseTotal > 0 ? Math.min(1, Math.max(0, 1 - b.fuse / b.fuseTotal)) : 0,
          });
        }
    }
  }
}
