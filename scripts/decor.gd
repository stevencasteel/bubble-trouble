extends Node2D
## Background scenery outside the arena: swaying kelp, rocks, coral and a
## distant school of fish. Purely cosmetic, drawn behind the playfield.

const K = preload("res://scripts/k.gd")
const DU = preload("res://scripts/draw_util.gd")

var time := 0.0
var kelp: Array = []
var rocks: Array = []
var corals: Array = []
var school: Array = []
var school_x := -200.0
var school_y := 140.0
var school_dir := 1.0


func _ready() -> void:
	var rng := RandomNumberGenerator.new()
	rng.seed = 42
	for side in [0, 1]:
		var x0 := 20.0 if side == 0 else 1110.0
		for i in 7:
			kelp.append({
				"x": x0 + rng.randf_range(0, 150),
				"h": rng.randf_range(120, 300),
				"ph": rng.randf() * TAU,
				"w": rng.randf_range(5, 9),
				"col": Color(0.05, 0.3 + rng.randf() * 0.12, 0.22, 0.85).darkened(rng.randf() * 0.3),
			})
		for i in 5:
			rocks.append({
				"c": Vector2(x0 + rng.randf_range(0, 150), 720 - rng.randf_range(0, 30)),
				"r": rng.randf_range(18, 40),
				"seed": rng.randf() * 100.0,
			})
		for i in 3:
			corals.append({
				"c": Vector2(x0 + rng.randf_range(10, 140), 720 - rng.randf_range(5, 25)),
				"s": rng.randf_range(0.7, 1.2),
				"col": [Color("ff7a8a"), Color("ffb067"), Color("c47dff")][rng.randi() % 3].darkened(0.35),
				"ph": rng.randf() * TAU,
			})
	for i in 9:
		school.append(Vector2(rng.randf_range(-60, 60), rng.randf_range(-24, 24)))
	kelp.sort_custom(func(a, b): return a["h"] > b["h"])


func animate(dt: float) -> void:
	time += dt
	school_x += school_dir * 38.0 * dt
	if school_x > 1500.0 or school_x < -220.0:
		school_dir = -school_dir
		school_y = randf_range(80, 640)
	queue_redraw()


func _draw() -> void:
	# Distant fish school, very faint so it never competes with gameplay.
	for i in school.size():
		var o: Vector2 = school[i]
		var p := Vector2(school_x, school_y) + o + Vector2(0, sin(time * 2.0 + i) * 4.0)
		if Rect2(K.FIELD_POS - Vector2(16, 16), K.FIELD_SIZE + Vector2(32, 32)).has_point(p):
			continue
		var body := DU.ellipse(p, 9, 4, 12)
		var col := Color(0.02, 0.12, 0.18, 0.55)
		draw_colored_polygon(body, col)
		var tail := -school_dir * 9.0
		draw_colored_polygon(PackedVector2Array([p + Vector2(tail, 0), p + Vector2(tail * 1.7, -5), p + Vector2(tail * 1.7, 5)]), col)
	for r in rocks:
		var pts := PackedVector2Array()
		var n := 14
		for i in n:
			var a := PI + PI * float(i) / (n - 1)
			var rr: float = r["r"] * (0.8 + 0.2 * sin(a * 3.0 + r["seed"]))
			pts.append(r["c"] + Vector2(cos(a) * rr * 1.3, sin(a) * rr))
		DU.gradient_shape(self, pts, Color(0.12, 0.24, 0.3), Color(0.03, 0.09, 0.13), Color(0.01, 0.05, 0.08, 0.8), 2.0)
	for k in kelp:
		var base := Vector2(k["x"], 730)
		var segs := 12
		var pts := PackedVector2Array()
		for i in segs + 1:
			var s := float(i) / segs
			var sway: float = sin(time * 1.1 + k["ph"] + s * 2.6) * 16.0 * s
			pts.append(base + Vector2(sway, -k["h"] * s))
		draw_polyline(pts, k["col"], k["w"], true)
		for i in range(2, segs, 2):
			var p: Vector2 = pts[i]
			var side := 1.0 if i % 4 == 0 else -1.0
			var leaf := DU.ellipse(p + Vector2(side * 7.0, 0), 8.0, 3.0, 10, side * 0.6 + sin(time + i) * 0.2)
			draw_colored_polygon(leaf, k["col"])
	for c in corals:
		var s: float = c["s"]
		var root: Vector2 = c["c"]
		var col: Color = c["col"]
		for b in 5:
			var a := -PI * 0.5 + (b - 2) * 0.35 + sin(time * 0.8 + c["ph"] + b) * 0.05
			var tip := root + Vector2(cos(a), sin(a)) * 48.0 * s
			draw_line(root, tip, col, 5.0 * s, true)
			draw_circle(tip, 4.5 * s, col.lightened(0.15))
