extends RefCounted
## Autopilot for Clawd: drives the attract-mode demo behind the title screen
## (and a --autoplay flag handy for capture runs). It lines up shots down
## lanes that hold an enemy, keeps its distance, and dodges moving bubbles.

const K = preload("res://scripts/k.gd")

var game
var plan := Vector2i.ZERO
var last_cell := Vector2i(-1, -1)
var stuck_t := 0.0
var mash_t := 0.0


func get_input(dt: float) -> Dictionary:
	var out := {"dir": Vector2i.ZERO, "pressed": Vector2i.ZERO, "action": false}
	var p = game.player
	if p == null or not p.is_alive():
		return out
	if p.state == p.TRAPPED:
		mash_t -= dt
		if mash_t <= 0.0:
			mash_t = 0.12
			out["pressed"] = K.DIRS.pick_random()
		return out
	if p.moving:
		out["dir"] = plan
		return out
	_build_danger()
	if p.cell == last_cell:
		stuck_t += dt
	else:
		stuck_t = 0.0
		last_cell = p.cell
	var c: Vector2i = p.cell

	# 1. A shot is lined up right now.
	for d in K.DIRS:
		var b = game.bubble_at(c + d)
		if b != null and game.can_push(b, d) and _lane_hits_enemy(b.cell, d) and not _bounces_back(b, d, c):
			out["dir"] = d
			out["action"] = true
			plan = Vector2i.ZERO
			return out

	# 2. Too close to danger: step away.
	var threat := _nearest_enemy_dist(c)
	if threat <= 3:
		var best := Vector2i.ZERO
		var bs := -INF
		for d in K.DIRS:
			var n: Vector2i = c + d
			if not game.can_walk(n) or game.lane_danger(n, 4):
				continue
			var s := float(_nearest_enemy_dist(n)) + randf() * 0.3
			if s > bs:
				bs = s
				best = d
		if best != Vector2i.ZERO:
			plan = best
			out["dir"] = best
			return out

	# 3. Head for the nearest firing position.
	var target_step := _path_to_firing_spot(c)
	if target_step != Vector2i.ZERO and stuck_t < 1.5:
		plan = target_step
		out["dir"] = target_step
		return out

	# 4. Nothing lined up: carve the maze a little.
	var dirs := K.DIRS.duplicate()
	dirs.shuffle()
	for d in dirs:
		var b = game.bubble_at(c + d)
		if b != null and b.kind != K.B.JEWEL and randf() < 0.3:
			out["dir"] = d
			out["action"] = true
			return out
	for d in dirs:
		if game.can_walk(c + d) and not game.lane_danger(c + d, 4):
			plan = d
			out["dir"] = d
			return out
	return out


## Short lanes with a bouncing bubble would come straight back at us.
func _bounces_back(b, d: Vector2i, _me: Vector2i) -> bool:
	return b.bounces > 0 and game.lane_cells(b.cell, d).size() < 3


func _lane_hits_enemy(from: Vector2i, d: Vector2i) -> bool:
	var lane: Array = game.lane_cells(from, d)
	if lane.size() < 1:
		return false
	for e in game.enemies:
		if e.is_gone():
			continue
		var ec: Vector2i = e.here()
		if ec in lane or (e.moving and e.to_cell in lane):
			return true
	return false


var danger := PackedInt32Array()


## Multi-source BFS from every lethal enemy through open water: how many
## steps an enemy needs to reach each cell.
func _build_danger() -> void:
	danger.resize(K.W * K.H)
	danger.fill(999)
	var queue: Array = []
	for e in game.enemies:
		if not e.is_lethal():
			continue
		for c in [e.here(), e.to_cell if e.moving else e.here()]:
			var i: int = c.y * K.W + c.x
			if danger[i] != 0:
				danger[i] = 0
				queue.append(c)
	var head := 0
	while head < queue.size():
		var c: Vector2i = queue[head]
		head += 1
		var dc: int = danger[c.y * K.W + c.x]
		for d in K.DIRS:
			var n: Vector2i = c + d
			if not game.can_walk(n):
				continue
			var ni := n.y * K.W + n.x
			if danger[ni] > dc + 1:
				danger[ni] = dc + 1
				queue.append(n)


func _nearest_enemy_dist(c: Vector2i) -> int:
	if not K.in_bounds(c) or danger.is_empty():
		return 999
	return danger[c.y * K.W + c.x]


func _path_to_firing_spot(start: Vector2i) -> Vector2i:
	var prev := {start: start}
	var queue: Array = [start]
	var head := 0
	var found := Vector2i(-1, -1)
	while head < queue.size() and head < 160:
		var c: Vector2i = queue[head]
		head += 1
		if c != start and _nearest_enemy_dist(c) >= 3:
			for d in K.DIRS:
				var b = game.bubble_at(c + d)
				if b != null and game.can_push(b, d) and _lane_hits_enemy(b.cell, d):
					found = c
					break
		if found.x >= 0:
			break
		for d in K.DIRS:
			var n: Vector2i = c + d
			if game.can_walk(n) and not prev.has(n) and _nearest_enemy_dist(n) >= 3 and not game.lane_danger(n, 3):
				prev[n] = c
				queue.append(n)
	if found.x < 0:
		return Vector2i.ZERO
	var step := found
	while prev[step] != start:
		step = prev[step]
	return step - start
