# Clawd's Deep Dive

![Clawd's Deep Dive](marketing/itch/banner.png)

A push-and-squish undersea arcade game for the browser. Push bubbles, squish fish, clear the board before the bonus runs out.

- **Play on the web:** https://stevencasteel.github.io/bubble-trouble/
- **itch.io:** https://stevencasteel.itch.io/clawds-deep-dive

![Gameplay](marketing/itch/screenshot_2.jpg)

## Controls

| Key | Action |
| --- | --- |
| Arrows / WASD | Swim |
| Space / Z / X | Push a bubble (push a blocked one to pop it) |
| Esc / P | Pause |
| M | Sound on/off |
| F | Fullscreen |

A gamepad and touchscreens work too.

## Development

```bash
npm install
npm run dev        # local server
npm test           # sim, levels and bot tests
npm run build      # production build in dist/
```

Built with TypeScript, Vite and PixiJS. Pushing to `main` deploys to GitHub Pages. The itch.io build is uploaded with butler:

```bash
npm run build && (cd dist && zip -qr ../game.zip .) && butler push game.zip stevencasteel/clawds-deep-dive:html5
```

The original Godot prototype is kept at the `godot-prototype` tag.

Unofficial fan game. Not affiliated with or endorsed by Anthropic.
