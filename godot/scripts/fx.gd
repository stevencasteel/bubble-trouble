extends Node2D
## Lightweight custom particle system. One instance draws above the
## characters (sparks, shards, popups); a second sits under them for
## floor decals (splats) and ambient bubbles.

const K = preload("res://scripts/k.gd")
const DU = preload("res://scripts/draw_util.gd")

enum { DOT, RING, SHARD, BUB, SPARK, STAR, SMOKE, SPLAT, TEXT, FLASH, CHUNK }

const MAX_PARTS := 1100


class P:
	var kind := 0
	var pos := Vector2.ZERO
	var vel := Vector2.ZERO
	var life := 1.0
	var max_life := 1.0
	var size := 4.0
	var size_end := 0.0
	var col := Color.WHITE
	var rot := 0.0
	var rotv := 0.0
	var drag := 2.0
	var grav := Vector2.ZERO
	var arc := 0.6
	var delay := 0.0
	var text := ""
	var pts := PackedVector2Array()


var parts: Array = []
var time := 0.0


func _add(kind: int, pos: Vector2, life: float) -> P:
	if parts.size() >= MAX_PARTS:
		parts.remove_at(0)
	var p := P.new()
	p.kind = kind
	p.pos = pos
	p.life = life
	p.max_life = life
	parts.append(p)
	return p


func clear_all() -> void:
	parts.clear()
	queue_redraw()


func animate(dt: float) -> void:
	time += dt
	var i := 0
	while i < parts.size():
		var p: P = parts[i]
		if p.delay > 0.0:
			p.delay -= dt
			i += 1
			continue
		p.life -= dt
		if p.life <= 0.0:
			parts.remove_at(i)
			continue
		p.vel += p.grav * dt
		p.vel *= 1.0 / (1.0 + p.drag * dt)
		p.pos += p.vel * dt
		p.rot += p.rotv * dt
		if p.kind == BUB:
			p.pos.x += sin(time * 4.0 + p.rot) * 12.0 * dt
		i += 1
	queue_redraw()


func _draw() -> void:
	var soft := DU.soft_tex()
	for p: P in parts:
		if p.delay > 0.0:
			continue
		var k := 1.0 - p.life / p.max_life
		match p.kind:
			DOT:
				var c := p.col
				c.a *= 1.0 - k * k
				draw_circle(p.pos, lerpf(p.size, p.size_end, k), c)
			RING:
				var c := p.col
				c.a *= 1.0 - k
				var r := lerpf(p.size, p.size_end, 1.0 - pow(1.0 - k, 3.0))
				draw_arc(p.pos, r, 0.0, TAU, 36, c, lerpf(5.0, 0.6, k), true)
			SHARD:
				var c := p.col
				c.a *= 1.0 - k
				draw_arc(p.pos, p.size, p.rot, p.rot + p.arc, 6, c, lerpf(3.2, 0.8, k), true)
			BUB:
				var c := p.col
				c.a *= minf(1.0, (1.0 - k) * 3.0) * minf(1.0, k * 8.0 + 0.2)
				draw_arc(p.pos, p.size, 0.0, TAU, 14, c, 1.4, true)
				draw_circle(p.pos + Vector2(-p.size * 0.35, -p.size * 0.35), maxf(0.8, p.size * 0.25), Color(1.4, 1.5, 1.6, c.a))
			SPARK:
				var c := p.col
				c.a *= 1.0 - k
				var tail := p.vel.normalized() * p.size * (1.0 - k * 0.7)
				draw_line(p.pos, p.pos - tail, c, lerpf(3.0, 1.0, k), true)
			STAR:
				var c := p.col
				var s := sin(minf(k, 1.0) * PI) * p.size
				draw_set_transform(p.pos, p.rot, Vector2.ONE)
				draw_line(Vector2(-s, 0), Vector2(s, 0), c, 2.0, true)
				draw_line(Vector2(0, -s), Vector2(0, s), c, 2.0, true)
				draw_line(Vector2(-s, 0) * 0.45, Vector2(s, 0) * 0.45, c, 3.2, true)
				draw_set_transform(Vector2.ZERO, 0.0, Vector2.ONE)
			SMOKE:
				var c := p.col
				c.a *= pow(1.0 - k, 1.6)
				var r := lerpf(p.size, p.size_end, 1.0 - pow(1.0 - k, 2.0))
				draw_texture_rect(soft, Rect2(p.pos - Vector2(r, r), Vector2(r, r) * 2.0), false, c)
			FLASH:
				var c := p.col
				c.a *= pow(1.0 - k, 2.0)
				var r := lerpf(p.size, p.size_end, k)
				draw_texture_rect(soft, Rect2(p.pos - Vector2(r, r), Vector2(r, r) * 2.0), false, c)
			SPLAT:
				var c := p.col
				c.a *= 1.0 - smoothstep(0.6, 1.0, k)
				var s := minf(1.0, k * 14.0)
				draw_set_transform(p.pos, p.rot, Vector2(s, s))
				draw_colored_polygon(p.pts, c)
				draw_set_transform(Vector2.ZERO, 0.0, Vector2.ONE)
			CHUNK:
				var c := p.col
				c.a *= 1.0 - k * k
				draw_set_transform(p.pos, p.rot, Vector2.ONE)
				draw_rect(Rect2(-p.size, -p.size * 0.6, p.size * 2.0, p.size * 1.2), c)
				draw_set_transform(Vector2.ZERO, 0.0, Vector2.ONE)
			TEXT:
				var a := 1.0 - smoothstep(0.7, 1.0, k)
				var bounce := 1.0
				if k < 0.12:
					bounce = lerpf(0.3, 1.3, k / 0.12)
				elif k < 0.22:
					bounce = lerpf(1.3, 1.0, (k - 0.12) / 0.1)
				var c := p.col
				c.a *= a
				draw_set_transform(p.pos, sin(time * 9.0 + p.rot) * 0.05, Vector2(bounce, bounce))
				DU.text(self, p.text, Vector2.ZERO, int(p.size), c, int(p.size * 0.28), Color(0.03, 0.06, 0.1, 0.95 * a))
				draw_set_transform(Vector2.ZERO, 0.0, Vector2.ONE)


# ----------------------------------------------------------------- effects

func pop(pos: Vector2, tint: Color = Color(0.85, 0.97, 1.0)) -> void:
	var n := randi_range(9, 12)
	for i in n:
		var a := TAU * i / n + randf_range(-0.2, 0.2)
		var p := _add(SHARD, pos + Vector2(cos(a), sin(a)) * 20.0, randf_range(0.2, 0.3))
		p.vel = Vector2(cos(a), sin(a)) * randf_range(140, 260)
		p.drag = 6.0
		p.size = randf_range(6.0, 11.0)
		p.rot = a - 0.4
		p.rotv = randf_range(-9, 9)
		p.arc = randf_range(0.6, 1.2)
		p.col = Color(1.3, 1.45, 1.55).lerp(tint, 0.3)
	for i in 7:
		var a := randf() * TAU
		var p := _add(DOT, pos + Vector2(cos(a), sin(a)) * 14.0, randf_range(0.25, 0.45))
		p.vel = Vector2(cos(a), sin(a)) * randf_range(60, 200)
		p.drag = 5.0
		p.size = randf_range(1.6, 3.2)
		p.col = Color(0.85, 0.97, 1.0, 0.9)
	var r := _add(RING, pos, 0.24)
	r.size = 18.0
	r.size_end = 38.0
	r.col = Color(1.2, 1.35, 1.45, 0.8)
	for i in 3:
		bubble(pos + Vector2(randf_range(-12, 12), randf_range(-8, 8)), randf_range(2.0, 4.0))


func bubble(pos: Vector2, size: float = 3.0, life: float = 1.2) -> void:
	var p := _add(BUB, pos, life * randf_range(0.8, 1.2))
	p.vel = Vector2(randf_range(-15, 15), randf_range(-70, -40))
	p.grav = Vector2(0, -30)
	p.drag = 1.0
	p.size = size
	p.rot = randf() * TAU
	p.col = Color(0.8, 0.96, 1.0, 0.75)


func trail(pos: Vector2, dir: Vector2) -> void:
	var p := _add(BUB, pos - dir * 24.0 + Vector2(randf_range(-10, 10), randf_range(-10, 10)), randf_range(0.4, 0.7))
	p.vel = -dir * randf_range(20, 60) + Vector2(0, -20)
	p.drag = 3.0
	p.size = randf_range(1.5, 3.2)
	p.rot = randf() * TAU
	p.col = Color(0.85, 0.97, 1.0, 0.6)


func push_puff(pos: Vector2, dir: Vector2) -> void:
	for i in 6:
		var spread := Vector2(-dir.y, dir.x) * randf_range(-1, 1)
		var p := _add(DOT, pos - dir * 26.0 + spread * 10.0, randf_range(0.25, 0.4))
		p.vel = (-dir * randf_range(40, 120) + spread * 80.0)
		p.drag = 6.0
		p.size = randf_range(2.0, 4.0)
		p.col = Color(0.85, 0.97, 1.0, 0.7)
	var r := _add(RING, pos, 0.2)
	r.size = 22.0
	r.size_end = 34.0
	r.col = Color(1.0, 1.2, 1.3, 0.5)


func impact(pos: Vector2, dir: Vector2, strength: float = 1.0) -> void:
	var hit := pos + dir * 28.0
	var side := Vector2(-dir.y, dir.x)
	for i in int(6 * strength) + 2:
		var s := 1.0 if i % 2 == 0 else -1.0
		var p := _add(SPARK, hit, randf_range(0.15, 0.3))
		p.vel = (side * s * randf_range(120, 280) - dir * randf_range(20, 90))
		p.drag = 7.0
		p.size = randf_range(6.0, 12.0)
		p.col = Color(1.3, 1.5, 1.6)
	var r := _add(RING, hit, 0.22)
	r.size = 6.0
	r.size_end = 26.0 * strength
	r.col = Color(1.0, 1.25, 1.35, 0.7)


func bounce_ring(pos: Vector2, dir: Vector2, col: Color) -> void:
	var hit := pos + dir * 26.0
	for i in 2:
		var r := _add(RING, hit, 0.3 + i * 0.08)
		r.size = 8.0
		r.size_end = 40.0 + i * 14.0
		r.col = col * 1.5
		r.delay = i * 0.05
	for i in 8:
		var a := randf() * TAU
		var p := _add(STAR, hit + Vector2(cos(a), sin(a)) * 10.0, randf_range(0.25, 0.4))
		p.vel = Vector2(cos(a), sin(a)) * randf_range(60, 180)
		p.drag = 5.0
		p.size = randf_range(3.0, 5.5)
		p.col = col * 1.8


func squish(pos: Vector2, col: Color, dir: Vector2, chain: int) -> void:
	var n := 10 + chain * 3
	for i in n:
		var a := randf() * TAU
		var p := _add(DOT, pos, randf_range(0.3, 0.55))
		p.vel = Vector2(cos(a), sin(a)) * randf_range(80, 300) + dir * 80.0
		p.drag = 4.5
		p.size = randf_range(2.5, 5.5)
		p.size_end = 0.5
		p.col = col.lerp(Color.WHITE, randf() * 0.3)
	for i in 6 + chain * 2:
		var a := randf() * TAU
		var p := _add(SPARK, pos, randf_range(0.18, 0.32))
		p.vel = Vector2(cos(a), sin(a)) * randf_range(250, 480)
		p.drag = 6.0
		p.size = randf_range(10, 18)
		p.col = Color(2.0, 1.8, 1.0)
	var r := _add(RING, pos, 0.3)
	r.size = 10.0
	r.size_end = 48.0 + chain * 8.0
	r.col = Color(2.0, 1.8, 1.2, 0.9)
	var f := _add(FLASH, pos, 0.14)
	f.size = 16.0
	f.size_end = 40.0
	f.col = Color(1.5, 1.35, 1.1, 0.45)


func splat_decal(pos: Vector2, col: Color, size: float = 26.0) -> void:
	var p := _add(SPLAT, pos, randf_range(5.0, 7.0))
	p.rot = randf() * TAU
	var pts := PackedVector2Array()
	var n := 18
	for i in n:
		var a := TAU * i / n
		var r := size * randf_range(0.55, 1.0)
		if i % 3 == 0:
			r = size * randf_range(1.0, 1.35)
		pts.append(Vector2(cos(a), sin(a)) * r)
	p.pts = pts
	var c := col.darkened(0.25)
	c.a = 0.5
	p.col = c
	for i in 5:
		var d := _add(SPLAT, pos + Vector2(randf_range(-1, 1), randf_range(-1, 1)).normalized() * size * randf_range(1.2, 1.9), p.max_life)
		d.pts = DU.ellipse(Vector2.ZERO, size * 0.16, size * 0.12, 10)
		d.col = c
		d.rot = randf() * TAU


func splat(pos: Vector2, col: Color, dir: Vector2) -> void:
	for i in 14:
		var a := randf() * TAU
		var p := _add(DOT, pos, randf_range(0.35, 0.7))
		p.vel = Vector2(cos(a), sin(a)) * randf_range(60, 240) - dir * 120.0
		p.drag = 4.0
		p.size = randf_range(2.5, 6.0)
		p.size_end = 0.6
		p.col = col
	for i in 5:
		bubble(pos + Vector2(randf_range(-14, 14), randf_range(-14, 14)), randf_range(2.0, 4.5), 1.4)
	var r := _add(RING, pos, 0.28)
	r.size = 12.0
	r.size_end = 42.0
	r.col = col * 1.4


func explosion(pos: Vector2, radius_cells: int) -> void:
	var big := radius_cells >= 2
	var reach := K.CELL * (radius_cells + 0.5)
	var f := _add(FLASH, pos, 0.3)
	f.size = reach * 0.6
	f.size_end = reach * 1.6
	f.col = Color(3.0, 2.2, 1.2, 1.0) if not big else Color(2.6, 1.6, 3.0, 1.0)
	var fire := Color(2.2, 1.0, 0.3, 0.95) if not big else Color(2.0, 0.8, 2.4, 0.95)
	for i in 18 + radius_cells * 10:
		var a := randf() * TAU
		var d := randf_range(0.0, reach * 0.7)
		var p := _add(SMOKE, pos + Vector2(cos(a), sin(a)) * d * 0.3, randf_range(0.35, 0.7))
		p.vel = Vector2(cos(a), sin(a)) * randf_range(60, 260) * (1.0 + radius_cells * 0.4)
		p.drag = 4.5
		p.size = randf_range(14, 24)
		p.size_end = randf_range(30, 50) * (1.0 + radius_cells * 0.3)
		p.col = fire.lerp(Color(0.25, 0.3, 0.35, 0.7), randf() * 0.4)
	for i in 14 + radius_cells * 8:
		var a := randf() * TAU
		var p := _add(SMOKE, pos, randf_range(0.8, 1.3))
		p.vel = Vector2(cos(a), sin(a)) * randf_range(40, 160) + Vector2(0, -40)
		p.drag = 2.5
		p.size = randf_range(10, 20)
		p.size_end = randf_range(40, 70)
		p.col = Color(0.12, 0.2, 0.26, 0.55)
		p.delay = 0.08
	for i in 26 + radius_cells * 12:
		var a := randf() * TAU
		var p := _add(SPARK, pos, randf_range(0.25, 0.5))
		p.vel = Vector2(cos(a), sin(a)) * randf_range(300, 700) * (1.0 + radius_cells * 0.25)
		p.drag = 4.0
		p.size = randf_range(10, 24)
		p.col = Color(2.6, 1.9, 0.8)
	for i in 10:
		var a := randf() * TAU
		var p := _add(CHUNK, pos, randf_range(0.5, 0.9))
		p.vel = Vector2(cos(a), sin(a)) * randf_range(150, 380)
		p.drag = 3.0
		p.rotv = randf_range(-14, 14)
		p.size = randf_range(2.0, 4.0)
		p.col = Color(0.95, 0.3, 0.2) if not big else Color(0.75, 0.3, 0.95)
	for i in 3:
		var r := _add(RING, pos, 0.35 + i * 0.1)
		r.size = 10.0
		r.size_end = reach * (1.1 + i * 0.25)
		r.col = Color(2.4, 1.8, 1.0, 0.9) if i == 0 else Color(1.2, 1.4, 1.5, 0.6)
		r.delay = i * 0.05
	for i in 16 + radius_cells * 8:
		bubble(pos + Vector2(randf_range(-reach, reach), randf_range(-reach, reach)) * 0.6, randf_range(2.0, 5.5), randf_range(1.0, 1.8))


func sparkle(pos: Vector2, col: Color, n: int = 8, spread: float = 26.0) -> void:
	for i in n:
		var a := randf() * TAU
		var p := _add(STAR, pos + Vector2(cos(a), sin(a)) * randf_range(0.0, spread), randf_range(0.35, 0.7))
		p.vel = Vector2(cos(a), sin(a)) * randf_range(20, 90) + Vector2(0, -20)
		p.drag = 2.5
		p.size = randf_range(3.5, 7.0)
		p.rot = randf() * 0.5
		p.col = col
		p.delay = randf() * 0.15


func confetti(pos: Vector2, n: int = 30) -> void:
	var cols := [Color("ff5d73"), Color("ffa142"), Color("ffe04f"), Color("5ee07a"), Color("54b6ff"), Color("c77dff")]
	for i in n:
		var a := randf_range(-PI, 0.0)
		var p := _add(CHUNK, pos, randf_range(0.9, 1.6))
		p.vel = Vector2(cos(a), sin(a)) * randf_range(150, 420)
		p.grav = Vector2(0, 260)
		p.drag = 1.8
		p.rotv = randf_range(-12, 12)
		p.size = randf_range(2.5, 4.5)
		p.col = cols[i % cols.size()] * 1.2


func hatch(pos: Vector2, col: Color) -> void:
	pop(pos, Color(1.0, 0.95, 0.85))
	for i in 8:
		var a := randf() * TAU
		var p := _add(CHUNK, pos, randf_range(0.4, 0.6))
		p.vel = Vector2(cos(a), sin(a)) * randf_range(80, 200)
		p.drag = 4.0
		p.rotv = randf_range(-10, 10)
		p.size = randf_range(2.0, 3.5)
		p.col = Color(0.98, 0.94, 0.82)
	sparkle(pos, col * 1.5, 6, 20.0)


func popup(pos: Vector2, s: String, size: int = 22, col: Color = Color(1, 1, 1)) -> void:
	var p := _add(TEXT, pos, 1.1)
	p.text = s
	p.size = size
	p.col = col
	p.vel = Vector2(0, -55)
	p.drag = 1.6
	p.rot = randf() * TAU


func flash(pos: Vector2, col: Color, size: float) -> void:
	var f := _add(FLASH, pos, 0.25)
	f.size = size * 0.5
	f.size_end = size
	f.col = col


func fuse_spark(pos: Vector2) -> void:
	for i in 2:
		var a := randf_range(-PI, 0.0)
		var p := _add(SPARK, pos, randf_range(0.12, 0.25))
		p.vel = Vector2(cos(a), sin(a)) * randf_range(80, 200)
		p.drag = 5.0
		p.size = randf_range(4, 8)
		p.col = Color(2.6, 2.0, 0.7)


func ambient(rect: Rect2) -> void:
	var p := _add(BUB, Vector2(randf_range(rect.position.x, rect.end.x), rect.end.y + 10.0), randf_range(5.0, 9.0))
	p.vel = Vector2(0, randf_range(-60, -30))
	p.drag = 0.0
	p.size = randf_range(1.5, 4.0)
	p.rot = randf() * TAU
	p.col = Color(0.75, 0.95, 1.0, randf_range(0.25, 0.5))
