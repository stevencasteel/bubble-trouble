shader_type canvas_item;
// Seabed floor inside the playfield, deep water outside it. Animated caustics.

uniform vec2 origin = vec2(-80.0, -80.0);
uniform vec4 field = vec4(190.0, 30.0, 900.0, 660.0);
uniform vec3 floor_top : source_color = vec3(0.16, 0.50, 0.56);
uniform vec3 floor_bottom : source_color = vec3(0.07, 0.31, 0.42);
uniform vec3 deep_top : source_color = vec3(0.04, 0.19, 0.30);
uniform vec3 deep_bottom : source_color = vec3(0.01, 0.06, 0.11);
uniform vec3 caustic_col : source_color = vec3(0.62, 0.96, 1.0);
uniform float hurry = 0.0;

varying vec2 world;

void vertex() {
	world = VERTEX + origin;
}

float hash(vec2 p) {
	return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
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
	for (int i = 0; i < 4; i++) {
		v += a * noise(p);
		p *= 2.03;
		a *= 0.5;
	}
	return v;
}

// Tileable water turbulence (after joltz0r's classic caustic shader).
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

void fragment() {
	vec2 w = world;
	vec2 fp = (w - field.xy) / field.zw;
	vec3 col;
	if (fp.x >= 0.0 && fp.y >= 0.0 && fp.x <= 1.0 && fp.y <= 1.0) {
		col = mix(floor_top, floor_bottom, fp.y);
		float n = fbm(w * 0.018);
		float grain = noise(w * 0.45);
		float ripple = sin((w.x * 0.6 + w.y) * 0.085 + n * 7.0) * 0.5 + 0.5;
		col *= 0.88 + 0.16 * n + 0.05 * grain;
		col += vec3(0.025, 0.035, 0.03) * ripple;
		float c1 = caustic(w / 310.0 + vec2(0.0, TIME * 0.012), TIME * 0.42 + 23.0);
		float c2 = caustic(w / 205.0 + vec2(TIME * 0.01, 0.0) + 0.37, TIME * 0.35 + 7.0);
		col += caustic_col * (c1 * 0.2 + c2 * 0.11);
		// Sunken edge: the floor darkens toward the rim.
		vec2 d = min(w - field.xy, field.xy + field.zw - w);
		float edge = min(d.x, d.y);
		col *= mix(0.5, 1.0, smoothstep(0.0, 30.0, edge));
		// Faint dimples at cell corners hint at the grid without drawing one.
		vec2 cell = mod(w - field.xy, 60.0);
		vec2 dc = min(cell, 60.0 - cell);
		col *= 1.0 - (1.0 - smoothstep(0.0, 3.5, length(dc))) * 0.12;
		col = mix(col, col * vec3(1.25, 0.75, 0.75), hurry * (0.5 + 0.5 * sin(TIME * 5.0)) * 0.35);
	} else {
		float vy = clamp((w.y + 80.0) / 880.0, 0.0, 1.0);
		col = mix(deep_top, deep_bottom, vy);
		float n = fbm(w * 0.007 + vec2(TIME * 0.02, 0.0));
		col *= 0.75 + 0.5 * n;
		float c1 = caustic(w / 430.0, TIME * 0.28);
		col += caustic_col * c1 * 0.05 * (1.0 - vy);
	}
	COLOR = vec4(col, 1.0);
}
