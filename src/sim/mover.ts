/**
 * src/sim/mover.ts — grid locomotion shared by Clawd and the fish
 * (port of godot/scripts/mover.gd). Characters glide between cell centres;
 * every routing decision happens at a centre.
 *
 * Owner: sim agent.
 */

import { CELL } from './constants';
import type { Cell, Dir, MoverState } from './types';

/** Teleport to a cell centre (pos and prevPos together: no interpolation smear). */
export function place(m: MoverState, c: Cell): void {
  m.cell = { x: c.x, y: c.y };
  m.fromCell = { x: c.x, y: c.y };
  m.toCell = { x: c.x, y: c.y };
  m.t = 0;
  m.moving = false;
  m.moveDir = { x: 0, y: 0 };
  m.pos.x = m.prevPos.x = (c.x + 0.5) * CELL;
  m.pos.y = m.prevPos.y = (c.y + 0.5) * CELL;
}

export function startMove(m: MoverState, d: Dir): void {
  m.fromCell = { x: m.cell.x, y: m.cell.y };
  m.toCell = { x: m.cell.x + d.x, y: m.cell.y + d.y };
  m.moveDir = { x: d.x, y: d.y };
  m.facing = { x: d.x, y: d.y };
  m.t = 0;
  m.moving = true;
}

export function reverse(m: MoverState): void {
  const tmp = m.fromCell;
  m.fromCell = m.toCell;
  m.toCell = tmp;
  m.cell = { x: m.fromCell.x, y: m.fromCell.y };
  m.moveDir = { x: -m.moveDir.x, y: -m.moveDir.y };
  m.facing = { x: m.moveDir.x, y: m.moveDir.y };
  m.t = 1 - m.t;
}

/**
 * Advance along the current segment. Returns leftover seconds once a centre
 * is reached (>= 0), or -1 while still travelling.
 */
export function advance(m: MoverState, dt: number): number {
  if (!m.moving) return dt;
  const before = m.t;
  m.t += m.speed * dt;
  if (m.t >= 1) {
    const left = m.speed > 0 ? (m.t - 1) / m.speed : 0;
    m.distance += (1 - before) * CELL;
    m.cell = { x: m.toCell.x, y: m.toCell.y };
    m.fromCell = { x: m.toCell.x, y: m.toCell.y };
    m.t = 0;
    m.moving = false;
    m.pos.x = (m.cell.x + 0.5) * CELL;
    m.pos.y = (m.cell.y + 0.5) * CELL;
    return left;
  }
  m.distance += (m.t - before) * CELL;
  const ax = (m.fromCell.x + 0.5) * CELL;
  const ay = (m.fromCell.y + 0.5) * CELL;
  m.pos.x = ax + ((m.toCell.x + 0.5) * CELL - ax) * m.t;
  m.pos.y = ay + ((m.toCell.y + 0.5) * CELL - ay) * m.t;
  return -1;
}

/** The cell the body mostly occupies right now. */
export function here(m: MoverState): Cell {
  if (m.moving) return m.t >= 0.5 ? m.toCell : m.fromCell;
  return m.cell;
}
