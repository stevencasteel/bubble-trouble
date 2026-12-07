/**
 * src/render/env/vista.ts — the side-view scene behind the arena and panels:
 * `vista_<biome>` art, or a procedural canvas painting with the same mood.
 * Owner: environment agent.
 */

import type { Texture } from 'pixi.js';
import type { AssetStore } from '../assets';
import type { BiomeId } from '../../sim/types';
import { LOOKS } from './biomes';
import { canvasTexture, makeRng } from './util';

const fallback = new Map<BiomeId, Texture>();

export async function vistaTexture(assets: AssetStore, biome: BiomeId): Promise<Texture> {
  const tex = await assets.get(`vista_${biome}`);
  if (tex) return tex;
  let fb = fallback.get(biome);
  if (!fb) {
    fb = paintVista(biome);
    fallback.set(biome, fb);
  }
  return fb;
}

const hex = (c: number, a = 1) => `rgba(${(c >> 16) & 255},${(c >> 8) & 255},${c & 255},${a})`;

function paintVista(biome: BiomeId): Texture {
  const look = LOOKS[biome];
  const W = 1280, H = 720;
  return canvasTexture(W, H, (g) => {
    const rnd = makeRng(biome.charCodeAt(0) * 97 + biome.length);
    // Water.
    const water = g.createLinearGradient(0, 0, 0, H);
    water.addColorStop(0, hex(look.waterTop));
    water.addColorStop(1, hex(look.waterBottom));
    g.fillStyle = water;
    g.fillRect(0, 0, W, H);
    // Surface glow.
    const sun = g.createRadialGradient(W * 0.5, -60, 10, W * 0.5, -60, 620);
    sun.addColorStop(0, hex(look.rays, biome === 'abyss' ? 0.12 : 0.55));
    sun.addColorStop(1, hex(look.rays, 0));
    g.fillStyle = sun;
    g.fillRect(0, 0, W, H);
    // Light shafts.
    if (biome !== 'abyss') {
      g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < 9; i++) {
        const x = W * (0.18 + rnd() * 0.64);
        const w = 30 + rnd() * 90;
        const grd = g.createLinearGradient(0, 0, 0, H * 0.85);
        grd.addColorStop(0, hex(look.rays, 0.14 + rnd() * 0.08));
        grd.addColorStop(1, hex(look.rays, 0));
        g.fillStyle = grd;
        g.beginPath();
        g.moveTo(x, 0);
        g.lineTo(x + w, 0);
        g.lineTo(x + w * 2.2 + 140, H * 0.85);
        g.lineTo(x + 120, H * 0.85);
        g.closePath();
        g.fill();
      }
      g.globalCompositeOperation = 'source-over';
    }
    // Distant ridges, three layers, fading into the water colour.
    const ridge = (base: number, amp: number, col: string, seed: number) => {
      const r = makeRng(seed);
      const ph = [r() * 6, r() * 6, r() * 6];
      g.fillStyle = col;
      g.beginPath();
      g.moveTo(0, H);
      for (let x = 0; x <= W; x += 16) {
        const y = base - amp * (0.5 * Math.sin(x * 0.006 + ph[0]) + 0.3 * Math.sin(x * 0.017 + ph[1]) + 0.2 * Math.sin(x * 0.041 + ph[2]));
        g.lineTo(x, y);
      }
      g.lineTo(W, H);
      g.closePath();
      g.fill();
    };
    ridge(H * 0.62, 70, hex(look.waterBottom, 0.35), 3);
    ridge(H * 0.74, 60, hex(look.waterBottom, 0.55), 5);
    // Sand floor.
    const sand = g.createLinearGradient(0, H * 0.8, 0, H);
    const floorCol = biome === 'shallows' ? 0xd9c79a : biome === 'reef' ? 0x9fb8c8 : biome === 'wreck' ? 0x5a5180 : 0x1d3540;
    sand.addColorStop(0, hex(floorCol, 0.0));
    sand.addColorStop(0.3, hex(floorCol, 0.55));
    sand.addColorStop(1, hex(floorCol, 0.9));
    g.fillStyle = sand;
    g.fillRect(0, H * 0.8, W, H * 0.2);
    // Side silhouettes (kelp / coral / rock spires) framing the panels.
    const sil = hex(look.waterBottom, 0.75);
    for (const side of [0, 1]) {
      for (let i = 0; i < 7; i++) {
        const x = side === 0 ? rnd() * 220 : W - rnd() * 220;
        const h = 160 + rnd() * 320;
        g.strokeStyle = sil;
        g.lineWidth = 6 + rnd() * 8;
        g.lineCap = 'round';
        g.beginPath();
        g.moveTo(x, H + 10);
        g.bezierCurveTo(x + 30, H - h * 0.4, x - 30, H - h * 0.7, x + (rnd() - 0.5) * 40, H - h);
        g.stroke();
      }
    }
    // Bioluminescent specks in the deep.
    if (biome === 'abyss' || biome === 'wreck') {
      for (let i = 0; i < 140; i++) {
        const x = rnd() * W, y = rnd() * H;
        const r = 0.6 + rnd() * 1.8;
        g.fillStyle = hex(look.mote, 0.25 + rnd() * 0.5);
        g.beginPath();
        g.arc(x, y, r, 0, Math.PI * 2);
        g.fill();
      }
    }
  });
}
