/**
 * src/sim/types.ts — the state contract between the simulation and everyone
 * who reads it (render, audio, app, tests).
 *
 * Owner: sim agent. This file is a SHARED CONTRACT: additive changes (new
 * optional fields) are fine; renaming or removing a field needs the
 * orchestrator's sign-off because the render agents code against it.
 *
 * Conventions
 * - Positions (`pos`) are arena pixels: (0,0) is the arena's top-left corner,
 *   cell (cx,cy) has its centre at ((cx+0.5)*60, (cy+0.5)*60).
 *   Stage px = arena px + (FIELD_X, FIELD_Y).
 * - Every entity has a stable numeric `id`, unique for the lifetime of a Game
 *   instance (ids are never reused, also across rounds). The player is id 1.
 *   Renderers key their sprites by id and drop sprites whose id disappeared.
 * - Timers are in seconds of SIM time. Renderers must not mutate state.
 * - State objects are updated in place by the sim each step (no per-step
 *   allocation); never hold on to a reference across frames expecting a
 *   snapshot.
 * - Interpolation: the sim steps at a fixed 1/120 s, the display does not.
 *   Everything that moves (player, extraPlayers, enemies, bubbles,
 *   projectiles, airs) has `prevPos` = its `pos` at the START of the last
 *   step. Renderers draw `lerp(prevPos, pos, ctx.time.alpha)` (helper
 *   `lerpPos` in grid.ts) so motion is smooth at 75/90/144/165 Hz. When the
 *   sim teleports something (spawn, respawn, relocation) it sets
 *   prevPos = pos so nothing smears across the board.
 * - Ids are stable but some fields may change for an existing id. In
 *   particular `BubbleState.kind` CAN change (at HURRY every jewel turns
 *   white; event 'bubbleKindChanged'): renderers that build kind-specific
 *   sprites must rebuild when `kind` differs from what they built.
 */

// ------------------------------------------------------------- primitives

export interface Vec2 {
  x: number;
  y: number;
}

export interface Cell {
  x: number;
  y: number;
}

/** A unit grid direction or zero: x,y ∈ {-1,0,1}, at most one non-zero. */
export interface Dir {
  x: number;
  y: number;
}

export type BubbleKind = 'white' | 'blue' | 'purple' | 'dyn' | 'bigdyn' | 'jewel' | 'egg';
export type EnemyKind = 'gnasher' | 'voltz' | 'spitz' | 'whirl';
export type PrizeKind = 'letter' | 'capture' | 'invincible' | 'bouncy' | 'points';
export type BiomeId = 'shallows' | 'reef' | 'wreck' | 'abyss';

// ------------------------------------------------------------- bubbles

/**
 * Egg hatch schedule (binding for sim, gallery and renderers):
 *
 *   dormant ──(sim queues a hatch wait)──▶ scheduled ──(wait ends)──▶ hatching ──(HATCH_SHAKE)──▶ hatch event
 *   hatchIn = -1                           hatchIn: hatchWait → 0                hatching = true
 *   progress = 0                           progress: 0 → EGG_CRACK_SCHEDULED     progress: EGG_CRACK_SCHEDULED → 1
 *
 * - Selection: when the sim queues a hatch wait (round start: HATCH_FIRST_WAIT
 *   + i × HATCH_WAIT_STEP for each of the first `active` eggs; refills
 *   HATCH_REFILL_WAIT when a fish dies or the cap is short) it immediately
 *   picks the pending, not-yet-scheduled egg FARTHEST (manhattan) from Clawd,
 *   as the prototype's _begin_hatch did, and stores the wait on that egg. If no
 *   egg is free it retries after HATCH_RETRY_WAIT. `order` (the levels hatch
 *   list) only breaks ties.
 * - If a scheduled egg is destroyed (cracked by Clawd, blasted) its remaining
 *   wait moves to the next pick, which starts from progress 0.
 * - Crack stages: renderers draw crack 1/2/3 at progress ≥ 0.25 / 0.5 / 0.75
 *   (EGG_CRACK_STAGES) and the violent shake while `hatching`.
 * - At HURRY every unscheduled egg pops (no more hatching).
 */
export interface EggInfo {
  /** Which enemy is curled up inside. */
  type: EnemyKind;
  /** Position in the round's egg list (levels). Tie-break only; see the schedule above. */
  order: number;
  /** Seconds until this egg starts hatching, or -1 when it is not scheduled. */
  hatchIn: number;
  /** Length of the wait it was scheduled with (0 when not scheduled). */
  hatchWait: number;
  /** True during the final HATCH_SHAKE seconds before it pops open. */
  hatching: boolean;
  /** 0 dormant → EGG_CRACK_SCHEDULED at the end of the wait → 1 at the hatch (see above). */
  progress: number;
  /**
   * Round-start colour reveal, prototype curve: starts at EGG_REVEAL (2.2)
   * and decays EGG_REVEAL_DECAY (0.55) per second. Colour visibility is
   * `eggVisibility(egg)` (constants.ts) = max(min(1, reveal), hatch shake
   * progress): fully visible ~2.2 s, then a ~1.8 s fade.
   */
  reveal: number;
}

export interface BubbleState {
  id: number;
  kind: BubbleKind;
  /** Grid cell. While moving: the cell whose centre it last passed. */
  cell: Cell;
  /** Centre, arena px (interpolated while moving). */
  pos: Vec2;
  /** `pos` at the start of the last sim step (draw lerp(prevPos, pos, time.alpha)). */
  prevPos: Vec2;
  moving: boolean;
  /** Travel direction while moving; last travel direction otherwise (or zero). */
  dir: Dir;
  /** 0..1 progress from `cell` towards `cell + dir` while moving. */
  t: number;
  /** Bounces left (blue starts 1, purple 2). */
  bounces: number;
  /** Bounces this bubble started with (for pip layout). */
  maxBounces: number;
  /** Fuse seconds left, or -1 when unlit (dynamite only). */
  fuse: number;
  /** Seconds the current fuse started with (FUSE_TIME or CHAIN_FUSE). */
  fuseTotal: number;
  /** 0 for non-dynamite, 1 dyn, 2 bigdyn. */
  blastRadius: 0 | 1 | 2;
  /** Jewel touches at least one other jewel (glows; still pushable). */
  joined: boolean;
  /** Jewel set completed: immovable for the rest of the round. */
  locked: boolean;
  /** Present only for kind 'egg'. */
  egg: EggInfo | null;
  /** Seconds until it appears (round-start pop-in ripple). 0 = visible. */
  spawnDelay: number;
  /** Sim seconds since this bubble was created (grows from 0). */
  age: number;
  /** Fish squished by the current push (resets when it stops). */
  kills: number;
  /** Ids of enemies (or the player, id 1) flattened against the front, in order. */
  attached: number[];
  /** Pushed by Clawd (vs an enemy). */
  byPlayer: boolean;
  /** Id of whoever launched it (1 = Clawd), or -1. */
  pusherId: number;
  /** Stable cosmetic seed 0..1 (phase offsets for wobble/breathing). */
  phase: number;
  /** True for one round-start inflate or a Bouncy power-up inflate (cosmetic hint). */
  inflated: boolean;
}

// ------------------------------------------------------------- characters

/** Shared grid-locomotion fields (mover.gd). */
export interface MoverState {
  id: number;
  /** Centre, arena px. */
  pos: Vec2;
  /** `pos` at the start of the last sim step (draw lerp(prevPos, pos, time.alpha)). */
  prevPos: Vec2;
  /** Last cell centre reached. */
  cell: Cell;
  fromCell: Cell;
  toCell: Cell;
  moving: boolean;
  moveDir: Dir;
  /** Direction the character faces (never zero for the player). */
  facing: Dir;
  /** 0..1 progress from fromCell to toCell. */
  t: number;
  /** Current speed in cells/s (for animation rate). */
  speed: number;
  /** Total px travelled since spawn: drive leg/fin cycles from this. */
  distance: number;
}

export type PlayerMode = 'alive' | 'trapped' | 'crushed' | 'dying' | 'dead';

/** What Clawd's action would do to the cell he faces (for the target hint). */
export type PlayerTargetAction = 'push' | 'pop' | 'light' | 'crack' | 'clunk' | 'thump' | 'none';

export interface PlayerState extends MoverState {
  state: PlayerMode;
  /** Seconds of post-respawn invulnerability left (blink). */
  invuln: number;
  /** Seconds of the Invincible power-up left (rainbow). */
  invincible: number;
  /** Seconds left trapped in a Spitz bubble (0 when free). */
  trapped: number;
  /** Seconds since the last wriggle press while trapped (large when none). */
  wriggleT: number;
  /** Last action: seconds since it happened and what it did. */
  push: { t: number; dir: Dir; result: PlayerTargetAction };
  /**
   * COSMETIC ONLY, 0..1: wind-up pose strength. The sim acts on a push in the
   * SAME step it is consumed (as clawd.gd did) and never delays it for a
   * wind-up; anticipation is a short squash the renderer may play on the
   * blocked/aim pose (the sim leaves it 0; the gallery animates it). The
   * shove itself is `push.t` ≈ 0 + the 'launch' / 'pop' / 'clunk' event.
   */
  anticipation: number;
  /** Direction Clawd is pressing against a wall/bubble without moving (zero when free). See 'playerBlocked'. */
  blockedDir: Dir;
  /** What pressing push right now would do, and to which bubble. */
  target: { cell: Cell; bubbleId: number; action: PlayerTargetAction };
  /** 0..1 how close the nearest lethal fish is (1 = touching): panic face. */
  panic: number;
  /** Seconds since entering 'crushed' / 'dying' (0 otherwise). */
  deathT: number;
  /** Bubble direction that flattened him (crushed). */
  squashDir: Dir;
  /** Bubble id he is stuck to while crushed, or -1. */
  attachedTo: number;
}

export type EnemyMode =
  | 'hatching'
  | 'wander'
  | 'chase'
  | 'windup' // about to pop or push a bubble (gnasher nibble, voltz coil, …)
  | 'charge' // spitz puffing up before spitting a trap bubble
  | 'rest' // whirl panting
  | 'stunned' // wall thump
  | 'captured' // capture power-up / jewel bonus / EXTRA
  | 'trapped' // caught in another fish's trap bubble ("OOPS!"). Counts as FROZEN like captured/stunned.
  | 'squished' // flattened on the front of a moving bubble
  | 'dead';

export interface EnemyState extends MoverState {
  kind: EnemyKind;
  state: EnemyMode;
  /** Seconds since entering the current state. */
  stateT: number;
  /** Seconds left in timed states (stunned/captured/trapped/rest/charge/windup), else 0. */
  stateLeft: number;
  /** Full length of the current timed state (for progress = 1 - stateLeft/stateTotal). */
  stateTotal: number;
  /** Wind-up details while state === 'windup'. */
  windup: { push: boolean; dir: Dir; bubbleId: number } | null;
  /** Spitz aim while state === 'charge': fire direction and clear lane length in cells. */
  aim: { dir: Dir; cells: number } | null;
  /** Lit dynamite nearby: fleeing its blast cells (DESIGN fix 5). */
  fleeing: boolean;
  /** Hurry-up berserk (also true for all enemies once HURRY starts). */
  berserk: boolean;
  /** Bubble direction that flattened it (squished). */
  squashDir: Dir;
  /** Bubble id it is stuck to while squished, or -1. */
  attachedTo: number;
  /** Index in the bubble's attached list (stacking offset), or -1. */
  attachIndex: number;
  /** Stable cosmetic seed 0..1. */
  phase: number;
}

export interface ProjectileState {
  id: number;
  pos: Vec2;
  prevPos: Vec2;
  dir: Dir;
  age: number;
  shooterId: number;
}

export interface AirBubbleState {
  id: number;
  prize: PrizeKind;
  /** EXTRA letter index 0..4 for prize 'letter', else -1. */
  letter: number;
  /** Bonus points for prize 'points', else 0. */
  value: number;
  pos: Vec2;
  prevPos: Vec2;
  age: number;
}

/** One cell that a lit dynamite will hit (draw on the danger floor). */
export interface DangerCell {
  cell: Cell;
  bubbleId: number;
  radius: 1 | 2;
  /** Fuse seconds left. */
  fuse: number;
  /** 0 when just lit → 1 at detonation. */
  progress: number;
}

// ------------------------------------------------------------- game level

/** Sim phase (the app has its own title/play/pause/over modes on top). */
export type SimPhase = 'idle' | 'intro' | 'play' | 'dying' | 'clear' | 'over';

export interface RosterEntry {
  kind: EnemyKind;
  /** 'egg' not yet hatching, 'hatching' egg shaking, 'alive' swimming. */
  status: 'egg' | 'hatching' | 'alive';
  /** Bubble id (egg/hatching) or enemy id (alive). */
  id: number;
}

export interface TallyState {
  active: boolean;
  /** Bonus still to count (integer, reaches exactly 0). */
  left: number;
  /** Bonus at the start of the tally. */
  total: number;
  /** Multiplier applied to each tick. */
  mult: number;
}

export interface GameState {
  phase: SimPhase;
  /** Seconds since entering the phase. */
  phaseT: number;
  /** Seconds left in the timed phases (intro, dying, clear, over-input-delay), else 0. */
  timers: { intro: number; clear: number; death: number; gameOver: number };
  /** Sim seconds since newGame(). */
  time: number;
  /** Sim steps since newGame(). */
  tick: number;
  seed: number;
  /** Attract-mode demo (title screen, ?autoplay=1): Clawd can die on screen but never loses a life, so the demo never ends. */
  demo: boolean;

  round: number;
  roundName: string;
  biome: BiomeId;
  /** 0 on the first pass through the 8 rounds, 1 on the second… */
  lap: number;
  speedMult: number;

  score: number;
  hiScore: number;
  mult: number;
  lives: number;
  /** Integer round bonus (drains BONUS_DRAIN/s). */
  bonus: number;
  bonusStart: number;
  hurry: boolean;
  tally: TallyState;
  /** EXTRA letters collected (5 → +1 life). */
  extra: [boolean, boolean, boolean, boolean, boolean];
  /** Enemies still to beat (eggs + hatching + alive), total and by kind. */
  enemiesLeft: { total: number; byKind: Record<EnemyKind, number> };
  roster: RosterEntry[];
  /**
   * First-encounter flags: true once that kind has hatched in a real
   * (non-demo) game. PERSISTENT across games and sessions: the app loads them
   * into GameOptions.seen / game.setSeen() and saves them on 'firstEncounter'.
   * newGame() does not reset them. Demo (attract) games never set them and
   * never emit 'firstEncounter'.
   */
  seen: Record<EnemyKind, boolean>;
  /**
   * Frozen-fish HUD bar: the longest time left over all FROZEN enemies
   * (state 'captured' or 'trapped'; stunned is too short to show), 0 if none.
   * Bar fill = captureLeft / captureTotal.
   */
  captureLeft: number;
  /** stateTotal of the enemy that defines captureLeft (CAPTURE_TIME or ENEMY_TRAP_TIME), 0 if none. */
  captureTotal: number;

  jewels: {
    total: number;
    /** Pairs of touching jewel ids (draw glowing links). */
    links: Array<[number, number]>;
    done: boolean;
  };

  player: PlayerState;
  /**
   * Always empty in the real game. The gallery mock fills it with extra Clawds
   * (one per pose) — the actors renderer must draw these like `player`.
   */
  extraPlayers: PlayerState[];
  bubbles: BubbleState[];
  enemies: EnemyState[];
  projectiles: ProjectileState[];
  airs: AirBubbleState[];
  danger: DangerCell[];
  /** Bubble id occupying each cell (row-major, W*H), 0 = empty. Moving bubbles are not in the grid. */
  grid: number[];
}

// ------------------------------------------------------------- levels contract

/**
 * Round configuration (owner: levels agent, src/sim/levels/). The sim reads
 * it in startRound(). Board layout is produced separately by generateBoard.
 */
export interface RoundConfig {
  round: number;
  name: string;
  biome: BiomeId;
  lap: number;
  speedMult: number;
  /** Hatch order: one entry per egg. */
  eggs: EnemyKind[];
  /** Max enemies swimming at once. */
  active: number;
  blue: number;
  purple: number;
  dyn: number;
  bigdyn: number;
  jewels: number;
  /** Starting bonus. */
  bonus: number;
  /** Seed for the seeded fill part of the board. */
  seed: number;
  /** Template id used by generateBoard (levels-defined, informative). */
  template: string;
}

export interface BoardCell {
  cell: Cell;
  kind: BubbleKind;
  /** For eggs. */
  eggType?: EnemyKind;
  eggOrder?: number;
}

export interface BoardSpec {
  /** Every bubble on the board at round start (cells not listed are empty). */
  cells: BoardCell[];
  /** Clawd's start cell (normally START_CELL). */
  start: Cell;
}
