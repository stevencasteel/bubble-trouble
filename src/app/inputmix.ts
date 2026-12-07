/**
 * src/app/inputmix.ts — merges keyboard, gamepad and touch into the one
 * InputLatch the sim reads.
 *
 * Owner: app agent.
 *
 * Every source reports its own held direction. The latch's held direction is
 * the one from the source that most recently STARTED holding something (last
 * pressed wins across devices, like the keyboard's own key stack), so a
 * resting thumb on the touch stick never cancels an arrow key and vice versa.
 * Edges (direction presses, push) go straight to the latch.
 */

import type { InputLatch } from '../sim/input';
import type { Dir } from '../sim/types';

export type InputSource = 'keyboard' | 'gamepad' | 'touch';

/** What a device binding feeds. */
export interface InputSink {
  setHeld(d: Dir): void;
  pressDir(d: Dir): void;
  pressAction(): void;
}

const ZERO: Dir = { x: 0, y: 0 };
const isZero = (d: Dir) => d.x === 0 && d.y === 0;

export class InputMixer {
  private held = new Map<InputSource, Dir>();
  /** Sources in the order they last started holding (most recent last). */
  private order: InputSource[] = [];
  /** Called whenever a source produces input (device switching: touch UI hides on keys/pad). */
  onActivity: ((src: InputSource) => void) | null = null;

  constructor(private latch: InputLatch) {}

  /** A sink bound to one source. */
  sink(src: InputSource): InputSink {
    return {
      setHeld: (d) => this.setHeld(src, d),
      pressDir: (d) => {
        this.onActivity?.(src);
        this.latch.pressDir(d);
      },
      pressAction: () => {
        this.onActivity?.(src);
        this.latch.pressAction();
      },
    };
  }

  setHeld(src: InputSource, d: Dir): void {
    const prev = this.held.get(src) ?? ZERO;
    if (prev.x === d.x && prev.y === d.y) return;
    this.held.set(src, { x: d.x, y: d.y });
    if (!isZero(d)) {
      const i = this.order.indexOf(src);
      if (i >= 0) this.order.splice(i, 1);
      this.order.push(src);
    }
    this.sync();
  }

  /** Forget everything held (pause, blur, mode change). */
  releaseAll(): void {
    this.held.clear();
    this.order.length = 0;
    this.sync();
  }

  private sync(): void {
    for (let i = this.order.length - 1; i >= 0; i--) {
      const d = this.held.get(this.order[i]);
      if (d && !isZero(d)) {
        this.latch.setHeld(d);
        return;
      }
    }
    this.latch.setHeld(ZERO);
  }
}
