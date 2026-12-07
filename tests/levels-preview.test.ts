/**
 * tests/levels-preview.test.ts — prints every round's generated board as ASCII
 * (legend as in src/sim/levels/boards.ts). Skipped unless LEVELS_PREVIEW is set:
 *   LEVELS_PREVIEW=1 ROUNDS=1,9 npx vitest run tests/levels-preview.test.ts
 * Set LEVELS_PREVIEW to a file path ending in .txt to write the boards there.
 * Owner: levels agent.
 */
import { writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { boardAscii, generateBoard, getRound } from '../src/sim/levels';
import { Rng } from '../src/sim/rng';

it.runIf(!!process.env.LEVELS_PREVIEW)('prints the boards', () => {
  const rounds = (process.env.ROUNDS ?? '1,2,3,4,5,6,7,8').split(',').map(Number);
  const seed = process.env.SEED ? Number(process.env.SEED) : undefined;
  let out = '';
  for (const r of rounds) {
    const cfg = getRound(r);
    const b = generateBoard(cfg, new Rng(seed ?? cfg.seed));
    out += `R${r} ${cfg.name} [${cfg.template}] bubbles=${b.cells.length} eggs=${cfg.eggs.join(',')} active=${cfg.active} speed=${cfg.speedMult}\n`;
    out += boardAscii(b).split('\n').map((l) => '  ' + l.split('').join(' ')).join('\n') + '\n\n';
  }
  const dest = process.env.LEVELS_PREVIEW ?? '';
  if (dest.endsWith('.txt')) writeFileSync(dest, out);
  else process.stdout.write(out);
});
