/**
 * src/render/bubbles/raster.ts — tiny procedural texture toolkit shared by the
 * bubbles and fx modules (owner: bubbles+fx).
 *
 * - `pixelTexture` runs a JS "fragment shader" over every pixel and uploads
 *   the result as a PREMULTIPLIED texture. Because it is premultiplied, a
 *   pixel may carry colour with little or no alpha: under Pixi's normal
 *   (premultiplied) blending that adds light, so highlights and glows can
 *   bloom without switching to an additive blend mode (which would break
 *   sprite batching between bubbles).
 * - `canvasTexture` draws vector art with Canvas 2D (gradients, paths, text).
 *
 * Both are rendered once at TEX_RES texels per logical pixel (crisp up to a
 * 4× effective scale, e.g. 2560×1440 at dpr 2) with mipmaps for small sizes.
 * The returned textures have `resolution = TEX_RES`, so a sprite at scale 1
 * is exactly `size` logical px.
 */

import { BufferImageSource, CanvasSource, RenderTexture, Sprite, Texture, type Renderer } from 'pixi.js';

export const TEX_RES = 4;

/** out = [r, g, b, a], premultiplied, values 0..1 (rgb may exceed a for additive light). */
export type PixelFn = (x: number, y: number, out: Float32Array) => void;

/**
 * Texture of `w`×`h` logical px; `fn` receives logical coordinates relative to
 * the texture centre. `res` texels per logical px.
 */
export function pixelTexture(w: number, h: number, fn: PixelFn, res = TEX_RES, label?: string): Texture {
  const pw = Math.ceil(w * res);
  const ph = Math.ceil(h * res);
  const data = new Uint8Array(pw * ph * 4);
  const out = new Float32Array(4);
  const hx = pw / 2;
  const hy = ph / 2;
  for (let j = 0; j < ph; j++) {
    const y = (j + 0.5 - hy) / res;
    for (let i = 0; i < pw; i++) {
      const x = (i + 0.5 - hx) / res;
      out[0] = out[1] = out[2] = out[3] = 0;
      fn(x, y, out);
      const a = clamp01(out[3]);
      const k = (j * pw + i) * 4;
      // Premultiplied: colour can exceed alpha (additive light) but not 1.
      data[k] = Math.round(clamp01(out[0]) * 255);
      data[k + 1] = Math.round(clamp01(out[1]) * 255);
      data[k + 2] = Math.round(clamp01(out[2]) * 255);
      data[k + 3] = Math.round(a * 255);
    }
  }
  // Pixi's WebGL buffer upload ignores `resolution`, so upload at 1:1 and
  // bake into a render texture with the wanted resolution (premultiplied
  // values, additive light included, survive normal blending onto a clear target).
  const source = new BufferImageSource({
    resource: data,
    width: pw,
    height: ph,
    format: 'rgba8unorm',
    alphaMode: 'premultiplied-alpha',
    scaleMode: 'linear',
    label,
  });
  const raw = new Texture({ source, label });
  if (!bakeRenderer) return raw;
  const rt = RenderTexture.create({ width: pw / res, height: ph / res, resolution: res, autoGenerateMipmaps: true, label });
  const sp = new Sprite(raw);
  sp.scale.set(1 / res);
  bakeRenderer.render({ container: sp, target: rt, clear: true, clearColor: [0, 0, 0, 0] });
  rt.source.updateMipmaps();
  sp.destroy();
  // Free the upload texture's GPU memory a little later (after the bake has
  // surely executed). `unload` rather than `destroy`: WebGPU keeps the source
  // in a cached bind group, and destroying a bound source logs a warning.
  retired.push(raw);
  if (!retireTimer) {
    retireTimer = setTimeout(() => {
      retireTimer = 0;
      for (const t of retired.splice(0)) t.source.unload();
    }, 2000);
  }
  return rt;
}

const retired: Texture[] = [];
let retireTimer: ReturnType<typeof setTimeout> | 0 = 0;

let bakeRenderer: Renderer | null = null;

/** Must be called once before building pixel textures (render modules pass ctx.app.renderer). */
export function setBakeRenderer(r: Renderer): void {
  bakeRenderer = r;
}

/** Canvas 2D texture of `w`×`h` logical px; the context is pre-scaled and its origin is the centre. */
export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void, res = TEX_RES, label?: string): Texture {
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(w * res);
  canvas.height = Math.ceil(h * res);
  const g = canvas.getContext('2d')!;
  g.scale(res, res);
  g.translate(w / 2, h / 2);
  g.lineJoin = 'round';
  g.lineCap = 'round';
  draw(g);
  const source = new CanvasSource({ resource: canvas, resolution: res, autoGenerateMipmaps: true, scaleMode: 'linear', label });
  return new Texture({ source, label });
}

// ------------------------------------------------------------------ maths

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
}

export function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** Porter-Duff "over" of a straight-alpha colour onto a premultiplied accumulator. */
export function over(acc: Float32Array, r: number, g: number, b: number, a: number): void {
  if (a <= 0) return;
  const k = 1 - a;
  acc[0] = r * a + acc[0] * k;
  acc[1] = g * a + acc[1] * k;
  acc[2] = b * a + acc[2] * k;
  acc[3] = a + acc[3] * k;
}

/** Additive light (no coverage): rgb += c * a. */
export function addLight(acc: Float32Array, r: number, g: number, b: number, a: number): void {
  if (a <= 0) return;
  acc[0] += r * a;
  acc[1] += g * a;
  acc[2] += b * a;
}

export function rgb(hex: number): [number, number, number] {
  return [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
}

export function css(hex: number, a = 1): string {
  const [r, g, b] = rgb(hex);
  return `rgba(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)},${a})`;
}

export function lerpColor(a: number, b: number, t: number): number {
  const [ar, ag, ab] = rgb(a);
  const [br, bg, bb] = rgb(b);
  const r = Math.round(mix(ar, br, t) * 255);
  const g = Math.round(mix(ag, bg, t) * 255);
  const bl = Math.round(mix(ab, bb, t) * 255);
  return (r << 16) | (g << 8) | bl;
}

// ------------------------------------------------------------------ noise

function hash2(ix: number, iy: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Smooth value noise in 0..1. */
export function vnoise(x: number, y: number, seed = 0): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy, seed);
  const b = hash2(ix + 1, iy, seed);
  const c = hash2(ix, iy + 1, seed);
  const d = hash2(ix + 1, iy + 1, seed);
  return mix(mix(a, b, ux), mix(c, d, ux), uy);
}

export function fbm(x: number, y: number, seed = 0, oct = 4): number {
  let s = 0;
  let amp = 0.5;
  let norm = 0;
  for (let i = 0; i < oct; i++) {
    s += vnoise(x, y, seed + i * 17) * amp;
    norm += amp;
    x = x * 2.03 + 11.7;
    y = y * 2.03 - 5.3;
    amp *= 0.5;
  }
  return s / norm;
}

/** Deterministic PRNG for procedural art (never the sim RNG). */
export function prng(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return (s >>> 0) / 4294967296;
  };
}
