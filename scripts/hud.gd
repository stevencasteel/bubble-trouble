extends Node2D
## Everything drawn in screen space: side panels, banners and the title,
## pause and game-over overlays. Reads state from main and game.

const K = preload("res://scripts/k.gd")
const DU = preload("res://scripts/draw_util.gd")
const ClawdArt = preload("res://scripts/clawd_art.gd")
const EnemyArt = preload("res://scripts/enemy_art.gd")
const AirScript = preload("res://scripts/air_bubble.gd")

const LEFT := Rect2(14, 30, 162, 660)
const RIGHT := Rect2(1104, 30, 162, 660)
const FIELD_CENTER := Vector2(640, 360)

var main
var time := 0.0
var shown_score := 0.0
var score_bump := 0.0
var mult_bump := 0.0
var lives_bump := 0.0
var extra_bump := [0.0, 0.0, 0.0, 0.0, 0.0]
var banners: Array = []
var overlay_t := 0.0


func banner(title: String, sub: String, col: Color, dur: float) -> void:
	for b in banners:
		b["t"] = maxf(b["t"], b["dur"] - 0.25)
	banners.append({"title": title, "sub": sub, "col": col, "dur": dur, "t": 0.0})


func bump_score() -> void:
	score_bump = 1.0


func bump_mult() -> void:
	mult_bump = 1.0


func bump_lives() -> void:
	lives_bump = 1.0


func bump_extra(i: int) -> void:
	if i < 0:
		for j in 5:
			extra_bump[j] = 1.0
	else:
		extra_bump[i] = 1.0


func animate(dt: float) -> void:
	time += dt
	overlay_t += dt
	var g = main.game
	var target := float(g.score)
	shown_score = target if absf(target - shown_score) < 1.0 else lerpf(shown_score, target, 1.0 - exp(-dt * 10.0))
	score_bump = maxf(0.0, score_bump - dt * 4.0)
	mult_bump = maxf(0.0, mult_bump - dt * 2.5)
	lives_bump = maxf(0.0, lives_bump - dt * 3.0)
	for i in 5:
		extra_bump[i] = maxf(0.0, extra_bump[i] - dt * 2.5)
	for b in banners:
		b["t"] += dt
	banners = banners.filter(func(b): return b["t"] < b["dur"])
	queue_redraw()


func _draw() -> void:
	var g = main.game
	_panel(LEFT)
	_panel(RIGHT)
	_draw_left(g)
	_draw_right(g)
	for b in banners:
		_draw_banner(b)
	match main.mode:
		main.TITLE:
			_draw_title()
		main.PAUSED:
			_draw_pause()
		main.GAMEOVER:
			_draw_gameover(g)


func _panel(r: Rect2) -> void:
	var pts := DU.rrect(r, 18.0, 6)
	draw_colored_polygon(pts, Color(0.02, 0.09, 0.14, 0.62))
	var closed := pts.duplicate()
	closed.append(pts[0])
	draw_polyline(closed, Color(0.35, 0.75, 0.85, 0.35), 2.0, true)
	var hl := DU.rrect(Rect2(r.position + Vector2(6, 6), Vector2(r.size.x - 12, 3)), 1.5, 2)
	draw_colored_polygon(hl, Color(0.7, 0.95, 1.0, 0.12))


func _label(s: String, y: float, x: float) -> void:
	DU.text(self, s, Vector2(x, y), 13, K.TEXT_MUTED, 0)


func _draw_left(g) -> void:
	var cx := LEFT.get_center().x
	var wob := sin(time * 2.0) * 2.0
	DU.text(self, "BUBBLE", Vector2(cx, 66 + wob), 30, Color(0.82, 0.97, 1.0), 7)
	DU.text(self, "TROUBLE", Vector2(cx, 96 - wob), 30, Color("ffb08f"), 7)
	ClawdArt.draw(self, Transform2D(sin(time * 3.0) * 0.06, Vector2(0.9, 0.9), 0.0, Vector2(cx, 146)),
		{"t": time, "legs": time * 9.0, "walk": 0.6, "look": Vector2(sin(time), 0.2)})
	DU.text(self, "featuring Clawd", Vector2(cx, 178), 12, K.TEXT_MUTED, 0)

	_label("SCORE", 218, cx)
	var sb := 1.0 + score_bump * 0.15
	draw_set_transform(Vector2(cx, 246), 0.0, Vector2(sb, sb))
	DU.text(self, _fmt(int(shown_score)), Vector2.ZERO, 26, K.TEXT, 6)
	draw_set_transform(Vector2.ZERO, 0.0, Vector2.ONE)
	_label("HI SCORE", 284, cx)
	DU.text(self, _fmt(maxi(main.hi_score, g.score)), Vector2(cx, 306), 18, K.GOLD, 5)

	_label("ROUND", 348, cx)
	DU.text(self, str(g.round_no), Vector2(cx, 380), 36, K.TEXT, 7)
	if not g.cfg.is_empty():
		DU.text(self, g.cfg["name"], Vector2(cx, 410), 12, K.TEXT_MUTED, 0)

	_label("ENEMIES LEFT", 452, cx)
	var icons: Array = []
	for e in g.enemies:
		if not e.is_gone():
			icons.append([e.kind, false])
	for b in g.bubbles:
		if b.kind == K.B.EGG and not b.dead:
			icons.append([b.egg_type, true])
	for i in mini(icons.size(), 9):
		var col := i % 3
		var row := floori(i / 3.0)
		var pos := Vector2(cx - 46 + col * 46, 488 + row * 42)
		var ic: Array = icons[i]
		var pose := {"t": time + i, "look": Vector2(1, 0), "spin": time * 0.5}
		if ic[1]:
			draw_circle(pos, 18, Color(0.8, 0.95, 1.0, 0.12))
			draw_arc(pos, 18, 0, TAU, 24, Color(0.5, 0.8, 0.9, 0.4), 1.5, true)
			pose["sil"] = true
			pose["sil_col"] = Color(0.6, 0.8, 0.9, 0.45)
		EnemyArt.draw(self, ic[0], Transform2D(0.0, Vector2(0.62, 0.62), 0.0, pos), pose)

	DU.text(self, "ARROWS / WASD  swim", Vector2(cx, 634), 11, K.TEXT_MUTED, 0)
	DU.text(self, "SPACE  push / pop", Vector2(cx, 652), 11, K.TEXT_MUTED, 0)
	DU.text(self, "ESC pause  ·  M mute", Vector2(cx, 670), 11, K.TEXT_MUTED, 0)


func _draw_right(g) -> void:
	var cx := RIGHT.get_center().x
	_label("BONUS", 66, cx)
	var bcol := K.GOLD
	var bs := 1.0
	if g.hurry:
		bcol = K.DANGER * (1.0 + 0.4 * sin(time * 10.0))
		DU.text(self, "HURRY!", Vector2(cx, 96), 28, bcol, 7)
	else:
		if g.bonus < 1000.0:
			bcol = K.DANGER.lerp(K.GOLD, 0.5 + 0.5 * sin(time * 8.0))
			bs = 1.0 + 0.06 * sin(time * 16.0)
		draw_set_transform(Vector2(cx, 96), 0.0, Vector2(bs, bs))
		DU.text(self, str(int(g.bonus)), Vector2.ZERO, 30, bcol, 7)
		draw_set_transform(Vector2.ZERO, 0.0, Vector2.ONE)

	_label("MULTIPLIER", 140, cx)
	var mc := Vector2(cx, 194)
	var ms := 1.0 + mult_bump * 0.35 * sin(mult_bump * PI)
	var mr := 36.0 * ms
	var heat := clampf((g.mult - 1) / 4.0, 0.0, 1.0)
	var mcol := Color(0.4, 0.8, 1.0).lerp(Color(1.0, 0.45, 0.3), heat)
	draw_circle(mc, mr, Color(mcol.r, mcol.g, mcol.b, 0.25))
	draw_arc(mc, mr, 0, TAU, 40, Color(0.05, 0.2, 0.28), 3.0, true)
	draw_arc(mc, mr - 6, PI * 1.1, PI * 1.45, 10, Color(1.6, 1.7, 1.8, 0.8), 3.0, true)
	DU.text(self, "x%d" % g.mult, mc, int(34 * ms), mcol.lerp(Color.WHITE, 0.4) * (1.0 + heat * 0.4), 7)

	_label("LIVES", 262, cx)
	var lb := 1.0 + lives_bump * 0.3
	for i in mini(g.lives, 6):
		var col := i % 3
		var row := floori(i / 3.0)
		var pos := Vector2(cx - 44 + col * 44, 296 + row * 36)
		ClawdArt.draw(self, Transform2D(0.0, Vector2(0.62, 0.62) * lb, 0.0, pos), {"t": time, "look": Vector2(0, 0.3)})

	_label("EXTRA", 384, cx)
	for i in 5:
		var pos := Vector2(cx - 60 + i * 30, 414)
		var got: bool = g.extra[i]
		var eb: float = extra_bump[i]
		var r := 13.0 * (1.0 + eb * 0.4)
		var lc: Color = AirScript.LETTER_COLORS[i]
		draw_circle(pos, r, Color(lc.r, lc.g, lc.b, 0.55) if got else Color(0.8, 0.95, 1.0, 0.08))
		draw_arc(pos, r, 0, TAU, 24, Color(0.4, 0.75, 0.85, 0.6), 1.5, true)
		DU.text(self, AirScript.LETTERS[i], pos, 15, (Color.WHITE * 1.2) if got else Color(0.6, 0.75, 0.8, 0.5), 4 if got else 0)

	var y := 470.0
	if g.player != null and g.player.invincible > 0.0:
		_timer_bar("INVINCIBLE", g.player.invincible / K.INVINCIBLE_TIME, K.GOLD, y)
		y += 52.0
	var cap := 0.0
	for e in g.enemies:
		if e.state == e.CAPTURED:
			cap = maxf(cap, e.captured_t)
	if cap > 0.0:
		_timer_bar("CAPTURED", cap / K.CAPTURE_TIME, Color(0.6, 0.95, 1.0), y)

	DU.text(self, "line up 3+ fish", Vector2(cx, 640), 11, K.TEXT_MUTED, 0)
	DU.text(self, "in one push to raise", Vector2(cx, 656), 11, K.TEXT_MUTED, 0)
	DU.text(self, "the multiplier", Vector2(cx, 672), 11, K.TEXT_MUTED, 0)


func _timer_bar(label: String, k: float, col: Color, y: float) -> void:
	var cx := RIGHT.get_center().x
	_label(label, y, cx)
	var r := Rect2(cx - 60, y + 14, 120, 10)
	draw_colored_polygon(DU.rrect(r, 5.0, 3), Color(0, 0, 0, 0.4))
	var f := Rect2(r.position, Vector2(r.size.x * clampf(k, 0.0, 1.0), r.size.y))
	if f.size.x > 2.0:
		draw_colored_polygon(DU.rrect(f, 5.0, 3), col)


func _draw_banner(b: Dictionary) -> void:
	var t: float = b["t"]
	var dur: float = b["dur"]
	var out := clampf((dur - t) / 0.25, 0.0, 1.0)
	var title: String = b["title"]
	var size := 58
	var total := DU.text_width(title, size)
	var x := FIELD_CENTER.x - total * 0.5
	var col: Color = b["col"]
	var y0 := FIELD_CENTER.y - 20.0 - (1.0 - out) * 30.0
	for i in title.length():
		var ch := title[i]
		var w := DU.text_width(ch, size)
		var lt := t - i * 0.035
		var s := _back_out(clampf(lt / 0.32, 0.0, 1.0))
		var bob := sin(time * 5.0 + i * 0.5) * 3.0
		var c := col.lerp(Color.WHITE, 0.25 + 0.15 * sin(time * 6.0 + i))
		c.a = out
		draw_set_transform(Vector2(x + w * 0.5, y0 + bob), sin(time * 4.0 + i) * 0.04, Vector2(s, s))
		DU.text(self, ch, Vector2.ZERO, size, c, 12, Color(0.02, 0.06, 0.1, 0.95 * out))
		x += w
	draw_set_transform(Vector2.ZERO, 0.0, Vector2.ONE)
	var sub: String = b["sub"]
	if sub != "":
		var a := clampf((t - 0.2) / 0.2, 0.0, 1.0) * out
		DU.text(self, sub, Vector2(FIELD_CENTER.x, y0 + 46), 18, Color(0.9, 0.97, 1.0, a), 6, Color(0.02, 0.06, 0.1, 0.9 * a))


static func _back_out(x: float) -> float:
	var c1 := 2.2
	var c3 := c1 + 1.0
	return 1.0 + c3 * pow(x - 1.0, 3.0) + c1 * pow(x - 1.0, 2.0)


func _dim(a: float) -> void:
	draw_rect(Rect2(K.FIELD_POS, K.FIELD_SIZE), Color(0.01, 0.05, 0.09, a))


func _draw_title() -> void:
	_dim(0.7)
	var words := ["BUBBLE", "TROUBLE"]
	var cols := [Color(0.82, 0.97, 1.0), Color("ffb08f")]
	for wi in 2:
		var word: String = words[wi]
		var size := 86
		var total := DU.text_width(word, size) + 6.0 * (word.length() - 1)
		var x := 640.0 - total * 0.5
		var y := 150.0 + wi * 96.0
		for i in word.length():
			var ch := word[i]
			var w := DU.text_width(ch, size)
			var ph := time * 2.4 + i * 0.55 + wi * 1.7
			var cc: Vector2 = Vector2(x + w * 0.5, y + sin(ph) * 7.0)
			draw_circle(cc + Vector2(0, -4), size * 0.5, Color(0.75, 0.95, 1.0, 0.1))
			draw_arc(cc + Vector2(0, -4), size * 0.5, 0, TAU, 40, Color(0.5, 0.85, 0.95, 0.35), 2.0, true)
			draw_arc(cc + Vector2(0, -4), size * 0.5 - 7, PI * 1.12, PI * 1.45, 10, Color(1.5, 1.6, 1.7, 0.6), 3.0, true)
			draw_set_transform(cc, sin(ph * 0.7) * 0.06, Vector2.ONE)
			DU.text(self, ch, Vector2.ZERO, size, cols[wi], 14, Color(0.02, 0.07, 0.11, 0.98))
			draw_set_transform(Vector2.ZERO, 0.0, Vector2.ONE)
			x += w + 6.0
	DU.text(self, "CLAWD'S DEEP DIVE", Vector2(640, 322), 22, K.GOLD, 6)
	var bob := absf(sin(time * 3.0)) * 10.0
	ClawdArt.draw(self, Transform2D(sin(time * 1.5) * 0.05, Vector2(2.6, 2.6), 0.0, Vector2(640, 420 - bob)),
		{"t": time, "legs": time * 8.0, "walk": 0.7, "look": Vector2(sin(time * 0.7), 0.3), "blink": 1.0 if fmod(time, 3.3) < 0.12 else 0.0})
	if fmod(time, 1.0) < 0.7:
		DU.text(self, "PRESS SPACE TO DIVE IN", Vector2(640, 512), 26, Color.WHITE, 8)
	var items := [
		[Color(0.85, 0.97, 1.0), "stops", 0],
		[Color(0.3, 0.6, 1.0), "bounces once", 1],
		[Color(0.85, 0.35, 1.0), "bounces twice", 2],
		[Color(1.0, 0.45, 0.35), "goes boom", 3],
		[Color(0.4, 1.0, 0.7), "join them all", 4],
	]
	var x0 := 640.0 - 2.0 * 160.0
	for i in items.size():
		var it: Array = items[i]
		var c := Vector2(x0 + i * 160.0, 572)
		var col: Color = it[0]
		draw_circle(c, 17, Color(col.r, col.g, col.b, 0.35))
		draw_arc(c, 17, 0, TAU, 28, Color(0.05, 0.2, 0.28), 2.0, true)
		draw_arc(c, 12, PI * 1.1, PI * 1.45, 8, Color(1.6, 1.7, 1.8, 0.8), 2.5, true)
		if it[2] == 3:
			draw_rect(Rect2(c.x - 3.5, c.y - 8, 7, 16), Color(1.0, 0.35, 0.25))
		elif it[2] == 4:
			draw_colored_polygon(DU.ellipse(c, 7, 7, 8), Color(0.5, 1.6, 1.0))
		DU.text(self, it[1], c + Vector2(0, 32), 14, K.TEXT, 4)
	DU.text(self, "Push bubbles to squish the fish.  Blocked bubbles pop.  Don't get squished yourself.", Vector2(640, 638), 14, K.TEXT_MUTED, 4)
	DU.text(self, "BEST  " + _fmt(main.hi_score), Vector2(640, 668), 16, K.GOLD, 5)


func _draw_pause() -> void:
	_dim(0.6)
	DU.text(self, "PAUSED", Vector2(640, 300), 64, Color.WHITE, 12)
	DU.text(self, "SPACE / ESC  resume", Vector2(640, 370), 20, K.TEXT, 5)
	DU.text(self, "R  restart from round 1", Vector2(640, 400), 20, K.TEXT, 5)
	DU.text(self, "Q  quit to title", Vector2(640, 430), 20, K.TEXT, 5)
	DU.text(self, "M  sound " + ("off" if Sfx.muted else "on"), Vector2(640, 460), 20, K.TEXT, 5)


func _draw_gameover(g) -> void:
	var a := clampf(overlay_t / 0.6, 0.0, 1.0)
	_dim(0.6 * a)
	var s := _back_out(clampf(overlay_t / 0.5, 0.0, 1.0))
	draw_set_transform(Vector2(640, 250), 0.0, Vector2(s, s))
	DU.text(self, "GAME OVER", Vector2.ZERO, 76, Color("ff8f7a"), 14)
	draw_set_transform(Vector2.ZERO, 0.0, Vector2.ONE)
	if overlay_t > 0.5:
		DU.text(self, "SCORE  " + _fmt(g.score), Vector2(640, 340), 34, Color.WHITE, 8)
		DU.text(self, "reached round %d" % g.round_no, Vector2(640, 380), 18, K.TEXT_MUTED, 4)
		if main.new_best:
			var c := K.GOLD * (1.0 + 0.3 * sin(time * 8.0))
			DU.text(self, "NEW HIGH SCORE!", Vector2(640, 424), 28, c, 7)
	if overlay_t > 1.2 and fmod(time, 1.0) < 0.7:
		DU.text(self, "PRESS SPACE", Vector2(640, 490), 24, Color.WHITE, 7)


static func _fmt(n: int) -> String:
	var s := str(n)
	var out := ""
	var count := 0
	for i in range(s.length() - 1, -1, -1):
		out = s[i] + out
		count += 1
		if count % 3 == 0 and i > 0:
			out = "," + out
	return out
