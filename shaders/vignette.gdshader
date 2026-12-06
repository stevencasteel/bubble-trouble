shader_type canvas_item;
// Soft dark corners plus a coloured flash used for damage / power-up pulses.

uniform float amount = 0.55;
uniform vec4 flash : source_color = vec4(1.0, 1.0, 1.0, 0.0);

void fragment() {
	vec2 p = UV * 2.0 - 1.0;
	p.x *= 1.25;
	float v = smoothstep(0.75, 1.65, length(p)) * amount;
	vec4 dark = vec4(0.0, 0.02, 0.05, v);
	float fa = flash.a * (0.35 + 0.65 * smoothstep(0.2, 1.4, length(p)));
	COLOR = vec4(mix(dark.rgb, flash.rgb, fa / max(fa + dark.a, 1e-4)), clamp(dark.a + fa, 0.0, 1.0));
}
