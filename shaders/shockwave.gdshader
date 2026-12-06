shader_type canvas_item;
// Expanding refraction ring for explosions. Drawn on a quad centred on the blast.

uniform sampler2D screen_tex : hint_screen_texture, filter_linear;
uniform float progress = 0.0;
uniform float strength = 18.0;

void fragment() {
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float width = 0.2;
	float d = r - progress;
	float k = (1.0 - smoothstep(0.0, width, abs(d))) * (1.0 - progress);
	vec2 dir = p / max(r, 1e-4);
	vec2 off = -dir * k * strength * SCREEN_PIXEL_SIZE * 2.0;
	vec3 c = texture(screen_tex, SCREEN_UV + off).rgb;
	c += vec3(0.9, 0.95, 1.0) * k * 0.18;
	float mask = 1.0 - smoothstep(0.96, 1.0, r);
	COLOR = vec4(c, mask * step(0.001, k));
}
