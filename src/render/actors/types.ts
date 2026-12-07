/**
 * src/render/actors/types.ts — internal contracts between the fish view
 * (state → pose) and the per-kind art (pose → pixels).
 */

import type { Container } from 'pixi.js';
import type { EyeMode } from './eye';

/** Everything a fish's art needs to draw one frame. Art is drawn facing +x. */
export interface FishPose {
  /** Animation seconds (world time, faster when berserk). */
  t: number;
  /** World seconds this frame. */
  dt: number;
  /** 0..1 swim intensity (tail/fin amplitude). */
  swim: number;
  /** Tail/fin phase in radians. */
  wag: number;
  /** Look direction in art space (−1..1). */
  lookX: number;
  lookY: number;
  /** 0 closed → 1 wide open. */
  mouth: number;
  lidTop: number;
  lidBot: number;
  /** 0..1 angry brows. */
  angry: number;
  /** 0..1 worried brows. */
  worry: number;
  eye: EyeMode;
  /** Voltz push wind-up 0..1 (coil). */
  coil: number;
  /** Voltz electricity 0..1. */
  crackle: number;
  /** Spitz trap charge 0..1 (puffed cheeks). */
  charge: number;
  /** Whirl rest 0..1 (pale, curled, panting). */
  rest: number;
  /** Whirl body rotation (radians). */
  spin: number;
  /** Panting 0..1 (mouth gulps). */
  pant: number;
  /** Extra head rotation in art space (radians; Voltz aims its head at a vertical push). */
  headTurn: number;
  /** 0..1 squished flat against a bubble (fins fold down). */
  flat: number;
  /**
   * Minimum seconds between full body re-tessellations for art that rebuilds
   * its body procedurally (Voltz). 0 = every frame; calm states use 1/30;
   * Infinity = freeze (rebuild only when the key inputs change).
   */
  lod: number;
}

export interface FishArt {
  readonly root: Container;
  /** Distance from the art origin to the mouth along +x (aim line origin). */
  readonly mouthX: number;
  pose(p: FishPose): void;
}
