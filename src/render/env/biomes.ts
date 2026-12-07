/**
 * src/render/env/biomes.ts — the look of each biome (colours, light, decor
 * layout). Owner: environment agent.
 *
 * Readability rule: floors stay mid-dark and low contrast so translucent
 * bubbles, fish and Clawd always read on top; light effects are additive and
 * faint over the field.
 */

import type { BiomeId } from '../../sim/types';

export interface BiomeLook {
  /** Full-bleed water gradient (letterbox, procedural vista). */
  waterTop: number;
  waterBottom: number;
  /** Seabed base colours (top → bottom of the field). */
  floorTop: number;
  floorBottom: number;
  /** How strongly the seabed texture's luminance shows (0..1). */
  floorDetail: number;
  /** How much of the texture's own hue variation survives (0..1). */
  floorChroma: number;
  /** How much of the texture's own colour (at floor brightness) shows through (0..1). */
  floorTexMix: number;
  /**
   * Optional duotone: ripple crests (bright texture detail) take this colour,
   * troughs keep the floor gradient. Gives a sunlit sandbed its warm hue
   * without raising overall contrast.
   */
  floorCrest?: number;
  /** Strength of the duotone (0..1). */
  floorCrestMix?: number;
  /** Tile size of the seabed texture in arena px. */
  floorTile: number;
  /** Procedural floor style when no texture: 0 sand ripples, 1 rubble, 2 silt+planks, 3 rock+specks. */
  floorStyle: number;
  caustic: number;
  causticStrength: number;
  rays: number;
  rayStrength: number;
  mote: number;
  moteAlpha: number;
  /** Arena rim band, highlight and outer shadow colours. */
  rim: number;
  rimLight: number;
  rimDark: number;
  /** Multiply tint and dimming for the vista art. */
  vistaTint: number;
  /** Depth fog colour for background decor. */
  fog: number;
  /** Tint for decor props (multiplied). */
  decorTint: number;
}

export const LOOKS: Record<BiomeId, BiomeLook> = {
  shallows: {
    waterTop: 0x3cb4cf,
    waterBottom: 0x0b4a63,
    floorTop: 0x469c9a,
    floorBottom: 0x2a7180,
    floorDetail: 0.28,
    floorChroma: 0.3,
    floorTexMix: 0.2,
    floorCrest: 0xae956a,
    floorCrestMix: 0.6,
    floorTile: 420,
    floorStyle: 0,
    caustic: 0xc4fbff,
    causticStrength: 0.32,
    rays: 0xd2f6ff,
    rayStrength: 0.14,
    mote: 0xe8fdff,
    moteAlpha: 0.55,
    rim: 0x47c3d3,
    rimLight: 0xd8fdff,
    rimDark: 0x06303d,
    vistaTint: 0xffffff,
    fog: 0x2a8fa8,
    decorTint: 0xffffff,
  },
  reef: {
    waterTop: 0x2d8fc4,
    waterBottom: 0x0a2e55,
    floorTop: 0x2b7097,
    floorBottom: 0x1a4a78,
    floorDetail: 0.28,
    floorChroma: 0.2,
    floorTexMix: 0.18,
    floorTile: 400,
    floorStyle: 1,
    caustic: 0xb8ecff,
    causticStrength: 0.16,
    rays: 0xc4e8ff,
    rayStrength: 0.11,
    mote: 0xdff2ff,
    moteAlpha: 0.5,
    rim: 0x5eb4ea,
    rimLight: 0xdff4ff,
    rimDark: 0x061d3a,
    vistaTint: 0xffffff,
    fog: 0x24609a,
    decorTint: 0xffffff,
  },
  wreck: {
    waterTop: 0x5a4f9e,
    waterBottom: 0x120f2e,
    floorTop: 0x3c3a72,
    floorBottom: 0x24224c,
    floorDetail: 0.42,
    floorChroma: 0.35,
    floorTexMix: 0.2,
    floorTile: 440,
    floorStyle: 2,
    caustic: 0xcfc0ff,
    causticStrength: 0.11,
    rays: 0xc0b0ff,
    rayStrength: 0.07,
    mote: 0xe2d9ff,
    moteAlpha: 0.45,
    rim: 0x9583dc,
    rimLight: 0xeee8ff,
    rimDark: 0x0e0a26,
    vistaTint: 0xf2eeff,
    fog: 0x3a3170,
    decorTint: 0xd8d2f2,
  },
  abyss: {
    waterTop: 0x165a62,
    waterBottom: 0x020c14,
    floorTop: 0x18444f,
    floorBottom: 0x0c2531,
    floorDetail: 0.5,
    floorChroma: 0.4,
    floorTexMix: 0.15,
    floorTile: 460,
    floorStyle: 3,
    caustic: 0x6af6e4,
    causticStrength: 0.06,
    rays: 0x7fe9e0,
    rayStrength: 0.035,
    mote: 0x8ffff0,
    moteAlpha: 0.7,
    rim: 0x35c6b8,
    rimLight: 0xb6fff6,
    rimDark: 0x02121a,
    vistaTint: 0xffffff,
    fog: 0x0d3440,
    decorTint: 0xbfdfe6,
  },
};

/**
 * One decor prop. Stage coordinates (1280×720 logical); `y` is the base
 * (bottom-centre anchor). `h` = drawn height. `depth` 0 = in front, 1 = far
 * (fogged and darker). Props are drawn in the background layer, so the
 * arena floor and the side panels always sit in front of them: they peek out
 * around the arena and through the panel glass, never over a play lane.
 */
export interface DecorPlacement {
  name: DecorName;
  x: number;
  y: number;
  h: number;
  flip?: boolean;
  depth?: number;
  /** Sway amplitude (radians of skew), 0 = rigid. */
  sway?: number;
  /** Rising bubble stream from the top of the prop (vents). */
  stream?: boolean;
  /** Extra multiply tint. */
  tint?: number;
  /** Horizontal stretch (low, wide silhouettes for the 30 px strip under the arena). */
  sx?: number;
}

export type DecorName = 'kelp_a' | 'kelp_b' | 'coral_a' | 'coral_b' | 'rock_a' | 'anemone' | 'wreck' | 'vent';

export const DECOR_NAMES: readonly DecorName[] = ['kelp_a', 'kelp_b', 'coral_a', 'coral_b', 'rock_a', 'anemone', 'wreck', 'vent'];

// Panel columns: left 14..176, right 1104..1266; arena 190..1090 × 30..690.
// Bottom strip below the arena: y 690..720 (more in tall windows). Props there
// are low and wide with their base just below the window edge, so their whole
// top contour sits inside the 30 px strip instead of being chopped; tall props
// stay in the corners, rising behind the panels.
export const DECOR: Record<BiomeId, DecorPlacement[]> = {
  shallows: [
    { name: 'kelp_a', x: 52, y: 742, h: 330, depth: 0.55, sway: 0.06 },
    { name: 'kelp_a', x: 150, y: 748, h: 250, depth: 0.35, sway: 0.07, flip: true },
    { name: 'kelp_b', x: 1236, y: 748, h: 230, depth: 0.45, sway: 0.05 },
    { name: 'kelp_a', x: 1128, y: 750, h: 300, depth: 0.5, sway: 0.065 },
    { name: 'rock_a', x: 104, y: 752, h: 112, depth: 0.15 },
    { name: 'anemone', x: 1196, y: 742, h: 92, depth: 0.1 },
    { name: 'coral_b', x: 1262, y: 744, h: 120, depth: 0.3, flip: true },
    { name: 'rock_a', x: 1082, y: 737, h: 44, sx: 1.35, depth: 0.12, flip: true },
    { name: 'rock_a', x: 192, y: 737, h: 44, sx: 1.35, depth: 0.12 },
    { name: 'anemone', x: 402, y: 735, h: 40, depth: 0.18 },
    { name: 'kelp_b', x: 640, y: 737, h: 46, depth: 0.2, sway: 0.04 },
    { name: 'rock_a', x: 692, y: 738, h: 32, sx: 1.5, depth: 0.2, flip: true },
    { name: 'rock_a', x: 872, y: 737, h: 38, sx: 1.45, depth: 0.16, flip: true },
  ],
  reef: [
    { name: 'coral_a', x: 60, y: 744, h: 240, depth: 0.4 },
    { name: 'kelp_a', x: 150, y: 750, h: 280, depth: 0.45, sway: 0.07, flip: true },
    { name: 'coral_b', x: 128, y: 750, h: 150, depth: 0.15 },
    { name: 'anemone', x: 30, y: 742, h: 90, depth: 0.05 },
    { name: 'coral_a', x: 1210, y: 746, h: 260, depth: 0.4, flip: true },
    { name: 'coral_b', x: 1122, y: 748, h: 170, depth: 0.2 },
    { name: 'anemone', x: 1262, y: 744, h: 96, depth: 0.05, flip: true },
    { name: 'coral_a', x: 1086, y: 735, h: 44, depth: 0.12 },
    { name: 'anemone', x: 196, y: 735, h: 42, depth: 0.12 },
    { name: 'coral_b', x: 520, y: 736, h: 44, sx: 1.15, depth: 0.18, flip: true },
    { name: 'rock_a', x: 566, y: 738, h: 30, sx: 1.5, depth: 0.2 },
    { name: 'rock_a', x: 770, y: 737, h: 38, sx: 1.45, depth: 0.16 },
    { name: 'coral_a', x: 948, y: 735, h: 42, depth: 0.18, flip: true },
  ],
  wreck: [
    { name: 'wreck', x: 1186, y: 748, h: 230, depth: 0.35, flip: true },
    { name: 'kelp_b', x: 36, y: 748, h: 270, depth: 0.5, sway: 0.05 },
    { name: 'rock_a', x: 116, y: 752, h: 130, depth: 0.25 },
    { name: 'kelp_a', x: 168, y: 752, h: 230, depth: 0.55, sway: 0.06 },
    { name: 'anemone', x: 70, y: 748, h: 70, depth: 0.05 },
    { name: 'coral_a', x: 1112, y: 752, h: 120, depth: 0.25, tint: 0xb9b0e0 },
    { name: 'kelp_b', x: 1262, y: 752, h: 200, depth: 0.5, sway: 0.05, flip: true },
    { name: 'rock_a', x: 1086, y: 737, h: 44, sx: 1.35, depth: 0.12 },
    { name: 'rock_a', x: 196, y: 737, h: 44, sx: 1.35, depth: 0.12, flip: true },
    { name: 'rock_a', x: 620, y: 738, h: 36, sx: 1.6, depth: 0.2 },
    { name: 'kelp_b', x: 664, y: 737, h: 44, depth: 0.22, sway: 0.04, flip: true },
    { name: 'anemone', x: 380, y: 735, h: 38, depth: 0.15, tint: 0xc9b8f2 },
    { name: 'kelp_b', x: 900, y: 737, h: 46, depth: 0.18, sway: 0.04 },
  ],
  abyss: [
    { name: 'vent', x: 92, y: 748, h: 190, depth: 0.3, stream: true },
    { name: 'rock_a', x: 168, y: 756, h: 110, depth: 0.2, tint: 0x8aa6b8 },
    { name: 'anemone', x: 34, y: 748, h: 86, depth: 0.1, tint: 0xa8f0ff },
    { name: 'vent', x: 1196, y: 750, h: 220, depth: 0.35, flip: true, stream: true },
    { name: 'rock_a', x: 1112, y: 758, h: 96, depth: 0.15, tint: 0x8aa6b8 },
    { name: 'anemone', x: 1262, y: 748, h: 80, depth: 0.1, tint: 0xa8f0ff, flip: true },
    { name: 'rock_a', x: 1086, y: 737, h: 44, sx: 1.35, depth: 0.12, tint: 0x9ab4c4 },
    { name: 'rock_a', x: 194, y: 737, h: 44, sx: 1.35, depth: 0.12, tint: 0x9ab4c4, flip: true },
    { name: 'vent', x: 470, y: 738, h: 46, sx: 1.3, depth: 0.12, stream: true },
    { name: 'rock_a', x: 512, y: 739, h: 28, sx: 1.5, depth: 0.2, tint: 0x9ab4c4 },
    { name: 'anemone', x: 800, y: 735, h: 38, depth: 0.12, tint: 0xa8f0ff },
  ],
};
