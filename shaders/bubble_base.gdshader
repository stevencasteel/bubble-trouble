shader_type canvas_item;
// Bubble body: a lens that refracts the seabed behind it and tints it.
// self_modulate carries the tint colour (rgb) and tint strength (a).

uniform sampler2D screen_tex : hint_screen_texture, filter_linear_mipmap;
uniform float refraction = 22.0;

void fragment() {
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float aa = fwidth(r) * 1.5;
	float mask = 1.0 - smoothstep(1.0 - aa, 1.0, r);
	float z = sqrt(max(0.0, 1.0 - r * r));
	// Rim pulls the background inward, centre magnifies a touch.
	vec2 off = -p * (1.0 - z) * refraction * SCREEN_PIXEL_SIZE * 2.0;
	vec3 bg = textureLod(screen_tex, SCREEN_UV + off, 0.0).rgb;
	vec4 tint = COLOR;
	float fres = pow(1.0 - z, 2.0);
	vec3 col = mix(bg * 1.08 + 0.03, tint.rgb, clamp(tint.a * (0.6 + fres * 0.8), 0.0, 1.0));
	COLOR = vec4(col, mask);
}
