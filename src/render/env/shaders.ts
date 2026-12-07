/**
 * src/render/env/shaders.ts — GLSL for the seabed bake, animated caustics and
 * screen-space god rays, plus a quad-mesh helper. Owner: environment agent.
 *
 * WebGL only (the app's default renderer). On WebGPU the env module uses
 * non-shader fallbacks instead (see index.ts).
 */

import { Geometry, Mesh, Shader, type Texture } from 'pixi.js';

const VERT = /* glsl */ `
in vec2 aPosition;
in vec2 aUV;
out vec2 vUV;
out vec2 vPos;
uniform mat3 uProjectionMatrix;
uniform mat3 uWorldTransformMatrix;
uniform mat3 uTransformMatrix;
void main() {
  mat3 mvp = uProjectionMatrix * uWorldTransformMatrix * uTransformMatrix;
  gl_Position = vec4((mvp * vec3(aPosition, 1.0)).xy, 0.0, 1.0);
  vUV = aUV;
  vPos = aPosition;
}
`;

const NOISE = /* glsl */ `
float hash(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
             mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 5; i++) {
    v += a * noise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    a *= 0.5;
  }
  return v;
}
vec2 hash2(vec2 p) {
  return fract(sin(vec2(dot(p, vec2(127.1, 311.7)), dot(p, vec2(269.5, 183.3)))) * 43758.5453);
}
// Voronoi: x = distance to nearest feature, y = to second nearest.
vec2 voronoi(vec2 p) {
  vec2 n = floor(p);
  vec2 f = fract(p);
  float d1 = 8.0;
  float d2 = 8.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 g = vec2(float(i), float(j));
      vec2 o = hash2(n + g);
      float d = length(g + o - f);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) { d2 = d; }
    }
  }
  return vec2(d1, d2);
}
`;

/**
 * Seabed bake: base gradient + normalised texture detail (or a procedural
 * pattern), low-frequency mottling, sunlit top, sunken edges and faint cell
 * corner dimples. Rendered once per biome into a RenderTexture.
 */
const SEABED_FRAG = /* glsl */ `
precision highp float;
in vec2 vUV;
in vec2 vPos;
out vec4 finalColor;
uniform sampler2D uTex;
uniform float uHasTex;
uniform vec3 uTexMean;
uniform float uTexStd;
uniform float uTexMix;
uniform vec2 uField;
uniform float uTile;
uniform vec3 uTop;
uniform vec3 uBottom;
uniform float uDetail;
uniform float uChroma;
uniform float uStyle;
uniform float uSeed;
uniform vec3 uCrest;
uniform float uCrestMix;
${NOISE}

float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }

// Procedural detail in -0.5..0.5 luminance units plus a hue offset.
vec4 procedural(vec2 w) {
  vec2 p = w / uTile * 4.0 + uSeed;
  float n = fbm(p * 0.7);
  if (uStyle < 0.5) {
    // Sand ripples.
    float r = sin((w.x * 0.55 + w.y) * 0.075 + n * 6.0 + fbm(p * 1.7) * 2.0);
    float grain = noise(w * 0.6) - 0.5;
    float r2 = sin((w.x * 0.3 - w.y) * 0.05 + n * 4.0 + 1.7);
    return vec4(vec3(0.07, 0.05, -0.01) * (0.6 + 0.4 * r), r * 0.14 + r2 * 0.05 + grain * 0.12 + (n - 0.5) * 0.3);
  } else if (uStyle < 1.5) {
    // Coral rubble: small voronoi pebbles.
    vec2 v = voronoi(p * 2.6);
    float peb = smoothstep(0.08, 0.0, v.y - v.x - 0.06);
    float body = 1.0 - smoothstep(0.18, 0.42, v.x);
    vec2 id = floor(p * 2.6);
    float tintSel = hash(id + 3.1);
    vec3 hue = tintSel > 0.7 ? vec3(0.12, -0.03, 0.05) : (tintSel > 0.45 ? vec3(0.1, 0.03, -0.04) : vec3(0.0));
    return vec4(hue * body, body * 0.12 - peb * 0.1 + (n - 0.5) * 0.3);
  } else if (uStyle < 2.5) {
    // Silt with sunken planks.
    float plank = smoothstep(0.03, 0.0, abs(fract(w.y / 46.0 + noise(vec2(w.x / 300.0, 0.0)) * 0.3) - 0.5) - 0.44);
    float grain = fbm(vec2(w.x * 0.02, w.y * 0.2)) - 0.5;
    float mask = smoothstep(0.48, 0.58, fbm(p * 0.5 + 3.0));
    float silt = sin(w.x * 0.02 + w.y * 0.045 + n * 5.0) * 0.06;
    return vec4(vec3(0.05, 0.02, -0.02) * mask, (n - 0.5) * 0.45 + silt + mask * (grain * 0.3 - plank * 0.32 + 0.06));
  }
  // Dark rock with cracks and glowing specks.
  vec2 v = voronoi(p * 1.4);
  float crack = smoothstep(0.06, 0.0, v.y - v.x);
  // Sparse, soft, round bioluminescent specks (one candidate per 18 px cell).
  vec2 sc = floor(w / 18.0);
  vec2 jit = 0.25 + 0.5 * hash2(sc + 7.3);
  float sd = length(fract(w / 18.0) - jit);
  float speck = smoothstep(0.15, 0.0, sd) * step(0.93, hash(sc + 1.9));
  speck *= 0.6 + 0.4 * hash(sc + 4.4);
  return vec4(vec3(-0.02, 0.06, 0.05) * speck * 3.0, (n - 0.5) * 0.4 - crack * 0.18 + speck * 0.42);
}

void main() {
  vec2 w = vPos;
  vec2 fp = w / uField;
  vec3 base = mix(uTop, uBottom, smoothstep(0.0, 1.0, fp.y));
  vec3 col = base;
  if (uHasTex > 0.5) {
    vec3 t = texture(uTex, w / uTile).rgb;
    // Luminance detail normalised to a common spread (0.1) so dark and bright
    // source textures read alike; soft-clipped so specks never pop.
    float dl = (luma(t) - luma(uTexMean)) * (0.1 / max(uTexStd, 0.02));
    dl = dl / (1.0 + abs(dl) * 2.5);
    vec3 dc = (t - uTexMean) - vec3(luma(t) - luma(uTexMean));
    col = base * (1.0 + dl * uDetail * 2.2) + dc * uChroma;
    // A touch of the texture's own colour at the floor's brightness.
    col = mix(col, t * (luma(base) / max(luma(uTexMean), 0.05)), uTexMix);
    // Duotone: crests warm (sand), troughs keep the water-tinted base.
    float k = 0.2 + 0.8 * smoothstep(-0.16, 0.14, dl);
    col = mix(col, mix(col, uCrest * (0.95 + dl * 0.5), k), uCrestMix);
  } else {
    vec4 pr = procedural(w);
    col = base * (1.0 + pr.a * uDetail * 1.3) + pr.rgb * uChroma * 2.0;
    float k = 0.25 + 0.6 * smoothstep(-0.3, 0.3, pr.a);
    col = mix(col, mix(col, uCrest * (0.95 + pr.a * 0.25), k), uCrestMix);
  }
  // Low-frequency mottling keeps big areas from looking flat.
  float m = fbm(w * 0.0045 + uSeed * 1.7);
  col *= 0.9 + 0.2 * m;
  // Sunlight from above: the top of the floor is a touch brighter.
  col *= 1.0 + 0.12 * (1.0 - smoothstep(0.0, 0.55, fp.y));
  // Sunken edge: darken toward the rim.
  vec2 d = min(w, uField - w);
  float edge = min(d.x, d.y);
  col *= mix(0.62, 1.0, smoothstep(0.0, 34.0, edge));
  // Faint dimples at cell corners hint at the grid without drawing one.
  vec2 cell = mod(w, 60.0);
  vec2 dc2 = min(cell, 60.0 - cell);
  col *= 1.0 - (1.0 - smoothstep(0.0, 4.0, length(dc2))) * 0.1;
  // Dither to avoid banding in the dark gradients.
  col += (hash(w * 1.37 + uSeed) - 0.5) / 255.0;
  finalColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

/** Animated caustic light (additive). After joltz0r's classic tileable water turbulence. */
const CAUSTIC_FRAG = /* glsl */ `
precision highp float;
in vec2 vUV;
in vec2 vPos;
out vec4 finalColor;
uniform float uTime;
uniform vec3 uLight;
uniform float uStrength;
uniform vec2 uField;
uniform float uHurry;
float caustic(vec2 uv, float t) {
  vec2 p = mod(uv * 6.28318, 6.28318) - 250.0;
  vec2 i = p;
  float c = 1.0;
  float inten = 0.005;
  for (int n = 0; n < 4; n++) {
    float tt = t * (1.0 - (3.5 / float(n + 1)));
    i = p + vec2(cos(tt - i.x) + sin(tt + i.y), sin(tt - i.y) + cos(tt + i.x));
    c += 1.0 / length(vec2(p.x / (sin(i.x + tt) / inten), p.y / (cos(i.y + tt) / inten)));
  }
  c /= 4.0;
  c = 1.17 - pow(c, 1.4);
  return clamp(pow(abs(c), 8.0), 0.0, 2.0);
}
void main() {
  vec2 w = vPos;
  float c1 = caustic(w / 330.0 + vec2(0.0, uTime * 0.012), uTime * 0.38 + 23.0);
  float c2 = caustic(w / 215.0 + vec2(uTime * 0.01, 0.0) + 0.37, uTime * 0.31 + 7.0);
  float c = c1 * 0.62 + c2 * 0.38;
  // Light is strongest near the top of the field and fades a little lower down.
  float fade = mix(1.0, 0.55, smoothstep(0.0, 1.0, w.y / uField.y));
  // Keep caustics off the outer rim band.
  vec2 d = min(w, uField - w);
  fade *= smoothstep(0.0, 26.0, min(d.x, d.y));
  vec3 col = uLight * c * uStrength * fade;
  col = mix(col, col * vec3(1.4, 0.7, 0.6), uHurry);
  finalColor = vec4(col, 0.0);
}
`;

/** Slanted shafts of light drifting through the water (screen space, additive). */
const RAYS_FRAG = /* glsl */ `
precision highp float;
in vec2 vUV;
in vec2 vPos;
out vec4 finalColor;
uniform float uTime;
uniform vec3 uLight;
uniform float uStrength;
float h1(float x) { return fract(sin(x * 91.17) * 43758.5453); }
float n1(float x) {
  float i = floor(x);
  float f = fract(x);
  float u = f * f * (3.0 - 2.0 * f);
  return mix(h1(i), h1(i + 1.0), u);
}
void main() {
  vec2 w = vPos;
  float x = w.x + w.y * 0.36;
  float rays = pow(n1(x * 0.010 + uTime * 0.045), 3.0);
  rays += 0.7 * pow(n1(x * 0.024 + 17.0 - uTime * 0.07), 4.0);
  rays += 0.45 * pow(n1(x * 0.047 + 3.0 + uTime * 0.1), 5.0);
  // Gentle shimmer along the shafts.
  rays *= 0.85 + 0.15 * sin(w.y * 0.012 - uTime * 0.8 + x * 0.003);
  float fade = 1.0 - smoothstep(-60.0, 700.0, w.y);
  fade *= fade;
  vec3 c = uLight * rays * fade * uStrength;
  finalColor = vec4(c, 0.0);
}
`;

export type UniformValues = Record<string, { value: unknown; type: string }>;

export function quadGeometry(x: number, y: number, w: number, h: number): Geometry {
  return new Geometry({
    attributes: {
      aPosition: [x, y, x + w, y, x + w, y + h, x, y + h],
      aUV: [0, 0, 1, 0, 1, 1, 0, 1],
    },
    indexBuffer: [0, 1, 2, 0, 2, 3],
  });
}

export function makeQuadMesh(
  fragment: string,
  rect: { x: number; y: number; w: number; h: number },
  uniforms: UniformValues,
  textures: Record<string, Texture> = {},
): Mesh<Geometry, Shader> {
  const resources: Record<string, unknown> = { envUniforms: uniforms };
  for (const [k, t] of Object.entries(textures)) resources[k] = t.source;
  const shader = Shader.from({ gl: { vertex: VERT, fragment, name: 'env-quad' }, resources });
  return new Mesh({ geometry: quadGeometry(rect.x, rect.y, rect.w, rect.h), shader });
}

export const FRAG = { seabed: SEABED_FRAG, caustic: CAUSTIC_FRAG, rays: RAYS_FRAG };
