extends "res://scripts/mover.gd"
## Enemy behaviour for the four families from the original game:
##   Chombert   slow piranha, waits a long time, sits beside a bubble before popping it
##   Remington  eel with a near/far speed; a longer pause before acting means a push
##   Normal     darting shark that spits a trap bubble along clear rows and columns
##   Haarrfish  starfish, faster than Clawd, pushes and pops almost instantly
## Decisions happen at cell centres using the game's distance field to Clawd.

const EnemyArt = preload("res://scripts/enemy_art.gd")

enum { HATCH, WANDER, CHASE, WINDUP, CHARGE, REST, STUNNED, CAPTURED, SQUISHED, DEAD }

const PARAMS := {
	0: {"speed": 2.3, "far": 2.3, "hurry": 4.6, "wander": 4.5, "push": false, "pop_wind": 1.0, "push_wind": 1.0,
		"rand": 0.3, "aware": 0.35, "attack": 0.0, "dig": 4.0},
	1: {"speed": 2.3, "far": 4.6, "hurry": 6.9, "wander": 1.6, "push": true, "pop_wind": 0.35, "push_wind": 0.85,
		"rand": 0.15, "aware": 0.6, "attack": 0.65, "dig": 3.0},
	2: {"speed": 3.6, "far": 3.6, "hurry": 5.2, "wander": 0.8, "push": true, "pop_wind": 0.3, "push_wind": 0.5,
		"rand": 0.12, "aware": 0.7, "attack": 0.55, "dig": 3.0},
	3: {"speed": 5.6, "far": 5.6, "hurry": 6.4, "wander": 0.35, "push": true, "pop_wind": 0.14, "push_wind": 0.18,
		"rand": 0.06, "aware": 0.92, "attack": 0.9, "dig": 2.5},
}

static var _next_id := 1

var kind := 0
var state: int = HATCH
var state_t := 0.0
var id := 0
var wander_t := 0.0
var act_bubble = null
var act_dir := Vector2i.ZERO
var act_push := false
var act_total := 1.0
var trap_cd := 2.5
var commit := 2
var pause_t := 0.0
var chase_clock := 0.0
var rest_every := 3.4
var captured_t := 0.0
var stun_t := 0.0
var attached_to = null
var squash_dir := Vector2i.ZERO

# Animation.
var anim := 0.0
var flip := 1.0
var tilt := 0.0
var look := Vector2(1, 0)
var flash := 0.0
var mouth := 0.0
var spin := 0.0
var rage := 0.0


func setup(g, k: int, c: Vector2i) -> void:
	game = g
	kind = k
	id = _next_id
	_next_id += 1
	place(c)
	state = HATCH
	state_t = 0.0
	anim = randf() * 10.0
	rest_every = randf_range(2.6, 3.3)
	trap_cd = randf_range(1.5, 2.5)
	flip = 1.0 if randf() < 0.5 else -1.0


func p() -> Dictionary:
	return PARAMS[kind]


func is_lethal() -> bool:
	match state:
		WANDER, CHASE, WINDUP, CHARGE, REST:
			return true
		HATCH:
			return state_t > 0.35
	return false


func is_crushable() -> bool:
	return state != SQUISHED and state != DEAD


func is_gone() -> bool:
	return state == SQUISHED or state == DEAD


func capture(dur: float) -> void:
	if is_gone():
		return
	if moving:
		# Settle on the nearer centre so release resumes cleanly.
		place(here())
	state = CAPTURED
	captured_t = dur
	act_bubble = null
	flash = 1.0


func stun(dur: float) -> void:
	if not is_lethal():
		return
	if moving:
		place(here())
	state = STUNNED
	stun_t = dur
	act_bubble = null


func tick(dt: float) -> void:
	state_t += dt
	match state:
		HATCH:
			if state_t >= 0.55:
				_set_state(WANDER)
				wander_t = p()["wander"]
			return
		STUNNED:
			stun_t -= dt
			if stun_t <= 0.0:
				_set_state(CHASE)
			return
		CAPTURED:
			captured_t -= dt
			if captured_t <= 0.0:
				game.on_enemy_released(self)
				_set_state(CHASE)
				pause_t = 0.3
			return
		SQUISHED, DEAD:
			return
		WINDUP:
			if not _windup_valid():
				_set_state(CHASE)
				pause_t = 0.2
				return
			if state_t >= act_total:
				var b = act_bubble
				act_bubble = null
				_set_state(CHASE)
				pause_t = 0.3 if kind == K.E.HAARRFISH else 0.2
				if act_push:
					game.push_or_pop(b, act_dir, self)
				else:
					game.enemy_pop(b, self)
			return
		CHARGE:
			if state_t >= 0.55:
				game.fire_trap(self, facing)
				trap_cd = randf_range(3.2, 4.2)
				_set_state(CHASE)
				pause_t = 0.25
			return
		REST:
			if state_t >= 0.65:
				_set_state(CHASE)
				chase_clock = 0.0

	if state == WANDER:
		wander_t -= dt
		if wander_t <= 0.0:
			_set_state(CHASE)
	elif state == CHASE and kind == K.E.HAARRFISH and not game.hurry:
		chase_clock += dt
		if chase_clock >= rest_every and not moving:
			_set_state(REST)
			game.on_enemy_rest(self)
			return
	trap_cd -= dt
	if pause_t > 0.0 and not moving:
		pause_t -= dt
		return
	_update_speed()
	var rem := dt
	for _i in 3:
		if moving:
			if t < 0.5 and game.bubble_at(to_cell) != null:
				reverse()
			var left := advance(rem)
			if left < 0.0:
				break
			rem = left
			if kind == K.E.NORMAL and state == CHASE:
				commit -= 1
				if commit <= 0:
					commit = randi_range(1, 3)
					pause_t = randf_range(0.12, 0.28)
					break
			continue
		if not _think():
			break


func _set_state(s: int) -> void:
	state = s
	state_t = 0.0


func _update_speed() -> void:
	var pr := p()
	var s: float = pr["speed"]
	if kind == K.E.REMINGTON and game.player_distance(cell) >= 6:
		s = pr["far"]
	if game.hurry:
		s = pr["hurry"]
	if state == WANDER:
		s *= 0.8
	elif state == REST:
		s = 1.2
	speed = s * game.speed_mult


func _windup_valid() -> bool:
	var b = act_bubble
	if b == null or not is_instance_valid(b) or b.dead or b.moving:
		return false
	return b.cell == cell + act_dir


func _begin_windup(b, d: Vector2i, push: bool) -> void:
	act_bubble = b
	act_dir = d
	act_push = push
	facing = d
	act_total = p()["push_wind"] if push else p()["pop_wind"]
	_set_state(WINDUP)
	game.on_enemy_windup(self, push)


## Choose what to do at a cell centre. Returns true if a move started.
func _think() -> bool:
	var pr := p()
	var resting := state == REST
	# Normal spits a trap bubble along a clear line.
	if kind == K.E.NORMAL and state == CHASE and trap_cd <= 0.0:
		var d: Vector2i = game.clear_line_to_player(cell, 9)
		if d != Vector2i.ZERO:
			facing = d
			_set_state(CHARGE)
			game.on_trap_charge(self)
			return false
	# Opportunistic shots: shove a bubble down a lane Clawd is standing in.
	if pr["push"] and state == CHASE and randf() < pr["attack"]:
		for d in K.DIRS:
			var b = game.bubble_at(cell + d)
			if b != null and game.enemy_may_push(b) and game.can_push(b, d) and game.lane_threatens_player(b, d):
				_begin_windup(b, d, true)
				return false

	var opts: Array = []
	for d in K.DIRS:
		var n: Vector2i = cell + d
		if not K.in_bounds(n):
			continue
		var b = game.bubble_at(n)
		var score := 0.0
		if b == null:
			score = float(game.field_at(n))
		elif resting or not game.enemy_may_pop(b):
			continue
		else:
			score = float(game.field_at(n)) + pr["dig"]
		if d == -move_dir:
			score += 1.6
		if randf() < pr["aware"] and game.lane_danger(n, 4):
			score += 60.0
		score += randf() * 0.4
		opts.append([d, score, b])
	if opts.is_empty():
		pause_t = 0.25
		return false

	var pick: Array
	if state == WANDER or randf() < pr["rand"]:
		var pool: Array = []
		for o in opts:
			if o[2] == null and o[0] != -move_dir:
				pool.append(o)
		if pool.is_empty():
			pool = opts
		pick = pool.pick_random()
	else:
		pick = opts[0]
		for o in opts:
			if o[1] < pick[1]:
				pick = o
	var dir: Vector2i = pick[0]
	facing = dir
	if pick[2] != null:
		var b = pick[2]
		var push := false
		if pr["push"] and game.enemy_may_push(b) and game.can_push(b, dir):
			push = game.lane_threatens_player(b, dir) or randf() < 0.3
		_begin_windup(b, dir, push)
		return false
	start_move(dir)
	return true


func animate(dt: float) -> void:
	anim += dt * (1.6 if game != null and game.hurry else 1.0)
	flash = maxf(0.0, flash - dt * 4.0)
	if facing.x != 0:
		flip = float(facing.x)
	var tilt_target := 0.0
	if facing.y != 0 and kind != K.E.HAARRFISH:
		tilt_target = float(facing.y) * 0.42 * flip
	tilt = lerpf(tilt, tilt_target, 1.0 - exp(-dt * 12.0))
	if game != null and game.player != null:
		var to: Vector2 = game.player.position - position
		var lv := to.normalized() if to.length() > 1.0 else Vector2.RIGHT
		lv.x *= flip
		look = look.lerp(lv, 1.0 - exp(-dt * 8.0))
	var target_mouth := 0.0
	if state == WINDUP and not act_push:
		target_mouth = 0.5 + 0.5 * sin(state_t * 22.0)
	mouth = lerpf(mouth, target_mouth, 1.0 - exp(-dt * 20.0))
	if kind == K.E.HAARRFISH:
		var sp := 9.0 if moving else 1.5
		if state == REST:
			sp = 0.4
		spin += dt * sp * (1.0 if flip > 0.0 else -1.0)
	rage = lerpf(rage, 1.0 if game != null and game.hurry else 0.0, dt * 2.0)
	sq_target = Vector2.ZERO
	if state == WINDUP and act_push:
		var ax := Vector2(act_dir).abs()
		var k := clampf(state_t / act_total, 0.0, 1.0)
		sq_target = -ax * 0.22 * k + Vector2(ax.y, ax.x) * 0.12 * k
	elif moving:
		var ax2 := Vector2(move_dir).abs()
		sq_target = ax2 * 0.06 - Vector2(ax2.y, ax2.x) * 0.04
	spring(dt)
	queue_redraw()


func _draw() -> void:
	if state == DEAD:
		return
	var pose := {
		"t": anim,
		"look": look,
		"mouth": mouth,
		"flash": flash,
		"rage": rage,
		"spin": spin,
	}
	if state == WINDUP and act_push:
		var k := clampf(state_t / act_total, 0.0, 1.0)
		pose["coil"] = k
	if state == CHARGE:
		pose["charge"] = clampf(state_t / 0.4, 0.0, 1.0)
	if state == REST:
		pose["rest"] = clampf(state_t / 0.12, 0.0, 1.0) * (1.0 - clampf((state_t - 0.5) / 0.15, 0.0, 1.0))
	if state == CAPTURED or state == STUNNED:
		pose["mouth"] = 0.6
	var off := Vector2(0, -3) + Vector2(0, sin(anim * 4.0) * 1.2)
	var xf: Transform2D
	if state == SQUISHED:
		var ax := Vector2(squash_dir).abs()
		var s := Vector2.ONE - ax * 0.66 + Vector2(ax.y, ax.x) * 0.42
		xf = Transform2D(Vector2(s.x, 0), Vector2(0, s.y), Vector2.ZERO) * Transform2D(tilt, Vector2(flip, 1.0), 0.0, Vector2.ZERO)
	else:
		var sc := (Vector2.ONE + sq) * 1.12
		if state == HATCH:
			var g := maxf(0.08, _elastic(clampf(state_t / 0.55, 0.0, 1.0)))
			sc *= g
		if state == CAPTURED:
			sc *= 0.8 + 0.05 * sin(anim * 10.0)
		xf = Transform2D(tilt, sc * Vector2(flip, 1.0), 0.0, off)
	EnemyArt.draw(self, kind, xf, pose)

	if state == CAPTURED:
		var r := 30.0 + sin(anim * 7.0) * 1.5
		draw_circle(Vector2(0, -2), r, Color(0.75, 0.97, 1.0, 0.2))
		draw_arc(Vector2(0, -2), r, 0.0, TAU, 40, Color(0.06, 0.3, 0.4, 0.85), 2.5, true)
		draw_arc(Vector2(0, -2), r - 5.0, PI * 1.1, PI * 1.45, 10, Color(1.6, 1.7, 1.8, 0.9), 3.0, true)
		draw_circle(Vector2(13, 11), 2.0, Color(1.5, 1.6, 1.7, 0.6))
		if captured_t < 1.2 and fmod(captured_t * 8.0, 1.0) < 0.5:
			draw_arc(Vector2(0, -2), r + 3.0, 0.0, TAU, 40, Color(1.0, 0.5, 0.4, 0.8), 2.0, true)
	elif state == STUNNED:
		for i in 3:
			var a := anim * 5.0 + TAU * i / 3.0
			var sp := Vector2(cos(a) * 16.0, -22.0 + sin(a) * 5.0)
			_draw_star(sp, 4.0)
	elif state == WINDUP and act_push:
		var k := clampf(state_t / act_total, 0.0, 1.0)
		var bump := 1.0 + 0.25 * sin(state_t * 30.0)
		var c := Vector2(0, -32)
		draw_circle(c, 8.0 * bump, K.INK)
		draw_circle(c, 6.5 * bump, Color(1.0, 0.55 + 0.3 * k, 0.25))
		draw_rect(Rect2(c.x - 1.2, c.y - 4.5, 2.4, 5.5), K.INK)
		draw_circle(c + Vector2(0, 3.2), 1.3, K.INK)
	elif state == CHARGE:
		var k2 := clampf(state_t / 0.55, 0.0, 1.0)
		for i in 3:
			var a2 := TAU * i / 3.0 + state_t * 6.0
			var rr := 26.0 * (1.0 - k2)
			var front := Vector2(22.0 * flip, 2.0)
			draw_circle(front + Vector2(cos(a2), sin(a2)) * rr, 2.6, Color(0.8, 0.97, 1.0, 0.8))


func _draw_star(c: Vector2, r: float) -> void:
	var pts := PackedVector2Array()
	for i in 10:
		var a := TAU * i / 10.0 - PI * 0.5 + anim * 3.0
		var rr := r if i % 2 == 0 else r * 0.45
		pts.append(c + Vector2(cos(a), sin(a)) * rr)
	draw_colored_polygon(pts, Color(1.8, 1.6, 0.6))


static func _elastic(x: float) -> float:
	if x >= 1.0:
		return 1.0
	if x <= 0.0:
		return 0.0
	return pow(2.0, -10.0 * x) * sin((x * 10.0 - 0.75) * (TAU / 3.0)) + 1.0
