/**
 * src/sim/grid.ts — cell/pixel helpers and direction constants.
 * Port of the static helpers in godot/scripts/k.gd. Pure functions only.
 *
 * Owner: sim agent (everyone may import).
 */

import { CELL, H, W } from './constants';
import type { Cell, Dir, Vec2 } from './types';

export const RIGHT: Readonly<Dir> = Object.freeze({ x: 1, y: 0 });
export const LEFT: Readonly<Dir> = Object.freeze({ x: -1, y: 0 });
export const DOWN: Readonly<Dir> = Object.freeze({ x: 0, y: 1 });
export const UP: Readonly<Dir> = Object.freeze({ x: 0, y: -1 });
export const ZERO_DIR: Readonly<Dir> = Object.freeze({ x: 0, y: 0 });
/** Same order as k.gd DIRS: right, left, down, up. */
export const DIRS: readonly Readonly<Dir>[] = [RIGHT, LEFT, DOWN, UP];

/** Arena-pixel centre of a cell. */
export function center(c: Cell, out: Vec2 = { x: 0, y: 0 }): Vec2 {
  out.x = (c.x + 0.5) * CELL;
  out.y = (c.y + 0.5) * CELL;
  return out;
}

export function inBounds(c: Cell): boolean {
  return c.x >= 0 && c.y >= 0 && c.x < W && c.y < H;
}

export function isBorder(c: Cell): boolean {
  return c.x === 0 || c.y === 0 || c.x === W - 1 || c.y === H - 1;
}

/** Cell containing an arena-pixel point, clamped to the board. */
export function toCell(p: Vec2): Cell {
  return {
    x: Math.min(W - 1, Math.max(0, Math.floor(p.x / CELL))),
    y: Math.min(H - 1, Math.max(0, Math.floor(p.y / CELL))),
  };
}

/** Row-major index into W*H arrays. */
export function idx(c: Cell): number {
  return c.y * W + c.x;
}

export function cellOf(i: number): Cell {
  return { x: i % W, y: Math.floor(i / W) };
}

export function manhattan(a: Cell, b: Cell): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/** Chebyshev distance (king moves). */
export function cheb(a: Cell, b: Cell): number {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

export function cellEq(a: Cell, b: Cell): boolean {
  return a.x === b.x && a.y === b.y;
}

export function addDir(c: Cell, d: Dir, n = 1): Cell {
  return { x: c.x + d.x * n, y: c.y + d.y * n };
}

export function dirEq(a: Dir, b: Dir): boolean {
  return a.x === b.x && a.y === b.y;
}

export function isZero(d: Dir): boolean {
  return d.x === 0 && d.y === 0;
}

export function negate(d: Dir): Dir {
  return { x: -d.x, y: -d.y };
}

/** Index 0..3 into DIRS, or -1 for zero. */
export function dirIndex(d: Dir): number {
  for (let i = 0; i < 4; i++) if (DIRS[i].x === d.x && DIRS[i].y === d.y) return i;
  return -1;
}

/** Angle in radians of a direction (right = 0, down = +π/2, screen coords). */
export function dirAngle(d: Dir): number {
  return Math.atan2(d.y, d.x);
}

/**
 * Render interpolation: lerp(prevPos, pos, alpha) into `out` (alpha =
 * ctx.time.alpha, 0..1). Works for any entity with pos/prevPos.
 */
export function lerpPos(e: { pos: Vec2; prevPos: Vec2 }, alpha: number, out: Vec2 = { x: 0, y: 0 }): Vec2 {
  out.x = e.prevPos.x + (e.pos.x - e.prevPos.x) * alpha;
  out.y = e.prevPos.y + (e.pos.y - e.prevPos.y) * alpha;
  return out;
}
