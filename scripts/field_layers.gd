extends Node2D
## Two helper layers of the playfield.
## mode 0 (under the characters): soft shadows, the dynamite blast footprint,
##   jewel links and Clawd's push/pop target hint.
## mode 1 (over everything): the springy arena rim and capture waves.

const K = preload("res://scripts/k.gd")
const DU = preload("res://scripts/draw_util.gd")

var game
var mode := 0
var time := 0.0

# Rim springs: one displacement per sample along each edge (top, right, bottom, left).
const SPACING := 20.0
var rim_disp: Array = []
var rim_vel: Array = []
var waves: Array = []


func _ready() -> void:
	if mode == 1:
		for e in 4:
			var n := _edge_len(e) / SPACING + 1
			var d := PackedFloat32Array()
			d.resize(int(n))
			var v := PackedFloat32Array()
			v.resize(int(n))
			rim_disp.append(d)
			rim_vel.append(v)


func _edge_len(e: int) -> float:
	return K.FIELD_SIZE.x if e % 2 == 0 else K.FIELD_SIZE.y


func _edge_point(e: int, i: int) -> Vector2:
	var s := i * SPACING
	match e:
		0:
			return Vector2(s, 0)
		1:
			return Vector2(K.FIELD_SIZE.x, s)
		2:
			return Vector2(K.FIELD_SIZE.x - s, K.FIELD_SIZE.y)
		_:
			return Vector2(0, K.FIELD_SIZE.y - s)


func _edge_normal(e: int) -> Vector2:
	return [Vector2(0, -1), Vector2(1, 0), Vector2(0, 1), Vector2(-1, 0)][e]


func thump(d: Vector2i, at: Vector2, strength: float = 1.0) -> void:
	if rim_disp.is_empty():
		return
	var e := 0
	if d.y < 0:
		e = 0
	elif d.x > 0:
		e = 1
	elif d.y > 0:
		e = 2
	else:
		e = 3
	var arr: PackedFloat32Array = rim_vel[e]
	for i in arr.size():
		var p := _edge_point(e, i)
		var dist := (p - at).length()
		arr[i] += 520.0 * strength * exp(-dist * dist / (2.0 * 70.0 * 70.0))
	rim_vel[e] = arr


func wave(at: Vector2) -> void:
	waves.append([at, 0.0])


func animate(dt: float) -> void:
	time += dt
	if mode == 1:
		# Fixed small substeps keep the stiff rim springs stable at any frame rate.
		var steps := clampi(ceili(dt / (1.0 / 120.0)), 1, 8)
		var h := dt / steps
		for _s in steps:
			for e in rim_disp.size():
				var d: PackedFloat32Array = rim_disp[e]
				var v: PackedFloat32Array = rim_vel[e]
				var n := d.size()
				for i in n:
					var lap := 0.0
					if i > 0:
						lap += d[i - 1] - d[i]
					if i < n - 1:
						lap += d[i + 1] - d[i]
					v[i] += (lap * 900.0 - d[i] * 160.0 - v[i] * 7.0) * h
				for i in n:
					d[i] = clampf(d[i] + v[i] * h, -30.0, 30.0)
				rim_disp[e] = d
				rim_vel[e] = v
		for w in waves:
			w[1] += dt
		waves = waves.filter(func(w): return w[1] < 0.9)
	queue_redraw()


func _draw() -> void:
	if game == null:
		return
	if mode == 0:
		_draw_under()
	else:
		_draw_over()


func _draw_under() -> void:
	var soft := DU.soft_tex()
	var sh := Color(0.0, 0.05, 0.08, 0.38)
	for b in game.bubbles:
		var s: float = b._squash.scale.x if b._squash != null else 1.0
		if s < 0.05:
			continue
		var r := Vector2(30, 15) * s
		var c: Vector2 = b.position + Vector2(5, 22)
		draw_texture_rect(soft, Rect2(c - r, r * 2.0), false, sh)
	var chars: Array = game.enemies.duplicate()
	if game.player != null and game.player.state != game.player.GONE:
		chars.append(game.player)
	for ch in chars:
		var r2 := Vector2(22, 9)
		var c2: Vector2 = ch.position + Vector2(3, 17)
		draw_texture_rect(soft, Rect2(c2 - r2, r2 * 2.0), false, Color(0, 0.04, 0.07, 0.42))
	for p in game.projectiles:
		draw_texture_rect(soft, Rect2(p.position + Vector2(3, 14) - Vector2(10, 5), Vector2(20, 10)), false, sh)

	# Jewel links.
	for b in game.bubbles:
		if b.kind != K.B.JEWEL or not b.joined or b.moving:
			continue
		for d in [Vector2i(1, 0), Vector2i(0, 1)]:
			var o = game.bubble_at(b.cell + d)
			if o != null and o.kind == K.B.JEWEL and o.joined:
				var a: Vector2 = b.position
				var z: Vector2 = o.position
				var pulse := 0.6 + 0.4 * sin(time * 6.0)
				draw_line(a, z, Color(0.4, 2.2, 1.3, 0.5 * pulse), 10.0, true)
				draw_line(a, z, Color(1.6, 2.6, 2.0, 0.9), 3.0, true)

	# Dynamite footprint: exact lethal cells, pulsing faster as the fuse burns.
	for b in game.bubbles:
		if b.fuse < 0.0 or b.dead:
			continue
		var r: int = b.blast_radius()
		var k := 1.0 - clampf(b.fuse / K.FUSE_TIME, 0.0, 1.0)
		var freq := 3.0 + k * 14.0
		var a := (0.25 + 0.35 * k) * (0.6 + 0.4 * sin(time * freq * TAU * 0.5))
		var col := K.DANGER if r == 1 else K.SUPER_DANGER
		for y in range(b.cell.y - r, b.cell.y + r + 1):
			for x in range(b.cell.x - r, b.cell.x + r + 1):
				if x < 0 or y < 0 or x >= K.W or y >= K.H:
					continue
				var rect := Rect2(Vector2(x, y) * K.CELL + Vector2(4, 4), Vector2(K.CELL - 8, K.CELL - 8))
				var cc := col
				cc.a = a
				draw_colored_polygon(DU.rrect(rect, 9.0, 3), cc)
				var edge := col * 1.6
				edge.a = a + 0.25
				var pts := DU.rrect(rect, 9.0, 3)
				pts.append(pts[0])
				draw_polyline(pts, edge, 2.0, true)

	# Push / pop hint in front of Clawd.
	var pl = game.player
	if pl != null and pl.state == pl.ALIVE and not pl.moving and game.state == game.PLAY:
		var tc: Vector2i = pl.cell + pl.facing
		var tb = game.bubble_at(tc)
		if tb != null and not tb.moving:
			var pos := K.center(tc)
			var fd := Vector2(pl.facing)
			var will_move: bool = game.can_push(tb, pl.facing)
			var pulse2 := 0.5 + 0.5 * sin(time * 5.0)
			if will_move:
				for i in 2:
					var tip := pos + fd * (34.0 + i * 8.0 + pulse2 * 3.0)
					var side := Vector2(-fd.y, fd.x) * 6.0
					draw_polyline(PackedVector2Array([tip - fd * 6.0 + side, tip, tip - fd * 6.0 - side]), Color(1.0, 1.0, 1.0, 0.35 + 0.25 * pulse2 - i * 0.12), 2.6, true)
			else:
				var label := "POP"
				var kc := Color(1, 1, 1, 0.5)
				if tb.is_dynamite():
					label = "LIGHT"
					kc = Color(1.0, 0.6, 0.4, 0.8)
				elif tb.kind == K.B.JEWEL:
					label = ""
				elif tb.kind == K.B.EGG:
					label = "CRACK"
					kc = Color(1.0, 0.9, 0.6, 0.8)
				if label != "":
					DU.text(self, label, pos + Vector2(0, -34), 11, kc, 4)


func _draw_over() -> void:
	# Springy rim around the arena.
	var pts := PackedVector2Array()
	for e in 4:
		var d: PackedFloat32Array = rim_disp[e]
		var nrm := _edge_normal(e)
		for i in d.size() - 1:
			pts.append(_edge_point(e, i) + nrm * d[i])
	pts.append(pts[0])
	var glow := 0.6 + 0.4 * sin(time * 1.5)
	draw_polyline(pts, Color(0.0, 0.05, 0.08, 0.6), 12.0, true)
	draw_polyline(pts, Color(0.22, 0.62, 0.72, 0.95), 6.0, true)
	draw_polyline(pts, Color(0.75, 1.3, 1.45, 0.55 + 0.25 * glow), 2.0, true)
	# Capture waves.
	for w in waves:
		var k: float = w[1] / 0.9
		var r := lerpf(10.0, 900.0, 1.0 - pow(1.0 - k, 2.0))
		draw_arc(w[0], r, 0.0, TAU, 96, Color(0.7, 1.4, 1.6, 0.6 * (1.0 - k)), 6.0 * (1.0 - k) + 1.0, true)
