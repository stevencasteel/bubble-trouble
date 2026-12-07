/**
 * src/render/ui/index.ts — everything in screen space that reads as UI.
 *
 * Owner: ui agent (everything under src/render/ui/).
 *
 *   theme.ts    palette, type scale, easing, springs, TextKit (crisp text)
 *   draw.ts     sea-glass frames, wells, pills, key caps, tiny Clawd + fish icons
 *   sparks.ts   pooled screen-space particles (stars, confetti, bubbles)
 *   button.ts   pill button (mouse + touch)
 *   hud.ts      side panels (layers.panels) + live readouts (layers.hud)
 *   banners.ts  ROUND/READY/GO/HURRY/ROUND CLEAR + tally, every 'callout'
 *   card.ts     first-encounter card (overlays z 500)
 *   title.ts    title screen + logo (overlays z 100)
 *   menus.ts    pause (z 600) and game over (z 700)
 *
 * Layers: panels (outside the shaking world), hud, overlays (zIndex 0..999;
 * the app's touch controls sit at 1000). Screens set eventMode 'static' only
 * while visible. UI animates with real dt; banners freeze while paused or
 * while a card holds the sim.
 *
 * API: createUi(ctx: RenderContext): Promise<RenderModule>
 */

import type { GameState } from '../../sim/types';
import type { RenderContext, RenderModule } from '../context';
import { createBanners } from './banners';
import { createCard } from './card';
import { createHud } from './hud';
import { createGameOver, createPause } from './menus';
import { TextKit } from './theme';
import { createTitle } from './title';

export async function createUi(ctx: RenderContext): Promise<RenderModule> {
  const kit = new TextKit(ctx);
  const hud = createHud(ctx, kit);
  const banners = createBanners(ctx, kit);
  const title = createTitle(ctx, kit);
  const card = createCard(ctx, kit);
  const pause = createPause(ctx, kit);
  const over = createGameOver(ctx, kit);

  const reset = () => {
    hud.reset();
    banners.reset();
  };
  ctx.appEvents.on('sourceReset', reset);

  return {
    update(dt: number, s: Readonly<GameState>) {
      const app = ctx.getApp();
      hud.update(dt, s, app);
      banners.update(dt, s, app);
      title.update(dt, s, app);
      card.update(dt, s, app);
      pause.update(dt, s, app);
      over.update(dt, s, app);
    },
  };
}
