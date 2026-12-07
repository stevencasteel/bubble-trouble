/**
 * src/app/keyboard.ts — keyboard → InputLatch (directions, push) plus meta
 * keys (pause, mute, restart, quit). Last-pressed held direction wins, like
 * the prototype's dir_stack.
 *
 * Owner: app agent. (Touch controls and gamepad also live in src/app/.)
 * Keys: arrows/WASD swim, Space/X/Z/Enter push, Esc/P pause, M mute,
 * R restart and Q quit (pause menu), F fullscreen.
 */

import type { Dir } from '../sim/types';
import type { InputSink } from './inputmix';

/**
 * Meta actions shared by keyboard, gamepad and touch. 'push' is also sent so
 * menus can react; 'back' = gamepad B (close card, resume from pause);
 * 'start' = gamepad Start (start from the title, toggle pause in play).
 */
export type MetaKey = 'pause' | 'mute' | 'restart' | 'quit' | 'push' | 'back' | 'start' | 'fullscreen';

const DIR_KEYS: Record<string, Dir> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
  KeyA: { x: -1, y: 0 },
  KeyD: { x: 1, y: 0 },
  KeyW: { x: 0, y: -1 },
  KeyS: { x: 0, y: 1 },
};
const PUSH_KEYS = new Set(['Space', 'KeyX', 'KeyZ', 'Enter', 'NumpadEnter']);
const PAUSE_KEYS = new Set(['Escape', 'KeyP']);
const META_KEYS: Record<string, MetaKey> = { KeyM: 'mute', KeyR: 'restart', KeyQ: 'quit', KeyF: 'fullscreen' };

export interface Keyboard {
  /** Remove listeners. */
  dispose(): void;
  /** Forget held keys (on blur / mode change). */
  releaseAll(): void;
}

/**
 * @param latch   receives directions and push edges for the sim (an InputMixer sink)
 * @param onMeta  called for meta keys (and for push, so menus can react)
 * @param onAnyKey called on every keydown (audio unlock)
 */
export function bindKeyboard(latch: InputSink, onMeta: (k: MetaKey) => void, onAnyKey: () => void): Keyboard {
  const stack: string[] = [];

  const syncHeld = () => {
    const top = stack[stack.length - 1];
    latch.setHeld(top ? DIR_KEYS[top] : { x: 0, y: 0 });
  };

  const down = (ev: KeyboardEvent) => {
    onAnyKey();
    // Browser/OS shortcuts (Cmd+R, Ctrl+S, Cmd+W…) are never game input.
    if (ev.metaKey || ev.ctrlKey || ev.altKey) return;
    const code = ev.code;
    if (DIR_KEYS[code] || PUSH_KEYS.has(code) || PAUSE_KEYS.has(code) || META_KEYS[code]) ev.preventDefault();
    if (ev.repeat) return;
    if (DIR_KEYS[code]) {
      const i = stack.indexOf(code);
      if (i >= 0) stack.splice(i, 1);
      stack.push(code);
      latch.pressDir(DIR_KEYS[code]);
      syncHeld();
      return;
    }
    if (PUSH_KEYS.has(code)) {
      latch.pressAction();
      onMeta('push');
    } else if (PAUSE_KEYS.has(code)) onMeta('pause');
    else if (META_KEYS[code]) onMeta(META_KEYS[code]);
  };

  const up = (ev: KeyboardEvent) => {
    const i = stack.indexOf(ev.code);
    if (i >= 0) {
      stack.splice(i, 1);
      syncHeld();
    }
  };

  const releaseAll = () => {
    stack.length = 0;
    syncHeld();
  };

  window.addEventListener('keydown', down);
  window.addEventListener('keyup', up);
  window.addEventListener('blur', releaseAll);
  return {
    dispose() {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
      window.removeEventListener('blur', releaseAll);
    },
    releaseAll,
  };
}
