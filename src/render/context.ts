/**
 * src/render/context.ts — the RenderContext every render module receives,
 * the layer stack, and the RenderModule interface.
 *
 * Owner: app agent (together with scene.ts / assets.ts). SHARED CONTRACT for
 * the env, bubbles, actors, fx and ui agents: additive changes only without
 * orchestrator sign-off.
 *
 * Coordinate spaces
 * - Stage space: 1280×720 logical px. `ctx.stage` is scaled/letterboxed to the
 *   window; anything added under it uses logical px.
 * - Arena space: the arena layers (seabed … fx) are children of `ctx.arena`,
 *   positioned at (FIELD_X, FIELD_Y), so sim `pos` values can be used as-is.
 *
 * Layer stack (draw order, bottom → top) and who adds children:
 *   world (camera group: ONLY fx moves/scales/rotates it or sets filters on it)
 *     background     env: vista, water gradient, ambient rising motes behind the
 *                    arena (may extend beyond 1280×720 to fill the letterbox)
 *     arena @ FIELD_X,FIELD_Y
 *       seabed        env: seabed texture, decor props, the springy arena rim
 *                     (reacts to 'wallThump' / wall 'impact')
 *       caustics      env (never hide lanes: keep it subtle)
 *       danger        bubbles+fx: lit-dynamite blast footprint, Clawd's push/pop target hint
 *       decals        fx: splat decals; bubbles+fx and actors: their own contact shadows
 *       entities      y-sorted (sortableChildren), zIndex = pos.y (+ small bias):
 *                       bubbles+fx: one Container per bubble holding body, contents
 *                         AND gloss/iridescence (so the gloss y-sorts with its bubble),
 *                         Spitz trap bubbles (state.projectiles), air bubbles (state.airs)
 *                       actors: Clawd (player + extraPlayers), fish
 *       bubbleOverlay bubbles+fx: ONLY things that must sit above every entity:
 *                     jewel glow links (state.jewels.links), moving-bubble speed streaks.
 *                     Never per-bubble gloss (it would paint over fish in front).
 *       fx            fx: particles, world-space score popups (from 'points'), rings, shockwaves
 *   panels           ui: side panel frames — OUTSIDE world so they never shake apart
 *                    from the hud readouts drawn on them (env may add ambience in background)
 *   post             fx: vignette, flash, bloom composite; env: god rays (screen space)
 *   hud              ui: score/bonus/round readouts, screen banners and 'callout' text
 *   overlays         sortableChildren. ui: title, pause, game over, first-encounter card
 *                    (zIndex 0..999); app: touch controls (zIndex 1000, shown only in
 *                    mode 'play' with no card; ui screens set eventMode 'static' only
 *                    while visible, 'none' otherwise, so they never eat touch input)
 *
 * Rules: each module only adds/removes its OWN children in a layer and never
 * touches another module's display objects. Only the fx module sets filters
 * on `world`/`stage`; others may filter their own containers.
 *
 * Interpolation: draw moving things at lerpPos(entity, ctx.time.alpha)
 * (src/sim/grid.ts) instead of `pos`; see FrameTime.alpha.
 */

import type { Application, Container } from 'pixi.js';
import type { AppCommands, AppEvent, AppView } from '../app/types';
import type { Emitter, SimEvent } from '../sim/events';
import type { GameState } from '../sim/types';
import type { AssetStore } from './assets';

export interface Layers {
  background: Container;
  panels: Container;
  seabed: Container;
  caustics: Container;
  danger: Container;
  decals: Container;
  /** sortableChildren = true; set child.zIndex = arena y (+ small bias). */
  entities: Container;
  /** Above all entities: jewel links, speed streaks only (see header). */
  bubbleOverlay: Container;
  fx: Container;
  post: Container;
  hud: Container;
  overlays: Container;
}

export type LayerName = keyof Layers;

/** Live viewport info (mutated in place on resize; also see appEvents 'resize'). */
export interface ViewInfo {
  /** Window size in CSS px. */
  width: number;
  height: number;
  /** Logical→CSS scale of the 1280×720 stage. */
  scale: number;
  /** Stage top-left offset in CSS px (letterbox). */
  offsetX: number;
  offsetY: number;
  /** Renderer resolution (device pixel ratio). */
  dpr: number;
  /**
   * Resolution to give Text/canvas-generated textures so they stay crisp at
   * the current scale: dpr * scale (rounded up a little). Re-create or update
   * text resolution on 'resize'.
   */
  textResolution: number;
  /** Visible logical-space rectangle including letterbox margins (for full-bleed backgrounds). */
  visible: { x: number; y: number; w: number; h: number };
}

/** Live frame timing (mutated in place every frame). */
export interface FrameTime {
  /** Real seconds since boot. */
  now: number;
  /** Real seconds this frame (clamped to 0.1). Use for UI. */
  dt: number;
  /**
   * World seconds this frame: dt × timeScale. Use for arena animation that
   * should slow during hit-stop and stop while paused.
   */
  worldDt: number;
  /** 1 normally, 0.15 during hit-stop, 0 while paused or while a card holds the sim. */
  timeScale: number;
  /** Accumulated worldDt since boot. */
  world: number;
  frame: number;
  hitstop: boolean;
  paused: boolean;
  /** A first-encounter card is holding the sim (AppView.card). */
  held: boolean;
  /**
   * Sim interpolation factor 0..1 = leftover accumulator / SIM_DT. Draw
   * lerp(prevPos, pos, alpha) (lerpPos in src/sim/grid.ts). It stays
   * constant while the sim is frozen (pause, hit-stop, card), so nothing jumps.
   */
  alpha: number;
}

export interface RenderContext {
  app: Application;
  /** Logical 1280×720 root (letterboxed). */
  stage: Container;
  /** Camera group: background + arena (fx shakes/zooms it). Panels, hud and overlays are outside. */
  world: Container;
  /** Arena-space group at (FIELD_X, FIELD_Y). */
  arena: Container;
  layers: Layers;
  assets: AssetStore;
  /** Current sim state (Game or gallery). Read-only. */
  getState(): Readonly<GameState>;
  /** Sim events, re-emitted by the app after each sim step. */
  events: Emitter<SimEvent>;
  /** App events (mode changes, mute, resize, sourceReset). */
  appEvents: Emitter<AppEvent>;
  time: FrameTime;
  view: ViewInfo;
  getApp(): AppView;
  commands: AppCommands;
}

/**
 * What every render module factory returns. `update` is called once per
 * rendered frame, after the sim steps for that frame, in this order:
 * env, bubbles, actors, fx, ui.
 *   dt    = real frame seconds (ctx.time.dt); use ctx.time.worldDt for world motion.
 *   state = ctx.getState()
 * `reset` is called on appEvents 'sourceReset' if you prefer a method to a listener.
 */
export interface RenderModule {
  update(dt: number, state: Readonly<GameState>): void;
  reset?(): void;
  destroy?(): void;
}

export type RenderModuleFactory = (ctx: RenderContext) => RenderModule | Promise<RenderModule>;
