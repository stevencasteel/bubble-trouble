/**
 * src/render/env/seabed.ts — bakes the seabed floor of one biome into a
 * RenderTexture (shader: tinted, low-contrast texture detail or a procedural
 * pattern). Static, so it costs nothing per frame. Owner: environment agent.
 */

import { RenderTexture, Sprite, Texture, TilingSprite, Container, Graphics, type Renderer } from 'pixi.js';
import { FIELD_H, FIELD_W } from '../../sim/constants';
import type { BiomeLook } from './biomes';
import { FRAG, makeQuadMesh } from './shaders';
import { rgb01 } from './util';

export interface TexStats {
  mean: [number, number, number];
  /** Standard deviation of luminance (0..1). */
  std: number;
}

const statsCache = new WeakMap<Texture, TexStats>();

/** Average colour (0..1) and luminance spread of a texture, sampled through a small canvas. */
export function textureStats(tex: Texture): TexStats {
  const hit = statsCache.get(tex);
  if (hit) return hit;
  let stats: TexStats = { mean: [0.5, 0.5, 0.5], std: 0.1 };
  try {
    const res = tex.source.resource as CanvasImageSource | undefined;
    if (res) {
      const N = 64;
      const c = document.createElement('canvas');
      c.width = c.height = N;
      const g = c.getContext('2d', { willReadFrequently: true });
      if (g) {
        g.drawImage(res, 0, 0, N, N);
        const d = g.getImageData(0, 0, N, N).data;
        let r = 0, gg = 0, b = 0, l = 0, l2 = 0;
        for (let i = 0; i < d.length; i += 4) {
          r += d[i];
          gg += d[i + 1];
          b += d[i + 2];
          const y = (d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114) / 255;
          l += y;
          l2 += y * y;
        }
        const n = d.length / 4;
        const ml = l / n;
        stats = { mean: [r / n / 255, gg / n / 255, b / n / 255], std: Math.sqrt(Math.max(0, l2 / n - ml * ml)) };
      }
    }
  } catch {
    // Tainted or unreadable: keep the neutral stats.
  }
  statsCache.set(tex, stats);
  return stats;
}

/** Prepare an image for tiling in a shader: repeat wrap + mipmaps (before first upload). */
export function prepareTiling(tex: Texture): void {
  const src = tex.source;
  src.style.addressMode = 'repeat';
  src.style.mipmapFilter = 'linear';
  src.style.maxAnisotropy = 4;
  if (!src.autoGenerateMipmaps) {
    src.autoGenerateMipmaps = true;
    src.updateMipmaps();
  }
}

export interface SeabedBake {
  sprite: Sprite;
  rt: RenderTexture | null;
  /** Re-render (texture arrived, resolution changed). */
  bake(tex: Texture | null, resolution: number): void;
  destroy(): void;
}

let seedCounter = 0;

export function createSeabedBake(renderer: Renderer, look: BiomeLook, useShader: boolean): SeabedBake {
  const seed = 3.7 + (seedCounter++ % 4) * 11.3;
  const sprite = new Sprite();
  let rt: RenderTexture | null = null;

  const mesh = useShader
    ? makeQuadMesh(
        FRAG.seabed,
        { x: 0, y: 0, w: FIELD_W, h: FIELD_H },
        {
          uHasTex: { value: 0, type: 'f32' },
          uTexMean: { value: new Float32Array([0.5, 0.5, 0.5]), type: 'vec3<f32>' },
          uTexStd: { value: 0.1, type: 'f32' },
          uTexMix: { value: look.floorTexMix, type: 'f32' },
          uField: { value: new Float32Array([FIELD_W, FIELD_H]), type: 'vec2<f32>' },
          uTile: { value: look.floorTile, type: 'f32' },
          uTop: { value: new Float32Array(rgb01(look.floorTop)), type: 'vec3<f32>' },
          uBottom: { value: new Float32Array(rgb01(look.floorBottom)), type: 'vec3<f32>' },
          uDetail: { value: look.floorDetail, type: 'f32' },
          uChroma: { value: look.floorChroma, type: 'f32' },
          uStyle: { value: look.floorStyle, type: 'f32' },
          uSeed: { value: seed, type: 'f32' },
          uCrest: { value: new Float32Array(rgb01(look.floorCrest ?? look.floorTop)), type: 'vec3<f32>' },
          uCrestMix: { value: look.floorCrestMix ?? 0, type: 'f32' },
        },
        { uTex: Texture.WHITE },
      )
    : null;

  function bake(tex: Texture | null, resolution: number): void {
    if (!rt || Math.abs(rt.source.resolution - resolution) > 0.01) {
      rt?.destroy(true);
      rt = RenderTexture.create({ width: FIELD_W, height: FIELD_H, resolution, antialias: false });
      sprite.texture = rt;
    }
    if (mesh) {
      const res = mesh.shader!.resources as Record<string, any>;
      const u = res.envUniforms.uniforms;
      if (tex) {
        prepareTiling(tex);
        res.uTex = tex.source;
        u.uHasTex = 1;
        const st = textureStats(tex);
        (u.uTexMean as Float32Array).set(st.mean);
        u.uTexStd = st.std;
      } else {
        res.uTex = Texture.WHITE.source;
        u.uHasTex = 0;
      }
      renderer.render({ container: mesh, target: rt, clear: true, clearColor: [0, 0, 0, 1] });
    } else {
      // WebGPU fallback: tinted tiling sprite over a gradient.
      const c = new Container();
      const g = new Graphics();
      const bands = 24;
      for (let i = 0; i < bands; i++) {
        const k = i / (bands - 1);
        g.rect(0, (FIELD_H * i) / bands, FIELD_W, FIELD_H / bands + 1).fill(mix(look.floorTop, look.floorBottom, k));
      }
      c.addChild(g);
      if (tex) {
        const t = new TilingSprite({ texture: tex, width: FIELD_W, height: FIELD_H });
        t.tileScale.set(look.floorTile / tex.width);
        t.tint = look.floorTop;
        t.alpha = look.floorDetail;
        c.addChild(t);
      }
      renderer.render({ container: c, target: rt, clear: true, clearColor: [0, 0, 0, 1] });
      c.destroy({ children: true });
    }
  }

  return {
    sprite,
    get rt() {
      return rt;
    },
    bake,
    destroy() {
      sprite.destroy();
      rt?.destroy(true);
      rt = null;
      mesh?.destroy();
    },
  };
}

function mix(a: number, b: number, k: number): number {
  const ar = (a >> 16) & 255, ag = (a >> 8) & 255, ab = a & 255;
  const br = (b >> 16) & 255, bg = (b >> 8) & 255, bb = b & 255;
  return (Math.round(ar + (br - ar) * k) << 16) | (Math.round(ag + (bg - ag) * k) << 8) | Math.round(ab + (bb - ab) * k);
}
