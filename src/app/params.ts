/**
 * src/app/params.ts — URL query parameters (DESIGN.md "URL params for testing").
 * Owner: app agent.
 */

import type { QualityLevel, UrlParams } from './types';

function bool(v: string | null): boolean {
  return v !== null && v !== '0' && v !== 'false' && v !== 'no';
}

function int(v: string | null): number | null {
  if (v === null || v === '') return null;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : null;
}

function quality(v: string | null): QualityLevel | null {
  return v === 'high' || v === 'medium' || v === 'low' ? v : null;
}

export function parseParams(search: string = location.search): UrlParams {
  const q = new URLSearchParams(search);
  const scenario = q.get('scenario');
  const dpr = q.get('dpr');
  const touch = q.get('touch');
  return {
    round: int(q.get('round')),
    autoplay: q.has('autoplay') ? bool(q.get('autoplay')) : !!scenario,
    scenario: scenario || null,
    seed: int(q.get('seed')),
    mute: bool(q.get('mute')),
    fps: bool(q.get('fps')),
    gallery: bool(q.get('gallery')),
    renderer: q.get('renderer') === 'webgpu' ? 'webgpu' : 'webgl',
    dpr: dpr ? Math.max(0.5, Math.min(4, Number(dpr) || 1)) : null,
    touch: touch === null ? null : bool(touch),
    cards: q.has('cards') ? bool(q.get('cards')) : true,
    quality: quality(q.get('quality')),
  };
}
