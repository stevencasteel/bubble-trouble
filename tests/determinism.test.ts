/**
 * tests/determinism.test.ts — same seed + same inputs = same state hash, with
 * the bot driving, with a recorded input script, and across a scenario.
 * Owner: sim agent.
 */

import { describe, expect, it } from 'vitest';
import { SIM_DT } from '../src/sim/constants';
import { Bot } from '../src/sim/bot';
import { Game } from '../src/sim/game';
import { DIRS } from '../src/sim/grid';
import { emptyInput, type SimInput } from '../src/sim/input';
import { Rng } from '../src/sim/rng';
import { hashState } from './helpers';

function botRun(seed: number, round: number, seconds: number): { hashes: string[]; events: string } {
  const g = new Game(seed);
  g.newGame(round);
  const bot = new Bot(seed);
  const hashes: string[] = [];
  let events = '';
  const n = Math.round(seconds / SIM_DT);
  for (let i = 1; i <= n; i++) {
    g.step(SIM_DT, bot.getInput(g.state, SIM_DT));
    for (const e of g.drainEvents()) events += e.type + ';';
    if (i % 600 === 0) hashes.push(hashState(g.state));
  }
  return { hashes, events };
}

/** A pseudo-random human: mashes directions and push. */
function script(seed: number, steps: number): SimInput[] {
  const r = new Rng(seed);
  const out: SimInput[] = [];
  let held = { x: 0, y: 0 };
  for (let i = 0; i < steps; i++) {
    const inp = emptyInput();
    if (r.chance(0.04)) held = r.chance(0.2) ? { x: 0, y: 0 } : { ...r.pick(DIRS) };
    inp.held = { ...held };
    if (r.chance(0.02)) {
      inp.pressed = { ...r.pick(DIRS) };
      inp.presses = 1;
    }
    inp.action = r.chance(0.015);
    out.push(inp);
  }
  return out;
}

describe('determinism', () => {
  it('replays a bot-driven game identically (state hash every 5 s)', () => {
    const a = botRun(1234, 3, 60);
    const b = botRun(1234, 3, 60);
    expect(a.hashes).toHaveLength(12);
    expect(b.hashes).toEqual(a.hashes);
    expect(b.events).toEqual(a.events);
  }, 120_000);

  it('replays a recorded input script identically, and a different seed diverges', () => {
    const inputs = script(77, 120 * 45);
    const play = (seed: number) => {
      const g = new Game(seed);
      g.newGame(2);
      const hashes: string[] = [];
      inputs.forEach((inp, i) => {
        g.step(SIM_DT, inp);
        g.drainEvents();
        if (i % 240 === 0) hashes.push(hashState(g.state));
      });
      return hashes;
    };
    const a = play(5);
    expect(play(5)).toEqual(a);
    expect(play(6)).not.toEqual(a);
  }, 120_000);

  it('a bot-driven game after the attract demo replays like a fresh Game + Bot (bot.reset reseeds)', () => {
    /** Everything visible, minus ids (a Game never reuses ids, so they differ after an earlier game). */
    const view = (g: Game) => {
      const s = g.state;
      return JSON.stringify({
        p: [s.player.pos, s.player.state],
        e: s.enemies.map((e) => [e.kind, e.state, e.pos]),
        b: s.bubbles.map((b) => [b.kind, b.cell, b.moving]),
        score: s.score,
        round: s.round,
        phase: s.phase,
      });
    };
    const play = (g: Game, bot: Bot, seconds: number, out: string[]) => {
      for (let i = 1; i <= Math.round(seconds / SIM_DT); i++) {
        g.step(SIM_DT, bot.getInput(g.state, SIM_DT));
        g.drainEvents();
        if (i % 360 === 0) out.push(view(g));
      }
    };
    // The app: title (demo, bot) for a while, then ?autoplay&seed starts a game with the same objects.
    const appGame = new Game(99);
    const appBot = new Bot(99);
    appGame.setDemo(true);
    appGame.newGame(1);
    appBot.reset();
    play(appGame, appBot, 25, []);
    appGame.setDemo(true);
    appGame.newGame(3);
    appBot.reset();
    const viaApp: string[] = [];
    play(appGame, appBot, 30, viaApp);
    const fresh: string[] = [];
    const g = new Game(99, { demo: true });
    g.newGame(3);
    play(g, new Bot(99), 30, fresh);
    expect(viaApp).toHaveLength(10);
    expect(viaApp).toEqual(fresh);
  }, 120_000);

  it('is unaffected by the cosmetic RNG and by how events are drained', () => {
    const g1 = new Game(31);
    const g2 = new Game(31);
    g1.newGame(4);
    g2.newGame(4);
    const bot1 = new Bot(2);
    const bot2 = new Bot(2);
    for (let i = 0; i < 120 * 20; i++) {
      g1.step(SIM_DT, bot1.getInput(g1.state, SIM_DT));
      g2.step(SIM_DT, bot2.getInput(g2.state, SIM_DT));
      g1.drainEvents();
      if (i % 7 === 0) g2.drainEvents(); // the app drains every step; batching must not matter
    }
    expect(hashState(g2.state)).toEqual(hashState(g1.state));
  }, 120_000);
});
