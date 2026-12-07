/**
 * src/app/gamepad.ts — Gamepad API polling (standard mapping).
 *
 * Owner: app agent.
 *
 * - D-pad (buttons 12–15) and the left stick both steer. The stick is
 *   quantised to its dominant axis with hysteresis: it engages past
 *   STICK_ON, releases below STICK_OFF, and only switches axis when the other
 *   axis leads by AXIS_SWITCH, so a diagonal thumb never jitters between two
 *   directions (a grid game needs one clean direction at a time).
 * - A (0) push / confirm · B (1) back (close card, resume) · X (2) restart and
 *   Y (3) quit while paused · Back/Select (8) mute · Start (9) start / pause.
 * - Polled once per rendered frame; edges are latched by the InputLatch, so a
 *   quick tap between sim steps is never lost.
 * - rumble(strong, weak, ms) plays a dual-rumble effect where supported.
 */

import type { Dir } from '../sim/types';
import type { InputSink } from './inputmix';
import type { MetaKey } from './keyboard';

const STICK_ON = 0.5;
const STICK_OFF = 0.3;
const AXIS_SWITCH = 0.18;

const BTN = { a: 0, b: 1, x: 2, y: 3, select: 8, start: 9, up: 12, down: 13, left: 14, right: 15 } as const;
const META_BUTTONS: Array<[number, MetaKey]> = [
  [BTN.start, 'start'],
  [BTN.b, 'back'],
  [BTN.x, 'restart'],
  [BTN.y, 'quit'],
  [BTN.select, 'mute'],
];

const ZERO: Dir = { x: 0, y: 0 };

interface PadState {
  buttons: boolean[];
  stick: Dir;
  held: Dir;
  /**
   * Set by releaseAll (pause / mode change): the next direction this pad
   * reports is re-sent as HELD only, not as a new press, so a stick still
   * held through pause → resume keeps Clawd swimming without a phantom tap.
   */
  quiet: boolean;
}

export interface Gamepads {
  /** Poll all pads; call once per frame. */
  poll(): void;
  /** Number of connected pads. */
  readonly count: number;
  /** Forget held state (pause / blur). */
  releaseAll(): void;
  rumble(strong: number, weak: number, ms: number): void;
}

function pressed(b: GamepadButton | undefined): boolean {
  return !!b && (b.pressed || b.value > 0.5);
}

function quantise(ax: number, ay: number, prev: Dir): Dir {
  const mx = Math.abs(ax);
  const my = Math.abs(ay);
  const mag = Math.max(mx, my);
  const engaged = prev.x !== 0 || prev.y !== 0;
  if (mag < (engaged ? STICK_OFF : STICK_ON)) return ZERO;
  if (engaged) {
    // Keep the current axis unless the other one clearly leads.
    if (prev.x !== 0) {
      if (my > mx + AXIS_SWITCH) return { x: 0, y: Math.sign(ay) };
      return mx >= STICK_OFF ? { x: Math.sign(ax), y: 0 } : { x: 0, y: Math.sign(ay) };
    }
    if (mx > my + AXIS_SWITCH) return { x: Math.sign(ax), y: 0 };
    return my >= STICK_OFF ? { x: 0, y: Math.sign(ay) } : { x: Math.sign(ax), y: 0 };
  }
  return mx >= my ? { x: Math.sign(ax), y: 0 } : { x: 0, y: Math.sign(ay) };
}

export function bindGamepads(sink: InputSink, onMeta: (k: MetaKey) => void, onAny: () => void): Gamepads {
  const pads = new Map<number, PadState>();
  const supported = typeof navigator !== 'undefined' && typeof navigator.getGamepads === 'function';
  let count = 0;
  let lastHeld: Dir = ZERO;

  const onConnect = (e: GamepadEvent) => {
    pads.set(e.gamepad.index, { buttons: [], stick: ZERO, held: ZERO, quiet: false });
  };
  const onDisconnect = (e: GamepadEvent) => {
    pads.delete(e.gamepad.index);
  };
  if (supported) {
    window.addEventListener('gamepadconnected', onConnect);
    window.addEventListener('gamepaddisconnected', onDisconnect);
  }

  function poll(): void {
    if (!supported) return;
    let list: ReadonlyArray<Gamepad | null>;
    try {
      list = navigator.getGamepads();
    } catch {
      return;
    }
    count = 0;
    let held: Dir = ZERO;
    let heldFresh = false;
    for (const gp of list) {
      if (!gp || !gp.connected) continue;
      count++;
      let st = pads.get(gp.index);
      if (!st) {
        st = { buttons: [], stick: ZERO, held: ZERO, quiet: false };
        pads.set(gp.index, st);
      }
      const b = gp.buttons;
      const now = b.map(pressed);
      const edge = (i: number) => !!now[i] && !st.buttons[i];

      // Directions: d-pad wins over the stick.
      const dpad: Dir = {
        x: (now[BTN.right] ? 1 : 0) - (now[BTN.left] ? 1 : 0),
        y: (now[BTN.down] ? 1 : 0) - (now[BTN.up] ? 1 : 0),
      };
      let padDir: Dir = ZERO;
      if (dpad.x !== 0 || dpad.y !== 0) {
        // Two d-pad buttons at once: keep the one already held, else the newest edge.
        if (dpad.x !== 0 && dpad.y !== 0) {
          if (st.held.x === dpad.x && st.held.y === 0) padDir = { x: dpad.x, y: 0 };
          else if (st.held.y === dpad.y && st.held.x === 0) padDir = { x: 0, y: dpad.y };
          else padDir = edge(BTN.up) || edge(BTN.down) ? { x: 0, y: dpad.y } : { x: dpad.x, y: 0 };
        } else padDir = dpad;
        st.stick = ZERO;
      } else {
        st.stick = quantise(gp.axes[0] ?? 0, gp.axes[1] ?? 0, st.stick);
        padDir = st.stick;
      }
      if (padDir.x !== st.held.x || padDir.y !== st.held.y) {
        if (padDir.x !== 0 || padDir.y !== 0) {
          if (!st.quiet) {
            onAny();
            sink.pressDir(padDir);
          }
          heldFresh = true;
        }
        st.held = padDir;
      }
      st.quiet = false;
      if (padDir.x !== 0 || padDir.y !== 0) {
        if (heldFresh || (held.x === 0 && held.y === 0)) held = padDir;
      }

      if (edge(BTN.a)) {
        onAny();
        sink.pressAction();
        onMeta('push');
      }
      for (const [i, k] of META_BUTTONS) {
        if (edge(i)) {
          onAny();
          onMeta(k);
        }
      }
      st.buttons = now;
    }
    if (held.x !== lastHeld.x || held.y !== lastHeld.y) {
      lastHeld = held;
      sink.setHeld(held);
    }
  }

  return {
    poll,
    get count() {
      return count;
    },
    releaseAll() {
      // Clear the latch's held direction now. Each pad forgets what it was holding (but keeps
      // its stick hysteresis), so the next poll re-sends a still-held direction as held only.
      for (const st of pads.values()) {
        st.held = ZERO;
        st.quiet = true;
      }
      lastHeld = ZERO;
      sink.setHeld(ZERO);
    },
    rumble(strong, weak, ms) {
      if (!supported) return;
      try {
        for (const gp of navigator.getGamepads()) {
          const act = gp?.vibrationActuator as
            | { playEffect?: (t: string, p: Record<string, number>) => Promise<unknown> }
            | undefined
            | null;
          act?.playEffect?.('dual-rumble', { duration: ms, strongMagnitude: strong, weakMagnitude: weak })?.catch(() => undefined);
        }
      } catch {
        // ignore
      }
    },
  };
}
