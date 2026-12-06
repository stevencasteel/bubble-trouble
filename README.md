# Bubble Trouble: Clawd's Deep Dive

A push-and-crush maze game for Godot 4.7, in the spirit of Sega's **Pengo** (1982) and Ambrosia Software's Mac classic **Bubble Trouble** (1996). It stars **Clawd**, the Claude Code mascot, in place of Blinky the goldfish. All art, music and sound are generated procedurally: there are no sprites, samples or downloaded assets.

## Run it

```bash
godot --path .
```

You can also open `project.godot` in the Godot editor and press Play. The audio is already generated in `audio/`. To rebuild it, run `python3 tools/gen_audio.py`. It uses only the Python standard library and takes about 20 seconds.

Command-line extras (pass them after `--`):

| flag | effect |
| --- | --- |
| `--autoplay` | the autopilot plays instead of you |
| `--round=N` | start at round N |
| `--fps` | print frame rate and log every death (debugging) |
| `--scenario=chain` / `bounce` / `boom` | with `--autoplay`, sets up a guaranteed triple squish for checking effects |

Example: `godot --path . -- --round=5`

## Controls

| key | action |
| --- | --- |
| Arrows / WASD / D-pad / left stick | swim |
| Space / X / Z / Enter / pad A | push the bubble you're facing; if it can't move, pop it |
| Esc / P | pause (R restarts, Q quits to the title) |
| M | mute |

## How it plays

- **Push** a bubble and it slides until it hits something, flattening every fish in its path. A bubble that can't move **pops** instead, which is how you carve the maze.
- **Chains** double: 200, 400, 800… for each extra fish squished by the same push. Three or more in one push raises the **multiplier** (up to x5). The multiplier boosts everything and lasts until you lose a life.
- **Blue** bubbles bounce once and **purple** ones twice. Small markers inside show how many bounces are left. They make great multi-kills, and great ways to squish yourself.
- **Dynamite** explodes when it hits something. Push it while it's blocked and it lights a fuse instead. Before it goes off, the floor shows exactly which cells will be hit. Purple dynamite reaches two cells.
- **Eggs**: enemies hatch from bubbles that show a curled-up silhouette. Crack an egg (push it while it's blocked) for 500 points before it hatches.
- **Jewels** can't be popped and stick together when they touch. Join them all for a big bonus (only 1,000 if they meet on the wall) and a free capture of every enemy. Join them while only a couple of enemies are left, though, and a Haarrfish hatches.
- **Air bubbles** float up now and then. Swim into one or hit it with a bubble. Prizes include EXTRA letters (all five give a life, 10,000 points and a capture), Capture, Invincible, Bouncy Bubbles, and bonus points.
- **Wall thump**: push against the arena edge to stun any fish touching that wall, then swim over them (a Pengo trick).
- The **BONUS** counts down. At zero it's **HURRY UP**: eggs stop hatching and the survivors go berserk.

### The fish

| | behaviour |
| --- | --- |
| **Chombert** (piranha) | Slow and sleepy. Waits a long time after hatching and nibbles a bubble before popping it. Can't push. |
| **Remington** (eel) | Slow when close, fast when far. A short pause means a pop, a long coil means a push. |
| **Normal** (shark) | Darts around. When it lines up with you it puffs up and spits a trap bubble; mash the arrows to wriggle out. It often traps its friends. |
| **Haarrfish** (starfish) | Faster than you and pushes almost instantly. It has to stop and rest every few seconds, which is your chance. |

There are 8 hand-tuned rounds. Their Pengo-style mazes come from fixed seeds, so each round looks the same every time. After round 8 the rounds repeat with faster enemies. Your high score is saved to `user://save.cfg`.

## Under the hood

- `scripts/game.gd`: the simulation: grid, bubble motion with bounce/stop/explode, crush detection, AI distance field, scoring and round flow.
- `scripts/enemy.gd`, `clawd.gd`, `mover.gd`: characters glide smoothly between cell centres but only decide where to go at centres, so the maze stays grid-true.
- `scripts/*_art.gd`: procedural drawing. Clawd's proportions come straight from his terminal pixel glyphs (`▐▛███▜▌ / ▝▜█████▛▘ / ▘▘ ▝▝`).
- `shaders/`: water caustics, refracting bubble lenses with iridescent HDR gloss (it blooms through 2D glow), god rays, explosion shockwaves and the vignette.
- `scripts/fx.gd`: a custom particle system (shards, splats, sparks, smoke, popups). Hit-stop, trauma-based screen shake and a springy arena rim are in `main.gd` and `field_layers.gd`.
- `tools/gen_audio.py`: an oscillator and filter synth that writes 40 sound effects plus original title and in-game music loops. The loop points are stored in the WAV files.
- `scripts/bot.gd`: the autopilot behind the title screen's attract mode.

See `RESEARCH.md` for notes on the original games, and `HANDOFF.md` for the earlier design brief this grew out of.

## Credits

Pengo is © Sega. Bubble Trouble is by Alex Metcalf and David Wareing for Ambrosia Software. Clawd is Anthropic's Claude Code mascot. This is a fan homage: no original assets are used.
