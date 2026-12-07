#!/usr/bin/env node
/**
 * tools/shot.mjs — screenshot harness (npm run shot -- [options]).
 *
 * Owner: app agent. Safe to run from several agents at once: each run starts
 * its own Vite dev server on a free port with its own dependency cache dir,
 * and its own headless Chromium.
 *
 * Options
 *   --query="round=3&autoplay=1&seed=7"  query string (with or without leading ?)
 *   --at=2,6           seconds after the game is ready (window.__game.ready) to capture; default 2
 *   --out=DIR          output folder (created); default $TMPDIR/cdd-shots
 *   --name=PREFIX      file prefix; default derived from the query ("shot" if empty)
 *   --size=1280x720    viewport CSS size; default 1280x720
 *   --dpr=1            device scale factor; default 1
 *   --url=http://127.0.0.1:5173/   reuse an already running server instead of starting one
 *   --press=Space@1,ArrowLeft@1.5  key presses (Playwright key names) at seconds after ready
 *   --touch            emulate a touch screen: hasTouch + matchMedia reports
 *                      (pointer: coarse) / (hover: none) (no isMobile emulation,
 *                      which made the game clock unreliable)
 *   --pointer="down:200,600@1;move:300,600@1.3;up@2;tap:1100,620@2.5"
 *                      pointer gestures in CSS px at seconds after ready: touch
 *                      PointerEvents with --touch, else the real mouse.
 *                      Fingers: add #N after the op (default 1) for multi-touch,
 *                      e.g. "down:200,300@1;tap#2:700,200@1.5;up@2" (touch only)
 *   --eval="window.__game.start(2)" JS evaluated once right after ready
 *   --expect="window.__game.eventCounts.whiff > 0"  JS expression checked at the
 *                      end; falsy = a problem and exit code 1 (also without --strict)
 *   --timeout=30       seconds to wait for the game to become ready
 *   --strict           exit 1 on any problem: console error or warning, page error,
 *                      failed request, HTTP status >= 400, or a request to another origin
 *   --headed           show the browser window
 *   --gl=metal|swiftshader  ANGLE backend (default metal on macOS: ~60 fps; swiftshader is ~6 fps)
 *
 * Timing: t=0 is when window.__game.ready is true AND the loading screen
 * (#boot) has faded out, so even --at=0 shows the game. Times are on the
 * GAME clock (window.__game.now: real seconds summed per rendered frame), so
 * a slow or stalled browser delays the shot instead of skipping game time;
 * each saved shot prints the game time, wall time and frame number.
 *
 * Output: one PNG per --at time, named PREFIX-<t>s.png, then a summary line
 * with mode/phase/fps/event counts and every problem: console errors AND
 * warnings, page errors, failed requests, HTTP 4xx/5xx responses and any
 * request that leaves the page's origin (the game must make none).
 *
 * Example
 *   npm run shot -- --query="round=3&autoplay=1&seed=7" --at=2,6 --out=/tmp/shots
 */

import { mkdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

function parseArgs(argv) {
  const out = {};
  for (const a of argv) {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    if (m) out[m[1]] = m[2] ?? true;
  }
  return out;
}

const args = parseArgs(process.argv.slice(2));
const query = String(args.query ?? '').replace(/^\?/, '');
const times = String(args.at ?? '2')
  .split(',')
  .map((s) => Number(s.trim()))
  .filter((n) => Number.isFinite(n) && n >= 0)
  .sort((a, b) => a - b);
const outDir = resolve(String(args.out ?? join(tmpdir(), 'cdd-shots')));
const prefix = String(args.name ?? (query ? query.replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') : 'shot'));
const [vw, vh] = String(args.size ?? '1280x720').split('x').map(Number);
const dpr = Number(args.dpr ?? 1);
const timeoutS = Number(args.timeout ?? 30);
const presses = String(args.press ?? '')
  .split(',')
  .filter(Boolean)
  .map((p) => {
    const [key, at] = p.split('@');
    return { key, at: Number(at ?? 0) };
  })
  .sort((a, b) => a.at - b.at);

const gestures = String(args.pointer ?? '')
  .split(';')
  .map((g) => g.trim())
  .filter(Boolean)
  .map((g) => {
    const m = /^(down|move|up|tap)(?:#(\d+))?(?::(-?[\d.]+),(-?[\d.]+))?@([\d.]+)$/.exec(g);
    if (!m) throw new Error(`bad --pointer item: ${g}`);
    return { kind: 'pointer', op: m[1], finger: Number(m[2] ?? 1), x: Number(m[3] ?? NaN), y: Number(m[4] ?? NaN), t: Number(m[5]) };
  });
const touch = !!args.touch;

mkdirSync(outDir, { recursive: true });

let server = null;
let cacheDir = null;
let baseUrl = args.url ? String(args.url) : null;

async function startServer() {
  const { createServer } = await import('vite');
  cacheDir = join(tmpdir(), `cdd-vite-${process.pid}-${Date.now()}`);
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const s = await createServer({
        root: ROOT,
        configFile: join(ROOT, 'vite.config.ts'),
        cacheDir,
        logLevel: 'error',
        clearScreen: false,
        server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null, open: false },
      });
      await s.listen();
      const addr = s.httpServer?.address();
      if (!addr || typeof addr === 'string') throw new Error('no address');
      server = s;
      return `http://127.0.0.1:${addr.port}/`;
    } catch (err) {
      if (attempt === 4) throw err;
    }
  }
  throw new Error('could not start vite');
}

async function cleanup() {
  try {
    await server?.close();
  } catch {}
  if (cacheDir) {
    try {
      rmSync(cacheDir, { recursive: true, force: true });
    } catch {}
  }
}

const errors = [];
let exitCode = 0;

try {
  if (!baseUrl) baseUrl = await startServer();
  const { chromium } = await import('playwright');
  // Real GPU (ANGLE/Metal) on macOS renders at 60 fps headless; SwiftShader manages ~6 fps.
  const gl = String(args.gl ?? (process.platform === 'darwin' ? 'metal' : 'swiftshader'));
  const glArgs = gl === 'swiftshader' ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] : [`--use-angle=${gl}`, '--enable-gpu'];
  const browser = await chromium.launch({
    headless: !args.headed,
    args: [...glArgs, '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'],
  });
  const context = await browser.newContext({
    viewport: { width: vw, height: vh },
    deviceScaleFactor: dpr,
    ...(touch ? { hasTouch: true } : {}),
  });
  if (touch) {
    // A touch device's media features, before any page script (index.html's inline
    // script tags <html class="coarse"> from this; the app reads it too).
    await context.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      const fake = { '(pointer: coarse)': true, '(pointer: fine)': false, '(hover: none)': true, '(hover: hover)': false, '(any-pointer: coarse)': true };
      window.matchMedia = (q) => {
        const key = String(q).trim();
        if (!(key in fake)) return real(q);
        const mq = real('(min-width: 0px)');
        const noop = { value() {} };
        return Object.create(mq, {
          matches: { value: fake[key] },
          media: { value: key },
          addEventListener: noop,
          removeEventListener: noop,
          addListener: noop,
          removeListener: noop,
        });
      };
    });
  }
  const page = await context.newPage();
  const origin = new URL(baseUrl).origin;
  page.on('console', (msg) => {
    const t = msg.type();
    if (t === 'error') errors.push(`console.error: ${msg.text()}`);
    else if (t === 'warning') errors.push(`console.warn: ${msg.text()}`);
  });
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}\n${err.stack ?? ''}`));
  page.on('requestfailed', (req) => errors.push(`requestfailed: ${req.url()} ${req.failure()?.errorText ?? ''}`));
  page.on('response', (res) => {
    if (res.status() >= 400) errors.push(`http ${res.status()} ${res.url()}`);
  });
  page.on('request', (req) => {
    const u = req.url();
    if (/^(data|blob|about):/.test(u)) return;
    try {
      if (new URL(u).origin !== origin) errors.push(`external request: ${req.method()} ${u}`);
    } catch {}
  });

  const url = baseUrl.replace(/\/?$/, '/') + (query ? `?${query}` : '');
  await page.goto(url, { waitUntil: 'load', timeout: timeoutS * 1000 });
  await page.waitForFunction(() => window.__game && window.__game.ready === true, null, { timeout: timeoutS * 1000 });
  // The loading screen fades out over the first frames; t=0 starts once it is gone.
  await page.waitForFunction(() => !document.getElementById('boot'), null, { timeout: timeoutS * 1000 }).catch(() => {});
  /** Last position per finger. */
  const lastAt = new Map();
  // Touch gestures are synthetic PointerEvents (pointerType 'touch') dispatched on the element
  // under the finger: CDP touch emulation can stall Playwright screenshots while a finger is down.
  // Finger N uses pointerId 40 + N; finger 1 is the primary pointer.
  const touchEvent = (type, x, y, finger) =>
    page.evaluate(
      ([type, x, y, finger]) => {
        const el = document.elementFromPoint(x, y) ?? document.body;
        const init = { pointerId: 40 + finger, pointerType: 'touch', isPrimary: finger === 1, clientX: x, clientY: y, bubbles: true, cancelable: true, composed: true, buttons: type === 'pointerup' ? 0 : 1, button: type === 'pointermove' ? -1 : 0, width: 16, height: 16, pressure: type === 'pointerup' ? 0 : 0.5 };
        el.dispatchEvent(new PointerEvent(type, init));
      },
      [type, x, y, finger],
    );
  async function gesture(g) {
    const from = lastAt.get(g.finger) ?? { x: 0, y: 0 };
    const x = Number.isFinite(g.x) ? g.x : from.x;
    const y = Number.isFinite(g.y) ? g.y : from.y;
    lastAt.set(g.finger, { x, y });
    if (touch) {
      if (g.op === 'down') await touchEvent('pointerdown', x, y, g.finger);
      else if (g.op === 'move') {
        // A few intermediate moves, like a real finger.
        for (let i = 1; i <= 4; i++) await touchEvent('pointermove', from.x + ((x - from.x) * i) / 4, from.y + ((y - from.y) * i) / 4, g.finger);
      } else if (g.op === 'up') await touchEvent('pointerup', x, y, g.finger);
      else {
        await touchEvent('pointerdown', x, y, g.finger);
        await page.waitForTimeout(60);
        await touchEvent('pointerup', x, y, g.finger);
      }
      return;
    }
    if (g.finger !== 1) throw new Error('multi-finger --pointer items need --touch');
    if (g.op === 'down') {
      await page.mouse.move(x, y);
      await page.mouse.down();
    } else if (g.op === 'move') await page.mouse.move(x, y, { steps: 4 });
    else if (g.op === 'up') await page.mouse.up();
    else await page.mouse.click(x, y, { delay: 60 });
  }
  if (args.eval && args.eval !== true) await page.evaluate(String(args.eval));
  const t0 = Date.now();
  const g0 = await page.evaluate(() => window.__game.now);
  const elapsed = () => (Date.now() - t0) / 1000;
  const gameNow = () => page.evaluate(() => ({ now: window.__game.now, frame: window.__game.frame }));
  // Wait on the game clock; a generous wall-clock limit catches a frozen page.
  const waitUntil = async (t) => {
    const target = g0 + t;
    let { now } = await gameNow();
    let seen = now;
    let seenAt = Date.now();
    while (now < target) {
      // Sleep most of the remaining game time on the wall clock, then poll finely.
      const ahead = (target - now) * 1000 - 100;
      await page.waitForTimeout(Math.max(8, Math.min(ahead, 500)));
      ({ now } = await gameNow());
      if (now !== seen) {
        seen = now;
        seenAt = Date.now();
      } else if (Date.now() - seenAt > 1500) {
        // The game clock is stopped on purpose (e.g. the portrait rotate prompt halts the ticker).
        console.log(`note: game clock stopped at ${(now - g0).toFixed(2)}s; continuing on the wall clock`);
        const ms = t * 1000 - (Date.now() - t0);
        if (ms > 0) await page.waitForTimeout(ms);
        return;
      }
    }
  };

  const timeline = [
    ...times.map((t) => ({ t, kind: 'shot' })),
    ...presses.map((p) => ({ t: p.at, kind: 'press', key: p.key })),
    ...gestures,
  ].sort((a, b) => a.t - b.t || (a.kind === 'shot' ? 1 : b.kind === 'shot' ? -1 : 0));

  const files = [];
  for (const item of timeline) {
    await waitUntil(item.t);
    if (item.kind === 'press') {
      await page.keyboard.press(item.key);
    } else if (item.kind === 'pointer') {
      await gesture(item);
    } else {
      const file = join(outDir, `${prefix}-${item.t}s.png`);
      const at = await gameNow();
      await page.screenshot({ path: file });
      files.push(file);
      console.log(`saved ${file} (game ${(at.now - g0).toFixed(2)}s, wall ${elapsed().toFixed(2)}s, frame ${at.frame})`);
    }
  }

  const summary = await page.evaluate(() => {
    const g = window.__game;
    if (!g) return null;
    const s = g.state;
    return {
      mode: g.mode,
      phase: s.phase,
      round: s.round,
      score: s.score,
      fps: Math.round(g.fps),
      frame: g.frame,
      bubbles: s.bubbles.length,
      enemies: s.enemies.length,
      card: g.card ? g.card.kind : null,
      touch: g.app.touch,
      quality: g.app.quality,
      events: g.eventCounts,
    };
  });
  console.log('summary', JSON.stringify(summary));
  if (args.expect && args.expect !== true) {
    const expr = String(args.expect);
    const ok = await page.evaluate((e) => {
      try {
        return !!(0, eval)(e);
      } catch (err) {
        return `threw: ${err}`;
      }
    }, expr);
    if (ok === true) console.log(`expect ok: ${expr}`);
    else {
      errors.push(`expect failed: ${expr}${typeof ok === 'string' ? ` (${ok})` : ''}`);
      exitCode = 1;
    }
  }
  await browser.close();
} catch (err) {
  errors.push(`harness: ${err?.stack ?? err}`);
  exitCode = 1;
} finally {
  await cleanup();
}

if (errors.length) {
  console.log(`PROBLEMS (${errors.length}):`);
  for (const e of errors) console.log('  ' + e);
  if (args.strict) exitCode = 1;
} else {
  console.log('no console errors or warnings');
}
process.exit(exitCode);
