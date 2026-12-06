extends Node2D
## A bubble on the grid. Game logic lives in game.gd; this node holds the
## bubble's state and draws it in three layers: a refracting lens body,
## its contents (dynamite, jewel, egg), and an iridescent gloss on top.

const K = preload("res://scripts/k.gd")
const DU = preload("res://scripts/draw_util.gd")
const EnemyArt = preload("res://scripts/enemy_art.gd")

static var _base_mat: ShaderMaterial
static var _gloss_mat: ShaderMaterial
static var _next_id := 1

var game
var id := 0
var kind: int = K.B.WHITE
var cell := Vector2i.ZERO
var moving := false
var dir := Vector2i.ZERO
var t := 0.0
var bounces := 0
var pusher = null
var by_player := false
var kills := 0
var attached: Array = []
var fuse := -1.0
var egg_type := 0
var hatching := false
var hatch_t := 0.0
var joined := false
var dead := false

# Cosmetics.
var phase := 0.0
var age := 0.0
var spawn_t := 1.0
var spawn_delay := 0.0
var flash := 0.0
var reveal := 0.0
var shake := 0.0
var sq := Vector2.ZERO
var sqv := Vector2.ZERO
var sq_target := Vector2.ZERO

var _squash: Node2D
var _base: Node2D
var _content: Node2D
var _egg_node: Node2D
var _gloss: Node2D


func setup(g, k: int, c: Vector2i) -> void:
	game = g
	kind = k
	cell = c
	id = _next_id
	_next_id += 1
	position = K.center(c)
	phase = randf()
	bounces = 1 if k == K.B.BLUE else (2 if k == K.B.PURPLE else 0)
	_build()
	refresh_look()


func _build() -> void:
	if _base_mat == null:
		_base_mat = ShaderMaterial.new()
		_base_mat.shader = preload("res://shaders/bubble_base.gdshader")
		_gloss_mat = ShaderMaterial.new()
		_gloss_mat.shader = preload("res://shaders/bubble_gloss.gdshader")
	_squash = Node2D.new()
	add_child(_squash)
	_base = Node2D.new()
	_base.material = _base_mat
	_squash.add_child(_base)
	_base.draw.connect(_draw_quad.bind(_base))
	_content = Node2D.new()
	_squash.add_child(_content)
	_content.draw.connect(_draw_content)
	_egg_node = Node2D.new()
	_squash.add_child(_egg_node)
	_egg_node.draw.connect(_draw_egg_color)
	_gloss = Node2D.new()
	_gloss.material = _gloss_mat
	_squash.add_child(_gloss)
	_gloss.draw.connect(_draw_quad.bind(_gloss))


func _draw_quad(n: Node2D) -> void:
	var r := K.BUBBLE_R
	n.draw_texture_rect(DU.white_tex(), Rect2(-r, -r, r * 2.0, r * 2.0), false)


func refresh_look() -> void:
	_base.self_modulate = K.BUBBLE_TINT[kind]
	var rim := Color(0.04, 0.2, 0.27)
	match kind:
		K.B.BLUE:
			rim = Color(0.02, 0.1, 0.38)
		K.B.PURPLE:
			rim = Color(0.26, 0.03, 0.36)
		K.B.JEWEL:
			rim = Color(0.02, 0.24, 0.18)
	rim.a = phase
	_gloss.self_modulate = rim
	_content.queue_redraw()


func is_solid_jewel() -> bool:
	return kind == K.B.JEWEL and joined


func is_dynamite() -> bool:
	return kind == K.B.DYN or kind == K.B.BIGDYN


func blast_radius() -> int:
	return 2 if kind == K.B.BIGDYN else 1


func wobble(d: Vector2, amount: float = 1.0) -> void:
	# Compress along the hit axis, bulge across it.
	var ax := Vector2(absf(d.x), absf(d.y))
	sqv += (-ax * 2.4 + Vector2(ax.y, ax.x) * 1.6) * amount
	flash = maxf(flash, 0.35 * amount)


func pulse(amount: float = 1.0) -> void:
	sqv += Vector2(1.6, 1.6) * amount


## Called every rendered frame by the game with the real frame delta.
func animate(dt: float) -> void:
	age += dt
	if spawn_delay > 0.0:
		spawn_delay -= dt
	elif spawn_t < 1.0:
		spawn_t = minf(1.0, spawn_t + dt * 2.6)
	if moving:
		var ax := Vector2(absf(dir.x), absf(dir.y))
		sq_target = ax * 0.1 - Vector2(ax.y, ax.x) * 0.08
	else:
		sq_target = Vector2.ZERO
	var acc := (sq_target - sq) * 340.0 - sqv * 13.0
	sqv += acc * dt
	sq += sqv * dt
	flash = maxf(0.0, flash - dt * 3.0)
	reveal = maxf(0.0, reveal - dt * 0.55)
	var breathe := sin(age * 2.2 + phase * TAU) * 0.014
	var grow := _elastic(spawn_t) if spawn_delay <= 0.0 else 0.0
	_squash.scale = (Vector2.ONE + sq + Vector2(breathe, -breathe)) * grow
	var jitter := Vector2.ZERO
	if hatching:
		var k := clampf(1.0 - hatch_t / K.HATCH_SHAKE, 0.0, 1.0)
		jitter = Vector2(sin(age * 55.0), cos(age * 47.0)) * (1.0 + k * 2.6)
	if fuse >= 0.0:
		jitter += Vector2(randf_range(-1, 1), randf_range(-1, 1)) * 1.3
	if shake > 0.0:
		shake = maxf(0.0, shake - dt)
		jitter += Vector2(randf_range(-1, 1), randf_range(-1, 1)) * shake * 10.0
	_squash.position = jitter
	_content.queue_redraw()
	if kind == K.B.EGG:
		_egg_node.queue_redraw()


static func _elastic(x: float) -> float:
	if x >= 1.0:
		return 1.0
	if x <= 0.0:
		return 0.0
	return pow(2.0, -10.0 * x) * sin((x * 10.0 - 0.75) * (TAU / 3.0)) + 1.0


func _draw_content() -> void:
	var c := _content
	match kind:
		K.B.BLUE, K.B.PURPLE:
			var col := Color(0.8, 0.93, 1.0) if kind == K.B.BLUE else Color(1.0, 0.82, 1.0)
			for i in bounces:
				var a := age * 1.6 + phase * TAU + PI * i
				var pos := Vector2(cos(a), sin(a) * 0.85) * 13.5
				c.draw_circle(pos, 4.2, Color(0.02, 0.05, 0.12, 0.5))
				c.draw_circle(pos, 3.3, col * 1.35)
		K.B.DYN:
			_draw_stick(c, Vector2(0, 2), -0.38, Color("ff5a44"), Color("b81f17"), 1.0)
		K.B.BIGDYN:
			_draw_stick(c, Vector2(-7, 3), -0.15, Color("c35cff"), Color("6b1ea8"), 0.85)
			_draw_stick(c, Vector2(7, 3), 0.15, Color("c35cff"), Color("6b1ea8"), 0.85)
			_draw_stick(c, Vector2(0, 1), 0.0, Color("d77bff"), Color("7b26bf"), 0.92)
			c.draw_set_transform(Vector2.ZERO, 0, Vector2.ONE)
			c.draw_colored_polygon(DU.rrect(Rect2(-12, 2, 24, 4.5), 1.5, 2), Color("ffd166"))
			c.draw_polyline(DU.rrect(Rect2(-12, 2, 24, 4.5), 1.5, 2), K.INK, 1.4, true)
		K.B.JEWEL:
			_draw_jewel(c)
		K.B.EGG:
			_draw_egg(c)
		_:
			var a := age * 0.7 + phase * TAU
			c.draw_circle(Vector2(cos(a) * 6.0, 6.0 + sin(a * 1.3) * 3.0), 1.6, Color(1, 1, 1, 0.22))
	if flash > 0.0:
		c.draw_circle(Vector2.ZERO, K.BUBBLE_R * 0.95, Color(1, 1, 1, flash * 0.45))


func _draw_stick(c: Node2D, at: Vector2, rot: float, light: Color, dark: Color, s: float) -> void:
	c.draw_set_transform(at, rot, Vector2(s, s))
	var lit := fuse >= 0.0
	var blink := lit and fmod(age * (4.0 + (K.FUSE_TIME - fuse) * 6.0), 1.0) < 0.5
	var top := light.lerp(Color.WHITE, 0.45) if blink else light
	var r := Rect2(-6.0, -12.0, 12.0, 24.0)
	DU.gradient_shape(c, DU.rrect(r, 3.0, 2), top, dark, K.INK, 2.0)
	c.draw_rect(Rect2(-6.0, -6.5, 12.0, 2.6), Color(0.3, 0.05, 0.05, 0.55))
	c.draw_rect(Rect2(-6.0, 4.0, 12.0, 2.6), Color(0.3, 0.05, 0.05, 0.55))
	c.draw_rect(Rect2(-4.5, -10.5, 2.4, 19.0), Color(1, 1, 1, 0.25))
	var wick := PackedVector2Array([Vector2(0, -12), Vector2(2.0, -16), Vector2(5.5, -18)])
	c.draw_polyline(wick, Color("3a2416"), 2.2, true)
	if lit:
		var tip := wick[2]
		var fl := 0.7 + randf() * 0.6
		c.draw_circle(tip, 4.2 * fl, Color(1.0, 0.55, 0.1, 0.55))
		c.draw_circle(tip, 2.4 * fl, Color(2.4, 2.0, 0.9))
	c.draw_set_transform(Vector2.ZERO, 0, Vector2.ONE)


func _draw_jewel(c: Node2D) -> void:
	var glow := 1.0 + (0.5 + 0.5 * sin(age * 4.0)) * (0.7 if joined else 0.15)
	var outer := PackedVector2Array()
	var inner := PackedVector2Array()
	for i in 8:
		var a := TAU * i / 8.0 + PI / 8.0
		outer.append(Vector2(cos(a), sin(a)) * 13.5)
		inner.append(Vector2(cos(a), sin(a)) * 7.0 + Vector2(0, -1.0))
	DU.gradient_shape(c, outer, Color("7dffc6") * glow, Color("10a368") * glow, K.INK, 2.0)
	c.draw_colored_polygon(inner, Color("c9ffe6") * glow)
	for i in 8:
		c.draw_line(inner[i], outer[i], Color(0.03, 0.35, 0.22, 0.6), 1.0, true)
	c.draw_polyline(inner + PackedVector2Array([inner[0]]), Color(0.03, 0.35, 0.22, 0.6), 1.0, true)
	var tw := fmod(age * 0.9 + phase * 3.0, 3.0)
	if tw < 0.5:
		var k := sin(tw / 0.5 * PI)
		var sp := Vector2(-5, -6)
		c.draw_line(sp + Vector2(-6 * k, 0), sp + Vector2(6 * k, 0), Color(2.0, 2.0, 2.0), 1.6, true)
		c.draw_line(sp + Vector2(0, -6 * k), sp + Vector2(0, 6 * k), Color(2.0, 2.0, 2.0), 1.6, true)


func _egg_visibility() -> float:
	var k := 0.0
	if hatching:
		k = clampf(1.0 - hatch_t / K.HATCH_SHAKE, 0.0, 1.0)
	return maxf(k, reveal)


func _egg_xf() -> Transform2D:
	var curl := 0.55 + 0.05 * sin(age * 2.0 + phase * 6.0)
	return Transform2D(0.25 * sin(age * 1.3 + phase * 5.0), Vector2(curl, curl), 0.0, Vector2(0, 1))


func _egg_pose() -> Dictionary:
	return {"t": age * 0.6, "coil": 1.0, "rest": 1.0, "spin": age * 0.3, "look": Vector2(0.4, 0.3), "mouth": 0.0}


# The dark curled-up silhouette; the coloured version fades in on _egg_node.
func _draw_egg(c: Node2D) -> void:
	var vis := _egg_visibility()
	if vis < 0.98:
		var sil := _egg_pose()
		sil["sil"] = true
		sil["sil_col"] = Color(0.03, 0.08, 0.12, 0.55 * (1.0 - vis))
		EnemyArt.draw(c, egg_type, _egg_xf(), sil)


func _draw_egg_color() -> void:
	if kind != K.B.EGG:
		return
	var vis := _egg_visibility()
	_egg_node.modulate.a = vis
	if vis > 0.02:
		EnemyArt.draw(_egg_node, egg_type, _egg_xf(), _egg_pose())
