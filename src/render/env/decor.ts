/**
 * src/render/env/decor.ts — decor props (generated art or procedural canvas
 * fallbacks), laid out per biome around the arena and behind the panel glass,
 * with gentle sway, depth fog and vent bubble streams. Owner: environment agent.
 */

import { Container, Sprite, Texture } from 'pixi.js';
import type { AssetStore } from '../assets';
import { VIEW_H, VIEW_W } from '../../sim/constants';
import { DECOR, type BiomeLook, type DecorName, type DecorPlacement } from './biomes';
import type { BiomeId } from '../../sim/types';
import { bubbleRing, canvasTexture, lerpColor, makeRng, mulColor } from './util';

const fallbackCache = new Map<DecorName, Texture>();

export async function decorTexture(assets: AssetStore, name: DecorName): Promise<Texture> {
  const tex = await assets.get(`decor_${name}`);
  if (tex) return tex;
  let fb = fallbackCache.get(name);
  if (!fb) {
    fb = drawFallback(name);
    fallbackCache.set(name, fb);
  }
  return fb;
}

interface Stream {
  item: { s: Sprite; p: DecorPlacement };
  x: number;
  y: number;
  bubbles: Array<{ s: Sprite; t: number; speed: number; ph: number; size: number }>;
}

export interface DecorSet {
  root: Container;
  /**
   * Re-anchor to the visible rect: props left of the arena follow the left
   * edge of the window, props right of it the right edge, the rest stay put;
   * all sit on the bottom of the window. 16:9 windows keep the authored spots.
   */
  layout(v: { x: number; y: number; w: number; h: number }): void;
  update(dt: number, t: number): void;
  destroy(): void;
}

export async function createDecorSet(assets: AssetStore, biome: BiomeId, look: BiomeLook): Promise<DecorSet> {
  const root = new Container({ label: `env.decor.${biome}` });
  const items: Array<{ s: Sprite; p: DecorPlacement; ph: number }> = [];
  const streams: Stream[] = [];
  const rng = makeRng(biome.length * 7919 + 13);
  const list = [...DECOR[biome]].sort((a, b) => (b.depth ?? 0) - (a.depth ?? 0));
  const textures = await Promise.all(list.map((p) => decorTexture(assets, p.name)));

  list.forEach((p, i) => {
    const tex = textures[i];
    const s = new Sprite(tex);
    s.anchor.set(0.5, 0.985);
    const k = p.h / tex.height;
    const kx = k * (p.sx ?? 1);
    s.scale.set(p.flip ? -kx : kx, k);
    s.position.set(p.x, p.y);
    const depth = p.depth ?? 0;
    let tint = mulColor(look.decorTint, p.tint ?? 0xffffff);
    tint = lerpColor(tint, mulColor(look.fog, 0xd0d0d0), Math.min(0.85, depth * 0.8));
    s.tint = tint;
    root.addChild(s);
    items.push({ s, p, ph: rng() * Math.PI * 2 });
    if (p.stream) {
      const st: Stream = { item: items[items.length - 1], x: p.x, y: p.y, bubbles: [] };
      for (let b = 0; b < 7; b++) {
        const bs = new Sprite(bubbleRing());
        bs.anchor.set(0.5);
        bs.tint = look.mote;
        root.addChild(bs);
        st.bubbles.push({ s: bs, t: rng() * 3, speed: 50 + rng() * 40, ph: rng() * 6.28, size: 4 + rng() * 6 });
      }
      streams.push(st);
    }
  });

  const place = (v: { x: number; y: number; w: number; h: number }) => {
    const bottom = v.y + v.h - VIEW_H;
    // Edge props spread across the band between the arena side and the window
    // edge, so wide windows fill their margins and 16:9 keeps the authored spots.
    const left = Math.min(0, v.x), right = Math.max(VIEW_W, v.x + v.w);
    for (const it of items) {
      const { p } = it;
      let x = p.x;
      if (p.x < 240) x = left + (p.x / 240) * (240 - left);
      else if (p.x > 1040) x = 1040 + ((p.x - 1040) / 240) * (right - 1040);
      it.s.position.set(x, p.y + bottom);
    }
    for (const st of streams) {
      const { s: sp, p } = st.item;
      st.x = sp.x + (p.flip ? 1 : -1) * p.h * 0.02;
      st.y = sp.y - p.h * 0.86;
    }
  };
  place({ x: 0, y: 0, w: VIEW_W, h: VIEW_H });

  return {
    root,
    layout: place,
    update(dt, t) {
      for (const it of items) {
        const sway = it.p.sway ?? 0;
        if (sway > 0) it.s.skew.x = Math.sin(t * 0.9 + it.ph) * sway + Math.sin(t * 2.1 + it.ph * 1.7) * sway * 0.25;
      }
      for (const st of streams) {
        for (const b of st.bubbles) {
          b.t += dt;
          const life = 3.4;
          if (b.t > life) b.t -= life;
          const k = b.t / life;
          const rise = b.t * b.speed;
          b.s.position.set(st.x + Math.sin(b.t * 2.2 + b.ph) * (4 + k * 8), st.y - rise);
          const sz = b.size * (0.7 + k * 0.6);
          b.s.width = b.s.height = sz;
          b.s.alpha = Math.min(1, k * 6) * (1 - k) * 0.8;
        }
      }
    },
    destroy() {
      root.destroy({ children: true });
    },
  };
}

// ------------------------------------------------------------------ procedural fallbacks

function drawFallback(name: DecorName): Texture {
  switch (name) {
    case 'kelp_a':
    case 'kelp_b':
      return kelp(name === 'kelp_a' ? ['#2f9c8e', '#17675f', '#62d1bd'] : ['#b8902a', '#6e5212', '#e8c25a'], name === 'kelp_a' ? 1 : 2);
    case 'coral_a':
      return coralBranch();
    case 'coral_b':
      return coralFan();
    case 'rock_a':
      return rocks();
    case 'anemone':
      return anemone();
    case 'wreck':
      return wreck();
    case 'vent':
    default:
      return vent();
  }
}

function kelp(cols: [string, string, string], seed: number): Texture {
  const W = 200, H = 512;
  return canvasTexture(W, H, (g) => {
    const rnd = makeRng(seed * 101);
    for (let s = 0; s < 3; s++) {
      const x0 = W / 2 + (s - 1) * 26;
      const h = H * (0.75 + rnd() * 0.22);
      const grd = g.createLinearGradient(x0 - 30, 0, x0 + 30, 0);
      grd.addColorStop(0, cols[1]);
      grd.addColorStop(0.5, cols[0]);
      grd.addColorStop(1, cols[1]);
      g.fillStyle = grd;
      g.beginPath();
      const seg = 14;
      const left: Array<[number, number]> = [];
      const right: Array<[number, number]> = [];
      for (let i = 0; i <= seg; i++) {
        const k = i / seg;
        const y = H - 6 - k * h;
        const cx = x0 + Math.sin(k * 5 + s * 2) * 14 * k;
        const w = (1 - k * 0.7) * 16 + Math.sin(k * 17 + s) * 3;
        left.push([cx - w, y]);
        right.push([cx + w, y]);
      }
      g.moveTo(left[0][0], left[0][1]);
      for (const [x, y] of left) g.lineTo(x, y);
      for (let i = right.length - 1; i >= 0; i--) g.lineTo(right[i][0], right[i][1]);
      g.closePath();
      g.fill();
      g.strokeStyle = cols[2];
      g.globalAlpha = 0.5;
      g.lineWidth = 2;
      g.beginPath();
      for (let i = 0; i <= seg; i++) {
        const k = i / seg;
        const y = H - 6 - k * h;
        const cx = x0 + Math.sin(k * 5 + s * 2) * 14 * k;
        if (i === 0) g.moveTo(cx, y);
        else g.lineTo(cx, y);
      }
      g.stroke();
      g.globalAlpha = 1;
    }
    g.fillStyle = '#3b4a52';
    g.beginPath();
    g.ellipse(W / 2, H - 8, 40, 9, 0, 0, Math.PI * 2);
    g.fill();
  });
}

function coralBranch(): Texture {
  const W = 400, H = 400;
  return canvasTexture(W, H, (g) => {
    g.lineCap = 'round';
    const rnd = makeRng(77);
    const branch = (x: number, y: number, a: number, len: number, w: number, depth: number) => {
      const x2 = x + Math.cos(a) * len, y2 = y + Math.sin(a) * len;
      const grd = g.createLinearGradient(x, y, x2, y2);
      grd.addColorStop(0, '#c2335c');
      grd.addColorStop(1, '#ff7f6a');
      g.strokeStyle = grd;
      g.lineWidth = w;
      g.beginPath();
      g.moveTo(x, y);
      g.quadraticCurveTo((x + x2) / 2 + (rnd() - 0.5) * 20, (y + y2) / 2, x2, y2);
      g.stroke();
      if (depth > 0) {
        branch(x2, y2, a - 0.45 - rnd() * 0.2, len * 0.72, w * 0.72, depth - 1);
        branch(x2, y2, a + 0.4 + rnd() * 0.2, len * 0.7, w * 0.72, depth - 1);
      } else {
        g.fillStyle = '#ffb08a';
        g.beginPath();
        g.arc(x2, y2, w * 0.6, 0, Math.PI * 2);
        g.fill();
      }
    };
    branch(W / 2, H - 20, -Math.PI / 2, 110, 26, 4);
    g.fillStyle = '#4a4650';
    g.beginPath();
    g.ellipse(W / 2, H - 16, 52, 14, 0, 0, Math.PI * 2);
    g.fill();
  });
}

function coralFan(): Texture {
  const W = 420, H = 380;
  return canvasTexture(W, H, (g) => {
    const rnd = makeRng(31);
    g.lineCap = 'round';
    for (let i = 0; i < 70; i++) {
      const a = -Math.PI / 2 + (rnd() - 0.5) * 2.3;
      const len = 130 + rnd() * 160;
      g.strokeStyle = `rgba(255,${120 + Math.floor(rnd() * 60)},${80 + Math.floor(rnd() * 30)},0.9)`;
      g.lineWidth = 2 + rnd() * 3;
      g.beginPath();
      g.moveTo(W / 2, H - 40);
      g.quadraticCurveTo(W / 2 + Math.cos(a) * len * 0.4, H - 40 + Math.sin(a) * len * 0.6, W / 2 + Math.cos(a) * len, H - 40 + Math.sin(a) * len * 0.95);
      g.stroke();
    }
    for (const dx of [-24, 22]) {
      const grd = g.createRadialGradient(W / 2 + dx - 6, H - 52, 4, W / 2 + dx, H - 40, 30);
      grd.addColorStop(0, '#b38ad8');
      grd.addColorStop(1, '#5b3d86');
      g.fillStyle = grd;
      g.beginPath();
      g.arc(W / 2 + dx, H - 40, 28, 0, Math.PI * 2);
      g.fill();
    }
  });
}

function rocks(): Texture {
  const W = 420, H = 300;
  return canvasTexture(W, H, (g) => {
    const blob = (cx: number, cy: number, rx: number, ry: number, seed: number) => {
      const rnd = makeRng(seed);
      const grd = g.createLinearGradient(cx - rx, cy - ry, cx + rx * 0.4, cy + ry);
      grd.addColorStop(0, '#a3b3bb');
      grd.addColorStop(0.55, '#6c7c86');
      grd.addColorStop(1, '#38444c');
      g.fillStyle = grd;
      g.beginPath();
      const n = 18;
      for (let i = 0; i <= n; i++) {
        const a = (i / n) * Math.PI * 2;
        const r = 1 + (rnd() - 0.5) * 0.12;
        const x = cx + Math.cos(a) * rx * r, y = cy + Math.sin(a) * ry * r;
        if (i === 0) g.moveTo(x, y);
        else g.lineTo(x, y);
      }
      g.closePath();
      g.fill();
    };
    blob(150, 180, 120, 95, 1);
    blob(270, 200, 110, 82, 2);
    blob(210, 120, 100, 80, 3);
    blob(90, 260, 40, 26, 4);
    blob(340, 262, 46, 28, 5);
  });
}

function anemone(): Texture {
  const W = 360, H = 320;
  return canvasTexture(W, H, (g) => {
    g.lineCap = 'round';
    const rnd = makeRng(5);
    for (let i = 0; i < 26; i++) {
      const a = -Math.PI / 2 + (i / 25 - 0.5) * 2.6;
      const len = 90 + rnd() * 50;
      g.strokeStyle = i % 2 ? '#d47be0' : '#f0a6f2';
      g.lineWidth = 14;
      g.beginPath();
      g.moveTo(W / 2, 190);
      g.quadraticCurveTo(W / 2 + Math.cos(a) * len * 0.6 + 14, 190 + Math.sin(a) * len * 0.5, W / 2 + Math.cos(a) * len, 190 + Math.sin(a) * len);
      g.stroke();
    }
    const grd = g.createLinearGradient(0, 180, 0, 290);
    grd.addColorStop(0, '#d46ed6');
    grd.addColorStop(1, '#8a3b95');
    g.fillStyle = grd;
    g.beginPath();
    g.ellipse(W / 2, 235, 48, 58, 0, 0, Math.PI * 2);
    g.fill();
    g.fillStyle = '#5f6e7a';
    g.beginPath();
    g.ellipse(W / 2, 292, 90, 22, 0, 0, Math.PI * 2);
    g.fill();
  });
}

function wreck(): Texture {
  const W = 512, H = 360;
  return canvasTexture(W, H, (g) => {
    const grd = g.createLinearGradient(0, 80, 0, 340);
    grd.addColorStop(0, '#6a5240');
    grd.addColorStop(1, '#2e2118');
    g.fillStyle = grd;
    g.beginPath();
    g.moveTo(40, 120);
    g.quadraticCurveTo(80, 330, 260, 340);
    g.quadraticCurveTo(430, 330, 480, 200);
    g.lineTo(420, 210);
    g.lineTo(380, 150);
    g.lineTo(330, 220);
    g.lineTo(250, 170);
    g.lineTo(190, 230);
    g.lineTo(120, 140);
    g.closePath();
    g.fill();
    g.strokeStyle = 'rgba(20,12,8,0.6)';
    g.lineWidth = 3;
    for (let i = 0; i < 6; i++) {
      g.beginPath();
      g.moveTo(60 + i * 8, 170 + i * 26);
      g.quadraticCurveTo(250, 250 + i * 16, 460 - i * 10, 210 + i * 18);
      g.stroke();
    }
    g.strokeStyle = '#4c3a2c';
    g.lineWidth = 10;
    g.beginPath();
    g.moveTo(250, 300);
    g.lineTo(210, 40);
    g.stroke();
  });
}

function vent(): Texture {
  const W = 300, H = 380;
  return canvasTexture(W, H, (g) => {
    const grd = g.createLinearGradient(0, 40, 0, 370);
    grd.addColorStop(0, '#4a4040');
    grd.addColorStop(1, '#1e1a1c');
    g.fillStyle = grd;
    g.beginPath();
    g.moveTo(40, 370);
    g.lineTo(110, 120);
    g.lineTo(128, 60);
    g.lineTo(172, 60);
    g.lineTo(190, 120);
    g.lineTo(260, 370);
    g.closePath();
    g.fill();
    g.strokeStyle = '#ff7a2a';
    g.globalAlpha = 0.8;
    g.lineWidth = 3;
    g.beginPath();
    g.moveTo(150, 64);
    g.lineTo(140, 140);
    g.lineTo(158, 210);
    g.lineTo(146, 290);
    g.stroke();
    g.globalAlpha = 1;
    const glow = g.createRadialGradient(150, 60, 2, 150, 60, 40);
    glow.addColorStop(0, 'rgba(255,170,80,0.9)');
    glow.addColorStop(1, 'rgba(255,120,40,0)');
    g.fillStyle = glow;
    g.fillRect(100, 20, 100, 80);
  });
}
