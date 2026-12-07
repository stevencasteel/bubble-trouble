/**
 * src/sim/field.ts — grid distance fields for the AI.
 *
 * Owner: sim agent.
 *
 * - `dialField`: single-source shortest paths with small integer step costs
 *   (Dial's bucket queue, O(cells + maxCost) per run instead of the
 *   prototype's O(cells²) selection loop). Used for the enemies' "distance
 *   to Clawd" field (game.gd compute_field).
 * - `bfs`: unit-cost multi-source BFS over passable cells (escape fields,
 *   the bot's enemy-reach map).
 */

import { H, W } from './constants';

export const UNREACHABLE = 9999;
const N = W * H;

/** Max per-step cost supported by dialField (costs are 1..MAX_STEP_COST). */
export const MAX_STEP_COST = 15;

// Neighbour table: 4 entries per cell (-1 = off the board), order right, left, down, up (k.gd DIRS).
export const NEIGHBOURS: Int16Array = (() => {
  const t = new Int16Array(N * 4);
  for (let i = 0; i < N; i++) {
    const x = i % W;
    const y = (i - x) / W;
    t[i * 4] = x + 1 < W ? i + 1 : -1;
    t[i * 4 + 1] = x - 1 >= 0 ? i - 1 : -1;
    t[i * 4 + 2] = y + 1 < H ? i + W : -1;
    t[i * 4 + 3] = y - 1 >= 0 ? i - W : -1;
  }
  return t;
})();

const RING = MAX_STEP_COST + 1;
const buckets: Int16Array[] = Array.from({ length: RING }, () => new Int16Array(N * 4 + 4));
const bucketLen = new Int32Array(RING);

/**
 * Shortest-path distances from `source` where entering cell i costs
 * `cost[i]` (1..MAX_STEP_COST, or <= 0 = impassable). Writes `out`
 * (UNREACHABLE where unreachable). The source itself is always 0.
 */
export function dialField(out: Int32Array, source: number, cost: Int8Array | Int32Array): void {
  out.fill(UNREACHABLE);
  bucketLen.fill(0);
  if (source < 0 || source >= N) return;
  out[source] = 0;
  buckets[0][bucketLen[0]++] = source;
  let pending = 1;
  let d = 0;
  while (pending > 0) {
    const slot = d % RING;
    const b = buckets[slot];
    // Items may be appended to this same bucket only for cost 0, which we never allow.
    for (let k = 0; k < bucketLen[slot]; k++) {
      const i = b[k];
      pending--;
      if (out[i] !== d) continue; // stale entry
      for (let n = 0; n < 4; n++) {
        const j = NEIGHBOURS[i * 4 + n];
        if (j < 0) continue;
        const c = cost[j];
        if (c <= 0) continue;
        const nd = d + c;
        if (nd < out[j]) {
          out[j] = nd;
          const s = nd % RING;
          buckets[s][bucketLen[s]++] = j;
          pending++;
        }
      }
    }
    bucketLen[slot] = 0;
    d++;
  }
}

const queue = new Int16Array(N);

/**
 * Multi-source unit-cost BFS. `sources` are seeded with 0 (already in `out`
 * as 0; everything else must be UNREACHABLE before the call, see
 * `bfsFrom`). Only cells with passable[i] !== 0 are expanded into.
 */
export function bfs(out: Int32Array, sources: ArrayLike<number>, passable: Uint8Array): void {
  out.fill(UNREACHABLE);
  let head = 0;
  let tail = 0;
  for (let k = 0; k < sources.length; k++) {
    const s = sources[k];
    if (s < 0 || s >= N || out[s] === 0) continue;
    out[s] = 0;
    queue[tail++] = s;
  }
  while (head < tail) {
    const i = queue[head++];
    const d = out[i] + 1;
    for (let n = 0; n < 4; n++) {
      const j = NEIGHBOURS[i * 4 + n];
      if (j < 0 || !passable[j] || out[j] <= d) continue;
      out[j] = d;
      queue[tail++] = j;
    }
  }
}
