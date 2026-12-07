/**
 * src/sim/input.ts — the per-step input the sim consumes, and a latch that
 * guarantees edge presses are never lost (DESIGN fix 2: input pressed during
 * hit-stop, a card hold or between frames is applied when the sim resumes).
 *
 * Owner: sim agent (the app feeds it; the bot produces SimInput directly).
 *
 * Latch rules
 * - Direction presses go into a small FIFO (INPUT_DIR_QUEUE = 3). Each
 *   consume() hands out ONE queued direction as `pressed`, so a quick
 *   Up-then-Left during a hit-stop plays out as two turns on the next two
 *   steps. Older presses beyond the queue length are dropped (oldest first).
 * - `presses` counts EVERY direction press since the last consume (capped at
 *   INPUT_PRESS_CAP), independent of the queue: the sim applies one
 *   PLAYER_WRIGGLE per counted press while Clawd is trapped, so mashing during
 *   a hit-stop is not lost.
 * - `action` is a boolean edge: several push presses before one step count
 *   once (a push needs Clawd stationary anyway).
 * - The app consumes the latch only while the sim phase is 'play'. During
 *   'intro' it passes held-only input and keeps the edges, so a push pressed
 *   during the intro happens at GO. In the other phases (dying, clear, over)
 *   it clears the edges so stale presses never fire after a respawn.
 */

import type { Dir } from './types';

export const INPUT_DIR_QUEUE = 3;
export const INPUT_PRESS_CAP = 12;

export interface SimInput {
  /** Direction currently held (last pressed wins), or zero. */
  held: Dir;
  /** Oldest not-yet-consumed direction press, or zero. */
  pressed: Dir;
  /** Push/pop newly pressed since the previous consumed step. */
  action: boolean;
  /** Number of direction presses since the previous consumed step (wriggles). */
  presses: number;
}

export function emptyInput(): SimInput {
  return { held: { x: 0, y: 0 }, pressed: { x: 0, y: 0 }, action: false, presses: 0 };
}

/**
 * Collects raw key edges between sim steps. The app calls pressDir/pressAction/setHeld from
 * input handlers at any time; each sim step calls consume() which returns the
 * latched edges once and clears them. If no step runs (hit-stop, pause, card) the
 * edges simply wait. `clearEdges()` is for mode changes (e.g. pause menu).
 */
export class InputLatch {
  private held: Dir = { x: 0, y: 0 };
  private queue: Dir[] = [];
  private presses = 0;
  private action = false;

  setHeld(d: Dir): void {
    this.held = { x: d.x, y: d.y };
  }

  pressDir(d: Dir): void {
    this.queue.push({ x: d.x, y: d.y });
    if (this.queue.length > INPUT_DIR_QUEUE) this.queue.shift();
    this.presses = Math.min(INPUT_PRESS_CAP, this.presses + 1);
  }

  pressAction(): void {
    this.action = true;
  }

  /** Drop a pending push edge (e.g. the key press that dismissed a card). */
  dropAction(): void {
    this.action = false;
  }

  /** Read without clearing. */
  peek(): SimInput {
    const q = this.queue[0];
    return {
      held: { ...this.held },
      pressed: q ? { ...q } : { x: 0, y: 0 },
      action: this.action,
      presses: this.presses,
    };
  }

  /** Held direction only, edges untouched (intro / non-play phases). */
  heldOnly(): SimInput {
    return { held: { ...this.held }, pressed: { x: 0, y: 0 }, action: false, presses: 0 };
  }

  /** Read and clear: one queued direction, all counted presses, the action edge (held stays). */
  consume(): SimInput {
    const out = this.peek();
    this.queue.shift();
    this.presses = 0;
    this.action = false;
    return out;
  }

  clearEdges(): void {
    this.queue.length = 0;
    this.presses = 0;
    this.action = false;
  }

  reset(): void {
    this.held = { x: 0, y: 0 };
    this.clearEdges();
  }
}
