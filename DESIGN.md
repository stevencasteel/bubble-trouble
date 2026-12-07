# Clawd's Deep Dive: web remake design brief

This is the shared contract for everyone working on the web remake. Read it before touching code.

The Godot prototype lives in `godot/` (tagged `godot-prototype`). It is the **behavioural reference**: port its mechanics, tuning and feel, then improve them as listed below. Do not edit anything in `godot/`.

## Goal

A super polished, commercial-quality browser arcade game. It should feel like a shipped indie release: crisp at any resolution, 60+ fps, juicy feedback, clear readability, sound on every action, a proper title screen, and zero rough edges.

## Identity (original, not a copy of any existing game)

- **Title:** Clawd's Deep Dive. No "Bubble Trouble" text anywhere in the game, UI, metadata or code identifiers.
- **Genre:** push-and-crush maze arcade (the Pengo lineage). The mechanics are a genre; names, characters, levels and look are our own.
- **Hero:** Clawd, a small terracotta-orange rectangular creature with two black vertical eye slits, a short nub on each side and four stubby legs (see `godot/scripts/clawd_art.gd`). Unofficial fan game: never claim to be made or endorsed by Anthropic.
- **Enemies** (same behaviour families as the prototype, new names):

| id | old (prototype) | new name | species | colour |
| --- | --- | --- | --- | --- |
| `gnasher` | Chombert | **Gnasher** | sleepy piranha, all underbite, nibbles before popping, can't push | `#4f9a8f` teal |
| `voltz` | Remington | **Voltz** | electric eel; short pause = pop, crackling coil = push | `#8a63d2` violet with yellow electric accents |
| `spitz` | Normal | **Spitz** | pufferish shark that spits trap bubbles along clear lines | `#6f8fae` slate blue |
| `whirl` | Haarrfish | **Whirl** | starfish, faster than Clawd, must rest and pant | `#ff6b8f` coral pink |

- **Round names:** 1 Kelp Shallows, 2 Coral Commons, 3 Eel Alley → rename to "Voltage Alley", 4 Spitz Shelf, 5 Rebound Reef, 6 Starfish Crossing → "Whirlpool Crossing", 7 The Trench, 8 → "Abyssal Finale". Board layouts are our own designs (no copies of any other game's levels).

## Tech stack

- **Vite + TypeScript (strict)**, **PixiJS v8** for rendering (WebGL, WebGPU if available), `pixi-filters` for bloom and similar effects.
- **Vitest** for simulation tests. **Playwright** (Chromium is already installed) for screenshot and smoke tests.
- Fonts: bundle an OFL font through `@fontsource` (for example Fredoka or Baloo 2). No CDN or network requests at runtime: the build must work offline from `dist/`.
- Audio: Web Audio API. Port `godot/tools/gen_audio.py` to write into `public/assets/audio/`. Music must loop seamlessly in Chrome, Firefox and Safari.
- Deploy target: static `dist/` hosted on GitHub Pages under `/bubble-trouble/`. Use a relative `base` in the Vite config.

## Architecture

```
src/
  sim/      pure, deterministic game simulation: no DOM, no Pixi, no audio
  render/   Pixi scene: reads sim state every frame, reacts to sim events for one-shot effects
  audio/    sound and music manager, listens to sim events
  app/      boot, main loop, input, modes (title/play/pause/over), save, layout, touch controls
  main.ts
public/assets/   processed images (webp), audio, fonts
art/source/      raw generated images (gitignored; huge)
tools/           gen_audio.py, asset processing scripts, screenshot harness
tests/           vitest specs for the sim
```

Rules:
- The sim runs on a **fixed timestep of 1/120 s** with an accumulator, using a seeded RNG (no `Math.random` in `src/sim`). Same seed + same inputs = same result.
- The sim emits typed events (squish, pop, launch, bounce, explode, hatch, pickup, death, round clear, score…). Render and audio subscribe; they never mutate sim state.
- Logical resolution 1280×720 (arena 15×11 cells of 60 px at (190, 30), as in the prototype), scaled to fit the window with letterbox, rendered at device pixel ratio so it stays crisp.
- URL params for testing: `?round=N`, `?autoplay=1`, `?scenario=chain|bounce|boom`, `?seed=N`, `?mute=1`, `?fps=1`. `window.__game` exposes sim state for Playwright.

## Gameplay changes from the prototype (verified audit findings)

Bugs to fix:
1. **Jewels:** touching jewels glow but stay pushable. They lock in place only when the whole set is connected (bonus awarded). The prototype locks pairs early, which can make the bonus impossible with 4 jewels.
2. **Hit-stop:** input pressed during hit-stop must be latched and applied when the sim resumes, never dropped.
3. **Respawn:** if a jewel or egg sits on or around the start cell, move it to a free non-border cell before respawning Clawd.
4. **Bonus tally:** at round clear the BONUS readout visibly counts down to exactly 0 in integer steps, independent of frame rate.
5. **Dynamite AI:** enemies treat lit dynamite as impassable and flee its blast cells.
6. **Crush shape:** replace the 40 px circle with a lane-aligned capsule (generous along the bubble's path, about 24 px half-width across it), plus a final crush check at the moment a bubble stops.
7. **Frame-rate independence:** particles and effects emit by rate, not per tick.

Design improvements:
- **Authored boards:** each round mixes a hand-made template (open galleries, thick bubble banks, vaults around jewels or dynamite, long bowling lanes) with seeded fill, instead of the uniform lattice. Every round must look and play distinctly.
- **Frozen fish:** swimming over a captured or stunned fish gives a flat 100 × multiplier. Crushing them with a bubble gives the full chain. This makes captures a risk-versus-reward choice.
- **Bouncy power-up:** inflates 4–5 new blue or purple bubbles in empty cells at least 2 cells from Clawd, crushing any fish standing there.
- **First-encounter intro card** the first time each enemy hatches: portrait, name and a one-line tip.
- **Callouts** for multi-squishes ("DOUBLE!", "TRIPLE SQUISH!", "FISH FRY!"…) and a fanfare when a big multiplied bonus cashes out. Original lines only.
- **4 biomes** across the 8 rounds (2 rounds each): Sunlit Shallows, Coral Reef, Sunken Wreck, Abyss. Each changes seabed texture, water tint, light rays, decor and music intensity.

Visual polish:
- Clawd reads his facing direction at a glance (eye and nub offset, leading claw), with push anticipation and shove, a panic face when a fish is close, and frantic paddling when trapped.
- Bounce count readable by shape (blue 1 pip, purple 2 pips; losing a pip sparks).
- Eggs crack progressively before hatching. Enemy tells: Voltz crackles before a push, Spitz shows its aim line, Whirl pants when resting.
- Squished fish flatten against the front of the moving bubble with googly eyes, then splat.
- Bubbles: refraction of the seabed, thin-film iridescence, specular gloss, squash and stretch, soft contact shadows.
- Smoke and caustics never hide lanes: gameplay readability always wins over decoration.

## Generated art (AI Studio)

One agent generates raster art in AI Studio and saves raw files to `art/source/` with these exact names. Integration processes them into `public/assets/img/` (webp, resized, chroma-keyed where needed). Character sprites stay procedural so they can animate; the generated art is for the environment, title, portraits, icon and promo.

| file | content |
| --- | --- |
| `seabed_shallows.png`, `seabed_reef.png`, `seabed_wreck.png`, `seabed_abyss.png` | seamless, tileable, top-down seabed texture; low contrast so gameplay reads on top |
| `vista_shallows.png`, `vista_reef.png`, `vista_wreck.png`, `vista_abyss.png` | 16:9 side-view underwater scene for behind the arena and panels |
| `keyart_title.png` | 16:9 hero art: Clawd among giant iridescent bubbles; clear space top centre for the logo; no text |
| `portrait_clawd.png`, `portrait_gnasher.png`, `portrait_voltz.png`, `portrait_spitz.png`, `portrait_whirl.png` | character portraits on a flat pure green (#00FF00) background |
| `decor_kelp_a.png`, `decor_kelp_b.png`, `decor_coral_a.png`, `decor_coral_b.png`, `decor_rock_a.png`, `decor_anemone.png`, `decor_wreck.png`, `decor_vent.png` | single decor props on flat pure green (#00FF00) |
| `bubble_film.png` | seamless iridescent soap-film swirl texture for the bubble shader |
| `icon_app.png` | square app icon: Clawd inside a bubble |
| `og_card.png` | wide social preview art, no text |

If an image is missing, the game must still look good with procedural fallbacks.

## Implementation contracts

The foundation (scaffold, contracts, a running skeleton) is in place. Specialists work in parallel; these rules keep them from colliding.

### Toolchain and commands

- Vite 8 + TypeScript 7 (strict, `verbatimModuleSyntax`: use `import type` for types), PixiJS 8, pixi-filters 6, `@fontsource/fredoka` (weights 400/500/600/700, font family `'Fredoka'`), Vitest 5, Playwright 1.65.
- **No one adds, removes or upgrades npm dependencies after the foundation step.** Need something? Write it yourself or ask the orchestrator. (Image processing can shell out to `ffmpeg`, which is installed.)
- `npm run build` (typecheck + bundle to `dist/`) · `npm run preview` · `npm run typecheck` · `npm test` (vitest, `tests/**/*.test.ts`) · `npm run gen:audio` (audio) · `npm run process:art` (environment).
- **Do not run a bare `npx vite` / `vite dev`.** Vite 8 holds one dev-server lock per project and several agents share this repo. Use `npm run shot` (its own server each run), or `npm run dev -- --port <free port>` (the script passes `--bypass-lock`).
- `npm run shot -- --query="round=3&autoplay=1&seed=7" --at=2,6 --out=<dir>` starts its own Vite server on a free port with its own cache dir and its own headless Chromium (real GPU via ANGLE/Metal, 60 fps), waits until `window.__game.ready`, captures `<prefix>-<t>s.png` at each `--at` second, then prints a summary (mode, phase, fps, card, event counts) and **every problem**: console errors and warnings, page errors, failed requests, HTTP 4xx/5xx and any request to another origin. Safe to run from several agents at once. Other flags: `--size=WxH`, `--dpr=N`, `--name=prefix`, `--press=Space@1,ArrowLeft@1.5`, `--eval="window.__game.start(2)"`, `--url=` (reuse a server), `--strict` (exit 1 on any problem), `--gl=swiftshader`, `--headed`. Always look at your PNGs and fix any problem you caused.
- URL params: `?round=N` `?autoplay=1` `?scenario=chain|bounce|boom` `?seed=N` `?mute=1` `?fps=1` `?gallery=1` (every visual case on one animated board and every sim event type in turn, see `src/sim/mock.ts`), `?renderer=webgpu` (default is WebGL so custom filters only need GLSL), `?dpr=N`, `?touch=0|1`, `?cards=0` (no first-encounter card holds; the `seen` flags are still saved). With no params the game opens on the title screen (attract demo).
- `window.__game` (see `DebugHooks` in `src/app/index.ts`): `ready`, `state`, `mode`, `app`, `fps`, `frame`, `events` (last 400), `eventCounts`, `game`, `card`, `start(round?)`, `title()`, `pause()`, `resume()`, `advance(seconds)`, `dismissCard()`, `sample(type)` (gallery only: fire one event type now, e.g. `--query=gallery=1 --eval="window.__game.sample('jewelsComplete')"`).
- `dist/` works under any subpath (GitHub Pages `/bubble-trouble/`) but needs an HTTP server; `file://` is not supported (module scripts are blocked there).

### Folder ownership

Edit only the files you own. Read anything. Shared contracts may only change additively (new optional fields, new event types) by their owner; renames/removals need the orchestrator.

| specialist | owns (may edit) | draws |
| --- | --- | --- |
| **sim** | `src/sim/**` except `src/sim/levels/**`; `tests/**` except `tests/levels*.test.ts` | nothing |
| **levels** | `src/sim/levels/**`, `tests/levels*.test.ts` | nothing |
| **actors** | `src/render/actors/**` | `entities`: Clawd (`player` + `extraPlayers`) and fish in every state incl. squished-on-bubble and per-kind tells (Spitz aim line too); `decals`: their own contact shadows |
| **bubbles+fx** | `src/render/bubbles/**`, `src/render/fx/**` | `entities`: one container per bubble (body, contents, **gloss/iridescence**), Spitz trap bubbles (`projectiles`), air bubbles (`airs`); `danger`: lit-dynamite footprint and Clawd's push/pop target hint; `bubbleOverlay`: jewel links, speed streaks; `decals`: splats and bubble shadows; `fx`: particles, rings, shockwaves, **world-space popups from `'points'`**; `post`: vignette, flash, bloom; **sole owner of transform/filters on `ctx.world`** (shake, zoom, bloom) |
| **environment** | `src/render/env/**`, `tools/process-art.mjs` (+ `tools/art/**`), `public/assets/img/**` incl. `manifest.json`, the `process:art` line in `package.json` | `background`: vista, water, **ambient rising motes**; `seabed`: floor, decor, **springy arena rim** (wobbles on `'wallThump'` and wall `'impact'`); `caustics`; god rays in `post` |
| **ui** | `src/render/ui/**` | `panels` (frames), `hud` (readouts, **screen banners and every `'callout'`**), `overlays` (title, pause, game over, **first-encounter card**) |
| **audio** | `src/audio/**`, `tools/gen_audio.*`, `public/assets/audio/**`, the `gen:audio` line in `package.json` | nothing |
| **app** | `src/app/**`, `src/main.ts`, `src/render/scene.ts`, `src/render/context.ts`, `src/render/assets.ts`, `index.html`, `public/favicon.svg`, `vite.config.ts`, `vitest.config.ts`, `tsconfig.json`, `package.json` (other scripts), `tools/shot.mjs` | `overlays`: touch controls |

Shared contracts: `src/sim/types.ts`, `src/sim/events.ts`, `src/sim/constants.ts` (owner: sim) and `src/render/context.ts`, `src/app/types.ts` (owner: app). Nobody edits `godot/`. Raw art in `art/source/` is read-only input for the environment agent's processing script; processed files go to `public/assets/img/` and must be listed in its `manifest.json`. Page icons: environment writes `public/assets/img/icon_180.png`, `icon_192.png` and `og_card.jpg`; app then enables the commented `<link>` tags in `index.html` (the `og:image` meta is already there).

Overlays z-order: `overlays` sorts its children. ui screens use zIndex 0–999 and set `eventMode = 'static'` only while visible (`'none'` when hidden). App touch controls use zIndex 1000 and are shown only in mode `'play'` with no card, so they never sit over a menu.

### Simulation contract (`src/sim`)

- Pure and deterministic: no DOM, Pixi, audio or `Math.random`; all randomness through `Rng` (`src/sim/rng.ts`). The app always calls `game.step(SIM_DT, input)` with `SIM_DT = 1/120`.
- `Game` API (`src/sim/game.ts`): `new Game(seed, { demo?, hiScore?, seen? })`, `newGame(round, seed?)` (**reseeds** the gameplay RNG from `seed` or the constructor seed, so `?seed=N` + inputs replay even after the attract demo), `startRound(n)`, `step(dt, input)`, `state` (a live `GameState`), `events` / `drainEvents()`, `setupScenario(name)`, `setDemo(on)`, `setSeen(flags)`. Cosmetic values (phase offsets) use a separate RNG so they never shift gameplay. `Gallery` (`src/sim/mock.ts`) implements the same `SimSource` interface.
- Levels API (`src/sim/levels/index.ts`): `getRound(n): RoundConfig` and `generateBoard(cfg, rng): BoardSpec` (types in `types.ts`). Biomes per round come from `ROUND_BIOMES` in `constants.ts`: shallows 1, 4 · reef 2, 5 · wreck 3, 6 · abyss 7, 8.
- `SimInput` = `{ held, pressed, action, presses }`. The app's `InputLatch` keeps edges until a step consumes them, so nothing is lost during hit-stop, a card hold or between frames: direction presses queue (up to 3, one handed out per step, so quick corner turns survive), `presses` counts every direction press (one `PLAYER_WRIGGLE` each while trapped), `action` is one edge. The app consumes the latch only in sim phase `'play'`; during `'intro'` Clawd is frozen and the edges wait for GO; in other phases they are cleared.
- `GameState` is mutated in place. Every entity has a stable numeric `id` that is never reused within a `Game` (player is `PLAYER_ID = 1`). Positions are **arena pixels** (cell centre = `(c + 0.5) * 60`). Everything that moves also has `prevPos` (copied at the start of each step; set equal to `pos` on teleports). `BubbleState.kind` can change for an existing id (HURRY turns jewels white: `'bubbleKindChanged'`). `state.extraPlayers` is always empty in the real game; the gallery fills it with extra Clawd poses.
- Eggs follow the schedule documented on `EggInfo` (`types.ts`): when a hatch wait is queued the sim picks the pending egg farthest from Clawd (as the prototype did) and stores `hatchIn`/`hatchWait`; `progress` rises 0 → 0.75 over the wait (crack stages at 0.25/0.5/0.75) and 0.75 → 1 during the `HATCH_SHAKE` (`hatching`). Colour reveal: `eggVisibility(egg)` in `constants.ts`.
- First encounters: `state.seen` persists across games and sessions (the app saves it), `newGame` does not reset it, and demo games never set it or emit `'firstEncounter'`.
- Frozen fish = `'captured'`, `'stunned'` and `'trapped'` (Spitz trap): swimming over one gives `FROZEN_FISH_POINTS × mult` (`enemyKilled` cause `'frozen'`); crushing one with a bubble is a normal squish chain. `captureLeft` / `captureTotal` cover captured and trapped fish.
- `PlayerState.anticipation` is cosmetic: the sim acts on a push in the step it is consumed, never later.
- Event sequences (full notes at the top of `events.ts`): `'points'` is the only event carrying awarded score for popups. A crushed fish emits `'squish'` (+ `'points'`) when caught and `'splat'` when the bubble stops; every other fish death emits one `'enemyKilled'` (+ `'points'`). Respawn emits `'enemyRelocated'` / `'bubbleRelocated'` (from/to) and then `'respawn'`. `'playerBlocked'` fires once per new blocked direction.
- Feel tuning stays in the sim, as in the prototype: it emits `shake`, `hitstop` and `flash` events. The app applies `hitstop` (freezes stepping, render `timeScale` 0.15); fx applies `shake`/`flash`.

### Render contract (`src/render`)

Each render area exports one async factory receiving the `RenderContext` and returning `{ update(dt, state), reset?(), destroy?() }`:

```ts
createEnv(ctx) · createBubbles(ctx) · createActors(ctx) · createFx(ctx) · createUi(ctx)   // update order
interface RenderContext {
  app: Application; stage: Container;  // logical 1280×720, letterboxed
  world: Container;                    // camera group (background + arena); only fx transforms it
  arena: Container;                    // at (FIELD_X, FIELD_Y): sim pos values are local coords
  layers: Layers;                      // world: background, [arena: seabed, caustics, danger, decals,
                                       //   entities (sortable), bubbleOverlay, fx]; then panels, post, hud,
                                       //   overlays (sortable) outside the camera
  assets: AssetStore;                  // await ctx.assets.get('seabed_reef') → Texture | null
  getState(): Readonly<GameState>;
  events: Emitter<SimEvent>;           // sim events, re-emitted after each step
  appEvents: Emitter<AppEvent>;        // 'mode' | 'mute' | 'resize' | 'sourceReset' | 'card'
  time: FrameTime;                     // now, dt (real), worldDt (×0.15 hit-stop, 0 paused/card), world,
                                       //   frame, hitstop, paused, held, alpha (sim interpolation 0..1)
  view: ViewInfo;                      // scale, dpr (follows monitor/zoom changes), textResolution, visible
  getApp(): AppView;                   // mode, modeT, muted, hiScore, newBest, botDriving, fps, card, params
  commands: AppCommands;               // start, pause, resume, restart, quitToTitle, toggleMute, dismissCard
}
```

- Subscribing: `const off = ctx.events.on('squish', (e) => { /* e.pos, e.chain … */ });` (fully typed by event name), or `ctx.events.onAny(fn)`. Listeners never mutate sim state. Gallery events may carry id `-1`.
- Keep sprites in a `Map<id, …>`, create on first sight, update every frame, destroy when the id disappears (also on `appEvents` `'sourceReset'`). Rebuild a bubble's sprite when its `kind` changes.
- **Interpolation:** draw moving things at `lerpPos(entity, ctx.time.alpha)` (`src/sim/grid.ts`), not raw `pos`, so motion is smooth on 75/90/144/165 Hz displays. Effects spawned from events use the event's `pos`.
- In `entities`, set `zIndex` = the drawn y (+ a small bias) so bubbles, Clawd and fish y-sort together. A bubble's gloss lives in the bubble's own container (never in `bubbleOverlay`, which would paint it over fish in front).
- Animate world things with `ctx.time.worldDt`, UI with `dt`. Effects emit by rate × time, never per frame.
- Text: `fontFamily: 'Fredoka'` and `resolution: ctx.view.textResolution` (update on `'resize'`, which also fires when the DPR changes) so it stays crisp at any scale.
- Images are optional: if `assets.get()` returns null, draw the procedural fallback. Only names listed in `public/assets/img/manifest.json` are requested, so there are no 404s.
- A render module that throws is logged and disabled by the app instead of taking the game down, so check the shot output for `[render:<name>]` errors.

### App contract (`src/app`)

- Main loop: fixed 1/120 s steps, at most 8 per frame, frame dt clamped to 0.1 s; `time.alpha` = leftover accumulator / `SIM_DT`, held constant while frozen.
- Modes: `boot → title (attract demo, bot) → play ⇄ pause → over → title`. Pausing releases held keys. Keyboard ignores any key with Cmd/Ctrl/Alt.
- **First-encounter card:** on `'firstEncounter'` in mode `'play'` the app sets `AppView.card` (`{ kind, enemyId, t, autoDismiss }`), emits app event `'card'`, and holds the sim (no steps, `time.held`, `worldDt` 0, latched directions kept). It closes on push/Enter/Esc after `CARD_MIN_TIME` (that press is not delivered as a push), on `commands.dismissCard()` (ui: click/tap on the card), or after `CARD_AUTO_DISMISS` (6 s; 2 s when the bot drives or in the gallery). The app saves the `seen` flag at the same time (real games only).
- Save (`localStorage`): `{ hiScore, muted, seen }`.

### Audio contract (`src/audio`)

`createAudio({ events, appEvents, muted, getState, getApp })` returns `{ init(), ready, play(name, { volume, pitch, pan }), music(track | null), setMuted(m), muted, update(dt) }`. The app calls `init()` on the first key or pointer gesture, `setMuted` for M or `?mute=1`, and `update(dt)` every frame. Audio picks sounds and music itself from sim events and app `'mode'` / `'card'` events, and polls `getState()` in `update` for continuous sounds (fuse crackle every 0.22 s while any `fuse >= 0`, music tempo by `hurry` and `biome`, tally). Assets live in `public/assets/audio/` with a `manifest.json` (format owned by audio).
