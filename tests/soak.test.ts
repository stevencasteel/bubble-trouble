/**
 * tests/soak.test.ts — the autopilot plays every round 1–8 and a looped
 * round 9 for several simulated minutes each, checking invariants every step:
 * no exceptions, no NaN positions, nobody inside a stationary bubble, a
 * consistent grid, fish never push bouncers/dynamite into short dead ends,
 * and no stuck round (each round clears or ends, and the state keeps
 * changing). Also checks the bot is good enough to look skilled.
 * Owner: sim agent.
 */

import { describe, expect, it } from 'vitest';
import { Bot } from '../src/sim/bot';
import { CELL, H, SIM_DT, W } from '../src/sim/constants';
import { Game } from '../src/sim/game';
import { here } from '../src/sim/mover';
import type { GameState, MoverState } from '../src/sim/types';
import { hashState } from './helpers';

const MINUTES = 3;
const sameCell = (a: { x: number; y: number }, b: { x: number; y: number }) => a.x === b.x && a.y === b.y;
/** A round must clear or end within this much sim time (bonus runs out, HURRY makes fish berserk). */
const ROUND_LIMIT = 240;

function finite(...v: number[]): boolean {
  return v.every((x) => Number.isFinite(x));
}

function checkInvariants(s: GameState, where: string): void {
  const fail = (msg: string) => {
    throw new Error(`${where}: ${msg}`);
  };
  const p = s.player;
  if (!finite(p.pos.x, p.pos.y, p.prevPos.x, p.prevPos.y)) fail('player NaN');
  for (const e of s.enemies) if (!finite(e.pos.x, e.pos.y, e.prevPos.x, e.prevPos.y, e.t)) fail(`enemy ${e.id} NaN`);
  for (const b of s.bubbles) if (!finite(b.pos.x, b.pos.y, b.prevPos.x, b.prevPos.y, b.t)) fail(`bubble ${b.id} NaN`);
  for (const x of [...s.projectiles, ...s.airs]) if (!finite(x.pos.x, x.pos.y)) fail(`thing ${x.id} NaN`);
  // Grid consistency.
  const ids = new Set<number>();
  for (const b of s.bubbles) {
    if (ids.has(b.id)) fail(`duplicate bubble id ${b.id}`);
    ids.add(b.id);
    if (!b.moving && s.grid[b.cell.y * W + b.cell.x] !== b.id) fail(`stationary bubble ${b.id} missing from grid`);
    if (b.moving && s.grid[b.cell.y * W + b.cell.x] === b.id) fail(`moving bubble ${b.id} still in grid`);
  }
  for (let i = 0; i < W * H; i++) {
    const id = s.grid[i];
    if (!id) continue;
    const b = s.bubbles.find((x) => x.id === id);
    if (!b || b.moving || b.cell.y * W + b.cell.x !== i) fail(`grid cell ${i} points at a bad bubble ${id}`);
  }
  // Nobody inside a stationary bubble.
  if (s.phase === 'play' || s.phase === 'dying') {
    const bodies: Array<MoverState & { id: number }> = [];
    if (p.state === 'alive' || p.state === 'trapped') bodies.push(p);
    for (const e of s.enemies) if (e.state !== 'squished' && e.state !== 'dead') bodies.push(e);
    for (const body of bodies) {
      const cx = Math.floor(body.pos.x / CELL);
      const cy = Math.floor(body.pos.y / CELL);
      for (let y = cy - 1; y <= cy + 1; y++)
        for (let x = cx - 1; x <= cx + 1; x++) {
          if (x < 0 || y < 0 || x >= W || y >= H || !s.grid[y * W + x]) continue;
          const dx = Math.abs(body.pos.x - (x + 0.5) * CELL);
          const dy = Math.abs(body.pos.y - (y + 0.5) * CELL);
          // Legal positions keep ≥ 60 px from an occupied cell's centre on at least one axis
          // (travel is along a lane between free cells), so 48 catches any real overlap.
          // One exception: a bubble that stops in the cell a body is just entering bumps it
          // back (it reverses on the next step), so a shallow bump (< half a cell, along the
          // body's own travel axis, into/out of that very cell) is allowed.
          const c = { x, y };
          const bump =
            body.moving &&
            (sameCell(body.toCell, c) || sameCell(body.fromCell, c)) &&
            !sameCell(here(body), c) &&
            Math.min(dx, dy) < 1;
          if (Math.max(dx, dy) < 48 && !bump) fail(`entity ${body.id} at ${body.pos.x.toFixed(1)},${body.pos.y.toFixed(1)} inside bubble ${s.grid[y * W + x]}`);
        }
    }
  }
}

/** Free cells in front of a bubble's start cell (what the fish saw when it decided). */
function laneLen(s: GameState, x: number, y: number, dx: number, dy: number): number {
  let n = 0;
  x += dx;
  y += dy;
  while (x >= 0 && y >= 0 && x < W && y < H && !s.grid[y * W + x]) {
    n++;
    x += dx;
    y += dy;
  }
  return n;
}

interface SoakResult {
  clears: number;
  overs: number;
  squishes: number;
  multi: number;
  deaths: number;
  roundsSeen: number[];
}

function soak(startRound: number, seed: number, demo: boolean): SoakResult {
  const g = new Game(seed, { demo });
  g.newGame(startRound);
  const bot = new Bot(seed);
  const res: SoakResult = { clears: 0, overs: 0, squishes: 0, multi: 0, deaths: 0, roundsSeen: [startRound] };
  const steps = Math.round((MINUTES * 60) / SIM_DT);
  let roundStart = 0;
  let lastHash = '';
  let sameHashFor = 0;
  for (let i = 0; i < steps; i++) {
    const s = g.state;
    const roundBefore = s.round;
    g.step(SIM_DT, bot.getInput(s, SIM_DT));
    const where = `start ${startRound} seed ${seed} round ${s.round} t=${s.time.toFixed(2)}`;
    for (const e of g.drainEvents()) {
      if (e.type === 'roundClear') res.clears++;
      if (e.type === 'squish') {
        res.squishes++;
        if (e.chain >= 2) res.multi++;
      }
      if (e.type === 'playerDied') res.deaths++;
      if (e.type === 'launch' && !e.byPlayer) {
        const b = s.bubbles.find((x) => x.id === e.bubbleId);
        if (b && (b.bounces > 0 || b.blastRadius > 0)) {
          const len = laneLen(s, b.cell.x, b.cell.y, e.dir.x, e.dir.y);
          if (b.bounces > 0 && len < 5) throw new Error(`${where}: fish pushed a bouncer into a ${len}-cell dead end`);
          if (b.blastRadius > 0 && len < b.blastRadius + 2) throw new Error(`${where}: fish pushed dynamite into a ${len}-cell lane`);
        }
      }
    }
    checkInvariants(s, where);
    if (s.round !== roundBefore) {
      roundStart = i;
      res.roundsSeen.push(s.round);
    }
    if (s.phase === 'over' && s.phaseT > 1.5) {
      res.overs++;
      g.newGame(startRound, seed + res.overs);
      roundStart = i;
    }
    if (!demo && (i - roundStart) * SIM_DT > ROUND_LIMIT) throw new Error(`${where}: round stuck for ${ROUND_LIMIT}s`);
    if (i % 600 === 0) {
      const h = hashState(g.state);
      sameHashFor = h === lastHash ? sameHashFor + 1 : 0;
      lastHash = h;
      if (sameHashFor >= 2) throw new Error(`${where}: state frozen for 10 s`);
    }
  }
  return res;
}

describe('soak: the bot plays every round', () => {
  const totals: SoakResult = { clears: 0, overs: 0, squishes: 0, multi: 0, deaths: 0, roundsSeen: [] };
  for (let round = 1; round <= 9; round++) {
    it(`round ${round}${round === 9 ? ' (second lap)' : ''}: ${MINUTES} sim minutes without a broken invariant`, () => {
      const r = soak(round, 1000 + round * 17, false);
      totals.clears += r.clears;
      totals.overs += r.overs;
      totals.squishes += r.squishes;
      totals.multi += r.multi;
      totals.deaths += r.deaths;
      // Skilled enough: clears its starting round and squishes plenty.
      expect(r.clears).toBeGreaterThanOrEqual(1);
      expect(r.squishes).toBeGreaterThanOrEqual(4);
    }, 120_000);
  }

  it('attract demo (Clawd never runs out of lives) keeps playing and progressing', () => {
    const r = soak(1, 4242, true);
    expect(r.overs).toBe(0);
    expect(r.clears).toBeGreaterThanOrEqual(3);
    expect(totals.multi).toBeGreaterThan(0);
  }, 120_000);
});
