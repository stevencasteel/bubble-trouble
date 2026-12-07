/**
 * src/sim/mock.ts — the "gallery" (?gallery=1): an animated, hand-placed
 * GameState that shows every visual case at once, plus a looping schedule of
 * one-shot events, so render/audio agents can iterate without the real sim.
 *
 * Owner: sim agent. Render agents: if you need another case in the gallery,
 * ask the orchestrator rather than editing this file (several of you read it).
 *
 * Layout (cells, x→ / y↓):
 *   y0  white, blue, purple(2), purple(1 left), dyn, bigdyn, jewel, jewel+jewel joined,
 *       ·, eggs: gnasher dormant (colour reveal fading in/out), voltz running the
 *       FULL schedule in a loop (dormant → scheduled wait, cracks 0→0.75 →
 *       hatching shake → 'hatch'), spitz scheduled (progress 0.3), whirl
 *       scheduled (0.6), spitz hatching loop (0.75 → 1)
 *   y1  three locked jewels (a completed set, linked)
 *   y2  Clawd poses: right, left, up, down, trapped, invincible, invuln blink, panic,
 *       crushed, dying (loops), pushing (loops), then the live `player` walks x11..14
 *   y3..y6  one row per enemy kind (gnasher, voltz, spitz, whirl), columns:
 *       hatching, wander, chase, windup-push, windup-pop, charge, rest, stunned,
 *       captured, trapped, squished
 *   (13,5)  lit bigdyn: radius-2 danger floor over x11..14, y3..7 (loops + explode event)
 *   y7  a Spitz trap bubble flying right
 *   y8  air bubbles: E X T R A, capture, invincible, bouncy, points
 *   (12,9)  lit dyn: radius-1 danger floor (loops, offset phase)
 *   y9  purple bubble sliding and bouncing with one squished gnasher on its front
 *   y10 white bubble sliding with two squished fish stacked on its front
 *
 * Events: every SimEvent type is emitted in turn (one every
 * GALLERY_EVENT_EVERY seconds, ~40 s per full cycle, order of
 * SIM_EVENT_TYPES) with plausible payloads; the table is exhaustive at
 * compile time. Ids in gallery events are -1 unless noted.
 * `window.__game.events` / `eventCounts` show what fired.
 */

import {
  AIR_POINT_VALUES,
  CELL,
  ENEMY_KINDS,
  FUSE_TIME,
  HATCH_SHAKE,
  INVINCIBLE_TIME,
  PLAYER_SPEED,
  BUBBLE_SPEED,
  PLAYER_TRAP_TIME,
  CAPTURE_TIME,
  ENEMY_TRAP_TIME,
  STUN_TIME,
  EGG_REVEAL,
  ATTACH_OFFSET,
  ATTACH_SPACING,
  DEATH_TIME,
  SPITZ_CHARGE_TIME,
  WHIRL_REST_TIME,
  ENEMY_PARAMS,
  HATCH_GROW,
  EGG_CRACK_SCHEDULED,
  roundName,
  biomeForRound,
} from './constants';
import { EventQueue, SIM_EVENT_TYPES, type SimEvent, type SimEventOf, type SimEventType } from './events';
import type { SimSource } from './game';
import { center, idx } from './grid';
import type { SimInput } from './input';
import { makeAir, makeBubble, makeEggInfo, makeEmptyState, makeEnemy, makePlayer, makeProjectile, refreshCapture, refreshRoster, snapshotPrev } from './state';
import type { BubbleKind, BubbleState, Cell, EnemyKind, EnemyMode, EnemyState, GameState, PlayerState } from './types';

const ENEMY_COLUMNS: EnemyMode[] = [
  'hatching', 'wander', 'chase', 'windup', 'windup', 'charge', 'rest', 'stunned', 'captured', 'trapped', 'squished',
];

const frac = (x: number) => x - Math.floor(x);

/** Seconds between gallery events. */
export const GALLERY_EVENT_EVERY = 0.6;

/** One maker per event type (compile-time exhaustive); may return extra follow-up events. */
type EventMakers = { [K in SimEventType]: (s: GameState) => [SimEventOf<K>, ...SimEvent[]] };

export class Gallery implements SimSource {
  readonly events = new EventQueue<SimEvent>();
  private s: GameState;
  private t = 0;
  private nextId = 2;
  private posesStatic: PlayerState[] = [];
  private poseDying!: PlayerState;
  private posePush!: PlayerState;
  private poseTrapped!: PlayerState;
  private poseInvincible!: PlayerState;
  private poseInvuln!: PlayerState;
  private enemyRows: EnemyState[][] = [];
  private bigDyn!: BubbleState;
  private dyn!: BubbleState;
  private eggs: BubbleState[] = [];
  private slideA!: BubbleState;
  private slideB!: BubbleState;
  private carriedA: EnemyState[] = [];
  private carriedB: EnemyState[] = [];
  private makers!: EventMakers;
  private nextEventAt = 0.5;
  private scheduleIndex = 0;
  private chain = 1;

  constructor(round = 3) {
    const s = makeEmptyState(7);
    this.s = s;
    s.phase = 'play';
    s.round = round;
    s.roundName = roundName(round);
    s.biome = biomeForRound(round);
    s.score = 123450;
    s.hiScore = 250000;
    s.mult = 3;
    s.lives = 3;
    s.bonus = 6200;
    s.bonusStart = 6500;
    s.extra = [true, false, true, false, false];
    s.seen = { gnasher: true, voltz: true, spitz: true, whirl: false };
    this.build();
    this.buildSchedule();
    this.update(0);
  }

  get state(): GameState {
    return this.s;
  }

  drainEvents(): SimEvent[] {
    return this.events.drain();
  }

  private id(): number {
    return this.nextId++;
  }

  private bubble(kind: BubbleKind, x: number, y: number, inGrid = true): BubbleState {
    const b = makeBubble(this.id(), kind, { x, y }, frac(x * 0.37 + y * 0.61));
    b.age = 10;
    this.s.bubbles.push(b);
    if (inGrid) this.s.grid[idx(b.cell)] = b.id;
    return b;
  }

  private enemy(kind: EnemyKind, x: number, y: number, state: EnemyMode): EnemyState {
    const e = makeEnemy(this.id(), kind, { x, y }, frac(x * 0.73 + y * 0.29));
    e.state = state;
    e.speed = ENEMY_PARAMS[kind].speed;
    this.s.enemies.push(e);
    return e;
  }

  private pose(x: number, y: number, face: { x: number; y: number }): PlayerState {
    const p = makePlayer({ x, y }, this.id());
    p.facing = { ...face };
    this.s.extraPlayers.push(p);
    return p;
  }

  private build(): void {
    const s = this.s;
    // Row 0: bubble kinds.
    this.bubble('white', 0, 0);
    this.bubble('blue', 1, 0);
    this.bubble('purple', 2, 0);
    this.bubble('purple', 3, 0).bounces = 1;
    this.bubble('dyn', 4, 0);
    this.bubble('bigdyn', 5, 0);
    this.bubble('jewel', 6, 0);
    const j1 = this.bubble('jewel', 7, 0);
    const j2 = this.bubble('jewel', 8, 0);
    j1.joined = j2.joined = true;
    const eggKinds: EnemyKind[] = ['gnasher', 'voltz', 'spitz', 'whirl', 'spitz'];
    eggKinds.forEach((k, i) => {
      const b = this.bubble('egg', 10 + i, 0);
      b.egg = makeEggInfo(k, i, 0);
      this.eggs.push(b);
    });
    // Row 1: completed (locked) jewel set.
    const locked = [this.bubble('jewel', 0, 1), this.bubble('jewel', 1, 1), this.bubble('jewel', 2, 1)];
    for (const j of locked) j.joined = j.locked = true;
    s.jewels = {
      total: 3,
      links: [
        [j1.id, j2.id],
        [locked[0].id, locked[1].id],
        [locked[1].id, locked[2].id],
      ],
      done: false,
    };
    // Row 2: Clawd poses.
    const R = { x: 1, y: 0 }, L = { x: -1, y: 0 }, U = { x: 0, y: -1 }, D = { x: 0, y: 1 };
    this.posesStatic.push(this.pose(0, 2, R), this.pose(1, 2, L), this.pose(2, 2, U), this.pose(3, 2, D));
    this.poseTrapped = this.pose(4, 2, D);
    this.poseTrapped.state = 'trapped';
    this.poseInvincible = this.pose(5, 2, R);
    this.poseInvuln = this.pose(6, 2, D);
    const panic = this.pose(7, 2, L);
    panic.panic = 1;
    const crushed = this.pose(8, 2, R);
    crushed.state = 'crushed';
    crushed.squashDir = { x: 1, y: 0 };
    this.poseDying = this.pose(9, 2, D);
    this.poseDying.state = 'dying';
    this.posePush = this.pose(10, 2, R);
    s.player = makePlayer({ x: 11, y: 2 });
    // Rows 3-6: enemies × states.
    ENEMY_KINDS.forEach((kind, row) => {
      const list: EnemyState[] = [];
      ENEMY_COLUMNS.forEach((st, col) => {
        const e = this.enemy(kind, col, 3 + row, st);
        if (st === 'windup') {
          const push = col === 3;
          e.windup = { push, dir: { x: 0, y: -1 }, bubbleId: -1 };
          e.facing = { x: 0, y: -1 };
          e.stateTotal = push ? ENEMY_PARAMS[kind].pushWind : ENEMY_PARAMS[kind].popWind;
        } else if (st === 'charge') {
          e.aim = { dir: { x: 1, y: 0 }, cells: 4 };
          e.stateTotal = SPITZ_CHARGE_TIME;
        } else if (st === 'rest') e.stateTotal = WHIRL_REST_TIME;
        else if (st === 'stunned') e.stateTotal = STUN_TIME;
        else if (st === 'captured') e.stateTotal = CAPTURE_TIME;
        else if (st === 'trapped') e.stateTotal = ENEMY_TRAP_TIME;
        else if (st === 'hatching') e.stateTotal = HATCH_GROW;
        else if (st === 'squished') e.squashDir = { x: 1, y: 0 };
        list.push(e);
      });
      this.enemyRows.push(list);
    });
    // Lit dynamite.
    this.bigDyn = this.bubble('bigdyn', 13, 5);
    this.dyn = this.bubble('dyn', 12, 9);
    // Trap bubble.
    s.projectiles.push(makeProjectile(this.id(), CELL * 0.5, CELL * 7.5, { x: 1, y: 0 }, -1));
    // Air bubbles.
    for (let i = 0; i < 5; i++) s.airs.push(makeAir(this.id(), 'letter', (i + 0.5) * CELL, i));
    s.airs.push(makeAir(this.id(), 'capture', 5.5 * CELL));
    s.airs.push(makeAir(this.id(), 'invincible', 6.5 * CELL));
    s.airs.push(makeAir(this.id(), 'bouncy', 7.5 * CELL));
    s.airs.push(makeAir(this.id(), 'points', 8.5 * CELL, -1, AIR_POINT_VALUES[4]));
    // Sliding bubbles with squished fish.
    this.slideA = this.bubble('purple', 0, 9, false);
    this.slideA.moving = true;
    this.slideA.byPlayer = true;
    this.slideA.pusherId = 1;
    this.slideB = this.bubble('white', 9, 10, false);
    this.slideB.moving = true;
    this.carriedA = [this.enemy('gnasher', 0, 9, 'squished')];
    this.carriedB = [this.enemy('voltz', 9, 10, 'squished'), this.enemy('spitz', 9, 10, 'squished')];
    this.slideA.attached = this.carriedA.map((e) => e.id);
    this.slideB.attached = this.carriedB.map((e) => e.id);
    this.carriedA.forEach((e, i) => ((e.attachedTo = this.slideA.id), (e.attachIndex = i)));
    this.carriedB.forEach((e, i) => ((e.attachedTo = this.slideB.id), (e.attachIndex = i)));
    this.slideA.kills = 1;
    this.slideB.kills = 2;
    refreshRoster(s);
  }

  private buildSchedule(): void {
    const at = (x: number, y: number) => center({ x, y });
    const R = { x: 1, y: 0 };
    const U = { x: 0, y: -1 };
    const cells = (cx: number, cy: number, r: number): Cell[] => {
      const out: Cell[] = [];
      for (let y = cy - r; y <= cy + r; y++) for (let x = cx - r; x <= cx + r; x++) if (x >= 0 && y >= 0 && x < 15 && y < 11) out.push({ x, y });
      return out;
    };
    const WORDS = ['', 'SQUISH!', 'DOUBLE!', 'TRIPLE SQUISH!', 'FISH FRY!'];
    this.makers = {
      launch: () => [{ type: 'launch', bubbleId: -1, kind: 'white', pos: at(10, 7), dir: R, byPlayer: true, pusherId: 1 }],
      bounce: () => [{ type: 'bounce', bubbleId: -1, kind: 'blue', pos: at(14, 7), dir: { x: -1, y: 0 }, bouncesLeft: 0 }],
      impact: () => [{ type: 'impact', bubbleId: -1, pos: at(14, 7), dir: R, struckId: -1, wall: true, side: 'right' }],
      stop: () => [{ type: 'stop', bubbleId: -1, kind: 'white', pos: at(10, 7), dir: R }],
      pop: (s) => [
        { type: 'pop', bubbleId: -1, kind: 'white', pos: at(9, 0), byPlayer: true, cause: 'push' },
        { type: 'points', points: 10 * s.mult, total: s.score, pos: at(9, 0), chain: 0, quiet: true },
      ],
      bubbleKindChanged: () => [{ type: 'bubbleKindChanged', bubbleId: -1, from: 'jewel', to: 'white', pos: at(6, 1) }],
      bubbleRelocated: () => [{ type: 'bubbleRelocated', bubbleId: -1, kind: 'jewel', from: at(7, 5), to: at(9, 1) }],
      clunk: () => [{ type: 'clunk', bubbleId: -1, pos: at(6, 0), dir: U }],
      whiff: () => [{ type: 'whiff', pos: at(11, 1), dir: R }],
      inflate: () => [{ type: 'inflate', bubbleId: -1, kind: 'blue', pos: at(4, 1) }],
      fuseLit: () => [{ type: 'fuseLit', bubbleId: -1, pos: at(4, 0), fuse: FUSE_TIME, chained: false }],
      explode: () => [
        { type: 'explode', bubbleId: -1, pos: at(10, 8), cell: { x: 10, y: 8 }, radius: 1, cells: cells(10, 8, 1) },
        { type: 'shake', amount: 0.7 },
        { type: 'flash', color: 0xffb366, alpha: 0.25 },
      ],
      hatchWarn: () => [{ type: 'hatchWarn', bubbleId: -1, eggType: 'voltz', pos: at(11, 0) }],
      eggCracked: (s) => [
        { type: 'eggCracked', bubbleId: -1, eggType: 'spitz', pos: at(14, 1), byPlayer: true, points: 500 },
        { type: 'points', points: 500 * s.mult, total: s.score, pos: at(14, 1), chain: 0, quiet: false },
      ],
      hatch: () => [{ type: 'hatch', enemyId: -1, kind: 'gnasher', pos: at(12, 1), cell: { x: 12, y: 1 }, surprise: false }],
      firstEncounter: () => [{ type: 'firstEncounter', enemyId: -1, kind: 'whirl', pos: at(13, 1) }],
      squish: (s) => {
        const pos = at(9, 1);
        const pts = 200 * 2 ** (this.chain - 1);
        const out: [SimEventOf<'squish'>, ...SimEvent[]] = [
          { type: 'squish', enemyId: -1, kind: 'gnasher', bubbleId: -1, pos, dir: R, chain: this.chain, points: pts },
          { type: 'points', points: pts * s.mult, total: s.score, pos: { x: pos.x, y: pos.y - 18 }, chain: this.chain, quiet: false },
          { type: 'shake', amount: 0.3 + 0.1 * this.chain },
        ];
        if (this.chain >= 2) out.push({ type: 'callout', text: WORDS[this.chain], sub: `chain x${this.chain}`, tone: 'great', color: 0xffd166, duration: 1.2, pos });
        this.chain = (this.chain % 4) + 1;
        return out;
      },
      splat: () => [{ type: 'splat', targetId: -1, kind: 'voltz', pos: at(10, 10), dir: R }],
      enemyKilled: (s) => [
        { type: 'enemyKilled', enemyId: -1, kind: 'spitz', pos: at(12, 7), dir: R, cause: 'blast', chain: 1, points: 200 },
        { type: 'points', points: 200 * s.mult, total: s.score, pos: at(12, 7), chain: 1, quiet: false },
      ],
      windup: () => [{ type: 'windup', enemyId: -1, kind: 'voltz', pos: at(3, 4), dir: U, push: true, duration: ENEMY_PARAMS.voltz.pushWind }],
      trapCharge: () => [{ type: 'trapCharge', enemyId: -1, pos: at(5, 5), dir: R, duration: SPITZ_CHARGE_TIME }],
      trapFire: () => [{ type: 'trapFire', projectileId: -1, enemyId: -1, pos: at(5, 5), dir: R }],
      trapPop: () => [{ type: 'trapPop', projectileId: -1, pos: at(10, 7), reason: 'wall' }],
      enemyTrapped: () => [{ type: 'enemyTrapped', enemyId: -1, kind: 'gnasher', pos: at(9, 3), shooterId: -1 }],
      enemyRest: () => [{ type: 'enemyRest', enemyId: -1, pos: at(6, 6) }],
      stun: () => [{ type: 'stun', enemyId: -1, pos: at(7, 3) }],
      capture: () => [{ type: 'capture', enemyIds: [], origin: at(5, 8), reason: 'powerup' }],
      release: () => [{ type: 'release', enemyId: -1, pos: at(8, 4) }],
      enemyRelocated: () => [{ type: 'enemyRelocated', enemyId: -1, kind: 'whirl', from: at(8, 6), to: at(13, 9) }],
      wallThump: () => [
        { type: 'wallThump', side: 'left', pos: at(0, 7), dir: { x: -1, y: 0 }, stunnedIds: [] },
        { type: 'shake', amount: 0.35 },
      ],
      playerBlocked: () => [{ type: 'playerBlocked', dir: U, pos: at(2, 2), byBubbleId: -1 }],
      playerTrapped: () => [{ type: 'playerTrapped', pos: at(4, 2) }],
      playerWriggle: () => [{ type: 'playerWriggle', pos: at(4, 2) }],
      playerFreed: () => [{ type: 'playerFreed', pos: at(4, 2) }],
      playerCrushed: () => [{ type: 'playerCrushed', pos: at(8, 2), dir: R, bubbleId: -1 }],
      playerDied: () => [
        { type: 'playerDied', pos: at(9, 2), cause: 'enemy', killerId: -1 },
        { type: 'shake', amount: 0.8 },
      ],
      respawn: (s) => [{ type: 'respawn', pos: at(7, 5), lives: s.lives }],
      livesChanged: (s) => [{ type: 'livesChanged', lives: s.lives, delta: 1 }],
      airSpawn: () => [{ type: 'airSpawn', airId: -1, prize: 'capture', letter: -1, pos: at(5, 10) }],
      pickup: () => [{ type: 'pickup', airId: -1, prize: 'letter', letter: 2, value: 0, pos: at(9, 8), by: 'player' }],
      extraLetter: () => [{ type: 'extraLetter', letter: 3, complete: false }],
      extraLife: (s) => [{ type: 'extraLife', lives: s.lives, pos: at(11, 2) }],
      invincible: () => [{ type: 'invincible', duration: INVINCIBLE_TIME }],
      bouncy: () => [{ type: 'bouncy', bubbleIds: [], crushedIds: [] }],
      jewelTouch: () => [{ type: 'jewelTouch', ids: [], pos: { x: 7.5 * CELL + 30, y: 0.5 * CELL } }],
      jewelsComplete: (s) => [
        { type: 'jewelsComplete', ids: [], pos: at(1, 1), points: 7000, onWall: false },
        { type: 'points', points: 7000 * s.mult, total: s.score, pos: at(1, 1), chain: 4, quiet: false },
        { type: 'callout', text: 'JEWEL BONUS!', sub: `${7000 * s.mult} points`, tone: 'great', color: 0x7dffc6, duration: 2 },
      ],
      points: (s) => [{ type: 'points', points: 800, total: s.score, pos: at(6, 8), chain: 0, quiet: false }],
      multiplierUp: () => [{ type: 'multiplierUp', mult: 4 }],
      multiplierReset: () => [{ type: 'multiplierReset' }],
      bonusLow: (s) => [{ type: 'bonusLow', bonus: Math.min(999, s.bonus) }],
      hurryStart: () => [
        { type: 'hurryStart' },
        { type: 'callout', text: 'HURRY UP!', sub: 'no more eggs will hatch', tone: 'danger', color: 0xff5a47, duration: 1.6 },
      ],
      roundIntro: (s) => [{ type: 'roundIntro', round: s.round, name: s.roundName, biome: s.biome }],
      roundGo: (s) => [{ type: 'roundGo', round: s.round }],
      roundClear: (s) => [{ type: 'roundClear', round: s.round, bonus: s.bonus, mult: s.mult }],
      tallyTick: (s) => [{ type: 'tallyTick', left: 1200, added: 40 * s.mult, score: s.score, progress: 0.6 }],
      tallyDone: () => [{ type: 'tallyDone', total: 18600, big: true }],
      gameOver: (s) => [{ type: 'gameOver', score: s.score, round: s.round, newHi: false }],
      newHiScore: (s) => [{ type: 'newHiScore', score: s.score }],
      callout: () => [{ type: 'callout', text: 'FISH FRY!', sub: 'four in one push', tone: 'great', color: 0xffd166, duration: 1.4, pos: at(7, 9) }],
      shake: () => [{ type: 'shake', amount: 0.5 }],
      hitstop: () => [{ type: 'hitstop', seconds: 0.06 }],
      flash: () => [{ type: 'flash', color: 0xffffff, alpha: 0.2 }],
    };
  }

  /** Emit the gallery events for one type (also usable from tests). */
  emitSample(type: SimEventType): void {
    const make = this.makers[type] as (s: GameState) => SimEvent[];
    for (const ev of make(this.s)) this.events.push(ev);
  }

  step(dt: number, _input: SimInput): void {
    this.update(dt);
  }

  private update(dt: number): void {
    const s = this.s;
    snapshotPrev(s);
    this.t += dt;
    const t = this.t;
    s.time = t;
    s.tick++;
    s.phaseT = t;
    s.bonus = Math.max(0, Math.round(6200 - ((t * 40) % 6000)));
    for (const b of s.bubbles) b.age += dt;

    // Eggs (EggInfo schedule in types.ts).
    const [eg, ev, es, ew, ed] = this.eggs;
    eg.egg!.reveal = EGG_REVEAL * (0.5 + 0.5 * Math.sin(t * 1.5));
    this.eggCycle(ev, t, dt);
    this.eggAt(es, 0.3);
    this.eggAt(ew, 0.6);
    const loopD = HATCH_SHAKE + 0.6;
    const hp = frac(t / loopD) * loopD;
    ed.egg!.hatching = hp < HATCH_SHAKE;
    ed.egg!.hatchIn = 0;
    ed.egg!.hatchWait = 1;
    ed.egg!.progress = ed.egg!.hatching ? EGG_CRACK_SCHEDULED + (1 - EGG_CRACK_SCHEDULED) * (hp / HATCH_SHAKE) : EGG_CRACK_SCHEDULED;
    const prevHp = frac((t - dt) / loopD) * loopD;
    if (dt > 0 && prevHp < HATCH_SHAKE && hp >= HATCH_SHAKE) {
      this.events.push({ type: 'hatch', enemyId: -1, kind: ed.egg!.type, pos: { ...ed.pos }, cell: { ...ed.cell }, surprise: false });
    }

    // Clawd poses.
    for (const p of [...this.posesStatic, this.poseTrapped, this.poseInvincible, this.poseInvuln, this.poseDying, this.posePush]) {
      p.push.t += dt;
    }
    this.poseTrapped.trapped = PLAYER_TRAP_TIME * (1 - frac(t / 2.4));
    this.poseTrapped.wriggleT = frac(t * 2.5) * 0.4;
    this.poseInvincible.invincible = INVINCIBLE_TIME * (1 - frac(t / 8)) + 0.5;
    this.poseInvuln.invuln = 2.2 * (1 - frac(t / 2.6));
    this.poseDying.deathT = frac(t / (DEATH_TIME + 0.6)) * (DEATH_TIME + 0.6);
    const pp = frac(t / 1.2) * 1.2;
    this.posePush.push = { t: pp, dir: { x: 1, y: 0 }, result: 'push' };
    this.posePush.anticipation = pp > 0.9 ? (pp - 0.9) / 0.3 : 0;
    // The live player walks x11..x14 on row 2.
    const p = s.player;
    const span = 3 * CELL;
    const walkT = (t * PLAYER_SPEED * CELL) % (span * 2);
    const fwd = walkT < span;
    p.pos.x = 11.5 * CELL + (fwd ? walkT : span * 2 - walkT);
    p.pos.y = 2.5 * CELL;
    p.moving = true;
    p.moveDir = { x: fwd ? 1 : -1, y: 0 };
    p.facing = { ...p.moveDir };
    p.distance = t * PLAYER_SPEED * CELL;
    p.cell = { x: Math.floor(p.pos.x / CELL), y: 2 };
    p.target.action = 'none';

    // Enemies.
    this.enemyRows.forEach((row) => {
      row.forEach((e, col) => {
        const st = ENEMY_COLUMNS[col];
        const c = center({ x: col, y: e.cell.y });
        e.stateT = st === 'hatching' ? frac(t / 1.2) * 1.2 : t;
        e.berserk = false;
        if (st === 'wander' || st === 'chase') {
          const k = Math.sin(t * (st === 'chase' ? 3 : 1.6) + e.phase * 6);
          e.pos.x = c.x + k * 14;
          e.moving = true;
          e.moveDir = { x: Math.cos(t * (st === 'chase' ? 3 : 1.6) + e.phase * 6) >= 0 ? 1 : -1, y: 0 };
          e.facing = { ...e.moveDir };
          e.distance = t * e.speed * CELL;
        } else {
          e.pos.x = c.x;
          e.moving = false;
        }
        if (e.stateTotal > 0) {
          const loop = e.stateTotal + 0.5;
          const lt = frac(t / loop) * loop;
          e.stateT = Math.min(lt, e.stateTotal);
          e.stateLeft = Math.max(0, e.stateTotal - lt);
        }
      });
    });

    // Lit dynamite loops; explode event on wrap.
    this.loopFuse(this.bigDyn, t, 0, dt);
    this.loopFuse(this.dyn, t, 1.1, dt);
    s.danger.length = 0;
    for (const b of [this.bigDyn, this.dyn]) {
      const r = b.blastRadius as 1 | 2;
      for (let y = b.cell.y - r; y <= b.cell.y + r; y++)
        for (let x = b.cell.x - r; x <= b.cell.x + r; x++)
          if (x >= 0 && y >= 0 && x < 15 && y < 11)
            s.danger.push({ cell: { x, y }, bubbleId: b.id, radius: r, fuse: b.fuse, progress: 1 - b.fuse / FUSE_TIME });
    }

    // Projectile flies right along row 7, loops.
    const pr = s.projectiles[0];
    pr.age = t;
    pr.pos.x = CELL * 0.5 + ((t * 8 * CELL) % (CELL * 10));

    // Air bubbles bob in place on row 8.
    s.airs.forEach((a, i) => {
      a.age = t + i * 0.3;
      a.pos.x = (i + 0.5) * CELL + Math.sin(a.age * 1.7) * 6;
      a.pos.y = 8.5 * CELL + Math.sin(a.age * 2.1) * 4;
    });

    // Sliding bubbles with squished fish.
    this.slide(this.slideA, this.carriedA, t, 0, 9);
    this.slide(this.slideB, this.carriedB, t + 0.37, 1, 10);

    // HUD-ish values (captured + trapped columns drive the frozen bar).
    refreshCapture(s);
    refreshRoster(s);

    // Scheduled one-shots: every event type in turn.
    if (t >= this.nextEventAt) {
      this.emitSample(SIM_EVENT_TYPES[this.scheduleIndex % SIM_EVENT_TYPES.length]);
      this.scheduleIndex++;
      this.nextEventAt = t + GALLERY_EVENT_EVERY;
    }
  }

  /** Static scheduled egg at a given crack progress (< EGG_CRACK_SCHEDULED). */
  private eggAt(b: BubbleState, progress: number): void {
    const egg = b.egg!;
    egg.hatchWait = 4;
    egg.hatchIn = egg.hatchWait * (1 - progress / EGG_CRACK_SCHEDULED);
    egg.progress = progress;
    egg.hatching = false;
  }

  /** Full schedule loop: 0.6 s dormant → 2.4 s wait → HATCH_SHAKE → 'hatch' → 0.6 s gone. */
  private eggCycle(b: BubbleState, t: number, dt: number): void {
    const egg = b.egg!;
    const DORM = 0.6, WAIT = 2.4, GONE = 0.6;
    const loop = DORM + WAIT + HATCH_SHAKE + GONE;
    const lt = frac(t / loop) * loop;
    const prev = frac((t - dt) / loop) * loop;
    b.spawnDelay = 0;
    if (lt < DORM) {
      egg.hatchIn = -1;
      egg.hatchWait = 0;
      egg.hatching = false;
      egg.progress = 0;
    } else if (lt < DORM + WAIT) {
      egg.hatchWait = WAIT;
      egg.hatchIn = DORM + WAIT - lt;
      egg.hatching = false;
      egg.progress = EGG_CRACK_SCHEDULED * (1 - egg.hatchIn / WAIT);
    } else if (lt < DORM + WAIT + HATCH_SHAKE) {
      egg.hatchIn = 0;
      egg.hatching = true;
      egg.progress = EGG_CRACK_SCHEDULED + (1 - EGG_CRACK_SCHEDULED) * ((lt - DORM - WAIT) / HATCH_SHAKE);
    } else {
      // Hatched: hide the egg briefly (a real game removes the bubble).
      egg.hatching = false;
      egg.progress = 1;
      b.spawnDelay = 1;
    }
    if (dt > 0 && prev < DORM + WAIT && lt >= DORM + WAIT) {
      this.events.push({ type: 'hatchWarn', bubbleId: b.id, eggType: egg.type, pos: { ...b.pos } });
    }
    if (dt > 0 && prev < DORM + WAIT + HATCH_SHAKE && lt >= DORM + WAIT + HATCH_SHAKE) {
      this.events.push({ type: 'hatch', enemyId: -1, kind: egg.type, pos: { ...b.pos }, cell: { ...b.cell }, surprise: false });
    }
  }

  private loopFuse(b: BubbleState, t: number, offset: number, dt: number): void {
    const loop = FUSE_TIME + 0.8;
    const lt = frac((t + offset) / loop) * loop;
    const prev = frac((t + offset - dt) / loop) * loop;
    b.fuseTotal = FUSE_TIME;
    b.fuse = lt < FUSE_TIME ? FUSE_TIME - lt : -1;
    if (dt > 0 && prev < FUSE_TIME && lt >= FUSE_TIME) {
      const r = b.blastRadius as 1 | 2;
      const cells: Cell[] = [];
      for (let y = b.cell.y - r; y <= b.cell.y + r; y++)
        for (let x = b.cell.x - r; x <= b.cell.x + r; x++) if (x >= 0 && y >= 0 && x < 15 && y < 11) cells.push({ x, y });
      this.events.push({ type: 'explode', bubbleId: b.id, pos: { ...b.pos }, cell: { ...b.cell }, radius: r, cells });
      this.events.push({ type: 'shake', amount: r === 2 ? 1.0 : 0.7 });
      this.events.push({ type: 'flash', color: r === 2 ? 0xcc80ff : 0xffb366, alpha: 0.25 });
    }
    if (dt > 0 && prev > lt) {
      this.events.push({ type: 'fuseLit', bubbleId: b.id, pos: { ...b.pos }, fuse: FUSE_TIME, chained: false });
    }
  }

  /** Bubble slides x0→x9 and back on `row`, bouncing at each end; fish ride its front. */
  private slide(b: BubbleState, carried: EnemyState[], t: number, _i: number, row: number): void {
    const span = 9 * CELL;
    const speed = BUBBLE_SPEED * CELL * 0.5; // half speed so it reads in screenshots
    const d = (t * speed) % (span * 2);
    const fwd = d < span;
    const prevFwd = b.dir.x >= 0;
    b.dir = { x: fwd ? 1 : -1, y: 0 };
    b.pos.x = 0.5 * CELL + (fwd ? d : span * 2 - d);
    b.pos.y = (row + 0.5) * CELL;
    b.cell = { x: Math.floor(b.pos.x / CELL), y: row };
    b.t = frac(b.pos.x / CELL - 0.5);
    if (b.kind === 'purple') b.bounces = fwd ? 2 : 1;
    if (prevFwd !== fwd && b.age > 10.05) {
      this.events.push({ type: 'bounce', bubbleId: b.id, kind: b.kind, pos: { ...b.pos }, dir: { ...b.dir }, bouncesLeft: b.bounces });
      this.events.push({ type: 'impact', bubbleId: b.id, pos: { ...b.pos }, dir: { x: -b.dir.x, y: 0 }, struckId: -1, wall: false });
    }
    carried.forEach((e, k) => {
      e.pos.x = b.pos.x + b.dir.x * (ATTACH_OFFSET + k * ATTACH_SPACING);
      e.pos.y = b.pos.y;
      e.squashDir = { ...b.dir };
      e.facing = { x: -b.dir.x, y: 0 };
    });
  }
}

