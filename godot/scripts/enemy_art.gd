extends RefCounted
## Procedural cartoon art for the four enemy families. Each creature is drawn
## facing +x around the origin; callers pass a transform for flip/tilt/squash.
## Pose dictionary keys: t, look, mouth, coil, charge, rest, spin, flash,
## rage, sil (silhouette), sil_col.

const K = preload("res://scripts/k.gd")
const DU = preload("res://scripts/draw_util.gd")

const OUT_W := 2.4


static func draw(ci: CanvasItem, kind: int, xf: Transform2D, p: Dictionary) -> void:
	ci.draw_set_transform_matrix(xf)
	match kind:
		K.E.CHOMBERT:
			_piranha(ci, p)
		K.E.REMINGTON:
			_eel(ci, p)
		K.E.NORMAL:
			_shark(ci, p)
		K.E.HAARRFISH:
			_star(ci, p)
	ci.draw_set_transform_matrix(Transform2D.IDENTITY)


static func _c(p: Dictionary, c: Color) -> Color:
	if p.get("sil", false):
		return p.get("sil_col", Color(0.02, 0.06, 0.1, 0.55))
	var rage: float = p.get("rage", 0.0)
	if rage > 0.0:
		c = c.lerp(Color(1.0, 0.3, 0.22), rage * 0.4)
	var f: float = p.get("flash", 0.0)
	if f > 0.0:
		c = c.lerp(Color.WHITE, f)
	return c


static func _ink(p: Dictionary) -> Color:
	if p.get("sil", false):
		return p.get("sil_col", Color(0.02, 0.06, 0.1, 0.55))
	return K.INK


static func _rot_about(pts: PackedVector2Array, pivot: Vector2, a: float) -> PackedVector2Array:
	var out := PackedVector2Array()
	out.resize(pts.size())
	for i in pts.size():
		out[i] = (pts[i] - pivot).rotated(a) + pivot
	return out


static func _eye(ci: CanvasItem, p: Dictionary, c: Vector2, r: float, look: Vector2, lid: float = 0.0, lid_col: Color = Color.BLACK) -> void:
	if p.get("sil", false):
		return
	ci.draw_circle(c, r + 1.2, K.INK)
	ci.draw_circle(c, r, Color(0.98, 0.99, 1.0))
	ci.draw_circle(c + look * r * 0.38, r * 0.5, Color("101820"))
	ci.draw_circle(c + look * r * 0.38 + Vector2(-r * 0.18, -r * 0.22), r * 0.16, Color.WHITE)
	if lid > 0.0:
		# The lid is the part of the eye above `cut`: an arc closed by its chord.
		var rr := r + 0.6
		var cut := c.y - rr + 2.0 * rr * clampf(lid, 0.05, 0.95)
		var k := clampf((cut - c.y) / rr, -0.999, 0.999)
		var a0 := PI - asin(k)
		var a1 := TAU + asin(k)
		var pts := PackedVector2Array()
		for i in 11:
			var a := lerpf(a0, a1, float(i) / 10.0)
			pts.append(c + Vector2(cos(a), sin(a)) * rr)
		ci.draw_colored_polygon(pts, lid_col)
		ci.draw_line(pts[0], pts[10], K.INK, 1.6, true)


# Chombert the piranha: slow, sleepy, all underbite.
static func _piranha(ci: CanvasItem, p: Dictionary) -> void:
	var tt: float = p.get("t", 0.0)
	var wag := sin(tt * 10.0) * 0.32
	var mouth: float = p.get("mouth", 0.0)
	var look: Vector2 = p.get("look", Vector2(1, 0))
	var ink := _ink(p)
	var fin := _c(p, Color("3a8077"))
	var tail := _rot_about(PackedVector2Array([Vector2(-14, 0), Vector2(-29, -13), Vector2(-24, 0), Vector2(-29, 13)]), Vector2(-14, 0), wag)
	DU.shape(ci, tail, fin, ink, OUT_W)
	DU.shape(ci, PackedVector2Array([Vector2(-9, -12), Vector2(-2, -23), Vector2(7, -12)]), fin, ink, OUT_W)
	DU.gradient_shape(ci, DU.ellipse(Vector2.ZERO, 19, 15.5, 30), _c(p, Color("74c9b9")), _c(p, Color("ff7a52")), ink, OUT_W)
	if not p.get("sil", false):
		for i in 3:
			ci.draw_arc(Vector2(-10 + i * 6, -1), 5.0, -0.9, 0.9, 7, Color(1, 1, 1, 0.22), 1.6, true)
		DU.shape(ci, PackedVector2Array([Vector2(-4, 5), Vector2(-12, 13), Vector2(1, 9)]), fin, ink, 1.8)
	var jaw := PackedVector2Array([Vector2(8, 3), Vector2(22, -1), Vector2(23.5, 6), Vector2(11, 12)])
	var teeth := PackedVector2Array()
	for i in 4:
		var x := 11.5 + i * 2.9
		teeth.append_array(PackedVector2Array([Vector2(x, 2.8 - i * 0.6), Vector2(x + 1.45, -2.0 - i * 0.6), Vector2(x + 2.9, 2.5 - i * 0.6)]))
	jaw = _rot_about(jaw, Vector2(8, 3), mouth * 0.5)
	DU.shape(ci, jaw, _c(p, Color("ef5a3c")), ink, OUT_W)
	if not p.get("sil", false):
		teeth = _rot_about(teeth, Vector2(8, 3), mouth * 0.5)
		for i in 4:
			var tri := teeth.slice(i * 3, i * 3 + 3)
			DU.shape(ci, tri, Color.WHITE, ink, 1.2)
	_eye(ci, p, Vector2(7, -5), 5.6, look, 0.42 - mouth * 0.3, _c(p, Color("74c9b9")))


# Remington the eel: a coiled spring when about to shove a bubble.
static func _eel(ci: CanvasItem, p: Dictionary) -> void:
	var tt: float = p.get("t", 0.0)
	var coil: float = p.get("coil", 0.0)
	var look: Vector2 = p.get("look", Vector2(1, 0))
	var ink := _ink(p)
	var amp := 4.5 + coil * 1.8
	var len_scale := 1.0 - coil * 0.28
	var n := 12
	var spine := PackedVector2Array()
	for i in n:
		var s := float(i) / (n - 1)
		var x := lerpf(-31.0, 9.0, s) * len_scale
		var y := sin(tt * 7.0 + coil * 4.0 - s * 3.4) * amp * (1.0 - s * 0.65)
		spine.append(Vector2(x, y))
	var left := PackedVector2Array()
	var right := PackedVector2Array()
	for i in n:
		var s := float(i) / (n - 1)
		var a := spine[maxi(i - 1, 0)]
		var b := spine[mini(i + 1, n - 1)]
		var tng := (b - a).normalized()
		var nrm := Vector2(-tng.y, tng.x)
		var w := lerpf(2.0, 8.6, smoothstep(0.0, 0.55, s))
		left.append(spine[i] + nrm * w)
		right.append(spine[i] - nrm * w)
	right.reverse()
	var body := left.duplicate()
	body.append_array(right)
	DU.gradient_shape(ci, body, _c(p, Color("b296f5")), _c(p, Color("5a389f")), ink, OUT_W)
	if not p.get("sil", false):
		var stripe := PackedVector2Array()
		for i in range(2, n):
			stripe.append(spine[i] + Vector2(0, 2.2))
		ci.draw_polyline(stripe, Color(0.85, 0.78, 1.0, 0.55), 2.2, true)
		for i in range(3, n - 1, 2):
			var a := spine[i]
			ci.draw_circle(a + Vector2(0, -3.0), 1.3, Color(1, 1, 1, 0.3))
	var hc := spine[n - 1] + Vector2(6, 0)
	DU.gradient_shape(ci, DU.ellipse(hc, 12.5, 10.0, 24), _c(p, Color("bfa6f7")), _c(p, Color("6a47b6")), ink, OUT_W)
	DU.shape(ci, PackedVector2Array([hc + Vector2(-6, -8), hc + Vector2(-1, -15), hc + Vector2(3, -8)]), _c(p, Color("7e5cd0")), ink, 1.8)
	if not p.get("sil", false):
		ci.draw_polyline(PackedVector2Array([hc + Vector2(3, 4), hc + Vector2(8, 5), hc + Vector2(11.5, 2.5)]), K.INK, 1.8, true)
		DU.shape(ci, PackedVector2Array([hc + Vector2(6.5, 4.6), hc + Vector2(7.8, 8.2), hc + Vector2(9.2, 4.4)]), Color.WHITE, K.INK, 1.0)
	_eye(ci, p, hc + Vector2(3.5, -2.5), 4.0, look)
	if not p.get("sil", false):
		ci.draw_line(hc + Vector2(-1, -8), hc + Vector2(7, -6), K.INK, 2.2, true)


# Normal the shark: darting, toothy, puffs up before spitting a trap bubble.
static func _shark(ci: CanvasItem, p: Dictionary) -> void:
	var tt: float = p.get("t", 0.0)
	var charge: float = p.get("charge", 0.0)
	var look: Vector2 = p.get("look", Vector2(1, 0))
	var ink := _ink(p)
	var wag := sin(tt * 8.0) * 0.26
	var dark := _c(p, Color("4d6f8f"))
	var tail := _rot_about(PackedVector2Array([Vector2(-17, -3), Vector2(-32, -16), Vector2(-26, 0), Vector2(-32, 14), Vector2(-17, 3)]), Vector2(-17, 0), wag)
	DU.shape(ci, tail, dark, ink, OUT_W)
	DU.shape(ci, PackedVector2Array([Vector2(-7, -9), Vector2(-2, -26), Vector2(9, -9)]), dark, ink, OUT_W)
	var pts := PackedVector2Array()
	for i in 30:
		var a := TAU * float(i) / 30.0
		var x := cos(a) * 23.0
		var y := sin(a) * 12.5
		if x > 0.0:
			y *= 1.0 - (x / 23.0) * 0.32
			y *= 1.0 + charge * 0.42 * smoothstep(0.0, 18.0, x)
		pts.append(Vector2(x + 1.0, y))
	DU.gradient_shape(ci, pts, _c(p, Color("86a7c6")), _c(p, Color("eef4f7")), ink, OUT_W)
	if not p.get("sil", false):
		for i in 3:
			ci.draw_arc(Vector2(2 + i * 3.4, 0), 5.0, -1.1, 1.1, 6, Color(0.2, 0.3, 0.4, 0.5), 1.4, true)
		DU.shape(ci, PackedVector2Array([Vector2(-2, 6), Vector2(-11, 17), Vector2(5, 9)]), dark, ink, 1.8)
		if charge > 0.15:
			ci.draw_circle(Vector2(21, 3), 2.0 + charge * 2.6, K.INK)
			ci.draw_circle(Vector2(21, 3), 1.0 + charge * 1.6, Color("3b0f16"))
		else:
			ci.draw_polyline(PackedVector2Array([Vector2(9, 5), Vector2(15, 7.5), Vector2(22, 4)]), K.INK, 2.0, true)
			for i in 3:
				var x := 11.0 + i * 3.4
				DU.shape(ci, PackedVector2Array([Vector2(x, 5.5 + i * 0.5), Vector2(x + 1.5, 9 + i * 0.3), Vector2(x + 3.0, 6 + i * 0.6)]), Color.WHITE, K.INK, 1.0)
		ci.draw_circle(Vector2(13, -4), 3.2, K.INK)
		ci.draw_circle(Vector2(13, -4) + look * 0.8, 1.9, Color("0b0f14"))
		ci.draw_circle(Vector2(12.2, -5), 0.8, Color.WHITE)
		ci.draw_line(Vector2(8, -9.5), Vector2(17, -6.5), K.INK, 2.4, true)


# Haarrfish the starfish: spins as it races, curls up when it has to rest.
static func _star(ci: CanvasItem, p: Dictionary) -> void:
	var spin: float = p.get("spin", 0.0)
	var rest: float = p.get("rest", 0.0)
	var look: Vector2 = p.get("look", Vector2(1, 0))
	var ink := _ink(p)
	var r_out := 24.0 * (1.0 - rest * 0.2)
	var star := DU.star(Vector2.ZERO, r_out, 11.0, 5, spin, 3)
	DU.gradient_shape(ci, star, _c(p, Color("ffa0bb")), _c(p, Color("d63a66")), ink, OUT_W)
	if p.get("sil", false):
		return
	for i in 5:
		var a := spin + TAU * i / 5.0 - PI * 0.5
		var d := Vector2(cos(a), sin(a))
		ci.draw_circle(d * 15.5, 1.9, Color(1.0, 0.86, 0.9, 0.8))
		ci.draw_circle(d * 19.5, 1.2, Color(1.0, 0.86, 0.9, 0.6))
	for s in [-1.0, 1.0]:
		var c := Vector2(5.0 * s, -3.0)
		ci.draw_circle(c, 4.4, K.INK)
		ci.draw_circle(c, 3.4, Color.WHITE)
		ci.draw_circle(c + look * 1.3, 1.8, Color("12070b"))
		if rest > 0.05:
			ci.draw_rect(Rect2(c.x - 4.4, c.y - 4.4, 8.8, 4.4 * rest + 0.5), _c(p, Color("f37c9b")))
		ci.draw_line(Vector2(9.5 * s, -9.0), Vector2(2.0 * s, -6.2), K.INK, 2.3, true)
	if rest > 0.3:
		ci.draw_circle(Vector2(0, 5), 2.6, K.INK)
	else:
		var m := PackedVector2Array([Vector2(-6, 2.5), Vector2(6, 2.5), Vector2(3, 7.5), Vector2(-3, 7.5)])
		DU.shape(ci, m, Color("3b0b18"), K.INK, 1.6)
		DU.shape(ci, PackedVector2Array([Vector2(-4, 2.8), Vector2(-3, 5.2), Vector2(-2, 2.8)]), Color.WHITE, K.INK, 0.8)
		DU.shape(ci, PackedVector2Array([Vector2(2, 2.8), Vector2(3, 5.2), Vector2(4, 2.8)]), Color.WHITE, K.INK, 0.8)
