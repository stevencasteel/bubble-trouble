extends Node2D
## The playfield and the single owner of gameplay state: the grid, bubbles,
## characters, scoring and round flow. Main feeds it input and time.

const K = preload("res://scripts/k.gd")
const DU = preload("res://scripts/draw_util.gd")
const Levels = preload("res://scripts/levels.gd")
const BubbleScript = preload("res://scripts/bubble.gd")
const ClawdScript = preload("res://scripts/clawd.gd")
const EnemyScript = preload("res://scripts/enemy.gd")
const ProjectileScript = preload("res://scripts/projectile.gd")
const AirScript = preload("res://scripts/air_bubble.gd")
const FxScript = preload("res://scripts/fx.gd")
const LayerScript = preload("res://scripts/field_layers.gd")

enum { IDLE, INTRO, PLAY, DYING, CLEAR, OVER }

const UNREACHABLE := 9999
const START := Vector2i(7, 5)

var main
var state := IDLE
var state_t := 0.0
var round_no := 1
var cfg: Dictionary = {}
var speed_mult := 1.0

var grid: Array = []
var reserve: Array = []
var bubbles: Array = []
var enemies: Array = []
var projectiles: Array = []
var airs: Array = []
var pending_eggs: Array = []
var hatch_waits: Array = []
var player

var field := PackedInt32Array()
var field_t := 0.0
var bonus := 0.0
var hurry := false
var beep_t := 0.0
var score := 0
var lives := K.START_LIVES
var mult := 1
var extra := [false, false, false, false, false]
var jewels_done := false
var air_t := 12.0
var wall_cd := 0.0
var fuse_snd_t := 0.0
var trail_t := 0.0
var round_time := 0.0
var clear_popped := false
var tally_left := 0.0
var tally_t := 0.0
var demo := false
var dead_clock := -1.0

# Layers.
var fx_low
var fx
var entities: Node2D
var under
var over
var popups


func _ready() -> void:
	position = K.FIELD_POS
	grid.resize(K.W * K.H)
	reserve.resize(K.W * K.H)
	under = LayerScript.new()
	under.game = self
	under.mode = 0
	add_child(under)
	fx_low = FxScript.new()
	add_child(fx_low)
	entities = Node2D.new()
	entities.y_sort_enabled = true
	add_child(entities)
	over = LayerScript.new()
	over.game = self
	over.mode = 1
	add_child(over)
	fx = FxScript.new()
	add_child(fx)


# ------------------------------------------------------------------ helpers

func idx(c: Vector2i) -> int:
	return c.y * K.W + c.x


func bubble_at(c: Vector2i):
	if not K.in_bounds(c):
		return null
	return grid[idx(c)]


func moving_at(c: Vector2i):
	if not K.in_bounds(c):
		return null
	return reserve[idx(c)]


func can_walk(c: Vector2i) -> bool:
	return K.in_bounds(c) and grid[idx(c)] == null


func _blocked_for(c: Vector2i, b) -> bool:
	if not K.in_bounds(c):
		return true
	if grid[idx(c)] != null:
		return true
	var r = reserve[idx(c)]
	return r != null and r != b


func _reserve(c: Vector2i, b) -> void:
	if K.in_bounds(c):
		reserve[idx(c)] = b


func _unreserve(c: Vector2i, b) -> void:
	if K.in_bounds(c) and reserve[idx(c)] == b:
		reserve[idx(c)] = null


func player_cell() -> Vector2i:
	return player.here() if player != null else START


func player_distance(c: Vector2i) -> int:
	return field[idx(c)] if field.size() > 0 else UNREACHABLE


func field_at(c: Vector2i) -> int:
	if field.is_empty():
		return UNREACHABLE
	return field[idx(c)]


func can_push(b, d: Vector2i) -> bool:
	if b == null or b.moving or b.dead or b.is_solid_jewel():
		return false
	return not _blocked_for(b.cell + d, b)


func enemy_may_pop(b) -> bool:
	return b.kind != K.B.JEWEL and b.kind != K.B.EGG and not b.moving


func enemy_may_push(b) -> bool:
	return b.kind != K.B.JEWEL and b.kind != K.B.EGG and not b.moving


func lane_cells(from: Vector2i, d: Vector2i) -> Array:
	var out: Array = []
	var c := from + d
	while K.in_bounds(c) and grid[idx(c)] == null:
		out.append(c)
		c += d
	return out


func lane_threatens_player(b, d: Vector2i) -> bool:
	if player == null or not player.is_alive():
		return false
	var pc: Vector2i = player.here()
	var lane := lane_cells(b.cell, d)
	if lane.size() < 1:
		return false
	return pc in lane or (player.moving and player.to_cell in lane)


func lane_danger(c: Vector2i, horizon: int) -> bool:
	for b in bubbles:
		if not b.moving or b.dead:
			continue
		if b.cell == c or b.cell + b.dir == c:
			return true
		if b.dir.x != 0 and b.cell.y == c.y:
			var dx: int = c.x - b.cell.x
			if signi(dx) == b.dir.x and absi(dx) <= horizon:
				return true
		elif b.dir.y != 0 and b.cell.x == c.x:
			var dy: int = c.y - b.cell.y
			if signi(dy) == b.dir.y and absi(dy) <= horizon:
				return true
	return false


func clear_line_to_player(from: Vector2i, max_d: int) -> Vector2i:
	if player == null or player.state != player.ALIVE or player.invuln > 0.0:
		return Vector2i.ZERO
	var pc: Vector2i = player.here()
	var d := Vector2i.ZERO
	if pc.y == from.y and pc.x != from.x:
		d = Vector2i(signi(pc.x - from.x), 0)
	elif pc.x == from.x and pc.y != from.y:
		d = Vector2i(0, signi(pc.y - from.y))
	else:
		return Vector2i.ZERO
	if K.manhattan(pc, from) > max_d:
		return Vector2i.ZERO
	var c := from + d
	while c != pc:
		if grid[idx(c)] != null:
			return Vector2i.ZERO
		c += d
	return d


func _cost(c: Vector2i) -> int:
	var b = grid[idx(c)]
	if b == null:
		return 1
	if b.kind == K.B.JEWEL or b.kind == K.B.EGG:
		return -1
	return 3


func compute_field() -> void:
	var n := K.W * K.H
	field.resize(n)
	field.fill(UNREACHABLE)
	var done := PackedByteArray()
	done.resize(n)
	field[idx(player_cell())] = 0
	for _iter in n:
		var best := -1
		var bd := UNREACHABLE
		for i in n:
			if done[i] == 0 and field[i] < bd:
				bd = field[i]
				best = i
		if best < 0:
			break
		done[best] = 1
		var c := Vector2i(best % K.W, floori(float(best) / K.W))
		for d in K.DIRS:
			var nc: Vector2i = c + d
			if not K.in_bounds(nc):
				continue
			var cost := _cost(nc)
			if cost < 0:
				continue
			var ni := idx(nc)
			if bd + cost < field[ni]:
				field[ni] = bd + cost


func alive_enemies() -> Array:
	var out: Array = []
	for e in enemies:
		if not e.is_gone():
			out.append(e)
	return out


func hatching_count() -> int:
	var n := 0
	for b in bubbles:
		if b.kind == K.B.EGG and b.hatching:
			n += 1
	return n


func remaining_enemies() -> int:
	return alive_enemies().size() + pending_eggs.size() + hatching_count()


# ------------------------------------------------------------- round setup

func new_game(start_round: int = 1) -> void:
	score = 0
	lives = K.START_LIVES
	mult = 1
	extra = [false, false, false, false, false]
	start_round_n(start_round)


func _clear_entities() -> void:
	for b in bubbles:
		b.queue_free()
	for e in enemies:
		e.queue_free()
	for p in projectiles:
		p.queue_free()
	for a in airs:
		a.queue_free()
	bubbles.clear()
	enemies.clear()
	projectiles.clear()
	airs.clear()
	pending_eggs.clear()
	hatch_waits.clear()
	grid.fill(null)
	reserve.fill(null)
	if player != null:
		player.queue_free()
		player = null


func start_round_n(n: int) -> void:
	_clear_entities()
	round_no = n
	cfg = Levels.get_round(n)
	speed_mult = cfg["speed_mult"]
	var rng := RandomNumberGenerator.new()
	rng.seed = cfg["seed"]
	var solid := _gen_maze(rng, cfg["braid"])
	for d in [Vector2i.ZERO, Vector2i(1, 0), Vector2i(-1, 0), Vector2i(0, 1), Vector2i(0, -1)]:
		solid[idx(START + d)] = 0

	var cells: Array = []
	for y in K.H:
		for x in K.W:
			if solid[idx(Vector2i(x, y))] == 1:
				cells.append(Vector2i(x, y))
	var kinds := {}
	_pick_specials(rng, cells, kinds, solid)

	for c in cells:
		var b = BubbleScript.new()
		var kind: int = kinds.get(c, [K.B.WHITE, 0])[0]
		b.setup(self, kind, c)
		if kind == K.B.EGG:
			b.egg_type = kinds[c][1]
			b.reveal = 2.2
		b.spawn_t = 0.0
		b.spawn_delay = 0.15 + (Vector2(c) - Vector2(START)).length() * 0.045
		entities.add_child(b)
		bubbles.append(b)
		grid[idx(c)] = b
	# Hatch order follows the round's egg list.
	var eggs_by_order: Array = []
	for c in cells:
		if kinds.has(c) and kinds[c][0] == K.B.EGG:
			eggs_by_order.append([kinds[c][2], grid[idx(c)]])
	eggs_by_order.sort_custom(func(a, b): return a[0] < b[0])
	for e in eggs_by_order:
		pending_eggs.append(e[1])

	player = ClawdScript.new()
	player.game = self
	entities.add_child(player)
	player.reset_for_life(START)
	player.invuln = 0.0

	bonus = cfg["bonus"]
	hurry = false
	jewels_done = false
	air_t = randf_range(10.0, 16.0)
	round_time = 0.0
	clear_popped = false
	dead_clock = -1.0
	var active: int = mini(cfg["active"], pending_eggs.size())
	for i in active:
		hatch_waits.append(1.6 + i * 1.4)
	field_t = 0.0
	compute_field()
	fx.clear_all()
	fx_low.clear_all()
	state = INTRO
	state_t = 0.0
	if main != null:
		main.on_round_intro(round_no, cfg["name"])


func _gen_maze(rng: RandomNumberGenerator, braid: float) -> PackedByteArray:
	# Pengo-style: carve a perfect maze between nodes on even coordinates,
	# then knock out a share of the remaining walls to make loops.
	var solid := PackedByteArray()
	solid.resize(K.W * K.H)
	solid.fill(1)
	var nw := floori((K.W + 1) * 0.5)
	var nh := floori((K.H + 1) * 0.5)
	var visited := {}
	var start := Vector2i(rng.randi_range(0, nw - 1), rng.randi_range(0, nh - 1))
	var stack: Array = [start]
	visited[start] = true
	solid[idx(start * 2)] = 0
	while not stack.is_empty():
		var cur: Vector2i = stack.back()
		var nbrs: Array = []
		for d in K.DIRS:
			var nx: Vector2i = cur + d
			if nx.x >= 0 and nx.y >= 0 and nx.x < nw and nx.y < nh and not visited.has(nx):
				nbrs.append(nx)
		if nbrs.is_empty():
			stack.pop_back()
			continue
		var nxt: Vector2i = nbrs[rng.randi() % nbrs.size()]
		visited[nxt] = true
		solid[idx(cur * 2 + (nxt - cur))] = 0
		solid[idx(nxt * 2)] = 0
		stack.append(nxt)
	var walls: Array = []
	for y in K.H:
		for x in K.W:
			if solid[idx(Vector2i(x, y))] == 1 and (x % 2) + (y % 2) == 1:
				walls.append(Vector2i(x, y))
	_shuffle(rng, walls)
	for i in int(walls.size() * braid):
		solid[idx(walls[i])] = 0
	return solid


func _shuffle(rng: RandomNumberGenerator, arr: Array) -> void:
	for i in range(arr.size() - 1, 0, -1):
		var j := rng.randi_range(0, i)
		var tmp = arr[i]
		arr[i] = arr[j]
		arr[j] = tmp


func _launchable(c: Vector2i, solid: PackedByteArray) -> int:
	var n := 0
	for d in K.DIRS:
		var a: Vector2i = c - d
		var b: Vector2i = c + d
		if K.in_bounds(a) and K.in_bounds(b) and solid[idx(a)] == 0 and solid[idx(b)] == 0:
			n += 1
	return n


func _pick_specials(rng: RandomNumberGenerator, cells: Array, kinds: Dictionary, solid: PackedByteArray) -> void:
	var pool := cells.duplicate()
	_shuffle(rng, pool)
	var taken := {}
	# Eggs: far from Clawd and spread out.
	var eggs: Array = cfg["eggs"]
	var egg_cells: Array = []
	var far := pool.filter(func(c): return K.manhattan(c, START) >= 5)
	far.sort_custom(func(a, b): return K.manhattan(a, START) > K.manhattan(b, START))
	var tries := 0
	var min_gap := 4
	while egg_cells.size() < eggs.size() and min_gap >= 1:
		for c in far:
			if egg_cells.size() >= eggs.size():
				break
			if taken.has(c):
				continue
			var ok := true
			for e in egg_cells:
				if K.manhattan(c, e) < min_gap:
					ok = false
					break
			if ok and rng.randf() < 0.6:
				egg_cells.append(c)
				taken[c] = true
		tries += 1
		if tries % 3 == 0:
			min_gap -= 1
	for i in egg_cells.size():
		kinds[egg_cells[i]] = [K.B.EGG, eggs[i], i]
	# Jewels: off the border, spread apart.
	var jew: Array = []
	for c in pool:
		if jew.size() >= cfg["jewels"]:
			break
		if taken.has(c) or c.x == 0 or c.y == 0 or c.x == K.W - 1 or c.y == K.H - 1:
			continue
		if K.cheb(c, START) <= 1:
			continue
		var ok := true
		for j in jew:
			if K.manhattan(c, j) < 4:
				ok = false
		if ok:
			jew.append(c)
			taken[c] = true
			kinds[c] = [K.B.JEWEL, 0, 0]
	# Bouncers and dynamite prefer cells that can actually be launched.
	var good := pool.filter(func(c): return not taken.has(c) and _launchable(c, solid) > 0 and K.cheb(c, START) >= 2)
	var rest := pool.filter(func(c): return not taken.has(c) and K.cheb(c, START) >= 2)
	var order := [[K.B.BIGDYN, cfg["bigdyn"]], [K.B.DYN, cfg["dyn"]], [K.B.PURPLE, cfg["purple"]], [K.B.BLUE, cfg["blue"]]]
	for o in order:
		for _i in o[1]:
			var src: Array = good if not good.is_empty() else rest
			while not src.is_empty() and taken.has(src[0]):
				src.pop_front()
			if src.is_empty():
				break
			var c: Vector2i = src.pop_front()
			taken[c] = true
			kinds[c] = [o[0], 0, 0]


# --------------------------------------------------------------- main step

func step(dt: float, inp: Dictionary) -> void:
	state_t += dt
	match state:
		INTRO:
			if state_t >= 2.3:
				state = PLAY
				state_t = 0.0
				main.on_round_go()
		PLAY:
			_play_step(dt, inp)
		DYING:
			_dying_step(dt)
		CLEAR:
			_clear_step(dt)
		OVER:
			_update_bubbles(dt)


func _play_step(dt: float, inp: Dictionary) -> void:
	round_time += dt
	wall_cd = maxf(0.0, wall_cd - dt)
	if bonus > 0.0:
		bonus = maxf(0.0, bonus - K.BONUS_DRAIN * dt)
		if bonus < 1000.0:
			beep_t -= dt
			if beep_t <= 0.0:
				beep_t = 1.0
				Sfx.play("beep", -8.0)
		if bonus <= 0.0:
			_start_hurry()
	air_t -= dt
	if air_t <= 0.0:
		air_t = randf_range(14.0, 22.0)
		if airs.is_empty():
			_spawn_air()
	_update_hatching(dt)
	field_t -= dt
	if field_t <= 0.0:
		field_t = 0.2
		compute_field()
	player.tick(dt, inp)
	for e in enemies.duplicate():
		e.tick(dt)
	_update_bubbles(dt)
	_update_projectiles(dt)
	_update_airs(dt)
	_check_crushes()
	_check_touch()
	_check_clear()


func _dying_step(dt: float) -> void:
	_update_bubbles(dt)
	_update_projectiles(dt)
	_update_airs(dt)
	_check_crushes()
	if dead_clock >= 0.0:
		dead_clock += dt
		if dead_clock >= 1.7:
			dead_clock = -1.0
			lives -= 1
			main.on_lives_changed()
			if lives <= 0:
				state = OVER
				state_t = 0.0
				player.state = player.GONE
				main.on_game_over()
			else:
				_respawn()


func _respawn() -> void:
	for b in bubbles.duplicate():
		if b.moving:
			_stop(b, true)
	for p in projectiles:
		p.queue_free()
	projectiles.clear()
	# Clear Clawd's start cell and shoo every enemy far away.
	for d in [Vector2i.ZERO, Vector2i(1, 0), Vector2i(-1, 0), Vector2i(0, 1), Vector2i(0, -1)]:
		var b = bubble_at(START + d)
		if b != null and b.kind != K.B.EGG and b.kind != K.B.JEWEL:
			pop_bubble(b, false)
	player.reset_for_life(START)
	compute_field()
	var far_cells: Array = []
	for y in K.H:
		for x in K.W:
			var c := Vector2i(x, y)
			if grid[idx(c)] == null and reserve[idx(c)] == null and K.manhattan(c, START) >= 6:
				far_cells.append(c)
	for e in alive_enemies():
		if far_cells.is_empty():
			break
		far_cells.shuffle()
		var c: Vector2i = far_cells.pop_back()
		fx.pop(e.position, K.ENEMY_COLOR[e.kind])
		e.place(c)
		e.state = e.HATCH
		e.state_t = 0.0
		e.wander_t = 1.0
		fx.pop(e.position, K.ENEMY_COLOR[e.kind])
	state = PLAY
	state_t = 0.0
	main.on_respawn()


func _clear_step(dt: float) -> void:
	_update_bubbles(dt)
	if state_t > 0.7 and not clear_popped:
		clear_popped = true
		var origin: Vector2 = player.position
		for b in bubbles:
			b.spawn_delay = 0.0
			b.set_meta("pop_at", 0.7 + (b.position - origin).length() / 900.0)
		tally_left = bonus
		tally_t = 0.0
	if clear_popped:
		for b in bubbles.duplicate():
			if b.has_meta("pop_at") and state_t >= b.get_meta("pop_at"):
				_remove_bubble(b)
				fx.pop(b.position, K.BUBBLE_TINT[b.kind])
				if randf() < 0.35:
					Sfx.play("pop", -10.0, randf_range(0.9, 1.4))
		if state_t > 1.4 and tally_left > 0.0:
			var chunk := minf(tally_left, maxf(40.0, bonus * dt * 0.9))
			tally_left -= chunk
			score += int(round(chunk)) * mult
			tally_t -= dt
			if tally_t <= 0.0:
				tally_t = 0.05
				Sfx.play("tick", -6.0, 1.0 + (1.0 - tally_left / maxf(bonus, 1.0)) * 0.6)
			if tally_left <= 0.0:
				bonus = 0.0
				Sfx.play("coin", -2.0)
			main.on_score_changed()
	if state_t > 4.6:
		start_round_n(round_no + 1)


# ---------------------------------------------------------------- hatching

func _update_hatching(dt: float) -> void:
	for i in range(hatch_waits.size() - 1, -1, -1):
		hatch_waits[i] -= dt
		if hatch_waits[i] <= 0.0:
			hatch_waits.remove_at(i)
			_begin_hatch()
	# Safety net: keep the active cap filled.
	if not hurry and not pending_eggs.is_empty() and hatch_waits.is_empty():
		if alive_enemies().size() + hatching_count() < cfg["active"]:
			hatch_waits.append(1.0)


func _begin_hatch() -> void:
	if hurry or pending_eggs.is_empty():
		return
	var best = null
	var bd := -1
	for b in pending_eggs:
		if b.moving:
			continue
		var d := K.manhattan(b.cell, player_cell())
		if d > bd:
			bd = d
			best = b
	if best == null:
		hatch_waits.append(0.4)
		return
	pending_eggs.erase(best)
	best.hatching = true
	best.hatch_t = K.HATCH_SHAKE
	Sfx.play("hatch_warn", -6.0)


func _hatch(b) -> void:
	var c: Vector2i = b.cell
	var kind: int = b.egg_type
	_remove_bubble(b)
	fx.hatch(K.center(c), K.ENEMY_COLOR[kind])
	Sfx.play("hatch", -2.0)
	_spawn_enemy(kind, c)


func _spawn_enemy(kind: int, c: Vector2i):
	var e = EnemyScript.new()
	e.setup(self, kind, c)
	entities.add_child(e)
	enemies.append(e)
	if hurry:
		e.wander_t = 0.0
	main.on_enemies_changed()
	return e


func on_enemy_dead(_e) -> void:
	if not hurry and not pending_eggs.is_empty():
		if alive_enemies().size() + hatching_count() + hatch_waits.size() < cfg["active"]:
			hatch_waits.append(1.0)
	main.on_enemies_changed()


func _start_hurry() -> void:
	hurry = true
	main.banner("HURRY UP!", "no more eggs will hatch", K.DANGER)
	Sfx.play("hurry", 0.0)
	Sfx.set_music_pitch(1.12)
	main.shake(0.5)
	for b in pending_eggs.duplicate():
		pending_eggs.erase(b)
		_remove_bubble(b)
		fx.pop(b.position, Color(1, 0.9, 0.8))
	for b in bubbles:
		if b.kind == K.B.JEWEL:
			b.kind = K.B.WHITE
			b.joined = false
			b.refresh_look()
			fx.sparkle(b.position, Color(1.2, 1.4, 1.3), 4)
	main.on_enemies_changed()


# ----------------------------------------------------------------- actions

func player_action() -> void:
	var d: Vector2i = player.facing
	var c: Vector2i = player.cell + d
	player.do_push_anim(d)
	if not K.in_bounds(c):
		_wall_thump(d)
		return
	var b = bubble_at(c)
	if b == null:
		Sfx.play("whiff", -10.0, randf_range(0.9, 1.1))
		return
	push_or_pop(b, d, player)


func push_or_pop(b, d: Vector2i, who) -> void:
	if b == null or b.moving or b.dead:
		return
	var by_player: bool = who == player
	if b.is_solid_jewel():
		b.wobble(Vector2(d), 0.6)
		Sfx.play("clunk", -4.0)
		return
	if not _blocked_for(b.cell + d, b):
		_launch(b, d, who)
		return
	match b.kind:
		K.B.JEWEL:
			b.wobble(Vector2(d), 0.6)
			Sfx.play("clunk", -4.0)
		K.B.DYN, K.B.BIGDYN:
			if b.fuse < 0.0:
				_light_fuse(b)
			else:
				b.wobble(Vector2(d), 0.5)
		K.B.EGG:
			if by_player:
				_kill_egg(b, true)
			else:
				b.wobble(Vector2(d), 0.4)
		_:
			pop_bubble(b, by_player)


func enemy_pop(b, e) -> void:
	if b == null or b.dead or b.moving:
		return
	if b.is_dynamite():
		if b.fuse < 0.0:
			_light_fuse(b)
		return
	if not enemy_may_pop(b):
		return
	pop_bubble(b, false)
	e.flash = 0.4


func _launch(b, d: Vector2i, who) -> void:
	grid[idx(b.cell)] = null
	b.moving = true
	b.dir = d
	b.t = 0.0
	b.pusher = who
	b.by_player = who == player
	b.kills = 0
	_reserve(b.cell, b)
	_reserve(b.cell + d, b)
	b.wobble(Vector2(d), 1.2)
	fx.push_puff(b.position, Vector2(d))
	Sfx.play("push", -2.0 if b.by_player else -7.0, randf_range(0.95, 1.08))
	main.shake(0.12 if b.by_player else 0.06)
	field_t = 0.0


func pop_bubble(b, by_player: bool) -> void:
	if b == null or b.dead:
		return
	var pos: Vector2 = b.position
	var tint: Color = K.BUBBLE_TINT[b.kind]
	_remove_bubble(b)
	fx.pop(pos, Color(tint.r, tint.g, tint.b))
	Sfx.play("pop", -3.0, randf_range(0.9, 1.2))
	if by_player:
		award(10, pos, 0, true)
	field_t = 0.0


func _remove_bubble(b) -> void:
	if b.dead:
		return
	b.dead = true
	if K.in_bounds(b.cell) and grid[idx(b.cell)] == b:
		grid[idx(b.cell)] = null
	for i in reserve.size():
		if reserve[i] == b:
			reserve[i] = null
	_release(b)
	bubbles.erase(b)
	pending_eggs.erase(b)
	b.queue_free()
	field_t = 0.0


func _kill_egg(b, by_player: bool) -> void:
	var pos: Vector2 = b.position
	var kind: int = b.egg_type
	_remove_bubble(b)
	fx.hatch(pos, K.ENEMY_COLOR[kind])
	fx.squish(pos, K.ENEMY_COLOR[kind], Vector2.ZERO, 1)
	fx_low.splat_decal(pos, K.ENEMY_COLOR[kind], 20.0)
	Sfx.play("egg", -1.0)
	if by_player:
		award(500, pos, 1)
	main.hitstop(0.05)
	main.shake(0.3)
	on_enemy_dead(null)
	_check_clear()


func _light_fuse(b) -> void:
	b.fuse = K.FUSE_TIME
	b.pulse(1.0)
	Sfx.play("fuse_light", -2.0)


func _wall_thump(d: Vector2i) -> void:
	if wall_cd > 0.0:
		return
	wall_cd = 0.6
	over.thump(d, player.position)
	Sfx.play("wall", 0.0)
	main.shake(0.35)
	for e in alive_enemies():
		if not e.is_lethal():
			continue
		var c: Vector2i = e.here()
		var on_wall := (d.x < 0 and c.x == 0) or (d.x > 0 and c.x == K.W - 1) or (d.y < 0 and c.y == 0) or (d.y > 0 and c.y == K.H - 1)
		if on_wall:
			e.stun(K.STUN_TIME)
			fx.sparkle(e.position + Vector2(0, -20), Color(1.8, 1.6, 0.6), 5)


func fire_trap(e, d: Vector2i) -> void:
	var p = ProjectileScript.new()
	p.setup(self, e.position + Vector2(d) * 22.0, d, e)
	entities.add_child(p)
	projectiles.append(p)
	Sfx.play("trap_fire", -3.0)


func on_trap_charge(_e) -> void:
	Sfx.play("trap_charge", -5.0)


func on_enemy_windup(e, push: bool) -> void:
	if push:
		Sfx.play("windup", -9.0 if e.kind != K.E.HAARRFISH else -12.0, 1.0 if e.kind != K.E.HAARRFISH else 1.5)
	elif e.kind == K.E.CHOMBERT:
		Sfx.play("nibble", -12.0)


func on_enemy_rest(_e) -> void:
	pass


func on_enemy_released(e) -> void:
	fx.pop(e.position, Color(0.8, 0.97, 1.0))
	Sfx.play("pop", -6.0, 0.8)


func on_player_freed() -> void:
	fx.pop(player.position, Color(0.8, 0.97, 1.0))
	Sfx.play("pop", -2.0, 0.85)


# ----------------------------------------------------------------- bubbles

func _update_bubbles(dt: float) -> void:
	fuse_snd_t -= dt
	trail_t -= dt
	var do_trail := trail_t <= 0.0
	if do_trail:
		trail_t = 0.03
	for b in bubbles.duplicate():
		if b.dead:
			continue
		if b.fuse >= 0.0:
			b.fuse -= dt
			if randf() < 0.5:
				fx.fuse_spark(b.position + Vector2(5, -18).rotated(-0.38))
			if fuse_snd_t <= 0.0:
				fuse_snd_t = 0.22
				Sfx.play("fuse", -12.0, randf_range(0.9, 1.2))
			if b.fuse <= 0.0:
				_explode(b)
				continue
		if b.hatching and not b.moving:
			b.hatch_t -= dt
			if b.hatch_t <= 0.0:
				_hatch(b)
				continue
		if b.moving:
			_move_bubble(b, dt)
			if do_trail and b.moving:
				fx.trail(b.position, Vector2(b.dir))
		for i in b.attached.size():
			var a = b.attached[i]
			a.position = b.position + Vector2(b.dir) * (K.CELL * 0.46 + i * 11.0)


func _move_bubble(b, dt: float) -> void:
	b.t += K.BUBBLE_SPEED * dt
	var guard := 0
	while b.moving and not b.dead and b.t >= 1.0 and guard < 4:
		guard += 1
		b.t -= 1.0
		_unreserve(b.cell, b)
		b.cell += b.dir
		_reserve(b.cell, b)
		var nxt: Vector2i = b.cell + b.dir
		if _blocked_for(nxt, b):
			_impact(b, nxt)
		else:
			_reserve(nxt, b)
	if b.dead:
		return
	if b.moving:
		b.position = K.center(b.cell) + Vector2(b.dir) * K.CELL * b.t
	else:
		b.position = K.center(b.cell)


func _impact(b, nxt: Vector2i) -> void:
	var d := Vector2(b.dir)
	var struck = bubble_at(nxt)
	if struck == null:
		struck = moving_at(nxt)
	if struck != null and struck != b:
		struck.wobble(d, 0.8)
	elif not K.in_bounds(nxt):
		over.thump(b.dir, b.position, 0.6)
	_release(b)
	if b.is_dynamite():
		b.position = K.center(b.cell)
		_explode(b)
		return
	if b.bounces > 0:
		b.bounces -= 1
		b.dir = -b.dir
		b.t = 0.0
		b.position = K.center(b.cell)
		b.wobble(d, 1.6)
		var tint: Color = K.BUBBLE_TINT[b.kind]
		fx.bounce_ring(b.position, d, Color(tint.r, tint.g, tint.b))
		fx.impact(b.position, d, 0.8)
		Sfx.play("boing", -2.0, 1.0 + (0.15 if b.kind == K.B.PURPLE else 0.0) + randf_range(-0.04, 0.04))
		main.shake(0.22)
		var n2: Vector2i = b.cell + b.dir
		if _blocked_for(n2, b):
			_stop(b)
		else:
			_reserve(n2, b)
		return
	_stop(b)


func _stop(b, quiet: bool = false) -> void:
	_release(b)
	var d := Vector2(b.dir)
	for i in reserve.size():
		if reserve[i] == b:
			reserve[i] = null
	b.moving = false
	b.t = 0.0
	grid[idx(b.cell)] = b
	b.position = K.center(b.cell)
	if not quiet:
		b.wobble(d, 1.4)
		fx.impact(b.position, d, 1.0)
		Sfx.play("stop", -3.0, randf_range(0.92, 1.05))
		main.shake(0.16)
	b.pusher = null
	b.kills = 0
	field_t = 0.0
	if b.kind == K.B.JEWEL:
		_check_jewels()


func _release(b) -> void:
	if b.attached.is_empty():
		return
	for a in b.attached:
		if a == player:
			_player_splat()
		else:
			fx.splat(a.position, K.ENEMY_COLOR[a.kind], Vector2(b.dir))
			fx_low.splat_decal(a.position, K.ENEMY_COLOR[a.kind])
			Sfx.play("splat", -3.0, randf_range(0.9, 1.1))
			a.state = a.DEAD
			enemies.erase(a)
			a.queue_free()
	b.attached.clear()
	main.shake(0.3)
	_check_clear()


func _explode(b) -> void:
	if b.dead:
		return
	var c: Vector2i = b.cell
	var r: int = b.blast_radius()
	var pos := K.center(c)
	_remove_bubble(b)
	fx.explosion(pos, r)
	fx_low.splat_decal(pos, Color(0.1, 0.16, 0.2), 26.0 + r * 16.0)
	main.shockwave(pos, K.CELL * (r + 1.2))
	main.shake(0.85 if r == 1 else 1.3)
	main.hitstop(0.06)
	main.flash(Color(1.0, 0.7, 0.4, 0.25) if r == 1 else Color(0.8, 0.5, 1.0, 0.3))
	Sfx.play("boom_big" if r >= 2 else "boom", 0.0)
	var chain := 0
	for e in enemies.duplicate():
		if e.is_gone():
			continue
		if _in_blast(e.position, c, r):
			chain += 1
			_kill_enemy(e, chain, true, Vector2.ZERO)
	if player.is_alive() and player.invuln <= 0.0 and player.invincible <= 0.0 and _in_blast(player.position, c, r):
		kill_player()
	for y in range(c.y - r, c.y + r + 1):
		for x in range(c.x - r, c.x + r + 1):
			var cc := Vector2i(x, y)
			if not K.in_bounds(cc):
				continue
			var o = bubble_at(cc)
			if o == null:
				o = moving_at(cc)
			if o == null or o == b or o.dead:
				continue
			if o.kind == K.B.JEWEL:
				o.wobble(Vector2(cc - c), 1.0)
			elif o.is_dynamite():
				if o.fuse < 0.0 or o.fuse > K.CHAIN_FUSE:
					o.fuse = K.CHAIN_FUSE
			elif o.kind == K.B.EGG:
				_kill_egg(o, true)
			else:
				pop_bubble(o, false)
	for a in airs.duplicate():
		if _in_blast(a.position, c, r):
			_collect_air(a)
	for p in projectiles.duplicate():
		if _in_blast(p.position, c, r):
			_pop_projectile(p)
	if chain >= 3:
		_bump_mult(chain - 2)
	field_t = 0.0


func _in_blast(pos: Vector2, c: Vector2i, r: int) -> bool:
	var f := pos / K.CELL - (Vector2(c) + Vector2(0.5, 0.5))
	return maxf(absf(f.x), absf(f.y)) <= float(r) + 0.45


# --------------------------------------------------------------- collisions

func _check_crushes() -> void:
	for b in bubbles:
		if not b.moving or b.dead:
			continue
		var dv := Vector2(b.dir)
		for e in enemies.duplicate():
			if not e.is_crushable() or e.state == e.SQUISHED:
				continue
			var rel: Vector2 = e.position - b.position
			if rel.length() < K.CRUSH_DIST and rel.dot(dv) > -12.0:
				_squish_enemy(e, b)
		if player != null and player.is_alive() and player.invuln <= 0.0 and player.invincible <= 0.0 and not _demo_immune():
			var relp: Vector2 = player.position - b.position
			if relp.length() < K.CRUSH_DIST and relp.dot(dv) > -12.0:
				_crush_player(b)
		for a in airs.duplicate():
			if (a.position - b.position).length() < K.CRUSH_DIST:
				_collect_air(a)
		for p in projectiles.duplicate():
			if (p.position - b.position).length() < K.CRUSH_DIST - 6.0:
				_pop_projectile(p)


func _squish_enemy(e, b) -> void:
	if e.moving:
		e.moving = false
	e.state = e.SQUISHED
	e.squash_dir = b.dir
	e.attached_to = b
	b.attached.append(e)
	b.kills += 1
	var k: int = b.kills
	var pts := 200 * int(pow(2.0, k - 1))
	var extra_pts := 0
	if mult >= 5 and k >= 3:
		extra_pts = 2000 if round_no <= 8 else 4000
	award(pts, e.position + Vector2(0, -18), k)
	if extra_pts > 0:
		score += extra_pts
		fx.popup(e.position + Vector2(0, -44), "+%d" % extra_pts, 24, K.GOLD * 1.3)
	if b.by_player and k >= 3:
		_bump_mult(1)
	fx.squish(e.position, K.ENEMY_COLOR[e.kind], Vector2(b.dir), k)
	Sfx.play("squish", -1.0, 1.0 + 0.14 * (k - 1))
	main.hitstop(0.035 + 0.012 * k)
	main.shake(0.35 + 0.1 * k)
	on_enemy_dead(e)


func _kill_enemy(e, chain: int, blast: bool, dir: Vector2) -> void:
	var pos: Vector2 = e.position
	var pts := 200 * int(pow(2.0, maxi(chain, 1) - 1))
	award(pts, pos + Vector2(0, -18), chain)
	fx.squish(pos, K.ENEMY_COLOR[e.kind], dir, chain)
	fx.splat(pos, K.ENEMY_COLOR[e.kind], dir)
	fx_low.splat_decal(pos, K.ENEMY_COLOR[e.kind])
	Sfx.play("splat" if blast else "squish", -2.0, 1.0 + 0.12 * (chain - 1))
	e.state = e.DEAD
	enemies.erase(e)
	e.queue_free()
	on_enemy_dead(e)
	_check_clear()


func _crush_player(b) -> void:
	if state != PLAY:
		return
	if main.show_fps:
		print("CRUSHED by bubble from %s dir %s pusher %s" % [b.cell, b.dir, b.pusher])
	player.state = player.CRUSHED
	player.squash_dir = b.dir
	player.attached_to = b
	b.attached.append(player)
	Sfx.play("crushed", 0.0)
	main.hitstop(0.12)
	main.shake(0.9)
	main.flash(Color(1.0, 0.3, 0.2, 0.35))
	state = DYING
	state_t = 0.0
	mult = 1
	main.on_mult_changed()


func _player_splat() -> void:
	fx.splat(player.position, K.CLAWD, Vector2.ZERO)
	fx_low.splat_decal(player.position, K.CLAWD)
	player.state = player.DYING
	player.death_t = 0.25
	dead_clock = 0.0


## The title-screen demo never dies, so the attract loop keeps showing play.
func _demo_immune() -> bool:
	return main != null and main.mode == main.TITLE


func kill_player() -> void:
	if not player.is_alive() or _demo_immune() or state != PLAY:
		return
	if main.show_fps:
		var near := []
		for e in alive_enemies():
			near.append([K.ENEMY_NAME[e.kind], e.here(), e.state, snappedf((e.position - player.position).length(), 0.1)])
		print("DEATH at %s t=%.1f moving=%s enemies=%s" % [player.here(), round_time, player.moving, near])
	player.state = player.DYING
	player.death_t = 0.0
	player.moving = false
	state = DYING
	state_t = 0.0
	dead_clock = 0.0
	mult = 1
	Sfx.play("death", 0.0)
	main.hitstop(0.14)
	main.shake(0.9)
	main.flash(Color(1.0, 0.3, 0.2, 0.35))
	fx.squish(player.position, K.CLAWD, Vector2.ZERO, 2)
	main.on_mult_changed()


func _check_touch() -> void:
	if player == null or not player.is_alive():
		return
	for e in enemies.duplicate():
		if e.is_gone():
			continue
		var d: float = (e.position - player.position).length()
		if d >= K.TOUCH_DIST:
			continue
		if e.state == e.CAPTURED or e.state == e.STUNNED:
			if player.state == player.ALIVE:
				_kill_enemy(e, 1, false, (e.position - player.position).normalized())
				fx.pop(e.position, Color(0.8, 0.97, 1.0))
			continue
		if not e.is_lethal():
			continue
		if player.invincible > 0.0:
			_kill_enemy(e, 1, false, (e.position - player.position).normalized())
			main.shake(0.4)
			continue
		if player.invuln > 0.0 or _demo_immune():
			continue
		kill_player()
		e.mouth = 1.0
		return


func _check_clear() -> void:
	if state != PLAY and state != DYING:
		return
	if remaining_enemies() > 0:
		return
	for e in enemies:
		if e.state == e.SQUISHED:
			return
	if state == DYING:
		return
	state = CLEAR
	state_t = 0.0
	player.moving = false
	for p in projectiles:
		p.queue_free()
	projectiles.clear()
	main.on_round_clear()


# -------------------------------------------------------------- projectiles

func _update_projectiles(dt: float) -> void:
	for p in projectiles.duplicate():
		p.tick(dt)
		var c := Vector2i(floori(p.position.x / K.CELL), floori(p.position.y / K.CELL))
		if not K.in_bounds(c) or grid[idx(c)] != null:
			_pop_projectile(p)
			continue
		if player.state == player.ALIVE and player.invuln <= 0.0 and player.invincible <= 0.0:
			if (player.position - p.position).length() < 28.0:
				_pop_projectile(p, false)
				_trap_player()
				continue
		for e in enemies:
			if e == p.shooter and p.age < 0.4:
				continue
			if not e.is_lethal() and e.state != e.WANDER:
				continue
			if (e.position - p.position).length() < 26.0:
				_pop_projectile(p, false)
				e.capture(K.ENEMY_TRAP_TIME)
				Sfx.play("capture", -4.0)
				fx.popup(e.position + Vector2(0, -30), "OOPS!", 18, Color(0.8, 0.95, 1.0))
				break


func _pop_projectile(p, effect: bool = true) -> void:
	if p.dead:
		return
	p.dead = true
	projectiles.erase(p)
	if effect:
		fx.pop(p.position, Color(0.8, 0.97, 1.0))
		Sfx.play("pop", -9.0, 1.4)
	p.queue_free()


func _trap_player() -> void:
	if player.moving:
		player.place(player.here())
	player.state = player.TRAPPED
	player.trapped = K.PLAYER_TRAP_TIME
	Sfx.play("trapped", 0.0)
	main.shake(0.3)
	main.banner("TRAPPED!", "mash the arrows to wriggle free", Color(0.7, 0.95, 1.0), 1.0)


# --------------------------------------------------------------- bonuses

func _spawn_air() -> void:
	var a = AirScript.new()
	var r := randf()
	var kind := AirScript.LETTER
	if r < 0.42:
		kind = AirScript.LETTER
	elif r < 0.56:
		kind = AirScript.CAPTURE
	elif r < 0.7:
		kind = AirScript.INVINCIBLE
	elif r < 0.82:
		kind = AirScript.BOUNCY
	else:
		kind = AirScript.POINTS
	var col := randi_range(1, K.W - 2)
	a.setup(self, kind, (col + 0.5) * K.CELL)
	if kind == AirScript.LETTER:
		var missing: Array = []
		for i in 5:
			if not extra[i]:
				missing.append(i)
		a.letter = missing.pick_random() if not missing.is_empty() else randi() % 5
	elif kind == AirScript.POINTS:
		a.value = [800, 800, 2000, 2000, 4000].pick_random()
	over.add_child(a)
	airs.append(a)
	Sfx.play("air", -8.0)


func _update_airs(dt: float) -> void:
	for a in airs.duplicate():
		a.tick(dt)
		if a.position.y < -40.0:
			airs.erase(a)
			a.queue_free()
			continue
		if player.is_alive() and (player.position - a.position).length() < K.PICKUP_DIST:
			_collect_air(a)


func _collect_air(a) -> void:
	if a.dead:
		return
	a.dead = true
	airs.erase(a)
	fx.pop(a.position, Color(1.0, 1.0, 0.8))
	fx.sparkle(a.position, Color(2.0, 1.8, 0.9), 10, 30.0)
	match a.kind:
		AirScript.LETTER:
			extra[a.letter] = true
			fx.popup(a.position, AirScript.LETTERS[a.letter], 34, AirScript.LETTER_COLORS[a.letter] * 1.2)
			Sfx.play("letter", -1.0)
			main.on_extra_changed(a.letter)
			if not extra.has(false):
				_extra_complete()
		AirScript.CAPTURE:
			capture_all(K.CAPTURE_TIME)
			main.banner("CAPTURE!", "touch a trapped fish to pop it", Color(0.7, 0.95, 1.0), 1.4)
		AirScript.INVINCIBLE:
			player.invincible = K.INVINCIBLE_TIME
			main.banner("INVINCIBLE!", "", K.GOLD, 1.2)
			Sfx.play("powerup", -1.0)
		AirScript.BOUNCY:
			var whites := bubbles.filter(func(b): return b.kind == K.B.WHITE and not b.moving and not b.dead)
			whites.shuffle()
			for i in mini(5, whites.size()):
				var b = whites[i]
				b.kind = K.B.PURPLE if i % 2 == 0 else K.B.BLUE
				b.bounces = 2 if b.kind == K.B.PURPLE else 1
				b.refresh_look()
				b.pulse(1.4)
				fx.sparkle(b.position, Color(1.4, 1.2, 2.0), 6)
			main.banner("BOUNCY BUBBLES!", "", Color(0.8, 0.6, 1.0), 1.2)
			Sfx.play("powerup", -1.0, 1.2)
		AirScript.POINTS:
			bonus += a.value
			fx.popup(a.position + Vector2(0, -20), "+%d BONUS" % a.value, 22, K.GOLD * 1.2)
			Sfx.play("coin", -1.0)
	a.queue_free()


func _extra_complete() -> void:
	extra = [false, false, false, false, false]
	lives += 1
	score += 10000
	capture_all(K.CAPTURE_TIME)
	main.banner("EXTRA!", "+1 life  ·  10,000 points", K.GOLD, 2.0)
	main.on_lives_changed()
	main.on_extra_changed(-1)
	main.on_score_changed()
	Sfx.play("extra_life", 0.0)
	fx.confetti(player.position, 50)


func capture_all(t: float) -> void:
	var any := false
	for e in alive_enemies():
		e.capture(t)
		any = true
	if any:
		Sfx.play("capture", -1.0)
		over.wave(player.position)


# ------------------------------------------------------------------ jewels

func _check_jewels() -> void:
	if hurry or jewels_done:
		return
	var js := bubbles.filter(func(b): return b.kind == K.B.JEWEL and not b.moving and not b.dead)
	if js.size() < 2:
		return
	for j in js:
		for d in K.DIRS:
			var o = bubble_at(j.cell + d)
			if o != null and o.kind == K.B.JEWEL and not o.moving:
				if not j.joined or not o.joined:
					if not j.joined:
						fx.sparkle(j.position, Color(1.2, 2.2, 1.6), 8)
					if not o.joined:
						fx.sparkle(o.position, Color(1.2, 2.2, 1.6), 8)
					j.joined = true
					o.joined = true
					Sfx.play("jewel", -1.0)
	# All jewels in one connected group?
	var seen := {js[0]: true}
	var queue: Array = [js[0]]
	while not queue.is_empty():
		var j = queue.pop_back()
		for d in K.DIRS:
			var o = bubble_at(j.cell + d)
			if o != null and o.kind == K.B.JEWEL and not seen.has(o):
				seen[o] = true
				queue.append(o)
	if seen.size() < js.size() or js.size() < int(cfg["jewels"]):
		return
	jewels_done = true
	var on_wall := false
	for j in js:
		if j.cell.x == 0 or j.cell.y == 0 or j.cell.x == K.W - 1 or j.cell.y == K.H - 1:
			on_wall = true
	var pts := 1000 if on_wall else 4000 + 1000 * mini(round_no, 6)
	var center := Vector2.ZERO
	for j in js:
		center += j.position
		fx.sparkle(j.position, Color(1.4, 2.4, 1.8), 14, 30.0)
	center /= js.size()
	award(pts, center + Vector2(0, -24), 4)
	main.banner("JEWEL BONUS!", ("%d points" % (pts * mult)) + ("  (on the wall)" if on_wall else ""), Color(0.5, 1.0, 0.75), 2.0)
	Sfx.play("jewel_bonus", 0.0)
	fx.confetti(center, 40)
	capture_all(K.CAPTURE_TIME)
	if remaining_enemies() <= 2:
		_surprise_starfish()


func _surprise_starfish() -> void:
	var best := Vector2i(-1, -1)
	var bd := -1
	for y in K.H:
		for x in K.W:
			var c := Vector2i(x, y)
			if grid[idx(c)] == null and reserve[idx(c)] == null:
				var d := K.manhattan(c, player_cell())
				if d > bd:
					bd = d
					best = c
	if best.x < 0:
		return
	var e = _spawn_enemy(K.E.HAARRFISH, best)
	fx.hatch(e.position, K.ENEMY_COLOR[K.E.HAARRFISH])
	main.banner("SURPRISE!", "Haarrfish hatched from the jewels", K.ENEMY_COLOR[K.E.HAARRFISH], 1.6)


# ---------------------------------------------------------------- scenarios

## Small staged set-ups for checking effects (--scenario=NAME, with --autoplay).
func setup_scenario(name: String) -> void:
	for x in range(6, K.W):
		var b = bubble_at(Vector2i(x, 5))
		if b != null:
			_remove_bubble(b)
	for b in pending_eggs.duplicate():
		pending_eggs.erase(b)
		_remove_bubble(b)
	hatch_waits.clear()
	var lane_bubble = BubbleScript.new()
	lane_bubble.setup(self, K.B.PURPLE if name == "bounce" else K.B.WHITE, Vector2i(8, 5))
	entities.add_child(lane_bubble)
	bubbles.append(lane_bubble)
	grid[idx(Vector2i(8, 5))] = lane_bubble
	for x in [10, 12, 13]:
		var e = _spawn_enemy(K.E.CHOMBERT, Vector2i(x, 5))
		e.state = e.STUNNED
		e.stun_t = 6.0
	if name == "boom":
		var d = BubbleScript.new()
		d.setup(self, K.B.BIGDYN, Vector2i(9, 7))
		entities.add_child(d)
		bubbles.append(d)
		grid[idx(Vector2i(9, 7))] = d
		_light_fuse(d)
	player.place(Vector2i(7, 5))
	player.facing = Vector2i(1, 0)
	compute_field()


# ------------------------------------------------------------------ scoring

func award(points: int, pos: Vector2, chain: int = 0, quiet: bool = false) -> void:
	var total := points * mult
	score += total
	if not quiet:
		var size := 20 + mini(chain, 5) * 4
		var col := Color.WHITE
		if chain >= 2:
			col = K.GOLD * 1.15
		if chain >= 3:
			col = Color(1.6, 0.8, 1.4)
		fx.popup(pos, str(total), size, col)
	main.on_score_changed()


func _bump_mult(n: int) -> void:
	var before := mult
	mult = mini(5, mult + n)
	if mult != before:
		main.banner("x%d MULTIPLIER" % mult, "every point is multiplied", Color(1.0, 0.75, 0.3), 1.4)
		Sfx.play("multiplier", 0.0)
		main.on_mult_changed()


# ---------------------------------------------------------------- visuals

func animate(dt: float) -> void:
	for b in bubbles:
		b.animate(dt)
	for e in enemies:
		e.animate(dt)
	if player != null:
		player.animate(dt)
	for p in projectiles:
		p.animate(dt)
	for a in airs:
		a.animate(dt)
	fx.animate(dt)
	fx_low.animate(dt)
	under.animate(dt)
	over.animate(dt)
