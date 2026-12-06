extends Node2D
## Bonus air bubble that floats up through the maze. Swim into it, or hit it
## with a launched bubble, to collect it.

const K = preload("res://scripts/k.gd")
const DU = preload("res://scripts/draw_util.gd")
const EnemyArt = preload("res://scripts/enemy_art.gd")

enum { LETTER, CAPTURE, INVINCIBLE, BOUNCY, POINTS }

const LETTERS := ["E", "X", "T", "R", "A"]
const LETTER_COLORS := [Color("ff5d73"), Color("ffa142"), Color("ffe04f"), Color("5ee07a"), Color("54b6ff")]

var game
var kind: int = LETTER
var letter := 0
var value := 0
var age := 0.0
var base_x := 0.0
var dead := false


func setup(g, k: int, x: float) -> void:
	game = g
	kind = k
	base_x = x
	position = Vector2(x, K.FIELD_SIZE.y + 30.0)


func tick(dt: float) -> void:
	age += dt
	position.y -= 52.0 * dt
	position.x = base_x + sin(age * 1.7) * 16.0


func label() -> String:
	match kind:
		LETTER:
			return LETTERS[letter]
		CAPTURE:
			return "CAPTURE!"
		INVINCIBLE:
			return "INVINCIBLE!"
		BOUNCY:
			return "BOUNCY BUBBLES!"
		POINTS:
			return "+%d BONUS" % value
	return ""


func animate(_dt: float) -> void:
	queue_redraw()


func _draw() -> void:
	var r := 22.0 + sin(age * 3.0) * 1.2
	var sq := Vector2(1.0 + sin(age * 2.3) * 0.04, 1.0 - sin(age * 2.3) * 0.04)
	draw_set_transform(Vector2.ZERO, 0.0, sq)
	draw_circle(Vector2.ZERO, r + 4.0, Color(1.0, 1.0, 0.8, 0.08 + 0.05 * sin(age * 6.0)))
	draw_circle(Vector2.ZERO, r, Color(0.8, 0.97, 1.0, 0.25))
	match kind:
		LETTER:
			DU.text(self, LETTERS[letter], Vector2(0, -1), 26, LETTER_COLORS[letter] * 1.25, 6)
		CAPTURE:
			draw_circle(Vector2(0, 0), 13.0, Color(0.75, 0.97, 1.0, 0.35))
			EnemyArt.draw(self, K.E.CHOMBERT, Transform2D(0.0, Vector2(0.42, 0.42), 0.0, Vector2(0, 1)), {"t": age, "look": Vector2(1, 0)})
			draw_set_transform(Vector2.ZERO, 0.0, sq)
			draw_arc(Vector2.ZERO, 13.0, 0.0, TAU, 24, Color(0.05, 0.3, 0.4, 0.9), 1.6, true)
		INVINCIBLE:
			var pts := DU.star(Vector2(0, 1), 14.0, 6.5, 5, age * 1.5, 2)
			DU.shape(self, pts, Color(1.9, 1.6, 0.5), K.INK, 2.0)
		BOUNCY:
			draw_circle(Vector2(-6, 3), 8.0, Color(0.25, 0.55, 1.0))
			draw_arc(Vector2(-6, 3), 8.0, 0, TAU, 20, K.INK, 1.6, true)
			draw_circle(Vector2(6, -4), 8.0, Color(0.85, 0.3, 1.0))
			draw_arc(Vector2(6, -4), 8.0, 0, TAU, 20, K.INK, 1.6, true)
			draw_circle(Vector2(-8, 0), 2.0, Color(1.6, 1.7, 1.8))
			draw_circle(Vector2(4, -7), 2.0, Color(1.6, 1.7, 1.8))
		POINTS:
			DU.text(self, str(value), Vector2(0, -1), 15 if value < 1000 else 13, K.GOLD * 1.2, 5)
	draw_arc(Vector2.ZERO, r, 0.0, TAU, 40, Color(0.05, 0.28, 0.38, 0.9), 2.2, true)
	draw_arc(Vector2.ZERO, r - 4.5, PI * 1.12, PI * 1.48, 10, Color(1.7, 1.8, 1.9, 0.95), 3.0, true)
	draw_circle(Vector2(r * 0.45, r * 0.45), 2.2, Color(1.5, 1.6, 1.7, 0.7))
	draw_set_transform(Vector2.ZERO, 0.0, Vector2.ONE)
