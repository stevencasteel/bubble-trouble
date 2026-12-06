extends RefCounted
## Clawd, the Claude Code mascot, drawn from its terminal pixel silhouette:
##
##   ..############..   body
##   ..##.######.##..   eyes are the two gaps
##   ################   arm nubs
##   ..############..
##   ...#.#....#.#...   four legs
##
## Terminal pixels are twice as tall as wide, so a column is CW and a row RH.

const K = preload("res://scripts/k.gd")
const DU = preload("res://scripts/draw_util.gd")

const CW := 3.4
const RH := 6.4
const BODY := Rect2(-20.4, -16.0, 40.8, 25.6)
const LEG_COLS := [1, 3, 8, 10]
const OUTLINE := Color("5a2414")


static func draw(ci: CanvasItem, xf: Transform2D, p: Dictionary = {}) -> void:
	ci.draw_set_transform_matrix(xf)
	var tt: float = p.get("t", 0.0)
	var flash: float = p.get("flash", 0.0)
	var rainbow: float = p.get("rainbow", 0.0)
	var alpha: float = p.get("alpha", 1.0)
	var look: Vector2 = p.get("look", Vector2.ZERO)
	var blink: float = p.get("blink", 0.0)
	var squint: float = p.get("squint", 0.0)
	var dead: bool = p.get("dead", false)
	var legs: float = p.get("legs", 0.0)
	var walk: float = p.get("walk", 0.0)
	var arm_l: float = p.get("arm_l", 0.0)
	var arm_r: float = p.get("arm_r", 0.0)
	var arm_lift: float = p.get("arm_lift", 0.0)

	var top := Color("f0977a")
	var mid := K.CLAWD
	var bottom := Color("bd5a3b")
	var line := OUTLINE
	if rainbow > 0.0:
		var hue := fmod(tt * 1.4, 1.0)
		line = line.lerp(Color.from_hsv(hue, 0.75, 1.0) * 1.6, rainbow)
	if flash > 0.0:
		top = top.lerp(Color.WHITE, flash)
		mid = mid.lerp(Color.WHITE, flash)
		bottom = bottom.lerp(Color.WHITE, flash)
	top.a *= alpha
	mid.a *= alpha
	bottom.a *= alpha
	line.a *= alpha

	# Legs: alternate pairs scuttle like a crab.
	for i in 4:
		var col: int = LEG_COLS[i]
		var ph := legs + (0.0 if i % 2 == 0 else PI)
		var dy := -absf(sin(ph)) * 3.2 * walk
		var dx := cos(ph) * 0.9 * walk
		var r := Rect2(BODY.position.x + col * CW + dx, 4.0 + dy, CW, 12.0)
		DU.shape(ci, DU.rrect(r, 1.5, 2), bottom, line, 2.0)

	# Arm nubs (stretch toward a push).
	var wave := sin(legs) * 1.4 * walk
	var al := Rect2(BODY.position.x - 2.0 * CW - arm_l, -3.4 + wave - arm_lift, 2.0 * CW + arm_l + 3.0, RH + 0.4)
	var ar := Rect2(BODY.end.x - 3.0, -3.4 - wave - arm_lift, 2.0 * CW + arm_r + 3.0, RH + 0.4)
	DU.gradient_shape(ci, DU.rrect(al, 3.0, 3), mid, bottom, line, 2.2)
	DU.gradient_shape(ci, DU.rrect(ar, 3.0, 3), mid, bottom, line, 2.2)

	# Body.
	DU.gradient_shape(ci, DU.rrect(BODY, 4.5, 4), top, bottom, line, 2.4)
	var hl := Color(1.0, 0.88, 0.8, 0.5 * alpha)
	ci.draw_colored_polygon(DU.rrect(Rect2(BODY.position.x + 3.5, BODY.position.y + 2.2, BODY.size.x - 7.0, 2.8), 1.4, 2), hl)
	var sh := Color(0.45, 0.15, 0.07, 0.18 * alpha)
	ci.draw_colored_polygon(DU.rrect(Rect2(BODY.position.x + 3.0, BODY.end.y - 4.6, BODY.size.x - 6.0, 2.4), 1.2, 2), sh)

	# Eyes: tall slits, the gaps in the pixel art.
	var eye_col := K.CLAWD_EYE
	eye_col.a *= alpha
	for ex in [BODY.position.x + 2.0 * CW, BODY.position.x + 9.0 * CW]:
		var base := Vector2(ex, BODY.position.y + RH) + look * 1.7
		if dead:
			var c := base + Vector2(CW * 0.5, RH * 0.5)
			ci.draw_line(c + Vector2(-3, -3), c + Vector2(3, 3), eye_col, 2.2, true)
			ci.draw_line(c + Vector2(3, -3), c + Vector2(-3, 3), eye_col, 2.2, true)
			continue
		var h := RH * (1.0 - clampf(maxf(blink, squint * 0.55), 0.0, 0.88))
		var r := Rect2(base.x, base.y + (RH - h) * 0.5, CW, h)
		ci.draw_colored_polygon(DU.rrect(r, 1.2, 2), eye_col)
		if h > 3.0:
			ci.draw_rect(Rect2(r.position + Vector2(0.5, 0.7), Vector2(1.3, 1.7)), Color(1, 1, 1, 0.85 * alpha))
	ci.draw_set_transform_matrix(Transform2D.IDENTITY)
