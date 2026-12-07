/**
 * src/sim/constants.ts — shared tuning, identity and palette.
 *
 * Owner: sim agent (others read only; ask before changing a value another
 * module depends on). Port of godot/scripts/k.gd plus the timing literals that
 * were inlined in game.gd / enemy.gd / clawd.gd / air_bubble.gd.
 *
 * Units: speeds in cells per second, times in seconds, distances in arena
 * pixels (the arena's top-left is (0,0); add FIELD_X/FIELD_Y for stage px).
 * Colours are 0xRRGGBB numbers (Pixi friendly); alpha is separate.
 */

import type { BiomeId, BubbleKind, EggInfo, EnemyKind, PrizeKind } from './types';

// ---------------------------------------------------------------- grid / view

export const W = 15;
export const H = 11;
export const CELL = 60;
/** Arena top-left in the 1280×720 logical stage. */
export const FIELD_X = 190;
export const FIELD_Y = 30;
export const FIELD_W = W * CELL; // 900
export const FIELD_H = H * CELL; // 660
export const VIEW_W = 1280;
export const VIEW_H = 720;
/** Side panel rectangles in stage px (from hud.gd). */
export const PANEL_LEFT = { x: 14, y: 30, w: 162, h: 660 } as const;
export const PANEL_RIGHT = { x: 1104, y: 30, w: 162, h: 660 } as const;

/** Fixed simulation step. */
export const SIM_DT = 1 / 120;
export const MAX_STEPS_PER_FRAME = 8;

/** Clawd's start / respawn cell. */
export const START_CELL = { x: 7, y: 5 } as const;

// ---------------------------------------------------------------- movement

export const PLAYER_SPEED = 4.8;
export const BUBBLE_SPEED = 13.0;
export const TRAP_SPEED = 8.0; // Spitz trap bubble, cells/s
export const AIR_RISE_SPEED = 52; // px/s
export const AIR_SWAY_PX = 16;
export const AIR_SWAY_FREQ = 1.7;

// ---------------------------------------------------------------- sizes

export const BUBBLE_R = 27;
/** Legacy circle crush distance (prototype). Kept for reference; use CRUSH_*. */
export const CRUSH_DIST_LEGACY = 40;
/**
 * CRUSH capsule (DESIGN.md bug fix 6). Relative to the moving bubble centre,
 * measured along its travel direction (`along`) and across it (`across`):
 * a body is crushed when  -CRUSH_BACK <= along <= CRUSH_REACH  and
 * |across| <= CRUSH_HALF_WIDTH. Also run once more when the bubble stops.
 */
export const CRUSH_REACH = 42;
export const CRUSH_BACK = 12;
export const CRUSH_HALF_WIDTH = 24;
/** Moving bubble vs air bubble / trap bubble pickup radius. */
export const BUBBLE_HIT_AIR = 40;
export const BUBBLE_HIT_TRAP = 34;
export const TOUCH_DIST = 34; // enemy vs Clawd
export const PICKUP_DIST = 38; // Clawd vs air bubble
export const TRAP_HIT_PLAYER = 28;
export const TRAP_HIT_ENEMY = 26;
export const TRAP_SPAWN_OFFSET = 22;
/** Where squished fish sit on the front of a moving bubble (px). */
export const ATTACH_OFFSET = CELL * 0.46;
export const ATTACH_SPACING = 11;

// ---------------------------------------------------------------- timings

export const FUSE_TIME = 2.2;
export const CHAIN_FUSE = 0.18;
export const PLAYER_TRAP_TIME = 2.0;
export const PLAYER_WRIGGLE = 0.14; // seconds removed per direction press while trapped
export const ENEMY_TRAP_TIME = 4.0;
export const CAPTURE_TIME = 6.0;
export const INVINCIBLE_TIME = 7.0;
export const STUN_TIME = 2.6;
export const RESPAWN_INVULN = 2.2;
export const HATCH_SHAKE = 1.1;
/** Hatch waits (game.gd hatch_waits): round start queues FIRST + i × STEP for the first `active` eggs. */
export const HATCH_FIRST_WAIT = 1.6;
export const HATCH_WAIT_STEP = 1.4;
/** Wait queued when a fish dies / the active cap is short (game.gd on_enemy_dead + safety net). */
export const HATCH_REFILL_WAIT = 1.0;
/** Retry when no egg could be picked (all moving). */
export const HATCH_RETRY_WAIT = 0.4;
/** Egg crack progress reached at the end of the wait; the HATCH_SHAKE covers the rest up to 1. */
export const EGG_CRACK_SCHEDULED = 0.75;
/** Progress thresholds of crack stages 1, 2, 3. */
export const EGG_CRACK_STAGES = [0.25, 0.5, 0.75] as const;
export const HATCH_GROW = 0.55; // enemy 'hatching' state length after the egg pops
export const HATCH_LETHAL_AFTER = 0.35;
export const EGG_REVEAL = 2.2; // eggs show their colour at round start (initial `reveal`)
export const EGG_REVEAL_DECAY = 0.55; // reveal units per second (bubble.gd)
/** Egg colour visibility 0..1 (bubble.gd _egg_visibility): reveal fade or hatch shake, whichever is larger. */
export function eggVisibility(egg: Pick<EggInfo, 'reveal' | 'hatching' | 'progress'>): number {
  const shake = egg.hatching ? Math.min(1, Math.max(0, (egg.progress - EGG_CRACK_SCHEDULED) / (1 - EGG_CRACK_SCHEDULED))) : 0;
  return Math.max(shake, Math.min(1, Math.max(0, egg.reveal)));
}
export const START_LIVES = 3;
export const BONUS_DRAIN = 40; // points per second
export const BONUS_BEEP_BELOW = 1000;
export const INTRO_TIME = 2.3; // Clawd is frozen; input pressed now is applied at GO
/** First-encounter card: the app holds the sim until a key press, or this many real seconds. */
export const CARD_AUTO_DISMISS = 6.0;
/** …or this many when the bot is driving (?autoplay), so unattended runs keep going. */
export const CARD_AUTO_DISMISS_BOT = 2.0;
/** Min real seconds before a key press can dismiss the card (avoid instant skip by a held mash). */
export const CARD_MIN_TIME = 0.35;
export const DEATH_TIME = 1.7; // from death to respawn / game over
export const CLEAR_TIME = 4.6; // round clear → next round
export const CLEAR_POP_START = 0.7; // remaining bubbles start popping
/** Clear-pop ripple: bubble pops at CLEAR_POP_START + distance_px / CLEAR_POP_SPREAD (from Clawd). */
export const CLEAR_POP_SPREAD = 900;
export const CLEAR_TALLY_START = 1.4; // bonus tally begins
export const TALLY_TICK = 0.05; // seconds between tally ticks (integer steps)
export const GAME_OVER_INPUT_DELAY = 1.2;
export const WALL_THUMP_COOLDOWN = 0.6;
/** Respawn: live enemies teleport to free cells at least this many cells (manhattan) from START_CELL. */
export const RESPAWN_ENEMY_MIN_DIST = 6;
export const PLAYER_INPUT_BUFFER = 0.2;
export const PLAYER_ACTION_BUFFER = 0.28;
export const PUSH_ANIM_TIME = 0.24;
export const AIR_FIRST_MIN = 10;
export const AIR_FIRST_MAX = 16;
export const AIR_EVERY_MIN = 14;
export const AIR_EVERY_MAX = 22;
export const FIELD_RECOMPUTE = 0.2; // AI distance field refresh

// ---------------------------------------------------------------- scoring

export const SQUISH_BASE = 200; // ×2 per extra fish in the same push
export const POP_POINTS = 10;
export const EGG_POINTS = 500;
export const FROZEN_FISH_POINTS = 100; // swim over captured/stunned fish (× multiplier)
export const MULT_MAX = 5;
/** A player push that squishes this many fish (or more) bumps the multiplier by 1. */
export const MULT_BUMP_CHAIN = 3;
/** Extra squish bonus at multiplier MULT_MAX for chain index ≥ SQUISH_EXTRA_FROM_CHAIN (game.gd _squish_enemy). */
export const SQUISH_EXTRA_FROM_CHAIN = 3;
/** Not multiplied. Index 0 on the first lap (rounds 1-8), 1 afterwards. */
export const SQUISH_EXTRA_POINTS = [2000, 4000] as const;
export const EXTRA_LIFE_POINTS = 10000;
export const JEWEL_WALL_POINTS = 1000;
export const AIR_POINT_VALUES = [800, 800, 2000, 2000, 4000] as const;
export const BOUNCY_COUNT_MIN = 4;
export const BOUNCY_COUNT_MAX = 5;
export const BOUNCY_MIN_DIST = 2; // cells from Clawd
/** Completing the jewel set with this many enemies left or fewer spawns a surprise Whirl (farthest free cell). */
export const SURPRISE_WHIRL_MAX_LEFT = 2;
/** Jewel bonus when not touching the wall. */
export function jewelBonus(round: number): number {
  return 4000 + 1000 * Math.min(round, 6);
}
/** Starting round bonus. */
export function roundBonus(round: number): number {
  return 5000 + 500 * Math.min(round, 10);
}

// ---------------------------------------------------------------- identity

export const GAME_TITLE = "Clawd's Deep Dive";

export const BUBBLE_KINDS: readonly BubbleKind[] = ['white', 'blue', 'purple', 'dyn', 'bigdyn', 'jewel', 'egg'];
export const ENEMY_KINDS: readonly EnemyKind[] = ['gnasher', 'voltz', 'spitz', 'whirl'];
export const PRIZE_KINDS: readonly PrizeKind[] = ['letter', 'capture', 'invincible', 'bouncy', 'points'];

export const BOUNCES: Record<BubbleKind, number> = {
  white: 0, blue: 1, purple: 2, dyn: 0, bigdyn: 0, jewel: 0, egg: 0,
};
export const BLAST_RADIUS: Record<BubbleKind, 0 | 1 | 2> = {
  white: 0, blue: 0, purple: 0, dyn: 1, bigdyn: 2, jewel: 0, egg: 0,
};

export interface EnemyInfo {
  name: string;
  species: string;
  /** One-line tip for the first-encounter card. */
  tip: string;
  color: number;
  accent: number;
}

export const ENEMY_INFO: Record<EnemyKind, EnemyInfo> = {
  gnasher: {
    name: 'GNASHER', species: 'sleepy piranha', color: 0x4f9a8f, accent: 0xff7a52,
    tip: 'Slow and sleepy. Nibbles a bubble before popping it, and never pushes.',
  },
  voltz: {
    name: 'VOLTZ', species: 'electric eel', color: 0x8a63d2, accent: 0xffe04f,
    tip: 'A quick pause means a pop. A crackling coil means a push is coming!',
  },
  spitz: {
    name: 'SPITZ', species: 'puffer shark', color: 0x6f8fae, accent: 0xeef4f7,
    tip: 'Puffs up and spits trap bubbles along clear lines. Mash to wriggle free.',
  },
  whirl: {
    name: 'WHIRL', species: 'starfish', color: 0xff6b8f, accent: 0xffa0bb,
    tip: 'Faster than you, but has to stop and pant. Strike while it rests!',
  },
};

export interface EnemyParams {
  speed: number;
  far: number; // speed when 6+ cells from Clawd (voltz)
  hurry: number;
  wander: number; // seconds of aimless wandering after hatching
  push: boolean;
  popWind: number; // seconds of tell before popping
  pushWind: number; // seconds of tell before pushing
  rand: number; // chance of a random move at a decision
  aware: number; // chance to notice a moving bubble lane
  attack: number; // chance to take an opportunistic shot
  dig: number; // path cost bias for digging through bubbles
}

/**
 * Port of enemy.gd PARAMS (prototype kinds 0..3 map to the DESIGN.md enemy table, in order).
 * One balance change: the Whirl swims 5.2 cells/s (prototype 5.6). It is still
 * clearly faster than Clawd (4.8; 5.4–5.5 with the round 6–8 speedMult) and
 * must still rest and pant, but now that it really does pant (game.ts: the
 * prototype's rest check never fired while it chased without pausing), 5.6 on
 * the open round 7/8 boards left no way out: the bot benchmark lost ~2 lives a
 * minute there, ~0.25–0.9 at 5.2 (tests/bot-bench.test.ts, tests/bot.test.ts).
 */
export const ENEMY_PARAMS: Record<EnemyKind, EnemyParams> = {
  gnasher: { speed: 2.3, far: 2.3, hurry: 4.6, wander: 4.5, push: false, popWind: 1.0, pushWind: 1.0, rand: 0.3, aware: 0.35, attack: 0.0, dig: 4.0 },
  voltz: { speed: 2.3, far: 4.6, hurry: 6.9, wander: 1.6, push: true, popWind: 0.35, pushWind: 0.85, rand: 0.15, aware: 0.6, attack: 0.65, dig: 3.0 },
  spitz: { speed: 3.6, far: 3.6, hurry: 5.2, wander: 0.8, push: true, popWind: 0.3, pushWind: 0.5, rand: 0.12, aware: 0.7, attack: 0.55, dig: 3.0 },
  whirl: { speed: 5.2, far: 5.2, hurry: 6.4, wander: 0.35, push: true, popWind: 0.14, pushWind: 0.18, rand: 0.06, aware: 0.92, attack: 0.9, dig: 2.5 },
};
/** Spitz trap-bubble charge (tell) duration and cooldown range. */
export const SPITZ_CHARGE_TIME = 0.55;
export const SPITZ_COOLDOWN_MIN = 3.2;
export const SPITZ_COOLDOWN_MAX = 4.2;
export const SPITZ_RANGE = 9;
/** Whirl rest cycle. */
export const WHIRL_REST_TIME = 0.65;
export const WHIRL_REST_EVERY_MIN = 2.6;
export const WHIRL_REST_EVERY_MAX = 3.3;
export const WHIRL_REST_SPEED = 1.2;

export const ROUND_COUNT = 8;
export const ROUND_NAMES: readonly string[] = [
  'Kelp Shallows',
  'Coral Commons',
  'Voltage Alley',
  'Spitz Shelf',
  'Rebound Reef',
  'Whirlpool Crossing',
  'The Trench',
  'Abyssal Finale',
];

export const BIOMES: readonly BiomeId[] = ['shallows', 'reef', 'wreck', 'abyss'];
export const BIOME_NAMES: Record<BiomeId, string> = {
  shallows: 'Sunlit Shallows',
  reef: 'Coral Reef',
  wreck: 'Sunken Wreck',
  abyss: 'Abyss',
};
/**
 * Biome per round (index = round - 1), two rounds each, chosen to fit the names:
 * shallows 1 Kelp Shallows, 4 Spitz Shelf · reef 2 Coral Commons, 5 Rebound Reef ·
 * wreck 3 Voltage Alley, 6 Whirlpool Crossing · abyss 7 The Trench, 8 Abyssal Finale.
 */
export const ROUND_BIOMES: readonly BiomeId[] = ['shallows', 'reef', 'wreck', 'shallows', 'reef', 'wreck', 'abyss', 'abyss'];
/** Biome of a round; repeats each lap. */
export function biomeForRound(round: number): BiomeId {
  return ROUND_BIOMES[(((round - 1) % ROUND_COUNT) + ROUND_COUNT) % ROUND_COUNT];
}
export function roundName(round: number): string {
  return ROUND_NAMES[(((round - 1) % ROUND_COUNT) + ROUND_COUNT) % ROUND_COUNT];
}

export const EXTRA_LETTERS = ['E', 'X', 'T', 'R', 'A'] as const;
export const EXTRA_COLORS = [0xff5d73, 0xffa142, 0xffe04f, 0x5ee07a, 0x54b6ff] as const;

// ---------------------------------------------------------------- palette

export const PALETTE = {
  clawd: 0xda7758,
  clawdLight: 0xf2a586,
  clawdDark: 0xa44a30,
  clawdEye: 0x1c0f0b,
  clawdOutline: 0x5a2414,
  ink: 0x0d1b26,
  text: 0xf4fbfc,
  textMuted: 0x9fc6cf,
  gold: 0xffd166,
  danger: 0xff5a47,
  superDanger: 0xc04dff,
  water: 0x0a3a4c,
  waterDeep: 0x041520,
  panel: 0x05171f,
  panelEdge: 0x59bfd9,
  jewel: 0x7dffc6,
  jewelDark: 0x10a368,
  dynamite: 0xff5a44,
  dynamiteDark: 0xb81f17,
  superDynamite: 0xc35cff,
  superDynamiteDark: 0x6b1ea8,
  trap: 0xc0f7ff,
} as const;

/** Bubble body tint (port of BUBBLE_TINT). */
export const BUBBLE_TINT: Record<BubbleKind, { color: number; alpha: number }> = {
  white: { color: 0xc7f2ff, alpha: 0.22 },
  blue: { color: 0x388cff, alpha: 0.62 },
  purple: { color: 0xd947ff, alpha: 0.62 },
  dyn: { color: 0xffd9cc, alpha: 0.2 },
  bigdyn: { color: 0xffccff, alpha: 0.24 },
  jewel: { color: 0xb3ffe0, alpha: 0.24 },
  egg: { color: 0xf2ebd1, alpha: 0.32 },
};
/** Bubble rim colour (from bubble.gd refresh_look). */
export const BUBBLE_RIM: Record<BubbleKind, number> = {
  white: 0x0a3345, blue: 0x051a61, purple: 0x42085c, dyn: 0x0a3345, bigdyn: 0x0a3345, jewel: 0x053d2e, egg: 0x0a3345,
};

/** The player's entity id (enemy, bubble, projectile and air ids start above it). */
export const PLAYER_ID = 1;
