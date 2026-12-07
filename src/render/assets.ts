/**
 * src/render/assets.ts — optional texture loading by name.
 *
 * Owner: app agent. Used by every render module.
 *
 * Images live in public/assets/img/ and are listed in
 * public/assets/img/manifest.json (written by the environment agent's art
 * processing tool):
 *     { "images": ["seabed_shallows.webp", "portrait_voltz.webp", ...] }
 * The texture name is the file name without extension ("seabed_shallows").
 * Only listed files are ever requested, so a missing image never causes a
 * network error: `texture(name)` simply returns null and the caller draws its
 * procedural fallback.
 *
 * Usage:
 *     const tex = await ctx.assets.get('seabed_reef');   // Texture | null
 *     const now = ctx.assets.texture('seabed_reef');     // Texture | null (only if already loaded)
 *     await ctx.assets.load(['vista_reef', 'seabed_reef']); // preload a set
 */

import { Assets, type Texture } from 'pixi.js';

export interface AssetStore {
  /** Resolves once the manifest has been read (always resolves). */
  readonly ready: Promise<void>;
  /** The image is listed in the manifest. */
  has(name: string): boolean;
  /** Loaded texture or null (never throws). */
  texture(name: string): Texture | null;
  /** Load (once) and return the texture, or null if missing/failed. */
  get(name: string): Promise<Texture | null>;
  /** Preload several; missing names are ignored. */
  load(names: string[]): Promise<void>;
  /** All listed names. */
  names(): string[];
  /** URL for a listed image (for DOM use), or null. */
  url(name: string): string | null;
  /** Load progress for the boot screen: textures requested so far and how many settled. */
  stats(): { requested: number; settled: number };
}

const BASE = `${import.meta.env.BASE_URL}assets/img/`;

export function createAssets(): AssetStore {
  const files = new Map<string, string>();
  const loaded = new Map<string, Texture | null>();
  const pending = new Map<string, Promise<Texture | null>>();
  let requested = 0;
  let settled = 0;

  const ready = (async () => {
    try {
      const res = await fetch(`${BASE}manifest.json`, { cache: 'no-cache' });
      if (!res.ok) return;
      const text = await res.text();
      const json = JSON.parse(text) as { images?: Array<string | { file: string; name?: string }> };
      for (const entry of json.images ?? []) {
        const file = typeof entry === 'string' ? entry : entry.file;
        const name = typeof entry === 'string' ? file.replace(/\.[a-z0-9]+$/i, '') : entry.name ?? file.replace(/\.[a-z0-9]+$/i, '');
        files.set(name, file);
      }
    } catch {
      // No manifest (or opened from file://): everything falls back to procedural art.
    }
  })();

  async function get(name: string): Promise<Texture | null> {
    await ready;
    if (loaded.has(name)) return loaded.get(name) ?? null;
    const file = files.get(name);
    if (!file) return null;
    let p = pending.get(name);
    if (!p) {
      requested++;
      p = Assets.load<Texture>({ alias: `img:${name}`, src: BASE + file })
        .then((t) => t ?? null)
        .catch(() => null)
        .then((t) => {
          settled++;
          loaded.set(name, t);
          pending.delete(name);
          return t;
        });
      pending.set(name, p);
    }
    return p;
  }

  return {
    ready,
    has: (name) => files.has(name),
    texture: (name) => loaded.get(name) ?? null,
    get,
    load: async (names) => {
      await Promise.all(names.map(get));
    },
    names: () => [...files.keys()],
    url: (name) => (files.has(name) ? BASE + files.get(name) : null),
    stats: () => ({ requested, settled }),
  };
}
