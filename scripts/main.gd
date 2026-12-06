extends Node2D
## Root: builds the scene, owns the camera, hitstop, screen shake, input,
## the title/pause/game-over flow, music and the saved high score.
##
## Command line (after `--`): --autoplay  bot plays from the start
##                            --round=N   start at round N

const K = preload("res://scripts/k.gd")
const DU = preload("res://scripts/draw_util.gd")
const GameScript = preload("res://scripts/game.gd")
const HudScript = preload("res://scripts/hud.gd")
const DecorScript = preload("res://scripts/decor.gd")
const BotScript = preload("res://scripts/bot.gd")

enum { TITLE, PLAYING, PAUSED, GAMEOVER }

const STEP := 1.0 / 60.0
const SAVE_PATH := "user://save.cfg"

var mode := TITLE
var game
var hud
var decor
var bot
var camera: Camera2D
var water: ColorRect
var godrays: ColorRect
var vignette: ColorRect
var shock_layer: Node2D
var shock_mat_src: Shader

var hi_score := 0
var new_best := false
var autoplay := false
var start_round := 1
var trauma := 0.0
var hit_t := 0.0
var zoom_kick := 0.0
var flash_col := Color(1, 1, 1, 0)
var dir_stack: Array[Vector2i] = []
var attract_t := 0.0
var ambient_t := 0.0
var show_fps := false
var scenario := ""
var fps_t := 0.0

const ACTIONS := {
	"left": Vector2i(-1, 0), "right": Vector2i(1, 0), "up": Vector2i(0, -1), "down": Vector2i(0, 1),
}


func _ready() -> void:
	randomize()
	_parse_args()
	_setup_input()
	_load()
	_build()
	bot = BotScript.new()
	bot.game = game
	if autoplay:
		_start_game()
	else:
		_enter_title()


func _parse_args() -> void:
	for a in OS.get_cmdline_user_args() + OS.get_cmdline_args():
		if a == "--autoplay":
			autoplay = true
		elif a == "--fps":
			show_fps = true
		elif a.begins_with("--scenario="):
			scenario = a.get_slice("=", 1)
		elif a.begins_with("--round="):
			start_round = maxi(1, int(a.get_slice("=", 1)))


func _setup_input() -> void:
	var keys := {
		"left": [KEY_LEFT, KEY_A], "right": [KEY_RIGHT, KEY_D], "up": [KEY_UP, KEY_W], "down": [KEY_DOWN, KEY_S],
		"push": [KEY_SPACE, KEY_X, KEY_Z, KEY_ENTER], "pause": [KEY_ESCAPE, KEY_P],
		"mute": [KEY_M], "restart": [KEY_R], "quit": [KEY_Q],
	}
	var pads := {
		"left": JOY_BUTTON_DPAD_LEFT, "right": JOY_BUTTON_DPAD_RIGHT, "up": JOY_BUTTON_DPAD_UP,
		"down": JOY_BUTTON_DPAD_DOWN, "push": JOY_BUTTON_A, "pause": JOY_BUTTON_START,
	}
	for act in keys:
		if not InputMap.has_action(act):
			InputMap.add_action(act, 0.4)
		for k in keys[act]:
			var ev := InputEventKey.new()
			ev.physical_keycode = k
			InputMap.action_add_event(act, ev)
		if pads.has(act):
			var jb := InputEventJoypadButton.new()
			jb.button_index = pads[act]
			InputMap.action_add_event(act, jb)
	var axes := {"left": [JOY_AXIS_LEFT_X, -1.0], "right": [JOY_AXIS_LEFT_X, 1.0], "up": [JOY_AXIS_LEFT_Y, -1.0], "down": [JOY_AXIS_LEFT_Y, 1.0]}
	for act in axes:
		var jm := InputEventJoypadMotion.new()
		jm.axis = axes[act][0]
		jm.axis_value = axes[act][1]
		InputMap.action_add_event(act, jm)


func _build() -> void:
	var env := WorldEnvironment.new()
	var e := Environment.new()
	e.background_mode = Environment.BG_CANVAS
	e.glow_enabled = true
	e.glow_intensity = 0.9
	e.glow_strength = 1.0
	e.glow_bloom = 0.0
	e.glow_hdr_threshold = 1.0
	e.glow_hdr_scale = 2.0
	e.glow_blend_mode = Environment.GLOW_BLEND_MODE_ADDITIVE
	e.set_glow_level(0, 0.0)
	e.set_glow_level(1, 1.0)
	e.set_glow_level(2, 0.8)
	e.set_glow_level(3, 0.5)
	e.set_glow_level(4, 0.3)
	env.environment = e
	add_child(env)

	camera = Camera2D.new()
	camera.position = K.VIEW * 0.5
	add_child(camera)
	camera.make_current()

	water = ColorRect.new()
	water.position = Vector2(-80, -80)
	water.size = K.VIEW + Vector2(160, 160)
	var wm := ShaderMaterial.new()
	wm.shader = preload("res://shaders/water.gdshader")
	wm.set_shader_parameter("origin", water.position)
	wm.set_shader_parameter("field", Rect2(K.FIELD_POS, K.FIELD_SIZE))
	water.material = wm
	water.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(water)

	decor = DecorScript.new()
	add_child(decor)

	var bbc := BackBufferCopy.new()
	bbc.copy_mode = BackBufferCopy.COPY_MODE_VIEWPORT
	add_child(bbc)

	game = GameScript.new()
	game.main = self
	add_child(game)

	var bbc2 := BackBufferCopy.new()
	bbc2.copy_mode = BackBufferCopy.COPY_MODE_VIEWPORT
	add_child(bbc2)
	shock_layer = Node2D.new()
	add_child(shock_layer)
	shock_mat_src = preload("res://shaders/shockwave.gdshader")

	godrays = ColorRect.new()
	godrays.position = Vector2(-80, -80)
	godrays.size = K.VIEW + Vector2(160, 160)
	var gm := ShaderMaterial.new()
	gm.shader = preload("res://shaders/godrays.gdshader")
	gm.set_shader_parameter("origin", godrays.position)
	godrays.material = gm
	godrays.mouse_filter = Control.MOUSE_FILTER_IGNORE
	add_child(godrays)

	var vl := CanvasLayer.new()
	vl.layer = 5
	add_child(vl)
	vignette = ColorRect.new()
	vignette.size = K.VIEW
	var vm := ShaderMaterial.new()
	vm.shader = preload("res://shaders/vignette.gdshader")
	vignette.material = vm
	vignette.mouse_filter = Control.MOUSE_FILTER_IGNORE
	vl.add_child(vignette)

	var hl := CanvasLayer.new()
	hl.layer = 10
	add_child(hl)
	hud = HudScript.new()
	hud.main = self
	hl.add_child(hud)


# ------------------------------------------------------------------ modes

func _enter_title() -> void:
	mode = TITLE
	hud.overlay_t = 0.0
	Sfx.muted_sfx = true
	game.demo = true
	game.new_game(1)
	attract_t = 0.0
	Sfx.play_music("music_title")


func _start_game() -> void:
	mode = PLAYING
	new_best = false
	Sfx.muted_sfx = false
	game.demo = autoplay
	hud.banners.clear()
	Sfx.play("select", 0.0)
	game.new_game(start_round)
	if scenario != "":
		game.setup_scenario(scenario)
	Sfx.play_music("music_main")


func _process(delta: float) -> void:
	var dt := minf(delta, 0.1)
	_handle_meta_input()
	var inp := _gather_input()

	if mode != PAUSED:
		if hit_t > 0.0:
			hit_t -= dt
			game.animate(dt * 0.15)
		else:
			var steps := clampi(ceili(dt / STEP - 0.001), 1, 4)
			var sub := dt / steps
			for i in steps:
				game.step(sub, inp)
				if i == 0:
					inp = {"dir": inp["dir"], "pressed": Vector2i.ZERO, "action": false}
			game.animate(dt)
		if mode == TITLE:
			attract_t += dt
			if game.state == game.OVER and game.state_t > 2.0 or attract_t > 90.0:
				game.new_game(1)
				attract_t = 0.0
	decor.animate(dt)
	hud.animate(dt)
	_ambient(dt)
	_camera(dt)
	var hurry: float = 1.0 if game.hurry and mode != TITLE else 0.0
	(water.material as ShaderMaterial).set_shader_parameter("hurry", hurry)
	flash_col.a = maxf(0.0, flash_col.a - dt * 1.6)
	if show_fps:
		fps_t += delta
		if fps_t >= 2.0:
			fps_t = 0.0
			print("fps %d  bubbles %d  particles %d" % [Engine.get_frames_per_second(), game.bubbles.size(), game.fx.parts.size() + game.fx_low.parts.size()])
	(vignette.material as ShaderMaterial).set_shader_parameter("flash", flash_col)


func _handle_meta_input() -> void:
	if Input.is_action_just_pressed("mute"):
		Sfx.toggle_mute()
	match mode:
		TITLE:
			if Input.is_action_just_pressed("push"):
				_start_game()
		PLAYING:
			if Input.is_action_just_pressed("pause"):
				mode = PAUSED
				Sfx.play("select", -4.0)
				Sfx.music.stream_paused = true
		PAUSED:
			if Input.is_action_just_pressed("pause") or Input.is_action_just_pressed("push"):
				mode = PLAYING
				Sfx.music.stream_paused = false
			elif Input.is_action_just_pressed("restart"):
				Sfx.music.stream_paused = false
				_start_game()
			elif Input.is_action_just_pressed("quit"):
				Sfx.music.stream_paused = false
				_enter_title()
		GAMEOVER:
			if hud.overlay_t > 1.2 and Input.is_action_just_pressed("push"):
				_enter_title()


func _gather_input() -> Dictionary:
	if mode == TITLE or (autoplay and mode == PLAYING):
		return bot.get_input(minf(get_process_delta_time(), 0.1))
	var pressed := Vector2i.ZERO
	for act in ACTIONS:
		var d: Vector2i = ACTIONS[act]
		if Input.is_action_just_pressed(act):
			dir_stack.erase(d)
			dir_stack.append(d)
			pressed = d
		elif not Input.is_action_pressed(act):
			dir_stack.erase(d)
	var held: Vector2i = dir_stack.back() if not dir_stack.is_empty() else Vector2i.ZERO
	var action := mode == PLAYING and Input.is_action_just_pressed("push")
	if mode != PLAYING:
		return {"dir": Vector2i.ZERO, "pressed": Vector2i.ZERO, "action": false}
	return {"dir": held, "pressed": pressed, "action": action}


func _ambient(dt: float) -> void:
	ambient_t -= dt
	if ambient_t <= 0.0:
		ambient_t = 0.12
		game.fx_low.ambient(Rect2(Vector2(0, 0), K.FIELD_SIZE))


func _camera(dt: float) -> void:
	trauma = maxf(0.0, trauma - dt * 1.8)
	var s := trauma * trauma
	var t := Time.get_ticks_msec() / 1000.0
	camera.offset = Vector2(sin(t * 47.0) + sin(t * 31.0) * 0.5, cos(t * 41.0) + cos(t * 23.0) * 0.5) * 9.0 * s
	camera.rotation = sin(t * 37.0) * 0.012 * s
	zoom_kick = maxf(0.0, zoom_kick - dt * 3.0)
	camera.zoom = Vector2.ONE * (1.0 + zoom_kick * 0.025)


# -------------------------------------------------------- feedback hooks

func shake(amount: float) -> void:
	if mode == TITLE:
		amount *= 0.4
	trauma = minf(1.0, trauma + amount * 0.6)
	zoom_kick = maxf(zoom_kick, amount * 0.6)


func hitstop(t: float) -> void:
	hit_t = maxf(hit_t, t)


func flash(col: Color) -> void:
	flash_col = col


func shockwave(local_pos: Vector2, radius: float) -> void:
	var n := Node2D.new()
	var mat := ShaderMaterial.new()
	mat.shader = shock_mat_src
	n.material = mat
	n.position = local_pos + K.FIELD_POS
	var r := radius
	n.draw.connect(func(): n.draw_texture_rect(DU.white_tex(), Rect2(-r, -r, r * 2.0, r * 2.0), false))
	shock_layer.add_child(n)
	var tw := create_tween()
	tw.tween_method(func(v: float): mat.set_shader_parameter("progress", v), 0.0, 1.0, 0.5).set_ease(Tween.EASE_OUT).set_trans(Tween.TRANS_CUBIC)
	tw.tween_callback(n.queue_free)


func banner(title: String, sub: String = "", col: Color = Color.WHITE, dur: float = 1.6) -> void:
	if mode == TITLE:
		return
	hud.banner(title, sub, col, dur)


func on_round_intro(n: int, round_name: String) -> void:
	if mode == TITLE:
		return
	banner("ROUND %d" % n, round_name, Color(0.7, 0.95, 1.0), 2.1)
	Sfx.play("round_start", -2.0)
	Sfx.set_music_pitch(1.0)


func on_round_go() -> void:
	banner("GO!", "", Color(1.0, 0.85, 0.4), 0.8)
	Sfx.play("go", -2.0)


func on_round_clear() -> void:
	banner("ROUND CLEAR!", "time bonus x%d" % game.mult, Color(0.6, 1.0, 0.7), 2.6)
	Sfx.play("round_clear", 0.0)
	game.fx.confetti(game.player.position, 60)
	shake(0.3)


func on_respawn() -> void:
	banner("READY!", "", Color(1.0, 0.9, 0.5), 1.0)


func on_game_over() -> void:
	if mode == TITLE:
		return
	Sfx.play("game_over", 0.0)
	Sfx.stop_music()
	if game.score > hi_score:
		hi_score = game.score
		new_best = true
		_save()
	mode = GAMEOVER
	hud.overlay_t = 0.0


func on_score_changed() -> void:
	hud.bump_score()


func on_mult_changed() -> void:
	hud.bump_mult()


func on_lives_changed() -> void:
	hud.bump_lives()


func on_extra_changed(i: int) -> void:
	hud.bump_extra(i)


func on_enemies_changed() -> void:
	pass


func _notification(what: int) -> void:
	if what == NOTIFICATION_APPLICATION_FOCUS_OUT and mode == PLAYING and not autoplay:
		mode = PAUSED
		Sfx.music.stream_paused = true


# ------------------------------------------------------------------- save

func _load() -> void:
	var cf := ConfigFile.new()
	if cf.load(SAVE_PATH) == OK:
		hi_score = int(cf.get_value("scores", "hi", 0))


func _save() -> void:
	var cf := ConfigFile.new()
	cf.set_value("scores", "hi", hi_score)
	cf.save(SAVE_PATH)
