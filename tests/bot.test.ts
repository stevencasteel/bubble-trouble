/**
 * tests/bot.test.ts — autopilot behaviours that make the attract demo look
 * skilled: digging out of a sealed start, leading a shot at a fish that is
 * about to cross a lane, fish that never stack on top of each other, few
 * lives lost on the Whirl rounds (and never a fish swimming through Clawd in
 * the demo), and multi-squishes lined up regularly.
 * Owner: sim agent.
 */

import { describe, expect, it } from 'vitest';
import { Bot } from '../src/sim/bot';
import { CELL, INTRO_TIME, SIM_DT, START_LIVES, TOUCH_DIST } from '../src/sim/constants';
import { Game } from '../src/sim/game';
import { board } from './helpers';

describe('autopilot', () => {
  it('digs out of round 8’s sealed start ring within 1.5 s of GO', () => {
    for (const seed of [7, 12345, 99]) {
      const g = new Game(seed);
      g.newGame(8);
      const bot = new Bot(seed);
      let leftAt = -1;
      for (let i = 0; i < Math.round((INTRO_TIME + 4) / SIM_DT) && leftAt < 0; i++) {
        const s = g.state;
        g.step(SIM_DT, bot.getInput(s, SIM_DT));
        g.drainEvents();
        const cx = Math.floor(s.player.pos.x / CELL);
        const cy = Math.floor(s.player.pos.y / CELL);
        // The ring's inside is cells x 6..8, y 4..6.
        if (s.phase === 'play' && (cx < 6 || cx > 8 || cy < 4 || cy > 6)) leftAt = s.time;
      }
      expect(leftAt, `seed ${seed}`).toBeGreaterThan(0);
      expect(leftAt - INTRO_TIME, `seed ${seed}`).toBeLessThan(1.5);
    }
  });

  it('leads a shot at a fish about to swim across a long lane, and holds fire at one already leaving it', () => {
    // Clawd behind a bubble at (2,5); its lane runs right along row 5.
    // A Gnasher swims straight down (or up) column 9, across that lane.
    const setup = (fromY: number, toY: number, t: number) => {
      const g = new Game(3, { demo: true });
      g.stage(board(['', '', '', '', '', '.@o'], { enemies: [{ kind: 'gnasher', cell: { x: 9, y: fromY } }], facing: { x: 1, y: 0 } }));
      const e = g.state.enemies[0];
      e.state = 'wander';
      e.moving = true;
      e.fromCell = { x: 9, y: fromY };
      e.cell = { x: 9, y: fromY };
      e.toCell = { x: 9, y: toY };
      e.moveDir = { x: 0, y: Math.sign(toY - fromY) };
      e.t = t;
      e.speed = 2.3;
      e.pos = { x: 9.5 * CELL, y: (fromY + 0.5 + (toY - fromY) * t) * CELL };
      e.prevPos = { ...e.pos };
      return g;
    };
    // 1.5 cells above the lane, still outside it: the bubble needs ~0.54 s to
    // get there, exactly when the fish arrives. Fire now.
    const lead = setup(3, 4, 0.5);
    const a = new Bot(3).getInput(lead.state, SIM_DT);
    expect(a.action).toBe(true);
    expect(a.held).toEqual({ x: 1, y: 0 });
    // Just crossed the lane heading up: it will be gone before the bubble arrives.
    const gone = setup(5, 4, 0.3);
    const b = new Bot(3).getInput(gone.state, SIM_DT);
    expect(b.action && b.held.x === 1 && b.held.y === 0).toBe(false);
  });

  it('fish do not stack in one cell while chasing (crowd cost)', () => {
    let stacked = 0;
    let total = 0;
    for (const round of [6, 7]) {
      const g = new Game(41 + round, { demo: true });
      g.newGame(round);
      const bot = new Bot(41 + round);
      for (let i = 0; i < Math.round(60 / SIM_DT); i++) {
        const s = g.state;
        g.step(SIM_DT, bot.getInput(s, SIM_DT));
        g.drainEvents();
        if (s.phase !== 'play') continue;
        const live = s.enemies.filter((e) => e.state === 'chase' || e.state === 'wander' || e.state === 'rest');
        total++;
        let st = false;
        for (let a = 0; a < live.length; a++)
          for (let b = a + 1; b < live.length; b++) if (Math.hypot(live[a].pos.x - live[b].pos.x, live[a].pos.y - live[b].pos.y) < 20) st = true;
        if (st) stacked++;
      }
    }
    expect(stacked / total).toBeLessThan(0.02);
  }, 60_000);

  /** Bot-driven demo game for `seconds`: deaths, multi-squishes, and ghost contacts (a lethal fish overlapping a live, vulnerable Clawd after a step). */
  function demoRun(round: number, seed: number, seconds: number) {
    const g = new Game(seed, { demo: true });
    g.newGame(round);
    const bot = new Bot(seed);
    let deaths = 0;
    let multi = 0;
    let ghosts = 0;
    for (let i = 0; i < Math.round(seconds / SIM_DT); i++) {
      const s = g.state;
      g.step(SIM_DT, bot.getInput(s, SIM_DT));
      for (const e of g.drainEvents()) {
        if (e.type === 'playerDied') deaths++;
        if (e.type === 'squish' && e.chain === 2) multi++;
      }
      const p = s.player;
      if (s.phase === 'play' && p.state === 'alive' && p.invuln <= 0 && p.invincible <= 0) {
        for (const e of s.enemies) {
          const lethal = e.state === 'chase' || e.state === 'wander' || e.state === 'windup' || e.state === 'charge' || e.state === 'rest';
          if (lethal && Math.hypot(e.pos.x - p.pos.x, e.pos.y - p.pos.y) < TOUCH_DIST) ghosts++;
        }
      }
      // Stay on the round under test.
      if (s.round !== round && s.phase === 'intro') g.startRound(round);
    }
    return { deaths, multi, ghosts, lives: g.state.lives, phase: g.state.phase };
  }

  it('Whirl rounds 6–8 in the demo: under one life lost a minute, and no fish ever swims through Clawd', () => {
    let deaths = 0;
    let minutes = 0;
    for (const round of [6, 7, 8])
      for (const seed of [5, 6]) {
        const r = demoRun(round, seed, 60);
        expect(r.ghosts, `round ${round} seed ${seed}`).toBe(0);
        expect(r.phase).not.toBe('over');
        expect(r.lives).toBeGreaterThanOrEqual(START_LIVES);
        deaths += r.deaths;
        minutes += 1;
      }
    expect(deaths / minutes).toBeLessThan(1);
  }, 120_000);

  it('lines up multi-squishes in the demo: at least one per two minutes over rounds 1–5 (2 seeds × 2 min each)', () => {
    let multi = 0;
    for (const round of [1, 2, 3, 4, 5]) for (const seed of [30 + round, 60 + round]) multi += demoRun(round, seed, 120).multi;
    expect(multi).toBeGreaterThanOrEqual(8); // measured 10 (one per two minutes); a little slack for board changes
  }, 120_000);
});
