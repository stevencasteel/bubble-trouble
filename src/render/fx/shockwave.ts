/**
 * src/render/fx/shockwave.ts — screen-space refraction rings for explosions
 * (owner: bubbles+fx). One filter handles up to MAX_WAVES rings at once; fx
 * puts it on ctx.world only while a wave is alive, so it costs nothing at
 * rest. Centres/radii are given in global (renderer CSS) pixels.
 */

import { Filter, GlProgram } from 'pixi.js';

export const MAX_WAVES = 4;

const vertex = /* glsl */ `
in vec2 aPosition;
out vec2 vTextureCoord;
out vec2 vGlobal;

uniform vec4 uInputSize;
uniform vec4 uOutputFrame;
uniform vec4 uOutputTexture;

vec4 filterVertexPosition(void)
{
    vec2 position = aPosition * uOutputFrame.zw + uOutputFrame.xy;
    position.x = position.x * (2.0 / uOutputTexture.x) - 1.0;
    position.y = position.y * (2.0 * uOutputTexture.z / uOutputTexture.y) - uOutputTexture.z;
    return vec4(position, 0.0, 1.0);
}

vec2 filterTextureCoord(void)
{
    return aPosition * (uOutputFrame.zw * uInputSize.zw);
}

void main(void)
{
    gl_Position = filterVertexPosition();
    vTextureCoord = filterTextureCoord();
    vGlobal = aPosition * uOutputFrame.zw;
}
`;

const fragment = /* glsl */ `
precision highp float;
in vec2 vTextureCoord;
in vec2 vGlobal;
out vec4 finalColor;

uniform sampler2D uTexture;
uniform highp vec4 uInputSize;
uniform highp vec4 uInputClamp;
uniform highp vec2 uOrigin;
// xy = centre (global px), z = radius (px), w = strength (px of displacement)
uniform vec4 uWaves[${MAX_WAVES}];
uniform float uWidth[${MAX_WAVES}];

void main(void)
{
    vec2 g = vGlobal + uOrigin;
    vec2 off = vec2(0.0);
    float light = 0.0;
    for (int i = 0; i < ${MAX_WAVES}; i++) {
        vec4 w = uWaves[i];
        if (w.w <= 0.0) continue;
        vec2 d = g - w.xy;
        float r = length(d);
        float width = uWidth[i];
        float x = (r - w.z) / width;
        if (abs(x) > 1.0) continue;
        // Smooth crest: push outwards ahead of the ring, pull behind it.
        float k = sin(x * 3.14159265) * (1.0 - x * x);
        off += (d / max(r, 0.001)) * k * w.w;
        light += (1.0 - abs(x)) * w.w * 0.005;
    }
    vec2 uv = clamp(vTextureCoord - off * uInputSize.zw, uInputClamp.xy, uInputClamp.zw);
    vec4 c = texture(uTexture, uv);
    c.rgb += vec3(0.85, 0.95, 1.0) * light * c.a;
    finalColor = c;
}
`;

export class ShockwaveFilter extends Filter {
  private waves: Float32Array;
  private widths: Float32Array;

  constructor() {
    const waves = new Float32Array(MAX_WAVES * 4);
    const widths = new Float32Array(MAX_WAVES);
    super({
      glProgram: GlProgram.from({ vertex, fragment, name: 'cdd-shockwave' }),
      resources: {
        waveUniforms: {
          uOrigin: { value: new Float32Array(2), type: 'vec2<f32>' },
          uWaves: { value: waves, type: 'vec4<f32>', size: MAX_WAVES },
          uWidth: { value: widths, type: 'f32', size: MAX_WAVES },
        },
      },
    });
    this.waves = waves;
    this.widths = widths;
  }

  setOrigin(x: number, y: number): void {
    const u = this.resources.waveUniforms.uniforms.uOrigin as Float32Array;
    u[0] = x;
    u[1] = y;
  }

  /** Set wave i (global px). strength 0 disables it. */
  setWave(i: number, x: number, y: number, radius: number, strength: number, width: number): void {
    this.waves[i * 4] = x;
    this.waves[i * 4 + 1] = y;
    this.waves[i * 4 + 2] = radius;
    this.waves[i * 4 + 3] = strength;
    this.widths[i] = Math.max(1, width);
  }
}
