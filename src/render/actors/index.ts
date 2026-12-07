/**
 * src/render/actors/index.ts — Clawd (state.player and state.extraPlayers)
 * and the four fish (state.enemies) in every state, plus their contact
 * shadows (decals) and Spitz's aim line.
 *
 * Owner: actors agent (everything under src/render/actors/).
 * Layers: entities (zIndex = drawn y + small bias; squished/crushed bodies
 * sort just in front of the bubble they are stuck to), decals (own contact
 * shadows). The aim line lives in entities at a very low zIndex so it sits
 * on the floor under every bubble and character.
 *
 * Files: clawd.ts (hero), fish.ts (state → pose for every fish, shared
 * overlays), gnasher/voltz/spitz/whirl.ts (per-kind art), eye.ts, shell.ts
 * (capture/trap bubble), paint.ts (colour, gradients, soft textures, springs).
 *
 * Static geometry is built once in shared GraphicsContexts; per frame only
 * transforms change, except Voltz's spine, Whirl's curl, lids/mouths
 * (redrawn when their quantised value changes) and the aim line.
 *
 * API: createActors(ctx: RenderContext): Promise<RenderModule>
 */

import { Container, Graphics } from 'pixi.js';
import { lerpPos } from '../../sim/grid';
import { ATTACH_OFFSET, ATTACH_SPACING } from '../../sim/constants';
import type { EnemyState, GameState, PlayerState, Vec2 } from '../../sim/types';
import type { RenderContext, RenderModule } from '../context';
import { ClawdView } from './clawd';
import { FishView, type FishFrame } from './fish';

export async function createActors(ctx: RenderContext): Promise<RenderModule> {
  const players = new Map<number, ClawdView>();
  const fish = new Map<number, FishView>();
  const entities = ctx.layers.entities;
  const shadows = new Container({ label: 'actors-shadows' });
  ctx.layers.decals.addChild(shadows);
  const aim = new Graphics({ label: 'actors-aim' });
  aim.zIndex = -100000;
  entities.addChild(aim);

  const at: Vec2 = { x: 0, y: 0 };
  const bubbleY = new Map<number, number>();
  const bubbleX = new Map<number, number>();
  const seen = new Set<number>();
  const frame: FishFrame = { dt: 0, pos: at, player: { x: 0, y: 0 }, bubbleY: NaN, stack: 0 };

  function clear(): void {
    for (const v of players.values()) v.destroy();
    for (const v of fish.values()) v.destroy();
    players.clear();
    fish.clear();
  }
  ctx.appEvents.on('sourceReset', clear);

  // ------------------------------------------------------------ event juice
  const E = ctx.events;
  const player = (id = 1) => players.get(id);
  E.on('playerBlocked', (e) => {
    const ax = Math.abs(e.dir.x);
    player()?.punch(-ax * 2.5 + (1 - ax) * 1.5, -(1 - ax) * 2.5 + ax * 1.5);
  });
  E.on('clunk', () => player()?.punch(-2, 2));
  E.on('respawn', () => player()?.reappear());
  E.on('playerDied', (e) => {
    if (e.killerId !== undefined) fish.get(e.killerId)?.snap();
  });
  E.on('pop', (e) => {
    if (e.enemyId !== undefined) fish.get(e.enemyId)?.punch(-2.5, 2.5);
  });
  E.on('launch', (e) => {
    if (!e.byPlayer) fish.get(e.pusherId)?.punch(Math.abs(e.dir.x) * 3, Math.abs(e.dir.y) * 3);
  });
  E.on('trapFire', (e) => fish.get(e.enemyId)?.punch(-3, 3));
  E.on('stun', (e) => fish.get(e.enemyId)?.punch(3, -3));
  E.on('release', (e) => fish.get(e.enemyId)?.punch(4, -4));
  E.on('enemyRelocated', (e) => fish.get(e.enemyId)?.reappear());

  // ------------------------------------------------------------ update
  function stuckY(id: number): number {
    if (id < 0) return NaN;
    const y = bubbleY.get(id);
    return y === undefined ? NaN : y;
  }

  function updatePlayer(p: PlayerState, dt: number, alpha: number): void {
    seen.add(p.id);
    let v = players.get(p.id);
    if (!v) {
      v = new ClawdView(p.id);
      players.set(p.id, v);
      entities.addChild(v.root);
      shadows.addChild(v.shadow);
    }
    lerpPos(p, alpha, at);
    v.update(p, at, dt, p.state === 'crushed' ? stuckY(p.attachedTo) : NaN);
  }

  function updateFish(e: EnemyState, dt: number, alpha: number): void {
    if (e.state === 'dead') return;
    seen.add(e.id);
    let v = fish.get(e.id);
    if (!v || v.kind !== e.kind) {
      v?.destroy();
      v = new FishView(e.id, e.kind, e.phase);
      fish.set(e.id, v);
      entities.addChild(v.root);
      shadows.addChild(v.shadow);
    }
    lerpPos(e, alpha, at);
    frame.dt = dt;
    frame.pos = at;
    frame.bubbleY = e.state === 'squished' ? stuckY(e.attachedTo) : NaN;
    frame.stack = 0;
    if (!Number.isNaN(frame.bubbleY)) {
      const bx = bubbleX.get(e.attachedTo) ?? at.x;
      const dist = Math.abs(e.squashDir.x) > 0 ? Math.abs(at.x - bx) : Math.abs(at.y - frame.bubbleY);
      frame.stack = Math.max(0, Math.round((dist - ATTACH_OFFSET) / ATTACH_SPACING));
    }
    v.update(e, frame);
    if (e.state === 'charge' && e.aim) v.drawAim(aim, e, at, ctx.time.world);
  }

  return {
    update(_dt: number, state: Readonly<GameState>) {
      const dt = ctx.time.worldDt;
      const alpha = ctx.time.alpha;
      seen.clear();
      bubbleY.clear();
      bubbleX.clear();
      let needBubbles = state.player.state === 'crushed';
      for (const e of state.enemies) if (e.state === 'squished') needBubbles = true;
      for (const p of state.extraPlayers) if (p.state === 'crushed') needBubbles = true;
      if (needBubbles) {
        for (const b of state.bubbles) {
          bubbleY.set(b.id, b.prevPos.y + (b.pos.y - b.prevPos.y) * alpha);
          bubbleX.set(b.id, b.prevPos.x + (b.pos.x - b.prevPos.x) * alpha);
        }
      }

      aim.clear();
      lerpPos(state.player, alpha, frame.player);
      updatePlayer(state.player, dt, alpha);
      for (const p of state.extraPlayers) updatePlayer(p, dt, alpha);
      for (const e of state.enemies) updateFish(e, dt, alpha);

      for (const [id, v] of players) {
        if (!seen.has(id)) {
          v.destroy();
          players.delete(id);
        }
      }
      for (const [id, v] of fish) {
        if (!seen.has(id)) {
          v.destroy();
          fish.delete(id);
        }
      }
    },
    reset: clear,
    destroy() {
      clear();
      aim.destroy();
      shadows.destroy();
    },
  };
}
