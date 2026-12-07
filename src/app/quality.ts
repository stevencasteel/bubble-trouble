/**
 * src/app/quality.ts — adaptive quality.
 *
 * Owner: app agent.
 *
 *   'high'   full device pixel ratio (capped at 3), bloom on
 *   'medium' renderer resolution capped at 1.5
 *   'low'    resolution 1, and AppView.quality === 'low' tells fx to skip
 *            bloom (and other modules may thin out decoration)
 * The level is published as AppView.quality and the app event 'quality'.
 * `?quality=high|medium|low` pins a level (no adaptation).
 *
 * Measuring: the app only feeds frames while the game is on a steady screen
 * (play or the title demo, tab visible, no card, no rotate prompt); anything
 * else, and any stall (> 0.5 s frame), restarts a short warm-up.
 *
 * Down: the average frame rate stays under SLOW_FPS for two WINDOW-second
 * windows in a row. A window whose frames are steady and sit at ~30 fps
 * (iOS Low Power Mode, a 30 Hz display, a browser frame cap) is a CAP, not
 * slowness: lowering the resolution cannot help, so it never counts.
 *
 * Up: after UP_GOOD good windows in a row (>= GOOD_FPS average) and at least
 * `cooldown` seconds since the last change, step back up one level. Every
 * time a step up has to be undone the cooldown doubles, so a device on the
 * edge settles instead of oscillating.
 */

import type { QualityLevel } from './types';

export type { QualityLevel };

export const QUALITY_DPR_CAP: Record<QualityLevel, number> = { high: 3, medium: 1.5, low: 1 };

const LEVELS: QualityLevel[] = ['low', 'medium', 'high'];

export const QUALITY_TUNING = {
  WARMUP: 3, // seconds after boot / a level change / becoming visible
  WINDOW: 4, // seconds per measurement window
  SLOW_FPS: 47, // average below this over a window = too slow
  GOOD_FPS: 57, // average at/above this = headroom
  UP_GOOD: 5, // good windows in a row (20 s) before stepping up
  COOLDOWN: 30, // seconds after any change before stepping up
  CAP_DT: 1 / 30, // a steady frame time here is a frame-rate cap
  CAP_TOL: 0.004, // ±4 ms around CAP_DT
  STEADY_CV: 0.12, // coefficient of variation below this = steady frames
};

export class QualityGovernor {
  level: QualityLevel;
  readonly pinned: boolean;
  private warm = QUALITY_TUNING.WARMUP;
  private acc = 0;
  private frames = 0;
  private sumSq = 0;
  private strikes = 0;
  private good = 0;
  /** Seconds of measured time since the last level change. */
  private sinceChange = 0;
  private cooldown = QUALITY_TUNING.COOLDOWN;
  /** The last change was a step up (if it has to be undone soon, back off longer). */
  private lastWasUp = false;

  constructor(
    pinned: QualityLevel | null,
    private onChange: (lvl: QualityLevel) => void,
  ) {
    this.level = pinned ?? 'high';
    this.pinned = pinned !== null;
  }

  /** Something hitchy happened (tab hidden, resize, mode switch): restart the warm-up. */
  rewarm(seconds = QUALITY_TUNING.WARMUP): void {
    this.warm = Math.max(this.warm, seconds);
    this.acc = 0;
    this.frames = 0;
    this.sumSq = 0;
  }

  /**
   * rawDt = unclamped real frame seconds; measuring = the game is on a
   * steady screen (see the file comment). Call once per frame.
   */
  frame(rawDt: number, measuring = true): void {
    if (this.pinned) return;
    if (!measuring) {
      this.rewarm(1);
      return;
    }
    if (rawDt <= 0 || rawDt > 0.5) {
      // A stall (tab switch, GC pause, debugger) says nothing about steady-state speed.
      this.rewarm(1);
      return;
    }
    if (this.warm > 0) {
      this.warm -= rawDt;
      return;
    }
    this.sinceChange += rawDt;
    this.acc += rawDt;
    this.frames++;
    this.sumSq += rawDt * rawDt;
    if (this.acc < QUALITY_TUNING.WINDOW) return;
    const mean = this.acc / this.frames;
    const variance = Math.max(0, this.sumSq / this.frames - mean * mean);
    const cv = Math.sqrt(variance) / mean;
    const fps = 1 / mean;
    this.acc = 0;
    this.frames = 0;
    this.sumSq = 0;
    this.judge(fps, cv < QUALITY_TUNING.STEADY_CV && Math.abs(mean - QUALITY_TUNING.CAP_DT) < QUALITY_TUNING.CAP_TOL);
  }

  private judge(fps: number, capped: boolean): void {
    const T = QUALITY_TUNING;
    const idx = LEVELS.indexOf(this.level);
    if (fps < T.SLOW_FPS && !capped) {
      this.good = 0;
      this.strikes++;
      if (this.strikes >= 2 && idx > 0) {
        // Undoing a recent step up: wait longer before the next try.
        if (this.lastWasUp && this.sinceChange < this.cooldown * 2) this.cooldown = Math.min(600, this.cooldown * 2);
        this.change(LEVELS[idx - 1], false);
      }
      return;
    }
    this.strikes = Math.max(0, this.strikes - 1);
    if (fps >= T.GOOD_FPS) this.good++;
    else this.good = 0;
    if (this.good >= T.UP_GOOD && this.sinceChange >= this.cooldown && idx < LEVELS.length - 1) {
      this.change(LEVELS[idx + 1], true);
    }
  }

  private change(lvl: QualityLevel, up: boolean): void {
    this.level = lvl;
    this.lastWasUp = up;
    this.strikes = 0;
    this.good = 0;
    this.sinceChange = 0;
    this.warm = QUALITY_TUNING.WARMUP;
    this.onChange(lvl);
  }
}
