extends RefCounted
## Shared tuning constants, enums, palette and grid helpers.
## Speeds are in cells per second, times in seconds, distances in pixels.

const W := 15
const H := 11
const CELL := 60.0
const FIELD_POS := Vector2(190, 30)
const FIELD_SIZE := Vector2(W * CELL, H * CELL)
const VIEW := Vector2(1280, 720)

const PLAYER_SPEED := 4.8
const BUBBLE_SPEED := 13.0
const BUBBLE_R := 27.0
const CRUSH_DIST := 40.0
const TOUCH_DIST := 34.0
const PICKUP_DIST := 38.0
const FUSE_TIME := 2.2
const CHAIN_FUSE := 0.18
const TRAP_SPEED := 8.0
const PLAYER_TRAP_TIME := 2.0
const ENEMY_TRAP_TIME := 4.0
const CAPTURE_TIME := 6.0
const INVINCIBLE_TIME := 7.0
const STUN_TIME := 2.6
const RESPAWN_INVULN := 2.2
const HATCH_SHAKE := 1.1
const START_LIVES := 3
const BONUS_DRAIN := 40.0

enum B { WHITE, BLUE, PURPLE, DYN, BIGDYN, JEWEL, EGG }
enum E { CHOMBERT, REMINGTON, NORMAL, HAARRFISH }

const DIRS: Array[Vector2i] = [Vector2i(1, 0), Vector2i(-1, 0), Vector2i(0, 1), Vector2i(0, -1)]

# Palette ------------------------------------------------------------------
const CLAWD := Color("da7758")
const CLAWD_LIGHT := Color("f2a586")
const CLAWD_DARK := Color("a44a30")
const CLAWD_EYE := Color("1c0f0b")
const INK := Color("0d1b26")
const INK_SOFT := Color(0.05, 0.1, 0.14, 0.85)
const TEXT := Color("f4fbfc")
const TEXT_MUTED := Color("9fc6cf")
const GOLD := Color("ffd166")
const DANGER := Color("ff5a47")
const SUPER_DANGER := Color("c04dff")

const BUBBLE_TINT := {
	B.WHITE: Color(0.78, 0.95, 1.0, 0.22),
	B.BLUE: Color(0.22, 0.55, 1.0, 0.62),
	B.PURPLE: Color(0.85, 0.28, 1.0, 0.62),
	B.DYN: Color(1.0, 0.85, 0.8, 0.2),
	B.BIGDYN: Color(1.0, 0.8, 1.0, 0.24),
	B.JEWEL: Color(0.7, 1.0, 0.88, 0.24),
	B.EGG: Color(0.95, 0.92, 0.82, 0.32),
}

const ENEMY_COLOR := {
	E.CHOMBERT: Color("4f9a8f"),
	E.REMINGTON: Color("8a63d2"),
	E.NORMAL: Color("6f8fae"),
	E.HAARRFISH: Color("ff6b8f"),
}

const ENEMY_NAME := {
	E.CHOMBERT: "CHOMBERT",
	E.REMINGTON: "REMINGTON",
	E.NORMAL: "NORMAL",
	E.HAARRFISH: "HAARRFISH",
}


static func center(c: Vector2i) -> Vector2:
	return Vector2((c.x + 0.5) * CELL, (c.y + 0.5) * CELL)


static func in_bounds(c: Vector2i) -> bool:
	return c.x >= 0 and c.y >= 0 and c.x < W and c.y < H


static func to_cell(p: Vector2) -> Vector2i:
	return Vector2i(clampi(floori(p.x / CELL), 0, W - 1), clampi(floori(p.y / CELL), 0, H - 1))


static func cheb(a: Vector2i, b: Vector2i) -> int:
	return maxi(absi(a.x - b.x), absi(a.y - b.y))


static func manhattan(a: Vector2i, b: Vector2i) -> int:
	return absi(a.x - b.x) + absi(a.y - b.y)
