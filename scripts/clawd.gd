extends "res://scripts/mover.gd"
## Clawd: the player. Input arrives as a small dictionary each step so the
## same code serves the keyboard, a gamepad and the attract-mode autopilot.

const ClawdArt = preload("res://scripts/clawd_art.gd")

enum { ALIVE, TRAPPED, CRUSHED, DYING, GONE }

var state := ALIVE
var invuln := 0.0
var invincible := 0.0
var trapped := 0.0
var buffered_dir := Vector2i.ZERO
var buffer_t := 0.0
var action_t := 0.0
var blocked_dir := Vector2i.ZERO
var attached_to = null
var squash_dir := Vector2i.ZERO

# Animation state.
var anim := 0.0
var legs := 0.0
var walk := 0.0
var look := Vector2(0, 1)
var blink := 0.0
var blink_t := 2.0
var push_t := 0.0
var push_dir := Vector2i.ZERO
var flash := 0.0
var lean := 0.0
var lean_dir := 0.0
var death_t := 0.0
var trap_wiggle := 0.0
var hop := 0.0


func reset_for_life(c: Vector2i) -> void:
	place(c)
	state = ALIVE
	trapped = 0.0
	invincible = 0.0
	invuln = K.RESPAWN_INVULN
	buffer_t = 0.0
	action_t = 0.0
	attached_to = null
	death_t = 0.0
	facing = Vector2i(0, 1)
	look = Vector2(0, 1)
	sq = Vector2.ZERO
	sqv = Vector2(-1.5, 2.5)
	hop = 1.0
	visible = true


func is_alive() -> bool:
	return state == ALIVE or state == TRAPPED


func tick(dt: float, inp: Dictionary) -> void:
	if state != ALIVE and state != TRAPPED:
		return
	invuln = maxf(0.0, invuln - dt)
	invincible = maxf(0.0, invincible - dt)
	var pressed: Vector2i = inp.get("pressed", Vector2i.ZERO)
	if state == TRAPPED:
		trapped -= dt
		if pressed != Vector2i.ZERO:
			trapped -= 0.14
			trap_wiggle = 1.0
			punch(Vector2(randf_range(-2, 2), randf_range(-2, 2)))
		if trapped <= 0.0:
			state = ALIVE
			game.on_player_freed()
		return

	if pressed != Vector2i.ZERO:
		buffered_dir = pressed
		buffer_t = 0.2
	else:
		buffer_t -= dt
	if inp.get("action", false):
		action_t = 0.28
	else:
		action_t -= dt

	var want: Vector2i = inp.get("dir", Vector2i.ZERO)
	if want == Vector2i.ZERO and buffer_t > 0.0:
		want = buffered_dir
	speed = K.PLAYER_SPEED

	var rem := dt
	for _i in 4:
		if moving:
			if want == -move_dir:
				reverse()
				_turn_juice()
			# Back out if a bubble settled in front of us.
			if t < 0.5 and game.bubble_at(to_cell) != null:
				reverse()
			var left := advance(rem)
			if left < 0.0:
				break
			rem = left
			continue
		if want != Vector2i.ZERO and facing != want:
			facing = want
			_turn_juice()
		if action_t > 0.0:
			action_t = 0.0
			game.player_action()
			break
		if want != Vector2i.ZERO:
			if game.can_walk(cell + want):
				if not moving and walk < 0.2:
					punch(Vector2(Vector2(want).abs().x, Vector2(want).abs().y) * 2.0)
				start_move(want)
				blocked_dir = Vector2i.ZERO
				if want == buffered_dir:
					buffer_t = 0.0
				continue
			elif blocked_dir != want:
				blocked_dir = want
				var ax := Vector2(want).abs()
				punch(-ax * 2.5 + Vector2(ax.y, ax.x) * 1.5)
		else:
			blocked_dir = Vector2i.ZERO
		break


func _turn_juice() -> void:
	lean = 1.0
	lean_dir = float(facing.x) if facing.x != 0 else 0.0
	punch(Vector2(1.6, -1.2))


func do_push_anim(d: Vector2i) -> void:
	push_t = 0.24
	push_dir = d
	var ax := Vector2(d).abs()
	punch(ax * 3.0 - Vector2(ax.y, ax.x) * 2.0)


func animate(dt: float) -> void:
	anim += dt
	walk = move_toward(walk, 1.0 if moving else 0.0, dt * 8.0)
	if moving:
		legs += dt * speed * 9.5
	look = look.lerp(Vector2(facing), 1.0 - exp(-dt * 14.0))
	blink_t -= dt
	if blink_t <= 0.0:
		blink = 1.0
		blink_t = randf_range(2.0, 4.5)
	blink = maxf(0.0, blink - dt * 7.0)
	push_t = maxf(0.0, push_t - dt)
	flash = maxf(0.0, flash - dt * 4.0)
	lean = move_toward(lean, 0.0, dt * 6.0)
	trap_wiggle = maxf(0.0, trap_wiggle - dt * 5.0)
	hop = maxf(0.0, hop - dt * 2.2)
	if moving:
		var ax := Vector2(move_dir).abs()
		sq_target = ax * 0.05 - Vector2(ax.y, ax.x) * 0.03
	else:
		sq_target = Vector2.ZERO
	spring(dt)
	if state == DYING:
		death_t += dt
	queue_redraw()


func _draw() -> void:
	if state == GONE:
		return
	var p := {
		"t": anim,
		"look": look,
		"blink": blink,
		"legs": legs,
		"walk": walk,
		"flash": flash,
		"rainbow": clampf(invincible * 2.0, 0.0, 1.0),
	}
	var ext := sin(clampf(push_t / 0.24, 0.0, 1.0) * PI) * 8.0
	if push_t > 0.0:
		p["squint"] = 1.0
		if push_dir.x > 0:
			p["arm_r"] = ext
		elif push_dir.x < 0:
			p["arm_l"] = ext
		else:
			p["arm_l"] = ext * 0.5
			p["arm_r"] = ext * 0.5
			p["arm_lift"] = ext * 0.45 * float(-push_dir.y)
	if invuln > 0.0 and fmod(invuln * 12.0, 1.0) < 0.45:
		p["alpha"] = 0.35
	var sc := (Vector2.ONE + sq) * 1.15
	var off := Vector2(0, -5)
	if moving:
		off.y -= absf(sin(legs)) * 1.6
	off.y -= sin(hop * PI) * 10.0 * hop
	var rot := lean_dir * lean * 0.14 + sin(trap_wiggle * 20.0) * trap_wiggle * 0.2
	var xf := Transform2D(rot, sc, 0.0, off)
	if state == CRUSHED:
		var ax := Vector2(squash_dir).abs()
		var s := Vector2.ONE - ax * 0.6 + Vector2(ax.y, ax.x) * 0.5
		xf = Transform2D(Vector2(s.x, 0), Vector2(0, s.y), Vector2.ZERO)
		p["dead"] = true
	elif state == DYING:
		var k := death_t
		p["dead"] = true
		if k < 0.25:
			var f := k / 0.25
			xf = Transform2D(0.0, Vector2(1.0 + f * 0.45, 1.0 - f * 0.55), 0.0, Vector2(0, f * 6.0))
		else:
			var u := clampf((k - 0.25) / 1.1, 0.0, 1.0)
			var y := -sin(u * PI) * 60.0 + u * 30.0
			xf = Transform2D(u * 7.0, Vector2.ONE * (1.0 - u * 0.4), 0.0, Vector2(0, y))
			p["alpha"] = 1.0 - smoothstep(0.7, 1.0, u)
	ClawdArt.draw(self, xf, p)
	if state == TRAPPED:
		var wob := sin(anim * 9.0) * 1.5
		var r := 31.0 + wob
		draw_circle(Vector2(0, -3), r, Color(0.7, 0.95, 1.0, 0.18))
		draw_arc(Vector2(0, -3), r, 0.0, TAU, 40, Color(0.05, 0.25, 0.35, 0.8), 2.5, true)
		draw_arc(Vector2(0, -3), r - 5.0, PI * 1.1, PI * 1.45, 10, Color(1.6, 1.7, 1.8, 0.9), 3.0, true)
		draw_circle(Vector2(12, 12), 2.2, Color(1.5, 1.6, 1.7, 0.6))
		var k2 := clampf(trapped / K.PLAYER_TRAP_TIME, 0.0, 1.0)
		draw_arc(Vector2(0, -3), r + 5.0, -PI * 0.5, -PI * 0.5 + TAU * k2, 32, Color(1.0, 0.82, 0.4, 0.9), 2.5, true)
