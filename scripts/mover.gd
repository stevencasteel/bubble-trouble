extends Node2D
## Grid locomotion shared by Clawd and the enemies.
## Characters glide continuously between cell centres; every routing decision
## happens at a centre, so the maze stays grid-true while motion stays smooth.

const K = preload("res://scripts/k.gd")
const DU = preload("res://scripts/draw_util.gd")

var game
var cell := Vector2i.ZERO        # last centre reached
var from_cell := Vector2i.ZERO
var to_cell := Vector2i.ZERO
var move_dir := Vector2i.ZERO
var facing := Vector2i(0, 1)
var t := 0.0
var moving := false
var speed := 4.0

# Cosmetic spring used for squash and stretch.
var sq := Vector2.ZERO
var sqv := Vector2.ZERO
var sq_target := Vector2.ZERO


func place(c: Vector2i) -> void:
	cell = c
	from_cell = c
	to_cell = c
	t = 0.0
	moving = false
	move_dir = Vector2i.ZERO
	position = K.center(c)


func start_move(d: Vector2i) -> void:
	from_cell = cell
	to_cell = cell + d
	move_dir = d
	facing = d
	t = 0.0
	moving = true


func reverse() -> void:
	var tmp := from_cell
	from_cell = to_cell
	to_cell = tmp
	cell = from_cell
	move_dir = -move_dir
	facing = move_dir
	t = 1.0 - t


## Advance along the current segment. Returns leftover time once a centre is
## reached (>= 0), or -1 while still travelling.
func advance(dt: float) -> float:
	if not moving:
		return dt
	t += speed * dt
	if t >= 1.0:
		var left := (t - 1.0) / speed
		cell = to_cell
		from_cell = to_cell
		t = 0.0
		moving = false
		position = K.center(cell)
		return left
	position = K.center(from_cell).lerp(K.center(to_cell), t)
	return -1.0


## The cell the body mostly occupies right now.
func here() -> Vector2i:
	if moving and t >= 0.5:
		return to_cell
	return from_cell if moving else cell


func spring(dt: float, k: float = 260.0, damp: float = 16.0) -> void:
	var acc := (sq_target - sq) * k - sqv * damp
	sqv += acc * dt
	sq += sqv * dt


func punch(v: Vector2) -> void:
	sqv += v
