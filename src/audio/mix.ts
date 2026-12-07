/**
 * src/audio/mix.ts — per-sound mix table (owner: audio agent).
 *
 * Every file from tools/gen_audio.mjs is loudness-normalised (one-shots to
 * about -14 LUFS over their loudest 200 ms, loops to -16/-17 LUFS
 * integrated), so `db` here is the designed balance, not a loudness fix.
 */

export type Bus = 'sfx' | 'ui' | 'jingle';

export interface SoundMix {
  /** Base level in dB. */
  db: number;
  /** Random pitch jitter, ± semitones. */
  pitchJ: number;
  /** Random volume jitter, ± dB. */
  volJ: number;
  /** Max simultaneous voices of this sound (oldest is choked). */
  voices: number;
  /** Minimum seconds between two starts (closer requests are dropped). */
  gap: number;
  bus: Bus;
  /** Duck the music by this many dB while it plays (jingles). */
  duck?: number;
  /** Sounds sharing a choke group cut each other (rising chain stingers). */
  choke?: string;
}

const d = (db: number, o: Partial<SoundMix> = {}): SoundMix => ({ db, pitchJ: 0.35, volJ: 1, voices: 3, gap: 0.03, bus: 'sfx', ...o });
const jingle = (db: number, duck = 9, o: Partial<SoundMix> = {}): SoundMix => d(db, { pitchJ: 0, volJ: 0, voices: 1, gap: 0.2, bus: 'jingle', duck, ...o });
const ui = (db: number): SoundMix => d(db, { pitchJ: 0.15, volJ: 0.5, voices: 2, gap: 0.04, bus: 'ui' });

export const MIX: Record<string, SoundMix> = {
  // bubbles
  push: d(-4, { pitchJ: 0.7, volJ: 1.5, voices: 3 }),
  pop: d(-7, { pitchJ: 1.6, volJ: 2, voices: 6, gap: 0.012 }),
  stop: d(-6, { pitchJ: 0.9, volJ: 1.5, voices: 3 }),
  knock: d(-6, { pitchJ: 1.2, volJ: 1.5, voices: 3 }),
  boing: d(-4, { pitchJ: 0.3, voices: 3 }),
  clunk: d(-7, { pitchJ: 0.8, voices: 2, gap: 0.05 }),
  whiff: d(-11, { pitchJ: 1.2, voices: 2, gap: 0.05 }),
  inflate: d(-6, { pitchJ: 0.8, voices: 5, gap: 0.02 }),
  fizz: d(-12, { pitchJ: 1, voices: 2, gap: 0.08 }),
  relocate: d(-11, { pitchJ: 1.2, voices: 3, gap: 0.03 }),
  fuse: d(-15, { pitchJ: 2, volJ: 3, voices: 2, gap: 0.06 }),
  fuse_light: d(-6, { pitchJ: 0.6, voices: 3, gap: 0.04 }),
  boom: d(-1.5, { pitchJ: 0.8, volJ: 1, voices: 3, gap: 0.04 }),
  boom_big: d(-0.5, { pitchJ: 0.5, volJ: 0.5, voices: 2, gap: 0.06 }),
  // eggs and fish
  egg: d(-5, { pitchJ: 0.8, voices: 3 }),
  hatch_warn: d(-11, { pitchJ: 0, volJ: 0, voices: 2, gap: 0.08 }),
  hatch: d(-5, { pitchJ: 0.6, voices: 3, gap: 0.05 }),
  surprise: d(-4, { pitchJ: 0, voices: 1, gap: 0.3 }),
  squish: d(-2, { pitchJ: 0.2, volJ: 0.8, voices: 4, gap: 0.01 }),
  splat: d(-5, { pitchJ: 1, volJ: 1.5, voices: 4, gap: 0.02 }),
  windup: d(-13, { pitchJ: 0.5, voices: 2, gap: 0.1 }),
  nibble: d(-13, { pitchJ: 1, voices: 2, gap: 0.1 }),
  crackle: d(-10, { pitchJ: 1, voices: 2, gap: 0.12 }),
  zap: d(-13, { pitchJ: 1.5, voices: 2, gap: 0.1 }),
  trap_charge: d(-10, { pitchJ: 0.3, voices: 2, gap: 0.15 }),
  trap_fire: d(-6, { pitchJ: 0.6, voices: 2, gap: 0.05 }),
  trapped: d(-3, { pitchJ: 0, voices: 1, gap: 0.2 }),
  capture: d(-5, { pitchJ: 0.3, voices: 2, gap: 0.08 }),
  stun: d(-11, { pitchJ: 1, voices: 2, gap: 0.12 }),
  pant: d(-17, { pitchJ: 1.5, voices: 2, gap: 0.3 }),
  // Clawd
  wall: d(-3, { pitchJ: 0.5, voices: 2, gap: 0.08 }),
  bump: d(-12, { pitchJ: 1.5, volJ: 2, voices: 1, gap: 0.12 }),
  wriggle: d(-8, { pitchJ: 2.5, volJ: 2, voices: 2, gap: 0.05 }),
  death: d(-2, { pitchJ: 0, volJ: 0, voices: 1, gap: 0.3 }),
  crushed: d(-2, { pitchJ: 0, volJ: 0, voices: 1, gap: 0.3 }),
  respawn: d(-7, { pitchJ: 0, volJ: 0, voices: 1, gap: 0.3 }),
  // pickups and scoring
  air: d(-13, { pitchJ: 1.5, voices: 2, gap: 0.08 }),
  letter: d(-4, { pitchJ: 0, volJ: 0.5, voices: 2, gap: 0.05 }),
  powerup: d(-4, { pitchJ: 0, volJ: 0, voices: 1, gap: 0.2 }),
  power_end: d(-8, { pitchJ: 0, volJ: 0, voices: 1, gap: 0.3 }),
  mult_lost: d(-9, { pitchJ: 0, volJ: 0, voices: 1, gap: 0.5 }),
  coin: d(-7, { pitchJ: 0.2, volJ: 1, voices: 3, gap: 0.04 }),
  jewel: d(-7, { pitchJ: 0.3, voices: 2, gap: 0.1 }),
  multiplier: d(-3, { pitchJ: 0, volJ: 0, voices: 1, gap: 0.2 }),
  tick: d(-13, { pitchJ: 0, volJ: 0.5, voices: 2, gap: 0.025 }),
  beep: d(-11, { pitchJ: 0, volJ: 0, voices: 1, gap: 0.2 }),
  hurry: d(-3, { pitchJ: 0, volJ: 0, voices: 1, gap: 0.5, duck: 6 }),
  go: d(-5, { pitchJ: 0, volJ: 0, voices: 1, gap: 0.3 }),
  select: ui(-6),
  // jingles and stingers (duck the music)
  round_start: jingle(-2, 12),
  round_clear: jingle(-1.5, 14),
  extra_life: jingle(-2, 9),
  game_over: jingle(-2, 14),
  new_best: jingle(-1.5, 12),
  best_sting: jingle(-4, 6),
  jackpot: jingle(-2, 10),
  jewel_bonus: jingle(-2.5, 8),
  encounter: jingle(-2, 10),
  chain2: jingle(-6, 3, { choke: 'chain', voices: 2 }),
  chain3: jingle(-5, 4, { choke: 'chain', voices: 2 }),
  chain4: jingle(-4, 5, { choke: 'chain', voices: 2 }),
  chain5: jingle(-3.5, 6, { choke: 'chain', voices: 2 }),
  chain6: jingle(-3, 7, { choke: 'chain', voices: 2 }),
  // UI
  ui_move: ui(-9),
  ui_confirm: ui(-5),
  ui_back: ui(-8),
  ui_toggle: ui(-8),
  pause: ui(-6),
  resume: ui(-6),
  card_close: ui(-7),
};

export const DEFAULT_MIX: SoundMix = d(-6);

/** Music bus levels (linear) and loop-specific trims. */
export const MUSIC_LEVEL = 0.5;
export const HURRY_LAYER_LEVEL = 0.9;
export const AMBIENCE_LEVEL = 0.55;
/** Music speed-up while HURRY is on (one semitone: stays in tune with itself). */
export const HURRY_RATE = 2 ** (1 / 12);
