/**
 * tests/sim-fixes.test.ts — one spec per DESIGN.md bug fix (1–7).
 * Owner: sim agent.
 */

import { describe, expect, it } from 'vitest';
import {
  CELL,
  CLEAR_TIME,
  CRUSH_HALF_WIDTH,
  DEATH_TIME,
  FUSE_TIME,
  SIM_DT,
  START_CELL,
  TALLY_TICK,
  jewelBonus,
} from '../src/sim/constants';
import type { SimEvent } from '../src/sim/events';
import { Game } from '../src/sim/game';
import { cheb, isBorder } from '../src/sim/grid';
import { emptyInput, InputLatch } from '../src/sim/input';
import { board, bubbleAt, D, input, ofType, push, R, run, U } from './helpers';

const empty = (n = 11) => Array.from({ length: n }, () => '...............');

/** Stage a layout. A dormant egg in a far corner keeps the round from clearing unless `clearable`. */
function staged(rows: string[], extra = {}, clearable = false): Game {
  const g = new Game(42);
  g.newGame(1);
  const spec = board(rows, extra);
  if (!clearable && !spec.cells!.some((c) => c.cell.x === 14 && c.cell.y === 10)) spec.cells!.push({ cell: { x: 14, y: 10 }, kind: 'egg', eggType: 'gnasher' });
  g.stage(spec);
  g.drainEvents();
  return g;
}

function teleport(g: Game, x: number, y: number, facing = R): void {
  const p = g.state.player;
  p.cell = { x, y };
  p.fromCell = { x, y };
  p.toCell = { x, y };
  p.moving = false;
  p.t = 0;
  p.pos.x = p.prevPos.x = (x + 0.5) * CELL;
  p.pos.y = p.prevPos.y = (y + 0.5) * CELL;
  p.facing = { ...facing };
}

describe('fix 1: jewels lock only when the whole set connects', () => {
  it('keeps touching jewels glowing but pushable', () => {
    const rows = empty();
    rows[5] = '..@J....JJ.....';
    const g = staged(rows, { jewels: 3 });
    const s = g.state;
    const [b, c] = [bubbleAt(s, { x: 8, y: 5 })!, bubbleAt(s, { x: 9, y: 5 })!];
    expect(b.joined && c.joined).toBe(true);
    expect(b.locked || c.locked).toBe(false);
    // Push one of the joined pair away: it slides (the prototype clunked here).
    teleport(g, 9, 4, D);
    const ev = push(g, D);
    expect(ofType(ev, 'launch').map((e) => e.bubbleId)).toContain(c.id);
    expect(ofType(ev, 'clunk')).toHaveLength(0);
    expect(c.cell).toEqual({ x: 9, y: 10 });
    expect(b.joined).toBe(false);
    expect(s.jewels.done).toBe(false);
  });

  it('completes a 4-jewel set built from two separate pairs', () => {
    const rows = empty();
    rows[5] = '..@J....JJ.....';
    rows[6] = '...J....o......';
    const g = staged(rows, { jewels: 4, mult: 2, round: 3 });
    const s = g.state;
    const jewels = s.bubbles.filter((b) => b.kind === 'jewel');
    expect(jewels.every((j) => j.joined && !j.locked)).toBe(true);
    // A joins B+C; A' is left alone: not complete, nothing locked.
    let ev = push(g, R);
    expect(ofType(ev, 'jewelTouch')).toHaveLength(1);
    expect(ofType(ev, 'jewelsComplete')).toHaveLength(0);
    expect(jewels.some((j) => j.locked)).toBe(false);
    expect(bubbleAt(s, { x: 3, y: 6 })!.joined).toBe(false);
    // A' slides into place under A: the whole set connects and locks.
    teleport(g, 2, 6, R);
    const before = s.score;
    ev = push(g, R);
    const done = ofType(ev, 'jewelsComplete');
    expect(done).toHaveLength(1);
    expect(done[0].onWall).toBe(false);
    expect(done[0].points).toBe(jewelBonus(3));
    expect(s.score - before).toBeGreaterThanOrEqual(jewelBonus(3) * 2);
    expect(jewels.every((j) => j.locked)).toBe(true);
    expect(s.jewels.done).toBe(true);
    expect(ofType(ev, 'capture').map((e) => e.reason)).toEqual(['jewels']);
    // Locked jewels clunk instead of moving.
    teleport(g, 9, 4, D);
    ev = push(g, D, 0.3);
    expect(ofType(ev, 'launch')).toHaveLength(0);
    expect(ofType(ev, 'clunk')).toHaveLength(1);
  });
});

describe('fix 2: input is never dropped', () => {
  it('buffers a turn pressed mid-move and applies it at the next centre', () => {
    const rows = empty();
    rows[5] = '..@............';
    const g = staged(rows);
    run(g, 0.11, input(R)); // about halfway to (3,5)
    expect(g.state.player.moving).toBe(true);
    run(g, SIM_DT, input({ x: 0, y: 0 }, false, U));
    run(g, 0.6);
    expect(g.state.player.cell).toEqual({ x: 3, y: 4 });
  });

  it('fires a push pressed mid-move when Clawd reaches the centre', () => {
    const rows = empty();
    rows[5] = '..@.o..........';
    const g = staged(rows);
    run(g, 0.11, input(R));
    const ev = run(g, SIM_DT, input(R, true)).concat(run(g, 0.3));
    expect(ofType(ev, 'launch')).toHaveLength(1);
  });

  it('applies presses latched during a hit-stop on the first step after it', () => {
    const rows = empty();
    rows[3] = '...............';
    rows[4] = '.......o.......';
    rows[5] = '.......@eo.....';
    const g = staged(rows, { facing: R });
    const latch = new InputLatch();
    // Crack the egg: the sim asks for a hit-stop.
    latch.pressAction();
    g.step(SIM_DT, latch.consume());
    const ev = g.drainEvents();
    expect(ofType(ev, 'eggCracked')).toHaveLength(1);
    const stop = ofType(ev, 'hitstop');
    expect(stop.length).toBeGreaterThan(0);
    // During the freeze the app runs no steps; the player presses Up + push.
    latch.pressDir(U);
    latch.pressAction();
    // Resume: the very first step consumes both edges.
    g.step(SIM_DT, latch.consume());
    const after = g.drainEvents();
    expect(g.state.player.facing).toEqual(U);
    expect(ofType(after, 'launch')).toHaveLength(1);
  });
});

describe('fix 3: respawn clears jewels and eggs off the start area', () => {
  it('relocates them to free non-border cells before Clawd respawns', () => {
    const rows = empty();
    rows[4] = '.......e.......';
    rows[5] = '.....G.@J......';
    const g = staged(rows, { jewels: 1 });
    const s = g.state;
    const jewel = bubbleAt(s, { x: 8, y: 5 })!;
    const egg = bubbleAt(s, { x: 7, y: 4 })!;
    const ev = run(g, DEATH_TIME + 3, emptyInput(), (e) => e.some((x) => x.type === 'respawn'));
    expect(ofType(ev, 'playerDied')).toHaveLength(1);
    const moved = ofType(ev, 'bubbleRelocated');
    expect(moved.map((m) => m.bubbleId).sort()).toEqual([jewel.id, egg.id].sort());
    const types = ev.map((e) => e.type);
    expect(types.lastIndexOf('bubbleRelocated')).toBeLessThan(types.indexOf('respawn'));
    for (const b of [jewel, egg]) {
      expect(isBorder(b.cell)).toBe(false);
      expect(cheb(b.cell, START_CELL)).toBeGreaterThanOrEqual(2);
      expect(s.grid[b.cell.y * 15 + b.cell.x]).toBe(b.id);
      expect(b.prevPos).toEqual(b.pos);
    }
    expect(s.player.cell).toEqual(START_CELL);
    expect(s.player.state).toBe('alive');
    expect(s.lives).toBe(2);
  });
});

describe('fix 3b: respawn leaves a completed jewel set alone', () => {
  /** Kill Clawd where he stands (the cause doesn't matter here) and run to the respawn. */
  function dieAndRespawn(g: Game): SimEvent[] {
    (g as unknown as { killPlayer(c: string): void }).killPlayer('enemy');
    return run(g, DEATH_TIME + 3, emptyInput(), (e) => e.some((x) => x.type === 'respawn'));
  }

  it('a locked set next to the start cell keeps every jewel where it is', () => {
    const rows = empty();
    rows[2] = '..........@....';
    rows[3] = '..........J....';
    rows[5] = '........JJ.....';
    rows[6] = '..........o....';
    const g = staged(rows, { jewels: 3, facing: D, player: { x: 10, y: 2 } });
    const s = g.state;
    const ev = push(g, D, 1.5);
    expect(ofType(ev, 'jewelsComplete')).toHaveLength(1);
    const before = s.bubbles.filter((b) => b.kind === 'jewel').map((b) => `${b.id}@${b.cell.x},${b.cell.y}`).sort();
    expect(before).toHaveLength(3);
    const after = dieAndRespawn(g);
    expect(ofType(after, 'bubbleRelocated')).toHaveLength(0);
    expect(s.bubbles.filter((b) => b.kind === 'jewel').map((b) => `${b.id}@${b.cell.x},${b.cell.y}`).sort()).toEqual(before);
    expect(s.bubbles.filter((b) => b.kind === 'jewel').every((b) => b.locked && b.joined)).toBe(true);
    expect(s.jewels.links).toHaveLength(2);
    expect(s.player.cell).toEqual(START_CELL);
  });

  it('a locked jewel on the start cell itself: Clawd respawns in the nearest free cell instead', () => {
    const rows = empty();
    rows[2] = '.........@.....';
    rows[3] = '.........J.....';
    rows[5] = '.......JJ......';
    rows[6] = '.........o.....';
    const g = staged(rows, { jewels: 3, facing: D, player: { x: 9, y: 2 } });
    const s = g.state;
    expect(ofType(push(g, D, 1.5), 'jewelsComplete')).toHaveLength(1);
    const onStart = bubbleAt(s, START_CELL)!;
    expect(onStart.kind).toBe('jewel');
    const after = dieAndRespawn(g);
    expect(ofType(after, 'bubbleRelocated')).toHaveLength(0);
    expect(bubbleAt(s, START_CELL)!.id).toBe(onStart.id);
    expect(s.player.state).toBe('alive');
    expect(cheb(s.player.cell, START_CELL)).toBe(1);
    expect(s.grid[s.player.cell.y * 15 + s.player.cell.x]).toBe(0);
  });

  it('relocating a loose jewel never parks it next to another jewel (it cannot complete the set unseen)', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      // Everything is bubbles except the start, the four cells around jewel B and one far cell.
      const rows = Array.from({ length: 11 }, () => 'ooooooooooooooo'.split(''));
      rows[3][3] = 'J';
      for (const [x, y] of [[2, 3], [4, 3], [3, 2], [3, 4], [11, 8]]) rows[y][x] = '.';
      rows[5][7] = '@';
      rows[5][8] = 'J';
      const g = new Game(seed);
      g.newGame(1);
      g.stage(board(rows.map((r) => r.join('')), { jewels: 2 }));
      g.drainEvents();
      const a = bubbleAt(g.state, { x: 8, y: 5 })!;
      const ev = dieAndRespawn(g);
      expect(ofType(ev, 'bubbleRelocated').map((m) => m.bubbleId)).toEqual([a.id]);
      expect(a.cell).toEqual({ x: 11, y: 8 });
      expect(g.state.jewels.done).toBe(false);
    }
  });
});

describe('fix 4: integer, frame-rate independent bonus tally', () => {
  it('counts the bonus down to exactly 0 in integer steps on a sim-time cadence', () => {
    const rows = empty();
    rows[5] = '.......@.......';
    const g = staged(rows, { bonus: 1234, mult: 3, enemies: [{ kind: 'gnasher', cell: { x: 8, y: 5 }, state: 'captured' }] }, true);
    const s = g.state;
    const ticks: Array<{ t: number; left: number; added: number }> = [];
    const bonusSeen: number[] = [];
    let scoreAtClear = -1;
    let total = -1;
    let big: boolean | null = null;
    for (let i = 0; i < Math.round((CLEAR_TIME + 2) / SIM_DT); i++) {
      g.step(SIM_DT, i < 30 ? input(R) : emptyInput());
      for (const e of g.drainEvents()) {
        if (e.type === 'roundClear') {
          scoreAtClear = s.score;
          expect(e.bonus).toBe(s.bonus);
          expect(Number.isInteger(e.bonus)).toBe(true);
        }
        if (e.type === 'tallyTick') ticks.push({ t: s.time, left: e.left, added: e.added });
        if (e.type === 'tallyDone') {
          total = e.total;
          big = e.big;
        }
      }
      if (s.phase === 'clear') bonusSeen.push(s.bonus);
      if (s.round === 2) break;
    }
    expect(scoreAtClear).toBeGreaterThan(0);
    const start = bonusSeen[0];
    expect(Number.isInteger(start)).toBe(true);
    expect(bonusSeen.every(Number.isInteger)).toBe(true);
    for (let i = 1; i < bonusSeen.length; i++) expect(bonusSeen[i]).toBeLessThanOrEqual(bonusSeen[i - 1]);
    expect(bonusSeen[bonusSeen.length - 1]).toBe(0);
    expect(ticks.length).toBeGreaterThan(5);
    expect(ticks[ticks.length - 1].left).toBe(0);
    expect(ticks.reduce((a, t) => a + t.added, 0)).toBe(start * 3);
    expect(total).toBe(start * 3);
    expect(big).not.toBeNull();
    // Ticks follow sim time (TALLY_TICK apart), whatever the display rate.
    for (let i = 1; i < ticks.length; i++) expect(ticks[i].t - ticks[i - 1].t).toBeCloseTo(TALLY_TICK, 1);
    expect(s.round).toBe(2);
  });
});

describe('fix 5: fish respect dynamite', () => {
  it.each(['gnasher', 'voltz', 'spitz', 'whirl'] as const)('%s flees a lit big dynamite and survives', (kind) => {
    const rows = empty();
    rows[1] = '.@.............';
    rows[5] = '.......D.......';
    const g = staged(rows, { enemies: [{ kind, cell: { x: 8, y: 5 } }] });
    g.setDemo(true);
    const dyn = bubbleAt(g.state, { x: 7, y: 5 })!;
    dyn.fuse = FUSE_TIME;
    dyn.fuseTotal = FUSE_TIME;
    let fled = false;
    let woundOnDyn = false;
    const ev = run(g, FUSE_TIME + 0.3, emptyInput(), () => {
      if (g.state.enemies.some((e) => e.fleeing)) fled = true;
      if (g.state.enemies.some((e) => e.windup?.bubbleId === dyn.id)) woundOnDyn = true;
      return false;
    });
    expect(ofType(ev, 'explode')).toHaveLength(1);
    expect(fled).toBe(true);
    expect(ofType(ev, 'enemyKilled')).toHaveLength(0);
    expect(g.state.enemies).toHaveLength(1);
    // Never wound up on (or pushed) the lit stick.
    expect(woundOnDyn).toBe(false);
    expect(ofType(ev, 'launch')).toHaveLength(0);
  });

  it('never winds up on lit dynamite even when it is the shortest way to Clawd', () => {
    const rows = empty();
    rows[4] = '....ooo........';
    rows[5] = '....oGd.@......';
    rows[6] = '....ooo........';
    const g = staged(rows);
    g.setDemo(true);
    const dyn = bubbleAt(g.state, { x: 6, y: 5 })!;
    dyn.fuse = 30;
    dyn.fuseTotal = 30;
    const ev = run(g, 3);
    expect(ofType(ev, 'windup').filter((w) => w.dir.x === 1 && w.dir.y === 0)).toHaveLength(0);
    expect(ofType(ev, 'launch').filter((l) => l.bubbleId === dyn.id)).toHaveLength(0);
  });

  it('never pushes a bouncer into a short dead end or dynamite into a short lane', () => {
    for (const kind of ['b', 'p', 'd', 'D']) {
      const rows = empty();
      rows[4] = '...oooooo......';
      rows[5] = `...oX${kind}.@o......`;
      rows[6] = '...oooooo......';
      const g = staged(rows);
      g.setDemo(true); // Clawd sits in the lane as bait and cannot die
      const b = bubbleAt(g.state, { x: 5, y: 5 })!;
      const ev = run(g, 3);
      expect(ofType(ev, 'launch').filter((l) => l.bubbleId === b.id && l.dir.x === 1)).toHaveLength(0);
    }
  });
});

describe('fix 6: lane-aligned crush capsule + final crush at stop', () => {
  it('spares a fish half a cell beside the lane but flattens one inside the capsule', () => {
    const rows = empty();
    rows[5] = '..@o...........';
    const g = staged(rows, {
      enemies: [
        { kind: 'gnasher', cell: { x: 7, y: 5 }, state: 'stunned', time: 9 },
        { kind: 'gnasher', cell: { x: 10, y: 5 }, state: 'stunned', time: 9 },
      ],
    });
    const [side, inside] = g.state.enemies;
    // Swimming across the lane, halfway between rows: 30 px off the lane centre
    // (the prototype's 40 px circle crushed this one).
    side.moving = true;
    side.fromCell = { x: 7, y: 4 };
    side.toCell = { x: 7, y: 5 };
    side.cell = { x: 7, y: 4 };
    side.t = 0.49;
    side.pos.y = side.prevPos.y = 5.5 * CELL - 0.51 * CELL;
    expect(5.5 * CELL - side.pos.y).toBeGreaterThan(CRUSH_HALF_WIDTH);
    inside.pos.y = inside.prevPos.y = 5.5 * CELL - 18;
    const ev = push(g, R, 1.2);
    const squished = ofType(ev, 'squish').map((e) => e.enemyId);
    expect(squished).toEqual([inside.id]);
    expect(g.state.enemies.map((e) => e.id)).toEqual([side.id]);
  });

  it('crushes a fish left in the stop cell when the bubble stops', () => {
    const rows = empty();
    rows[5] = '..@o...........';
    const g = staged(rows, { enemies: [{ kind: 'gnasher', cell: { x: 14, y: 5 }, state: 'stunned', time: 9 }] });
    const e = g.state.enemies[0];
    // Mostly in the last cell of the lane but outside the capsule's width.
    e.moving = true;
    e.fromCell = { x: 14, y: 4 };
    e.toCell = { x: 14, y: 5 };
    e.cell = { x: 14, y: 4 };
    e.t = 0.56;
    e.pos.y = e.prevPos.y = 5.5 * CELL - 0.44 * CELL;
    expect(5.5 * CELL - e.pos.y).toBeGreaterThan(CRUSH_HALF_WIDTH);
    const ev = push(g, R, 1.2);
    expect(ofType(ev, 'squish')).toHaveLength(1);
    expect(ofType(ev, 'splat')).toHaveLength(1);
    const types = ev.map((x) => x.type);
    expect(types.indexOf('squish')).toBeLessThan(types.indexOf('stop'));
    expect(g.state.enemies).toHaveLength(0);
  });
});

describe('fix 7: rate-based emission', () => {
  it('emits no per-tick events while a fuse burns and a bubble slides', () => {
    const rows = empty();
    rows[1] = '.......d.......';
    rows[5] = '..@o...........';
    const g = staged(rows);
    const d = bubbleAt(g.state, { x: 7, y: 1 })!;
    d.fuse = 5;
    d.fuseTotal = 5;
    const ev: SimEvent[] = push(g, R, 1.5);
    const counts: Record<string, number> = {};
    for (const e of ev) counts[e.type] = (counts[e.type] ?? 0) + 1;
    const steps = Math.round(1.5 / SIM_DT);
    for (const n of Object.values(counts)) expect(n).toBeLessThan(steps / 20);
    expect(ev.length).toBeLessThan(20);
  });
});
