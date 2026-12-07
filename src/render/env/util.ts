/**
 * src/render/env/util.ts — small helpers for the environment renderer
 * (colour maths, a cosmetic RNG, soft dot textures). Owner: environment agent.
 */

import { Texture } from 'pixi.js';

export function lerp(a: number, b: number, k: number): number {
  return a + (b - a) * k;
}

export function lerpColor(a: number, b: number, k: number): number {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return (Math.round(ar + (br - ar) * k) << 16) | (Math.round(ag + (bg - ag) * k) << 8) | Math.round(ab + (bb - ab) * k);
}

export function mulColor(a: number, b: number): number {
  const r = (((a >> 16) & 255) * ((b >> 16) & 255)) / 255;
  const g = (((a >> 8) & 255) * ((b >> 8) & 255)) / 255;
  const bl = ((a & 255) * (b & 255)) / 255;
  return (Math.round(r) << 16) | (Math.round(g) << 8) | Math.round(bl);
}

export function rgb01(c: number): [number, number, number] {
  return [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255];
}

export function smoothstep(a: number, b: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

/** Cosmetic RNG (mulberry32): render-only randomness, never touches the sim. */
export function makeRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Canvas-backed texture (for procedural art drawn with the 2D canvas API). */
export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): Texture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (g) draw(g);
  return Texture.from(c);
}

let dotTex: Texture | null = null;
/** A 64 px radial soft dot (white, premultiplied falloff). */
export function softDot(): Texture {
  if (dotTex) return dotTex;
  dotTex = canvasTexture(64, 64, (g) => {
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, 'rgba(255,255,255,1)');
    grd.addColorStop(0.35, 'rgba(255,255,255,0.55)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
  });
  return dotTex;
}

let ringTex: Texture | null = null;
/** A 64 px bubble ring with a little specular (for rising bubble streams). */
export function bubbleRing(): Texture {
  if (ringTex) return ringTex;
  ringTex = canvasTexture(64, 64, (g) => {
    const grd = g.createRadialGradient(32, 32, 18, 32, 32, 30);
    grd.addColorStop(0, 'rgba(255,255,255,0.08)');
    grd.addColorStop(0.75, 'rgba(255,255,255,0.35)');
    grd.addColorStop(0.92, 'rgba(255,255,255,0.9)');
    grd.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grd;
    g.beginPath();
    g.arc(32, 32, 30, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = 'rgba(255,255,255,0.95)';
    g.beginPath();
    g.ellipse(23, 22, 6, 4, -0.6, 0, Math.PI * 2);
    g.fill();
  });
  return ringTex;
}

let fishTex: Texture | null = null;
/** Tiny fish silhouette (white; tint it) facing right. */
export function fishSilhouette(): Texture {
  if (fishTex) return fishTex;
  fishTex = canvasTexture(48, 24, (g) => {
    g.fillStyle = '#fff';
    g.beginPath();
    g.ellipse(26, 12, 15, 7, 0, 0, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.moveTo(13, 12);
    g.lineTo(2, 4);
    g.lineTo(4, 12);
    g.lineTo(2, 20);
    g.closePath();
    g.fill();
  });
  return fishTex;
}
