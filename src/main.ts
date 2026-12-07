/**
 * src/main.ts — entry point: bundles the fonts (OFL Fredoka via @fontsource,
 * no network), drives the loading screen (#boot in index.html) while fonts,
 * the renderer and every render module's textures load, then fades it out
 * over the first rendered frame.
 *
 * Owner: app agent.
 */

import '@fontsource/fredoka/400.css';
import '@fontsource/fredoka/500.css';
import '@fontsource/fredoka/600.css';
import '@fontsource/fredoka/700.css';
import { boot } from './app';

/** Font family name every module should use for text. */
export const FONT_FAMILY = 'Fredoka';

const bootEl = document.getElementById('boot');
const fillEl = bootEl?.querySelector<HTMLElement>('.fill') ?? null;
const labelEl = bootEl?.querySelector<HTMLElement>('.label') ?? null;

const LABELS: Array<[number, string]> = [
  [0, 'Filling the ocean'],
  [0.15, 'Inflating bubbles'],
  [0.45, 'Waking the fish'],
  [0.75, 'Polishing the reef'],
  [0.98, 'Diving in'],
];

function setProgress(p: number): void {
  if (!bootEl) return;
  fillEl?.style.setProperty('--p', p.toFixed(3));
  bootEl.setAttribute('aria-valuenow', String(Math.round(p * 100)));
  let text = LABELS[0][1];
  for (const [at, t] of LABELS) if (p >= at) text = t;
  if (labelEl && labelEl.textContent !== text) labelEl.textContent = text;
}

async function loadFonts(): Promise<void> {
  if (!('fonts' in document)) return;
  const weights = ['400', '500', '600', '700'];
  let done = 0;
  const load = Promise.all(
    weights.map((w) =>
      document.fonts
        .load(`${w} 32px Fredoka`)
        .catch(() => undefined)
        .then(() => setProgress((++done / weights.length) * 0.1)),
    ),
  ).then(() => undefined);
  const timeout = new Promise<void>((r) => setTimeout(r, 2500));
  await Promise.race([load, timeout]).catch(() => undefined);
}

async function main(): Promise<void> {
  setProgress(0.02);
  await loadFonts();
  const parent = document.getElementById('game');
  if (!parent) throw new Error('#game element missing');
  await boot(parent, { onProgress: (p) => setProgress(0.1 + p * 0.9) });
  // Let the first frame render under the loader, then fade it away.
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      bootEl?.classList.add('done');
      setTimeout(() => bootEl?.remove(), 600);
    }),
  );
}

main().catch((err) => {
  console.error('[boot] failed', err);
  if (bootEl) bootEl.classList.add('error');
  if (labelEl) labelEl.textContent = 'Something went wrong starting the game. Please reload.';
});
