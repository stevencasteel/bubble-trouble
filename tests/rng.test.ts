/**
 * tests/rng.test.ts — the seeded RNG is deterministic and well-behaved, and
 * the Game stub replays identically for the same seed + inputs.
 * Owner: sim agent (levels agent adds tests/levels*.test.ts).
 */

import { describe, expect, it } from 'vitest';
import { SIM_DT } from '../src/sim/constants';
import { Game } from '../src/sim/game';
import { emptyInput } from '../src/sim/input';
import { Rng } from '../src/sim/rng';

describe('Rng', () => {
  it('produces the same sequence for the same seed', () => {
    const a = new Rng(1234);
    const b = new Rng(1234);
    const sa = Array.from({ length: 100 }, () => a.nextU32());
    const sb = Array.from({ length: 100 }, () => b.nextU32());
    expect(sa).toEqual(sb);
  });

  it('differs for different seeds', () => {
    const a = new Rng(1);
    const b = new Rng(2);
    expect(Array.from({ length: 8 }, () => a.nextU32())).not.toEqual(Array.from({ length: 8 }, () => b.nextU32()));
  });

  it('keeps helpers in range', () => {
    const r = new Rng(99);
    for (let i = 0; i < 2000; i++) {
      const f = r.next();
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(1);
      const n = r.int(-3, 5);
      expect(Number.isInteger(n)).toBe(true);
      expect(n).toBeGreaterThanOrEqual(-3);
      expect(n).toBeLessThanOrEqual(5);
    }
  });

  it('shuffles to a permutation, deterministically', () => {
    const base = Array.from({ length: 20 }, (_, i) => i);
    const a = new Rng(7).shuffle(base.slice());
    const b = new Rng(7).shuffle(base.slice());
    expect(a).toEqual(b);
    expect(a.slice().sort((x, y) => x - y)).toEqual(base);
  });

  it('round-trips its state', () => {
    const r = new Rng(5);
    r.next();
    const st = r.getState();
    const x = [r.next(), r.next()];
    r.setState(st);
    expect([r.next(), r.next()]).toEqual(x);
  });
});

describe('Game determinism', () => {
  it('same seed + same inputs = same state', () => {
    const run = () => {
      const g = new Game(42);
      g.newGame(1);
      const inp = emptyInput();
      for (let i = 0; i < 120 * 8; i++) {
        inp.held = i % 240 < 120 ? { x: 1, y: 0 } : { x: 0, y: 1 };
        g.step(SIM_DT, inp);
      }
      g.drainEvents();
      return JSON.stringify(g.state);
    };
    expect(run()).toEqual(run());
  });
});
