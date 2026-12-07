/**
 * tests/contracts.test.ts — the shared contracts behave as documented:
 * input latch, egg hatch schedule, first-encounter flags, reseeding,
 * interpolation fields, biome mapping and the gallery's event coverage.
 * Owner: sim agent.
 */

import { describe, expect, it } from 'vitest';
import { biomeForRound, EGG_CRACK_SCHEDULED, eggVisibility, ROUND_COUNT, SIM_DT } from '../src/sim/constants';
import { SIM_EVENT_TYPES } from '../src/sim/events';
import { Game } from '../src/sim/game';
import { emptyInput, InputLatch } from '../src/sim/input';
import { GALLERY_EVENT_EVERY, Gallery } from '../src/sim/mock';

describe('InputLatch', () => {
  it('queues direction presses and hands out one per consume', () => {
    const l = new InputLatch();
    l.pressDir({ x: 0, y: -1 });
    l.pressDir({ x: -1, y: 0 });
    const a = l.consume();
    expect(a.pressed).toEqual({ x: 0, y: -1 });
    expect(a.presses).toBe(2);
    const b = l.consume();
    expect(b.pressed).toEqual({ x: -1, y: 0 });
    expect(b.presses).toBe(0);
    expect(l.consume().pressed).toEqual({ x: 0, y: 0 });
  });

  it('keeps the action edge until consumed and lets it be dropped', () => {
    const l = new InputLatch();
    l.pressAction();
    expect(l.heldOnly().action).toBe(false);
    expect(l.peek().action).toBe(true);
    l.dropAction();
    expect(l.consume().action).toBe(false);
  });
});

describe('Game contracts', () => {
  it('schedules eggs with rising crack progress before hatching', () => {
    const g = new Game(5);
    g.newGame(1);
    const eggs = () => g.state.bubbles.filter((b) => b.egg);
    expect(eggs().some((b) => b.egg!.hatchIn > 0)).toBe(true);
    const inp = emptyInput();
    let maxSeen = 0;
    let hatched = false;
    for (let i = 0; i < 120 * 8 && !hatched; i++) {
      g.step(SIM_DT, inp);
      for (const b of eggs()) {
        if (!b.egg!.hatching && b.egg!.hatchIn >= 0) maxSeen = Math.max(maxSeen, b.egg!.progress);
      }
      hatched = g.drainEvents().some((e) => e.type === 'hatch');
    }
    expect(hatched).toBe(true);
    expect(maxSeen).toBeGreaterThan(0.5);
    expect(maxSeen).toBeLessThanOrEqual(EGG_CRACK_SCHEDULED + 1e-9);
  });

  it('never sets first-encounter flags in demo games', () => {
    const g = new Game(5, { demo: true });
    g.newGame(1);
    const inp = emptyInput();
    const types: string[] = [];
    for (let i = 0; i < 120 * 10; i++) {
      g.step(SIM_DT, inp);
      for (const e of g.drainEvents()) types.push(e.type);
    }
    expect(types).toContain('hatch');
    expect(types).not.toContain('firstEncounter');
    expect(Object.values(g.state.seen).every((v) => !v)).toBe(true);
  });

  it('emits firstEncounter once per kind in real games and honours loaded flags', () => {
    const g = new Game(5, { seen: { gnasher: true } });
    g.newGame(1);
    const inp = emptyInput();
    const kinds: string[] = [];
    for (let i = 0; i < 120 * 10; i++) {
      g.step(SIM_DT, inp);
      for (const e of g.drainEvents()) if (e.type === 'firstEncounter') kinds.push(e.kind);
    }
    expect(kinds).not.toContain('gnasher');
    expect(new Set(kinds).size).toBe(kinds.length);
  });

  it('newGame reseeds: a used Game replays like a fresh one', () => {
    const run = (g: Game) => {
      g.newGame(2);
      const inp = emptyInput();
      for (let i = 0; i < 600; i++) {
        inp.held = i % 200 < 100 ? { x: 1, y: 0 } : { x: 0, y: -1 };
        g.step(SIM_DT, inp);
      }
      g.drainEvents();
      // Ids are never reused within a Game, and a few cosmetic carry-overs
      // (walk distance, push timer) and the persistent `seen` flags survive newGame: compare the rest.
      const skip = new Set(['id', 'bubbleId', 'pusherId', 'attached', 'attachedTo', 'roster', 'links', 'distance', 'push', 'phase', 'seen']);
      return JSON.stringify(g.state, (k, v) => {
        if (k === 'grid') return (v as number[]).map((id) => (id ? 1 : 0));
        return skip.has(k) && typeof v !== 'string' ? undefined : v;
      });
    };
    const used = new Game(9);
    used.newGame(1);
    for (let i = 0; i < 977; i++) used.step(SIM_DT, emptyInput());
    run(used);
    expect(run(used)).toEqual(run(new Game(9)));
  });

  it('freezes Clawd during the intro and keeps prevPos for interpolation', () => {
    const g = new Game(3);
    g.newGame(1);
    const start = { ...g.state.player.pos };
    const inp = emptyInput();
    inp.held = { x: 1, y: 0 };
    inp.pressed = { x: 1, y: 0 };
    g.step(SIM_DT, inp);
    expect(g.state.phase).toBe('intro');
    expect(g.state.player.pos).toEqual(start);
    expect(g.state.player.prevPos).toEqual(start);
  });
});

describe('constants', () => {
  it('maps two rounds to each biome', () => {
    const counts: Record<string, number> = {};
    for (let r = 1; r <= ROUND_COUNT; r++) counts[biomeForRound(r)] = (counts[biomeForRound(r)] ?? 0) + 1;
    expect(counts).toEqual({ shallows: 2, reef: 2, wreck: 2, abyss: 2 });
    expect(biomeForRound(2)).toBe('reef');
    expect(biomeForRound(9)).toBe(biomeForRound(1));
  });

  it('egg visibility follows the prototype reveal curve', () => {
    expect(eggVisibility({ reveal: 2.2, hatching: false, progress: 0 })).toBe(1);
    expect(eggVisibility({ reveal: 0.5, hatching: false, progress: 0 })).toBe(0.5);
    expect(eggVisibility({ reveal: 0, hatching: true, progress: 1 })).toBe(1);
  });
});

describe('Gallery', () => {
  it('emits every SimEvent type within one cycle', () => {
    const gal = new Gallery(3);
    const seen = new Set<string>();
    const steps = Math.ceil(((SIM_EVENT_TYPES.length + 2) * GALLERY_EVENT_EVERY) / SIM_DT);
    for (let i = 0; i < steps; i++) {
      gal.step(SIM_DT, emptyInput());
      for (const e of gal.drainEvents()) seen.add(e.type);
    }
    const missing = SIM_EVENT_TYPES.filter((t) => !seen.has(t));
    expect(missing).toEqual([]);
  });
});
