#!/usr/bin/env python3
"""Synthesize every sound effect and both music loops for the game.

Pure standard-library Python: oscillators, envelopes, one-pole filters and a
tiny sequencer. Output: 16-bit mono WAVs in ../audio. Music files carry a
`smpl` loop chunk so Godot imports them as seamless loops.

    python3 tools/gen_audio.py
"""
import math
import os
import random
import struct

SR = 44100
TAU = math.pi * 2.0
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "audio")
rnd = random.Random(1996)


# ------------------------------------------------------------------ basics

def buf(dur):
    return [0.0] * int(dur * SR)


def mix(dst, src, at=0.0, gain=1.0):
    o = int(at * SR)
    if o + len(src) > len(dst):
        dst.extend([0.0] * (o + len(src) - len(dst)))
    n = len(src)
    for i in range(n):
        dst[o + i] += src[i] * gain
    return dst


def osc(kind, ph):
    p = ph % 1.0
    if kind == "sine":
        return math.sin(TAU * p)
    if kind == "tri":
        return 4.0 * abs(p - 0.5) - 1.0
    if kind == "saw":
        return 2.0 * p - 1.0
    if kind == "square":
        return 1.0 if p < 0.5 else -1.0
    if kind == "pulse":
        return 1.0 if p < 0.25 else -1.0
    return 0.0


def tone(dur, f0, f1=None, kind="sine", attack=0.004, decay=8.0, shape=1.0,
         vib=0.0, vib_rate=0.0, vib_grow=False, hold=0.0):
    n = int(dur * SR)
    out = [0.0] * n
    ph = 0.0
    f1 = f0 if f1 is None else f1
    for i in range(n):
        t = i / SR
        u = i / max(1, n - 1)
        f = f0 + (f1 - f0) * (u ** shape)
        if vib:
            depth = vib * (u if vib_grow else 1.0)
            f *= 1.0 + depth * math.sin(TAU * vib_rate * t)
        ph += f / SR
        a = min(1.0, t / attack) if attack > 0 else 1.0
        e = 1.0 if t < hold else math.exp(-(t - hold) * decay)
        tail = min(1.0, (n - i) / (0.004 * SR))
        out[i] = osc(kind, ph) * a * e * tail
    return out


def noise(dur, attack=0.002, decay=10.0):
    n = int(dur * SR)
    out = [0.0] * n
    for i in range(n):
        t = i / SR
        a = min(1.0, t / attack) if attack > 0 else 1.0
        tail = min(1.0, (n - i) / (0.004 * SR))
        out[i] = (rnd.random() * 2.0 - 1.0) * a * math.exp(-t * decay) * tail
    return out


def lowpass(x, fc0, fc1=None):
    fc1 = fc0 if fc1 is None else fc1
    y = 0.0
    out = [0.0] * len(x)
    n = len(x)
    for i in range(n):
        fc = fc0 + (fc1 - fc0) * (i / max(1, n - 1))
        a = 1.0 - math.exp(-TAU * fc / SR)
        y += a * (x[i] - y)
        out[i] = y
    return out


def highpass(x, fc):
    lp = lowpass(x, fc)
    return [a - b for a, b in zip(x, lp)]


def bandpass(x, lo, hi, hi1=None):
    return highpass(lowpass(x, hi, hi1), lo)


def gain(x, g):
    return [v * g for v in x]


def am(x, rate, depth):
    return [v * (1.0 - depth + depth * (0.5 + 0.5 * math.sin(TAU * rate * i / SR))) for i, v in enumerate(x)]


def normalize(x, peak=0.9):
    m = max((abs(v) for v in x), default=0.0)
    if m < 1e-9:
        return x
    return [v * peak / m for v in x]


def softclip(x, drive=1.0):
    return [math.tanh(v * drive) for v in x]


def midi(n):
    return 440.0 * 2.0 ** ((n - 69) / 12.0)


def write(name, x, loop=False, peak=0.9):
    x = normalize(x, peak)
    data = b"".join(struct.pack("<h", int(max(-1.0, min(1.0, v)) * 32767)) for v in x)
    chunks = []
    fmt = struct.pack("<HHIIHH", 1, 1, SR, SR * 2, 2, 16)
    chunks.append(b"fmt " + struct.pack("<I", len(fmt)) + fmt)
    chunks.append(b"data" + struct.pack("<I", len(data)) + data)
    if loop:
        smpl = struct.pack("<IIIIIIIII", 0, 0, int(1e9 / SR), 60, 0, 0, 0, 1, 0)
        smpl += struct.pack("<IIIIII", 0, 0, 0, len(x) - 1, 0, 0)
        chunks.append(b"smpl" + struct.pack("<I", len(smpl)) + smpl)
    body = b"WAVE" + b"".join(chunks)
    with open(os.path.join(OUT, name + ".wav"), "wb") as f:
        f.write(b"RIFF" + struct.pack("<I", len(body)) + body)
    print(f"  {name:14s} {len(x) / SR:6.2f}s")


# ------------------------------------------------------------- instruments

def marimba(f, dur=0.5, vel=1.0):
    a = tone(dur, f, decay=7.0, attack=0.002)
    b = tone(dur, f * 4.0, decay=28.0, attack=0.001)
    c = tone(dur, f * 10.0, decay=60.0, attack=0.0005)
    return [(x + 0.35 * y + 0.08 * z) * vel for x, y, z in zip(a, b, c)]


def pluck_bass(f, dur=0.4, vel=1.0):
    a = tone(dur, f, kind="tri", decay=5.0, attack=0.003)
    s = lowpass(tone(dur, f, kind="saw", decay=9.0, attack=0.003), 900, 250)
    return [(x * 0.8 + y * 0.6) * vel for x, y in zip(a, s)]


def stab(freqs, dur=0.16, vel=1.0):
    out = buf(dur)
    for f in freqs:
        mix(out, lowpass(tone(dur, f, kind="pulse", decay=16.0, attack=0.002), 2400, 900), gain=0.3)
    return gain(out, vel)


def pad(freqs, dur, vel=1.0):
    out = buf(dur)
    for f in freqs:
        for det in (-0.004, 0.004):
            out = mix(out, tone(dur, f * (1 + det), kind="saw", attack=0.25, decay=0.6), gain=0.12)
    out = lowpass(out, 1100)
    n = len(out)
    rel = int(0.3 * SR)
    for i in range(max(0, n - rel), n):
        out[i] *= (n - i) / rel
    return gain(out, vel)


def kick(vel=1.0):
    x = tone(0.28, 140, 42, decay=11.0, shape=0.35, attack=0.001)
    c = lowpass(noise(0.02, decay=120.0), 3000)
    return gain(mix(x, c, gain=0.6), vel)


def clap(vel=1.0):
    out = buf(0.25)
    for k, off in enumerate((0.0, 0.011, 0.022)):
        mix(out, bandpass(noise(0.2, decay=28.0 if k == 2 else 70.0), 800, 3200), at=off, gain=0.7)
    return gain(out, vel)


def shaker(vel=1.0):
    return gain(highpass(noise(0.06, attack=0.006, decay=60.0), 5000), vel)


def blip(f, dur=0.08, vel=1.0):
    return gain(tone(dur, f, f * 1.5, decay=30.0), vel)


# ----------------------------------------------------------------- effects

def sfx():
    s = {}

    x = tone(0.2, 150, 540, decay=14.0, shape=0.55)
    mix(x, lowpass(noise(0.16, decay=22.0), 1600), gain=0.3)
    s["push"] = x

    x = tone(0.07, 1100, 2400, decay=45.0, shape=0.5)
    mix(x, highpass(noise(0.02, decay=200.0), 3000), gain=0.6)
    mix(x, tone(0.05, 1900, 2600, decay=60.0), at=0.025, gain=0.4)
    s["pop"] = x

    x = tone(0.22, 280, 115, decay=16.0, shape=0.4)
    mix(x, tone(0.12, 70, 55, decay=25.0), gain=0.8)
    mix(x, lowpass(noise(0.05, decay=60.0), 500), gain=0.5)
    s["stop"] = x

    x = tone(0.45, 210, 560, decay=6.0, shape=0.35, vib=0.18, vib_rate=19.0)
    mix(x, tone(0.06, 120, 80, decay=40.0), gain=0.6)
    s["boing"] = x

    sq = bandpass(noise(0.26, decay=12.0), 300, 2600, 500)
    mix(sq, am(tone(0.26, 340, 110, decay=10.0), 32.0, 0.7), gain=0.8)
    mix(sq, tone(0.12, 1320, decay=22.0, kind="tri"), at=0.04, gain=0.35)
    s["squish"] = sq

    x = lowpass(noise(0.22, decay=16.0), 1100, 300)
    mix(x, tone(0.18, 110, 60, decay=18.0), gain=0.9)
    s["splat"] = x

    x = highpass(noise(0.02, decay=250.0), 2000)
    mix(x, highpass(noise(0.02, decay=250.0), 2000), at=0.035)
    mix(x, tone(0.16, 1500, 650, decay=14.0), at=0.04, gain=0.6)
    s["egg"] = x

    x = highpass(noise(0.03, decay=150.0), 1800)
    mix(x, tone(0.2, 280, 760, decay=12.0, shape=0.6), at=0.02, gain=0.9)
    s["hatch"] = x

    x = buf(0.3)
    mix(x, tone(0.03, 1500, decay=90.0), 0.0)
    mix(x, tone(0.03, 1500, decay=90.0), 0.14)
    s["hatch_warn"] = x

    s["windup"] = tone(0.32, 480, 920, decay=4.0, vib=0.05, vib_rate=30.0, attack=0.04)

    x = buf(0.22)
    for k in range(2):
        mix(x, lowpass(noise(0.05, decay=60.0), 1400), at=k * 0.1)
        mix(x, tone(0.04, 300, 180, decay=60.0), at=k * 0.1, gain=0.6)
    s["nibble"] = x

    x = buf(0.6)
    for k in range(7):
        mix(x, blip(600 + k * 140, 0.06), at=k * 0.075, gain=0.5 + k * 0.07)
    s["trap_charge"] = x

    x = highpass(noise(0.06, decay=50.0), 1500)
    mix(x, tone(0.12, 900, 260, decay=18.0), gain=0.9)
    s["trap_fire"] = x

    s["trapped"] = lowpass(tone(0.35, 420, 140, decay=6.0, vib=0.12, vib_rate=14.0), 900)

    x = buf(0.5)
    for f in (523, 659, 784):
        mix(x, tone(0.45, f * 0.85, f, decay=5.0, shape=0.25, vib=0.02, vib_rate=8.0), gain=0.35)
    s["capture"] = x

    def boom(dur, f0, f1, cut):
        x = lowpass(noise(dur, attack=0.002, decay=4.0), cut, 160)
        mix(x, tone(dur * 0.6, f0, f1, decay=5.0, shape=0.4), gain=1.3)
        cr = buf(dur * 0.5)
        for _ in range(40):
            mix(cr, highpass(noise(0.004, decay=900.0), 1500), at=rnd.random() * dur * 0.45, gain=rnd.random())
        mix(x, cr, at=0.05, gain=0.4)
        return softclip(x, 1.6)

    s["boom"] = boom(0.9, 95, 35, 3200)
    big = boom(1.4, 75, 24, 2600)
    mix(big, boom(1.0, 60, 22, 1500), at=0.09, gain=0.7)
    s["boom_big"] = big

    x = buf(0.22)
    for _ in range(14):
        mix(x, highpass(noise(0.004, decay=600.0), 2500), at=rnd.random() * 0.2, gain=rnd.random())
    s["fuse"] = x

    x = bandpass(noise(0.18, decay=14.0), 1200, 6000)
    mix(x, highpass(noise(0.4, attack=0.05, decay=6.0), 4000), at=0.05, gain=0.4)
    s["fuse_light"] = x

    x = tone(0.8, 520, 70, decay=2.2, shape=0.7, vib=0.16, vib_rate=9.0, vib_grow=True)
    mix(x, tone(0.07, 1400, 2400, decay=45.0), at=0.72, gain=0.7)
    s["death"] = x

    x = tone(0.18, 900, 1700, decay=10.0, shape=0.5)
    mix(x, bandpass(noise(0.3, decay=10.0), 400, 2000), at=0.08, gain=0.7)
    mix(x, tone(0.3, 220, 90, decay=9.0), at=0.08, gain=0.8)
    s["crushed"] = x

    x = buf(0.45)
    for k, n in enumerate((84, 88, 91)):
        mix(x, marimba(midi(n), 0.3), at=k * 0.07)
    s["letter"] = x

    x = buf(0.9)
    for k, n in enumerate((72, 76, 79, 84, 88, 91)):
        mix(x, marimba(midi(n), 0.4), at=k * 0.06)
        mix(x, tone(0.4, midi(n) * 2.0, decay=8.0, kind="tri"), at=k * 0.06, gain=0.12)
    s["powerup"] = x

    x = buf(1.0)
    for f, g in ((1568, 0.5), (2349, 0.35), (3136, 0.25), (1572, 0.3)):
        mix(x, tone(0.95, f, decay=4.0, attack=0.001), gain=g)
    s["jewel"] = x

    x = buf(1.7)
    notes = (72, 74, 76, 79, 81, 84, 86, 88, 91, 93)
    for k, n in enumerate(notes):
        mix(x, marimba(midi(n), 0.35), at=k * 0.05, gain=0.8)
    for n in (84, 88, 91, 96):
        mix(x, tone(1.1, midi(n), decay=2.8, attack=0.01), at=0.5, gain=0.25)
    s["jewel_bonus"] = x

    x = buf(1.7)
    seq = ((0.0, 72), (0.15, 76), (0.3, 79), (0.45, 84), (0.75, 79), (0.9, 84), (1.05, 88))
    for at, n in seq:
        mix(x, marimba(midi(n), 0.4), at=at)
    for n in (60, 64, 67):
        mix(x, pad([midi(n)], 0.6), at=1.05, gain=1.6)
    s["round_start"] = x

    x = buf(2.2)
    seq = ((0.0, 72), (0.12, 76), (0.24, 79), (0.36, 84), (0.6, 81), (0.72, 84), (0.84, 88), (1.1, 91))
    for at, n in seq:
        mix(x, marimba(midi(n), 0.5), at=at)
        mix(x, stab([midi(n - 12)], 0.15), at=at, gain=0.6)
    for n in (65, 69, 72, 77):
        mix(x, pad([midi(n)], 1.0), at=1.1, gain=1.6)
    mix(x, kick(), at=1.1, gain=0.6)
    s["round_clear"] = x

    s["tick"] = tone(0.025, 2100, decay=120.0)

    x = tone(0.1, midi(83), kind="square", decay=10.0)
    mix(x, tone(0.3, midi(88), kind="square", decay=9.0), at=0.07)
    s["coin"] = lowpass(x, 5000)

    x = buf(0.9)
    for k in range(4):
        mix(x, lowpass(tone(0.18, 880 if k % 2 == 0 else 660, kind="square", decay=3.0), 3000), at=k * 0.2, gain=0.6)
    s["hurry"] = x

    s["beep"] = tone(0.07, 1000, decay=25.0)

    x = am(tone(0.5, 70, 55, decay=5.0), 13.0, 0.8)
    mix(x, lowpass(noise(0.08, decay=40.0), 600), gain=0.7)
    s["wall"] = x

    s["select"] = tone(0.09, 660, 990, decay=20.0, kind="tri")

    x = buf(2.0)
    for k, (n, d) in enumerate(((72, 0.35), (71, 0.35), (70, 0.35), (69, 0.9))):
        mix(x, marimba(midi(n), d + 0.3), at=k * 0.32)
        mix(x, tone(d + 0.2, midi(n - 12), kind="tri", decay=3.0), at=k * 0.32, gain=0.4)
    s["game_over"] = x

    x = buf(1.1)
    for k, n in enumerate((76, 79, 88, 84, 86, 91)):
        mix(x, lowpass(tone(0.2, midi(n), kind="square", decay=8.0), 4500), at=k * 0.09, gain=0.6)
    s["extra_life"] = x

    s["whiff"] = bandpass(noise(0.12, attack=0.03, decay=20.0), 600, 2400)

    x = tone(0.12, 190, 170, decay=30.0)
    mix(x, tone(0.08, 270, decay=40.0), gain=0.6)
    mix(x, lowpass(noise(0.03, decay=100.0), 1200), gain=0.4)
    s["clunk"] = x

    s["air"] = tone(0.2, 380, 900, decay=10.0, shape=0.6, vib=0.05, vib_rate=25.0)

    x = buf(0.9)
    for k, n in enumerate((67, 72, 76, 79, 84)):
        mix(x, stab([midi(n), midi(n + 7)], 0.2), at=k * 0.07)
    for n in (72, 79, 84):
        mix(x, tone(0.5, midi(n), kind="saw", decay=4.0), at=0.35, gain=0.15)
    s["multiplier"] = lowpass(x, 5000)

    x = tone(0.45, 1200, decay=5.0)
    mix(x, tone(0.45, 1800, decay=6.0), gain=0.6)
    mix(x, tone(0.45, 2400, decay=9.0), gain=0.3)
    s["go"] = x
    return s


# ------------------------------------------------------------------- music

F, G, A, Bb, C, D, E = 65, 67, 69, 70, 72, 74, 76
CHORDS = {
    "F": (53, 57, 60), "Dm": (50, 53, 57), "Bb": (46, 50, 53), "C": (48, 52, 55),
    "Am": (45, 48, 52), "Gm": (43, 46, 50),
}
PROG = ["F", "Dm", "Bb", "C", "F", "Am", "Bb", "C", "F", "Dm", "Bb", "C", "F", "Dm", "Bb", "F"]

MEL_A = [
    (0, .5, 72), (.5, .5, 69), (1, .5, 72), (1.5, .5, 77), (2.5, .5, 76), (3, 1, 74),
    (4, .5, 74), (4.5, .5, 77), (5, .5, 81), (5.5, 1, 79), (7, .5, 77), (7.5, .5, 76),
    (8, 1, 74), (9, .5, 70), (9.5, .5, 74), (10, 1, 77), (11, .5, 76), (11.5, .5, 74),
    (12, 1.5, 72), (13.5, .5, 76), (14, .5, 79), (14.5, .5, 76), (15, 1, 72),
    (16, .5, 77), (16.5, .5, 81), (17, .5, 84), (17.5, 1, 81), (19, .5, 79), (19.5, .5, 77),
    (20, 1, 76), (21, .5, 72), (21.5, .5, 76), (22, 1, 81), (23, 1, 79),
    (24, .5, 77), (24.5, .5, 74), (25, .5, 70), (25.5, .5, 74), (26, 1, 77), (27, .5, 79), (27.5, .5, 81),
    (28, 1.5, 79), (29.5, .5, 76), (30, 2, 72),
]
MEL_B = [
    (0, .5, 84), (.5, .5, 81), (1, .5, 77), (1.5, .5, 81), (2, 1, 84), (3, 1, 81),
    (4, .5, 81), (4.5, .5, 77), (5, .5, 74), (5.5, .5, 77), (6, 1, 81), (7, 1, 77),
    (8, 1, 74), (9, .5, 77), (9.5, .5, 74), (10, .5, 70), (10.5, .5, 74), (11, 1, 77),
    (12, .5, 76), (12.5, .5, 79), (13, .5, 84), (13.5, .5, 79), (14, 1, 76), (15, 1, 72),
    (16, .5, 84), (16.5, .5, 81), (17, .5, 77), (17.5, .5, 81), (18, 1, 84), (19, 1, 81),
    (20, .5, 81), (20.5, .5, 77), (21, .5, 74), (21.5, .5, 77), (22, 1, 81), (23, 1, 77),
    (24, 1, 74), (25, 1, 77), (26, .5, 79), (26.5, .5, 76), (27, 1, 72),
    (28, 2, 77), (30, .5, 72), (30.5, .5, 74), (31, 1, 76),
]


def music_main():
    bpm = 126.0
    beat = 60.0 / bpm
    bars = len(PROG)
    total = bars * 4 * beat
    out = buf(total + 2.0)
    for bar, name in enumerate(PROG):
        t0 = bar * 4 * beat
        ch = CHORDS[name]
        if bar == 14:
            halves = [(0, CHORDS["Bb"]), (2, CHORDS["C"])]
        else:
            halves = [(0, ch)]
        for start, chord in halves:
            mix(out, pad([midi(n + 12) for n in chord], (4 - start if len(halves) == 1 else 2) * beat + 0.3), at=t0 + start * beat, gain=0.5)
        root = ch[0] - 12
        for at, d, n in ((0, .75, root), (1.5, .5, root + 12), (2, .5, root + 7), (3, .5, root), (3.5, .5, root + 10 if bar % 2 else root + 12)):
            mix(out, pluck_bass(midi(n), d * beat + 0.1), at=t0 + at * beat, gain=0.55)
        for k in range(4):
            c = halves[-1][1] if (len(halves) > 1 and k >= 2) else halves[0][1]
            mix(out, stab([midi(n + 12) for n in c], 0.14), at=t0 + (k + 0.5) * beat, gain=0.35)
        for k in (0, 2):
            mix(out, kick(), at=t0 + k * beat, gain=0.55)
        if bar % 2 == 1:
            mix(out, kick(0.6), at=t0 + 2.5 * beat, gain=0.55)
        for k in (1, 3):
            mix(out, clap(), at=t0 + k * beat, gain=0.32)
        for k in range(16):
            mix(out, shaker(1.0 if k % 2 else 0.55), at=t0 + k * 0.25 * beat, gain=0.12)
        if bar % 4 == 3:
            for k in range(4):
                mix(out, blip(900 + k * 220, 0.06), at=t0 + (3 + k * 0.25) * beat, gain=0.12)
    for half, mel in ((0, MEL_A), (8, MEL_B)):
        for at, d, n in mel:
            t = (half * 4 + at) * beat
            mix(out, marimba(midi(n), d * beat + 0.35), at=t, gain=0.5)
            mix(out, tone(d * beat + 0.1, midi(n), kind="tri", attack=0.01, decay=3.0), at=t, gain=0.08)
    # Wrap the tail past the loop point back onto the start for a seamless loop.
    n = int(total * SR)
    for i in range(len(out) - n):
        out[i] += out[n + i]
    return softclip(out[:n], 0.9)


def music_title():
    bpm = 96.0
    beat = 60.0 / bpm
    prog = PROG[:8]
    total = len(prog) * 4 * beat
    out = buf(total + 2.5)
    for bar, name in enumerate(prog):
        t0 = bar * 4 * beat
        ch = CHORDS[name]
        mix(out, pad([midi(n + 12) for n in ch] + [midi(ch[0])], 4 * beat + 0.6), at=t0, gain=0.6)
        mix(out, pluck_bass(midi(ch[0] - 12), 1.5 * beat), at=t0, gain=0.5)
        mix(out, pluck_bass(midi(ch[0] - 5), 1.0 * beat), at=t0 + 2.5 * beat, gain=0.35)
        for k in range(8):
            mix(out, shaker(1.0 if k % 2 else 0.5), at=t0 + k * 0.5 * beat, gain=0.08)
        for k in range(4):
            arp = ch[k % 3] + 24
            mix(out, marimba(midi(arp), 0.4), at=t0 + (k + 0.5) * beat, gain=0.16)
    for at, d, n in MEL_A:
        mix(out, marimba(midi(n), d * beat + 0.5), at=at * beat, gain=0.45)
    for k in range(10):
        mix(out, blip(800 + rnd.random() * 900, 0.07), at=rnd.random() * total, gain=0.06)
    n = int(total * SR)
    for i in range(len(out) - n):
        out[i] += out[n + i]
    return softclip(out[:n], 0.9)


def main():
    os.makedirs(OUT, exist_ok=True)
    print("effects:")
    for name, x in sfx().items():
        write(name, x)
    print("music:")
    write("music_title", music_title(), loop=True, peak=0.8)
    write("music_main", music_main(), loop=True, peak=0.8)


if __name__ == "__main__":
    main()
