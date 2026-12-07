#!/usr/bin/env node
/**
 * tools/process-art.mjs — `npm run process:art`. Owner: environment agent.
 *
 * Reads raw images from art/source/ (read-only), writes game-ready files into
 * public/assets/img/ and rewrites public/assets/img/manifest.json.
 *
 *   seabed_<biome>.png   → seabed_<biome>.webp   1024², lighting flattened, made seamless
 *   vista_<biome>.png    → vista_<biome>.webp    2048×1152 cover crop
 *   keyart_title.png     → keyart_title.webp     2560×1440 cover crop
 *   portrait_<id>.png    → portrait_<id>.webp    512², green keyed by hue dominance (soft
 *                                                matte, edge un-mixing, despill + per-image
 *                                                hue despill for olive/yellow-green casts)
 *   decor_<id>.png       → decor_<id>.webp       ≤512, keyed as above, trimmed to the prop
 *   bubble_film.png      → bubble_film.webp      1024², mirror-tiled centre (no seams)
 *   icon_app.png         → icon_512/192/180.png  (fallback: keyed Clawd portrait in a bubble)
 *   og_card.png          → og_card.jpg           1200×630, left side darkened + title text
 *                                                (fallback: key art, then a vista)
 *   anything else *.png  → <name>.webp           ≤1024 (reported as unknown)
 *
 * Tools: ffmpeg decodes and resizes (lanczos) to raw RGBA; keying, flattening,
 * seam blending and premultiplied downscaling run here in plain JS; cwebp
 * (libwebp) encodes webp because this ffmpeg build has no webp encoder. If
 * cwebp is missing the PNG is kept instead (the manifest lists whatever exists).
 *
 * Idempotent: outputs are deterministic, and a job is skipped when its source
 * size/mtime and this script's version are unchanged and every output exists
 * (cache in node_modules/.cache/process-art.json). `--force` redoes everything.
 * Outputs whose source disappeared are removed. The manifest always lists
 * every image file in public/assets/img/.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const VERSION = 10;
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'art', 'source');
const OUT = join(ROOT, 'public', 'assets', 'img');
const CACHE_FILE = join(ROOT, 'node_modules', '.cache', 'process-art.json');
const FORCE = process.argv.includes('--force');
/** `--only=decor_` limits processing to sources whose name starts with this (testing). */
const ONLY = (process.argv.find((a) => a.startsWith('--only=')) ?? '').slice(7);
const IMAGE_EXT = /\.(webp|png|jpe?g|avif|svg)$/i;

const hasCwebp = spawnSync('cwebp', ['-version'], { stdio: 'ignore' }).status === 0;
if (spawnSync('ffmpeg', ['-version'], { stdio: 'ignore' }).status !== 0) {
  console.error('process:art: ffmpeg not found on PATH');
  process.exit(1);
}

mkdirSync(OUT, { recursive: true });
const TMP = mkdtempSync(join(tmpdir(), 'process-art-'));
const cache = loadCache();
const log = (...a) => console.log('process:art:', ...a);
const warn = (...a) => console.warn('process:art: WARNING', ...a);

// ------------------------------------------------------------------ raw image I/O

/** Decode `file` to straight RGBA at w×h (ffmpeg lanczos; `vf` = extra filters before scale). */
function readRaw(file, w, h, vf = '') {
  const filters = [vf, `scale=${w}:${h}:flags=lanczos`, 'format=rgba'].filter(Boolean).join(',');
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-vf', filters, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-'], {
    maxBuffer: 1 << 30,
  });
  if (buf.length !== w * h * 4) throw new Error(`decode size mismatch for ${file}`);
  return { w, h, data: new Float32Array(buf) };
}

function probe(file) {
  const out = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]).toString();
  const [w, h] = out.trim().split(',').map(Number);
  return { w, h };
}

function toBytes(img) {
  const b = Buffer.alloc(img.w * img.h * 4);
  for (let i = 0; i < b.length; i++) b[i] = Math.max(0, Math.min(255, Math.round(img.data[i])));
  return b;
}

let rawN = 0;
function writePng(img, out) {
  // Via a temp file: piping large raw frames through stdin can get truncated.
  const raw = join(TMP, `frame${rawN++}.rgba`);
  writeFileSync(raw, toBytes(img));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', `${img.w}x${img.h}`, '-i', raw, '-frames:v', '1', out]);
  rmSync(raw, { force: true });
}

/** Write a webp (or png when cwebp is unavailable). Returns the file name written. */
function writeWebp(img, name, { q = 86, alpha = false } = {}) {
  const png = join(TMP, `${name}.png`);
  writePng(img, png);
  if (!hasCwebp) {
    const file = `${name}.png`;
    execFileSync('cp', [png, join(OUT, file)]);
    return file;
  }
  const file = `${name}.webp`;
  const args = ['-quiet', '-mt', '-m', '6', '-q', String(q), '-sharp_yuv', '-metadata', 'none'];
  if (alpha) args.push('-alpha_q', '100');
  else args.push('-noalpha');
  execFileSync('cwebp', [...args, png, '-o', join(OUT, file)]);
  return file;
}

function writeJpg(img, name, q = 3) {
  const png = join(TMP, `${name}.png`);
  writePng(img, png);
  const file = `${name}.jpg`;
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', png, '-q:v', String(q), '-pix_fmt', 'yuvj444p', join(OUT, file)]);
  return file;
}

function writePngOut(img, name) {
  const file = `${name}.png`;
  writePng(img, join(OUT, file));
  return file;
}

// ------------------------------------------------------------------ pixel helpers

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (a, b, x) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

/** Separable box blur of the RGB channels (radius r, wrap = tile-aware edges). */
function boxBlurRGB(img, r, wrap) {
  const { w, h } = img;
  const src = img.data;
  const tmp = new Float32Array(src.length);
  const dst = new Float32Array(src.length);
  const idx = (x, y) => (y * w + x) * 4;
  const cx = (x) => (wrap ? ((x % w) + w) % w : clamp(x, 0, w - 1));
  const cy = (y) => (wrap ? ((y % h) + h) % h : clamp(y, 0, h - 1));
  const n = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    for (let c = 0; c < 3; c++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += src[idx(cx(k), y) + c];
      for (let x = 0; x < w; x++) {
        tmp[idx(x, y) + c] = s / n;
        s += src[idx(cx(x + r + 1), y) + c] - src[idx(cx(x - r), y) + c];
      }
    }
  }
  for (let x = 0; x < w; x++) {
    for (let c = 0; c < 3; c++) {
      let s = 0;
      for (let k = -r; k <= r; k++) s += tmp[idx(x, cy(k)) + c];
      for (let y = 0; y < h; y++) {
        dst[idx(x, y) + c] = s / n;
        s += tmp[idx(x, cy(y + r + 1)) + c] - tmp[idx(x, cy(y - r)) + c];
      }
    }
  }
  return dst;
}

/** Remove low-frequency lighting (vignettes, hot spots): c × mean / blur(c), softened by `amount`. */
function flattenLighting(img, amount = 0.9, wrap = false) {
  const { w, h, data } = img;
  let blur = boxBlurRGB(img, Math.round(w / 10), wrap);
  blur = boxBlurRGB({ w, h, data: blur }, Math.round(w / 10), wrap); // ≈ gaussian
  const mean = [0, 0, 0];
  for (let i = 0; i < data.length; i += 4) for (let c = 0; c < 3; c++) mean[c] += data[i + c];
  for (let c = 0; c < 3; c++) mean[c] /= w * h;
  for (let i = 0; i < data.length; i += 4) {
    for (let c = 0; c < 3; c++) {
      const k = mean[c] / Math.max(4, blur[i + c]);
      data[i + c] = clamp(data[i + c] * (1 + (k - 1) * amount), 0, 255);
    }
  }
}

/** Crossfade the trailing `ov` px onto the start of each axis → a w-ov × h-ov seamless tile. */
function makeSeamless(img, ov) {
  const blendAxis = (im, horizontal) => {
    const { w, h, data } = im;
    const nw = horizontal ? w - ov : w;
    const nh = horizontal ? h : h - ov;
    const out = new Float32Array(nw * nh * 4);
    for (let y = 0; y < nh; y++) {
      for (let x = 0; x < nw; x++) {
        const o = (y * nw + x) * 4;
        const t = horizontal ? x : y;
        const a = (y * w + x) * 4;
        if (t < ov) {
          const k = smooth(0, 1, t / ov);
          const b = horizontal ? (y * w + x + nw) * 4 : ((y + nh) * w + x) * 4;
          for (let c = 0; c < 4; c++) out[o + c] = data[b + c] * (1 - k) + data[a + c] * k;
        } else {
          for (let c = 0; c < 4; c++) out[o + c] = data[a + c];
        }
      }
    }
    return { w: nw, h: nh, data: out };
  };
  return blendAxis(blendAxis(img, true), false);
}

/**
 * Chroma key a flat green background: alpha from green dominance
 * d = g − max(r, b), thresholds adapted to the darkest background green seen
 * on the border; edge colours are un-mixed from the key colour, then
 * despilled (g ≤ max(r, b) + a little).
 */
function chromaKey(img, spill = null) {
  const { w, h, data } = img;
  const border = [];
  const keyAcc = [0, 0, 0];
  let keyN = 0;
  const m = Math.max(2, Math.round(w * 0.015));
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (x >= m && y >= m && x < w - m && y < h - m) continue;
      const i = (y * w + x) * 4;
      const d = data[i + 1] - Math.max(data[i], data[i + 2]);
      border.push(d);
      if (d > 60) {
        keyAcc[0] += data[i];
        keyAcc[1] += data[i + 1];
        keyAcc[2] += data[i + 2];
        keyN++;
      }
    }
  }
  border.sort((a, b) => a - b);
  const p2 = border[Math.floor(border.length * 0.02)] ?? 200;
  const hi = clamp(p2 - 12, 55, 120);
  const lo = hi * 0.32;
  const key = keyN ? keyAcc.map((v) => v / keyN) : [0, 255, 0];
  for (let i = 0; i < data.length; i += 4) {
    let r = data[i], g = data[i + 1], b = data[i + 2];
    const d = g - Math.max(r, b);
    let a = 1 - smooth(lo, hi, d);
    // Choke the matte slightly so no green halo survives.
    a = clamp((a - 0.06) / 0.94, 0, 1);
    if (a > 0 && a < 1) {
      const ia = 1 / Math.max(a, 0.25);
      r = (r - (1 - a) * key[0]) * ia;
      g = (g - (1 - a) * key[1]) * ia;
      b = (b - (1 - a) * key[2]) * ia;
    }
    const mx = Math.max(r, b);
    if (g > mx) g = mx + (g - mx) * (a < 0.999 ? 0.05 : 0.22);
    if (spill && a > 0) [r, g, b] = hueDespill(r, g, b, spill);
    data[i] = clamp(r, 0, 255);
    data[i + 1] = clamp(g, 0, 255);
    data[i + 2] = clamp(b, 0, 255);
    data[i + 3] = a * 255;
  }
  removeSpecks(img);
}

/**
 * Per-image spill that the green-dominance despill misses: olive / yellow-green
 * casts where green is not the largest channel (Clawd's feet, kelp_b's leaves,
 * Voltz's spark glow). Pixels whose hue falls in [lo, hi] degrees are pulled
 * toward the subject's own palette: 'warm' bends them to orange-brown,
 * 'yellow' to clean yellow (keeps the brightness of sparks).
 */
const SPILL = {
  portrait_clawd: { lo: 16, hi: 175, to: 'warm', k: 0.3 },
  portrait_whirl: { lo: 48, hi: 170, to: 'warm' },
  portrait_voltz: { lo: 64, hi: 160, to: 'yellow' },
  decor_kelp_b: { lo: 62, hi: 165, to: 'yellow' },
  decor_coral_a: { lo: 55, hi: 165, to: 'warm' },
  decor_coral_b: { lo: 55, hi: 165, to: 'warm' },
  decor_anemone: { lo: 62, hi: 160, to: 'warm' },
  decor_wreck: { lo: 62, hi: 160, to: 'warm' },
  decor_vent: { lo: 66, hi: 158, to: 'warm' },
  decor_rock_a: { lo: 66, hi: 160, to: 'neutral' },
};

function hueDespill(r, g, b, { lo, hi, to, k = 0.42 }) {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  const c = mx - mn;
  if (c < 6) return [r, g, b];
  let h;
  if (mx === r) h = 60 * (((g - b) / c) % 6);
  else if (mx === g) h = 60 * ((b - r) / c + 2);
  else h = 60 * ((r - g) / c + 4);
  if (h < 0) h += 360;
  const w = smooth(lo - 8, lo + 8, h) * (1 - smooth(hi - 8, hi + 8, h)) * smooth(0.06, 0.22, c / Math.max(1, mx));
  if (w <= 0) return [r, g, b];
  if (to === 'yellow') {
    // Yellow-green → yellow: lift red to green, trim green a touch.
    return [r + (Math.max(r, g) - r) * w, g - (g - Math.min(g, Math.max(r, g) * 0.97)) * w, b];
  }
  if (to === 'neutral') {
    const t = Math.min(g, Math.max(r, b));
    return [r, g + (t - g) * w, b];
  }
  // warm: green sits between blue and red like an orange-brown.
  const t = r > b ? Math.min(g, b + (r - b) * k) : Math.min(g, Math.max(r, b));
  return [r, g + (t - g) * w, b];
}

/** Clear tiny opaque islands (background noise) that are not part of the main subject. */
function removeSpecks(img) {
  const { w, h, data } = img;
  const seen = new Uint8Array(w * h);
  const minArea = Math.round(w * h * 0.0004);
  const stack = [];
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || data[s * 4 + 3] < 20) continue;
    const comp = [];
    stack.push(s);
    seen[s] = 1;
    while (stack.length) {
      const p = stack.pop();
      comp.push(p);
      const x = p % w, y = (p - x) / w;
      const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
      for (const q of nb) {
        if (q >= 0 && !seen[q] && data[q * 4 + 3] >= 20) {
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    if (comp.length < minArea) for (const p of comp) data[p * 4 + 3] = 0;
  }
}

function alphaBounds(img, thr = 8) {
  const { w, h, data } = img;
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 3] > thr) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return { x: 0, y: 0, w, h };
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

function crop(img, r) {
  const out = new Float32Array(r.w * r.h * 4);
  for (let y = 0; y < r.h; y++) {
    const sy = y + r.y;
    for (let x = 0; x < r.w; x++) {
      const sx = x + r.x;
      const o = (y * r.w + x) * 4;
      if (sx < 0 || sy < 0 || sx >= img.w || sy >= img.h) continue;
      const i = (sy * img.w + sx) * 4;
      for (let c = 0; c < 4; c++) out[o + c] = img.data[i + c];
    }
  }
  return { w: r.w, h: r.h, data: out };
}

/** Area-average downscale with premultiplied alpha (no dark/green fringes). */
function downscale(img, nw, nh) {
  const { w, h, data } = img;
  const out = new Float32Array(nw * nh * 4);
  const sx = w / nw, sy = h / nh;
  for (let oy = 0; oy < nh; oy++) {
    const y0 = Math.floor(oy * sy), y1 = Math.max(y0 + 1, Math.min(h, Math.floor((oy + 1) * sy)));
    for (let ox = 0; ox < nw; ox++) {
      const x0 = Math.floor(ox * sx), x1 = Math.max(x0 + 1, Math.min(w, Math.floor((ox + 1) * sx)));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          const i = (y * w + x) * 4;
          const al = data[i + 3] / 255;
          r += data[i] * al;
          g += data[i + 1] * al;
          b += data[i + 2] * al;
          a += al;
          n++;
        }
      }
      const o = (oy * nw + ox) * 4;
      if (a > 1e-4) {
        out[o] = r / a;
        out[o + 1] = g / a;
        out[o + 2] = b / a;
      }
      out[o + 3] = (a / n) * 255;
    }
  }
  return { w: nw, h: nh, data: out };
}

/** Draw `src` (straight alpha) over `dst` at (dx, dy). */
function composite(dst, src, dx, dy) {
  for (let y = 0; y < src.h; y++) {
    const ty = y + dy;
    if (ty < 0 || ty >= dst.h) continue;
    for (let x = 0; x < src.w; x++) {
      const tx = x + dx;
      if (tx < 0 || tx >= dst.w) continue;
      const i = (y * src.w + x) * 4;
      const o = (ty * dst.w + tx) * 4;
      const a = src.data[i + 3] / 255;
      const da = dst.data[o + 3] / 255;
      const oa = a + da * (1 - a);
      for (let c = 0; c < 3; c++) {
        dst.data[o + c] = oa > 0 ? (src.data[i + c] * a + dst.data[o + c] * da * (1 - a)) / oa : 0;
      }
      dst.data[o + 3] = oa * 255;
    }
  }
}

// ------------------------------------------------------------------ jobs

/**
 * Ratio of the wrap-around seam difference to the typical neighbour
 * difference, worst axis. ≈1 for a texture that already tiles.
 */
function seamRatio(img) {
  const { w, h, data } = img;
  const diff = (i, j) => Math.abs(data[i] - data[j]) + Math.abs(data[i + 1] - data[j + 1]) + Math.abs(data[i + 2] - data[j + 2]);
  let seamX = 0, innerX = 0, seamY = 0, innerY = 0;
  for (let y = 0; y < h; y++) {
    seamX += diff((y * w + w - 1) * 4, (y * w) * 4);
    for (const x of [w >> 2, w >> 1, (3 * w) >> 2]) innerX += diff((y * w + x) * 4, (y * w + x + 1) * 4) / 3;
  }
  for (let x = 0; x < w; x++) {
    seamY += diff(((h - 1) * w + x) * 4, x * 4);
    for (const y of [h >> 2, h >> 1, (3 * h) >> 2]) innerY += diff((y * w + x) * 4, ((y + 1) * w + x) * 4) / 3;
  }
  return Math.max(seamX / Math.max(1, innerX), seamY / Math.max(1, innerY));
}

/**
 * Seamless, lighting-flattened tile. Sources that already tile keep their
 * edges (wrap-aware flattening only); others get their edges crossfaded.
 */
function processTile(file, name, size, { flatten = true } = {}) {
  const probeImg = readRaw(file, 256, 256);
  const ratio = seamRatio(probeImg);
  if (ratio < 1.8) {
    const img = readRaw(file, size, size);
    if (flatten) flattenLighting(img, 0.85, true);
    log(`${name}: already tiles (seam ratio ${ratio.toFixed(2)})`);
    return [writeWebp(img, name, { q: 84 })];
  }
  const ov = Math.round(size * 0.22);
  const img = readRaw(file, size + ov, size + ov);
  if (flatten) flattenLighting(img, 0.92, false);
  log(`${name}: edges crossfaded (seam ratio ${ratio.toFixed(2)})`);
  return [writeWebp(makeSeamless(img, ov), name, { q: 84 })];
}

/**
 * Seamless film by mirror tiling: the centre half of the source (the part
 * without edge seams) in four mirrored quadrants. Same feature density per
 * texture unit as the full source; every edge matches by construction.
 */
function processMirrorTile(file, name, half) {
  const q = readRaw(file, half, half, 'crop=iw/2:ih/2:iw/4:ih/4');
  const S = half * 2;
  const out = { w: S, h: S, data: new Float32Array(S * S * 4) };
  for (let y = 0; y < S; y++) {
    const sy = y < half ? y : S - 1 - y;
    for (let x = 0; x < S; x++) {
      const sx = x < half ? x : S - 1 - x;
      const i = (sy * half + sx) * 4, o = (y * S + x) * 4;
      for (let c = 0; c < 4; c++) out.data[o + c] = q.data[i + c];
    }
  }
  log(`${name}: mirror-tiled ${S}²`);
  return [writeWebp(out, name, { q: 86 })];
}

const coverVf = (w, h) => `scale=${w}:${h}:force_original_aspect_ratio=increase:flags=lanczos,crop=${w}:${h}`;

/** Opaque 16:9 cover crop. */
function processCover(file, name, width, q = 84) {
  const height = Math.round((width * 9) / 16 / 2) * 2;
  const img = readRaw(file, width, height, coverVf(width, height));
  return [writeWebp(img, name, { q })];
}

/** Keyed image: square portrait (no trim) or trimmed decor prop. */
function keyed(file, { size, trim, pad = 0.03, spill = null }) {
  const { w: sw, h: sh } = probe(file);
  const work = 2 * size;
  const scale = work / Math.max(sw, sh);
  const ww = Math.max(2, Math.round(sw * scale)), wh = Math.max(2, Math.round(sh * scale));
  let img = readRaw(file, ww, wh);
  chromaKey(img, spill);
  if (trim) {
    const b = alphaBounds(img);
    const p = Math.round(Math.max(b.w, b.h) * pad);
    img = crop(img, { x: b.x - p, y: b.y - p, w: b.w + 2 * p, h: b.h + 2 * p });
  }
  const k = Math.min(1, size / Math.max(img.w, img.h));
  return downscale(img, Math.max(1, Math.round(img.w * k)), Math.max(1, Math.round(img.h * k)));
}

function processKeyed(file, name, opts) {
  return [writeWebp(keyed(file, opts), name, { q: 90, alpha: true })];
}

function processGeneric(file, name) {
  const { w, h } = probe(file);
  const k = Math.min(1, 1024 / Math.max(w, h));
  const img = readRaw(file, Math.round(w * k), Math.round(h * k));
  return [writeWebp(img, name, { q: 86, alpha: true })];
}

/** Icons from icon_app.png, or a composed fallback (keyed Clawd in a bubble on deep water). */
function processIcons(iconFile, clawdFile) {
  const S = 1024;
  let img;
  if (iconFile) {
    img = readRaw(iconFile, S, S, coverVf(S, S));
  } else {
    img = { w: S, h: S, data: new Float32Array(S * S * 4) };
    paintIconBackground(img);
    if (clawdFile) {
      const c = keyed(clawdFile, { size: 560, trim: true, pad: 0.02 });
      composite(img, c, Math.round((S - c.w) / 2), Math.round((S - c.h) / 2 + 30));
    }
    paintBubbleGloss(img);
  }
  return [
    writePngOut(downscale(img, 512, 512), 'icon_512'),
    writePngOut(downscale(img, 192, 192), 'icon_192'),
    writePngOut(downscale(img, 180, 180), 'icon_180'),
  ];
}

function paintIconBackground(img) {
  const { w, h, data } = img;
  const top = [38, 170, 200], bot = [6, 40, 72];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x / w - 0.5, v = y / h - 0.5;
      const t = clamp(y / h, 0, 1);
      const glow = Math.exp(-((u + 0.1) ** 2 + (v + 0.35) ** 2) * 5) * 0.5;
      const i = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) data[i + c] = clamp(top[c] * (1 - t) + bot[c] * t + glow * 120, 0, 255);
      // Soft rays.
      const ray = Math.max(0, Math.sin((x + y * 0.4) * 0.018) * Math.sin((x + y * 0.4) * 0.007 + 1)) * (1 - t) * 26;
      for (let c = 0; c < 3; c++) data[i + c] = clamp(data[i + c] + ray, 0, 255);
      data[i + 3] = 255;
    }
  }
}

/** A soap bubble around the centre: rim ring with iridescent tint and a big specular. */
function paintBubbleGloss(img) {
  const { w, h, data } = img;
  const cx = w / 2, cy = h / 2 + 10, R = w * 0.4;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - cx, dy = y - cy;
      const d = Math.hypot(dx, dy) / R;
      if (d > 1.06) continue;
      const i = (y * w + x) * 4;
      const ang = Math.atan2(dy, dx);
      const rim = smooth(0.78, 1.0, d) * (1 - smooth(1.0, 1.04, d));
      const film = [0.5 + 0.5 * Math.sin(ang * 2 + 0), 0.5 + 0.5 * Math.sin(ang * 2 + 2.1), 0.5 + 0.5 * Math.sin(ang * 2 + 4.2)];
      const body = d < 1 ? 0.1 : 0;
      for (let c = 0; c < 3; c++) {
        const add = rim * (150 + 105 * film[c]) * 0.75 + body * 255 * 0.35;
        data[i + c] = clamp(data[i + c] * (1 - rim * 0.4) + add, 0, 255);
      }
      // Specular highlight top-left.
      const sx = (x - (cx - R * 0.45)) / (R * 0.26), sy = (y - (cy - R * 0.52)) / (R * 0.15);
      const rot = Math.hypot(sx * 0.85 + sy * 0.5, -sx * 0.5 + sy * 0.85);
      const spec = 1 - smooth(0.55, 1, rot);
      const spec2 = 1 - smooth(0.4, 1, Math.hypot(x - (cx + R * 0.55), y - (cy + R * 0.5)) / (R * 0.07));
      for (let c = 0; c < 3; c++) data[i + c] = clamp(data[i + c] + (spec * 0.85 + spec2 * 0.6) * 255, 0, 255);
    }
  }
}

/**
 * Social card 1200×630: cover crop, the left side darkened (the art leaves it
 * as open water for text), then the title set in Fredoka through headless
 * Chromium (Playwright, already a dev dependency). Without Playwright the
 * darkened art is written as is.
 */
/** Bump when the card layout changes: re-renders only the og card. */
const OG_LAYOUT = 2;

async function processOg(file) {
  const width = 1200, height = 630;
  const img = readRaw(file, width, height, coverVf(width, height));
  const { w, h, data } = img;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const u = x / w, v = y / h;
      // Strong on the left 40 %, easing out by 62 %; a little deeper at the top.
      const k = 1 - 0.62 * (1 - smooth(0.22, 0.62, u)) * (0.85 + 0.15 * (1 - v));
      const i = (y * w + x) * 4;
      data[i] *= k * 0.92;
      data[i + 1] *= k * 0.98;
      data[i + 2] *= k;
    }
  }
  const png = join(TMP, 'og_base.png');
  writePng(img, png);
  const file2 = 'og_card.jpg';
  const titled = await titleCard(png, join(TMP, 'og_titled.png'), width, height).catch((e) => {
    warn(`og card title skipped: ${e.message}`);
    return null;
  });
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', titled ?? png, '-q:v', '3', '-pix_fmt', 'yuvj444p', join(OUT, file2)]);
  return [file2];
}

async function titleCard(bgPng, outPng, width, height) {
  let chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    throw new Error('playwright not installed');
  }
  const font = (wgt) => readFileSync(join(ROOT, 'node_modules', '@fontsource', 'fredoka', 'files', `fredoka-latin-${wgt}-normal.woff2`)).toString('base64');
  const bg = readFileSync(bgPng).toString('base64');
  const html = `<!doctype html><html><head><style>
@font-face { font-family: F; font-weight: 700; src: url(data:font/woff2;base64,${font(700)}) format('woff2'); }
@font-face { font-family: F; font-weight: 500; src: url(data:font/woff2;base64,${font(500)}) format('woff2'); }
html, body { margin: 0; width: ${width}px; height: ${height}px; overflow: hidden; }
body { background: url(data:image/png;base64,${bg}) 0 0 / ${width}px ${height}px; font-family: F; }
.t { position: absolute; left: 60px; top: 176px; width: 440px; }
.a { font-weight: 700; font-size: 58px; line-height: 1; color: #ff9a6e; letter-spacing: 0.01em;
  text-shadow: 0 3px 0 #8a3a22, 0 8px 22px rgba(0,10,20,.55); }
.b { font-weight: 700; font-size: 88px; white-space: nowrap; line-height: 0.98; color: #e9fdff; letter-spacing: 0.02em; margin-top: 6px;
  background: linear-gradient(#ffffff, #9fe9ff 70%, #5cc8f0); -webkit-background-clip: text; background-clip: text; color: transparent;
  filter: drop-shadow(0 4px 0 #0b4b6e) drop-shadow(0 10px 24px rgba(0,10,20,.6)); }
.c { margin-top: 24px; font-weight: 500; font-size: 28px; color: #cdeff6; letter-spacing: 0.04em; text-shadow: 0 2px 10px rgba(0,10,20,.7); }
.d { margin-top: 10px; font-weight: 500; font-size: 17px; color: rgba(205,239,246,.62); letter-spacing: 0.06em; }
</style></head><body><div class="t"><div class="a">Clawd's</div><div class="b">DEEP DIVE</div>
<div class="c">Shove bubbles. Squish fish.</div><div class="d">A free browser arcade game · unofficial fan game</div></div></body></html>`;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    await page.setContent(html);
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: outPng, type: 'png' });
  } finally {
    await browser.close();
  }
  return outPng;
}

// ------------------------------------------------------------------ driver

function loadCache() {
  try {
    return JSON.parse(readFileSync(CACHE_FILE, 'utf8'));
  } catch {
    return {};
  }
}

function saveCache() {
  mkdirSync(dirname(CACHE_FILE), { recursive: true });
  writeFileSync(CACHE_FILE, JSON.stringify(cache, null, 1));
}

function stamp(files) {
  return files
    .filter(Boolean)
    .map((f) => {
      const s = statSync(f);
      return `${basename(f)}:${s.size}:${Math.round(s.mtimeMs)}`;
    })
    .join('|') + `|v${VERSION}|webp${hasCwebp ? 1 : 0}`;
}

/** Run `fn` unless the stamp of its inputs is unchanged and all its outputs exist. */
async function job(id, inputs, fn, salt = '') {
  const st = stamp(inputs) + salt;
  const prev = cache[id];
  if (!FORCE && prev && prev.stamp === st && prev.outputs.every((f) => existsSync(join(OUT, f)))) {
    return { id, outputs: prev.outputs, skipped: true };
  }
  const t0 = Date.now();
  const outputs = await fn();
  if (prev) for (const f of prev.outputs) if (!outputs.includes(f)) rmSync(join(OUT, f), { force: true });
  cache[id] = { stamp: st, outputs };
  log(`${id} → ${outputs.join(', ')} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
  return { id, outputs, skipped: false };
}

async function main() {
  const sources = existsSync(SRC) ? readdirSync(SRC).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)).sort() : [];
  const src = (n) => {
    const f = sources.find((s) => s.replace(/\.[^.]+$/, '') === n);
    return f ? join(SRC, f) : null;
  };
  const done = [];
  const live = new Set();

  for (const f of sources) {
    const name = f.replace(/\.[^.]+$/, '');
    const file = join(SRC, f);
    if (ONLY && !name.startsWith(ONLY)) {
      live.add(name);
      continue;
    }
    let fn = null;
    if (/^seabed_/.test(name)) fn = () => processTile(file, name, 1024);
    else if (name === 'bubble_film') fn = () => processMirrorTile(file, name, 512);
    else if (/^vista_/.test(name)) fn = () => processCover(file, name, 2048, 82);
    else if (name === 'keyart_title') fn = () => processCover(file, name, 2560, 86);
    else if (/^portrait_/.test(name)) fn = () => processKeyed(file, name, { size: 512, trim: false, spill: SPILL[name] });
    else if (/^decor_/.test(name)) fn = () => processKeyed(file, name, { size: 512, trim: true, spill: SPILL[name] });
    else if (name === 'icon_app' || name === 'og_card') continue; // handled below
    else {
      warn(`unknown source ${f}: generic ≤1024 webp`);
      fn = () => processGeneric(file, name);
    }
    live.add(name);
    try {
      done.push(await job(name, [file], fn));
    } catch (e) {
      warn(`${f} failed: ${e.message}`);
    }
  }

  // Page icons: icon_app.png, else composed from the Clawd portrait (else a plain bubble).
  try {
    const iconSrc = src('icon_app');
    const clawd = src('portrait_clawd');
    live.add('icons');
    done.push(await job('icons', [iconSrc, clawd], () => processIcons(iconSrc, iconSrc ? null : clawd)));
  } catch (e) {
    warn(`icons failed: ${e.message}`);
  }
  // Social card: og_card.png, else the key art, else the shallows vista.
  const ogSrc = src('og_card') ?? src('keyart_title') ?? src('vista_shallows');
  if (ogSrc) {
    live.add('og');
    try {
      done.push(await job('og', [ogSrc], () => processOg(ogSrc), `|og${OG_LAYOUT}`));
    } catch (e) {
      warn(`og card failed: ${e.message}`);
    }
  }

  // Remove outputs whose source disappeared.
  for (const id of Object.keys(cache)) {
    if (live.has(id)) continue;
    for (const f of cache[id].outputs) rmSync(join(OUT, f), { force: true });
    log(`${id}: source gone, removed ${cache[id].outputs.join(', ')}`);
    delete cache[id];
  }
  saveCache();

  const images = readdirSync(OUT).filter((f) => IMAGE_EXT.test(f)).sort();
  const manifest = JSON.stringify({ images }, null, 2) + '\n';
  const mPath = join(OUT, 'manifest.json');
  const prev = existsSync(mPath) ? readFileSync(mPath, 'utf8') : '';
  if (prev !== manifest) writeFileSync(mPath, manifest);

  const skipped = done.filter((d) => d.skipped).length;
  let bytes = 0;
  for (const f of images) bytes += statSync(join(OUT, f)).size;
  log(`${done.length - skipped} processed, ${skipped} unchanged; manifest lists ${images.length} images (${(bytes / 1048576).toFixed(1)} MB)${hasCwebp ? '' : ' [cwebp missing: PNG output]'}`);
  const missing = [
    ...['shallows', 'reef', 'wreck', 'abyss'].flatMap((b) => [`seabed_${b}`, `vista_${b}`]),
    'keyart_title', 'bubble_film', 'icon_app', 'og_card',
    ...['clawd', 'gnasher', 'voltz', 'spitz', 'whirl'].map((p) => `portrait_${p}`),
    ...['kelp_a', 'kelp_b', 'coral_a', 'coral_b', 'rock_a', 'anemone', 'wreck', 'vent'].map((d) => `decor_${d}`),
  ].filter((n) => !src(n));
  if (missing.length) log(`not in art/source yet (procedural fallbacks in game): ${missing.join(', ')}`);
}

try {
  await main();
} finally {
  rmSync(TMP, { recursive: true, force: true });
}
