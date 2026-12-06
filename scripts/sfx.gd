extends Node
## Audio manager (autoload "Sfx"). All sounds are synthesized offline by
## tools/gen_audio.py into res://audio; nothing is downloaded.

const NAMES := [
	"push", "pop", "stop", "boing", "squish", "splat", "egg", "hatch", "hatch_warn",
	"windup", "nibble", "trap_charge", "trap_fire", "trapped", "capture", "boom", "boom_big",
	"fuse", "fuse_light", "death", "crushed", "letter", "powerup", "jewel", "jewel_bonus",
	"round_start", "round_clear", "tick", "coin", "hurry", "beep", "wall", "select",
	"game_over", "extra_life", "whiff", "clunk", "air", "multiplier", "go",
]
const VOICES := 24

var streams := {}
var voices: Array[AudioStreamPlayer] = []
var music: AudioStreamPlayer
var muted := false
## Attract mode plays silently under the title music.
var muted_sfx := false
var _next := 0
var _recent := {}


func _ready() -> void:
	process_mode = Node.PROCESS_MODE_ALWAYS
	for n in NAMES:
		var path := "res://audio/%s.wav" % n
		if ResourceLoader.exists(path):
			streams[n] = load(path)
	for i in VOICES:
		var p := AudioStreamPlayer.new()
		add_child(p)
		voices.append(p)
	music = AudioStreamPlayer.new()
	music.volume_db = -9.0
	add_child(music)
	if ClassDB.class_exists("AudioEffectHardLimiter"):
		var lim = ClassDB.instantiate("AudioEffectHardLimiter")
		AudioServer.add_bus_effect(0, lim)
	else:
		AudioServer.add_bus_effect(0, AudioEffectLimiter.new())


func play(n: String, vol_db: float = 0.0, pitch: float = 1.0) -> void:
	if muted_sfx or not streams.has(n):
		return
	# Don't stack the exact same sound within one frame.
	var now := Time.get_ticks_msec()
	if _recent.get(n, -100) > now - 25:
		return
	_recent[n] = now
	var p: AudioStreamPlayer = voices[_next]
	_next = (_next + 1) % VOICES
	p.stream = streams[n]
	p.volume_db = vol_db
	p.pitch_scale = clampf(pitch, 0.25, 4.0)
	p.play()


func play_music(n: String, pitch: float = 1.0) -> void:
	var path := "res://audio/%s.wav" % n
	if not ResourceLoader.exists(path):
		return
	var s: AudioStreamWAV = load(path)
	if s.loop_mode == AudioStreamWAV.LOOP_DISABLED:
		s.loop_mode = AudioStreamWAV.LOOP_FORWARD
		s.loop_begin = 0
		s.loop_end = int(s.get_length() * s.mix_rate)
	if music.stream != s:
		music.stream = s
		music.play()
	elif not music.playing:
		music.play()
	music.pitch_scale = pitch


func set_music_pitch(pitch: float) -> void:
	music.pitch_scale = pitch


func stop_music() -> void:
	music.stop()


func toggle_mute() -> void:
	muted = not muted
	AudioServer.set_bus_mute(0, muted)
