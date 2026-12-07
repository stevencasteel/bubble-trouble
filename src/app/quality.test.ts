/** Adaptive quality governor (src/app/quality.ts). Owner: app agent. */
import { describe, expect, it } from 'vitest';
import { QUALITY_TUNING, QualityGovernor, type QualityLevel } from './quality';

function run(g: QualityGovernor, seconds: number, dt: (i: number) => number, measuring = true): void {
  let t = 0;
  let i = 0;
  while (t < seconds) {
    const d = dt(i++);
    g.frame(d, measuring);
    t += d;
  }
}

function make(pinned: QualityLevel | null = null) {
  const changes: QualityLevel[] = [];
  const g = new QualityGovernor(pinned, (l) => changes.push(l));
  return { g, changes };
}

/** Jittery slow frames (~38 fps average, alternating 20 / 33 ms). */
const slow = (i: number) => (i % 2 ? 0.02 : 0.033);
const fast = () => 1 / 60;

describe('QualityGovernor', () => {
  it('steps down after two slow windows, then down again', () => {
    const { g, changes } = make();
    run(g, QUALITY_TUNING.WARMUP + QUALITY_TUNING.WINDOW * 2 + 0.5, slow);
    expect(changes).toEqual(['medium']);
    run(g, QUALITY_TUNING.WARMUP + QUALITY_TUNING.WINDOW * 2 + 0.5, slow);
    expect(changes).toEqual(['medium', 'low']);
  });

  it('treats a steady 30 fps cap (Low Power Mode) as a cap, not slowness', () => {
    const { g, changes } = make();
    run(g, 60, (i) => 1 / 30 + (i % 2 ? 0.0005 : -0.0005));
    expect(changes).toEqual([]);
    expect(g.level).toBe('high');
  });

  it('ignores frames while not measuring (menus, hidden tab, cards)', () => {
    const { g, changes } = make();
    run(g, 60, slow, false);
    expect(changes).toEqual([]);
  });

  it('steps back up after sustained headroom and a cooldown', () => {
    const { g, changes } = make();
    run(g, 12, slow);
    expect(g.level).toBe('medium');
    run(g, QUALITY_TUNING.COOLDOWN + QUALITY_TUNING.WARMUP + 2, fast);
    expect(changes).toEqual(['medium', 'high']);
  });

  it('backs off longer each time a step up has to be undone', () => {
    const { g, changes } = make();
    run(g, 12, slow); // -> medium
    run(g, 35, fast); // -> high (after 30 s cooldown)
    run(g, 12, slow); // -> medium again, cooldown doubles to 60 s
    expect(changes).toEqual(['medium', 'high', 'medium']);
    run(g, 40, fast);
    expect(g.level).toBe('medium');
    run(g, 30, fast);
    expect(g.level).toBe('high');
  });

  it('never adapts a pinned level', () => {
    const { g, changes } = make('low');
    run(g, 60, fast);
    expect(changes).toEqual([]);
    expect(g.level).toBe('low');
  });

  it('treats a long stall as a hitch, not a slow window', () => {
    const { g, changes } = make();
    run(g, 5, fast);
    g.frame(2);
    run(g, 8, fast);
    expect(changes).toEqual([]);
  });
});
