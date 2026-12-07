/**
 * tests/helpers.ts — shared helpers for the sim specs (not a spec itself).
 * Owner: sim agent.
 */

import { CELL, H, SIM_DT, W } from '../src/sim/constants';
import type { SimEvent, SimEventOf, SimEventType } from '../src/sim/events';
import type { Game, StageSpec } from '../src/sim/game';
import { emptyInput, type SimInput } from '../src/sim/input';
import type { BoardCell, BubbleKind, Cell, Dir, EnemyKind, GameState } from '../src/sim/types';

export const R: Dir = { x: 1, y: 0 };
export const L: Dir = { x: -1, y: 0 };
export const D: Dir = { x: 0, y: 1 };
export const U: Dir = { x: 0, y: -1 };

const BUBBLE_CHARS: Record<string, BubbleKind> = { o: 'white', b: 'blue', p: 'purple', d: 'dyn', D: 'bigdyn', J: 'jewel', e: 'egg' };
const ENEMY_CHARS: Record<string, EnemyKind> = { G: 'gnasher', V: 'voltz', S: 'spitz', X: 'whirl' };

/**
 * ASCII board → StageSpec. Rows top to bottom (missing rows/cols are empty).
 * `.` empty · o white · b blue · p purple · d dyn · D bigdyn · J jewel · e egg ·
 * `@` Clawd · G/V/S/X gnasher/voltz/spitz/whirl (chasing).
 */
export function board(rows: string[], extra: Partial<StageSpec> = {}): StageSpec {
  const cells: BoardCell[] = [];
  const enemies: NonNullable<StageSpec['enemies']> = [];
  let player: Cell | undefined;
  rows.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      if (x >= W || y >= H) return;
      if (BUBBLE_CHARS[ch]) cells.push({ cell: { x, y }, kind: BUBBLE_CHARS[ch], eggType: ch === 'e' ? 'gnasher' : undefined });
      else if (ENEMY_CHARS[ch]) enemies.push({ kind: ENEMY_CHARS[ch], cell: { x, y } });
      else if (ch === '@') player = { x, y };
    });
  });
  return { cells, enemies, player, ...extra };
}

/** Step the game for `seconds` of sim time; returns every event produced. */
export function run(g: Game, seconds: number, input: SimInput | ((g: Game, i: number) => SimInput) = emptyInput(), until?: (e: SimEvent[]) => boolean): SimEvent[] {
  const out: SimEvent[] = [];
  const n = Math.round(seconds / SIM_DT);
  for (let i = 0; i < n; i++) {
    g.step(SIM_DT, typeof input === 'function' ? input(g, i) : input);
    const ev = g.drainEvents();
    out.push(...ev);
    if (until && until(ev)) break;
  }
  return out;
}

export function ofType<T extends SimEventType>(events: SimEvent[], type: T): SimEventOf<T>[] {
  return events.filter((e) => e.type === type) as SimEventOf<T>[];
}

/** One step holding `held`, optionally pressing push. */
export function input(held: Dir = { x: 0, y: 0 }, action = false, pressed: Dir = { x: 0, y: 0 }): SimInput {
  return { held: { ...held }, pressed: { ...pressed }, action, presses: pressed.x || pressed.y ? 1 : 0 };
}

/** Push in a direction (turn + push in the same step), then let things settle for `after` seconds. */
export function push(g: Game, d: Dir, after = 1.5): SimEvent[] {
  const ev = run(g, 1 / 120, input(d, true));
  return ev.concat(run(g, after));
}

export function bubbleAt(s: GameState, c: Cell) {
  const id = s.grid[c.y * W + c.x];
  return id ? s.bubbles.find((b) => b.id === id) ?? null : null;
}

export function cellOfPos(p: { x: number; y: number }): Cell {
  return { x: Math.floor(p.x / CELL), y: Math.floor(p.y / CELL) };
}

/** FNV-1a hash of the full state (stable key order from the sim's object shapes). */
export function hashState(s: GameState): string {
  const json = JSON.stringify(s, (_k, v) => (typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v));
  let h = 0x811c9dc5;
  for (let i = 0; i < json.length; i++) {
    h ^= json.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}
