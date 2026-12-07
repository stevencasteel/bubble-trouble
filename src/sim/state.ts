/**
 * src/sim/state.ts — factories that build fully-populated state objects
 * (so every field in types.ts always exists). Used by the Game and by the
 * gallery mock.
 *
 * Owner: sim agent.
 */

import {
  BLAST_RADIUS,
  BOUNCES,
  CELL,
  ENEMY_KINDS,
  H,
  PLAYER_ID,
  PLAYER_SPEED,
  START_LIVES,
  W,
} from './constants';
import { center } from './grid';
import type {
  AirBubbleState,
  EggInfo,
  BubbleKind,
  BubbleState,
  Cell,
  EnemyKind,
  EnemyState,
  GameState,
  PlayerState,
  PrizeKind,
  ProjectileState,
} from './types';

export function byKind<T>(v: T): Record<EnemyKind, T> {
  return { gnasher: v, voltz: v, spitz: v, whirl: v };
}

export function makePlayer(cell: Cell, id = PLAYER_ID): PlayerState {
  return {
    id,
    pos: center(cell),
    prevPos: center(cell),
    cell: { ...cell },
    fromCell: { ...cell },
    toCell: { ...cell },
    moving: false,
    moveDir: { x: 0, y: 0 },
    facing: { x: 0, y: 1 },
    t: 0,
    speed: PLAYER_SPEED,
    distance: 0,
    state: 'alive',
    invuln: 0,
    invincible: 0,
    trapped: 0,
    wriggleT: 99,
    push: { t: 99, dir: { x: 0, y: 1 }, result: 'none' },
    anticipation: 0,
    blockedDir: { x: 0, y: 0 },
    target: { cell: { x: cell.x, y: cell.y + 1 }, bubbleId: 0, action: 'none' },
    panic: 0,
    deathT: 0,
    squashDir: { x: 0, y: 0 },
    attachedTo: -1,
  };
}

export function makeBubble(id: number, kind: BubbleKind, cell: Cell, phase: number): BubbleState {
  return {
    id,
    kind,
    cell: { ...cell },
    pos: center(cell),
    prevPos: center(cell),
    moving: false,
    dir: { x: 0, y: 0 },
    t: 0,
    bounces: BOUNCES[kind],
    maxBounces: BOUNCES[kind],
    fuse: -1,
    fuseTotal: 0,
    blastRadius: BLAST_RADIUS[kind],
    joined: false,
    locked: false,
    egg: null,
    spawnDelay: 0,
    age: 0,
    kills: 0,
    attached: [],
    byPlayer: false,
    pusherId: -1,
    phase,
    inflated: false,
  };
}

/** A dormant, unscheduled egg (see the EggInfo schedule in types.ts). */
export function makeEggInfo(type: EnemyKind, order: number, reveal: number): EggInfo {
  return { type, order, hatchIn: -1, hatchWait: 0, hatching: false, progress: 0, reveal };
}

export function makeEnemy(id: number, kind: EnemyKind, cell: Cell, phase: number): EnemyState {
  return {
    id,
    kind,
    pos: center(cell),
    prevPos: center(cell),
    cell: { ...cell },
    fromCell: { ...cell },
    toCell: { ...cell },
    moving: false,
    moveDir: { x: 0, y: 0 },
    facing: { x: 1, y: 0 },
    t: 0,
    speed: 0,
    distance: 0,
    state: 'hatching',
    stateT: 0,
    stateLeft: 0,
    stateTotal: 0,
    windup: null,
    aim: null,
    fleeing: false,
    berserk: false,
    squashDir: { x: 0, y: 0 },
    attachedTo: -1,
    attachIndex: -1,
    phase,
  };
}

export function makeProjectile(id: number, x: number, y: number, dir: { x: number; y: number }, shooterId: number): ProjectileState {
  return { id, pos: { x, y }, prevPos: { x, y }, dir: { ...dir }, age: 0, shooterId };
}

export function makeAir(id: number, prize: PrizeKind, x: number, letter = -1, value = 0): AirBubbleState {
  const y = H * CELL + 30;
  return { id, prize, letter, value, pos: { x, y }, prevPos: { x, y }, age: 0 };
}

export function makeEmptyState(seed: number): GameState {
  return {
    phase: 'idle',
    phaseT: 0,
    timers: { intro: 0, clear: 0, death: 0, gameOver: 0 },
    time: 0,
    tick: 0,
    seed,
    demo: false,
    round: 1,
    roundName: '',
    biome: 'shallows',
    lap: 0,
    speedMult: 1,
    score: 0,
    hiScore: 0,
    mult: 1,
    lives: START_LIVES,
    bonus: 0,
    bonusStart: 0,
    hurry: false,
    tally: { active: false, left: 0, total: 0, mult: 1 },
    extra: [false, false, false, false, false],
    enemiesLeft: { total: 0, byKind: byKind(0) },
    roster: [],
    seen: byKind(false),
    captureLeft: 0,
    captureTotal: 0,
    jewels: { total: 0, links: [], done: false },
    player: makePlayer({ x: 7, y: 5 }),
    extraPlayers: [],
    bubbles: [],
    enemies: [],
    projectiles: [],
    airs: [],
    danger: [],
    grid: new Array<number>(W * H).fill(0),
  };
}

/** Recount enemiesLeft/roster from bubbles + enemies (helper for sim and mock). */
export function refreshRoster(s: GameState): void {
  s.roster.length = 0;
  const counts = byKind(0);
  for (const b of s.bubbles) {
    if (b.kind === 'egg' && b.egg) {
      s.roster.push({ kind: b.egg.type, status: b.egg.hatching ? 'hatching' : 'egg', id: b.id });
      counts[b.egg.type]++;
    }
  }
  for (const e of s.enemies) {
    if (e.state === 'dead' || e.state === 'squished') continue;
    s.roster.push({ kind: e.kind, status: 'alive', id: e.id });
    counts[e.kind]++;
  }
  let total = 0;
  for (const k of ENEMY_KINDS) total += counts[k];
  s.enemiesLeft.total = total;
  s.enemiesLeft.byKind = counts;
}

/**
 * Copy pos → prevPos for everything that moves. The sim (and the gallery)
 * call this at the START of every step, so renderers can interpolate.
 */
export function snapshotPrev(s: GameState): void {
  const cp = (e: { pos: { x: number; y: number }; prevPos: { x: number; y: number } }) => {
    e.prevPos.x = e.pos.x;
    e.prevPos.y = e.pos.y;
  };
  cp(s.player);
  for (const p of s.extraPlayers) cp(p);
  for (const b of s.bubbles) cp(b);
  for (const e of s.enemies) cp(e);
  for (const p of s.projectiles) cp(p);
  for (const a of s.airs) cp(a);
}

/** Teleport helper: set pos and prevPos together so renderers do not smear. */
export function placeAt(e: { pos: { x: number; y: number }; prevPos: { x: number; y: number } }, x: number, y: number): void {
  e.pos.x = e.prevPos.x = x;
  e.pos.y = e.prevPos.y = y;
}

/** Recompute captureLeft/captureTotal from frozen enemies ('captured' or 'trapped'). */
export function refreshCapture(s: GameState): void {
  let left = 0;
  let total = 0;
  for (const e of s.enemies) {
    if ((e.state === 'captured' || e.state === 'trapped') && e.stateLeft > left) {
      left = e.stateLeft;
      total = e.stateTotal;
    }
  }
  s.captureLeft = left;
  s.captureTotal = total;
}
