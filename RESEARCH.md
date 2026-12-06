# Bubble Trouble: research notes for the Godot build

Gathered 2026-10-21. The build hasn't started yet. These notes replace HANDOFF.md as the main reference. HANDOFF.md is background only.

## Lineage
- **Pengo** (Sega/Coreland, 1982, arcade). You push ice blocks that slide until they hit something, crushing Sno-Bees along the way. Pushing a block that's already blocked shatters it. Enemies hatch from eggs inside blocks, which flash at the start of a round. Three diamond blocks can't be destroyed, and lining them up pays 10,000 points (5,000 if one touches a wall) and stuns every enemy. Pushing a wall stuns enemies touching it. Clearing a round fast earns a time bonus. After a while the enemies speed up and enter a "sudden death" mode. There are 16 rounds, with an intermission every 2 rounds. Some versions use "Popcorn" as the theme music.
- **Bubble Trouble** (Ambrosia Software, Mac OS 7, Nov 1996, by Alex Metcalf and David Wareing). Pengo moved underwater, with Blinky the goldfish as the player. **Bubble Trouble X** (OS X, 2002) followed. Reviewers praised its simple controls and its rich graphics and sound.

## Rules from the official Ambrosia guide (2002, archived)
- Push the bubble you're facing. If it can't move (blocked by a bubble or a wall), it **pops** instead. Popping is how you carve escape routes.
- Scoring: a squish is worth 200. Each extra fish caught by the same push **doubles**: 200, 400, 800…
- **Bouncing bubbles**: blue bounces once, purple twice. A push that hits a bubble already moving also bounces back toward you.
- **Dynamite**: pushed into open water, it travels and explodes on impact. Pushed while blocked, it lights its fuse for "a couple of seconds". The small one reaches 1 bubble-width, the large one (level 12+) reaches 2.
- **Bonus air bubbles** float up the screen. You collect one by swimming into it or hitting it with a bubble. Types are temporary invincibility, add bouncing bubbles, capture enemies, the letters E/X/T/R/A, and level-bonus points (800 to 4000). Spelling **EXTRA** gives an extra life, +10,000, and captures every enemy.
- **Jewels**: special bubbles that can't be popped and fuse when pushed together. Joining them all pays 5,000 on level 1, rising to 10,000 from level 6, and captures every enemy. Joining them along a wall pays only 1,000. Enemies can't push or pop jewels, so they make good cover. Joining jewels when too few enemies remain hatches a starfish.
- **Level bonus** counts down, with beeping near the end. At zero you get "Hurry up!", no more enemies hatch, and the survivors turn aggressive. Jewels also revert to normal bubbles.
- **Multiplier**: squishing 3 or more fish with one bubble raises it (+1, or +2 for 4 fish) up to 5x. It multiplies **all** points and lasts until you lose a life. Multi-squishes at 5x pay 2,000 (4,000 from level 9).
- **Enemies**:
  - **Chombert** the piranha is slow, waits a long time after hatching, sits beside a bubble before popping it, and doubles speed when the bonus runs out.
  - **Remington** the eel swims at Chombert's speed up close and double speed far away. He pushes and pops, and a longer pause before acting means a push. He's extremely fast after the bonus runs out.
  - **Normal** the shark makes short darting moves and pushes and pops. When lined up with you, he pauses and then fires a trap bubble that holds you for a few seconds. It often traps his friends too.
  - **Haarrfish** the starfish is far faster than the player and pushes and pops almost instantly.
- The guide's tips: line enemies up for multi-squishes, follow a purple bubble along its line, run away while setting off bounces and dynamite, and hide behind jewels.
- Look of the original: a cartoon underwater scene with a dark textured seabed, glossy round bubbles (white, blue, magenta), and floating score popups.

## Player: Clawd (Claude Code mascot)
- An orange blocky "crab". Color is about rgb(218,119,88) / `#DA7758` (Claude orange). It has black slit eyes, side arm nubs, and four stubby legs.
- Pixel map taken from the Claude Code welcome glyphs (`▐▛███▜▌` / `▝▜█████▛▘` / `▘▘ ▝▝`). Pixels are **twice as tall as wide**:
  ```
  ..############..   row0  body
  ..##.######.##..   row1  eyes are the two holes
  ################   row2  arms stick out 2 px each side
  ..############..   row3
  ...#.#....#.#...   row4  four legs
  ```
- A crab underwater fits the theme. The original goldfish role maps directly to Clawd.

## Build plan (Godot 4.7.2 at /opt/homebrew/bin/godot, godot MCP available)
1. Grid core: an Act 1 board in Pengo style, Clawd with smooth grid movement, push and pop, swept crush collision.
2. Bounce bubbles, dynamite (lit fuse plus warning marks on the floor), jewels, and the doubling squish score with the multiplier.
3. All four enemies with readable wind-ups (the pause length tells push from pop), hatching from eggs, and Hurry-up mode.
4. Bonus air bubbles (capture, invincibility, EXTRA letters) and a level progression of about 8 hand-authored levels.
5. Juice: bubble shader (refraction and highlights), squash and stretch, screen shake, hit-stop, particles, synthesized sound effects, floating score popups.
6. Verify with headless runs for script errors, frame captures using `--write-movie`, and computer-use playtesting.
