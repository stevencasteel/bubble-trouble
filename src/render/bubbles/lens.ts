/**
 * src/render/bubbles/lens.ts — the refracting body of a bubble.
 *
 * Every bubble body is a small radial Mesh textured with a per-frame snapshot
 * of the seabed (+ caustics + danger floor) behind the arena. Its UVs are a
 * lens mapping of the vertex positions: the centre magnifies, the rim
 * compresses and flips the image like a ball lens. All lenses share the same
 * snapshot texture and are forced into Pixi's batcher, so 100 refracting
 * bubbles cost a handful of draw calls instead of 100 filters.
 *
 * Owner: bubbles+fx.
 */

import { Container, Mesh, MeshGeometry, RenderTexture, type Renderer, type Texture } from 'pixi.js';
import { BUBBLE_R, FIELD_H, FIELD_W } from '../../sim/constants';

/** Ring radii (fraction of R): dense near the rim where the lens bends most. */
const RINGS = [0, 0.28, 0.5, 0.66, 0.78, 0.87, 0.93, 0.975, 1.0];
const SEGMENTS = 30;

/** Magnification at the centre (<1 = zoom in) and rim bend strength. */
const LENS_MAG = 0.74;
const LENS_BEND = 1.32;

interface LensTemplate {
  positions: Float32Array;
  indices: Uint32Array;
  /** Per-vertex lens sample offset (logical px, before squash). */
  lensX: Float32Array;
  lensY: Float32Array;
  count: number;
}

let template: LensTemplate | null = null;

function buildTemplate(): LensTemplate {
  const verts: number[] = [];
  const lx: number[] = [];
  const ly: number[] = [];
  const R = BUBBLE_R + 0.6; // tiny overlap under the glass rim
  verts.push(0, 0);
  lx.push(0);
  ly.push(0);
  for (let ri = 1; ri < RINGS.length; ri++) {
    const r = RINGS[ri];
    const z = Math.sqrt(Math.max(0, 1 - r * r));
    const k = LENS_MAG * (1 - LENS_BEND * (1 - z));
    for (let s = 0; s < SEGMENTS; s++) {
      const a = (s / SEGMENTS) * Math.PI * 2;
      const x = Math.cos(a) * r * R;
      const y = Math.sin(a) * r * R;
      verts.push(x, y);
      // A slight downward bias: bubbles look like they sit above the floor.
      lx.push(x * k);
      ly.push(y * k + 2.5 * r * r);
    }
  }
  const idx: number[] = [];
  // Centre fan.
  for (let s = 0; s < SEGMENTS; s++) idx.push(0, 1 + s, 1 + ((s + 1) % SEGMENTS));
  for (let ri = 1; ri < RINGS.length - 1; ri++) {
    const a0 = 1 + (ri - 1) * SEGMENTS;
    const b0 = 1 + ri * SEGMENTS;
    for (let s = 0; s < SEGMENTS; s++) {
      const s1 = (s + 1) % SEGMENTS;
      idx.push(a0 + s, b0 + s, b0 + s1, a0 + s, b0 + s1, a0 + s1);
    }
  }
  return {
    positions: new Float32Array(verts),
    indices: new Uint32Array(idx),
    lensX: new Float32Array(lx),
    lensY: new Float32Array(ly),
    count: verts.length / 2,
  };
}

export interface Lens {
  mesh: Mesh;
  /** Update UVs for a bubble drawn at arena (px, py) with squash scale (sx, sy). */
  update(px: number, py: number, sx: number, sy: number): void;
}

export function createLens(texture: Texture): Lens {
  template ??= buildTemplate();
  const t = template;
  const uvs = new Float32Array(t.count * 2);
  const geometry = new MeshGeometry({ positions: t.positions.slice(), uvs, indices: t.indices });
  geometry.batchMode = 'batch';
  const mesh = new Mesh({ geometry, texture, label: 'bubble.lens' });
  const buf = geometry.getBuffer('aUV');
  let lpx = NaN;
  let lpy = NaN;
  let lsx = NaN;
  let lsy = NaN;
  return {
    mesh,
    update(px, py, sx, sy) {
      if (px === lpx && py === lpy && sx === lsx && sy === lsy) return;
      lpx = px;
      lpy = py;
      lsx = sx;
      lsy = sy;
      const iw = 1 / FIELD_W;
      const ih = 1 / FIELD_H;
      const data = buf.data as Float32Array;
      for (let i = 0; i < t.count; i++) {
        let u = (px + sx * t.lensX[i]) * iw;
        let v = (py + sy * t.lensY[i]) * ih;
        u = u < 0.001 ? 0.001 : u > 0.999 ? 0.999 : u;
        v = v < 0.001 ? 0.001 : v > 0.999 ? 0.999 : v;
        data[i * 2] = u;
        data[i * 2 + 1] = v;
      }
      buf.update();
    },
  };
}

/**
 * The seabed snapshot every lens samples: arena-sized render texture,
 * re-rendered each frame from the given arena-space containers.
 */
export class SeabedSnapshot {
  readonly texture: RenderTexture;
  private res: number;

  constructor(res: number) {
    this.res = res;
    this.texture = RenderTexture.create({ width: FIELD_W, height: FIELD_H, resolution: res, antialias: false, label: 'bubbles.seabedSnapshot' });
  }

  /** Change resolution in place (keeps the same Texture object, so meshes need no rebind). */
  setResolution(res: number): void {
    if (Math.abs(res - this.res) < 0.01) return;
    this.res = res;
    this.texture.source.resize(FIELD_W, FIELD_H, res);
  }

  render(renderer: Renderer, sources: Container[]): void {
    let first = true;
    for (const c of sources) {
      if (!c.visible || c.children.length === 0) continue;
      renderer.render({ container: c, target: this.texture, clear: first, clearColor: [0, 0, 0, 0] });
      first = false;
    }
    if (first) renderer.render({ container: emptyContainer(), target: this.texture, clear: true, clearColor: [0, 0, 0, 0] });
  }
}

let empty: Container | null = null;
function emptyContainer(): Container {
  empty ??= new Container({ label: 'bubbles.snapshotClear' });
  return empty;
}
