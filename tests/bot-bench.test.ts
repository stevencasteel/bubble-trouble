/**
 * tests/bot-bench.test.ts — autopilot benchmark (not a pass/fail spec).
 * Skipped unless BOT_BENCH is set:
 *   BOT_BENCH=1 ROUNDS=1,8 SEEDS=6 MINUTES=2 [DEMO=1] [DEPTH=6 WAITD=3] [SEED0=9000] [BENCH_OUT=file] npx vitest run tests/bot-bench.test.ts
 * Prints, per round: clear rate, mean time to clear, deaths per clear,
 * squishes, multi-squishes and how long Clawd idled in one cell.
 * Owner: sim agent.
 */
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { Bot } from '../src/sim/bot';
import { SEARCH_TUNE } from '../src/sim/bot-search';
import { CELL, SIM_DT, TOUCH_DIST } from '../src/sim/constants';
import { Game } from '../src/sim/game';

it.runIf(!!process.env.BOT_BENCH)('bot benchmark', () => {
  const rounds = (process.env.ROUNDS ?? '1,2,3,4,5,6,7,8,9').split(',').map(Number);
  const seeds = Number(process.env.SEEDS ?? 5);
  const minutes = Number(process.env.MINUTES ?? 2);
  const demo = !!process.env.DEMO;
  if (process.env.DEPTH) SEARCH_TUNE.depth = Number(process.env.DEPTH);
  if (process.env.WAITD) SEARCH_TUNE.waitDepth = Number(process.env.WAITD);
  const seed0 = Number(process.env.SEED0 ?? 9000);
  let out = '';
  for (const round of rounds) {
    let clears = 0;
    let clearTime = 0;
    let deaths = 0;
    let overs = 0;
    let squish = 0;
    let multi = 0;
    let maxIdle = 0;
    let contacts = 0;
    const causes: Record<string, number> = {};
    for (let k = 0; k < seeds; k++) {
      const seed = seed0 + round * 101 + k * 7;
      const g = new Game(seed, { demo });
      g.newGame(round);
      const bot = new Bot(seed);
      let roundT = 0;
      let idle = 0;
      let lastCell = -1;
      const touching = new Set<number>();
      const steps = Math.round((minutes * 60) / SIM_DT);
      for (let i = 0; i < steps; i++) {
        const s = g.state;
        g.step(SIM_DT, bot.getInput(s, SIM_DT));
        if (s.phase === 'play') roundT += SIM_DT;
        for (const e of g.drainEvents()) {
          if (e.type === 'roundClear') {
            clears++;
            clearTime += roundT;
            roundT = 0;
          } else if (e.type === 'squish') {
            squish++;
            if (e.chain >= 2) multi++;
          } else if (e.type === 'playerDied') {
            deaths++;
            causes[e.cause] = (causes[e.cause] ?? 0) + 1;
          }
        }
        if (s.phase === 'play' && s.player.state === 'alive' && s.player.invuln <= 0 && s.player.invincible <= 0) {
          for (const e of s.enemies) {
            const lethal = ['wander', 'chase', 'windup', 'charge', 'rest'].includes(e.state) || (e.state === 'hatching' && e.stateT > 0.35);
            const near = lethal && Math.hypot(e.pos.x - s.player.pos.x, e.pos.y - s.player.pos.y) < TOUCH_DIST;
            if (near && !touching.has(e.id)) contacts++;
            if (near) touching.add(e.id);
            else touching.delete(e.id);
          }
        } else touching.clear();
        if (s.phase === 'play' && s.player.state === 'alive') {
          const c = Math.floor(s.player.pos.y / CELL) * 15 + Math.floor(s.player.pos.x / CELL);
          if (c === lastCell) idle += SIM_DT;
          else {
            maxIdle = Math.max(maxIdle, idle);
            idle = 0;
            lastCell = c;
          }
        }
        if (s.phase === 'over' && s.phaseT > 1) {
          overs++;
          g.newGame(round, seed + overs * 13);
          roundT = 0;
        }
        // Stay on the benchmarked round.
        if (s.round !== round && s.phase === 'intro') {
          g.startRound(round);
        }
      }
      maxIdle = Math.max(maxIdle, idle);
    }
    out +=
      `R${round}: clears ${clears}/${seeds * minutes}min  meanClear ${(clearTime / Math.max(1, clears)).toFixed(1)}s  ` +
      `deaths ${deaths} (${Object.entries(causes).map(([k, v]) => `${k}:${v}`).join(' ')})  overs ${overs}  squish ${squish}  multi ${multi}  contacts/min ${(contacts / (seeds * minutes)).toFixed(1)}  maxIdle ${maxIdle.toFixed(1)}s\n`;
  }
  process.stdout.write(out);
  if (process.env.BENCH_OUT) writeFileSync(process.env.BENCH_OUT, out);
}, 600_000);
