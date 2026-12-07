/**
 * src/render/ui/button.ts — a pill button for menus (mouse and touch): glossy
 * body, label, optional key-cap hint, springy hover/press feedback.
 *
 * Owner: ui agent. The parent screen controls interactivity through its own
 * eventMode ('static' while visible, 'none' when hidden).
 */

import { Container, Graphics, Rectangle, type Text } from 'pixi.js';
import { keycap, mixHex } from './draw';
import { Spring, type TextKit, UI, vgrad } from './theme';

export interface ButtonOpts {
  label: string;
  w?: number;
  h?: number;
  /** Key hint drawn as a cap on the right (e.g. 'R'). */
  key?: string;
  color?: number;
  primary?: boolean;
  size?: number;
  onTap: () => void;
}

export class Button {
  readonly root = new Container();
  readonly text: Text;
  private body = new Graphics();
  private glow = new Graphics();
  private hover = 0;
  private press = 0;
  private spring = new Spring(1, 1, 420, 18);
  private over = false;
  private down = false;
  readonly w: number;
  readonly h: number;
  private color: number;
  private cap: Container | null = null;

  constructor(
    kit: TextKit,
    private readonly o: ButtonOpts,
  ) {
    this.w = o.w ?? 260;
    this.h = o.h ?? 54;
    this.color = o.color ?? (o.primary ? 0xff9a5c : 0x2b8fae);
    this.drawBody();
    this.root.addChild(this.glow, this.body);
    this.text = kit.make(o.label, { size: o.size ?? (o.primary ? 24 : 20), strokeW: 4.5 });
    this.text.x = o.key ? -14 : 0;
    this.root.addChild(this.text);
    if (o.key) {
      const cap = keycap(kit, o.key, { h: 24, size: 12 });
      cap.x = this.w / 2 - 12 - cap.width / 2;
      this.root.addChild(cap);
      this.cap = cap;
    }
    this.root.eventMode = 'static';
    this.root.cursor = 'pointer';
    this.root.hitArea = new Rectangle(-this.w / 2, -this.h / 2, this.w, this.h);
    this.root.on('pointerover', () => {
      this.over = true;
    });
    this.root.on('pointerout', () => {
      this.over = false;
      this.down = false;
    });
    this.root.on('pointerdown', (e) => {
      e.stopPropagation();
      this.down = true;
    });
    this.root.on('pointerup', () => {
      this.down = false;
    });
    this.root.on('pointerupoutside', () => {
      this.down = false;
    });
    this.root.on('pointertap', (e) => {
      e.stopPropagation();
      this.spring.kick(-3);
      this.o.onTap();
    });
  }

  /** Show or hide the key-cap hint (hidden for touch players); the label re-centres. */
  showKey(on: boolean): void {
    if (!this.cap || this.cap.visible === on) return;
    this.cap.visible = on;
    this.text.x = on ? -14 : 0;
  }

  setLabel(s: string): void {
    if (this.text.text !== s) this.text.text = s;
  }

  private drawBody(): void {
    const { w, h } = this;
    const c = this.color;
    const g = this.body;
    g.clear();
    const r = h / 2;
    g.roundRect(-w / 2, -h / 2 + 4, w, h, r).fill({ color: 0x010a10, alpha: 0.55 });
    g.roundRect(-w / 2, -h / 2, w, h, r).fill(
      vgrad([
        [0, mixHex(c, 0xffffff, 0.3)],
        [0.5, c],
        [1, mixHex(c, 0x000000, 0.3)],
      ]),
    );
    g.roundRect(-w / 2 + 5, -h / 2 + 3, w - 10, h * 0.42, r * 0.8).fill({ color: 0xffffff, alpha: 0.22 });
    g.roundRect(-w / 2, -h / 2, w, h, r).stroke({ width: 2.5, color: UI.ink, alpha: 0.95 });
    g.roundRect(-w / 2 + 3, -h / 2 + 3, w - 6, h - 6, r - 3).stroke({ width: 1, color: 0xffffff, alpha: 0.25 });
    const gl = this.glow;
    gl.clear();
    for (let i = 1; i <= 5; i++) gl.roundRect(-w / 2 - i * 3, -h / 2 - i * 3, w + i * 6, h + i * 6, r + i * 3).fill({ color: mixHex(c, 0xffffff, 0.4), alpha: 0.07 });
  }

  update(dt: number, pulse = 0): void {
    this.hover += ((this.over ? 1 : 0) - this.hover) * Math.min(1, dt * 14);
    this.press += ((this.down ? 1 : 0) - this.press) * Math.min(1, dt * 20);
    this.spring.target = 1 + this.hover * 0.05 - this.press * 0.06 + pulse;
    const s = this.spring.step(dt);
    this.root.scale.set(s);
    this.glow.alpha = Math.max(this.hover, this.o.primary ? 0.35 + pulse * 6 : 0);
    this.body.tint = this.hover > 0.01 ? mixHex(0xffffff, 0xfff6e8, this.hover) : 0xffffff;
  }
}
