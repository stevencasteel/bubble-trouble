/**
 * src/app/save.ts — persistent settings, high score and first-encounter
 * flags (localStorage, guarded so private mode / file:// never throws).
 * Owner: app agent.
 *
 * `seen` persists across games and sessions: each enemy's intro card is shown
 * once per player (first real, non-demo hatch of that kind), not once per run.
 */

import type { EnemyKind } from '../sim/types';

const KEY = 'clawds-deep-dive:v1';

export interface SaveData {
  hiScore: number;
  muted: boolean;
  seen: Record<EnemyKind, boolean>;
}

function defaults(): SaveData {
  return { hiScore: 0, muted: false, seen: { gnasher: false, voltz: false, spitz: false, whirl: false } };
}

export function loadSave(): SaveData {
  const def = defaults();
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return def;
    const j = JSON.parse(raw) as Partial<SaveData>;
    const seen = def.seen;
    if (j.seen && typeof j.seen === 'object') for (const k of Object.keys(seen) as EnemyKind[]) seen[k] = !!j.seen[k];
    return { hiScore: Number(j.hiScore) || 0, muted: !!j.muted, seen };
  } catch {
    return def;
  }
}

export function writeSave(d: SaveData): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    // ignore
  }
}
