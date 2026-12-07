/**
 * src/render/bubbles/textures.ts — every pre-rendered bubble texture: glass
 * bodies per kind, gloss, thin-film iridescence, shadows, glows, cracks and
 * the contents (dynamite, jewel, curled fish in eggs, bounce pips, prize
 * icons). Built once at startup; sprites share them so the whole board
 * batches. Owner: bubbles+fx.
 */

import { Texture } from 'pixi.js';
import { BUBBLE_R, BUBBLE_RIM, BUBBLE_TINT, ENEMY_INFO, EXTRA_COLORS, EXTRA_LETTERS, PALETTE } from '../../sim/constants';
import type { BubbleKind, EnemyKind } from '../../sim/types';
import { addLight, canvasTexture, clamp01, css, fbm, mix, over, pixelTexture, rgb, smoothstep } from './raster';

const R = BUBBLE_R;
/** Logical size of the square bubble textures (bubble radius 27 + margin). */
export const BUBBLE_TEX = 64;

/** Glass variants: the 7 bubble kinds plus trap and air bubbles. */
export type GlassKind = BubbleKind | 'trap' | 'air';

const GLASS_TINT: Record<GlassKind, { color: number; alpha: number; rim: number }> = {
  white: { color: 0xd2f6ff, alpha: 0.2, rim: 0x0b3a4e },
  blue: { color: 0x3a8cff, alpha: 0.66, rim: 0x06217a },
  purple: { color: 0xc64cff, alpha: 0.66, rim: 0x4a0a6b },
  dyn: { color: 0xffd9cc, alpha: 0.18, rim: 0x4a1d1a },
  bigdyn: { color: 0xf0ccff, alpha: 0.22, rim: 0x3a1650 },
  jewel: { color: 0xb3ffe0, alpha: 0.22, rim: 0x053d2e },
  egg: { color: 0xf6edd2, alpha: 0.3, rim: 0x3b3322 },
  trap: { color: 0xa8f4ff, alpha: 0.3, rim: 0x0d4c60 },
  air: { color: 0xe6fbff, alpha: 0.16, rim: 0x0d4c60 },
};
// Keep the sim palette as the source of truth where it defines colours.
for (const k of Object.keys(BUBBLE_TINT) as BubbleKind[]) {
  GLASS_TINT[k].rim = BUBBLE_RIM[k] === 0x0a3345 ? GLASS_TINT[k].rim : BUBBLE_RIM[k];
}

export interface BubbleTextures {
  glass: Record<GlassKind, Texture>;
  gloss: Texture;
  film: [Texture, Texture];
  shadow: Texture;
  glow: Texture;
  disc: Texture;
  ring: Texture;
  cracks: [Texture, Texture, Texture];
  dyn: Texture;
  bigdyn: Texture;
  jewel: Texture;
  jewelLocked: Texture;
  fish: Record<EnemyKind, Texture>;
  fishSil: Record<EnemyKind, Texture>;
  pip: { blue: Texture; purple: Texture };
  pipSocket: Texture;
  star: Texture;
  letters: Texture[];
  capture: Texture;
  invincible: Texture;
  bouncy: Texture;
  coin(value: number): Texture;
  stripes: Texture;
  streak: Texture;
  beam: Texture;
  /** Optional generated film (art/source/bubble_film) blended into the procedural one. */
}

// ------------------------------------------------------------------ glass

function glassBody(kind: GlassKind): Texture {
  const t = GLASS_TINT[kind];
  const [tr, tg, tb] = rgb(t.color);
  const [rr, rg, rb] = rgb(t.rim);
  const strong = t.alpha > 0.4;
  const px1 = 1 / (R * 4); // one texel in units of R
  // Deep rim colour: the dark environment the sphere's edge reflects. It is
  // subtractive ("over"), so the glass keeps its shape on bright seabeds too.
  const dr = mix(rr, tr * 0.35, 0.35);
  const dg = mix(rg, tg * 0.35, 0.35);
  const db = mix(rb, tb * 0.35, 0.35);
  return pixelTexture(BUBBLE_TEX, BUBBLE_TEX, (x, y, acc) => {
    const px = x / R;
    const py = y / R;
    const r = Math.hypot(px, py);
    if (r > 1.02) return;
    const mask = 1 - smoothstep(1 - px1 * 2.5, 1 + px1 * 0.5, r);
    const z = Math.sqrt(Math.max(0, 1 - r * r));
    const fres = 1 - z;
    const side = px * 0.55 + py * 0.83; // + towards the lower right (away from the light)
    const nd = r > 1e-3 ? side / r : 0;
    // Body tint: clear centre, denser towards the rim (fresnel).
    const ta = Math.min(0.95, t.alpha * (strong ? 0.5 + 0.8 * fres ** 1.4 : 0.25 + 0.7 * fres ** 1.6));
    over(acc, tr, tg, tb, ta);
    // Fresnel darkening towards the rim: a soft, cool, darker ring (subtractive).
    const dark = smoothstep(0.42, 0.9, r) ** 1.6 * (1 - smoothstep(0.9, 0.93, r));
    over(acc, dr, dg, db, dark * (strong ? 0.3 : 0.32));
    // Volume: the lower right is in shade.
    const shade = smoothstep(-0.1, 1.0, side) * (strong ? 0.28 : 0.24) * (0.3 + 0.7 * fres);
    over(acc, rr * 0.5, rg * 0.5, rb * 0.5, shade);
    // A little light scattered inside so the bubble reads as glass, not a hole.
    addLight(acc, mix(tr, 1, 0.6), mix(tg, 1, 0.6), mix(tb, 1, 0.6), 0.015 + 0.02 * (1 - r));
    // Thin bright soap-film line just inside the rim, tinted.
    const band = Math.exp(-(((r - 0.865) / 0.03) ** 2));
    addLight(acc, mix(tr, 1, 0.45), mix(tg, 1, 0.45), mix(tb, 1, 0.45), band * (strong ? 0.14 : 0.1));
    // Light focused through the bubble: a crisp bright crescent inside the lower-right rim.
    const cres = Math.exp(-(((r - 0.8) / 0.06) ** 2)) * smoothstep(0.3, 0.9, nd);
    addLight(acc, mix(tr, 1, 0.7), mix(tg, 1, 0.7), mix(tb, 1, 0.7), cres * (strong ? 0.42 : 0.3));
    // Sky reflection on the upper-left fresnel band.
    const sky = fres ** 2.4 * smoothstep(0.1, -0.9, nd) * (1 - smoothstep(0.88, 0.92, r));
    addLight(acc, 0.75, 0.94, 1.0, sky * 0.16);
    // Crisp ink rim (cartoon outline) with a hairline of light just inside it.
    const rim = smoothstep(0.905, 0.935, r);
    over(acc, rr, rg, rb, rim * (strong ? 0.95 : 0.92));
    const hair = Math.exp(-(((r - 0.893) / 0.012) ** 2));
    addLight(acc, 0.85, 0.97, 1.0, hair * 0.4);
    for (let i = 0; i < 4; i++) acc[i] *= mask;
  });
}

function glossTexture(): Texture {
  const px1 = 1 / (R * 4);
  const [kr, kg, kb] = rgb(0x0a3345);
  return pixelTexture(BUBBLE_TEX, BUBBLE_TEX, (x, y, acc) => {
    const px = x / R;
    const py = y / R;
    const r = Math.hypot(px, py);
    if (r > 1.0) return;
    const mask = 1 - smoothstep(0.905 - px1 * 2, 0.905, r);
    const dirTL = r > 1e-3 ? (-px - py) / (r * Math.SQRT2) : 0;
    // Broad soft sky reflection over the upper-left half: gives the sphere volume.
    const sky = smoothstep(0.15, 0.85, dirTL) * smoothstep(0.25, 0.85, r) * (1 - smoothstep(0.86, 0.9, r));
    addLight(acc, 0.8, 0.95, 1.0, sky * 0.08);
    // Main "window" highlight: a rounded, tilted, crisp-edged blob.
    const cx = px + 0.36;
    const cy = py + 0.42;
    const ang = 0.72;
    const qx = cx * Math.cos(ang) - cy * Math.sin(ang);
    const qy = cx * Math.sin(ang) + cy * Math.cos(ang);
    const d = Math.hypot(qx / 0.33, qy / 0.19);
    const blob = 1 - smoothstep(0.82, 1.0, d);
    // A faint cool shadow hugging the highlight: it still reads on white seabeds.
    const edge = Math.exp(-(((d - 1.2) / 0.32) ** 2)) * (1 - blob);
    over(acc, kr, kg, kb, edge * 0.2);
    // Soft halo around it: additive light = fake bloom.
    const halo = Math.exp(-d * d * 0.7);
    addLight(acc, 0.75, 0.92, 1.0, halo * 0.12);
    over(acc, 1, 1, 1, blob * (0.82 + 0.18 * (1 - smoothstep(0.0, 0.8, d))));
    // Crescent along the upper-left rim.
    const cres = Math.exp(-(((r - 0.85) / 0.028) ** 2)) * smoothstep(0.35, 0.95, dirTL);
    over(acc, 1, 1, 1, cres * 0.75);
    // Second small dot next to the main highlight (with its own faint shadow).
    const d2 = Math.hypot(px + 0.02, py + 0.66);
    over(acc, kr, kg, kb, Math.exp(-(((d2 - 0.1) / 0.05) ** 2)) * 0.18);
    over(acc, 1, 1, 1, (1 - smoothstep(0.05, 0.075, d2)) * 0.95);
    // Reflected sparkle on the lower right with a little bloom.
    const dd = Math.hypot(px - 0.5, py - 0.46);
    over(acc, 1, 1, 1, (1 - smoothstep(0.055, 0.08, dd)) * 0.85);
    addLight(acc, 0.8, 0.95, 1, Math.exp(-((dd / 0.13) ** 2)) * 0.14);
    // Lower-right rim glint.
    const lowc = Math.exp(-(((r - 0.85) / 0.022) ** 2)) * smoothstep(0.6, 0.97, -dirTL);
    over(acc, 1, 1, 1, lowc * 0.5);
    for (let i = 0; i < 4; i++) acc[i] *= mask;
  });
}

/**
 * Thin-film interference: a swirling thickness field (noise + drainage
 * towards the bottom) mapped through the classic soap-film colour ramp,
 * strongest along the fresnel rim. Premultiplied with little alpha so it
 * adds light like a real film.
 */
function filmTexture(seed: number, filmImage: ImageData | null): Texture {
  const aa = 1.3 / (R * 4);
  return pixelTexture(BUBBLE_TEX, BUBBLE_TEX, (x, y, acc) => {
    const px = x / R;
    const py = y / R;
    const r = Math.hypot(px, py);
    if (r > 1.0) return;
    const mask = 1 - smoothstep(0.96 - aa, 0.96 + aa, r);
    const z = Math.sqrt(Math.max(0, 1 - r * r));
    const fres = 1 - z;
    const a = Math.atan2(py, px);
    const sw = a + 1.6 * (1 - r) + seed * 2.1;
    const u = Math.cos(sw) * r * 1.9;
    const v = Math.sin(sw) * r * 1.9;
    let cr: number;
    let cg: number;
    let cb: number;
    if (filmImage) {
      // Sample a small window of the generated swirl (bilinear, no wrap: the
      // source has seams), swirled around the sphere, so the bands read broad and silky.
      const w = filmImage.width;
      const h = filmImage.height;
      const fx = clamp01(0.5 + seed * 0.3 - 0.15 + u * 0.085) * (w - 2);
      const fy = clamp01(0.5 - seed * 0.25 + 0.1 + v * 0.085) * (h - 2);
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      const tx = fx - ix;
      const ty = fy - iy;
      const d = filmImage.data;
      const at = (xx: number, yy: number, c: number) => d[(yy * w + xx) * 4 + c] / 255;
      const bil = (c: number) => mix(mix(at(ix, iy, c), at(ix + 1, iy, c), tx), mix(at(ix, iy + 1, c), at(ix + 1, iy + 1, c), tx), ty);
      cr = bil(0);
      cg = bil(1);
      cb = bil(2);
      // Lift the dark gaps of the source: a real film never darkens what is behind it.
      const lum = Math.max(cr, cg, cb);
      const lift = 0.35 * (1 - lum);
      cr = mix(cr, 0.75, lift);
      cg = mix(cg, 0.85, lift);
      cb = mix(cb, 1, lift);
    } else {
      const th = fbm(u * 1.25 + seed * 7.1, v * 1.25 - seed * 3.3, 11 + seed * 5, 4) * 1.25 + py * 0.32 + r * 0.22;
      const ph = th * 1.7;
      cr = 0.5 + 0.5 * Math.cos(Math.PI * 2 * (ph + 0.0));
      cg = 0.5 + 0.5 * Math.cos(Math.PI * 2 * (ph + 0.33));
      cb = 0.5 + 0.5 * Math.cos(Math.PI * 2 * (ph + 0.67));
      // Slightly desaturate and lift (real films are pastel).
      cr = mix(cr, 1, 0.12);
      cg = mix(cg, 1, 0.12);
      cb = mix(cb, 1, 0.12);
    }
    // Mostly coverage ("over") with a little extra light: the colours stay
    // visible on bright seabeds instead of adding up to white.
    // Saturate: interference colours must survive being laid over the seabed.
    const lm = (cr + cg + cb) / 3;
    cr = clamp01(lm + (cr - lm) * 1.6);
    cg = clamp01(lm + (cg - lm) * 1.6);
    cb = clamp01(lm + (cb - lm) * 1.6);
    const w = (0.04 + 1.0 * fres ** 2.2) * mask * (1 - smoothstep(0.9, 0.935, r) * 0.5);
    acc[0] = cr * w * 0.8;
    acc[1] = cg * w * 0.8;
    acc[2] = cb * w * 0.8;
    acc[3] = w * 0.42;
  });
}

function shadowTexture(): Texture {
  const [r, g, b] = rgb(0x01121b);
  return pixelTexture(84, 52, (x, y, acc) => {
    // Dense core with a soft edge: what peeks out below the rim must read.
    const d = Math.hypot(x / 38, y / 22);
    const a = 0.72 * (1 - smoothstep(0.45, 1.0, d)) ** 1.3;
    acc[0] = r * a;
    acc[1] = g * a;
    acc[2] = b * a;
    acc[3] = a;
  }, 2);
}

/** Radial additive glow (no coverage): tint it, scale it. 64 logical px wide. */
function glowTexture(): Texture {
  return pixelTexture(64, 64, (x, y, acc) => {
    const d = Math.hypot(x, y) / 32;
    if (d >= 1) return;
    const a = Math.exp(-d * d * 4.2) * (1 - smoothstep(0.75, 1.0, d));
    acc[0] = acc[1] = acc[2] = a;
    acc[3] = a * 0.15;
  }, 2);
}

/** Solid white disc of radius R (impact flash overlay). */
function discTexture(): Texture {
  const aa = 1.3 / (R * 4);
  return pixelTexture(BUBBLE_TEX, BUBBLE_TEX, (x, y, acc) => {
    const r = Math.hypot(x, y) / R;
    const m = 1 - smoothstep(0.97 - aa, 0.97 + aa, r);
    const a = m * (0.55 + 0.45 * r * r);
    acc[0] = acc[1] = acc[2] = acc[3] = a;
  });
}

/** Thin glowing ring at radius R (lock-in rim, pulses). */
function ringTexture(): Texture {
  return pixelTexture(BUBBLE_TEX, BUBBLE_TEX, (x, y, acc) => {
    const r = Math.hypot(x, y) / R;
    const core = Math.exp(-(((r - 0.95) / 0.035) ** 2));
    const halo = Math.exp(-(((r - 0.95) / 0.12) ** 2));
    acc[0] = acc[1] = acc[2] = core * 0.95 + halo * 0.35;
    acc[3] = core * 0.85;
  });
}

// ------------------------------------------------------------------ contents

const INK = css(PALETTE.ink);

function crackTextures(): [Texture, Texture, Texture] {
  // Jagged cracks across the egg shell, cumulative by stage.
  const paths: Array<Array<[number, number]>> = [
    [[16, -18], [10, -12], [12, -7], [6, -2], [8, 3]],
    [[10, -12], [4, -15], [-1, -12]],
    [[-21, -6], [-14, -4], [-11, 2], [-5, 1], [-2, 7]],
    [[-11, 2], [-13, 9]],
    [[3, 23], [2, 16], [7, 12], [5, 6], [8, 3]],
    [[-2, 7], [3, 9], [5, 6]],
    [[22, 8], [16, 9], [14, 14]],
    [[-6, -22], [-4, -16], [-8, -11]],
  ];
  const stages = [[0, 1], [0, 1, 2, 3, 7], [0, 1, 2, 3, 4, 5, 6, 7]];
  const make = (list: number[]) =>
    canvasTexture(BUBBLE_TEX, BUBBLE_TEX, (g) => {
      for (const pass of [0, 1, 2]) {
        g.strokeStyle = pass === 0 ? 'rgba(40,30,10,0.55)' : pass === 1 ? 'rgba(255,250,230,0.95)' : 'rgba(255,255,255,1)';
        g.lineWidth = pass === 0 ? 3.4 : pass === 1 ? 1.7 : 0.7;
        for (const i of list) {
          const p = paths[i];
          g.beginPath();
          g.moveTo(p[0][0], p[0][1]);
          for (let k = 1; k < p.length; k++) g.lineTo(p[k][0], p[k][1]);
          g.stroke();
        }
      }
    });
  return [make(stages[0]), make(stages[1]), make(stages[2])];
}

/** Stick geometry shared with the wick drawing in index.ts. */
export const DYN_STICK = { w: 12.5, h: 25, cx: 0, cy: 2.5, rot: -0.36 };
export const BIGDYN_STICKS = [
  { cx: -7.5, cy: 3.5, rot: -0.2, s: 0.84 },
  { cx: 7.5, cy: 3.5, rot: 0.2, s: 0.84 },
  { cx: 0, cy: 1.5, rot: 0, s: 0.92 },
];

/** Top-centre of a stick in bubble-local coords (where the wick starts). */
export function stickTop(cx: number, cy: number, rot: number, s: number): { x: number; y: number } {
  const hy = -DYN_STICK.h / 2 * s;
  return { x: cx - hy * Math.sin(rot), y: cy + hy * Math.cos(rot) };
}

function drawStick(g: CanvasRenderingContext2D, cx: number, cy: number, rot: number, s: number, light: number, mid: number, dark: number): void {
  const w = DYN_STICK.w;
  const h = DYN_STICK.h;
  g.save();
  g.translate(cx, cy);
  g.rotate(rot);
  g.scale(s, s);
  const grad = g.createLinearGradient(-w / 2, 0, w / 2, 0);
  grad.addColorStop(0, css(light));
  grad.addColorStop(0.45, css(mid));
  grad.addColorStop(1, css(dark));
  roundRect(g, -w / 2, -h / 2, w, h, 3.2);
  g.fillStyle = grad;
  g.fill();
  // Paper wraps.
  g.fillStyle = 'rgba(70,8,8,0.35)';
  g.fillRect(-w / 2, -h / 2 + 4.2, w, 2.1);
  g.fillRect(-w / 2, h / 2 - 6.3, w, 2.1);
  // Label band.
  g.fillStyle = 'rgba(255,240,220,0.92)';
  g.fillRect(-w / 2, -2.6, w, 5.2);
  g.fillStyle = 'rgba(60,20,10,0.75)';
  g.fillRect(-w / 2 + 2.4, -0.7, w - 4.8, 1.4);
  // Shine.
  g.fillStyle = 'rgba(255,255,255,0.38)';
  roundRect(g, -w / 2 + 1.8, -h / 2 + 2, 2.2, h - 4, 1.1);
  g.fill();
  // Cap.
  g.fillStyle = 'rgba(40,10,6,0.5)';
  g.beginPath();
  g.ellipse(0, -h / 2 + 1.2, w / 2 - 1.2, 1.6, 0, 0, Math.PI * 2);
  g.fill();
  roundRect(g, -w / 2, -h / 2, w, h, 3.2);
  g.strokeStyle = INK;
  g.lineWidth = 1.9;
  g.stroke();
  g.restore();
}

function dynTexture(): Texture {
  return canvasTexture(BUBBLE_TEX, BUBBLE_TEX, (g) => {
    drawStick(g, DYN_STICK.cx, DYN_STICK.cy, DYN_STICK.rot, 1, 0xff9a80, PALETTE.dynamite, PALETTE.dynamiteDark);
  });
}

function bigdynTexture(): Texture {
  return canvasTexture(BUBBLE_TEX, BUBBLE_TEX, (g) => {
    const [a, b, c] = BIGDYN_STICKS;
    drawStick(g, a.cx, a.cy, a.rot, a.s, 0xd98cff, PALETTE.superDynamite, PALETTE.superDynamiteDark);
    drawStick(g, b.cx, b.cy, b.rot, b.s, 0xd98cff, PALETTE.superDynamite, PALETTE.superDynamiteDark);
    drawStick(g, c.cx, c.cy, c.rot, c.s, 0xeab0ff, 0xd77bff, 0x7b26bf);
    // Gold strap.
    const grad = g.createLinearGradient(0, 3, 0, 8);
    grad.addColorStop(0, '#fff0a8');
    grad.addColorStop(1, '#e0a020');
    roundRect(g, -13, 3, 26, 5, 1.8);
    g.fillStyle = grad;
    g.fill();
    g.strokeStyle = INK;
    g.lineWidth = 1.5;
    g.stroke();
    g.fillStyle = 'rgba(120,70,0,0.8)';
    g.fillRect(-1.6, 3.6, 3.2, 3.8);
  });
}

function jewelTexture(locked: boolean): Texture {
  return canvasTexture(BUBBLE_TEX, BUBBLE_TEX, (g) => {
    const n = 8;
    const ro = 14.5;
    const ri = 7.4;
    const oy = -1;
    const outer: Array<[number, number]> = [];
    const inner: Array<[number, number]> = [];
    for (let i = 0; i < n; i++) {
      const a = (Math.PI * 2 * i) / n + Math.PI / 8;
      outer.push([Math.cos(a) * ro, Math.sin(a) * ro + 0.5]);
      inner.push([Math.cos(a) * ri, Math.sin(a) * ri + oy]);
    }
    const shades = locked
      ? ['#fffbe0', '#ffe27a', '#e3a81c', '#fff2b0', '#c98a10', '#ffd65a', '#b07400', '#ffeaa0']
      : ['#d4fff0', '#7ff0bf', '#22b878', '#aaffd8', '#159a62', '#5fe0a8', '#0d7f50', '#9cf7cf'];
    // Soft glow under the gem.
    const glow = g.createRadialGradient(0, 0, 4, 0, 0, 19);
    glow.addColorStop(0, locked ? 'rgba(255,230,140,0.55)' : 'rgba(125,255,198,0.5)');
    glow.addColorStop(1, 'rgba(125,255,198,0)');
    g.fillStyle = glow;
    g.beginPath();
    g.arc(0, 0, 19, 0, Math.PI * 2);
    g.fill();
    // Facets.
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      g.beginPath();
      g.moveTo(outer[i][0], outer[i][1]);
      g.lineTo(outer[j][0], outer[j][1]);
      g.lineTo(inner[j][0], inner[j][1]);
      g.lineTo(inner[i][0], inner[i][1]);
      g.closePath();
      g.fillStyle = shades[i];
      g.fill();
    }
    // Table.
    const tg = g.createLinearGradient(-6, -8, 6, 6);
    tg.addColorStop(0, locked ? '#ffffff' : '#f2fff9');
    tg.addColorStop(1, locked ? '#ffd65a' : '#7ff0bf');
    g.beginPath();
    inner.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.fillStyle = tg;
    g.fill();
    // Facet lines.
    g.strokeStyle = locked ? 'rgba(120,70,0,0.55)' : 'rgba(3,80,50,0.55)';
    g.lineWidth = 0.8;
    for (let i = 0; i < n; i++) {
      g.beginPath();
      g.moveTo(inner[i][0], inner[i][1]);
      g.lineTo(outer[i][0], outer[i][1]);
      g.stroke();
    }
    g.beginPath();
    inner.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.stroke();
    // Outline.
    g.beginPath();
    outer.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.closePath();
    g.strokeStyle = locked ? '#5a3a00' : '#053d2e';
    g.lineWidth = 1.9;
    g.stroke();
    // Table glint.
    g.strokeStyle = 'rgba(255,255,255,0.9)';
    g.lineWidth = 1.6;
    g.beginPath();
    g.moveTo(-4.5, -4);
    g.lineTo(-1, -6.5);
    g.stroke();
  });
}

/** Curled-up, sleeping fish for the egg contents (colour or dark silhouette). */
function fishTexture(kind: EnemyKind, sil: boolean): Texture {
  const info = ENEMY_INFO[kind];
  const body = sil ? '#06131b' : css(info.color);
  const light = sil ? '#06131b' : css(lighten(info.color, 0.35));
  const dark = sil ? '#06131b' : css(darken(info.color, 0.35));
  const accent = sil ? '#06131b' : css(info.accent);
  const ink = sil ? 'rgba(6,19,27,1)' : '#0d1b26';
  return canvasTexture(BUBBLE_TEX, BUBBLE_TEX, (g) => {
    g.lineWidth = 1.6;
    g.strokeStyle = ink;
    const fill = (c1: string, c2: string, y0: number, y1: number) => {
      const gr = g.createLinearGradient(0, y0, 0, y1);
      gr.addColorStop(0, c1);
      gr.addColorStop(1, c2);
      return gr;
    };
    const closedEye = (x: number, y: number) => {
      if (sil) return;
      g.strokeStyle = ink;
      g.lineWidth = 1.4;
      g.beginPath();
      g.arc(x, y, 2.2, 0.15 * Math.PI, 0.85 * Math.PI);
      g.stroke();
    };
    if (kind === 'gnasher') {
      // Tail curled over the back.
      g.beginPath();
      g.moveTo(-9, -1);
      g.quadraticCurveTo(-17, -6, -15, -14);
      g.quadraticCurveTo(-11, -9, -6, -9);
      g.closePath();
      g.fillStyle = dark;
      g.fill();
      g.stroke();
      // Dorsal fin.
      g.beginPath();
      g.moveTo(-3, -9);
      g.lineTo(2, -15);
      g.lineTo(5, -8);
      g.closePath();
      g.fillStyle = dark;
      g.fill();
      g.stroke();
      // Body.
      g.beginPath();
      g.ellipse(1, 1, 12, 10, 0, 0, Math.PI * 2);
      g.fillStyle = fill(light, body, -9, 11);
      g.fill();
      if (!sil) {
        g.save();
        g.clip();
        g.fillStyle = accent;
        g.beginPath();
        g.ellipse(2, 9, 10, 5.5, 0, 0, Math.PI * 2);
        g.fill();
        g.restore();
      }
      g.beginPath();
      g.ellipse(1, 1, 12, 10, 0, 0, Math.PI * 2);
      g.stroke();
      // Underbite jaw with teeth.
      g.beginPath();
      g.moveTo(5, 4);
      g.quadraticCurveTo(15, 3, 14, 8);
      g.quadraticCurveTo(9, 11, 4, 8);
      g.closePath();
      g.fillStyle = sil ? body : dark;
      g.fill();
      g.stroke();
      if (!sil) {
        g.fillStyle = '#ffffff';
        for (let i = 0; i < 3; i++) {
          g.beginPath();
          g.moveTo(7 + i * 2.6, 4.6);
          g.lineTo(8.3 + i * 2.6, 1.6);
          g.lineTo(9.6 + i * 2.6, 4.4);
          g.fill();
        }
      }
      closedEye(5, -3);
    } else if (kind === 'voltz') {
      // Coiled eel.
      const pts: Array<[number, number]> = [];
      for (let th = 0.4; th < Math.PI * 2 * 1.32; th += 0.12) {
        const r = 2.6 + th * 1.75;
        pts.push([Math.cos(th) * r, Math.sin(th) * r * 0.92]);
      }
      const path = () => {
        g.beginPath();
        pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      };
      g.lineCap = 'round';
      path();
      g.strokeStyle = ink;
      g.lineWidth = 8.6;
      g.stroke();
      path();
      g.strokeStyle = body;
      g.lineWidth = 6.2;
      g.stroke();
      if (!sil) {
        path();
        g.strokeStyle = light;
        g.lineWidth = 2;
        g.stroke();
        g.fillStyle = accent;
        for (let i = 4; i < pts.length - 4; i += 6) {
          g.beginPath();
          g.arc(pts[i][0], pts[i][1], 1.3, 0, Math.PI * 2);
          g.fill();
        }
      }
      const [hx, hy] = pts[pts.length - 1];
      g.beginPath();
      g.ellipse(hx + 1, hy - 1, 5.6, 4.6, -0.6, 0, Math.PI * 2);
      g.fillStyle = body;
      g.fill();
      g.strokeStyle = ink;
      g.lineWidth = 1.6;
      g.stroke();
      closedEye(hx + 2, hy - 2);
    } else if (kind === 'spitz') {
      // Spiky puffer-shark ball.
      g.fillStyle = dark;
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        g.beginPath();
        g.moveTo(Math.cos(a - 0.16) * 11, Math.sin(a - 0.16) * 11 + 1);
        g.lineTo(Math.cos(a) * 15.5, Math.sin(a) * 15.5 + 1);
        g.lineTo(Math.cos(a + 0.16) * 11, Math.sin(a + 0.16) * 11 + 1);
        g.closePath();
        g.fill();
        g.stroke();
      }
      // Dorsal fin.
      g.beginPath();
      g.moveTo(-4, -10);
      g.lineTo(1, -17);
      g.lineTo(4, -10);
      g.closePath();
      g.fillStyle = body;
      g.fill();
      g.stroke();
      g.beginPath();
      g.arc(0, 1, 11.5, 0, Math.PI * 2);
      g.fillStyle = fill(light, body, -10, 12);
      g.fill();
      if (!sil) {
        g.save();
        g.clip();
        g.fillStyle = accent;
        g.beginPath();
        g.ellipse(0, 10, 10, 6, 0, 0, Math.PI * 2);
        g.fill();
        g.restore();
      }
      g.beginPath();
      g.arc(0, 1, 11.5, 0, Math.PI * 2);
      g.stroke();
      closedEye(-4, -1);
      closedEye(4.5, -1);
      if (!sil) {
        g.beginPath();
        g.arc(0.5, 4.5, 2, 0.1 * Math.PI, 0.9 * Math.PI);
        g.stroke();
      }
    } else {
      // Starfish with curled arms.
      g.beginPath();
      for (let i = 0; i < 10; i++) {
        const a = (i / 10) * Math.PI * 2 - Math.PI / 2 + 0.25;
        const rr = i % 2 === 0 ? 15 : 6.8;
        const x = Math.cos(a) * rr;
        const y = Math.sin(a) * rr + 1;
        if (i === 0) g.moveTo(x, y);
        else {
          const pa = ((i - 0.5) / 10) * Math.PI * 2 - Math.PI / 2 + 0.25;
          const pr = i % 2 === 0 ? 9.5 : 11;
          g.quadraticCurveTo(Math.cos(pa) * pr, Math.sin(pa) * pr + 1, x, y);
        }
      }
      g.closePath();
      g.fillStyle = fill(light, body, -14, 14);
      g.fill();
      g.lineWidth = 1.7;
      g.stroke();
      if (!sil) {
        g.fillStyle = accent;
        for (let i = 0; i < 5; i++) {
          const a = (i / 5) * Math.PI * 2 - Math.PI / 2 + 0.25;
          g.beginPath();
          g.arc(Math.cos(a) * 8.8, Math.sin(a) * 8.8 + 1, 1.4, 0, Math.PI * 2);
          g.fill();
        }
      }
      closedEye(-2.8, 0);
      closedEye(2.8, 0);
    }
  });
}

/**
 * Bounce pip: a glowing, rounded diamond gem with a bright rim and an ink
 * outline. A diamond never reads as an eye or a pupil (a round dot did), and
 * it never looks like a gloss highlight. Coloured per kind.
 */
const PIP_R = 7.2;
function diamond(x: number, y: number): number {
  // Crisp diamond, a little taller than wide (slightly rounded tips).
  return (Math.abs(x * 1.12) ** 1.06 + Math.abs(y * 0.92) ** 1.06) ** (1 / 1.06);
}
function pipTexture(color: number): Texture {
  const [cr, cg, cb] = rgb(color);
  return pixelTexture(32, 32, (x, y, acc) => {
    const d = diamond(x, y);
    // Coloured halo (additive light, fake bloom).
    const halo = Math.exp(-((Math.hypot(x, y) / 10) ** 2));
    addLight(acc, mix(cr, 1, 0.3), mix(cg, 1, 0.3), mix(cb, 1, 0.3), halo * 0.45);
    // Ink outline, then a bright rim, then the gem body.
    over(acc, 0.03, 0.06, 0.16, (1 - smoothstep(PIP_R + 1.7, PIP_R + 2.4, d)) * 0.92);
    over(acc, 1, 1, 1, 1 - smoothstep(PIP_R + 0.6, PIP_R + 1.2, d));
    const body = 1 - smoothstep(PIP_R - 0.6, PIP_R, d);
    // Saturated energy colour, glowing brighter towards the middle.
    const l = clamp01(1 - d / PIP_R) * 0.55;
    over(acc, mix(cr, 1, l), mix(cg, 1, l), mix(cb, 1, l), body);
    // Hot core and a tiny specular glint.
    const core = 1 - smoothstep(0.8, 2.6, diamond(x, y + 0.4));
    over(acc, 1, 1, 1, core * 0.9);
  });
}

/** An empty pip socket (a spent bounce): faint hollow diamond. */
function pipSocketTexture(): Texture {
  return pixelTexture(32, 32, (x, y, acc) => {
    const d = diamond(x, y);
    over(acc, 0.03, 0.06, 0.16, Math.exp(-(((d - PIP_R + 0.6) / 1.1) ** 2)) * 0.5);
    addLight(acc, 0.85, 0.95, 1, Math.exp(-(((d - PIP_R + 2.2) / 0.8) ** 2)) * 0.3);
  });
}

/** 4-point twinkle star (additive). 32 logical px. */
function starTexture(): Texture {
  return pixelTexture(32, 32, (x, y, acc) => {
    const ax = Math.abs(x);
    const ay = Math.abs(y);
    const arm = Math.max(Math.exp(-((ay / (0.9 + ax * 0.03)) ** 2)) * (1 - smoothstep(4, 16, ax)), Math.exp(-((ax / (0.9 + ay * 0.03)) ** 2)) * (1 - smoothstep(4, 16, ay)));
    const core = Math.exp(-((Math.hypot(x, y) / 3.2) ** 2));
    const a = clamp01(arm * 0.95 + core);
    acc[0] = acc[1] = acc[2] = a;
    acc[3] = a * 0.45;
  }, 3);
}

function letterTexture(i: number): Texture {
  const col = EXTRA_COLORS[i];
  return canvasTexture(40, 40, (g) => {
    g.font = '700 29px Fredoka, system-ui, sans-serif';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.lineWidth = 6.5;
    g.strokeStyle = INK;
    g.strokeText(EXTRA_LETTERS[i], 0, 1.5);
    const grad = g.createLinearGradient(0, -12, 0, 12);
    grad.addColorStop(0, css(lighten(col, 0.5)));
    grad.addColorStop(0.5, css(col));
    grad.addColorStop(1, css(darken(col, 0.15)));
    g.fillStyle = grad;
    g.fillText(EXTRA_LETTERS[i], 0, 1.5);
  });
}

function captureTexture(): Texture {
  return canvasTexture(40, 40, (g) => {
    const arm = (w: number, col: string) => {
      g.strokeStyle = col;
      g.lineWidth = w;
      for (let i = 0; i < 6; i++) {
        g.save();
        g.rotate((i / 6) * Math.PI * 2);
        g.beginPath();
        g.moveTo(0, 0);
        g.lineTo(0, -13);
        g.moveTo(0, -7.5);
        g.lineTo(-4, -11);
        g.moveTo(0, -7.5);
        g.lineTo(4, -11);
        g.stroke();
        g.restore();
      }
    };
    arm(5, INK);
    arm(2.4, '#c9f6ff');
    g.fillStyle = '#ffffff';
    g.beginPath();
    g.arc(0, 0, 2.6, 0, Math.PI * 2);
    g.fill();
  });
}

function invincibleTexture(): Texture {
  return canvasTexture(40, 40, (g) => {
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
      const r = i % 2 === 0 ? 14.5 : 6.6;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r + 1;
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.closePath();
    const grad = g.createLinearGradient(0, -14, 0, 14);
    grad.addColorStop(0, '#fffbd0');
    grad.addColorStop(0.5, '#ffd84a');
    grad.addColorStop(1, '#f0a010');
    g.fillStyle = grad;
    g.fill();
    g.strokeStyle = INK;
    g.lineWidth = 2.2;
    g.stroke();
    g.fillStyle = 'rgba(255,255,255,0.85)';
    g.beginPath();
    g.ellipse(-3, -3, 2.2, 1.4, -0.6, 0, Math.PI * 2);
    g.fill();
  });
}

function bouncyTexture(): Texture {
  return canvasTexture(40, 40, (g) => {
    const ball = (x: number, y: number, r: number, c1: string, c2: string) => {
      const grad = g.createRadialGradient(x - r * 0.4, y - r * 0.4, 1, x, y, r);
      grad.addColorStop(0, c1);
      grad.addColorStop(1, c2);
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fillStyle = grad;
      g.fill();
      g.strokeStyle = INK;
      g.lineWidth = 1.8;
      g.stroke();
      g.fillStyle = 'rgba(255,255,255,0.9)';
      g.beginPath();
      g.ellipse(x - r * 0.38, y - r * 0.4, r * 0.28, r * 0.17, -0.7, 0, Math.PI * 2);
      g.fill();
    };
    ball(-5.5, 4, 8.5, '#8cc2ff', '#2a6fe0');
    ball(6, -4.5, 8.5, '#f0a8ff', '#a12fd6');
  });
}

function coinTexture(value: number): Texture {
  const label = value >= 1000 ? `${value / 1000}K` : String(value);
  return canvasTexture(40, 40, (g) => {
    const grad = g.createLinearGradient(0, -14, 0, 14);
    grad.addColorStop(0, '#fff3b0');
    grad.addColorStop(0.55, '#ffcf3a');
    grad.addColorStop(1, '#d98c08');
    g.beginPath();
    g.arc(0, 0, 14.5, 0, Math.PI * 2);
    g.fillStyle = grad;
    g.fill();
    g.strokeStyle = INK;
    g.lineWidth = 2;
    g.stroke();
    g.beginPath();
    g.arc(0, 0, 11, 0, Math.PI * 2);
    g.strokeStyle = 'rgba(150,90,0,0.6)';
    g.lineWidth = 1.2;
    g.stroke();
    g.font = `700 ${label.length > 2 ? 11.5 : 13}px Fredoka, system-ui, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#6b3d00';
    g.fillText(label, 0, 1);
  });
}

/** Tileable diagonal hazard stripes (white, tint at use). 24 logical px. */
function stripesTexture(): Texture {
  return pixelTexture(24, 24, (x, y, acc) => {
    const s = ((((x + y) / 12) % 1) + 1) % 1;
    const a = smoothstep(0.0, 0.08, s) * (1 - smoothstep(0.42, 0.5, s));
    acc[0] = acc[1] = acc[2] = acc[3] = a;
  }, 4);
}

/** Speed line: transparent tail (left) → bright head (right). */
function streakTexture(): Texture {
  return pixelTexture(64, 8, (x, y, acc) => {
    const k = clamp01((x + 32) / 64);
    const a = k ** 1.6 * Math.exp(-((y / 1.6) ** 2)) * (1 - smoothstep(0.92, 1, k));
    acc[0] = acc[1] = acc[2] = a;
    acc[3] = a * 0.6;
  }, 4);
}

/** Energy beam cross-section (additive), stretched along x. */
function beamTexture(): Texture {
  return pixelTexture(16, 24, (x, y, acc) => {
    const core = Math.exp(-((y / 1.6) ** 2));
    const halo = Math.exp(-((y / 6) ** 2));
    const a = core * 0.95 + halo * 0.45;
    acc[0] = acc[1] = acc[2] = a;
    acc[3] = core * 0.4;
  }, 4);
}

// ------------------------------------------------------------------ colour helpers

function lighten(hex: number, k: number): number {
  const [r, g, b] = rgb(hex);
  return (Math.round(mix(r, 1, k) * 255) << 16) | (Math.round(mix(g, 1, k) * 255) << 8) | Math.round(mix(b, 1, k) * 255);
}

function darken(hex: number, k: number): number {
  const [r, g, b] = rgb(hex);
  return (Math.round(r * (1 - k) * 255) << 16) | (Math.round(g * (1 - k) * 255) << 8) | Math.round(b * (1 - k) * 255);
}

function roundRect(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  g.beginPath();
  g.moveTo(x + r, y);
  g.arcTo(x + w, y, x + w, y + h, r);
  g.arcTo(x + w, y + h, x, y + h, r);
  g.arcTo(x, y + h, x, y, r);
  g.arcTo(x, y, x + w, y, r);
  g.closePath();
}

/** Read pixels of a loaded texture (for the optional generated film image). */
export function readTexturePixels(tex: Texture, maxSize = 256): ImageData | null {
  try {
    const res = tex.source.resource as CanvasImageSource | undefined;
    if (!res) return null;
    const w = Math.min(maxSize, tex.source.pixelWidth);
    const h = Math.min(maxSize, tex.source.pixelHeight);
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true })!;
    g.drawImage(res, 0, 0, w, h);
    return g.getImageData(0, 0, w, h);
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ build

export function buildBubbleTextures(filmImage: ImageData | null): BubbleTextures {
  const kinds = Object.keys(GLASS_TINT) as GlassKind[];
  const glass = {} as Record<GlassKind, Texture>;
  for (const k of kinds) glass[k] = glassBody(k);
  const fish = {} as Record<EnemyKind, Texture>;
  const fishSil = {} as Record<EnemyKind, Texture>;
  for (const k of ['gnasher', 'voltz', 'spitz', 'whirl'] as EnemyKind[]) {
    fish[k] = fishTexture(k, false);
    fishSil[k] = fishTexture(k, true);
  }
  const coins = new Map<number, Texture>();
  return {
    glass,
    gloss: glossTexture(),
    film: [filmTexture(0.13, filmImage), filmTexture(0.71, filmImage)],
    shadow: shadowTexture(),
    glow: glowTexture(),
    disc: discTexture(),
    ring: ringTexture(),
    cracks: crackTextures(),
    dyn: dynTexture(),
    bigdyn: bigdynTexture(),
    jewel: jewelTexture(false),
    jewelLocked: jewelTexture(true),
    fish,
    fishSil,
    pip: { blue: pipTexture(0x4fdcff), purple: pipTexture(0xff8af4) },
    pipSocket: pipSocketTexture(),
    star: starTexture(),
    letters: EXTRA_LETTERS.map((_, i) => letterTexture(i)),
    capture: captureTexture(),
    invincible: invincibleTexture(),
    bouncy: bouncyTexture(),
    coin(value: number) {
      let t = coins.get(value);
      if (!t) {
        t = coinTexture(value);
        coins.set(value, t);
      }
      return t;
    },
    stripes: stripesTexture(),
    streak: streakTexture(),
    beam: beamTexture(),
  };
}
