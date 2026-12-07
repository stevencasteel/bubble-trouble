/**
 * tests/levels.test.ts — authored boards and the round table are valid,
 * fair and deterministic, on the first lap and on the looped laps.
 * Owner: levels agent.
 */

import { describe, expect, it } from 'vitest';
import { biomeForRound, H, ROUND_COUNT, roundName, START_CELL, W } from '../src/sim/constants';
import { cheb, DIRS, idx, inBounds, isBorder, manhattan } from '../src/sim/grid';
import {
  boardAscii,
  generateBoard,
  getRound,
  LAP_FORMS,
  LAP_SPEEDUP,
  LAP_SPEEDUP_MAX_LAPS,
  lapTransform,
  MAX_ACTIVE,
  MAX_EGGS,
  orient,
  ROUND_TABLE,
  SLOT_GLYPHS,
  TEMPLATES,
  templateFor,
} from '../src/sim/levels';
import { Rng } from '../src/sim/rng';
import type { BoardSpec, BubbleKind, Cell, EnemyKind, RoundConfig } from '../src/sim/types';

const LEGEND = new Set('.#%+:bpodDxJES'.split(''));
/** Four laps: the authored boards, then every looped orientation. */
const ROUNDS = Array.from({ length: ROUND_COUNT * 4 }, (_, i) => i + 1);

function board(cfg: RoundConfig, seed = cfg.seed): BoardSpec {
  return generateBoard(cfg, new Rng(seed));
}

function count(b: BoardSpec, kind: BubbleKind): number {
  return b.cells.filter((c) => c.kind === kind).length;
}

function occupancy(b: BoardSpec): Map<number, BubbleKind> {
  const m = new Map<number, BubbleKind>();
  for (const c of b.cells) m.set(idx(c.cell), c.kind);
  return m;
}

describe('board templates', () => {
  it('has one 15×11 template per round, legend glyphs only, start at the centre', () => {
    expect(TEMPLATES.length).toBe(ROUND_COUNT);
    const ids = new Set<string>();
    for (const t of TEMPLATES) {
      ids.add(t.id);
      expect(t.rows.length, t.id).toBe(H);
      const starts: Cell[] = [];
      t.rows.forEach((row, y) => {
        expect(row.length, `${t.id} row ${y}`).toBe(W);
        for (let x = 0; x < W; x++) {
          expect(LEGEND.has(row[x]), `${t.id} (${x},${y}) '${row[x]}'`).toBe(true);
          if (row[x] === 'S') starts.push({ x, y });
        }
      });
      expect(starts).toEqual([{ x: START_CELL.x, y: START_CELL.y }]);
    }
    expect(ids.size).toBe(ROUND_COUNT);
  });

  it('keeps the start cell fixed under every lap orientation', () => {
    for (const t of LAP_FORMS) {
      for (const tpl of TEMPLATES) expect(orient(tpl.rows, t)[START_CELL.y][START_CELL.x]).toBe('S');
    }
  });

  it('shows every board in a really different orientation on laps 1-3', () => {
    for (const tpl of TEMPLATES) {
      for (let lap = 1; lap <= 3; lap++) {
        const t = lapTransform(tpl, lap);
        expect(t, `${tpl.id} lap ${lap}`).not.toBe('none');
        expect(orient(tpl.rows, t).join('/'), `${tpl.id} lap ${lap}`).not.toBe(tpl.rows.join('/'));
      }
    }
  });

  it('authors enough slots for every special the round asks for (on every lap)', () => {
    TEMPLATES.forEach((tpl, i) => {
      const row = ROUND_TABLE[i];
      const cells = (g: string) =>
        tpl.rows.flatMap((r, y) => [...r].flatMap((c, x) => (c === g && manhattan({ x, y }, START_CELL) > 1 ? [{ x, y }] : [])));
      const n = (gs: string) => [...gs].reduce((a, g) => a + cells(g).length, 0);
      // Eggs: room for the largest looped hatch list, never next to the start.
      const eggSlots = cells('E');
      expect(eggSlots.length, `${tpl.id} egg slots`).toBeGreaterThanOrEqual(MAX_EGGS);
      for (const c of eggSlots) expect(manhattan(c, START_CELL), `${tpl.id} egg slot`).toBeGreaterThanOrEqual(4);
      expect(n('J'), `${tpl.id} jewel slots`).toBeGreaterThanOrEqual(row.jewels);
      expect(n('Dx'), `${tpl.id} super dynamite slots`).toBeGreaterThanOrEqual(row.bigdyn);
      expect(n('dDx'), `${tpl.id} dynamite slots`).toBeGreaterThanOrEqual(row.bigdyn + row.dyn);
      expect(n('po'), `${tpl.id} purple slots`).toBeGreaterThanOrEqual(row.purple);
      expect(n('bpo'), `${tpl.id} bouncer slots`).toBeGreaterThanOrEqual(row.blue + row.purple);
    });
  });
});

describe('round table', () => {
  it('uses the shared names and biomes', () => {
    for (const r of ROUNDS) {
      const cfg = getRound(r);
      expect(cfg.round).toBe(r);
      expect(cfg.name).toBe(roundName(r));
      expect(cfg.biome).toBe(biomeForRound(r));
      expect(cfg.lap).toBe(Math.floor((r - 1) / ROUND_COUNT));
    }
  });

  it('introduces one enemy family at a time on the first lap', () => {
    const firstSeen = new Map<EnemyKind, number>();
    for (let r = 1; r <= ROUND_COUNT; r++) {
      for (const k of getRound(r).eggs) if (!firstSeen.has(k)) firstSeen.set(k, r);
    }
    expect(Object.fromEntries(firstSeen)).toEqual({ gnasher: 1, voltz: 2, spitz: 4, whirl: 6 });
    // The newcomer of rounds 4 and 6 is the first to hatch.
    expect(getRound(4).eggs[0]).toBe('spitz');
    expect(getRound(6).eggs[0]).toBe('whirl');
  });

  it('keeps a mixed cast on looped laps', () => {
    for (const r of ROUNDS) {
      const cfg = getRound(r);
      if (cfg.lap === 0) continue;
      const kinds = new Set(cfg.eggs);
      expect(kinds.size, `R${r} ${cfg.eggs}`).toBeGreaterThanOrEqual(cfg.lap >= 2 ? 3 : 2);
      for (const k of kinds) {
        expect(cfg.eggs.filter((e) => e === k).length, `R${r} ${k} ${cfg.eggs}`).toBeLessThanOrEqual(Math.ceil(cfg.eggs.length / 2));
      }
      // Sleepy Gnashers are promoted: at most half of them stay on lap 1, none later.
      const base = getRound(((r - 1) % ROUND_COUNT) + 1);
      const g = (eggs: string[]) => eggs.filter((e) => e === 'gnasher').length;
      expect(g(cfg.eggs)).toBeLessThanOrEqual(cfg.lap >= 2 ? 0 : Math.ceil(g(base.eggs) / 2));
    }
  });

  it('ramps difficulty smoothly within a lap and harder across laps', () => {
    let prev = 0;
    for (let r = 1; r <= ROUND_COUNT; r++) {
      const cfg = getRound(r);
      expect(cfg.speedMult).toBeGreaterThanOrEqual(prev);
      expect(cfg.speedMult).toBeLessThanOrEqual(1.1);
      prev = cfg.speedMult;
    }
    for (const r of ROUNDS) {
      const cfg = getRound(r);
      const base = getRound(((r - 1) % ROUND_COUNT) + 1);
      expect(cfg.active).toBeGreaterThanOrEqual(1);
      expect(cfg.active).toBeLessThanOrEqual(Math.min(MAX_ACTIVE, cfg.eggs.length));
      expect(cfg.eggs.length).toBeLessThanOrEqual(MAX_EGGS);
      if (cfg.lap > 0) {
        expect(cfg.speedMult).toBeGreaterThan(base.speedMult);
        expect(cfg.active).toBeGreaterThanOrEqual(base.active);
        expect(cfg.eggs.length).toBeGreaterThan(base.eggs.length);
        expect(cfg.template).not.toBe(base.template);
        // Arcade sawtooth: a lap may open easier than the previous finale,
        // but never easier than the previous lap's middle (its round 4).
        const prevMid = getRound((cfg.lap - 1) * ROUND_COUNT + 4);
        expect(cfg.speedMult, `R${r}`).toBeGreaterThanOrEqual(prevMid.speedMult);
        expect(cfg.active, `R${r}`).toBeGreaterThanOrEqual(prevMid.active);
      }
      expect(cfg.speedMult).toBeLessThanOrEqual(1.06 + LAP_SPEEDUP * LAP_SPEEDUP_MAX_LAPS + 1e-9);
    }
  });
});

/** Glyphs each special may sit on (the authored slots). */
const SLOT_FOR: Partial<Record<BubbleKind, string>> = {
  egg: 'E',
  jewel: 'J',
  dyn: 'dx',
  bigdyn: 'Dx',
  blue: 'bo',
  purple: 'po',
};

describe.each(ROUNDS)('round %i board', (r) => {
  const cfg = getRound(r);
  const b = board(cfg);
  const occ = occupancy(b);
  const at = (c: Cell) => occ.get(idx(c));
  const { rows } = templateFor(cfg);
  const glyph = (c: Cell) => rows[c.y][c.x];

  it('has exactly the configured specials', () => {
    expect(count(b, 'blue')).toBe(cfg.blue);
    expect(count(b, 'purple')).toBe(cfg.purple);
    expect(count(b, 'dyn')).toBe(cfg.dyn);
    expect(count(b, 'bigdyn')).toBe(cfg.bigdyn);
    expect(count(b, 'jewel')).toBe(cfg.jewels);
    expect(count(b, 'egg')).toBe(cfg.eggs.length);
    // One bubble per cell, all in bounds.
    expect(occ.size).toBe(b.cells.length);
    for (const c of b.cells) expect(inBounds(c.cell)).toBe(true);
  });

  it('puts every special on its own authored slot, in the oriented template', () => {
    for (const c of b.cells) {
      const allowed = SLOT_FOR[c.kind];
      const g = glyph(c.cell);
      if (allowed) expect(allowed.includes(g), `${c.kind} on '${g}' at (${c.cell.x},${c.cell.y})\n${boardAscii(b)}`).toBe(true);
      else expect(g === '#' || g === '%' || g === '+' || g === ':' || SLOT_GLYPHS.includes(g), `white on '${g}'`).toBe(true);
    }
  });

  it('never leaves a stray single bubble that was not drawn on purpose', () => {
    for (const c of b.cells) {
      const lone = DIRS.every((d) => !at({ x: c.cell.x + d.x, y: c.cell.y + d.y }));
      if (!lone) continue;
      // A lone bubble is either an authored '#' or a special on its slot (a bowling ball, a bomb).
      const ok = c.kind === 'white' ? glyph(c.cell) === '#' : true;
      expect(ok, `stray ${c.kind} on '${glyph(c.cell)}' at (${c.cell.x},${c.cell.y})\n${boardAscii(b)}`).toBe(true);
    }
  });

  it('lays the eggs farthest-first in hatch-list order with the configured enemies', () => {
    const eggs = b.cells.filter((c) => c.kind === 'egg');
    const orders = eggs.map((e) => e.eggOrder).sort((a, c) => (a ?? 0) - (c ?? 0));
    expect(orders).toEqual(cfg.eggs.map((_, i) => i));
    for (const e of eggs) expect(e.eggType).toBe(cfg.eggs[e.eggOrder ?? -1]);
    // The sim hatches the pending egg farthest from Clawd's live position, so
    // only the first hatch is fixed: from the start cell it must be eggs[0].
    // Laying the rest farthest-first keeps later hatches close to list order.
    const byHatch = eggs
      .slice()
      .sort((a, c) => manhattan(c.cell, b.start) - manhattan(a.cell, b.start) || (a.eggOrder ?? 0) - (c.eggOrder ?? 0));
    expect(byHatch.map((e) => e.eggOrder)).toEqual(cfg.eggs.map((_, i) => i));
  });

  it('starts Clawd in open water with no egg next to him', () => {
    expect(b.start).toEqual({ x: START_CELL.x, y: START_CELL.y });
    expect(at(b.start)).toBeUndefined();
    for (const d of DIRS) expect(at({ x: b.start.x + d.x, y: b.start.y + d.y })).toBeUndefined();
    for (const e of b.cells.filter((c) => c.kind === 'egg')) {
      expect(cheb(e.cell, b.start)).toBeGreaterThanOrEqual(2);
      expect(manhattan(e.cell, b.start)).toBeGreaterThanOrEqual(4);
    }
  });

  it('never walls off open water behind jewels (the only bubbles Clawd cannot clear)', () => {
    const seen = new Uint8Array(W * H);
    const q: Cell[] = [b.start];
    seen[idx(b.start)] = 1;
    while (q.length) {
      const c = q.pop()!;
      for (const d of DIRS) {
        const n = { x: c.x + d.x, y: c.y + d.y };
        if (!inBounds(n) || seen[idx(n)] || at(n) === 'jewel') continue;
        seen[idx(n)] = 1;
        q.push(n);
      }
    }
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (!at({ x, y })) expect(seen[idx({ x, y })], `open cell (${x},${y})\n${boardAscii(b)}`).toBe(1);
      }
    }
  });

  it('places jewels that can all be moved and are not all on the wall', () => {
    const jewels = b.cells.filter((c) => c.kind === 'jewel').map((c) => c.cell);
    expect(jewels.every(isBorder)).toBe(false);
    for (const j of jewels) {
      // A shove needs a cell to stand on behind it and a cell to clear ahead of it. Every
      // non-jewel bubble can be cleared (pop, crack, light), so non-jewel is the test.
      const movable = DIRS.some((d) => {
        const back = { x: j.x - d.x, y: j.y - d.y };
        const fwd = { x: j.x + d.x, y: j.y + d.y };
        return inBounds(back) && inBounds(fwd) && at(back) !== 'jewel' && at(fwd) !== 'jewel';
      });
      expect(movable, `jewel (${j.x},${j.y})`).toBe(true);
      expect(cheb(j, b.start)).toBeGreaterThanOrEqual(2);
    }
  });

  it('keeps dynamite and bouncers out of the start pocket', () => {
    for (const c of b.cells) {
      if (c.kind === 'white' || c.kind === 'egg' || c.kind === 'jewel') continue;
      expect(cheb(c.cell, b.start), `${c.kind} at (${c.cell.x},${c.cell.y})`).toBeGreaterThanOrEqual(2);
    }
  });

  it('is deterministic per seed', () => {
    expect(board(cfg)).toEqual(b);
    expect(boardAscii(board(cfg, 12345))).toBe(boardAscii(board(cfg, 12345)));
  });

  it('keeps a deliberate density (not empty, not solid)', () => {
    const n = b.cells.length;
    expect(n).toBeGreaterThanOrEqual(35);
    expect(n).toBeLessThanOrEqual(100);
  });
});

describe('seeded fill', () => {
  it('varies the wildcard cells between seeds but never the authored silhouette', () => {
    let differs = 0;
    for (let r = 1; r <= ROUND_COUNT; r++) {
      const cfg = getRound(r);
      const a = boardAscii(board(cfg, 1));
      const c = boardAscii(board(cfg, 2));
      if (a !== c) differs++;
      // Fixed '#' glyphs are bubbles of some kind whatever the seed.
      const rows = TEMPLATES[r - 1].rows;
      for (const seed of [1, 2, 3]) {
        const occ = occupancy(board(cfg, seed));
        rows.forEach((row, y) => {
          for (let x = 0; x < W; x++) {
            const nearStart = manhattan({ x, y }, START_CELL) <= 1;
            if (row[x] === '#' && !nearStart) expect(occ.has(idx({ x, y })), `R${r} (${x},${y})`).toBe(true);
            if (row[x] === '.') expect(occ.has(idx({ x, y })), `R${r} (${x},${y})`).toBe(false);
          }
        });
      }
    }
    expect(differs).toBeGreaterThanOrEqual(6);
  });

  it('re-orients the looped boards', () => {
    for (let r = 1; r <= ROUND_COUNT; r++) {
      const a = boardAscii(board(getRound(r)));
      for (let lap = 1; lap <= 3; lap++) {
        const cfg = getRound(r + lap * ROUND_COUNT);
        const { rows, transform } = templateFor(cfg);
        expect(transform).not.toBe('none');
        expect(boardAscii(board(cfg)), `R${cfg.round}`).not.toBe(a);
        // The authored silhouette ('#' cells) follows the orientation.
        const occ = occupancy(board(cfg));
        rows.forEach((row, y) => {
          for (let x = 0; x < W; x++) if (row[x] === '#' && manhattan({ x, y }, START_CELL) > 1) expect(occ.has(idx({ x, y }))).toBe(true);
        });
      }
    }
  });
});
