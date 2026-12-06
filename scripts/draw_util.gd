extends RefCounted
## Procedural shape helpers shared by every drawn object.

static var _soft_tex: Texture2D
static var _white_tex: Texture2D
static var _font: Font


## Rounded heavy UI font from the system (no downloads), with fallbacks.
static func font() -> Font:
	if _font == null:
		var f := SystemFont.new()
		f.font_names = PackedStringArray(["SF Compact Rounded", "Arial Rounded MT Bold", "Helvetica Neue", "Arial"])
		f.font_weight = 800
		f.antialiasing = TextServer.FONT_ANTIALIASING_GRAY
		f.hinting = TextServer.HINTING_LIGHT
		f.subpixel_positioning = TextServer.SUBPIXEL_POSITIONING_AUTO
		f.multichannel_signed_distance_field = false
		_font = f
	return _font


## Text centred on a point, with a dark outline for legibility over water.
static func text(ci: CanvasItem, s: String, center: Vector2, size: int, col: Color, outline: int = 6, out_col: Color = Color(0.03, 0.08, 0.12, 0.95)) -> void:
	var f := font()
	var w := f.get_string_size(s, HORIZONTAL_ALIGNMENT_LEFT, -1, size).x
	var pos := center + Vector2(-w * 0.5, size * 0.36)
	if outline > 0:
		ci.draw_string_outline(f, pos, s, HORIZONTAL_ALIGNMENT_LEFT, -1, size, outline, out_col)
	ci.draw_string(f, pos, s, HORIZONTAL_ALIGNMENT_LEFT, -1, size, col)


static func text_width(s: String, size: int) -> float:
	return font().get_string_size(s, HORIZONTAL_ALIGNMENT_LEFT, -1, size).x


static func soft_tex() -> Texture2D:
	if _soft_tex == null:
		var g := Gradient.new()
		g.set_color(0, Color(1, 1, 1, 1))
		g.set_color(1, Color(1, 1, 1, 0))
		g.add_point(0.45, Color(1, 1, 1, 0.75))
		var t := GradientTexture2D.new()
		t.gradient = g
		t.fill = GradientTexture2D.FILL_RADIAL
		t.fill_from = Vector2(0.5, 0.5)
		t.fill_to = Vector2(1.0, 0.5)
		t.width = 128
		t.height = 128
		_soft_tex = t
	return _soft_tex


static func white_tex() -> Texture2D:
	if _white_tex == null:
		var img := Image.create(8, 8, false, Image.FORMAT_RGBA8)
		img.fill(Color.WHITE)
		_white_tex = ImageTexture.create_from_image(img)
	return _white_tex


static func rrect(r: Rect2, rad: float, seg: int = 4) -> PackedVector2Array:
	var pts := PackedVector2Array()
	rad = minf(rad, minf(r.size.x, r.size.y) * 0.5)
	var corners := [
		[r.position + Vector2(r.size.x - rad, rad), -PI * 0.5],
		[r.position + Vector2(r.size.x - rad, r.size.y - rad), 0.0],
		[r.position + Vector2(rad, r.size.y - rad), PI * 0.5],
		[r.position + Vector2(rad, rad), PI],
	]
	for c in corners:
		for i in seg + 1:
			var a: float = c[1] + (PI * 0.5) * float(i) / seg
			pts.append(c[0] + Vector2(cos(a), sin(a)) * rad)
	return pts


static func ellipse(c: Vector2, rx: float, ry: float, n: int = 28, rot: float = 0.0) -> PackedVector2Array:
	var pts := PackedVector2Array()
	for i in n:
		var a := TAU * float(i) / n
		pts.append(c + Vector2(cos(a) * rx, sin(a) * ry).rotated(rot))
	return pts


static func star(c: Vector2, r_out: float, r_in: float, points: int, rot: float, round_seg: int = 3) -> PackedVector2Array:
	var pts := PackedVector2Array()
	var total := points * 2
	for i in total:
		var a := rot + TAU * float(i) / total - PI * 0.5
		var r := r_out if i % 2 == 0 else r_in
		if i % 2 == 0 and round_seg > 0:
			# Soft tips: a small arc around each point.
			for s in range(-round_seg, round_seg + 1):
				var aa := a + float(s) * 0.07
				var rr := r - absf(float(s)) * 0.9
				pts.append(c + Vector2(cos(aa), sin(aa)) * rr)
		else:
			pts.append(c + Vector2(cos(a), sin(a)) * r)
	return pts


static func xform(pts: PackedVector2Array, offset: Vector2, scale: Vector2, rot: float = 0.0) -> PackedVector2Array:
	var out := PackedVector2Array()
	out.resize(pts.size())
	for i in pts.size():
		out[i] = (pts[i] * scale).rotated(rot) + offset
	return out


static func shape(ci: CanvasItem, pts: PackedVector2Array, fill: Color, line: Color, width: float = 2.5) -> void:
	if pts.size() < 3:
		return
	if not Geometry2D.triangulate_polygon(pts).is_empty():
		ci.draw_colored_polygon(pts, fill)
	if width > 0.0:
		var closed := pts.duplicate()
		closed.append(pts[0])
		ci.draw_polyline(closed, line, width, true)


static func gradient_shape(ci: CanvasItem, pts: PackedVector2Array, top: Color, bottom: Color, line: Color, width: float = 2.5) -> void:
	if pts.size() < 3:
		return
	var miny := INF
	var maxy := -INF
	for p in pts:
		miny = minf(miny, p.y)
		maxy = maxf(maxy, p.y)
	var cols := PackedColorArray()
	cols.resize(pts.size())
	var span := maxf(maxy - miny, 0.001)
	for i in pts.size():
		cols[i] = top.lerp(bottom, (pts[i].y - miny) / span)
	if not Geometry2D.triangulate_polygon(pts).is_empty():
		ci.draw_polygon(pts, cols)
	if width > 0.0:
		var closed := pts.duplicate()
		closed.append(pts[0])
		ci.draw_polyline(closed, line, width, true)


static func circle_line(ci: CanvasItem, c: Vector2, r: float, col: Color, width: float) -> void:
	ci.draw_arc(c, r, 0.0, TAU, 40, col, width, true)
