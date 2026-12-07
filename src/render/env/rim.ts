/**
 * src/render/env/rim.ts — the springy arena rim (port of field_layers.gd
 * mode 1): one 1D wave spring per edge, samples every 20 px, corners pinned.
 * Thumped by Clawd ('wallThump') and by bubbles hitting a wall ('impact').
 * Owner: environment agent.
 */

import { Container, Graphics, Sprite } from 'pixi.js';
import { FIELD_H, FIELD_W } from '../../sim/constants';
import type { WallSide } from '../../sim/events';
import type { Vec2 } from '../../sim/types';
import { softDot } from './util';

const SPACING = 20;
const STIFF_LAP = 900; // neighbour coupling
const STIFF_HOME = 160; // pull back to rest
const DAMP = 7;
const MAX_DISP = 30;
/**
 * Side edges sit only ~14 px from the UI panels at 16:9, so their outward
 * bulge is soft-limited to this many px (inward keeps the full range) and the
 * wobble never slides under a panel.
 */
const SIDE_OUT = 8;
const SIDES: WallSide[] = ['top', 'right', 'bottom', 'left'];

interface Edge {
  len: number;
  d: Float32Array;
  v: Float32Array;
}

export interface RimColors {
  band: number;
  light: number;
  dark: number;
}

export interface Rim {
  root: Container;
  thump(side: WallSide, at: Vec2, strength?: number): void;
  /** Glow pulse (0..1+) e.g. on captures. */
  flash(amount: number): void;
  update(dt: number, t: number, colors: RimColors, hurry: number): void;
  reset(): void;
}

export function createRim(): Rim {
  const root = new Container({ label: 'env.rim' });
  const shadow = new Graphics();
  const band = new Graphics();
  const glow = new Graphics();
  glow.blendMode = 'add';
  const corners = new Container();
  root.addChild(shadow, band, glow, corners);

  const edges: Edge[] = [0, 1, 2, 3].map((e) => {
    const len = e % 2 === 0 ? FIELD_W : FIELD_H;
    const n = Math.round(len / SPACING) + 1;
    return { len, d: new Float32Array(n), v: new Float32Array(n) };
  });

  // Corner orbs: small glossy beads that hide the joins.
  const orbs: Sprite[] = [];
  for (let i = 0; i < 4; i++) {
    const glow = new Sprite(softDot());
    glow.anchor.set(0.5);
    glow.width = glow.height = 44;
    glow.alpha = 0.5;
    glow.blendMode = 'add';
    orbs.push(glow);
    corners.addChild(glow);
  }
  const cornerG = new Graphics();
  corners.addChild(cornerG);

  let flashAmt = 0;
  let quiet = true;
  let lastKey = '';

  function point(e: number, i: number, out: { x: number; y: number }): void {
    const s = Math.min(i * SPACING, edges[e].len);
    let d = edges[e].d[i];
    if ((e === 1 || e === 3) && d > 0) d = SIDE_OUT * Math.tanh(d / SIDE_OUT);
    switch (e) {
      case 0: out.x = s; out.y = -d; break;
      case 1: out.x = FIELD_W + d; out.y = s; break;
      case 2: out.x = FIELD_W - s; out.y = FIELD_H + d; break;
      default: out.x = -d; out.y = FIELD_H - s; break;
    }
  }

  const pts: number[] = [];
  const tmp = { x: 0, y: 0 };

  function buildPath(offset: number): number[] {
    pts.length = 0;
    for (let e = 0; e < 4; e++) {
      const n = edges[e].d.length;
      for (let i = 0; i < n - 1; i++) {
        point(e, i, tmp);
        // Offset along the edge normal (outward +).
        const nx = e === 1 ? 1 : e === 3 ? -1 : 0;
        const ny = e === 0 ? -1 : e === 2 ? 1 : 0;
        pts.push(tmp.x + nx * offset, tmp.y + ny * offset);
      }
    }
    return pts;
  }

  function strokeLoop(g: Graphics, offset: number, width: number, color: number, alpha: number): void {
    const p = buildPath(offset);
    g.moveTo(p[0], p[1]);
    for (let i = 2; i < p.length; i += 2) g.lineTo(p[i], p[i + 1]);
    g.closePath();
    g.stroke({ width, color, alpha, join: 'round', cap: 'round' });
  }

  return {
    root,
    thump(side, at, strength = 1) {
      const e = SIDES.indexOf(side);
      if (e < 0) return;
      const edge = edges[e];
      const n = edge.d.length;
      for (let i = 1; i < n - 1; i++) {
        const s = i * SPACING;
        // Position along the edge in arena px for this sample.
        let px: number, py: number;
        switch (e) {
          case 0: px = s; py = 0; break;
          case 1: px = FIELD_W; py = s; break;
          case 2: px = FIELD_W - s; py = FIELD_H; break;
          default: px = 0; py = FIELD_H - s; break;
        }
        const dx = px - at.x, dy = py - at.y;
        const dist2 = dx * dx + dy * dy;
        edge.v[i] += 520 * strength * Math.exp(-dist2 / (2 * 70 * 70));
      }
      quiet = false;
    },
    flash(amount) {
      flashAmt = Math.max(flashAmt, amount);
    },
    update(dt, t, colors, hurry) {
      // Fixed small substeps keep the stiff springs stable at any frame rate.
      if (dt > 0 && !quiet) {
        const steps = Math.min(8, Math.max(1, Math.ceil(dt / (1 / 120))));
        const h = dt / steps;
        let energy = 0;
        for (let s = 0; s < steps; s++) {
          for (const edge of edges) {
            const { d, v } = edge;
            const n = d.length;
            for (let i = 1; i < n - 1; i++) {
              const lap = d[i - 1] - d[i] + (d[i + 1] - d[i]);
              v[i] += (lap * STIFF_LAP - d[i] * STIFF_HOME - v[i] * DAMP) * h;
            }
            for (let i = 1; i < n - 1; i++) {
              d[i] = Math.max(-MAX_DISP, Math.min(MAX_DISP, d[i] + v[i] * h));
              if (s === steps - 1) energy += Math.abs(d[i]) + Math.abs(v[i]) * 0.02;
            }
          }
        }
        if (energy < 0.05) {
          for (const edge of edges) {
            edge.d.fill(0);
            edge.v.fill(0);
          }
          quiet = true;
        }
      }
      flashAmt = Math.max(0, flashAmt - dt * 1.6);

      const pulse = 0.5 + 0.5 * Math.sin(t * 1.5);
      const hurryPulse = hurry * (0.5 + 0.5 * Math.sin(t * 6));
      const glowA = Math.min(1, 0.5 + 0.22 * pulse + flashAmt * 0.6 + hurryPulse * 0.3);
      const bandColor = hurry > 0 ? mixColor(colors.band, 0xff6a5a, hurryPulse * 0.75) : colors.band;
      glow.alpha = glowA * 0.75;
      for (const o of orbs) o.alpha = 0.25 + glowA * 0.35;
      const key = `${bandColor}|${colors.light}|${colors.dark}`;
      if (quiet && key === lastKey) return;
      lastKey = key;

      shadow.clear();
      // Soft outer shadow onto the surroundings and a faint inner shade on the floor.
      strokeLoop(shadow, 16, 10, colors.dark, 0.06);
      strokeLoop(shadow, 12, 10, colors.dark, 0.1);
      strokeLoop(shadow, 8, 8, colors.dark, 0.16);
      strokeLoop(shadow, -5, 8, colors.dark, 0.12);
      // A glassy tube: dark lip, coloured body, a lighter core and a crisp
      // specular line on the outer half.
      band.clear();
      strokeLoop(band, 3.5, 10, colors.dark, 0.95);
      strokeLoop(band, 3.5, 7, bandColor, 1);
      strokeLoop(band, 3.0, 3.2, mixColor(bandColor, colors.light, 0.45), 0.9);
      strokeLoop(band, 5.2, 1.4, colors.light, 0.85);
      // Inner edge line: a crisp, slightly dark separation from the floor.
      strokeLoop(band, -1.6, 1.2, colors.dark, 0.55);
      // Additive glow (alpha pulses): a soft halo and a bright inner hairline.
      glow.clear();
      strokeLoop(glow, 3, 18, bandColor, 0.1);
      strokeLoop(glow, 1.2, 2.2, colors.light, 0.55);

      // Corner beads.
      cornerG.clear();
      const cs = [
        [0, 0],
        [FIELD_W, 0],
        [FIELD_W, FIELD_H],
        [0, FIELD_H],
      ];
      for (let i = 0; i < 4; i++) {
        const [x, y] = cs[i];
        const ox = x === 0 ? -3.5 : 3.5, oy = y === 0 ? -3.5 : 3.5;
        cornerG.circle(x + ox, y + oy, 9.5).fill({ color: colors.dark, alpha: 0.95 });
        cornerG.circle(x + ox, y + oy, 7.5).fill({ color: bandColor });
        cornerG.circle(x + ox + 0.8, y + oy + 1, 5).fill({ color: mixColor(bandColor, colors.dark, 0.25), alpha: 0.6 });
        cornerG.circle(x + ox - 2.2, y + oy - 2.4, 2.6).fill({ color: colors.light, alpha: 0.95 });
        orbs[i].position.set(x + ox, y + oy);
        orbs[i].tint = bandColor;
      }
    },
    reset() {
      for (const edge of edges) {
        edge.d.fill(0);
        edge.v.fill(0);
      }
      quiet = true;
      lastKey = '';
      flashAmt = 0;
    },
  };
}

function mixColor(a: number, b: number, k: number): number {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return (Math.round(ar + (br - ar) * k) << 16) | (Math.round(ag + (bg - ag) * k) << 8) | Math.round(ab + (bb - ab) * k);
}
