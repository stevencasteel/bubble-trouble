# Bubble Trouble — next-session implementation handoff

Build a super lean, immediately playable browser game slice inspired closely by Ambrosia Software's 1996 Macintosh game Bubble Trouble, itself descended from the push-and-crush maze grammar of Pengo. The player is a small cartoon fish in a compact underwater maze of large bubbles. Move through the grid, launch bubbles down lanes, crush pursuing fish, exploit rebounds and dynamite, and survive enemies that increasingly understand and manipulate the same bubble field.

The pleasure is not "generic block pushing." It is reading a changing bubble maze, creating a firing lane, committing to a push, hearing and seeing a huge elastic bubble shoot away, then watching it squash enemies or rebound into unexpected danger. The grid determines gameplay truth; the bubbles make it delightful.

This is one polished game slice, not a campaign recreation. Use one authored arena with three escalating acts and an automatic fresh-run loop after victory or final death. No title screen, menu, settings screen, level select, editor, multiplayer, campaign, unlocks, achievements, save data, or external asset pipeline.

## User requirements and current state

- Build a procedural-assets clone inspired by Macintosh Bubble Trouble.
- Gameplay is true 2D. Presentation may use faux depth, soft shadows, deformation, and layered effects, but there is no 3D world, 3D collision, WebGL scene, or model pipeline.
- Use Canvas 2D procedural drawing. Do not use copied/ripped sprites, sprite sheets, downloadable fonts, or external art packs.
- The game opens directly into live play. No menus or menu code.
- Single-player only.
- Deliver one authored arena divided into three escalating enemy acts, then automatically start a fresh run.
- The slice should expose the signature bubble weapon, rebound bubbles, dynamite, hatchable enemies, the four major enemy behavior families, one capture bonus, scoring, lives, and strong procedural feedback.
- Do not implement reduced-motion detection, reduced-motion settings, alternate reduced-motion effects, or related UI/checklist work for this handoff.
- The current work is a handoff and design specification, not an implementation. Runtime feel is awaiting human playtest.
- Workspace: use the directory containing this handoff as the project root; do not assume an absolute path.
- This handoff is self-contained. No original game executable, ROM, source code, proprietary asset pack, or emulator is required.

## Execution contract: AI builds, human playtests

Implement the complete slice described here, including the HUD, authored arena, enemy behaviors, procedural character art, bubble animation, audio, transitions, scoring, and action feedback. Follow the explicit mechanics and first-build values. Resolve genuinely unspecified details autonomously with conservative choices and record them in the README. Do not stop for routine approval, leave a core behavior as a TODO, or offer several competing implementations.

The implementation AI performs source review, TypeScript typechecking, and the production build, fixing errors found by those steps. It must not play the game, drive a browser, run gameplay simulations or automated gameplay test suites, create a test harness, recruit players, profile runtime performance, or perform tuning experiments in the initial build session. Collision queries and runtime safety rules are game functionality; do not turn those into a separate automated testing project.

Deliver the complete source, launch instructions, actual chosen configuration, any necessary deviations, typecheck/build outcomes, and the human checklist at the end of this document. Label runtime behavior and feel as awaiting human playtest. Do not claim the game is perfectly tuned based on code inspection.

First-build numbers below are implementation decisions, not assertions of historical accuracy. Keep them fixed until human feedback or a documented correctness conflict warrants changing them.

## Intended experience and mastery

The core rhythm is:

read a lane -> position beside a useful bubble -> commit to the push -> anticipate its stops/rebounds -> evade the changing threat -> exploit the opening

The player should quickly discover that a bubble is simultaneously terrain, ammunition, cover, and a possible self-kill.

Observable skill progression:

- Beginner: move cleanly through corridors, face a bubble, push it, and deliberately crush one slow enemy.
- Improving player: predict where a white bubble will stop and avoid standing in a returning blue-bubble lane.
- Skilled player: shape the maze by popping inconvenient bubbles, use rebounds or dynamite intentionally, and bait an enemy into a firing line.
- Expert: manipulate enemy bubble pushes, set multi-kills, preserve safe escape routes, and finish the three acts while converting the stage bonus.

The critical acceptance maneuver is: approach a bubble from the side, launch it down a clear lane, immediately turn out of that lane, let it cross several cells and crush a target, then reposition without fighting the input grid. Movement should feel smooth even though simulation decisions remain cell-based.

## Game slice

### Launch

Draw the arena and begin the first act immediately. Spawn the player in a safe lower-center pocket. Show the controls strip and one short objective caption while play continues.

No title logo, start button, tutorial modal, loading presentation, settings panel, difficulty selector, game-over screen, or victory screen. Audio unlocks on the first gameplay key/pointer gesture without delaying simulation.

### Controls

Use a small shared action map consumed by both input handling and displayed key labels.

- Arrow keys: move in four cardinal directions.
- X: interact with the stationary bubble directly in front of the player. If it can launch, launch it. If it is blocked by another bubble or boundary, pop/activate it according to its type.
- R: immediately start a fresh run.
- M: toggle sound.
- H: replay the controls/objective strip without pausing play.
- C, V, Space, and all other keys are unassigned. Do not invent mechanics for them.
- Ignore key repeat for R, M, and H.
- Prevent browser scrolling for gameplay keys.
- Clear held input and queued presses on blur. Suspend simulation while the document is hidden or unfocused and resume without a time jump.

X is an action button; do not make bubbles automatically launch merely because the player walks into them.

### Animated controls hint

Reserve a small bottom HUD band outside the playfield.

Show:
- Arrow key cluster = Swim
- X = Push / Pop
- H controls

Use simple drawn keycaps and a miniature fish/bubble vignette. Demonstrate one short sequence: swim beside bubble -> face bubble -> X depresses -> miniature bubble shoots away. Actual user key presses temporarily override the demonstration highlight.

Keep the strip for at least 4 seconds. Fade it once the player has moved and successfully used X, or automatically after 9 seconds. H replays it. The objective caption reads:

Push bubbles to squish the fish

The hint is cosmetic and must never inject gameplay input or sound.

## Grid, movement, and collision truth

### Logical board

Use a 15 x 11 cell arena. Cell size is 40 logical units.

Playable grid size: 600 x 440 logical units.
Composition size: 640 x 520.
Playfield origin inside the composition: (20, 40).
Top HUD: y=0..40.
Playfield: y=40..480.
Bottom hint/footer band: y=480..520.

Physics uses grid-local coordinates. Rendering adds the playfield origin.

The outer screen boundary acts as a bubble impact surface. There are no permanent interior walls in the first slice; the bubble arrangement itself forms the maze.

### Player movement

The player swims continuously between cell centers but changes lanes on the cardinal grid.

First-build rules:
- Player speed: 170 units/s.
- Player collision radius: 11 units.
- Visible body: approximately 27 x 20 units, with fins extending cosmetically beyond the collision radius.
- A held direction becomes the desired direction.
- If the desired direction is perpendicular to current travel, execute the turn when the player comes within 8 units of the next valid cell center.
- Snap only the perpendicular coordinate to the centerline during a valid turn; never teleport along the direction of travel.
- Buffer the latest desired direction for 0.14 s so slightly early corner presses feel intentional.
- A direct 180-degree reversal may happen immediately without waiting for the next center.
- If forward travel becomes blocked by a stationary bubble, stop at the lane-safe contact position while retaining the desired input.
- Stationary bubbles are solid to characters.
- Moving bubbles are lethal hazards, not character-solid walls. A swept moving bubble can kill a character that crosses its path.
- Enemies and the player do not physically block each other; overlapping an unprotected enemy is lethal to the player.

The movement system must not feel like discrete tile hopping. Use continuous interpolation and a small turn allowance, while keeping legal path decisions grid-aligned.

### Facing

Facing is the most recently accepted movement direction, even when stationary. X acts on the neighboring cell in the facing direction. Draw the fish silhouette/eyes/fins so facing remains obvious while stopped.

### X action capture

Latch an X press until the next simulation tick so a quick tap cannot disappear. A press received slightly before the player reaches a legal centered interaction position may buffer for up to 0.10 s. Never accumulate multiple interactions from one tap. Held X does not auto-repeat; every bubble interaction requires a new accepted press.

## Bubble system

A stationary bubble occupies exactly one cell. A moving bubble travels center-to-center along one cardinal lane at a fixed authoritative speed. Render deformation may extend outside the cell but never changes collision truth.

Common dimensions:
- Stationary visible diameter: 34 units.
- Collision radius: 16 units.
- Moving speed: 320 units/s.
- Character-crush sweep radius: 14 units.
- Bubble IDs remain stable for deterministic collision ordering.

A moving bubble can crush any number of living enemies along a clear lane and continues after a crush. If it sweeps through the player, the player dies. Enemy bodies do not stop the bubble.

When a moving bubble reaches a bubble or outer boundary, resolve its type-specific impact. Use continuous/swept timing so fast bubbles cannot tunnel through characters or blockers.

Do not fake lane results from rendering. A bubble that visually reaches an enemy must have authoritative swept contact at the same place.

### White bubbles

White/clear bubbles are the baseline.

When launched:
- Move straight until the next blocking bubble or arena edge.
- Stop at the last legal cell center before the blocker/edge.
- Preserve the bubble as stationary terrain.
- Crush characters crossed en route.
- On stopping, squash against the impact direction, overshoot visually, then settle without moving the authoritative center.

When X is used on a white bubble that cannot launch because the immediately following cell is already occupied by another stationary bubble or the bubble is already against the boundary, pop the acted-on bubble immediately. This is the primary maze-carving rule.

### Blue rebound bubbles

Blue bubbles behave like white bubbles except they have one rebound.

- Start with bounceBudget = 1.
- On the first blocking bubble or arena-edge impact, reverse direction, decrement bounceBudget, and continue.
- On the next impact with bounceBudget = 0, stop like a white bubble.
- The rebound occurs from the same lane and must be dangerous to the player immediately.
- Give the first rebound a strong but brief compression/boing cue.

Blue bubbles are intended to teach "a push can come back."

### Purple rebound bubbles

Purple bubbles use bounceBudget = 2.

They reverse on the first two impacts, then stop on the third. Their longer-lived path makes them the best setup for multi-kills, but also the easiest way to kill yourself. Purple color is never the only readability cue: draw two small rotating notch marks inside the membrane and remove one after each rebound.

The slice intentionally uses only white, blue, and purple rebound bubbles. Do not add inferred yellow/green historical bounce tiers.

### Dynamite bubbles

Two dynamite variants are included.

Normal dynamite:
- Red dynamite bundle visible inside a clear bubble.
- If launched into open space, travel like a white bubble and detonate on the first bubble/edge impact instead of stopping.
- If X is used while the next cell is blocked, do not pop instantly; light the fuse at the bubble's current cell.
- Fuse duration: 1.60 s.
- Blast kills player/enemies in the eight neighboring cells plus the source cell: max(abs(dx), abs(dy)) <= 1.
- The blast does not destroy ordinary bubbles in the first build. Nearby membranes wobble cosmetically.
- The dynamite bubble itself disappears.

Super dynamite:
- Purple charge with a star-like procedural marking.
- Same trigger rules and 1.60 s fuse.
- Blast covers the normal 3x3 area plus the cardinal cells exactly two cells away.
- This gives a two-cell orthogonal reach but only a one-cell diagonal reach.
- Use a larger visual pressure ring but keep the exact lethal cells readable before detonation.

Dynamite can kill multiple enemies and the player. It does not distinguish who caused the explosion.

If a dynamite blast reaches another dynamite bubble, ignite the second bubble with a 0.12 s chain fuse rather than detonating it in the exact same simulation instant. This is a first-build chain-reaction rule, not a historical claim.

### Hatch bubbles

At the start of each act, enemies appear inside clearly marked hatch bubbles.

- Hatch bubble is stationary and solid like an ordinary bubble.
- Its occupant silhouette becomes increasingly visible before hatch.
- Hatch duration is specified per act below.
- If the player uses X on a hatch bubble while its forward cell is blocked, or launches the hatch bubble into a blocking surface before hatch, the hatch bubble pops and the contained enemy is defeated for the reduced hatch-kill score.
- If an enemy hatch bubble is launched through open space, the bubble moves using white-bubble rules and the hatch timer continues.
- If the timer expires while moving, wait until that bubble next becomes stationary, then hatch after a 0.20 s membrane wobble.
- On hatch, remove the membrane and place the enemy at that cell center.
- Never hatch into the player's collision circle; defer in 0.10 s increments until the cell is clear.

This creates a readable risk/reward opening without requiring a tutorial.

### Bubble-versus-bubble movement conflicts

Bubbles remain lane-aligned.

- Treat another bubble as a blocker whether it is stationary or moving slowly enough to occupy/reserve the next cell.
- Prevent two bubbles from claiming the same destination cell.
- If two moving bubbles approach head-on across the same edge during one tick, resolve an impact at that edge using a stable lower-ID-first tie break, then apply each bubble's stop/rebound/detonate rule.
- If a rebound would immediately enter a cell reserved by another moving bubble, resolve the rebound as another impact rather than overlapping them.
- Do not allow bubble centers to stack except for the deliberately omitted gem-combination mechanic.

### Bubble scarcity safeguard

The authored acts replenish selected bubbles between acts, so normal play should remain winnable.

Within an act, do not automatically spawn replacement ammunition. If the player intentionally pops nearly every bubble and leaves living enemies, that strategic mistake is allowed. On player death the current act checkpoint restores its authored bubble layout, preventing permanent softlock across lives.

## Enemy roster and AI

Use the original behavioral identities as inspiration while drawing new procedural versions rather than copying proprietary sprites.

All enemies:
- Move on the same lane grid as the player with continuous center-to-center interpolation.
- Choose direction only at legal turn points.
- Cannot pass through stationary bubbles.
- Die to a moving bubble, dynamite, or the capture-bonus touch rule.
- Kill the player on body contact unless captured.
- Spawn from hatch bubbles.
- Have no off-grid phasing, hidden collision immunity, teleports, or speed changes unconnected to state.
- May make imperfect choices. They should feel like aggressive cartoon creatures, not optimal pathfinding robots.

Use shortest-path distance on the currently traversable grid as one input, but combine it with authored behavior. Recompute paths only when a relevant grid occupancy event occurs or at a modest capped cadence; do not run expensive pathfinding every render frame.

### Chombert-type piranha

Role: readable beginner threat.

- Speed: 105 units/s.
- After hatch, wander for 0.90 s before prioritizing the player.
- Cannot launch bubbles.
- Can pop an adjacent blocking bubble after facing it for 0.75 s.
- Before the pop, stop, lean toward the bubble, and nibble twice.
- Prefer directions that reduce path distance to the player, with a 30% chance at junctions to take another legal route.
- Does not predict moving-bubble danger beyond avoiding a lane if a bubble is already less than 1.5 cells away and moving directly toward it.
- At BONUS 0, speed becomes 155 units/s and pop windup becomes 0.55 s.

### Remington-type eel

Role: introduces hostile use of the player's terrain.

- Near speed: 120 units/s.
- Far speed: 165 units/s when path distance to the player is >= 5 cells.
- Begins hunting 0.45 s after hatch.
- May pop or launch adjacent bubbles.
- Pop telegraph: face the bubble and coil for 0.34 s.
- Push telegraph: face the bubble and coil for 0.62 s. The longer pause is intentionally readable.
- Choose a push when the bubble has at least two open cells of travel and its lane intersects the player's current cell or a plausible escape route within the next 1.0 s.
- Otherwise sometimes pop the bubble to shorten a path.
- Avoid launching a bubble if its immediate return from a blue/purple rebound would obviously hit the eel within 0.8 s.
- Do not give perfect global future prediction.
- At BONUS 0, near/far speed becomes 155/195 and push windup becomes 0.46 s.

### Normal-type shark

Role: line-control specialist.

- Speed: 145 units/s.
- Uses short 0.55-1.10 s movement commitments so it appears darting rather than smoothly homing every junction.
- Can pop and launch bubbles with Remington-like rules, using a 0.46 s push windup.
- Special attack: trap bubble.
- If player and shark are on the same row/column, within 7 cells, and there is no stationary bubble between them, the shark may begin a 0.45 s visible inhale/aim tell.
- Lock the firing direction for the final 0.18 s.
- Fire a small trap bubble at 230 units/s.
- Trap projectile radius: 7 units.
- Projectile disappears on outer boundary or stationary bubble.
- It can trap the player or another enemy.
- It does not pass through moving bubbles; contact pops the trap projectile harmlessly.
- If player is hit, freeze player movement/action for 1.20 s while drawing a tight wobbling capture membrane around the fish.
- If another enemy is hit, capture that enemy for 2.50 s.
- Captured enemies are nonlethal and stationary.
- Trap attack cooldown: 3.2 s.
- The shark may accidentally trap allies; do not add ally immunity.
- While a shark is aiming, bubble and player movement continue.

### Haarrfish-type starfish

Role: final panic threat.

- Speed: 195 units/s, deliberately faster than the player.
- Push windup: 0.20 s.
- Pop windup: 0.18 s.
- Can chain bubble decisions rapidly, but enforce 0.30 s after any push/pop before a new interaction.
- At junctions, strongly prefers paths that close distance, while also favoring lanes that give access to launchable bubbles.
- Understands immediate moving-bubble lanes within 3 cells and will usually evade them if a legal turn exists.
- Does not know the player's future inputs.
- Every 2.8-3.5 s of active pursuit, enter a 0.42 s "snarl/rest" where movement slows to 70 units/s and no bubble interaction begins. This is a slice-specific fairness valve and must be visible in the animation.
- BONUS 0 does not further increase Haarrfish speed.

### Enemy push safety and fairness

Hostile bubble manipulation is allowed to kill the player, including an offscreen-to-onscreen lane shot, but the authored camera shows the entire arena at all times, so there is no unseen attacker.

No enemy may initiate a bubble push if the bubble overlaps the player's spawn-protection circle.

When an enemy begins a push/pop windup, the intended bubble must remain the target. If another event removes it first, cancel the action and recover for 0.20 s; never retarget instantly.

Enemies may be crushed during their windups.

## Three-act authored slice

The full arena remains on screen throughout. Each act starts from a deterministic checkpoint layout. On act transition, surviving action clears, then selected bubbles re-inflate in authored cells with a 0.55 s nonlethal membrane-grow animation. Never materialize a bubble through the player.

The bubble field is authored, not randomly regenerated on each run. Store it in level.ts as compact cell data. Procedural refers primarily to drawing and effects, not uncontrolled level randomization.

### Base arena principles

Use approximately 52 stationary bubbles at the start of Act 1:
- 38 white
- 5 blue
- 3 purple
- 4 normal dynamite
- 2 super dynamite
- plus enemy hatch bubbles in cells that replace ordinary bubbles for that act

Carve:
- a 3x3 safe pocket around player start (7,9)
- a central horizontal corridor around row 5
- two partial vertical corridors around columns 4 and 10
- several one-cell pockets that require popping rather than launching
- at least two long lanes of 6+ cells for satisfying crushes
- no disconnected empty region

Keep special bubbles away from the immediate player-start pocket.

Do not procedurally randomize the critical first-build layout. The exact cell list may be represented as ASCII or typed coordinates, but it must be stable under seed/version.

### Act 1 — Learn the push

Enemies:
- 3 Chombert hatch bubbles.
- Hatch timers from act start: 3.5 s, 5.5 s, 7.5 s.
- Place them in upper-left, upper-right, and center-upper regions with at least one clear launch lane nearby.

Bubble selection:
- White bubbles dominate.
- Include one blue bubble in an obvious long horizontal lane.
- Dynamite is visible but not required.

Goal:
- teach push, pop, hatch kill, and self-danger without hostile bubble pushes.

Transition:
- after all three Act 1 enemies are defeated, wait 0.75 s.
- clear moving trap projectiles.
- stop any moving ordinary bubbles at their nearest legal center.
- preserve the player's score/lives.
- restore the Act 2 checkpoint bubble field using the membrane-grow transition.
- player remains controllable after the first 0.25 s of the transition but protected from materializing bubbles.

### Act 2 — The maze pushes back

Enemies:
- 2 Remington eels.
- 1 Chombert.
- Hatch timers: 2.0 s, 3.4 s, 4.8 s.

Bubble selection:
- restore/refill to roughly 48 stationary bubbles.
- 4 blue and 2 purple bubbles should have useful rebound lanes.
- at least 2 normal dynamite bubbles are placed where the player can discover blocked-fuse behavior safely if standing on the intended side.

Goal:
- introduce readable hostile push telegraphs and rebound danger.

Transition:
- same 0.75 s breathing room.
- restore the Act 3 checkpoint field.

### Act 3 — Bubble trouble

Enemies:
- 1 Normal shark.
- 1 Remington eel.
- 1 Haarrfish starfish.
- Hatch timers: 1.8 s, 3.0 s, 5.0 s.

Bubble selection:
- roughly 44 stationary bubbles.
- 3 blue, 3 purple, 2 normal dynamite, 2 super dynamite.
- provide at least one rebound lane that crosses another useful lane so the final act can become chaotic without being random.

At 8 seconds into Act 3, spawn the one capture-bonus bubble described below if the act is still active.

Goal:
- combine hostile bubble pushing, the shark's line trap, a faster pursuer, dynamite, and rebound planning without introducing any new rules after this point.

When all Act 3 enemies are defeated:
- freeze new enemy actions immediately.
- let already-moving ordinary bubbles complete at most 0.25 s, then dissolve them harmlessly.
- play the victory effect for 1.25 s.
- add remaining stage bonus.
- show a compact `CLEAR!` accent in the existing HUD, not a separate screen.
- automatically begin a fresh run with score/lives reset after the effect.
- increment a small session-local `CLEARS` readout if desired, but do not build persistence.

## Capture bonus bubble

Include exactly one roaming capture bonus in the slice.

At 8 s into Act 3:
- Spawn below the playfield and drift upward through a clear foreground layer at 70 units/s.
- Horizontal position: choose deterministically from three lanes using the gameplay seed.
- Visible diameter: 26 units with a small fish-in-bubble icon.
- This bonus is not grid-solid and does not block movement.
- Player contact collects it.
- Contact from a moving ordinary bubble also pops/collects it for the player.
- If it exits the top uncollected, it is gone for that run.

On collection:
- capture all currently hatched enemies for 3.0 s.
- captured enemies stop, become nonlethal, and cannot manipulate bubbles.
- touching a captured enemy defeats it for 100 points.
- a moving bubble/dynamite can also defeat a captured enemy for the normal 200 points.
- hatch bubbles are unaffected.
- do not include invisibility, EXTRA letters, score-number bonuses, bubble-spawn bonuses, or gem-combination bubbles in this slice.

## Player damage, lives, checkpoints, and continuity

Start with 3 lives.

The player dies from:
- direct contact with a live enemy
- swept contact with a moving ordinary/rebound/hatch bubble
- normal or super dynamite blast
- being contacted by a live enemy while trapped by the shark
- any other explicitly lethal bubble event

The player does not die from:
- stationary bubbles
- a shark trap projectile by itself
- captured enemies
- cosmetic particles or membrane deformation

### Death sequence

On lethal contact:
- resolve at most one player death for the tick.
- apply 0.055 s hit stop.
- freeze player authority.
- let the lethal bubble continue according to its simulation.
- play a 0.65 s cartoon squish/pop death beat.
- decrement lives immediately for HUD correctness.

If lives remain:
- restore the current act to its exact checkpoint bubble/enemy layout.
- roll score back to the score recorded at the start of that act, so deaths cannot farm repeated act enemies.
- reset bonus multiplier to x1.
- do not restore stage BONUS; time pressure continues.
- respawn player at (7,9) or the act-specific authored safe cell.
- grant 1.25 s visible protection.
- enemy hatch timers restart for that act, with an additional 0.65 s grace before the first hatch can complete.
- shark trap cooldown restarts at 1.5 s.
- no enemy can start a push against a bubble overlapping the protection circle.

If the final life is lost:
- keep the final score visible through a 0.85 s death beat.
- accent it in place.
- automatically start a fresh run.
- no game-over screen, initials entry, or confirmation.

R always starts a fresh run immediately and resets score, lives, bonus, multiplier, act, and deterministic gameplay seed state.

## Stage bonus and scoring

Scoring is deliberately small and legible.

First-build scoring:
- Enemy crushed by moving bubble: 200
- Enemy killed by dynamite: 200
- Enemy killed while still inside hatch bubble: 50
- Touch-kill on an enemy captured by the bonus: 100
- Manual pop of an ordinary/rebound non-hatch bubble: 1
- Capture bonus collection itself: 0
- Act clear: no flat points
- Final stage clear: add remaining BONUS x current multiplier

Stage BONUS:
- begins at 6000
- decreases by 20 points per real simulation second while actively playing
- minimum 0
- pauses with simulation on blur/hidden document and during act-transition/victory presentation
- does not reset on death or act transition
- reaches zero after 300 active seconds

Multiplier:
- starts x1
- if one continuously moving bubble crushes 3 or more enemies before stopping/detonating/dissolving, increase the stage-bonus multiplier by +1 for every enemy in that same bubble's kill count beyond the second, capped at x5
- example: one bubble crushes 3 enemies -> multiplier +1; 4 enemies -> +2
- multiplier persists across act transitions
- player death resets multiplier to x1
- multiplier affects only the final remaining BONUS, not ordinary kill scores

At BONUS 0, apply the enemy-specific urgency behavior in the roster. Do not spawn extra enemy families merely because time expired.

Do not implement score-based extra lives in this game slice.

## First-build geometry and tuning

Store these values with units in config.ts.

| Parameter | First-build decision |
| --- | --- |
| Composition | 640 x 520 logical |
| Playfield | 15 x 11 cells, 40 units/cell, 600 x 440 at composition offset (20,40) |
| Player | 170 units/s; radius 11; visible ~27 x 20; start cell (7,9) |
| Turning | perpendicular turn allowance 8 units; desired-direction buffer 0.14 s |
| X input | latched to next tick; pre-center interaction buffer 0.10 s; no hold repeat |
| Bubble | diameter 34; collision radius 16; crush sweep radius 14; speed 320 units/s |
| White | 0 rebounds |
| Blue | 1 rebound, then stop |
| Purple | 2 rebounds, then stop |
| Normal dynamite | 1.60 s fuse when blocked; source+8-neighbor lethal cells |
| Super dynamite | 1.60 s fuse; normal 3x3 plus cardinal cells at distance 2 |
| Dynamite chain | secondary fuse 0.12 s |
| Trap projectile | 230 units/s; radius 7; shark charge 0.45 s, final 0.18 locked |
| Player trap | 1.20 s |
| Enemy capture bonus | 3.0 s |
| Chombert | 105 speed; 0.75 pop windup |
| Remington | 120 near / 165 far; push 0.62; pop 0.34 |
| Normal | 145 speed; push 0.46; trap cooldown 3.2 |
| Haarrfish | 195 speed; push 0.20; pop 0.18; recovery 0.30 |
| Respawn | 0.65 death beat; 1.25 protection |
| Stage bonus | 6000, -20/s active play |
| Simulation | fixed 60 Hz; max 5 catch-up ticks |
| Limits | 96 bubbles, 12 enemies, 12 trap/bonus projectiles, 450 particles, 20 audio voices |
| Gameplay seed | 1996 on fresh run |
| Tuning version | 1 |

No first-build number above is a claim of exact original-game timing.

## Procedural presentation and game juice

Aim for a polished mid-1990s Macintosh cartoon-game spirit without copying original sprites.

Use rounded, colorful procedural shapes with a subtle limited-palette sensibility:
- clean colored fills
- dark ink-like outlines
- a few bright highlight shapes
- simple soft oval shadows
- expressive eyes and mouth/fins
- minimal gradients; use them only where they materially improve bubble transparency or background depth
- no pixel-art requirement
- no fake CRT treatment

The world should look like an aquarium toybox: cheerful at rest, chaotic when bubbles begin ricocheting.

### Art direction

Background:
- deep teal/blue water field
- soft vertical value gradient
- sparse procedural rising microbubbles
- distant seaweed/coral silhouettes around the outer non-grid margins only
- background movement must remain subordinate to moving gameplay bubbles

Grid:
- do not draw a chessboard.
- imply cell structure using the bubble arrangement and faint sand/caustic marks.
- optional extremely subtle 40-unit placement texture may exist only if it does not make the arena look like a developer grid.

Player:
- small warm yellow/orange fish
- oversized readable eye
- tail/fins clearly communicate direction
- body squash during turns and death is cosmetic
- shadow beneath body anchors position to the grid plane

Chombert:
- compact blue-green piranha shape
- blunt body, small teeth
- sleepy/slow tail cycle

Remington:
- long coiled eel silhouette
- elongated body and readable head
- compresses visibly during bubble push windup

Normal:
- shark silhouette with dorsal fin and stronger jaw line
- cheeks/throat inflate during trap-bubble charge

Haarrfish:
- starfish-like five-point silhouette
- small face at center
- points flex backward while moving quickly
- points contract during the authored rest/snarl tell

Do not reproduce exact copyrighted sprite pixels or trace screenshots. Capture the behavioral archetypes and Macintosh cartoon tone with new procedural geometry.

### Bubble material

Bubbles are the visual centerpiece.

Every bubble should have:
- translucent fill
- 2-3 pixel dark/cool outline
- bright crescent highlight
- smaller secondary highlight
- slight interior refraction/offset mark
- elliptical shadow on the playfield beneath it
- bubble-specific interior icon for rebound/dynamite/hatch states

Stationary idle:
- very small 1-2% radius breathing cycle
- highlight drifts a few degrees
- never move the authoritative center

Push anticipation:
- the acted-on bubble compresses 10% along push axis for 0.055 s
- then stretches 8% along travel axis over the next 0.060 s
- authoritative movement begins immediately on accepted action; deformation may lag/lead cosmetically but never delays collision

Travel:
- 6% velocity-axis stretch
- tiny trailing membrane wobble
- shadow lags by at most 2 units cosmetically

Impact/stop:
- compress 15% for 0.055 s
- overshoot to 6% opposite squash
- settle within 0.16 s
- impact motion never shifts gameplay center from the legal stop cell

Rebound:
- stronger 20% compression for 0.050 s
- highlight flips rapidly to reinforce reversal
- continue authoritative motion immediately
- brief expanding membrane ring

Pop:
- membrane collapses outward into 8-12 curved fragments
- clear lane within the same simulation tick
- particles fade inside 0.24 s

### Character animation

Use simple procedural pose parameters rather than frame sprites:
- body squash/stretch
- eye direction
- tail bend
- fin angle
- jaw/mouth open
- procedural blink timer
- additive hit/charge pose

Player swim:
- tail oscillation follows actual speed
- quick 0.10 s lean into turns
- if stationary, small fin flutter keeps the fish alive without moving its collision center

Enemy expressions should expose state:
- wandering = neutral
- player pursuit = eyes lead toward next path direction
- bubble action windup = stop and visibly focus on target bubble
- captured = flattened expression inside a tight membrane
- Haarrfish rest = points curl inward

### Attention hierarchy

1. Moving bubbles and their lanes
2. Player position/facing
3. Enemy windups and shark trap charge
4. Dynamite fuse/blast footprint
5. Stationary bubble type
6. Score/HUD
7. decorative aquarium motion

Do not cover a moving bubble lane with dense particles, bright caustics, or large character speech text.

## HUD and layout

Top HUD y=0..40:
- left: `SCORE 00000`
- center-left: `ACT 1/3`
- center-right: `BONUS 6000 x1`
- right: `LIVES` plus up to 3 miniature fish silhouettes

Use system rounded sans-serif or system UI font. No font downloads.

Primary numbers: 18 logical px, semibold.
Secondary labels: 13-14 px.

Bottom y=480..520:
- during teaching: animated arrows/X strip on left, objective on right
- after fade: `H controls · R restart` left
- `M sound on/off` right

Do not put buttons or clickable menu chrome in the HUD.

On `CLEAR!`, reuse the center area of the top HUD for a 1.25 s accent. On final death, pulse the existing score. No overlay panel.

## Exact first-build feedback envelopes

All effects below are cosmetic unless explicitly tied to simulation state.

| Trigger | Visual response | Sound / camera |
| --- | --- | --- |
| Player begins moving | tail reaches swim amplitude in 0.08 s; 4% body stretch | soft water flick, no shake |
| Valid grid turn | 0.10 s body lean and tail whip | tiny swish |
| Accepted X on launchable bubble | 10% compression 0.055 s, 8% launch stretch 0.060 s | wet `bwoop`, camera impulse 0.35 |
| White stop | 15% squash, settle by 0.16 s | round `boonk`, camera 0.45 |
| Blue/purple rebound | 20% squash, membrane ring 0.14 s | pitched `boing`, camera 0.65 |
| Manual bubble pop | 8-12 membrane curls, clear immediately, fade 0.24 s | crisp `plip`, no shake |
| Enemy crushed | flatten against bubble direction for 0.06 s, then star/bubble flecks 0.26 s | rubbery squish + pop, camera 1.1 |
| Hatch warning | occupant silhouette grows clearer through final 0.55 s | two soft ticks |
| Hatch | membrane peels outward 0.18 s | hatch plop |
| Enemy push windup | enemy compress/coil through its authoritative windup | quiet tension squeak |
| Shark trap charge | cheeks/throat inflate; 3 small bubbles converge toward mouth | rising bubbly chirp |
| Trap fired | 5-unit muzzle bubble pulse | short spit/pop |
| Player trapped | tight membrane snaps around fish in 0.08 s; timer wobble | muffled gulp; no shake |
| Dynamite fuse starts | fuse spark and alternating internal glow; lethal-cell floor pips appear during final 0.55 s | fuse sputter |
| Normal dynamite | pressure ring to 1.5 cells, brief debris | low pop, camera 2.0 |
| Super dynamite | larger ring to 2.5 cells, stronger debris | layered pop/thump, camera 3.0 |
| Capture bonus collected | thin wave across enemies; capture membranes snap on | ascending three-note bubble cue |
| Player death | body squashes flat 0.07 s then separates into fins/bubbles; 0.055 hit stop | comedic low `blorp`, camera 3.2 |
| Act clear | bubble confetti around HUD label, 0.75 s breathing room | short two-tone success cue |
| Stage clear | larger rising bubble stream, `CLEAR!` pulse, 1.25 s | brief melodic stinger, camera 2.0 |
| H replay | control strip fades in 0.12 s | silent |
| M toggle | footer state updates, 0.12 s accent | click-free gain ramp |

Combine camera impulses with a hard 3.5 logical-unit cap and smooth decay. Routine swimming and shark projectile travel add no shake.

Hit stop:
- player death only: 0.055 s
- super dynamite killing 2+ enemies in one event: optional 0.035 s
- do not hit-stop ordinary bubble pushes, stops, rebounds, or routine enemy kills

Gameplay timers must not advance during hit stop. Cosmetic release timing may use presentation delta so the stop releases reliably.

## Dynamite warning readability

Dynamite is lethal to both sides and therefore needs exact visual truth.

During the final 0.55 s of a lit fuse:
- draw small pulsing floor pips in every cell that will be lethal
- pips must align exactly with the authoritative blast-cell set
- normal and super dynamite use different icon shapes as well as different colors
- do not draw a misleading circular radius if authoritative damage is cell-shaped
- blast particles can be circular after detonation, but the warning footprint must be truthful

If dynamite is traveling, do not show a future impact footprint. Its danger is the moving bubble lane until it hits.

## Audio

Use native Web Audio only. No downloaded audio assets.

Create:
- one reusable generated noise buffer
- oscillator/noise envelopes for pops, boings, squishes, trap shots, fuse, death, and victory
- quiet looping underwater ambience made from filtered noise plus sparse procedural bubble droplets
- optional simple two- or three-note melodic stingers generated with oscillators
- no full music system is required

Audio character:
- wet, round, playful, slightly rubbery
- bubble type identity should be audible: white stop duller, rebound brighter
- enemy manipulation cues quieter than imminent shark/dynamite warnings
- death funny rather than violent
- super dynamite is the largest low-frequency event but should not clip

Use conservative master gain and dynamics compression. Hard cap 20 simultaneous voices. Reuse/loop ambience nodes. Disconnect finished one-shot nodes.

M toggles all audio, including ambience and fuse loops, with a short gain ramp to avoid clicks. On blur, silence continuous voices immediately and resume safely on return.

## Deterministic authored level data

Create `level.ts` with:
- grid dimensions
- stable base/act checkpoint bubble cells
- bubble type per occupied cell
- player spawn cell
- hatch bubble cells/enemy types/timers
- act transition refill cells
- deterministic capture bonus candidate lanes

Use an explicit tuning version and gameplay seed. Randomness should be used only for:
- enemy equal-choice tie breaks
- bounded enemy wander decisions
- cosmetic blink/particle variation from a separate RNG
- capture bonus choice among its three authored lanes

Gameplay RNG seed: 1996 on fresh run.
Cosmetic randomness must be independent so changing particle density cannot change enemy paths.

The same gameplay seed plus same input sequence should produce the same game-state sequence.

## Lean technical plan

Suggested stack:
- TypeScript
- Vite
- one HTML Canvas 2D
- native Web Audio
- zero runtime dependencies

Do not use:
- React
- Three.js
- Pixi
- Phaser
- a physics engine
- ECS framework
- state-management library
- worker pipeline
- shader system
- sprite loader
- external asset pipeline

Development tooling is fine.

Suggested modules:

- `main.ts`: canvas lifecycle, input listeners, animation loop, resize/focus behavior
- `game.ts`: run/act state, fixed-step update, characters, bubbles, deaths, scoring, transitions
- `level.ts`: authored grid and act checkpoint data
- `ai.ts`: compact enemy decision helpers/path queries
- `collision.ts`: lane sweeps and cell/bubble interaction helpers if separation improves clarity
- `render.ts`: procedural drawing, poses, particles, HUD
- `audio.ts`: generated cues and shared audio graph
- `config.ts`: tuning constants, palette, effect strengths, action map where appropriate

A smaller module count is acceptable if responsibilities remain clear. Do not create a framework around this slice.

## Simulation

Run gameplay at fixed 60 Hz with an accumulator.

- Cap catch-up at 5 ticks.
- Discard accumulated time after blur/visibility changes.
- Render with requestAnimationFrame.
- Interpolate moving player/enemy/bubble transforms between simulation states.
- Do not interpolate logical occupancy.
- On spawn/reset/teleport, set previous=current transform.
- Uniformly scale the full 640 x 520 composition with letterboxing.
- Cap device pixel ratio at 2.
- Resizing never changes simulation, restarts the level, or stretches circles into ellipses.

### Cell occupancy

Maintain one authoritative occupant slot per cell for stationary/hatch bubbles.

Moving bubbles are not written into stationary occupancy until they legally stop. Track their path reservation separately enough to prevent two moving bubbles from claiming the same cell.

Characters query:
- cell traversability from stationary occupancy
- moving-bubble danger from continuous sweep records
- enemy/player body overlap continuously

Do not derive collision from rendered deformed shapes.

### Moving bubble collision

This is the main technical risk.

For each moving bubble tick:
1. Save previous center.
2. Advance by speed * dt along its cardinal axis.
3. Determine any bubble/boundary impact time crossed during the tick.
4. Sweep the bubble crush radius along the segment before that impact.
5. Collect character contacts ordered by time and stable entity ID.
6. Resolve crushes without stopping the bubble.
7. Resolve the earliest bubble/boundary impact.
8. Apply stop/rebound/detonate.
9. If a rebound leaves meaningful time in the same tick, continue with the remaining time, with a small bounded iteration cap.

Use a maximum of 4 bubble impact substeps per fixed tick. The selected speeds/grid size should normally need far fewer. If the cap is reached, stop the bubble safely at its last valid position and record the deviation in development notes rather than allowing tunneling.

A player/enemy crossing a bubble lane during the same tick must be handled with relative swept motion or equivalent time-of-impact logic; endpoint-only overlap is not sufficient.

### Deterministic simultaneous events

Collect outcomes for the tick before lifecycle cleanup.

Examples:
- If a moving bubble kills the last enemy and then kills the player in the same tick, both outcomes count. The enemy kill score applies and the player loses the life. If that was the final enemy of Act 3, victory does not cancel the same-tick death.
- If dynamite kills the last enemy and player simultaneously, count the clear and the death. On a nonfinal life, advance only after the death/act resolution rule is applied consistently; document the chosen order.
- Recommended order: award valid enemy kills -> apply player death -> if lives remain and the act was cleared in that same tick, continue to the next act after the death beat rather than restoring the defeated act -> if no lives remain, final death wins over transition and starts a fresh run after the score beat.
- Prevent duplicate kill/death/clear events from repeated overlap.

Use stable entity IDs/tie breaks so array order does not change outcomes.

## AI implementation guidance

This slice does not need sophisticated planning.

At each decision cell, an enemy may score legal directions using:
- shortest-path distance to player
- whether direction is reversal
- whether a moving bubble threatens the next 1-3 cells
- access to an adjacent interactive bubble
- enemy-specific wander/aggression bias

Bubble push evaluation may inspect:
- bubble type
- first blocking distance
- rebound count
- whether the player currently lies on a traversed lane segment
- whether the pushing enemy is likely to be struck by an immediate rebound
- escape direction availability

Do not simulate exhaustive future game trees.

Normal's trap eligibility uses a simple row/column ray through stationary occupancy.

Haarrfish gets stronger weights and faster interaction, not omniscience.

## Engineering quality standards

Quality means crisp grid control, truthful bubble paths, readable enemy intent, deterministic transitions, bounded resource use, and code that remains easy to tune.

- One owner for gameplay state. Only simulation changes positions, occupancy, deaths, scores, lives, bonus, and act state.
- Rendering reads state. Audio/particles consume typed gameplay events emitted once per update.
- Drain gameplay events once; a high-refresh render must not repeat sounds or rewards.
- Use seconds and logical units consistently.
- No wall-clock `setTimeout` for gameplay transitions, fuse, hatch, capture, protection, or enemy cooldowns.
- Snapshot input each tick. Keep held direction separate from latched action presses.
- Use strict TypeScript.
- Prefer small records and explicit discriminated unions for bubble/enemy types.
- Bound bubble/projectile/particle/audio arrays.
- Dropping cosmetic particles at capacity is acceptable; silently dropping a gameplay bubble/enemy is not.
- Removal must not skip entities or change deterministic outcomes.
- Keep cosmetic deformation completely separate from collision shapes.
- Bubble state changes update occupancy atomically.
- Restart reuses the existing loop/listeners; it must not install duplicates.
- Teardown listeners/audio/animation frame for dev hot reload.
- Audio initialization failure leaves a playable silent game and may retry on a later gesture.
- Keep palette and effect constants named rather than scattered through draw calls.
- Comment unusual movement/collision assumptions, especially turn snapping, rebound substeps, and simultaneous outcomes.
- Provide `dev`, `typecheck`, and `build` scripts and a lockfile.
- Do not add profiling, replay, debug-map, AI visualization, automated gameplay, or level-editor infrastructure.

## Palette and drawing tokens

Use named semantic tokens in config.

Suggested first-build palette:
- waterDeep: `#0A5266`
- waterMid: `#13758B`
- waterLight: `#51B7C6`
- sandMuted: `#7CB7A6`
- ink: `#12333C`
- bubbleFill: `rgba(204, 246, 255, 0.28)`
- bubbleEdge: `#BCECF4`
- bubbleHighlight: `#F4FFFF`
- playerBody: `#F4C84A`
- playerAccent: `#F28A3A`
- chombert: `#4E9CB6`
- remington: `#7E63B4`
- normal: `#5C768E`
- haarrfish: `#E07D89`
- danger: `#E85A47`
- superDanger: `#A65BD4`
- captured: `#C8F4FF`
- text: `#F3FBFC`
- textMuted: `#B4D5DB`

These are first-build art decisions, not sampled original palette values.

Outlines:
- 2 units ordinary objects
- 2.5 units player/enemy silhouettes
- 3 units major bubble danger/emphasis

Do not let glow replace outlines. Use limited alpha highlights rather than neon rendering.

## Layer order

1. water background gradient
2. distant plants/rocks outside or beneath the active cell field
3. faint sand/caustic marks
4. stationary bubble shadows
5. stationary bubbles
6. moving bubble shadows
7. low-priority debris
8. enemies and player
9. moving bubbles and trap projectile where overlap clarity requires them
10. authoritative warning marks: fuse footprint, hatch warning, protection/capture membrane
11. foreground microbubbles with low opacity
12. HUD/hint bands

If overlap makes a moving lethal bubble hard to read, it takes rendering priority over the character it is about to hit.

## Build order and AI delivery

1. Boot directly into the 15 x 11 arena. Implement smooth grid movement, facing, X interaction, stationary white bubbles, lane launch/stop, and truthful player crush.
2. Add bubble popping, blue/purple rebounds, moving-bubble sweeps, bubble-bubble conflict handling, and checkpoint restoration.
3. Implement Chombert and Act 1 hatch flow. Make the first complete kill/clear loop work.
4. Add Remington bubble interaction and Act 2.
5. Add Normal trap attack, Haarrfish behavior, Act 3, and the capture bonus.
6. Add normal/super dynamite, chain fuse, scoring, BONUS/multiplier, simultaneous event rules, lives, death/final reset, and stage clear.
7. Complete procedural fish/bubble art, all feedback envelopes, HUD/controls hint, camera impulses, underwater ambience, and synthesized audio. Polish is part of the requested build, not optional future work.
8. Review source against this document, run TypeScript typecheck and production build, and fix compile/build errors. Do not run browser/gameplay tests.
9. Write README and deliver the human playtest checklist.

The implementation is complete when the described source/presentation exists and typecheck/build succeed. Feel calibration follows human feedback.

## README requirements

README must contain:
- what the slice is
- launch commands
- controls
- exact tuning version and gameplay seed
- board/composition dimensions
- actual selected constants if changed from this handoff
- architecture/module summary
- historical-reference boundary
- any necessary deviations and why
- known limitations
- explicit statement that runtime feel/playtesting awaits the human
- the human checklist below

Do not claim historical accuracy for values that were designed here.

## Historical reference boundary

The handoff intentionally combines source-supported Bubble Trouble concepts with new first-build tuning.

Source-supported/high-confidence concepts used as design anchors:
- Bubble Trouble is an Ambrosia Macintosh arcade/maze game centered on Blinky moving/pushing bubbles to crush enemies.
- Bubbles can also be dangerous to the player.
- The major enemy identities include Chombert, Remington, Normal, and Haarrfish, with an escalation from slow/no-push behavior through bubble pushing, a shark trap-bubble attack, and an extremely fast bubble-manipulating starfish.
- White/normal bubbles travel down a lane and stop on a bubble/edge.
- Blue bubbles rebound once before ultimately stopping; purple bubbles rebound additional times.
- Dynamite bubbles can explode after being launched into something or after a blocked push lights a fuse; normal and stronger/super variants have different blast reach.
- Enemies may begin inside bubbles and can be defeated before hatching for reduced points.
- A capture-style bonus can temporarily trap enemies.
- Multi-enemy bubble kills and a decreasing level bonus are historically associated with score/multiplier play.

Sources:
- Ambrosia Archive, "The Bubble Trouble Guide — Enemies":
  https://www.ambrosiaarchive.com/mac/Action-Adventure/Bubble%20Trouble%20X/Bubble%20Trouble%20X%201.0.2/Documentation/Bubble%20Trouble%20guide/enemies.html
- GameFAQs, "Bubble Trouble Strategy Guide" by Lord Seth (2004), used for detailed bubble/power-up descriptions:
  https://gamefaqs.gamespot.com/mac/575189-bubble-trouble/faqs/30858
- Macworld, "Ambrosia's Bubble Trouble released for OS X" (2002), used for broad description of Blinky, movable bubbles, crush play, cartoon animation and sound:
  https://www.macworld.com/article/154153/bubble.html
- Macworld, "The Game Room: Cheap Thrills" (2002), used as a secondary description of the bubble maze and named enemy roster:
  https://www.macworld.com/article/151141/gameroom-7.html
- Wikipedia, "Bubble Trouble (1996 video game)", used only as a secondary overview/cross-check:
  https://en.wikipedia.org/wiki/Bubble_Trouble_%281996_video_game%29

Important:
- The exact 15 x 11 board, controls, timings, speeds, three-act structure, authored bubble counts, checkpoint rules, death behavior, capture duration, chain-fuse rule, procedural art, palette, HUD, and scoring presentation are first-build design decisions.
- The slice omits many original-game/campaign systems on purpose.
- Do not browse these references during implementation unless useful; they are background support, not missing requirements.
- Do not extract or redistribute original proprietary game assets.

## Explicitly deferred / out of scope

Do not add these to the initial build:
- title/menu/settings screens
- multiplayer or second-player controls
- campaign/level progression
- level editor
- save data/high scores
- online leaderboard
- achievements
- unlocks
- difficulty selector
- extra enemy families
- bosses
- gem/diamond bubble combination system
- EXTRA letter collection
- invisibility bonus
- random point-value bonuses
- bubble-spawn bonus
- score-based extra lives
- yellow/green inferred rebound tiers
- touch/gamepad support
- external sprites/audio/music
- full music soundtrack system
- 3D rendering or WebGL engine
- procedural random level generator
- automated gameplay testing
- replay/recording
- debug overlays
- reduced-motion setting/detection/alternate effects

Keep the slice focused.

## Human playtest checklist — deliver this at the end

Owner: the human after the complete slice is delivered. These are not tasks for the implementation AI to execute.

Start with one uncoached run, then use focused checks. Return natural observations; no profiler, formal timing, instrumentation, or additional testers are required.

1. First impression
Open the page without reading README controls first. Is the fish obvious? Does the animated arrow/X strip make it clear that X pushes/pops the bubble in front? Does `Push bubbles to squish the fish` explain the objective without blocking play?

2. Grid movement
Swim loops through several corridors. Try turning slightly before cell centers, reversing direction, and holding a turn against a blocked corridor. Report sticky corners, accidental directions, visible snapping, or movement that feels too tile-step-like.

3. White bubble truth
Launch white bubbles along short and long lanes. Stand near the stopping point. Confirm the visible bubble always stops on the legal cell before a blocker/edge. Try to cross a moving lane. Report tunneling, late deaths, visual/collision disagreement, or bubbles occupying the same cell.

4. Pop rule
Face a bubble whose next cell is occupied and press X. Confirm the front bubble pops rather than launching. Try the same at an outer boundary and on hatch/dynamite bubbles. Report any inconsistent action that cannot be predicted from the visible cells.

5. Self-danger
Launch a blue bubble toward a boundary and remain near its return lane. Then test a purple bubble. Does the rebound read early enough to feel like your mistake rather than a surprise? Are blue versus purple remaining rebounds understandable from shape/marking as well as hue?

6. Crushing and multi-kills
Line up two or more enemies and push one bubble through them. Does it continue after a kill? Are crush contacts visually satisfying and clearly tied to the bubble? If you manage 3+ with one bubble, is the multiplier update understandable without interrupting play?

7. Chombert
Watch a slow piranha navigate and pop a bubble. Is the nibble/pop tell obvious? Does Act 1 provide enough safety to learn the main interaction without feeling inert?

8. Remington
Let an eel manipulate several bubbles. Can you distinguish its shorter pop pause from its longer push windup? Do hostile pushes create interesting danger without looking instantaneous or psychic?

9. Shark
Stand in a shared row/column with Normal. Is the trap-bubble charge readable before firing? Intentionally get trapped. Is 1.20 s tense but fair? Does a stationary bubble correctly block the shot? Watch for the shark accidentally trapping another enemy.

10. Haarrfish
Keep distance from the starfish, then let it pursue. Is it meaningfully frightening because it is faster and manipulates bubbles quickly, while the periodic rest/snarl creates a usable opening? Report unavoidable-feeling chases or obvious AI loops.

11. Dynamite
Test a launched normal dynamite bubble and a blocked fuse. Confirm the final warning pips match lethal cells exactly. Repeat with super dynamite and check the cardinal two-cell reach versus diagonal reach. Test a chain ignition. Report any blast that kills outside its visible warned footprint.

12. Hatch play
Try to defeat an enemy before hatch by manipulating its bubble. Confirm the enemy never hatches through the player. Decide whether hatch kills feel like a clever opening rather than a mandatory exploit.

13. Capture bonus
In Act 3, collect the roaming capture bonus by touch if possible; on another run, try hitting it with a moving bubble. Are captured enemies unmistakably nonlethal? Does touch-killing one feel clear? Does the 3-second window create useful relief?

14. Death/checkpoints
Die in Act 1, then Act 2 or 3. Confirm the current act resets cleanly, earlier acts stay completed, the score returns to the current act checkpoint, multiplier resets, BONUS does not reset, and no bubble/enemy duplicates survive the restoration.

15. Simultaneous outcomes
If it happens naturally, note any case where the last enemy dies on the same tick as the player. Check that score/life/act progression is coherent and there is no double clear or skipped life.

16. HUD and pacing
Watch SCORE, ACT, BONUS x multiplier, and LIVES during a full run. Does the 5-minute bonus horizon create urgency without making an ordinary first clear impossible? If BONUS reaches zero, are remaining enemies more urgent without becoming nonsensical?

17. Audio and feedback
Play with sound on, then M muted. Are bubble launch, stop, rebound, pop, crush, shark trap, dynamite, death, and victory distinct? Does any repeated cue become tiring? Is hostile warning still readable when muted?

18. Visual readability
During Act 3 chaos, can you still identify moving lethal bubbles, the player's facing, remaining rebound count, dynamite state, shark charge, and Haarrfish rest? Report particles/background motion that obscure a lane.

19. Browser lifecycle
Resize the window, hold a direction and change focus, return, press R, toggle M, and replay H. Check for stuck keys, time jumps, duplicated audio, stretched bubbles, or extra animation loops.

20. Sustained play
Complete or attempt several fresh runs. Report stutter, growing audio volume, lingering particles, occupancy corruption, bubbles disappearing incorrectly, or behavior that deteriorates over time.

Return feedback in this compact format for each issue:

- Build/tuning version; browser and approximate window size:
- Act and action:
- Expected / observed:
- Feel: too fast/slow, weak/strong, clear/confusing, easy/hard; use your own words.
- Frequency: once, sometimes, or reliably; reproduction steps if known.
- Priority: blocks play, affects fairness/readability, or polish preference.

Also report what felt good and should stay.

After receiving human feedback, the AI should identify likely causes, adjust the smallest relevant group of constants/behaviors, record the change, and return targeted human rechecks. Do not invent playtest observations or call unplayed behavior calibrated.
