shader_type canvas_item;
render_mode blend_premul_alpha;
// Bubble surface: thin-film iridescence, dark rim and HDR highlights (they bloom).
// self_modulate carries the rim colour (rgb) and an iridescence phase (a).

uniform float iridescence = 0.42;
uniform float highlight = 1.0;

void over(inout vec4 acc, vec3 c, float a) {
	acc.rgb = c * a + acc.rgb * (1.0 - a);
	acc.a = a + acc.a * (1.0 - a);
}

void fragment() {
	vec2 p = UV * 2.0 - 1.0;
	float r = length(p);
	float aa = fwidth(r) * 1.5;
	float mask = 1.0 - smoothstep(1.0 - aa, 1.0, r);
	float z = sqrt(max(0.0, 1.0 - r * r));
	vec3 n = normalize(vec3(p, z));
	float fres = pow(1.0 - z, 3.0);

	vec4 acc = vec4(0.0);
	float film = fres * 3.0 + p.y * 0.9 + p.x * 0.35 + TIME * 0.12 + COLOR.a * 6.28;
	vec3 irid = 0.55 + 0.45 * cos(6.28318 * (vec3(0.0, 0.33, 0.67) + film));
	over(acc, irid, fres * iridescence);

	// Ink rim.
	float rim = smoothstep(0.86, 0.975, r);
	over(acc, COLOR.rgb, rim * 0.75);

	// Key light from the top-left.
	vec3 L = normalize(vec3(-0.55, -0.7, 0.6));
	vec3 Hh = normalize(L + vec3(0.0, 0.0, 1.0));
	float spec = pow(max(dot(n, Hh), 0.0), 70.0);
	vec2 q = p - vec2(-0.34, -0.38);
	float blob = 1.0 - smoothstep(0.13, 0.22, length(q * vec2(1.0, 1.45)));
	float ang = dot(normalize(p + 1e-4), normalize(vec2(-0.7, -0.7)));
	float cres = (1.0 - smoothstep(0.0, 0.07, abs(r - 0.8))) * smoothstep(0.2, 0.85, ang);
	float small = 1.0 - smoothstep(0.045, 0.085, length(p - vec2(0.44, 0.42)));
	float lowcres = (1.0 - smoothstep(0.0, 0.05, abs(r - 0.82))) * smoothstep(0.55, 0.95, -ang);
	float hl = clamp(blob * 1.0 + cres * 0.65 + small * 0.55 + spec * 0.8 + lowcres * 0.3, 0.0, 1.0);
	over(acc, vec3(1.6, 1.7, 1.75) * highlight, hl);

	COLOR = acc * mask;
}
