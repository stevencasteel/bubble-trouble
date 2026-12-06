extends RefCounted
## Round table. Mazes are generated Pengo-style from a fixed per-round seed,
## so every round looks the same each time you play it.

const C := 0 # Chombert the piranha
const R := 1 # Remington the eel
const N := 2 # Normal the shark
const X := 3 # Haarrfish the starfish

const ROUNDS := [
	{"name": "Kelp Shallows", "eggs": [C, C, C, C], "active": 2,
		"blue": 1, "purple": 0, "dyn": 0, "bigdyn": 0, "jewels": 3, "braid": 0.15},
	{"name": "Coral Commons", "eggs": [C, C, R, C, R], "active": 3,
		"blue": 2, "purple": 1, "dyn": 1, "bigdyn": 0, "jewels": 3, "braid": 0.15},
	{"name": "Eel Alley", "eggs": [R, C, R, R, C], "active": 3,
		"blue": 2, "purple": 1, "dyn": 2, "bigdyn": 0, "jewels": 3, "braid": 0.12},
	{"name": "Shark Shelf", "eggs": [N, R, C, R, N], "active": 3,
		"blue": 2, "purple": 2, "dyn": 2, "bigdyn": 0, "jewels": 3, "braid": 0.15},
	{"name": "Rebound Reef", "eggs": [N, R, N, R, C, N], "active": 4,
		"blue": 3, "purple": 2, "dyn": 2, "bigdyn": 1, "jewels": 3, "braid": 0.17},
	{"name": "Starfish Crossing", "eggs": [X, R, N, C, R], "active": 3,
		"blue": 2, "purple": 2, "dyn": 2, "bigdyn": 1, "jewels": 3, "braid": 0.15},
	{"name": "The Trench", "eggs": [N, X, R, N, R, X], "active": 4,
		"blue": 3, "purple": 2, "dyn": 2, "bigdyn": 2, "jewels": 4, "braid": 0.12},
	{"name": "Bubble Trouble", "eggs": [X, N, X, R, N, X], "active": 4,
		"blue": 3, "purple": 3, "dyn": 2, "bigdyn": 2, "jewels": 4, "braid": 0.15},
]


static func get_round(n: int) -> Dictionary:
	var base: Dictionary = ROUNDS[(n - 1) % ROUNDS.size()].duplicate(true)
	var lap := floori(float(n - 1) / ROUNDS.size())
	base["round"] = n
	base["lap"] = lap
	base["speed_mult"] = 1.0 + 0.12 * lap
	base["seed"] = 1996 + n * 7919
	base["bonus"] = 5000 + 500 * mini(n, 10)
	return base
