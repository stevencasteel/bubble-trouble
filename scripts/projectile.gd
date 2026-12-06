extends Node2D
## Normal the shark's trap bubble: travels a straight line, traps whatever it touches.

const K = preload("res://scripts/k.gd")

var game
var dir := Vector2i.ZERO
var shooter = null
var age := 0.0
var dead := false


func setup(g, from: Vector2, d: Vector2i, who) -> void:
	game = g
	dir = d
	shooter = who
	position = from


func tick(dt: float) -> void:
	age += dt
	position += Vector2(dir) * K.TRAP_SPEED * K.CELL * dt


func animate(_dt: float) -> void:
	queue_redraw()


func _draw() -> void:
	var w := sin(age * 30.0) * 0.12
	var ax := Vector2(dir).abs()
	var s := Vector2.ONE + ax * w - Vector2(ax.y, ax.x) * w
	draw_set_transform(Vector2.ZERO, 0.0, s)
	for i in 3:
		var back := -Vector2(dir) * (10.0 + i * 9.0)
		draw_circle(back, 4.0 - i, Color(0.8, 0.97, 1.0, 0.35 - i * 0.1))
	draw_circle(Vector2.ZERO, 11.0, Color(0.75, 0.97, 1.0, 0.3))
	draw_arc(Vector2.ZERO, 11.0, 0.0, TAU, 28, Color(0.05, 0.3, 0.42, 0.9), 2.2, true)
	draw_arc(Vector2.ZERO, 7.5, PI * 1.1, PI * 1.5, 8, Color(1.8, 1.9, 2.0), 2.4, true)
	draw_set_transform(Vector2.ZERO, 0.0, Vector2.ONE)
