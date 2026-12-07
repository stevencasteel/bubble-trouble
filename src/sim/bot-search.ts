/**
 * src/sim/bot-search.ts — the autopilot's short look-ahead for tight spots
 * (a fish closing in, a blast or a bubble coming). Pure and deterministic.
 *
 * Owner: sim agent. Used only by src/sim/bot.ts.
 *
 * It plays the next ~1.2 s forward on a light model of the board:
 * - Clawd moves cell to cell at PLAYER_SPEED, may wait a step, or fire an
 *   adjacent plain bubble (terminal: he then stands still);
 * - every fish chases down the same kind of distance field the sim uses
 *   (open water 1, a poppable bubble 3 + its dig bias; it stops to pop
 *   bubbles in its way), with its real speed, wake-up delays, wind-ups,
 *   and a Whirl's pant (it crawls at WHIRL_REST_SPEED once its chase clock
 *   runs out, which the bot has timed by watching it);
 * - lanes swept by moving bubbles / pending pushes / trap bubbles and blast
 *   cells come from the bot's own timing maps.
 * Contact (TOUCH_DIST + a little) with a lethal fish ends a line. Lines are
 * scored by survival time, then kills, then how far the nearest fish is and
 * how much water Clawd still owns at the end.
 */

import {
  BUBBLE_SPEED,
  CELL,
  CRUSH_BACK,
  CRUSH_REACH,
  ENEMY_PARAMS,
  H,
  HATCH_GROW,
  HATCH_LETHAL_AFTER,
  PLAYER_SPEED,
  TOUCH_DIST,
  W,
  WHIRL_REST_SPEED,
  WHIRL_REST_TIME,
} from './constants';
import { dialField, NEIGHBOURS, UNREACHABLE } from './field';
import { DIRS } from './grid';
import type { BubbleState, Dir, EnemyState, GameState } from './types';

const N = W * H;
const INF = Number.POSITIVE_INFINITY;

/** Struct-of-arrays layout for one modelled fish. */
const FC = 0; // from cell
const TC = 1; // to cell
const U = 2; // progress 0..1 (moving)
const MOV = 3; // 1 while moving
const SPD = 4; // cells/s while chasing
const WAIT = 5; // seconds before it moves again (wake-up, wind-up, popping a bubble)
const LETH = 6; // seconds until it can kill (≤ 0: lethal)
const RIN = 7; // seconds until a Whirl's next pant (INF: none)
const RLEFT = 8; // pant seconds left once started
const RSPD = 9; // crawl speed while panting
const DIG = 10; // seconds to pop a bubble in its way
const DIGB = 11; // field bias for digging
const PREV = 12; // previous cell (reversal penalty)
const ALIVE = 13;
const REST = 14; // 1 while panting
const ORIG = 15; // index of the real fish this one models (ghosts share it)
const S = 16;
/** Modelled fish per buffer, ghosts included; the count lives at F[CNT]. */
const MAXF = 12;
const CNT = MAXF * S;
/** Route choices this close (the sim's own decision noise) fork a ghost fish. */
const TIE = 0.45;

const STEP = 1 / PLAYER_SPEED;
const SUB = 6;
/** Plan length in Clawd steps; waiting is considered only in the first `waitDepth` steps (keeps the tree small). Tunable by benchmarks. */
export const SEARCH_TUNE = { depth: 6, waitDepth: 3 };
const MAX_DEPTH = 8;
/** Search nodes per decision (shared by the first actions), and how deep fire lines are tried. */
const NODE_BUDGET = 900;
const FIRE_DEPTH = 3;
const TOUCH = TOUCH_DIST + 4;

export interface SearchMaps {
  walk: Uint8Array;
  resv: Uint8Array;
  lane: Float64Array;
  blast: Float64Array;
  reach: Float64Array;
}

export interface SearchResult {
  kind: 'wait' | 'move' | 'fire';
  dir: Dir | null;
  score: number;
  /** Seconds the best line survives (HORIZON+ when it survives). */
  survive: number;
}

export class EscapeSearch {
  private cost = new Int32Array(N);
  private dist = new Map<number, Int32Array>();
  private pool: Int32Array[] = [];
  private bufs: Float64Array[] = [];
  private fish = 0;
  private s!: GameState;
  private m!: SearchMaps;
  private byId = new Map<number, BubbleState>();
  private regionFn: (cell: number, t: number, from: number) => number = () => 0;
  /** Nodes visited by the last search (debug). */
  nodes = 0;
  private budget = 0;
  /** Per first action of the last search: score of waiting, of moving / firing in DIRS[n] (-INF: impossible). Score > 0 ⇔ that line survives. */
  waitScore = -INF;
  moveScore = [-INF, -INF, -INF, -INF];
  fireScore = [-INF, -INF, -INF, -INF];

  constructor() {
    for (let d = 0; d <= MAX_DEPTH + 2; d++) this.bufs.push(new Float64Array(MAXF * S + 1));
  }

  /**
   * Best first action from `start` (Clawd at a cell centre). `whirlRest`
   * gives, per Whirl id, seconds until its next pant (INF if unknown / none).
   */
  run(
    s: GameState,
    m: SearchMaps,
    byId: Map<number, BubbleState>,
    start: number,
    whirlRest: (e: EnemyState) => number,
    region: (cell: number, t: number, from: number) => number,
  ): SearchResult {
    this.s = s;
    this.m = m;
    this.byId = byId;
    this.regionFn = region;
    this.nodes = 0;
    // Fish field costs, as the sim's computeField (+ blast avoidance).
    for (let i = 0; i < N; i++) {
      const id = s.grid[i];
      let c = 1;
      if (id) {
        const b = byId.get(id);
        c = !b || b.kind === 'jewel' || b.kind === 'egg' || b.fuse >= 0 ? 0 : 3;
      }
      if (c > 0 && m.blast[i] < INF) c += 6;
      this.cost[i] = c;
    }
    for (const a of this.dist.values()) this.pool.push(a);
    this.dist.clear();
    this.loadFish(s, whirlRest);

    let best: SearchResult = { kind: 'wait', dir: null, score: -INF, survive: 0 };
    const root = this.bufs[0];
    this.waitScore = -INF;
    this.moveScore.fill(-INF);
    this.fireScore.fill(-INF);
    // Fire right now.
    for (const f of this.fireOptions(start, root)) {
      const r = this.fire(start, 0, root, f.b, f.d, f.len);
      this.fireScore[DIRS.indexOf(f.d)] = r.score;
      if (r.score > best.score) best = { kind: 'fire', dir: f.d, score: r.score, survive: r.survive };
    }
    // Wait / move.
    for (let a = -1; a < 4; a++) {
      // Each first action gets an equal share of the node budget (bounded frame cost).
      this.budget = this.nodes + NODE_BUDGET / 5;
      const r = this.branch(start, -1, a, 0, 0, root);
      if (!r) continue;
      if (a < 0) this.waitScore = r.score;
      else this.moveScore[a] = r.score;
      if (r.score > best.score) best = { kind: a < 0 ? 'wait' : 'move', dir: a < 0 ? null : DIRS[a], score: r.score, survive: r.survive };
    }
    return best;
  }

  // ------------------------------------------------------------------ model

  private loadFish(s: GameState, whirlRest: (e: EnemyState) => number): void {
    const F = this.bufs[0];
    let k = 0;
    for (const e of s.enemies) {
      if (k >= MAXF) break;
      if (e.state === 'squished' || e.state === 'dead') continue;
      const pr = ENEMY_PARAMS[e.kind];
      const o = k * S;
      const fc = e.fromCell.y * W + e.fromCell.x;
      const tc = e.toCell.y * W + e.toCell.x;
      const cc = e.cell.y * W + e.cell.x;
      F[o + FC] = e.moving ? fc : cc;
      F[o + TC] = e.moving ? tc : cc;
      F[o + U] = e.moving ? e.t : 0;
      F[o + MOV] = e.moving ? 1 : 0;
      let sp = s.hurry ? pr.hurry : e.kind === 'voltz' ? pr.far : pr.speed;
      if (e.state === 'wander') sp *= 0.8;
      F[o + SPD] = Math.max(0.5, sp * s.speedMult);
      let wait = 0;
      let leth = 0;
      switch (e.state) {
        case 'captured':
        case 'trapped':
        case 'stunned':
          wait = e.stateLeft + 0.3;
          leth = e.stateLeft;
          break;
        case 'hatching':
          wait = Math.max(0, HATCH_GROW - e.stateT);
          leth = Math.max(0, HATCH_LETHAL_AFTER - e.stateT);
          break;
        case 'windup':
        case 'charge':
          wait = e.stateLeft + 0.22;
          break;
        default:
          break;
      }
      F[o + WAIT] = wait;
      F[o + LETH] = leth;
      F[o + RIN] = INF;
      F[o + RLEFT] = 0;
      F[o + REST] = 0;
      F[o + RSPD] = WHIRL_REST_SPEED * s.speedMult;
      if (e.kind === 'whirl' && !s.hurry) {
        if (e.state === 'rest') {
          F[o + REST] = 1;
          F[o + RLEFT] = e.stateLeft;
        } else if (e.state === 'chase') {
          F[o + RIN] = whirlRest(e);
          F[o + RLEFT] = WHIRL_REST_TIME;
        }
      }
      F[o + DIG] = pr.popWind + (e.kind === 'whirl' ? 0.3 : 0.2);
      F[o + DIGB] = pr.dig;
      F[o + PREV] = e.moving ? fc : -1;
      F[o + ALIVE] = 1;
      F[o + ORIG] = k;
      k++;
    }
    this.fish = k;
    F[CNT] = k;
  }

  /** Fish field towards Clawd standing in `cell` (cached per search). */
  private field(cell: number): Int32Array {
    let d = this.dist.get(cell);
    if (!d) {
      d = this.pool.pop() ?? new Int32Array(N);
      dialField(d, cell, this.cost);
      this.dist.set(cell, d);
    }
    return d;
  }

  private stepFish(F: Float64Array, k: number, dt: number, D: Int32Array): void {
    const o = k * S;
    if (!F[o + ALIVE]) return;
    F[o + LETH] -= dt;
    if (F[o + REST]) {
      F[o + RLEFT] -= dt;
      if (F[o + RLEFT] <= 0) {
        F[o + REST] = 0;
        F[o + RIN] = INF;
      }
    } else if (F[o + RIN] < INF) F[o + RIN] -= dt;
    let t = dt;
    if (F[o + WAIT] > 0) {
      const w = Math.min(F[o + WAIT], t);
      F[o + WAIT] -= w;
      t -= w;
    }
    for (let guard = 0; guard < 4 && t > 1e-9; guard++) {
      if (!F[o + MOV]) {
        if (!F[o + REST] && F[o + RIN] <= 0 && F[o + RLEFT] > 0) F[o + REST] = 1;
        const c = F[o + FC];
        if (D[c] === 0) return; // on Clawd's cell
        let best = -1;
        let bs = INF;
        let alt = -1;
        let as = INF;
        for (let n = 0; n < 4; n++) {
          const j = NEIGHBOURS[c * 4 + n];
          if (j < 0 || D[j] >= UNREACHABLE) continue;
          let sc = D[j];
          if (!this.m.walk[j]) {
            if (F[o + REST] || this.cost[j] <= 0) continue;
            sc += F[o + DIGB];
          }
          if (j === F[o + PREV]) sc += 1.6;
          if (sc < bs) {
            alt = best;
            as = bs;
            bs = sc;
            best = j;
          } else if (sc < as) {
            alt = j;
            as = sc;
          }
        }
        if (best < 0) return;
        // An equally good way round (the sim breaks ties with noise): fork a
        // ghost down it, so the plan respects both.
        if (alt >= 0 && as - bs < TIE && F[CNT] < MAXF && D[c] <= 7) {
          const o2 = F[CNT] * S;
          F.copyWithin(o2, o, o + S);
          F[CNT]++;
          F[o2 + PREV] = c;
          F[o2 + TC] = alt;
          F[o2 + MOV] = 1;
          F[o2 + U] = 0;
          if (!this.m.walk[alt]) F[o2 + WAIT] = F[o2 + DIG];
        }
        F[o + PREV] = c;
        F[o + TC] = best;
        F[o + MOV] = 1;
        F[o + U] = 0;
        if (!this.m.walk[best]) {
          // Pop it first (stands still, still lethal).
          const w = Math.min(F[o + DIG], t);
          F[o + WAIT] = F[o + DIG] - w;
          t -= w;
          if (F[o + WAIT] > 0) return;
        }
      }
      const sp = F[o + REST] ? F[o + RSPD] : F[o + SPD];
      const left = (1 - F[o + U]) / sp;
      if (left <= t) {
        t -= left;
        F[o + FC] = F[o + TC];
        F[o + U] = 0;
        F[o + MOV] = 0;
      } else {
        F[o + U] += sp * t;
        t = 0;
      }
    }
  }

  private fishX(F: Float64Array, k: number): number {
    const o = k * S;
    const a = F[o + FC] % W;
    const b = F[o + TC] % W;
    return (a + 0.5 + (b - a) * F[o + U]) * CELL;
  }

  private fishY(F: Float64Array, k: number): number {
    const o = k * S;
    const a = Math.floor(F[o + FC] / W);
    const b = Math.floor(F[o + TC] / W);
    return (a + 0.5 + (b - a) * F[o + U]) * CELL;
  }

  /** Any lethal fish touching Clawd at (x, y)? */
  private touched(F: Float64Array, x: number, y: number): boolean {
    for (let k = 0; k < F[CNT]; k++) {
      const o = k * S;
      if (!F[o + ALIVE] || F[o + LETH] > 0) continue;
      const dx = this.fishX(F, k) - x;
      const dy = this.fishY(F, k) - y;
      if (dx * dx + dy * dy < TOUCH * TOUCH) return true;
    }
    return false;
  }

  /** Clawd occupies cell i over [t0, t1]: no sweep or blast may hit it then. */
  private cellClear(i: number, t0: number, t1: number): boolean {
    const m = this.m;
    if (m.lane[i] > t0 - 0.3 && m.lane[i] < t1 + 0.12) return false;
    if (m.blast[i] < INF && m.blast[i] > t0 - 0.25 && m.blast[i] < t1 + 0.1) return false;
    if (m.resv[i] && t0 < 0.45) return false;
    return true;
  }

  // ------------------------------------------------------------------ search

  /**
   * One action from `c` at time t (a = -1 wait, else a DIRS index). Returns
   * null if the move is impossible.
   */
  private branch(c: number, prev: number, a: number, t: number, depth: number, F0: Float64Array): { score: number; survive: number } | null {
    const nc = a < 0 ? c : NEIGHBOURS[c * 4 + a];
    if (nc < 0 || !this.m.walk[nc]) return null;
    if (a >= 0 && nc === prev && depth > 0) return null; // no instant back-and-forth inside the plan
    this.nodes++;
    const F = this.bufs[depth + 1];
    F.set(F0);
    const cx0 = ((c % W) + 0.5) * CELL;
    const cy0 = (Math.floor(c / W) + 0.5) * CELL;
    const cx1 = ((nc % W) + 0.5) * CELL;
    const cy1 = (Math.floor(nc / W) + 0.5) * CELL;
    if (!this.cellClear(nc, t + (a < 0 ? 0 : STEP * 0.5), t + STEP)) return { score: this.deadScore(t + STEP * 0.5), survive: t + STEP * 0.5 };
    const dt = STEP / SUB;
    for (let k = 1; k <= SUB; k++) {
      const f = k / SUB;
      const here = f < 0.5 ? c : nc;
      const D = this.field(here);
      for (let q = 0; q < F[CNT]; q++) this.stepFish(F, q, dt, D);
      if (this.touched(F, cx0 + (cx1 - cx0) * f, cy0 + (cy1 - cy0) * f)) return { score: this.deadScore(t + dt * k), survive: t + dt * k };
    }
    const t1 = t + STEP;
    let best = -INF;
    let surv = 0;
    if (depth < FIRE_DEPTH) {
      for (const fo of this.fireOptions(nc, F)) {
        const r = this.fire(nc, t1, F, fo.b, fo.d, fo.len);
        if (r.score > best) {
          best = r.score;
          surv = r.survive;
        }
      }
    }
    // Out of budget for this first move: judge the position as it stands.
    if (depth + 1 >= Math.min(SEARCH_TUNE.depth, MAX_DEPTH) || this.nodes >= this.budget) {
      const leaf = this.leaf(nc, c, t1, F);
      if (leaf > best) {
        best = leaf;
        surv = t1;
      }
      return { score: best, survive: surv };
    }
    for (let a2 = depth + 1 < SEARCH_TUNE.waitDepth ? -1 : 0; a2 < 4; a2++) {
      const r = this.branch(nc, c, a2, t1, depth + 1, F);
      if (r && r.score > best) {
        best = r.score;
        surv = r.survive;
      }
    }
    return { score: best, survive: surv };
  }

  private deadScore(t: number): number {
    return -10000 + t * 1000;
  }

  /** Survived the plan: how comfortable is the end position? */
  private leaf(c: number, from: number, t: number, F: Float64Array, kills = 0): number {
    const D = this.field(c);
    let catchT = 3;
    for (let k = 0; k < F[CNT]; k++) {
      const o = k * S;
      if (!F[o + ALIVE]) continue;
      const at = F[o + U] >= 0.5 ? F[o + TC] : F[o + FC];
      const d = D[at];
      if (d >= UNREACHABLE) continue;
      const sp = F[o + SPD];
      let ct = Math.max(F[o + WAIT], F[o + LETH]) + d / sp;
      if (F[o + REST]) ct += F[o + RLEFT] * (1 - F[o + RSPD] / sp);
      else if (F[o + RIN] < ct) ct += F[o + RLEFT] * (1 - F[o + RSPD] / sp);
      if (ct < catchT) catchT = ct;
    }
    const room = Math.min(this.regionFn(c, t, from), 40);
    return 2000 + kills * 1500 + catchT * 300 + room * 12;
  }

  /**
   * Plain bubbles Clawd at cell c could fire (no bouncers, dynamite, jewels
   * or locked ones) with a fish in or next to the lane.
   */
  private fireOptions(c: number, F: Float64Array): Array<{ b: BubbleState; d: Dir; len: number }> {
    const out: Array<{ b: BubbleState; d: Dir; len: number }> = [];
    const s = this.s;
    for (let n = 0; n < 4; n++) {
      const j = NEIGHBOURS[c * 4 + n];
      if (j < 0 || !s.grid[j]) continue;
      const b = this.byId.get(s.grid[j]);
      if (!b || b.moving || b.locked || b.bounces > 0 || b.blastRadius > 0 || b.kind === 'jewel' || b.fuse >= 0) continue;
      const d = DIRS[n];
      let len = 0;
      let x = b.cell.x + d.x;
      let y = b.cell.y + d.y;
      while (x >= 0 && y >= 0 && x < W && y < H && !s.grid[y * W + x] && !this.m.resv[y * W + x]) {
        len++;
        x += d.x;
        y += d.y;
      }
      if (len > 0 && this.fishNearLane(F, b.cell.x, b.cell.y, d, len)) out.push({ b, d, len });
    }
    return out;
  }

  /** Real fish alive in `before` with every ghost of them flattened in `after`. */
  private kills(before: Float64Array, after: Float64Array): number {
    let n = 0;
    for (let q = 0; q < this.fish; q++) {
      let was = false;
      let is = false;
      for (let k = 0; k < before[CNT]; k++) if (before[k * S + ORIG] === q && before[k * S + ALIVE]) was = true;
      for (let k = 0; k < after[CNT]; k++) if (after[k * S + ORIG] === q && after[k * S + ALIVE]) is = true;
      if (was && !is) n++;
    }
    return n;
  }

  private fishNearLane(F: Float64Array, bx: number, by: number, d: Dir, len: number): boolean {
    for (let k = 0; k < F[CNT]; k++) {
      const o = k * S;
      if (!F[o + ALIVE]) continue;
      const fx = this.fishX(F, k) / CELL - 0.5 - bx;
      const fy = this.fishY(F, k) / CELL - 0.5 - by;
      const along = fx * d.x + fy * d.y;
      const across = Math.abs(fx * d.y - fy * d.x);
      if (along > 0.3 && along < len + 1.2 && across < 1.6) return true;
    }
    return false;
  }

  /** Fire b along d at time t0 from cell c, then stand still while it travels. */
  private fire(c: number, t0: number, F0: Float64Array, b: BubbleState, d: Dir, len: number): { score: number; survive: number } {
    this.nodes++;
    const F = this.bufs[MAX_DEPTH + 1];
    F.set(F0);
    const px = ((c % W) + 0.5) * CELL;
    const py = (Math.floor(c / W) + 0.5) * CELL;
    const D = this.field(c);
    const dt = 1 / 60;
    const pxPerS = BUBBLE_SPEED * CELL;
    const tEnd = (len * CELL) / pxPerS;
    let stopped = false;
    const end = t0 + tEnd + 0.05;
    for (let t = 0; t0 + t < end; t += dt) {
      for (let q = 0; q < F[CNT]; q++) this.stepFish(F, q, dt, D);
      if (!stopped) {
        const bt = Math.min(t + dt, tEnd);
        const bx = b.pos.x + d.x * pxPerS * bt;
        const by = b.pos.y + d.y * pxPerS * bt;
        const done = t + dt >= tEnd;
        for (let k = 0; k < F[CNT]; k++) {
          const o = k * S;
          if (!F[o + ALIVE]) continue;
          const rx = this.fishX(F, k) - bx;
          const ry = this.fishY(F, k) - by;
          const along = rx * d.x + ry * d.y;
          const across = Math.abs(rx * d.y - ry * d.x);
          const hit = (along >= -CRUSH_BACK && along <= CRUSH_REACH - 4 && across <= 20) || (done && Math.abs(rx) < CELL * 0.45 && Math.abs(ry) < CELL * 0.45);
          if (hit) F[o + ALIVE] = 0;
        }
        if (done) stopped = true;
      }
      if (this.touched(F, px, py)) return { score: this.deadScore(t0 + t + dt) + this.kills(F0, F) * 200, survive: t0 + t + dt };
      if (!this.cellClear(c, t0 + t, t0 + t + dt)) return { score: this.deadScore(t0 + t + dt), survive: t0 + t + dt };
    }
    // A push that flattens nothing still spends a bubble.
    const kills = this.kills(F0, F);
    return { score: this.leaf(c, -1, end, F, kills) - (kills ? 0 : 60), survive: end };
  }
}
