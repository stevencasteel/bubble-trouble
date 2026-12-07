/**
 * tests/sim-design.test.ts — DESIGN.md "Design improvements" that live in the
 * sim: frozen fish, Bouncy power-up, first encounters, callouts, the bucket
 * queue distance field, the staged scenarios, the Whirl's pant and the
 * attract demo's honest (life-free) deaths.
 * Owner: sim agent.
 */

import { describe, expect, it } from 'vitest';
import { BOUNCES, BOUNCY_MIN_DIST, CELL, DEATH_TIME, FROZEN_FISH_POINTS, H, SIM_DT, SQUISH_BASE, START_LIVES, W, WHIRL_REST_EVERY_MAX, WHIRL_REST_TIME } from '../src/sim/constants';
import { dialField, UNREACHABLE } from '../src/sim/field';
import { Bot } from '../src/sim/bot';
import { Game } from '../src/sim/game';
import { cheb } from '../src/sim/grid';
import { emptyInput } from '../src/sim/input';
import { Rng } from '../src/sim/rng';
import { board, bubbleAt, input, ofType, push, R, run } from './helpers';

const empty = () => Array.from({ length: 11 }, () => '...............');

function staged(rows: string[], extra = {}, clearable = false, demo = false): Game {
  const g = new Game(7, { demo });
  g.newGame(1);
  const spec = board(rows, extra);
  if (!clearable) spec.cells!.push({ cell: { x: 14, y: 10 }, kind: 'egg', eggType: 'gnasher' });
  g.stage(spec);
  g.drainEvents();
  return g;
}

describe('frozen fish', () => {
  it.each(['captured', 'stunned', 'trapped'] as const)('a %s fish swum over is worth FROZEN_FISH_POINTS × mult', (state) => {
    const rows = empty();
    rows[5] = '......@........';
    const g = staged(rows, { mult: 3, enemies: [{ kind: 'voltz', cell: { x: 7, y: 5 }, state }] });
    const before = g.state.score;
    const ev = run(g, 0.4, input(R));
    const kill = ofType(ev, 'enemyKilled');
    expect(kill).toHaveLength(1);
    expect(kill[0].cause).toBe('frozen');
    expect(kill[0].points).toBe(FROZEN_FISH_POINTS);
    const pts = ofType(ev, 'points');
    expect(pts.map((p) => p.points)).toEqual([FROZEN_FISH_POINTS * 3]);
    expect(g.state.score - before).toBe(FROZEN_FISH_POINTS * 3);
    expect(ofType(ev, 'playerDied')).toHaveLength(0);
  });

  it('crushing a frozen fish with a bubble scores the full squish chain', () => {
    const rows = empty();
    rows[5] = '..@o...........';
    const g = staged(rows, {
      mult: 2,
      enemies: [
        { kind: 'gnasher', cell: { x: 6, y: 5 }, state: 'captured' },
        { kind: 'spitz', cell: { x: 9, y: 5 }, state: 'trapped' },
      ],
    });
    const ev = push(g, R);
    const sq = ofType(ev, 'squish');
    expect(sq.map((e) => e.chain)).toEqual([1, 2]);
    expect(sq.map((e) => e.points)).toEqual([SQUISH_BASE, SQUISH_BASE * 2]);
    expect(ofType(ev, 'enemyKilled')).toHaveLength(0);
  });
});

describe('Bouncy power-up', () => {
  it('inflates 4–5 new blue/purple bubbles in empty cells ≥ 2 from Clawd and crushes fish there', () => {
    // A packed board: only a handful of empty cells far from Clawd.
    const rows = Array.from({ length: 11 }, () => 'ooooooooooooooo');
    rows[5] = 'oooooo.@.oooooo';
    rows[1] = 'o..oooooooooooo';
    rows[9] = 'oooooooooooo..o';
    const spec = board(rows, { airs: [{ prize: 'bouncy', pos: { x: 7.5 * CELL, y: 5.5 * CELL } }] });
    spec.enemies = [{ kind: 'gnasher', cell: { x: 1, y: 1 }, state: 'chase' }];
    spec.cells!.push({ cell: { x: 14, y: 10 }, kind: 'egg', eggType: 'gnasher' });
    spec.cells = spec.cells!.filter((c) => !(c.cell.x === 14 && c.cell.y === 10 && c.kind === 'white'));
    const g = new Game(3);
    g.newGame(1);
    g.stage(spec);
    g.drainEvents();
    const whitesBefore = g.state.bubbles.filter((b) => b.kind === 'white').length;
    const ev = run(g, SIM_DT * 2);
    expect(ofType(ev, 'pickup')).toHaveLength(1);
    const inflates = ofType(ev, 'inflate');
    // Exactly four legal cells exist (the two next to Clawd are too close).
    expect(inflates).toHaveLength(4);
    const pc = g.state.player.cell;
    for (const e of inflates) {
      const b = g.state.bubbles.find((x) => x.id === e.bubbleId)!;
      expect(['blue', 'purple']).toContain(b.kind);
      expect(b.bounces).toBe(BOUNCES[b.kind]);
      expect(b.inflated).toBe(true);
      expect(cheb(b.cell, pc)).toBeGreaterThanOrEqual(BOUNCY_MIN_DIST);
    }
    // Existing bubbles are untouched (new bubbles, not repainted whites).
    expect(g.state.bubbles.filter((b) => b.kind === 'white').length).toBe(whitesBefore);
    const bouncy = ofType(ev, 'bouncy')[0];
    expect(bouncy.bubbleIds.sort()).toEqual(inflates.map((e) => e.bubbleId).sort());
    // The fish stood in one of those cells: crushed by the inflating bubble.
    expect(bouncy.crushedIds).toHaveLength(1);
    expect(ofType(ev, 'enemyKilled').map((k) => k.cause)).toEqual(['inflate']);
    expect(g.state.enemies).toHaveLength(0);
    expect(ofType(ev, 'callout').map((c) => c.text)).toContain('BOUNCY BUBBLES!');
  });
});

describe('first encounters', () => {
  it('a surprise Whirl from a completed jewel set counts as a first encounter', () => {
    const rows = empty();
    rows[5] = '..@J....JJ.....';
    const g = staged(rows, { jewels: 3 });
    g.setSeen({ gnasher: true, voltz: true, spitz: true });
    const ev = push(g, R, 0.6);
    expect(ofType(ev, 'jewelsComplete')).toHaveLength(1);
    const hatch = ofType(ev, 'hatch');
    expect(hatch).toHaveLength(1);
    expect(hatch[0].surprise).toBe(true);
    expect(hatch[0].kind).toBe('whirl');
    expect(ofType(ev, 'firstEncounter').map((e) => e.kind)).toEqual(['whirl']);
    expect(g.state.seen.whirl).toBe(true);
  });
});

describe('callouts', () => {
  it('names multi-squishes and bumps the multiplier on a triple', () => {
    const g = new Game(11);
    g.newGame(1);
    g.setupScenario('chain');
    run(g, 2.4); // intro
    const ev = push(g, R, 1.5);
    expect(ofType(ev, 'squish').map((e) => e.chain)).toEqual([1, 2, 3]);
    const texts = ofType(ev, 'callout').map((c) => c.text);
    expect(texts).toContain('DOUBLE!');
    expect(texts).toContain('TRIPLE SQUISH!');
    expect(ofType(ev, 'multiplierUp').map((e) => e.mult)).toEqual([2]);
    expect(ofType(ev, 'splat')).toHaveLength(3);
  });

  it('celebrates a big multiplied cash-out', () => {
    const rows = empty();
    rows[5] = '......@........';
    const g = staged(rows, { bonus: 6000, mult: 3, enemies: [{ kind: 'gnasher', cell: { x: 7, y: 5 }, state: 'captured' }] }, true);
    const ev = run(g, 4, (_g, i) => (i < 20 ? input(R) : emptyInput()));
    const done = ofType(ev, 'tallyDone');
    expect(done).toHaveLength(1);
    expect(done[0].big).toBe(true);
    expect(ofType(ev, 'callout').map((c) => c.text)).toContain('BONUS JACKPOT!');
  });
});

describe('distance field (bucket queue)', () => {
  it('matches a reference Dijkstra on random cost grids', () => {
    const rng = new Rng(99);
    const N = W * H;
    for (let trial = 0; trial < 40; trial++) {
      const cost = new Int8Array(N);
      for (let i = 0; i < N; i++) cost[i] = rng.chance(0.15) ? 0 : rng.pick([1, 1, 1, 3, 9]);
      const src = rng.int(0, N - 1);
      const out = new Int32Array(N);
      dialField(out, src, cost);
      // Reference: O(N²) Dijkstra (the prototype's algorithm).
      const ref = new Array<number>(N).fill(UNREACHABLE);
      const done = new Array<boolean>(N).fill(false);
      ref[src] = 0;
      for (;;) {
        let best = -1;
        for (let i = 0; i < N; i++) if (!done[i] && ref[i] < UNREACHABLE && (best < 0 || ref[i] < ref[best])) best = i;
        if (best < 0) break;
        done[best] = true;
        const x = best % W;
        const y = (best - x) / W;
        for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
          if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
          const j = ny * W + nx;
          if (cost[j] <= 0) continue;
          if (ref[best] + cost[j] < ref[j]) ref[j] = ref[best] + cost[j];
        }
      }
      expect(Array.from(out)).toEqual(ref);
    }
  });
});

describe('scenarios', () => {
  it('bounce: a purple bubble bounces twice and rolls back', () => {
    const g = new Game(5);
    g.newGame(1);
    g.setupScenario('bounce');
    run(g, 2.4);
    const ev = push(g, R, 3);
    expect(ofType(ev, 'bounce').map((b) => b.bouncesLeft)).toEqual([1, 0]);
    expect(ofType(ev, 'squish').length).toBeGreaterThanOrEqual(3);
  });

  it('boom: the lit big dynamite goes off after the intro', () => {
    const g = new Game(5);
    g.newGame(1);
    g.setupScenario('boom');
    expect(g.state.danger.length).toBeGreaterThan(0);
    const ev = run(g, 2.4 + 2.4);
    const boom = ofType(ev, 'explode');
    expect(boom).toHaveLength(1);
    expect(boom[0].radius).toBe(2);
  });

  it('boom with the autopilot: the bot fires the lane, the round survives until the blast, which takes the dozing fish', () => {
    const g = new Game(5, { demo: true });
    g.newGame(1);
    g.setupScenario('boom');
    const bot = new Bot(5);
    const ev = run(g, 6, (gg) => bot.getInput(gg.state, SIM_DT));
    expect(ofType(ev, 'squish').length).toBe(3);
    const boom = ofType(ev, 'explode');
    expect(boom).toHaveLength(1);
    expect(ofType(ev, 'enemyKilled').filter((k) => k.cause === 'blast').length).toBe(1);
    expect(ev.findIndex((e) => e.type === 'explode')).toBeLessThan(ev.findIndex((e) => e.type === 'roundClear'));
  });

  it('boom: a viewer who just watches is never caught by the blast (footprint clear of the start cell and the lane)', () => {
    const g = new Game(5);
    g.newGame(1);
    g.setupScenario('boom');
    const start = { ...g.state.player.cell };
    for (const { cell: c } of g.state.danger) expect(Math.max(Math.abs(c.x - start.x), Math.abs(c.y - start.y)) > 0 && c.y !== 5).toBe(true);
    const ev = run(g, 2.4 + 3);
    expect(ofType(ev, 'explode')).toHaveLength(1);
    expect(ofType(ev, 'enemyKilled').filter((k) => k.cause === 'blast').length).toBe(1);
    expect(ofType(ev, 'playerDied')).toHaveLength(0);
    expect(g.state.player.state).toBe('alive');
  });

  it('chain: the staged lane holds three stunned fish and no eggs', () => {
    const g = new Game(5);
    g.newGame(1);
    g.setupScenario('chain');
    expect(g.state.enemies.map((e) => e.state)).toEqual(['stunned', 'stunned', 'stunned']);
    expect(g.state.bubbles.some((b) => b.egg)).toBe(false);
    expect(bubbleAt(g.state, { x: 8, y: 5 })!.kind).toBe('white');
  });
});

describe('Whirl', () => {
  it('pants every few seconds even while it chases without ever pausing (the prototype never let it)', () => {
    // An open board: the Whirl chases Clawd non-stop around the arena (he is
    // invulnerable here so the chase never ends).
    const g = staged(empty(), { enemies: [{ kind: 'whirl', cell: { x: 1, y: 1 } }], player: { x: 13, y: 9 } });
    const s = g.state;
    s.player.invuln = 1e9;
    let chased = 0;
    let longest = 0;
    const ev = run(g, 2 * (WHIRL_REST_EVERY_MAX + WHIRL_REST_TIME) + 0.6, (gg, i) => {
      const w = gg.state.enemies[0];
      chased = w.state === 'chase' ? chased + SIM_DT : 0;
      longest = Math.max(longest, chased);
      // Clawd runs laps so the Whirl never runs out of water to chase through.
      const dirs = [{ x: -1, y: 0 }, { x: 0, y: -1 }, { x: 1, y: 0 }, { x: 0, y: 1 }];
      return input(dirs[Math.floor(i / 120) % 4]);
    });
    expect(ofType(ev, 'enemyRest').length).toBeGreaterThanOrEqual(2);
    // Never chases longer than its period (+ one step to reach a cell centre).
    expect(longest).toBeLessThan(WHIRL_REST_EVERY_MAX + 0.3);
  });
});

describe('attract demo', () => {
  it('a fish that reaches demo Clawd kills him on screen (no swimming through him), but no life is lost and the demo never ends', () => {
    const rows = empty();
    rows[5] = '.....@.G.......';
    const g = staged(rows, {}, false, true);
    const s = g.state;
    let deaths = 0;
    for (let k = 0; k < 4; k++) {
      // Put a hungry fish next to him again after every respawn.
      const ev = run(g, DEATH_TIME + 2.6, emptyInput(), (e) => e.some((x) => x.type === 'respawn'));
      deaths += ofType(ev, 'playerDied').length;
      expect(ofType(ev, 'livesChanged')).toHaveLength(0);
      expect(ofType(ev, 'gameOver')).toHaveLength(0);
      s.player.invuln = 0;
      const e = s.enemies.find((x) => x.state !== 'dead' && x.state !== 'squished')!;
      e.state = 'chase';
      e.stateLeft = 0;
      e.stateTotal = 0;
      e.moving = false;
      const c = { x: Math.min(14, s.player.cell.x + 1), y: s.player.cell.y };
      e.cell = { ...c };
      e.fromCell = { ...c };
      e.toCell = { ...c };
      e.pos = { x: (c.x + 0.5) * CELL, y: (c.y + 0.5) * CELL };
      e.prevPos = { ...e.pos };
    }
    expect(deaths).toBe(4);
    expect(s.lives).toBe(START_LIVES);
    expect(s.phase).not.toBe('over');
  });
});
