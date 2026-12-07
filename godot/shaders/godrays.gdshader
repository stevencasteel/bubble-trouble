shader_type canvas_item;
render_mode blend_add;
// Slanted shafts of sunlight drifting down through the water.

uniform vec2 origin = vec2(-80.0, -80.0);
uniform float strength = 0.11;

varying vec2 world;

void vertex() {
	world = VERTEX + origin;
}

float hash(float x) {
	return fract(sin(x * 91.17) * 43758.5453);
}

float noise1(float x) {
	float i = floor(x);
	float f = fract(x);
	float u = f * f * (3.0 - 2.0 * f);
	return mix(hash(i), hash(i + 1.0), u);
}

void fragment() {
	vec2 w = world;
	float x = w.x + w.y * 0.38;
	float rays = pow(noise1(x * 0.011 + TIME * 0.05), 3.0);
	rays += 0.7 * pow(noise1(x * 0.026 + 17.0 - TIME * 0.08), 4.0);
	rays += 0.4 * pow(noise1(x * 0.05 + 3.0 + TIME * 0.11), 5.0);
	float fade = 1.0 - smoothstep(-40.0, 760.0, w.y);
	vec3 c = vec3(0.55, 0.92, 1.0) * rays * fade * strength;
	COLOR = vec4(c, 1.0);
}
