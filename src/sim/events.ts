/**
 * src/sim/events.ts — every one-shot thing the sim tells the outside world,
 * plus a tiny typed emitter.
 *
 * Owner: sim agent. SHARED CONTRACT: render (fx, bubbles, actors, ui), audio
 * and app subscribe to these. Adding a new event type or an optional field is
 * fine; renaming/removing needs the orchestrator's sign-off.
 *
 * Flow: the sim pushes events into its EventQueue while stepping
 * (`game.drainEvents()` empties it). The app drains after every sim step and
 * re-emits each event on the shared `Emitter<SimEvent>` bus, so listeners
 * always see the state as of the end of the step that produced the event.
 * Listeners must never mutate sim state.
 *
 * All positions are arena pixels (see types.ts). `dir` is a unit grid dir.
 *
 * Scoring and kill sequences (who listens to what — avoid double counting):
 * - 'points' is the ONLY event that carries awarded score for popups
 *   (`points` already × multiplier, `total` = new score). fx draws world
 *   popups from it; ui animates the score from state. Other events' `points`
 *   fields are informative (base value before the multiplier).
 * - Fish crushed by a moving bubble:
 *     'squish' (caught on the front; chain = index in this push, 1-based)
 *     → 'points' (same step) → [more squishes while it slides]
 *     → 'splat' (bubble stopped, fish released and dies; no points).
 *   No 'enemyKilled' is emitted for squished fish.
 * - Every OTHER fish death emits exactly one 'enemyKilled' (cause 'blast',
 *   'invincible' (touched by invincible Clawd), 'frozen' (captured / stunned /
 *   trapped fish swum over: flat FROZEN_FISH_POINTS × mult) or 'inflate'
 *   (Bouncy power-up)) followed by 'points'. Squish chains on frozen fish
 *   score the full chain like any squish.
 * - Callouts: 'callout' is screen-space text for ui (banners, "DOUBLE!"),
 *   `pos` is a hint for anchoring only. World-space number popups are fx's,
 *   from 'points'.
 * - Respawn: 'enemyRelocated' / 'bubbleRelocated' for everything the sim
 *   moved (pop fx at `from` and `to`), then 'respawn'.
 */

import type { BiomeId, BubbleKind, Cell, Dir, EnemyKind, PrizeKind, Vec2 } from './types';

export type PopCause = 'push' | 'enemy' | 'blast' | 'clear' | 'hurry' | 'respawn';
/** Non-squish fish deaths (squish uses 'squish' → 'splat', see header). */
export type KillCause = 'blast' | 'invincible' | 'frozen' | 'inflate';
export type DeathCause = 'enemy' | 'blast' | 'crush';
export type CalloutTone = 'info' | 'good' | 'great' | 'danger' | 'power';
export type WallSide = 'top' | 'right' | 'bottom' | 'left';
export type TrapPopReason = 'wall' | 'bubble' | 'blast' | 'crushed' | 'hit';
export type PickupBy = 'player' | 'bubble' | 'blast';

export type SimEvent =
  // ---- bubbles
  | { type: 'launch'; bubbleId: number; kind: BubbleKind; pos: Vec2; dir: Dir; byPlayer: boolean; pusherId: number }
  | { type: 'bounce'; bubbleId: number; kind: BubbleKind; pos: Vec2; dir: Dir; bouncesLeft: number }
  | { type: 'impact'; bubbleId: number; pos: Vec2; dir: Dir; struckId: number; wall: boolean; side?: WallSide }
  | { type: 'stop'; bubbleId: number; kind: BubbleKind; pos: Vec2; dir: Dir }
  /** `enemyId` when cause is 'enemy' (that fish flashes / Gnasher finishes its nibble). */
  | { type: 'pop'; bubbleId: number; kind: BubbleKind; pos: Vec2; byPlayer: boolean; cause: PopCause; delay?: number; enemyId?: number }
  /** An existing bubble changed kind (HURRY: jewel → white). Rebuild kind-specific sprites. */
  | { type: 'bubbleKindChanged'; bubbleId: number; from: BubbleKind; to: BubbleKind; pos: Vec2 }
  /** Moved by the sim without travelling (respawn clears jewels/eggs off the start area). */
  | { type: 'bubbleRelocated'; bubbleId: number; kind: BubbleKind; from: Vec2; to: Vec2 }
  | { type: 'clunk'; bubbleId: number; pos: Vec2; dir: Dir }
  | { type: 'whiff'; pos: Vec2; dir: Dir }
  | { type: 'inflate'; bubbleId: number; kind: BubbleKind; pos: Vec2 }
  | { type: 'fuseLit'; bubbleId: number; pos: Vec2; fuse: number; chained: boolean }
  | { type: 'explode'; bubbleId: number; pos: Vec2; cell: Cell; radius: 1 | 2; cells: Cell[] }
  // ---- eggs and hatching
  /** The egg's wait ended: HATCH_SHAKE starts (egg.hatching = true). */
  | { type: 'hatchWarn'; bubbleId: number; eggType: EnemyKind; pos: Vec2 }
  | { type: 'eggCracked'; bubbleId: number; eggType: EnemyKind; pos: Vec2; byPlayer: boolean; points: number }
  | { type: 'hatch'; enemyId: number; kind: EnemyKind; pos: Vec2; cell: Cell; surprise: boolean }
  /**
   * Right after the 'hatch' of a kind never seen before (state.seen). Never in
   * demo games. The app holds the sim and shows the intro card (AppView.card)
   * until a key press or CARD_AUTO_DISMISS seconds.
   */
  | { type: 'firstEncounter'; enemyId: number; kind: EnemyKind; pos: Vec2 }
  // ---- enemies
  | { type: 'squish'; enemyId: number; kind: EnemyKind; bubbleId: number; pos: Vec2; dir: Dir; chain: number; points: number }
  | { type: 'splat'; targetId: number; kind: EnemyKind | 'clawd'; pos: Vec2; dir: Dir }
  | { type: 'enemyKilled'; enemyId: number; kind: EnemyKind; pos: Vec2; dir: Dir; cause: KillCause; chain: number; points: number }
  | { type: 'windup'; enemyId: number; kind: EnemyKind; pos: Vec2; dir: Dir; push: boolean; duration: number }
  | { type: 'trapCharge'; enemyId: number; pos: Vec2; dir: Dir; duration: number }
  | { type: 'trapFire'; projectileId: number; enemyId: number; pos: Vec2; dir: Dir }
  | { type: 'trapPop'; projectileId: number; pos: Vec2; reason: TrapPopReason }
  | { type: 'enemyTrapped'; enemyId: number; kind: EnemyKind; pos: Vec2; shooterId: number }
  | { type: 'enemyRest'; enemyId: number; pos: Vec2 }
  | { type: 'stun'; enemyId: number; pos: Vec2 }
  | { type: 'capture'; enemyIds: number[]; origin: Vec2; reason: 'powerup' | 'jewels' | 'extra' }
  | { type: 'release'; enemyId: number; pos: Vec2 }
  /** Teleported at respawn (≥ RESPAWN_ENEMY_MIN_DIST cells from the start) and reset to 'hatching'. */
  | { type: 'enemyRelocated'; enemyId: number; kind: EnemyKind; from: Vec2; to: Vec2 }
  // ---- Clawd
  | { type: 'wallThump'; side: WallSide; pos: Vec2; dir: Dir; stunnedIds: number[] }
  /** Clawd started pressing into a wall (byBubbleId -1) or bubble without moving: once per new blocked direction. */
  | { type: 'playerBlocked'; dir: Dir; pos: Vec2; byBubbleId: number }
  | { type: 'playerTrapped'; pos: Vec2 }
  | { type: 'playerWriggle'; pos: Vec2 }
  | { type: 'playerFreed'; pos: Vec2 }
  | { type: 'playerCrushed'; pos: Vec2; dir: Dir; bubbleId: number }
  /** `killerId` = the fish that got him (cause 'enemy'): snap its mouth shut. */
  | { type: 'playerDied'; pos: Vec2; cause: DeathCause; killerId?: number }
  /** After the relocation events. Clawd is back at `pos` with RESPAWN_INVULN. */
  | { type: 'respawn'; pos: Vec2; lives: number }
  | { type: 'livesChanged'; lives: number; delta: number }
  // ---- pickups and bonuses
  | { type: 'airSpawn'; airId: number; prize: PrizeKind; letter: number; pos: Vec2 }
  | { type: 'pickup'; airId: number; prize: PrizeKind; letter: number; value: number; pos: Vec2; by: PickupBy }
  | { type: 'extraLetter'; letter: number; complete: boolean }
  | { type: 'extraLife'; lives: number; pos: Vec2 }
  | { type: 'invincible'; duration: number }
  | { type: 'bouncy'; bubbleIds: number[]; crushedIds: number[] }
  | { type: 'jewelTouch'; ids: number[]; pos: Vec2 }
  | { type: 'jewelsComplete'; ids: number[]; pos: Vec2; points: number; onWall: boolean }
  // ---- scoring
  | { type: 'points'; points: number; total: number; pos: Vec2; chain: number; quiet: boolean }
  | { type: 'multiplierUp'; mult: number }
  | { type: 'multiplierReset' }
  | { type: 'bonusLow'; bonus: number }
  | { type: 'hurryStart' }
  // ---- round flow
  | { type: 'roundIntro'; round: number; name: string; biome: BiomeId }
  | { type: 'roundGo'; round: number }
  | { type: 'roundClear'; round: number; bonus: number; mult: number }
  | { type: 'tallyTick'; left: number; added: number; score: number; progress: number }
  | { type: 'tallyDone'; total: number; big: boolean }
  | { type: 'gameOver'; score: number; round: number; newHi: boolean }
  | { type: 'newHiScore'; score: number }
  /** Banner / callout text ("DOUBLE!", "HURRY UP!", "TRAPPED!"). Original lines only. */
  | { type: 'callout'; text: string; sub: string; tone: CalloutTone; color: number; duration: number; pos?: Vec2 }
  // ---- feel (tuning lives in the sim, like the prototype's main.* hooks)
  | { type: 'shake'; amount: number }
  | { type: 'hitstop'; seconds: number }
  | { type: 'flash'; color: number; alpha: number };

export type SimEventType = SimEvent['type'];

/**
 * Every event type, checked at compile time against the union (adding an
 * event without listing it here is a type error). Used by the gallery's
 * event cycle and tests.
 */
const EVENT_TYPE_MAP: { [K in SimEventType]: true } = {
  launch: true, bounce: true, impact: true, stop: true, pop: true, bubbleKindChanged: true, bubbleRelocated: true,
  clunk: true, whiff: true, inflate: true, fuseLit: true, explode: true,
  hatchWarn: true, eggCracked: true, hatch: true, firstEncounter: true,
  squish: true, splat: true, enemyKilled: true, windup: true, trapCharge: true, trapFire: true, trapPop: true,
  enemyTrapped: true, enemyRest: true, stun: true, capture: true, release: true, enemyRelocated: true,
  wallThump: true, playerBlocked: true, playerTrapped: true, playerWriggle: true, playerFreed: true,
  playerCrushed: true, playerDied: true, respawn: true, livesChanged: true,
  airSpawn: true, pickup: true, extraLetter: true, extraLife: true, invincible: true, bouncy: true,
  jewelTouch: true, jewelsComplete: true,
  points: true, multiplierUp: true, multiplierReset: true, bonusLow: true, hurryStart: true,
  roundIntro: true, roundGo: true, roundClear: true, tallyTick: true, tallyDone: true, gameOver: true, newHiScore: true,
  callout: true, shake: true, hitstop: true, flash: true,
};
export const SIM_EVENT_TYPES = Object.keys(EVENT_TYPE_MAP) as SimEventType[];
export type SimEventOf<T extends SimEventType> = Extract<SimEvent, { type: T }>;

// ------------------------------------------------------------- emitter

type AnyHandler<E> = (e: E) => void;

/** Tiny typed emitter for discriminated unions keyed by `type`. */
export class Emitter<E extends { type: string }> {
  private byType = new Map<string, Set<AnyHandler<E>>>();
  private any = new Set<AnyHandler<E>>();

  /** Subscribe to one event type. Returns an unsubscribe function. */
  on<T extends E['type']>(type: T, fn: (e: Extract<E, { type: T }>) => void): () => void {
    let set = this.byType.get(type);
    if (!set) {
      set = new Set();
      this.byType.set(type, set);
    }
    const h = fn as AnyHandler<E>;
    set.add(h);
    return () => set!.delete(h);
  }

  /** Subscribe to every event. Returns an unsubscribe function. */
  onAny(fn: (e: E) => void): () => void {
    this.any.add(fn);
    return () => this.any.delete(fn);
  }

  emit(e: E): void {
    const set = this.byType.get(e.type);
    if (set) for (const fn of set) fn(e);
    for (const fn of this.any) fn(e);
  }

  clear(): void {
    this.byType.clear();
    this.any.clear();
  }
}

/** Event buffer the sim writes into during a step. */
export class EventQueue<E> {
  private items: E[] = [];
  push(e: E): void {
    this.items.push(e);
  }
  /** Returns all queued events and empties the queue. */
  drain(): E[] {
    const out = this.items;
    this.items = [];
    return out;
  }
  get length(): number {
    return this.items.length;
  }
}
