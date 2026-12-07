/**
 * src/sim/bot.ts — autopilot for Clawd (title-screen attract mode and
 * ?autoplay=1). Reads GameState only, returns a SimInput. Deterministic: it
 * uses its own seeded Rng, never Math.random.
 *
 * Owner: sim agent.
 * API: new Bot(seed); bot.getInput(state, dt): SimInput; bot.reset(seed?) (reseeds)
 *
 * A port of godot/scripts/bot.gd (line up shots down lanes that hold a fish,
 * keep a distance, dodge moving bubbles, mash when trapped), made sturdier so
 * the attract demo looks skilled:
 * - threat maps in SECONDS (per-fish dig-aware field ÷ that fish's speed: fish
 *   pop bubbles in their way), so a fast Whirl is respected more than a
 *   sleepy Gnasher, and a bubble door is not mistaken for a wall;
 * - predicted bubble paths (incl. bounce-backs, wind-up pushes, Spitz aim
 *   lines and trap bubbles) and blast zones (lit, chained, in-flight
 *   dynamite) are never entered or stood in;
 * - with a fish, sweep or blast near, a short look-ahead (bot-search.ts)
 *   plays the next ~1.2 s forward against modelled fish (their chase, wake-up
 *   delays, a Whirl's timed pant, ghosts down equally short routes) and vets
 *   every choice: a line that gets Clawd caught is swapped for the best
 *   surviving one (run, hold behind a lane, or fire now / after a step);
 * - an opportunity search over safe reachable cells scores shots by how many
 *   fish they would flatten (multi-squishes far above singles), egg cracks,
 *   frozen fish, power-ups and jewel-set progress, discounted by distance;
 * - shots taken right now are checked by stepping the bubble against each
 *   fish's predicted swim (down the field the fish follow), so it leads fish
 *   that are about to cross a lane and never wastes a push on one that will
 *   have left it; it holds fire (up to 2 s) when another fish is about to
 *   join the lane;
 * - patience: a lone fish that is no threat yet is left alone while another
 *   is hatching, and with two or more out it baits a lane they must queue
 *   down (multi-squishes are the show);
 * - ambush: with nothing lined up it waits behind a long lane that fish are
 *   heading for, instead of wandering into them;
 * - sealed in with no fish able to swim to it (round 8's ringed start, or a
 *   pocket left by the fish), it digs out along the cheapest bubble path
 *   towards the nearest fish or egg;
 * - decisions are made for the cell Clawd is about to arrive at, so turns
 *   happen exactly at centres (no overshoot-and-reverse jitter).
 */

import {
  BUBBLE_SPEED,
  CELL,
  CHAIN_FUSE,
  CRUSH_BACK,
  CRUSH_REACH,
  ENEMY_PARAMS,
  H,
  HATCH_GROW,
  HATCH_SHAKE,
  PLAYER_SPEED,
  TRAP_SPEED,
  W,
  WHIRL_REST_EVERY_MAX,
  WHIRL_REST_SPEED,
  WHIRL_REST_TIME,
} from './constants';
import { EscapeSearch, type SearchResult } from './bot-search';
import { dialField, NEIGHBOURS, UNREACHABLE } from './field';
import { DIRS } from './grid';
import { emptyInput, type SimInput } from './input';
import { Rng } from './rng';
import type { BubbleState, Cell, Dir, EnemyState, GameState } from './types';

const N = W * H;
const INF = Number.POSITIVE_INFINITY;
const DIR_OF_NEIGHBOUR = DIRS; // NEIGHBOURS order matches DIRS (right, left, down, up)

/** Seconds of margin Clawd keeps between himself and the nearest fish's arrival. */
const STAND_MARGIN = 0.55;
const PATH_MARGIN = 0.35;
/** Avoid cells a bubble/trap will sweep within this many seconds. */
const LANE_HORIZON = 1.25;
/** Roaming keeps the nearest fish between ROAM_NEAR and ROAM_FAR seconds away, paths ROAM_MARGIN clear. */
const ROAM_NEAR = 2.5;
const ROAM_FAR = 5;
const ROAM_MARGIN = 0.9;
/** Shots up to this many seconds away (a step or three) are simulated against predicted fish swims. */
const SIM_SHOT_HORIZON = 0.65;
/** A fish this many seconds away (or a sweep / blast) puts every choice through the look-ahead. */
const THREAT_T = 1.6;
/** Multi-squish line-up: hold fire up to LINEUP_MAX s for a fish predicted to join the lane within these leads (s). */
const LINEUP_MAX = 2.0;
const LINEUP_LEADS = [0.15, 0.3, 0.45, 0.6, 0.8, 1.0, 1.25, 1.5];
/** A lone fish at least this many seconds away may be left alone until another hatches. */
const PATIENT_REACH = 1.0;
/** Max seconds the bot waits at a bait cell for a queue, then how long before it baits again. */
const BAIT_MAX = 3.5;
const BAIT_COOLDOWN = 2.5;
/** Max seconds the bot waits in an ambush before roaming. */
const AMBUSH_MAX = 2.2;

/** A fish that is (or soon will be) dangerous: dig-aware step field from it, wake-up delay, speed (cells/s). */
interface Threat {
  steps: Int32Array;
  delay: number;
  speed: number;
  srcs: number[];
  /** Steps a poppable bubble costs this fish. */
  dig: number;
}

interface Shot {
  dir: Dir;
  value: number;
}

export class Bot {
  private rng: Rng;
  private mashT = 0;
  private waitT = 0;
  private lastCell = -1;
  private stuckT = 0;

  // Per-think scratch (allocated once).
  private walk = new Uint8Array(N);
  private resv = new Uint8Array(N);
  private reach = new Float64Array(N);
  private blast = new Float64Array(N);
  private lane = new Float64Array(N);
  private steps = new Int32Array(N);
  private prev = new Int32Array(N);
  private tmp = new Int32Array(N);
  private queue = new Int32Array(N);
  private queue2 = new Int32Array(N);
  private tmp2 = new Int32Array(N);
  private carveCost = new Int32Array(N);
  private digCost = new Int32Array(N);
  private fishCell = new Uint8Array(N);
  /** BFS steps from Clawd's decision cell (where chasing fish are heading). */
  private toMe = new Int32Array(N);
  /** Clawd's field as the fish see it (poppable bubbles cost 3). */
  private toMeW = new Int32Array(N);
  private me = 0;
  /** Seconds the shot under evaluation would be delayed (line-up look-ahead). */
  private lead = 0;
  private lineupT = 0;
  /** This decision passes up single kills (see waitingForCompany). */
  private patient = false;
  /** Seconds spent waiting at a bait cell, and when baiting is allowed again. */
  private baitT = 0;
  private baitBlockedUntil = 0;
  /** Whirl chase clocks as observed from outside: seconds chased since the last rest, and the learned period. */
  private whirlClock = new Map<number, { t: number; every: number }>();
  private carveDist = new Int32Array(N);
  private byId = new Map<number, BubbleState>();
  /** Per-threat BFS step maps (lethal or soon-lethal fish), for approach-path tests. */
  private threats: Threat[] = [];
  private stepPool: Int32Array[] = [];
  private s!: GameState;
  private search = new EscapeSearch();
  private sr: SearchResult | null = null;
  private maps = { walk: this.walk, resv: this.resv, lane: this.lane, blast: this.blast, reach: this.reach };
  /** Last decision branch (debug / tests only). */
  mode = '';

  private readonly seed: number;

  constructor(seed: number) {
    this.seed = seed;
    this.rng = new Rng(seed ^ 0x5bd1e995);
  }

  /**
   * Forget everything about the last game and reseed (from `seed`, or the
   * constructor seed), so a bot-driven game replays exactly like a fresh
   * `new Game(seed)` + `new Bot(seed)`, as Game.newGame() does for the sim.
   */
  reset(seed: number = this.seed): void {
    this.rng = new Rng(seed ^ 0x5bd1e995);
    this.whirlClock.clear();
    this.mashT = 0;
    this.waitT = 0;
    this.lastCell = -1;
    this.stuckT = 0;
    this.lineupT = 0;
    this.lead = 0;
    this.baitT = 0;
    this.baitBlockedUntil = 0;
    this.mode = '';
  }

  getInput(state: GameState, dt: number): SimInput {
    const out = emptyInput();
    const p = state.player;
    if (state.phase !== 'play') return out;
    this.watchWhirls(state, dt);
    if (p.state === 'trapped') {
      // Mash like a panicking human (~14 presses/s).
      this.mashT -= dt;
      if (this.mashT <= 0) {
        this.mashT = 0.07;
        const d = this.rng.pick(DIRS);
        out.pressed = { x: d.x, y: d.y };
        out.presses = 1;
      }
      return out;
    }
    if (p.state !== 'alive') return out;

    const arriving = p.moving && 1 - p.t <= p.speed * dt * 1.001;
    if (p.moving && !arriving) {
      this.build(state);
      // Keep going unless the cell ahead is about to be swept or blasted and
      // we can still back out. (Fish reach is left to the decision at the next
      // centre: backing away from a fish here only dithers in place.)
      const ti = p.toCell.y * W + p.toCell.x;
      const fi = p.fromCell.y * W + p.fromCell.x;
      const danger = (i: number) => this.blast[i] < 2.5 || this.lane[i] < 0.6;
      if (p.t < 0.5 && danger(ti) && !danger(fi)) {
        out.held = { x: -p.moveDir.x, y: -p.moveDir.y };
      } else {
        out.held = { x: p.moveDir.x, y: p.moveDir.y };
      }
      return out;
    }
    const at: Cell = p.moving ? p.toCell : p.cell;
    this.build(state);
    const ci = at.y * W + at.x;
    if (ci === this.lastCell) this.stuckT += dt;
    else {
      this.stuckT = 0;
      this.lastCell = ci;
    }
    const act = this.decide(at, dt);
    if (act) {
      out.held = { x: act.dir.x, y: act.dir.y };
      out.action = act.action;
    }
    return out;
  }

  // ------------------------------------------------------------------ world model

  /**
   * A Whirl must pant after chasing for a while (its period is fixed per
   * fish). Watch each one like a player would: time its chases and learn its
   * period from the first rest, so arrival estimates include the pause.
   */
  private watchWhirls(s: GameState, dt: number): void {
    if (this.whirlClock.size > 64) this.whirlClock.clear();
    for (const e of s.enemies) {
      if (e.kind !== 'whirl') continue;
      let w = this.whirlClock.get(e.id);
      if (!w) {
        w = { t: 0, every: WHIRL_REST_EVERY_MAX }; // until its first pant is seen, assume the longest chase
        this.whirlClock.set(e.id, w);
      }
      if (e.state === 'chase' && !s.hurry) w.t += dt;
      else if (e.state === 'rest') {
        if (w.t > 0.5) w.every = w.t;
        w.t = 0;
      }
    }
  }

  /**
   * At most one fish is out and another egg is already cracking (or will be
   * soon), there is bonus time to spare and no HURRY: worth waiting for company.
   */
  private waitingForCompany(): boolean {
    const s = this.s;
    if (s.hurry || s.bonusStart <= 0 || s.bonus < s.bonusStart * 0.35) return false;
    let alive = 0;
    for (const e of s.enemies) if (e.state !== 'squished' && e.state !== 'dead') alive++;
    if (alive >= 2) return true; // let them line up
    if (alive !== 1) return false;
    for (const b of s.bubbles) if (b.egg && !b.moving && (b.egg.hatching || (b.egg.hatchIn >= 0 && b.egg.hatchIn < 3))) return true;
    return false;
  }

  /** No fish (or egg) can swim to Clawd without popping a bubble first. */
  private sealedIn(): boolean {
    for (const e of this.s.enemies) {
      if (e.state === 'squished' || e.state === 'dead') continue;
      if (this.toMe[this.enemyCell(e)] < UNREACHABLE) return false;
    }
    for (const b of this.s.bubbles) {
      if (!b.egg || b.moving) continue;
      for (let n = 0; n < 4; n++) {
        const j = NEIGHBOURS[(b.cell.y * W + b.cell.x) * 4 + n];
        if (j >= 0 && this.toMe[j] < UNREACHABLE) return false;
      }
    }
    return true;
  }

  /** Seconds until a chasing Whirl's next pant, as timed by watching it (INF if unknown). */
  private whirlRestIn(e: EnemyState): number {
    const wc = this.whirlClock.get(e.id);
    return wc ? Math.max(0, wc.every - wc.t) + 0.1 : INF;
  }

  private build(s: GameState): void {
    this.s = s;
    this.byId.clear();
    for (const b of s.bubbles) this.byId.set(b.id, b);
    for (let i = 0; i < N; i++) {
      this.walk[i] = s.grid[i] ? 0 : 1;
      this.resv[i] = 0;
    }
    for (const b of s.bubbles) {
      if (!b.moving) continue;
      this.resv[b.cell.y * W + b.cell.x] = 1;
      const nx = b.cell.x + b.dir.x;
      const ny = b.cell.y + b.dir.y;
      if (nx >= 0 && ny >= 0 && nx < W && ny < H) this.resv[ny * W + nx] = 1;
    }
    this.buildReach(s);
    this.buildBlast(s);
    this.buildLanes(s);
    const p = s.player;
    const at = p.moving ? (p.t >= 0.5 ? p.toCell : p.fromCell) : p.cell;
    this.me = at.y * W + at.x;
    this.bfs([this.me], this.toMe, this.me);
    // What the fish actually follow: the sim's field, where a poppable bubble costs 3.
    for (let i = 0; i < N; i++) this.digCost[i] = this.fishCell[i] === 1 ? 1 : this.fishCell[i] === 2 ? 3 : 0;
    dialField(this.toMeW, this.me, this.digCost);
  }

  /** Seconds until any dangerous fish could be at each cell (per-fish dig-aware field ÷ speed). */
  private buildReach(s: GameState): void {
    this.reach.fill(INF);
    this.threats.length = 0;
    // 1 open water · 2 a bubble a fish may pop (as enemyMayTouch) · 0 no way through.
    for (let i = 0; i < N; i++) {
      const id = s.grid[i];
      if (!id) {
        this.fishCell[i] = 1;
        continue;
      }
      const b = this.byId.get(id);
      this.fishCell[i] = b && b.kind !== 'jewel' && b.kind !== 'egg' && b.fuse < 0 ? 2 : 0;
    }
    const hurryMul = s.hurry ? 1 : 0;
    for (const e of s.enemies) {
      if (e.state === 'squished' || e.state === 'dead') continue;
      const pr = ENEMY_PARAMS[e.kind];
      let speed = (hurryMul ? pr.hurry : Math.max(pr.speed, pr.far)) * s.speedMult;
      let delay = 0;
      switch (e.state) {
        case 'captured':
        case 'trapped':
        case 'stunned':
          delay = e.stateLeft + 0.3;
          break;
        case 'hatching':
          delay = Math.max(0, HATCH_GROW - e.stateT);
          break;
        case 'windup':
        case 'charge':
          delay = e.stateLeft;
          break;
        case 'rest':
          // Panting is short: it crawls for stateLeft, then it is back at full speed.
          delay = e.stateLeft * (1 - WHIRL_REST_SPEED / speed);
          break;
        default:
          break;
      }
      const from = e.moving && e.t >= 0.5 ? e.toCell : e.moving ? e.fromCell : e.cell;
      const srcs = [from.y * W + from.x];
      if (e.moving) srcs.push(e.toCell.y * W + e.toCell.x);
      const k = this.threats.length;
      if (!this.stepPool[k]) this.stepPool[k] = new Int32Array(N);
      const steps = this.stepPool[k];
      // Fish pop bubbles in their way: a poppable bubble costs its wind-up in steps.
      const digSteps = Math.min(14, 1 + Math.round((pr.popWind + 0.25) * speed));
      for (let i = 0; i < N; i++) this.digCost[i] = this.fishCell[i] === 1 ? 1 : this.fishCell[i] === 2 ? digSteps : 0;
      dialField(steps, srcs[0], this.digCost);
      if (srcs.length > 1) {
        dialField(this.tmp, srcs[1], this.digCost);
        for (let i = 0; i < N; i++) if (this.tmp[i] < steps[i]) steps[i] = this.tmp[i];
      }
      // Fish faster than Clawd close any gap: count their time as a bit shorter.
      const eff = speed > PLAYER_SPEED ? speed * 1.15 : speed;
      // A chasing Whirl's next pant (it crawls for WHIRL_REST_TIME).
      let restIn = INF;
      let restCost = 0;
      const wc = e.kind === 'whirl' && e.state === 'chase' && !s.hurry ? this.whirlClock.get(e.id) : undefined;
      if (wc) {
        restIn = Math.max(0, wc.every - wc.t);
        restCost = WHIRL_REST_TIME * (1 - (WHIRL_REST_SPEED * s.speedMult) / speed);
      }
      for (let i = 0; i < N; i++) {
        if (steps[i] >= UNREACHABLE) continue;
        let t = delay + steps[i] / eff;
        if (t > restIn) t += restCost;
        if (t < this.reach[i]) this.reach[i] = t;
      }
      if (delay < 3) this.threats.push({ steps, delay, speed: eff, srcs, dig: digSteps });
    }
    // Eggs about to hatch.
    for (const b of s.bubbles) {
      if (!b.egg || b.moving) continue;
      let delay = INF;
      if (b.egg.hatching) delay = (1 - b.egg.progress) / 0.25 * HATCH_SHAKE + 0.35;
      else if (b.egg.hatchIn >= 0) delay = b.egg.hatchIn + HATCH_SHAKE + 0.35;
      if (delay === INF) continue;
      const kind = b.egg.type;
      const speed = (s.hurry ? ENEMY_PARAMS[kind].hurry : ENEMY_PARAMS[kind].speed) * 0.8 * s.speedMult;
      const ci = b.cell.y * W + b.cell.x;
      this.bfs([ci], this.tmp, ci);
      for (let i = 0; i < N; i++) {
        if (this.tmp[i] >= UNREACHABLE) continue;
        const t = delay + this.tmp[i] / speed;
        if (t < this.reach[i]) this.reach[i] = t;
      }
    }
  }

  /** Unit BFS over walkable cells; `through` is an extra passable cell (an egg's own cell). */
  private bfs(sources: number[], out: Int32Array, through = -1, queue: Int32Array = this.queue): void {
    out.fill(UNREACHABLE);
    let head = 0;
    let tail = 0;
    for (const s of sources) {
      if (s < 0 || s >= N || out[s] === 0) continue;
      out[s] = 0;
      queue[tail++] = s;
    }
    while (head < tail) {
      const i = queue[head++];
      const d = out[i] + 1;
      for (let n = 0; n < 4; n++) {
        const j = NEIGHBOURS[i * 4 + n];
        if (j < 0 || (!this.walk[j] && j !== through) || out[j] <= d) continue;
        out[j] = d;
        queue[tail++] = j;
      }
    }
  }

  private blocked(x: number, y: number, self: BubbleState | null): boolean {
    if (x < 0 || y < 0 || x >= W || y >= H) return true;
    const id = this.s.grid[y * W + x];
    return id !== 0 && (!self || id !== self.id);
  }

  /** Seconds until each cell is blasted (lit / chained / in-flight dynamite). */
  private buildBlast(s: GameState): void {
    this.blast.fill(INF);
    const dyn: Array<{ r: number; x: number; y: number; t: number; moving: boolean }> = [];
    for (const b of s.bubbles) {
      if (b.blastRadius === 0) continue;
      if (b.moving) {
        let x = b.cell.x;
        let y = b.cell.y;
        let n = 0;
        while (!this.blocked(x + b.dir.x, y + b.dir.y, b) && n < 30) {
          x += b.dir.x;
          y += b.dir.y;
          n++;
        }
        dyn.push({ r: b.blastRadius, x, y, t: (n + 1 - b.t) / BUBBLE_SPEED, moving: true });
      } else {
        dyn.push({ r: b.blastRadius, x: b.cell.x, y: b.cell.y, t: b.fuse >= 0 ? b.fuse : INF, moving: false });
      }
    }
    if (!dyn.some((d) => d.t < INF)) return;
    for (let pass = 0; pass < dyn.length; pass++) {
      let changed = false;
      for (const a of dyn) {
        if (a.t === INF) continue;
        for (const o of dyn) {
          if (o === a || o.moving) continue;
          if (Math.max(Math.abs(o.x - a.x), Math.abs(o.y - a.y)) <= a.r && a.t + CHAIN_FUSE < o.t) {
            o.t = a.t + CHAIN_FUSE;
            changed = true;
          }
        }
      }
      if (!changed) break;
    }
    for (const a of dyn) {
      if (a.t === INF) continue;
      for (let y = a.y - a.r; y <= a.y + a.r; y++)
        for (let x = a.x - a.r; x <= a.x + a.r; x++) {
          if (x < 0 || y < 0 || x >= W || y >= H) continue;
          const i = y * W + x;
          if (a.t < this.blast[i]) this.blast[i] = a.t;
        }
    }
  }

  /** Mark a straight sweep (with bounce-backs) starting at (x,y) heading d, from time t0. */
  private sweep(x: number, y: number, d: Dir, t0: number, speed: number, bounces: number, self: BubbleState | null): void {
    let t = t0;
    let dx = d.x;
    let dy = d.y;
    let guard = 0;
    for (;;) {
      while (!this.blocked(x + dx, y + dy, self) && guard++ < 60) {
        x += dx;
        y += dy;
        t += 1 / speed;
        const i = y * W + x;
        if (t < this.lane[i]) this.lane[i] = t;
      }
      if (bounces <= 0 || guard >= 60) return;
      bounces--;
      dx = -dx;
      dy = -dy;
    }
  }

  /** Seconds until a moving bubble / pending push / trap bubble sweeps each cell. */
  private buildLanes(s: GameState): void {
    this.lane.fill(INF);
    for (const b of s.bubbles) {
      if (!b.moving) continue;
      const i = b.cell.y * W + b.cell.x;
      this.lane[i] = 0;
      this.sweep(b.cell.x, b.cell.y, b.dir, -b.t / BUBBLE_SPEED, BUBBLE_SPEED, b.bounces, b);
    }
    for (const e of s.enemies) {
      if (e.state === 'windup' && e.windup?.push) {
        const b = this.byId.get(e.windup.bubbleId);
        if (b && !b.moving) this.sweep(b.cell.x, b.cell.y, e.windup.dir, e.stateLeft, BUBBLE_SPEED, b.bounces, b);
      } else if (e.state === 'charge' && e.aim) {
        this.sweep(e.cell.x, e.cell.y, e.aim.dir, e.stateLeft, TRAP_SPEED, 0, null);
      }
    }
    for (const pj of s.projectiles) {
      const cx = Math.floor(pj.pos.x / CELL);
      const cy = Math.floor(pj.pos.y / CELL);
      if (cx < 0 || cy < 0 || cx >= W || cy >= H) continue;
      const i = cy * W + cx;
      this.lane[i] = 0;
      this.sweep(cx, cy, pj.dir, 0, TRAP_SPEED, 0, null);
    }
  }

  // ------------------------------------------------------------------ decisions

  private cellSafe(i: number, arrive: number, margin: number): boolean {
    if (!this.walk[i]) return false;
    if (this.blast[i] < INF && this.blast[i] > arrive - 0.2) return false;
    if (this.lane[i] < LANE_HORIZON + arrive && this.lane[i] > arrive - 0.35) return false;
    if (this.resv[i]) return false;
    return this.reach[i] - arrive > margin;
  }

  /**
   * With a fish, sweep or blast near, every choice is checked against the
   * look-ahead: an opportunity whose line gets Clawd caught is swapped for
   * the best surviving line (run, hold behind a lane, or fire).
   */
  private decide(at: Cell, dt: number): { dir: Dir; action: boolean } | null {
    const ci = at.y * W + at.x;
    const threatened = this.reach[ci] < THREAT_T || this.blast[ci] < INF || this.lane[ci] < LANE_HORIZON + 0.5;
    this.sr = threatened ? this.runSearch(ci) : null;
    const act = this.choose(at, dt);
    const sr = this.sr;
    if (!sr || this.mode === 'flee' || this.mode === 'fight' || this.mode === 'hold' || this.mode === 'bust') return act;
    const k = act ? DIRS.indexOf(act.dir) : -1;
    const sc = !act ? this.search.waitScore : act.action ? (this.search.fireScore[k] > -INF ? this.search.fireScore[k] : this.search.waitScore) : this.search.moveScore[k];
    if (sc > 0 || sr.score <= sc) return act;
    return this.fromSearch(at);
  }

  private runSearch(ci: number): SearchResult {
    const r = this.search.run(
      this.s,
      this.maps,
      this.byId,
      ci,
      (e) => this.whirlRestIn(e),
      (j, t, from) => this.region(j, t, from),
    );
    return r;
  }

  /** Act on the look-ahead's best line. */
  private fromSearch(at: Cell): { dir: Dir; action: boolean } | null {
    const r = this.sr ?? (this.sr = this.runSearch(at.y * W + at.x));
    this.waitT = 0;
    this.lineupT = 0;
    if (r.kind === 'fire' && r.dir) {
      this.mode = 'fight';
      return { dir: r.dir, action: true };
    }
    if (r.survive < 0.35) {
      // Every line is caught at once: break out through a bubble if one blocks the way.
      const bust = this.bustOut(at);
      if (bust) {
        this.mode = 'bust';
        return { dir: bust, action: true };
      }
    }
    if (r.kind === 'move' && r.dir) {
      this.mode = 'flee';
      return { dir: r.dir, action: false };
    }
    this.mode = 'hold';
    return null;
  }

  private choose(at: Cell, dt: number): { dir: Dir; action: boolean } | null {
    const s = this.s;
    const ci = at.y * W + at.x;
    const hereSafe = this.blast[ci] === INF && this.lane[ci] >= LANE_HORIZON && this.reach[ci] > STAND_MARGIN;

    // 1. A good shot right now (even if a fish is close: that fish is probably in the lane).
    const shots = this.shotsFrom(at, 0);
    let best: Shot | null = null;
    for (const sh of shots) if (!best || sh.value > best.value) best = sh;
    // Patience: a lone fish that is no threat yet can wait for the next one to
    // hatch and join it (multi-squishes are the show, and score far more).
    this.patient = hereSafe && this.reach[ci] > PATIENT_REACH && this.waitingForCompany();
    if (best && best.value >= (hereSafe ? (this.patient ? 1.6 : 0.9) : 0.5)) {
      // Line up a multi-squish: if another fish is about to join this lane
      // (or a better lane), hold fire for a moment while it is safe to.
      if (hereSafe && this.lineupT < LINEUP_MAX) {
        for (const lead of LINEUP_LEADS) {
          if (this.reach[ci] < lead + STAND_MARGIN || this.lane[ci] < lead + LANE_HORIZON) break;
          this.lead = lead;
          let later = 0;
          for (const sh of this.shotsFrom(at, 0)) later = Math.max(later, sh.value);
          this.lead = 0;
          if (later >= best.value + 0.9) {
            this.lineupT += dt;
            this.mode = 'lineup';
            return null;
          }
        }
      }
      this.lineupT = 0;
      this.waitT = 0;
      this.mode = 'shoot';
      return { dir: best.dir, action: true };
    }
    this.lineupT = 0;

    // 2. In danger: play the next second forward (fish chasing, Whirl pants,
    // sweeps, blasts) and take the line that survives and kills best: run,
    // stand behind a lane, or fire now / after a step or two.
    if (!hereSafe || this.blast[ci] < INF) return this.fromSearch(at);

    // 3. Opportunity search over safe reachable cells.
    const plan = this.planRoute(at);
    this.mode = 'plan';
    if (plan) {
      if (plan.steps === 0 && plan.bait) {
        // Wait here for the queue (the shot check above fires when it lines up).
        this.mode = 'bait';
        this.baitT += dt;
        if (this.baitT > BAIT_MAX) {
          this.baitT = 0;
          this.baitBlockedUntil = s.time + BAIT_COOLDOWN;
        }
        return null;
      }
      if (plan.steps === 0) {
        this.waitT = 0;
        return { dir: plan.dir, action: plan.action };
      }
      // Waiting in an ambush beats walking off for a weak, distant chance.
      if (!(plan.value < 0.5 && this.ambushHere(at) && this.waitT < AMBUSH_MAX)) {
        this.waitT = 0;
        return { dir: plan.dir, action: false };
      }
    }

    // 4. Sealed in (no fish can reach us and nothing to do here): dig out towards them.
    if (this.sealedIn() && (!plan || plan.value < 0.5)) {
      const dig = this.carve(at);
      if (dig) {
        this.mode = 'carve';
        this.waitT = 0;
        return dig;
      }
    }

    // 5. Ambush: stay behind a long lane while fish approach (longer when
    // several are funnelled into it: that is a multi-squish lining up).
    if (this.ambushHere(at) && this.waitT < (this.funnel(ci) >= 2 ? AMBUSH_MAX * 1.8 : AMBUSH_MAX)) {
      this.mode = 'ambush';
      this.waitT += dt;
      return null;
    }
    this.waitT = 0;
    this.mode = 'roam';

    // 6. Roam towards a fresh ambush spot, carving a little.
    const roam = this.roam(at);
    if (roam) return roam;
    return null;
  }

  /** Can bubble b be launched in direction d right now? */
  private canPush(b: BubbleState, d: Dir): boolean {
    if (b.moving || b.locked) return false;
    const nx = b.cell.x + d.x;
    const ny = b.cell.y + d.y;
    if (nx < 0 || ny < 0 || nx >= W || ny >= H) return false;
    const i = ny * W + nx;
    return !this.s.grid[i] && !this.resv[i];
  }

  private laneCells(b: BubbleState, d: Dir): number[] {
    const out: number[] = [];
    let x = b.cell.x + d.x;
    let y = b.cell.y + d.y;
    while (x >= 0 && y >= 0 && x < W && y < H && !this.s.grid[y * W + x] && !this.resv[y * W + x]) {
      out.push(y * W + x);
      x += d.x;
      y += d.y;
    }
    return out;
  }

  /** How many fish a shot would flatten (weighted), and whether it is safe for the shooter. */
  private shotValue(b: BubbleState, d: Dir, shooter: Cell, delay: number): number {
    const s = this.s;
    if (!this.canPush(b, d)) return 0;
    if (b.kind === 'jewel' && s.jewels.total > 0 && !s.hurry) return this.jewelShotValue(b, d) * 0.5;
    const lane = this.laneCells(b, d);
    const L = lane.length;
    if (L === 0) return 0;
    // Bouncers come straight back down the lane at the shooter.
    if (b.bounces > 0 && L < 4) return 0;
    let value = 0;
    const inLane = new Set(lane);
    for (const e of s.enemies) {
      if (e.state === 'squished' || e.state === 'dead') continue;
      if (delay <= SIM_SHOT_HORIZON) {
        // Shooting now or after a step or two: simulate the bubble against the fish's predicted swim.
        const lead = this.lead;
        this.lead += delay;
        const hit = this.wouldCrush(b, d, L, e);
        this.lead = lead;
        if (hit) value += e.state === 'captured' || e.state === 'trapped' || e.state === 'stunned' ? 1.1 : 1;
        continue;
      }
      const hi = this.enemyCell(e);
      const ti = e.moving ? e.toCell.y * W + e.toCell.x : hi;
      if (!inLane.has(hi) && !inLane.has(ti)) continue;
      const k = lane.indexOf(inLane.has(hi) ? hi : ti);
      const arrive = (k + 1) / BUBBLE_SPEED + delay;
      let w = 1;
      if (e.moving) {
        // Swimming across the lane may get out of the way; along it is doomed.
        const alongAxis = (e.moveDir.x !== 0 && d.x !== 0) || (e.moveDir.y !== 0 && d.y !== 0);
        if (!alongAxis) w = inLane.has(ti) ? 0.8 : 0.45;
      }
      if (e.state === 'captured' || e.state === 'trapped' || e.state === 'stunned') w = e.stateLeft > arrive ? 1.1 : 0.6;
      if (delay > 0 && e.state !== 'captured' && e.state !== 'trapped' && e.state !== 'stunned') w *= Math.max(0.25, 1 - delay * 0.35);
      value += w;
    }
    if (b.blastRadius > 0) {
      const ex = b.cell.x + d.x * L;
      const ey = b.cell.y + d.y * L;
      const r = b.blastRadius;
      // The shooter must be clear of the impact blast.
      if (Math.max(Math.abs(shooter.x - ex), Math.abs(shooter.y - ey)) <= r + 1) return 0;
      for (const e of s.enemies) {
        if (e.state === 'squished' || e.state === 'dead') continue;
        const c = this.enemyCellXY(e);
        if (Math.max(Math.abs(c.x - ex), Math.abs(c.y - ey)) <= r && !inLane.has(c.y * W + c.x)) value += 0.7;
      }
      for (const o of s.bubbles) {
        if (o.egg && Math.max(Math.abs(o.cell.x - ex), Math.abs(o.cell.y - ey)) <= r) value += 0.4;
      }
    }
    if (b.kind === 'egg' && value > 0) value -= 0.2; // rather crack it
    // A multi-squish is worth far more than two singles (it is the show).
    return value >= 3 ? value * 2.2 : value >= 2 ? value * 1.8 : value;
  }

  /**
   * Predicted fish centre `tau` seconds from now: it finishes its current
   * step, then (if chasing) keeps heading down Clawd's BFS gradient, or
   * straight on while wandering. Frozen / busy fish stay put.
   */
  private fishPath(e: EnemyState): { pts: number[]; speed: number; hold: number } {
    const pts: number[] = [e.pos.x, e.pos.y];
    let hold = 0;
    switch (e.state) {
      case 'captured':
      case 'trapped':
      case 'stunned':
      case 'windup':
      case 'charge':
        hold = e.stateLeft;
        return { pts, speed: 0, hold };
      case 'hatching':
        return { pts, speed: 0, hold: 9 };
      default:
        break;
    }
    const speed = Math.max(e.speed, 0.5);
    let cx: number;
    let cy: number;
    let px = -1;
    if (e.moving) {
      cx = e.toCell.x;
      cy = e.toCell.y;
      px = e.fromCell.y * W + e.fromCell.x;
      pts.push((cx + 0.5) * CELL, (cy + 0.5) * CELL);
    } else {
      cx = e.cell.x;
      cy = e.cell.y;
    }
    for (let k = 0; k < 6; k++) {
      const i = cy * W + cx;
      let nxt = -1;
      if (e.state === 'wander' && e.moving) {
        const nx = cx + e.moveDir.x;
        const ny = cy + e.moveDir.y;
        if (nx >= 0 && ny >= 0 && nx < W && ny < H && this.walk[ny * W + nx]) nxt = ny * W + nx;
      } else {
        let bd = this.toMeW[i];
        for (let n = 0; n < 4; n++) {
          const j = NEIGHBOURS[i * 4 + n];
          if (j < 0 || !this.fishCell[j] || j === px) continue;
          if (this.toMeW[j] < bd) {
            bd = this.toMeW[j];
            nxt = j;
          }
        }
      }
      if (nxt < 0 || !this.walk[nxt]) break; // a bubble in the way: it stops there to pop it
      px = i;
      cx = nxt % W;
      cy = (nxt - cx) / W;
      pts.push((cx + 0.5) * CELL, (cy + 0.5) * CELL);
    }
    return { pts, speed, hold };
  }

  /** Would launching b along d (L free cells) flatten fish e? Steps the bubble at 120 Hz. */
  private wouldCrush(b: BubbleState, d: Dir, L: number, e: EnemyState): boolean {
    const { pts, speed, hold } = this.fishPath(e);
    const pxPerS = BUBBLE_SPEED * CELL;
    const travel = L * CELL;
    const tEnd = travel / pxPerS;
    const stopX = b.pos.x + d.x * travel;
    const stopY = b.pos.y + d.y * travel;
    const half = 20; // a little tighter than CRUSH_HALF_WIDTH for margin
    for (let tau = 1 / 120; ; tau += 1 / 120) {
      const done = tau >= tEnd;
      const bt = done ? tEnd : tau;
      const bx = b.pos.x + d.x * pxPerS * bt;
      const by = b.pos.y + d.y * pxPerS * bt;
      // Fish position one step later (input latency).
      let dist = Math.max(0, tau + 1 / 120 + this.lead - hold) * speed * CELL;
      let fx = pts[0];
      let fy = pts[1];
      for (let k = 2; k < pts.length && dist > 0; k += 2) {
        const sx = pts[k] - fx;
        const sy = pts[k + 1] - fy;
        const seg = Math.abs(sx) + Math.abs(sy);
        if (seg <= dist) {
          fx = pts[k];
          fy = pts[k + 1];
          dist -= seg;
        } else {
          fx += (sx / seg) * dist;
          fy += (sy / seg) * dist;
          dist = 0;
        }
      }
      const rx = fx - bx;
      const ry = fy - by;
      const along = rx * d.x + ry * d.y;
      const across = Math.abs(rx * d.y - ry * d.x);
      if (along >= -CRUSH_BACK && along <= CRUSH_REACH - 4 && across <= half) return true;
      if (done) {
        // Final crush: anything in the stop cell.
        return Math.abs(fx - stopX) < CELL * 0.45 && Math.abs(fy - stopY) < CELL * 0.45;
      }
    }
  }

  private enemyCell(e: EnemyState): number {
    const c = this.enemyCellXY(e);
    return c.y * W + c.x;
  }

  private enemyCellXY(e: EnemyState): Cell {
    if (e.moving) return e.t >= 0.5 ? e.toCell : e.fromCell;
    return e.cell;
  }

  /** Every shot available from a cell (adjacent pushable bubbles). */
  private shotsFrom(c: Cell, delay: number): Shot[] {
    const out: Shot[] = [];
    for (const d of DIRS) {
      const x = c.x + d.x;
      const y = c.y + d.y;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const id = this.s.grid[y * W + x];
      if (!id) continue;
      const b = this.byId.get(id);
      if (!b) continue;
      const v = this.shotValue(b, d, c, delay);
      if (v > 0) out.push({ dir: d, value: v });
    }
    return out;
  }

  /** Jewel pushes that join the set (whole set → big value). */
  private jewelShotValue(b: BubbleState, d: Dir): number {
    const s = this.s;
    const lane = this.laneCells(b, d);
    if (!lane.length) return 0;
    const stop = lane[lane.length - 1];
    const sx = stop % W;
    const sy = (stop - sx) / W;
    const jewels = s.bubbles.filter((j) => j.kind === 'jewel' && !j.moving && j.id !== b.id);
    const cells = new Set(jewels.map((j) => j.cell.y * W + j.cell.x));
    // Would it touch another jewel?
    let touches = 0;
    for (const dd of DIRS) if (cells.has((sy + dd.y) * W + (sx + dd.x)) && sx + dd.x >= 0 && sx + dd.x < W) touches++;
    if (!touches) return 0;
    // Connected group size after the move.
    cells.add(stop);
    const seen = new Set<number>([stop]);
    const q = [stop];
    while (q.length) {
      const i = q.pop()!;
      for (let n = 0; n < 4; n++) {
        const j = NEIGHBOURS[i * 4 + n];
        if (j >= 0 && cells.has(j) && !seen.has(j)) {
          seen.add(j);
          q.push(j);
        }
      }
    }
    const total = jewels.length + 1;
    if (seen.size >= total && total >= s.jewels.total) return 4;
    // Was it already touching before? Then moving it is pointless.
    let before = 0;
    for (const dd of DIRS) {
      const x = b.cell.x + dd.x;
      const y = b.cell.y + dd.y;
      if (x >= 0 && y >= 0 && x < W && y < H && cells.has(y * W + x) && y * W + x !== stop) before++;
    }
    return before ? 0 : 0.6 + 0.3 * (seen.size - 2);
  }

  /** BFS to the best opportunity among safe reachable cells. */
  private planRoute(start: Cell): { dir: Dir; action: boolean; steps: number; value: number; bait: boolean } | null {
    const s = this.s;
    const si = start.y * W + start.x;
    this.steps.fill(UNREACHABLE);
    this.prev.fill(-1);
    this.steps[si] = 0;
    let head = 0;
    let tail = 0;
    this.queue[tail++] = si;
    let bestScore = 0;
    let bestCell = -1;
    let bestDir: Dir = DIRS[0];
    let bestAction = false;
    let bestValue = 0;
    let baitScore = 0;
    let baitCell = -1;
    const baiting = this.s.time >= this.baitBlockedUntil;
    const frozenAt = new Map<number, number>();
    for (const e of s.enemies) {
      if (e.state === 'captured' || e.state === 'trapped' || e.state === 'stunned') frozenAt.set(e.cell.y * W + e.cell.x, e.stateLeft);
    }
    const airAt = new Map<number, number>();
    for (const a of s.airs) {
      const ax = Math.floor(a.pos.x / CELL);
      for (let k = 0; k < 3; k++) {
        const ay = Math.floor((a.pos.y - k * 50) / CELL);
        if (ax >= 0 && ay >= 0 && ax < W && ay < H) airAt.set(ay * W + ax, a.prize === 'points' ? 0.5 : 0.8);
      }
    }
    while (head < tail) {
      const i = this.queue[head++];
      const st = this.steps[i];
      const arrive = st / PLAYER_SPEED;
      const c = { x: i % W, y: Math.floor(i / W) };
      const disc = 1 / (1 + 0.22 * st);
      // Shots from here (a patient bot passes up singles).
      for (const sh of this.shotsFrom(c, arrive)) {
        const sc = sh.value * disc * (this.patient && sh.value < 1.6 ? 0.25 : 1);
        if (sc > bestScore) {
          bestScore = sc;
          bestCell = i;
          bestDir = sh.dir;
          bestAction = true;
          bestValue = sh.value;
        }
      }
      // Bait: a cell whose firing lane two or more fish must come down.
      if (baiting && this.reach[i] - arrive > STAND_MARGIN + 0.6) {
        const f = this.funnel(i);
        if (f >= 2) {
          const v = (1.4 + 0.5 * (f - 2)) * disc;
          if (v > baitScore) {
            baitScore = v;
            baitCell = i;
          }
        }
      }
      // Eggs to crack / dynamite near fish.
      for (const d of DIRS) {
        const x = c.x + d.x;
        const y = c.y + d.y;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const b = this.byId.get(s.grid[y * W + x]);
        if (!b) continue;
        if (b.egg && !this.canPush(b, d)) {
          const v = (b.egg.hatchIn >= 0 || b.egg.hatching ? 0.85 : 0.6) * disc * (this.patient ? 0.4 : 1);
          if (v > bestScore) {
            bestScore = v;
            bestCell = i;
            bestDir = d;
            bestAction = true;
            bestValue = v / disc;
          }
        }
      }
      if (st > 0) {
        const fl = frozenAt.get(i);
        if (fl !== undefined && fl > arrive + 0.3) {
          // Several frozen fish are a multi-squish to set up, not snacks to swim over.
          const v = (frozenAt.size >= 2 ? 0.2 : 0.55) * disc;
          if (v > bestScore) {
            bestScore = v;
            bestCell = i;
            bestAction = false;
            bestValue = 0.55;
          }
        }
        const av = airAt.get(i);
        if (av !== undefined) {
          const v = av * disc;
          if (v > bestScore) {
            bestScore = v;
            bestCell = i;
            bestAction = false;
            bestValue = av;
          }
        }
      }
      if (st >= 14) continue;
      for (let n = 0; n < 4; n++) {
        const j = NEIGHBOURS[i * 4 + n];
        if (j < 0 || this.steps[j] !== UNREACHABLE) continue;
        if (!this.cellSafe(j, (st + 1) / PLAYER_SPEED, PATH_MARGIN)) continue;
        this.steps[j] = st + 1;
        this.prev[j] = i;
        this.queue[tail++] = j;
      }
    }
    let bait = false;
    if (baitCell >= 0 && baitScore > bestScore) {
      bait = true;
      bestCell = baitCell;
      bestValue = baitScore;
      bestAction = false;
    }
    if (bestCell < 0) return null;
    if (bestCell === si) return { dir: bestDir, action: bestAction, steps: 0, value: bestValue, bait };
    // Walk back to the first step.
    let k = bestCell;
    while (this.prev[k] !== si && this.prev[k] >= 0) k = this.prev[k];
    return { dir: this.dirTo(si, k), action: false, steps: this.steps[bestCell], value: bestValue, bait };
  }

  private dirTo(from: number, to: number): Dir {
    for (let n = 0; n < 4; n++) if (NEIGHBOURS[from * 4 + n] === to) return DIR_OF_NEIGHBOUR[n];
    return DIRS[0];
  }

  /** Open neighbours of a cell (dead ends have 1). */
  private degree(i: number): number {
    let n = 0;
    for (let k = 0; k < 4; k++) {
      const j = NEIGHBOURS[i * 4 + k];
      if (j >= 0 && this.walk[j]) n++;
    }
    return n;
  }

  /**
   * 0..1: Clawd at cell i could fire down a lane that the most threatening
   * fish must cross on its way to him (keep a bubble between you and it).
   */
  private defensible(i: number): number {
    if (!this.threats.length) return 0;
    const c = { x: i % W, y: Math.floor(i / W) };
    const lanes: number[][] = [];
    for (const d of DIRS) {
      const x = c.x + d.x;
      const y = c.y + d.y;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const b = this.byId.get(this.s.grid[y * W + x]);
      if (!b || b.kind === 'jewel' || b.locked || !this.canPush(b, d)) continue;
      const lane = this.laneCells(b, d);
      if (lane.length < 2 || (b.bounces > 0 && lane.length < 4)) continue;
      if (b.blastRadius > 0 && lane.length < b.blastRadius + 1) continue;
      lanes.push(lane);
    }
    if (!lanes.length) return 0;
    // Most threatening fish = the one that gets here first.
    let th = this.threats[0];
    let bt = INF;
    for (const t of this.threats) {
      const v = t.steps[i] >= UNREACHABLE ? INF : t.delay + t.steps[i] / t.speed;
      if (v < bt) {
        bt = v;
        th = t;
      }
    }
    if (bt === INF) return 0.5;
    // Walk its shortest path back from i towards the fish.
    let k = i;
    for (let guard = 0; guard < 40 && th.steps[k] > 0; guard++) {
      const nxt = this.towardFish(th, k);
      if (nxt < 0) break;
      k = nxt;
      for (const lane of lanes) if (lane.includes(k)) return 1;
    }
    return 0;
  }

  /**
   * How many fish would come to Clawd at cell i down one of his firing lanes
   * (each one's shortest route crosses a lane of 3+ cells). Two or more
   * funnelled into the same lane is a multi-squish waiting to happen: fish
   * chase down Clawd's gradient, so they queue along it.
   */
  private funnel(i: number): number {
    if (this.threats.length < 1) return 0;
    const lanes = this.firingLanes(i).filter((l) => l.length >= 3);
    if (!lanes.length) return 0;
    const perLane = new Array<number>(lanes.length).fill(0);
    for (const th of this.threats) {
      if (th.steps[i] >= UNREACHABLE || th.delay + th.steps[i] / th.speed > 6) continue;
      let k = i;
      let hit = -1;
      for (let guard = 0; guard < 40 && th.steps[k] > 0 && hit < 0; guard++) {
        const nxt = this.towardFish(th, k);
        if (nxt < 0) break;
        k = nxt;
        for (let l = 0; l < lanes.length && hit < 0; l++) if (lanes[l].includes(k)) hit = l;
      }
      if (hit >= 0) perLane[hit]++;
    }
    return Math.max(...perLane);
  }

  /** Next cell from k along the fish's (dig-aware) shortest route towards it, or -1. */
  private towardFish(th: Threat, k: number): number {
    const ck = this.fishCell[k] === 1 ? 1 : th.dig;
    for (let n = 0; n < 4; n++) {
      const j = NEIGHBOURS[k * 4 + n];
      if (j >= 0 && th.steps[j] < UNREACHABLE && th.steps[j] + ck === th.steps[k]) return j;
    }
    return -1;
  }

  /** Lanes Clawd at cell i could fire down right now (cells beyond each adjacent pushable bubble). */
  private firingLanes(i: number): number[][] {
    const c = { x: i % W, y: Math.floor(i / W) };
    const lanes: number[][] = [];
    for (const d of DIRS) {
      const x = c.x + d.x;
      const y = c.y + d.y;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const b = this.byId.get(this.s.grid[y * W + x]);
      if (!b || b.kind === 'jewel' || b.locked || b.fuse >= 0 || !this.canPush(b, d)) continue;
      const lane = this.laneCells(b, d);
      if (lane.length < 1 || (b.bounces > 0 && lane.length < 4)) continue;
      if (b.blastRadius > 0 && lane.length < b.blastRadius + 2) continue;
      lanes.push(lane);
    }
    return lanes;
  }

  /** Cells Clawd can reach from j (starting at time t0) safely before any fish; capped. */
  private region(j: number, t0: number, from: number): number {
    const out = this.tmp2;
    out.fill(UNREACHABLE);
    const q = this.queue2;
    let head = 0;
    let tail = 0;
    out[j] = 0;
    if (from >= 0) out[from] = 0; // never count going back through where we stand
    q[tail++] = j;
    let count = 0;
    while (head < tail && count < 60) {
      const i = q[head++];
      const t = t0 + out[i] / PLAYER_SPEED;
      if (this.reach[i] - t < 0.2) continue;
      count++;
      for (let n = 0; n < 4; n++) {
        const k = NEIGHBOURS[i * 4 + n];
        if (k < 0 || out[k] !== UNREACHABLE || !this.walk[k] || this.resv[k]) continue;
        const tk = t + 1 / PLAYER_SPEED;
        if (this.blast[k] < tk + 0.5) continue;
        if (this.lane[k] < tk + 0.3 && this.lane[k] > tk - 0.3) continue;
        out[k] = out[i] + 1;
        q[tail++] = k;
      }
    }
    return count;
  }

  /** Boxed in: pop the bubble that opens the safest way out (never a lit one). */
  private bustOut(c: Cell): Dir | null {
    let best: Dir | null = null;
    let bs = -INF;
    for (const d of DIRS) {
      const x = c.x + d.x;
      const y = c.y + d.y;
      if (x < 0 || y < 0 || x >= W || y >= H) continue;
      const b = this.byId.get(this.s.grid[y * W + x]);
      if (!b || b.kind === 'jewel' || b.locked || b.blastRadius > 0) continue;
      const i = y * W + x;
      const sc = Math.min(this.reach[i], 3) - (this.blast[i] < INF ? 5 : 0);
      if (sc > bs) {
        bs = sc;
        best = d;
      }
    }
    return best;
  }

  /** Behind a pushable bubble whose lane the nearest fish must cross, and that fish is coming. */
  private ambushHere(c: Cell): boolean {
    const i = c.y * W + c.x;
    return this.reach[i] < 4 && this.reach[i] > STAND_MARGIN && this.defensible(i) > 0;
  }

  /**
   * Sealed in a pocket nothing can reach (e.g. round 8's ringed start): find
   * the cheapest way to the nearest fish or egg where bubbles cost a pop, walk
   * to the first bubble on that path and push/pop it. Never digs through
   * jewels, locked bubbles or dynamite.
   */
  private carve(c: Cell): { dir: Dir; action: boolean } | null {
    const s = this.s;
    const si = c.y * W + c.x;
    for (let i = 0; i < N; i++) {
      const id = s.grid[i];
      if (!id) this.carveCost[i] = this.resv[i] || this.blast[i] < INF || this.lane[i] < LANE_HORIZON ? 0 : 1;
      else {
        const b = this.byId.get(id);
        this.carveCost[i] = !b || b.kind === 'jewel' || b.locked || b.blastRadius > 0 ? 0 : b.egg ? 2 : 4;
      }
    }
    dialField(this.carveDist, si, this.carveCost);
    const d = this.carveDist;
    let target = -1;
    let bestD = UNREACHABLE;
    const consider = (i: number) => {
      if (i >= 0 && i < N && d[i] < bestD) {
        bestD = d[i];
        target = i;
      }
    };
    for (const e of s.enemies) if (e.state !== 'squished' && e.state !== 'dead') consider(this.enemyCell(e));
    for (const b of s.bubbles) if (b.egg && !b.moving) consider(b.cell.y * W + b.cell.x);
    if (target < 0 || target === si) return null;
    // Walk back along the cheapest path; remember the last bubble before Clawd.
    const path: number[] = [target];
    let k = target;
    for (let guard = 0; guard < N && k !== si; guard++) {
      let nxt = -1;
      for (let n = 0; n < 4; n++) {
        const j = NEIGHBOURS[k * 4 + n];
        if (j >= 0 && d[j] < UNREACHABLE && d[j] + this.carveCost[k] === d[k] && (j === si || this.carveCost[j] > 0)) {
          nxt = j;
          break;
        }
      }
      if (nxt < 0) return null;
      k = nxt;
      path.push(k);
    }
    path.reverse(); // si … target
    for (let n = 1; n < path.length; n++) {
      const i = path[n];
      if (!s.grid[i]) continue;
      const stand = path[n - 1];
      if (stand === si) {
        const b = this.byId.get(s.grid[i]);
        // Cracking an egg from here is a fine outcome too.
        return b ? { dir: this.dirTo(si, i), action: true } : null;
      }
      return { dir: this.dirTo(si, path[1]), action: false };
    }
    // Open path all the way (rare: reach is computed with the same walls).
    return { dir: this.dirTo(si, path[1]), action: false };
  }

  /** Nothing to do: head for a cell with a long lane near the fish, or carve. */
  private roam(c: Cell): { dir: Dir; action: boolean } | null {
    const s = this.s;
    const si = c.y * W + c.x;
    this.steps.fill(UNREACHABLE);
    this.prev.fill(-1);
    this.steps[si] = 0;
    let head = 0;
    let tail = 0;
    this.queue[tail++] = si;
    let best = -1;
    let bestScore = -INF;
    while (head < tail) {
      const i = this.queue[head++];
      const st = this.steps[i];
      if (i !== si) {
        const cc = { x: i % W, y: Math.floor(i / W) };
        let sc = -st * 0.4 + this.rng.next() * 0.5;
        if (this.ambushHere(cc)) sc += 4;
        // Bait a queue: a lane two or more fish must come down is worth a walk.
        const fun = this.funnel(i);
        if (fun >= 2) sc += 4 + 2 * fun;
        const r = this.reach[i];
        // Stay in touch with the fish (ROAM_NEAR s away) but never let them get close
        // while just wandering: fast fish punish that.
        sc += r < INF ? -Math.max(0, ROAM_NEAR - r) * 2.5 - Math.max(0, r - ROAM_FAR) * 0.3 : -2;
        if (this.degree(i) <= 1 && !this.defensible(i)) sc -= 3;
        if (sc > bestScore) {
          bestScore = sc;
          best = i;
        }
      }
      if (st >= 10) continue;
      for (let n = 0; n < 4; n++) {
        const j = NEIGHBOURS[i * 4 + n];
        if (j < 0 || this.steps[j] !== UNREACHABLE) continue;
        if (!this.cellSafe(j, (st + 1) / PLAYER_SPEED, ROAM_MARGIN)) continue;
        this.steps[j] = st + 1;
        this.prev[j] = i;
        this.queue[tail++] = j;
      }
    }
    // Stuck for a while or nowhere to go: carve towards the fish.
    if (best < 0 || this.stuckT > 2.5 || bestScore < -6) {
      let bd: Dir | null = null;
      let bs = -INF;
      for (const d of DIRS) {
        const x = c.x + d.x;
        const y = c.y + d.y;
        if (x < 0 || y < 0 || x >= W || y >= H) continue;
        const b = this.byId.get(s.grid[y * W + x]);
        if (!b || b.kind === 'jewel' || b.kind === 'egg' || b.locked || b.blastRadius > 0) continue;
        const i = y * W + x;
        const r = this.reach[i];
        const sc = (r < INF ? -Math.abs(r - 2) : -3) + this.rng.next();
        if (sc > bs) {
          bs = sc;
          bd = d;
        }
      }
      if (bd) {
        this.stuckT = 0;
        return { dir: bd, action: true };
      }
    }
    if (best < 0) return null;
    let k = best;
    while (this.prev[k] !== si && this.prev[k] >= 0) k = this.prev[k];
    return { dir: this.dirTo(si, k), action: false };
  }
}
