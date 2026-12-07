/**
 * src/app/types.ts — app-level contracts shared with render and audio:
 * modes, app events, URL params, the read-only AppView and AppCommands.
 *
 * Owner: app agent. SHARED CONTRACT (ui and audio read it): additive changes
 * only without orchestrator sign-off.
 */

import type { EnemyKind } from '../sim/types';

export type AppMode = 'boot' | 'title' | 'play' | 'pause' | 'over';

/**
 * Adaptive render quality (src/app/quality.ts). The app lowers the renderer
 * resolution itself ('medium' caps it at 1.5, 'low' at 1). At 'low', fx should
 * skip bloom and other modules may thin out pure decoration.
 */
export type QualityLevel = 'high' | 'medium' | 'low';

/**
 * First-encounter card (DESIGN improvement). While `AppView.card` is set
 * (always inside mode 'play'), the app HOLDS the sim: no steps, world
 * timeScale 0, latched direction input kept (the key press that dismisses
 * the card is not delivered as a push). The app opens it on the sim
 * 'firstEncounter' event and closes it on a push/Enter/Esc press after
 * CARD_MIN_TIME, on AppCommands.dismissCard(), or after `autoDismiss`
 * seconds. ui draws it in `overlays` (portrait, ENEMY_INFO name + tip).
 */
export interface CardInfo {
  kind: EnemyKind;
  /** The fish that just hatched (-1 in the gallery). */
  enemyId: number;
  /** Real seconds since the card opened. */
  t: number;
  /** Real seconds after which it closes by itself. */
  autoDismiss: number;
}

export interface UrlParams {
  /** ?round=N — start directly in round N (skips the title). */
  round: number | null;
  /** ?autoplay=1 — the bot plays (skips the title). */
  autoplay: boolean;
  /** ?scenario=chain|bounce|boom — staged set-up (implies autoplay unless ?autoplay=0). */
  scenario: string | null;
  /** ?seed=N — sim seed (default: fixed per page load from the clock, outside the sim). */
  seed: number | null;
  /** ?mute=1 */
  mute: boolean;
  /** ?fps=1 — frame-rate readout. */
  fps: boolean;
  /** ?gallery=1 — every visual case on one animated board (src/sim/mock.ts). */
  gallery: boolean;
  /** ?renderer=webgpu — opt in to WebGPU (default WebGL for filter compatibility). */
  renderer: 'webgl' | 'webgpu';
  /** ?dpr=N — override device pixel ratio (testing). */
  dpr: number | null;
  /** ?touch=1 / ?touch=0 — force on-screen touch controls on/off. */
  touch: boolean | null;
  /** ?cards=0 — never show first-encounter cards (screenshots, soak tests). Default true. */
  cards: boolean;
  /** ?quality=high|medium|low — pin the render quality (default: adaptive, starting high). */
  quality: QualityLevel | null;
}

export type AppEvent =
  | { type: 'mode'; mode: AppMode; prev: AppMode }
  | { type: 'mute'; muted: boolean }
  | { type: 'resize'; width: number; height: number; scale: number }
  /** A new Game round/state source replaced the old one: drop all id-keyed sprites. */
  | { type: 'sourceReset' }
  /** First-encounter card opened (kind) or closed (null). */
  | { type: 'card'; kind: EnemyKind | null }
  /** Adaptive quality stepped down (or was pinned by ?quality=). */
  | { type: 'quality'; level: QualityLevel };

/** Read-only snapshot of app state for ui/audio (ctx.getApp()). */
export interface AppView {
  mode: AppMode;
  /** Real seconds since entering `mode`. */
  modeT: number;
  muted: boolean;
  hiScore: number;
  /** The game that just ended set a new high score. */
  newBest: boolean;
  /** True when the bot is driving (title attract mode or ?autoplay). */
  botDriving: boolean;
  gallery: boolean;
  fps: number;
  /**
   * The player is on a touch screen: show touch hints instead of key caps. Live:
   * turns on at the first finger touch and off again on a key press or gamepad
   * input (pinned by ?touch=0|1). The app's touch controls show only in mode
   * 'play' with no card.
   */
  touch: boolean;
  /** Current adaptive quality level (see QualityLevel). */
  quality: QualityLevel;
  /** At least one gamepad is connected and was used last. */
  gamepad: boolean;
  /** The page is fullscreen / the browser supports element fullscreen (false on iPhone). */
  fullscreen: boolean;
  fullscreenSupported: boolean;
  /** First-encounter card currently holding the sim, or null. */
  card: Readonly<CardInfo> | null;
  params: Readonly<UrlParams>;
}

/** Actions ui (menus, touch buttons) may trigger. */
export interface AppCommands {
  /** Title → play (or restart from the configured start round). */
  start(): void;
  pause(): void;
  resume(): void;
  /** Restart from round 1 (pause menu R). */
  restart(): void;
  /** Back to the title (pause menu Q, game over). */
  quitToTitle(): void;
  toggleMute(): void;
  /** Close the first-encounter card (click/tap on it). No-op when none is shown. */
  dismissCard(): void;
  /**
   * Enter/leave fullscreen (F key; the app's corner button). Call it from a
   * pointer/key handler: browsers require a user gesture. No-op when unsupported.
   */
  toggleFullscreen(): void;
}
