/**
 * src/sim/levels/index.ts — round table and board generation.
 *
 * Owner: levels agent (everything under src/sim/levels/).
 * Public API (the sim calls only these two functions; keep the signatures):
 *   getRound(n: number): RoundConfig
 *   generateBoard(cfg: RoundConfig, rng: Rng): BoardSpec
 *
 * Boards are authored 15×11 ASCII templates (./boards.ts, legend there) plus
 * a seeded fill for the wildcard cells, resolved under each template's
 * symmetry so the board keeps a deliberate silhouette. Specials (eggs,
 * jewels, bouncers, dynamite) go into their own authored slots; spare slots
 * turn white (or vanish if they would be a stray single bubble). A fallback
 * to the best free non-slot bubble keeps every config's counts exact even if
 * a template ever runs short. Deterministic for a given cfg (cfg.seed feeds
 * rng).
 *
 * Difficulty curve (lap 0, rounds 1-8): one new enemy family every other
 * round (Gnasher 1, Voltz 2, Spitz 4, Whirl 6), the active cap climbs 2 → 4,
 * enemy speed climbs 0.92 → 1.06, and the specials grow with the boards.
 *
 * Rounds 9+ loop the eight boards ("laps"). Each lap:
 *   - shows the board in an orientation that really differs from lap 0
 *     (lapTransform: the template's distinct flips, cycled lap by lap; the
 *     start cell is the board centre so it never moves) with a new seeded
 *     fill (cfg.seed depends on the round number);
 *   - adds one egg per lap (up to MAX_EGGS) and promotes sleepy Gnashers
 *     (every second one on lap 1, all of them from lap 2), cycling through
 *     the families met so far (Voltz, Spitz, Whirl) so every looped round
 *     keeps a mixed cast: no family holds more than half the eggs, lap 1
 *     has 2+ families and lap 2+ has 3+;
 *   - raises the active cap by one per lap (max 4) and adds 0.1 to the enemy speed
 *     multiplier per lap (capped at +0.3).
 * The difficulty is a deliberate arcade sawtooth: a lap opens a little
 * easier than the previous finale (round 9 is a breather after round 8) but
 * never easier than the previous lap's middle (round 4) and always harder
 * than the same board on the previous lap (tests/levels.test.ts checks it).
 */

import { biomeForRound, H, ROUND_COUNT, roundBonus, roundName, START_CELL, W } from '../constants';
import { cheb, DIRS, idx, inBounds, isBorder, manhattan } from '../grid';
import type { Rng } from '../rng';
import type { BoardCell, BoardSpec, BubbleKind, Cell, EnemyKind, RoundConfig } from '../types';
import { TEMPLATES, type BoardSym, type BoardTemplate } from './boards';

export { TEMPLATES } from './boards';
export type { BoardSym, BoardTemplate } from './boards';

const G: EnemyKind = 'gnasher';
const V: EnemyKind = 'voltz';
const S: EnemyKind = 'spitz';
const X: EnemyKind = 'whirl';

interface RoundRow {
  eggs: EnemyKind[];
  active: number;
  blue: number;
  purple: number;
  dyn: number;
  bigdyn: number;
  jewels: number;
  /** Enemy speed multiplier on the first lap. */
  speed: number;
}

/** Round table, lap 0. Index = round - 1; template = TEMPLATES[index]. */
export const ROUND_TABLE: readonly RoundRow[] = [
  // 1 Kelp Shallows: Gnashers only, two at a time, one blue bubble to try.
  { eggs: [G, G, G, G], active: 2, blue: 1, purple: 0, dyn: 0, bigdyn: 0, jewels: 3, speed: 0.92 },
  // 2 Coral Commons: Voltz arrives second; first purple and first dynamite.
  { eggs: [G, V, G, V, G], active: 3, blue: 2, purple: 1, dyn: 1, bigdyn: 0, jewels: 3, speed: 0.95 },
  // 3 Voltage Alley: Voltz-heavy; loose dynamite in the alleys, charges in the bulkheads.
  { eggs: [V, V, G, V, G], active: 3, blue: 1, purple: 1, dyn: 3, bigdyn: 0, jewels: 3, speed: 0.97 },
  // 4 Spitz Shelf: Spitz hatches first; Gnashers as breathing room between the shooters.
  { eggs: [S, G, V, G, S], active: 3, blue: 2, purple: 2, dyn: 2, bigdyn: 0, jewels: 3, speed: 1.0 },
  // 5 Rebound Reef: eight bouncers set in the wall; first super dynamite.
  { eggs: [V, S, G, S, V, G], active: 3, blue: 4, purple: 4, dyn: 2, bigdyn: 1, jewels: 3, speed: 1.0 },
  // 6 Whirlpool Crossing: Whirl hatches first, in open water.
  { eggs: [X, G, S, V, G], active: 3, blue: 2, purple: 2, dyn: 2, bigdyn: 1, jewels: 3, speed: 1.02 },
  // 7 The Trench: four jewels in vaults, two super-dynamite cores, four fish at once.
  { eggs: [S, X, V, G, S, V], active: 4, blue: 2, purple: 2, dyn: 2, bigdyn: 2, jewels: 4, speed: 1.04 },
  // 8 Abyssal Finale: sealed start, every family, no Gnashers.
  { eggs: [X, S, V, X, S, V], active: 4, blue: 3, purple: 3, dyn: 2, bigdyn: 2, jewels: 4, speed: 1.06 },
];

/** Per-lap enemy speed-up (added to the round's multiplier) and its cap (in laps). */
export const LAP_SPEEDUP = 0.1;
export const LAP_SPEEDUP_MAX_LAPS = 3;
export const MAX_ACTIVE = 4;
export const MAX_EGGS = 7;

/** Board orientations. */
export type BoardTransform = 'none' | 'mirror-x' | 'mirror-y' | 'rot180';
/** Orientations a looped lap may use, in order of preference. */
export const LAP_FORMS: readonly BoardTransform[] = ['mirror-x', 'mirror-y', 'rot180'];

const TRANSFORM_SUFFIX: Record<BoardTransform, string> = {
  none: '',
  'mirror-x': '~mx',
  'mirror-y': '~my',
  rot180: '~rot',
};

/**
 * Orientation of a template on a lap: 'none' on lap 0; on later laps, the
 * template's flips that give a board different from lap 0 (and from each
 * other), cycled lap by lap.
 */
export function lapTransform(tpl: BoardTemplate, lap: number): BoardTransform {
  if (lap <= 0) return 'none';
  const seen = new Set([tpl.rows.join('/')]);
  const forms: BoardTransform[] = [];
  for (const t of LAP_FORMS) {
    const key = orient(tpl.rows, t).join('/');
    if (seen.has(key)) continue;
    seen.add(key);
    forms.push(t);
  }
  return forms.length ? forms[(lap - 1) % forms.length] : 'none';
}

/** Families a looped lap promotes Gnashers into and draws extra eggs from. */
const LAP_ROSTER: readonly EnemyKind[] = [V, S, X];

/**
 * Harder hatch list for later laps: one more egg per lap, sleepy Gnashers
 * promoted, and a mixed cast. eggs[0] (the round's signature first hatch)
 * only changes if it is a promoted Gnasher.
 */
export function lapEggs(base: readonly EnemyKind[], lap: number, slot: number): EnemyKind[] {
  const eggs = base.slice();
  if (lap <= 0) return eggs;
  let k = slot + lap;
  const next = () => LAP_ROSTER[k++ % LAP_ROSTER.length];
  // Promote: lap 1 turns every second Gnasher, lap 2+ all of them.
  let seen = 0;
  for (let i = 0; i < eggs.length; i++) {
    if (eggs[i] !== G) continue;
    if (lap >= 2 || seen % 2 === 1) eggs[i] = next();
    seen++;
  }
  // One extra egg per lap (up to MAX_EGGS), drawn from the roster.
  for (let i = 0; i < lap && eggs.length < MAX_EGGS; i++) eggs.push(next());

  // Balance: no family over half the eggs (Whirl, the fast one, at most 2 on
  // lap 1 and 3 later), and at least 2 families on lap 1, 3 from lap 2.
  const count = (kind: EnemyKind) => eggs.filter((e) => e === kind).length;
  const capOf = (kind: EnemyKind) => Math.min(Math.ceil(eggs.length / 2), kind === X ? (lap >= 2 ? 3 : 2) : eggs.length);
  const lastOf = (kind: EnemyKind) => eggs.lastIndexOf(kind);
  const rarest = (except: EnemyKind) =>
    LAP_ROSTER.filter((r) => r !== except && count(r) < capOf(r)).sort((a, b) => count(a) - count(b))[0];
  for (let guard = 0; guard < 16; guard++) {
    const over = [G, ...LAP_ROSTER].find((kind) => count(kind) > capOf(kind));
    if (!over) break;
    const i = lastOf(over);
    const to = rarest(over);
    if (i <= 0 || !to) break;
    eggs[i] = to;
  }
  const wantKinds = lap >= 2 ? 3 : 2;
  for (let guard = 0; guard < 8 && new Set(eggs).size < wantKinds; guard++) {
    const missing = LAP_ROSTER.find((r) => count(r) === 0);
    const most = [G, ...LAP_ROSTER].sort((a, b) => count(b) - count(a))[0];
    const i = lastOf(most);
    if (!missing || i <= 0) break;
    eggs[i] = missing;
  }
  return eggs;
}

export function getRound(n: number): RoundConfig {
  const r = Math.max(1, Math.floor(n));
  const slot = (r - 1) % ROUND_COUNT;
  const row = ROUND_TABLE[slot];
  const lap = Math.floor((r - 1) / ROUND_COUNT);
  const eggs = lapEggs(row.eggs, lap, slot);
  const transform = lapTransform(TEMPLATES[slot], lap);
  const speedMult = row.speed + LAP_SPEEDUP * Math.min(lap, LAP_SPEEDUP_MAX_LAPS);
  return {
    round: r,
    name: roundName(r),
    biome: biomeForRound(r),
    lap,
    speedMult: Math.round(speedMult * 1000) / 1000,
    eggs,
    active: Math.min(eggs.length, MAX_ACTIVE, row.active + lap),
    blue: row.blue,
    purple: row.purple,
    dyn: row.dyn,
    bigdyn: row.bigdyn,
    jewels: row.jewels,
    bonus: roundBonus(r),
    seed: 1996 + r * 7919,
    template: TEMPLATES[slot].id + TRANSFORM_SUFFIX[transform],
  };
}

// ---------------------------------------------------------------- templates

/** Wildcard glyph → chance of a bubble. */
const WILD: Record<string, number> = { '%': 0.5, '+': 0.75, ':': 0.22 };

/** Slot glyphs (specials go here; spare slots turn white). */
export const SLOT_GLYPHS = 'EJoxbpdD';
type SlotGlyph = 'E' | 'J' | 'o' | 'x' | 'b' | 'p' | 'd' | 'D';

/** Template for a config: base board from the round slot, oriented for the lap. */
export function templateFor(cfg: RoundConfig): { tpl: BoardTemplate; rows: string[]; transform: BoardTransform } {
  const slot = (((cfg.round - 1) % ROUND_COUNT) + ROUND_COUNT) % ROUND_COUNT;
  const tpl = TEMPLATES[slot];
  const transform = lapTransform(tpl, cfg.lap);
  return { tpl, rows: orient(tpl.rows, transform), transform };
}

export function orient(rows: readonly string[], t: BoardTransform): string[] {
  const flipX = t === 'mirror-x' || t === 'rot180';
  const flipY = t === 'mirror-y' || t === 'rot180';
  const out = rows.map((r) => (flipX ? r.split('').reverse().join('') : r));
  return flipY ? out.reverse() : out;
}

/** Cells that share a wildcard roll with `c` under the symmetry. */
function orbit(c: Cell, sym: BoardSym): Cell[] {
  const mx = { x: W - 1 - c.x, y: c.y };
  const my = { x: c.x, y: H - 1 - c.y };
  const r = { x: W - 1 - c.x, y: H - 1 - c.y };
  switch (sym) {
    case 'x':
      return [c, mx];
    case 'y':
      return [c, my];
    case 'xy':
      return [c, mx, my, r];
    case 'rot':
      return [c, r];
    default:
      return [c];
  }
}

// ---------------------------------------------------------------- generation

type Slot = { kind: BubbleKind; eggType?: EnemyKind; eggOrder?: number };

interface Work {
  /** Per cell: '' = empty, else the bubble kind. */
  kind: (BubbleKind | '')[];
  start: Cell;
  /** Cells holding any slot glyph: fallbacks avoid them so each special keeps its own slots. */
  slotCells: Set<number>;
}

function neighbours(c: Cell, w: { kind: (BubbleKind | '')[] }): number {
  let n = 0;
  for (const d of DIRS) {
    const o = { x: c.x + d.x, y: c.y + d.y };
    if (inBounds(o) && w.kind[idx(o)]) n++;
  }
  return n;
}

export function generateBoard(cfg: RoundConfig, rng: Rng): BoardSpec {
  const { tpl, rows } = templateFor(cfg);
  const start: Cell = { x: START_CELL.x, y: START_CELL.y };
  const fillRng = rng.fork();
  const pickRng = rng.fork();

  const glyph = (c: Cell) => rows[c.y]?.[c.x] ?? '.';
  const w: Work = { kind: new Array<BubbleKind | ''>(W * H).fill(''), start, slotCells: new Set() };
  const slots: Record<SlotGlyph, Cell[]> = { E: [], J: [], o: [], x: [], b: [], p: [], d: [], D: [] };

  // 1. Wildcard fill, one roll per symmetry orbit (in row-major order of the orbit's first cell).
  const roll = new Map<number, boolean>();
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const c = { x, y };
      const p = WILD[glyph(c)];
      if (p === undefined) continue;
      const key = Math.min(...orbit(c, tpl.sym).map(idx));
      let v = roll.get(key);
      if (v === undefined) {
        v = fillRng.next() < p;
        roll.set(key, v);
      }
      if (v) w.kind[idx(c)] = 'white';
    }
  }

  // 2. Fixed glyphs.
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const c = { x, y };
      const g = glyph(c);
      if (g === '#') w.kind[idx(c)] = 'white';
      else if (g in slots) {
        w.kind[idx(c)] = 'white';
        slots[g as SlotGlyph].push(c);
        w.slotCells.add(idx(c));
      }
    }
  }

  // 3. The start pocket: start cell and its four neighbours are always open water.
  for (const d of [{ x: 0, y: 0 }, ...DIRS]) {
    const c = { x: start.x + d.x, y: start.y + d.y };
    if (inBounds(c)) w.kind[idx(c)] = '';
  }
  for (const k of Object.keys(slots) as SlotGlyph[]) {
    slots[k] = slots[k].filter((c) => w.kind[idx(c)] === 'white');
  }

  // 3b. A wildcard bubble that rolled with no neighbour would read as a stray
  //     pixel, not as design: drop it (singles are only ever drawn on purpose).
  const lone = allCells().filter((c) => WILD[glyph(c)] !== undefined && w.kind[idx(c)] && !neighbours(c, w));
  for (const c of lone) w.kind[idx(c)] = '';

  const specials = new Map<number, Slot>();
  const isFree = (c: Cell) => w.kind[idx(c)] === 'white' && !specials.has(idx(c));

  // 4. Eggs: farthest slots first (ties seeded, neighbours avoided); hatch list
  //    order follows distance, because the sim hatches the egg farthest from
  //    Clawd first (so eggs[0] is always the first to hatch).
  const eggCells = chooseEggs(cfg.eggs.length, slots.E, w, isFree, pickRng);
  eggCells.forEach((c, i) => specials.set(idx(c), { kind: 'egg', eggType: cfg.eggs[i], eggOrder: i }));

  // 5. Jewels: a valid subset of the slots (movable, not all on the wall, nothing sealed off).
  for (const c of chooseJewels(cfg.jewels, slots.J, w, isFree, pickRng)) specials.set(idx(c), { kind: 'jewel' });

  // 6. Dynamite and bouncers: explicit glyphs, then generic slots, then the best free bubble.
  placeKind('bigdyn', cfg.bigdyn, slots.D, slots.x, w, specials, isFree, pickRng);
  placeKind('dyn', cfg.dyn, slots.d, slots.x, w, specials, isFree, pickRng);
  placeKind('purple', cfg.purple, slots.p, slots.o, w, specials, isFree, pickRng);
  placeKind('blue', cfg.blue, slots.b, slots.o, w, specials, isFree, pickRng);

  // 7. Spare slots left as a lone white bubble in open water vanish instead.
  for (const i of w.slotCells) {
    const c = { x: i % W, y: Math.floor(i / W) };
    if (w.kind[i] === 'white' && !specials.has(i) && !neighbours(c, w)) w.kind[i] = '';
  }

  const cells: BoardCell[] = [];
  for (let i = 0; i < W * H; i++) {
    const k = w.kind[i];
    if (!k) continue;
    const cell = { x: i % W, y: Math.floor(i / W) };
    const s = specials.get(i);
    cells.push(s ? { cell, ...s } : { cell, kind: 'white' });
  }
  return { cells, start };
}

function chooseEggs(n: number, slotCells: Cell[], w: Work, isFree: (c: Cell) => boolean, rng: Rng): Cell[] {
  const ok = (c: Cell) => isFree(c) && manhattan(c, w.start) >= 4;
  const ranked = rng.shuffle(slotCells.filter(ok)).sort((a, b) => manhattan(b, w.start) - manhattan(a, w.start));
  const out: Cell[] = [];
  // Farthest first, skipping slots right next to an egg already chosen while others remain.
  for (const c of ranked) if (out.length < n && !out.some((e) => manhattan(e, c) <= 1)) out.push(c);
  for (const c of ranked) if (out.length < n && !out.some((e) => cellEqual(e, c))) out.push(c);
  if (out.length < n) {
    // Fallback (a template short of egg slots): free non-slot bubbles inside a
    // cluster, far from Clawd and from the other eggs.
    const pool = rng.shuffle(
      allCells().filter((c) => ok(c) && manhattan(c, w.start) >= 5 && !w.slotCells.has(idx(c)) && !out.some((e) => cellEqual(e, c))),
    );
    while (out.length < n && pool.length) {
      pool.sort(
        (a, b) =>
          Math.min(neighbours(b, w), 2) - Math.min(neighbours(a, w), 2) ||
          spread(b, out) - spread(a, out) ||
          manhattan(b, w.start) - manhattan(a, w.start),
      );
      out.push(pool.shift()!);
    }
  }
  return out.sort((a, b) => manhattan(b, w.start) - manhattan(a, w.start) || idx(a) - idx(b));
}

function chooseJewels(n: number, slotCells: Cell[], w: Work, isFree: (c: Cell) => boolean, rng: Rng): Cell[] {
  const cand = slotCells.filter((c) => isFree(c) && cheb(c, w.start) >= 2);
  let best: Cell[] | null = null;
  for (let attempt = 0; attempt < 24; attempt++) {
    const pick = rng.shuffle(cand.slice()).slice(0, n);
    if (pick.length < n) {
      const extra = rng.shuffle(
        allCells().filter(
          (c) => isFree(c) && !isBorder(c) && cheb(c, w.start) >= 2 && !w.slotCells.has(idx(c)) && !pick.some((p) => cellEqual(p, c)),
        ),
      );
      while (pick.length < n && extra.length) {
        extra.sort((a, b) => spread(b, pick) - spread(a, pick));
        pick.push(extra.shift()!);
      }
    }
    best ??= pick;
    if (jewelsValid(pick, w)) return pick;
  }
  return best ?? [];
}

/**
 * Jewels are the only bubbles Clawd can never clear (a blocked shove just
 * clunks; blasts skip them). Every other bubble can go: whites and bouncers
 * pop, eggs crack, dynamite is lit. So a jewel set is fair when: every jewel
 * has an axis with a non-jewel cell behind it (Clawd can get there) and a
 * non-jewel cell ahead (he can clear it), not every jewel hugs the wall, and
 * the jewels never wall off any cell from the start.
 */
export function jewelsValid(jewels: Cell[], w: { kind: (BubbleKind | '')[]; start: Cell }): boolean {
  if (!jewels.length) return true;
  const jset = new Set(jewels.map(idx));
  if (jewels.every(isBorder)) return false;
  for (const j of jewels) {
    const movable = DIRS.some((d) => {
      const back = { x: j.x - d.x, y: j.y - d.y };
      const fwd = { x: j.x + d.x, y: j.y + d.y };
      return inBounds(back) && inBounds(fwd) && !jset.has(idx(back)) && !jset.has(idx(fwd));
    });
    if (!movable) return false;
  }
  // Flood from the start through anything but jewels: every open cell must be reached.
  const seen = new Uint8Array(W * H);
  const q: Cell[] = [w.start];
  seen[idx(w.start)] = 1;
  while (q.length) {
    const c = q.pop()!;
    for (const d of DIRS) {
      const n = { x: c.x + d.x, y: c.y + d.y };
      if (!inBounds(n) || seen[idx(n)] || jset.has(idx(n))) continue;
      seen[idx(n)] = 1;
      q.push(n);
    }
  }
  for (let i = 0; i < W * H; i++) if (!jset.has(i) && !seen[i]) return false;
  return true;
}

function placeKind(
  kind: BubbleKind,
  count: number,
  explicit: Cell[],
  generic: Cell[],
  w: Work,
  specials: Map<number, Slot>,
  isFree: (c: Cell) => boolean,
  rng: Rng,
): void {
  let left = count;
  // Explicit glyphs first; if the round needs fewer, a seeded subset is kept.
  const ex = rng.shuffle(explicit.filter(isFree));
  for (const c of ex) {
    if (left <= 0) break;
    specials.set(idx(c), { kind });
    left--;
  }
  if (left <= 0) return;
  const gen = rng.shuffle(generic.filter(isFree));
  for (const c of gen) {
    if (left <= 0) break;
    specials.set(idx(c), { kind });
    left--;
  }
  if (left <= 0) return;
  // Fallback: the free bubbles with the longest launch lanes, away from Clawd.
  const pool = rng.shuffle(allCells().filter((c) => isFree(c) && cheb(c, w.start) >= 2));
  const slotRank = (c: Cell) => (w.slotCells.has(idx(c)) ? 1 : 0);
  pool.sort((a, b) => slotRank(a) - slotRank(b) || launchRun(b, w) - launchRun(a, w));
  for (const c of pool) {
    if (left <= 0) break;
    specials.set(idx(c), { kind });
    left--;
  }
}

/** Longest straight run of open water a bubble at c could be launched along (0 if none). */
export function launchRun(c: Cell, w: { kind: (BubbleKind | '')[] }): number {
  let best = 0;
  for (const d of DIRS) {
    const back = { x: c.x - d.x, y: c.y - d.y };
    if (!inBounds(back) || w.kind[idx(back)]) continue;
    let n = 0;
    let p = { x: c.x + d.x, y: c.y + d.y };
    while (inBounds(p) && !w.kind[idx(p)]) {
      n++;
      p = { x: p.x + d.x, y: p.y + d.y };
    }
    best = Math.max(best, n);
  }
  return best;
}

function spread(c: Cell, others: Cell[]): number {
  let m = 99;
  for (const o of others) m = Math.min(m, manhattan(c, o));
  return m;
}

function cellEqual(a: Cell, b: Cell): boolean {
  return a.x === b.x && a.y === b.y;
}

let ALL: Cell[] | null = null;
function allCells(): Cell[] {
  if (!ALL) {
    ALL = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) ALL.push({ x, y });
  }
  return ALL.slice();
}

/** ASCII view of a generated board (tests, debugging): same legend as the templates. */
export function boardAscii(board: BoardSpec): string {
  const g: string[][] = Array.from({ length: H }, () => new Array<string>(W).fill('.'));
  const ch: Record<BubbleKind, string> = { white: '#', blue: 'b', purple: 'p', dyn: 'd', bigdyn: 'D', jewel: 'J', egg: 'E' };
  for (const bc of board.cells) g[bc.cell.y][bc.cell.x] = ch[bc.kind];
  g[board.start.y][board.start.x] = 'S';
  return g.map((r) => r.join('')).join('\n');
}
