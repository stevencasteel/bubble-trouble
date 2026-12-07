/**
 * src/audio/engine.ts — Web Audio graph, asset loading, one-shot voices and
 * the seamless music player (owner: audio agent).
 *
 *   voices ─► sfx bus ─────┐
 *   voices ─► ui bus ──────┤
 *   jingles ─► jingle bus ─┤
 *   music (main + hurry layer) ─► muffle LPF ─► state gain ─► duck ─► dip ─► music bus ─┤
 *   ambience ─► ambience bus ─┤
 *                             └► master (mute) ─► glue compressor ─► limiter ─► out
 *
 * Loops: the manifest gives loopStart/loopEnd around one exact musical period
 * padded with periodic content (see tools/gen_audio.mjs), so
 * AudioBufferSourceNode.loop between them is seamless in Chrome, Firefox and
 * Safari regardless of MP3 decoder delay. A biome loop and its hurry layer
 * start at the same instant with the same playbackRate automation, so they
 * stay sample-locked. Each track remembers where it was stopped and resumes
 * there (snapped to a 4-bar phrase), so a biome heard again later does not
 * restart from bar 1.
 *
 * Memory: at boot only the one-shots, the title loop and the ambience are
 * decoded; the biome loops (about 16 MB of PCM each with their layer) are
 * decoded when the game is about to need them (prepare()) and dropped again
 * when no longer wanted (retain()). Their MP3 bytes stay cached.
 */

import { DEFAULT_MIX, HURRY_RATE, MIX, type SoundMix } from './mix';

export interface SoundInfo {
  file: string;
  dur: number;
  ch: number;
  kind: string;
}
export interface LoopInfo {
  file: string;
  loopStart: number;
  loopEnd: number;
  bpm: number;
  bars: number;
  beatsPerBar: number;
  layerOf?: string;
  ch?: number;
}
export interface AudioManifest {
  version: number;
  sampleRate: number;
  sounds: Record<string, SoundInfo>;
  music: Record<string, LoopInfo>;
}

interface Decoded {
  buffer: AudioBuffer;
  /** Leading decoder delay / silence to skip (seconds). */
  offset: number;
}

interface Voice {
  name: string;
  src: AudioBufferSourceNode;
  gain: GainNode;
  start: number;
  end: number;
  choke?: string;
}

interface MusicVoice {
  track: string;
  main: AudioBufferSourceNode;
  layer: AudioBufferSourceNode | null;
  out: GainNode;
  layerGain: GainNode | null;
  /** Playhead model (seconds of music within the period) for resume. */
  anchor: { t: number; pos: number; r0: number; r1: number; t1: number };
  period: number;
}

export interface PlayRequest {
  volume?: number;
  pitch?: number;
  pan?: number;
  /** Seconds from now. */
  delay?: number;
  /** Skip the per-sound pitch jitter (melodic uses). */
  exact?: boolean;
}

const BASE = `${import.meta.env.BASE_URL}assets/audio/`;
const dbToGain = (db: number) => 10 ** (db / 20);

type AudioContextCtor = typeof AudioContext;

export class AudioEngine {
  ctx: AudioContext | null = null;
  private manifest: AudioManifest | null = null;
  private bytes = new Map<string, Promise<ArrayBuffer | null>>();
  private decoded = new Map<string, Decoded>();
  private decoding = new Map<string, Promise<Decoded | null>>();
  private preCtx: BaseAudioContext | null = null;

  private master!: GainNode;
  private buses!: Record<'sfx' | 'ui' | 'jingle', GainNode>;
  private musicFilter!: BiquadFilterNode;
  private musicState!: GainNode;
  private musicDuck!: GainNode;
  private musicDip!: GainNode;
  private musicBus!: GainNode;
  private ambBus!: GainNode;
  private canPan = false;
  private meterNode: AnalyserNode | null = null;
  private meterBuf: Float32Array<ArrayBuffer> | null = null;
  private meterStat = { peak: 0, clips: 0, frames: 0 };

  private voices: Voice[] = [];
  private lastStart = new Map<string, number>();
  private musicVoice: MusicVoice | null = null;
  private ambVoice: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private rate = 1;
  private layerOn = false;
  private duckUntil = 0;
  private duckDepth = 0;
  private lastCut = -1;
  private lastLevel = -1;
  /** Where each track was stopped (seconds into its period). */
  private savedPos = new Map<string, number>();
  private fxPaused = false;

  muted: boolean;
  private resuming = false;
  /** Plays per sound name (debug / tests). */
  readonly counts: Record<string, number> = {};
  readonly errors: string[] = [];
  manifestReady: Promise<void>;

  constructor(muted: boolean) {
    this.muted = muted;
    this.manifestReady = this.loadManifest();
  }

  // ------------------------------------------------------------ loading

  private async loadManifest(): Promise<void> {
    try {
      const res = await fetch(`${BASE}manifest.json`, { cache: 'no-cache' });
      if (!res.ok) return;
      const m = (await res.json()) as AudioManifest;
      if (!m || typeof m !== 'object' || !m.sounds) return;
      this.manifest = m;
    } catch {
      return;
    }
    // Pre-decode off the gesture with an OfflineAudioContext (no autoplay
    // warning) so the first key press already has sound and music.
    try {
      const Off = (window.OfflineAudioContext ?? (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext }).webkitOfflineAudioContext) as
        | typeof OfflineAudioContext
        | undefined;
      if (Off) this.preCtx = new Off(1, 1, this.manifest.sampleRate || 48000);
    } catch {
      this.preCtx = null;
    }
    const m = this.manifest;
    // Biome loops are decoded on demand (prepare()); their bytes are fetched now.
    const order = [
      ...Object.keys(m.sounds).filter((k) => m.sounds[k].kind !== 'jingle'),
      'title',
      ...Object.keys(m.sounds).filter((k) => m.sounds[k].kind === 'jingle'),
      'ambience',
    ];
    const seen = new Set<string>();
    const queue = order.filter((k) => (m.sounds[k] || m.music[k]) && !seen.has(k) && seen.add(k));
    let i = 0;
    const worker = async () => {
      while (i < queue.length) {
        const k = queue[i++];
        await this.decode(k);
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    for (const k of Object.keys(m.music)) void this.fetchBytes(m.music[k].file);
  }

  /** Decode these (loops the game is about to need). Safe to call every frame. */
  prepare(names: readonly string[]): void {
    if (!this.manifest) return;
    for (const n of names) if (!this.decoded.has(n) && !this.decoding.has(n) && this.fileOf(n)) void this.decode(n);
  }

  /**
   * Drop decoded music loops that are not in `keep` (nor playing), so only
   * the current and the next biome sit in memory. A source still fading out
   * keeps its own reference to the buffer until it stops.
   */
  retain(keep: ReadonlySet<string>): void {
    const m = this.manifest;
    if (!m) return;
    const mv = this.musicVoice;
    for (const k of [...this.decoded.keys()]) {
      if (!m.music[k] || k === 'ambience' || keep.has(k)) continue;
      if (mv && (k === mv.track || k === `hurry_${mv.track}`)) continue;
      this.decoded.delete(k);
    }
  }

  /** Names of the decoded music loops (tests). */
  get decodedLoops(): string[] {
    const m = this.manifest;
    return m ? [...this.decoded.keys()].filter((k) => !!m.music[k]) : [];
  }

  private fileOf(name: string): string | null {
    const m = this.manifest;
    if (!m) return null;
    return m.sounds[name]?.file ?? m.music[name]?.file ?? null;
  }

  private fetchBytes(file: string): Promise<ArrayBuffer | null> {
    let p = this.bytes.get(file);
    if (!p) {
      p = fetch(BASE + file)
        .then((r) => (r.ok ? r.arrayBuffer() : null))
        .catch(() => null);
      this.bytes.set(file, p);
    }
    return p;
  }

  /** Decode (once) with the pre-decode context or the live context. */
  decode(name: string): Promise<Decoded | null> {
    const have = this.decoded.get(name);
    if (have) return Promise.resolve(have);
    let p = this.decoding.get(name);
    if (p) return p;
    const file = this.fileOf(name);
    if (!file) return Promise.resolve(null);
    p = (async () => {
      const bytes = await this.fetchBytes(file);
      if (!bytes) return null;
      const dctx = this.preCtx ?? this.ctx;
      if (!dctx) return null;
      try {
        const buffer = await decodeCompat(dctx, bytes.slice(0));
        const loop = this.manifest?.music[name];
        if (loop) blendSeam(buffer, loop);
        const dec: Decoded = { buffer, offset: loop ? 0 : leadingSilence(buffer) };
        this.decoded.set(name, dec);
        return dec;
      } catch (err) {
        // Pre-decode failed (very old Safari): retry later with the live context.
        if (dctx === this.preCtx && this.ctx) {
          try {
            const buffer = await decodeCompat(this.ctx, bytes.slice(0));
            const loop = this.manifest?.music[name];
            if (loop) blendSeam(buffer, loop);
            const dec: Decoded = { buffer, offset: loop ? 0 : leadingSilence(buffer) };
            this.decoded.set(name, dec);
            return dec;
          } catch {
            // fall through
          }
        }
        this.errors.push(`${name}: ${String(err)}`);
        return null;
      } finally {
        this.decoding.delete(name);
      }
    })();
    this.decoding.set(name, p);
    return p;
  }

  has(name: string): boolean {
    return this.decoded.has(name);
  }

  hasLoop(name: string): boolean {
    return !!this.manifest?.music[name];
  }

  // ------------------------------------------------------------ context

  /** Create/resume the context. Must be called from a user gesture. */
  unlock(): void {
    if (!this.ctx) {
      const Ctor = (window.AudioContext ?? (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext) as AudioContextCtor | undefined;
      if (!Ctor) return;
      try {
        this.ctx = new Ctor({ latencyHint: 'interactive' });
      } catch {
        try {
          this.ctx = new Ctor();
        } catch {
          return;
        }
      }
      this.build();
      if (!this.preCtx) {
        // No offline context: decode everything now with the live one.
        void this.manifestReady.then(() => {
          for (const k of [...Object.keys(this.manifest?.sounds ?? {}), 'title', 'ambience']) void this.decode(k);
        });
      }
    }
    const ctx = this.ctx;
    if (ctx.state !== 'running' && !this.muted) {
      // Sounds requested by this same gesture (start jingle, UI confirm) are
      // scheduled now and come out as soon as the resume lands (Safari
      // creates the context suspended even inside a gesture).
      this.resuming = true;
      void ctx
        .resume()
        .catch(() => undefined)
        .finally(() => {
          this.resuming = false;
        });
    }
    // iOS: start a silent buffer inside the gesture to fully unlock output.
    try {
      const b = ctx.createBuffer(1, 1, ctx.sampleRate);
      const s = ctx.createBufferSource();
      s.buffer = b;
      s.connect(ctx.destination);
      s.start(0);
    } catch {
      // ignore
    }
  }

  get running(): boolean {
    return !!this.ctx && this.ctx.state === 'running';
  }

  /**
   * Sound is wanted but the output is not running: no context yet (no
   * gesture so far) or one the browser keeps suspended (it was created by a
   * gamepad press or Escape, which do not count as user activation). The app
   * can show a "click or tap for sound" hint while this is true; the next
   * pointer or key gesture unlocks it.
   */
  get blocked(): boolean {
    if (this.muted) return false;
    if (typeof document !== 'undefined' && document.hidden) return false;
    return !this.ctx || (this.ctx.state !== 'running' && !this.resuming);
  }

  /** Running, or about to run (resume pending from a gesture). */
  private get live(): boolean {
    return !!this.ctx && (this.ctx.state === 'running' || this.resuming);
  }

  private build(): void {
    const ctx = this.ctx!;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -16;
    comp.knee.value = 10;
    comp.ratio.value = 3;
    comp.attack.value = 0.006;
    comp.release.value = 0.2;
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -2.5;
    lim.knee.value = 0;
    lim.ratio.value = 20;
    lim.attack.value = 0.001;
    lim.release.value = 0.09;
    this.master = ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.92;
    this.master.connect(comp);
    comp.connect(lim);
    lim.connect(ctx.destination);
    this.limiterOut = lim;

    const bus = (g: number) => {
      const n = ctx.createGain();
      n.gain.value = g;
      n.connect(this.master);
      return n;
    };
    this.buses = { sfx: bus(1), ui: bus(0.9), jingle: bus(0.95) };
    this.musicBus = bus(1);
    this.ambBus = bus(1);
    this.musicDip = ctx.createGain();
    this.musicDip.connect(this.musicBus);
    this.musicDuck = ctx.createGain();
    this.musicDuck.connect(this.musicDip);
    this.musicState = ctx.createGain();
    this.musicState.connect(this.musicDuck);
    this.musicFilter = ctx.createBiquadFilter();
    this.musicFilter.type = 'lowpass';
    this.musicFilter.frequency.value = 20000;
    this.musicFilter.Q.value = 0.6;
    this.musicFilter.connect(this.musicState);
    this.canPan = typeof ctx.createStereoPanner === 'function';
  }

  private limiterOut: AudioNode | null = null;

  /**
   * Debug output meter (window.__audio.meter): `on` starts it (taps the
   * limiter output); every call samples the latest block and returns the
   * running peak and the number of samples at or above full scale.
   */
  meter(on?: boolean): { peak: number; peakDb: number; clips: number; frames: number } {
    const ctx = this.ctx;
    if (on && ctx && this.limiterOut && !this.meterNode) {
      this.meterNode = ctx.createAnalyser();
      this.meterNode.fftSize = 2048;
      this.limiterOut.connect(this.meterNode);
      this.meterBuf = new Float32Array(this.meterNode.fftSize);
      this.meterStat = { peak: 0, clips: 0, frames: 0 };
    }
    if (on === false && this.meterNode) {
      try {
        this.limiterOut?.disconnect(this.meterNode);
      } catch {
        // ignore
      }
      this.meterNode = null;
    }
    this.sampleMeter();
    const p = this.meterStat.peak;
    return { ...this.meterStat, peakDb: p > 0 ? +(20 * Math.log10(p)).toFixed(2) : -Infinity };
  }

  /** Called every frame while the meter is on. */
  sampleMeter(): void {
    const n = this.meterNode;
    const b = this.meterBuf;
    if (!n || !b) return;
    n.getFloatTimeDomainData(b);
    const st = this.meterStat;
    st.frames++;
    for (let i = 0; i < b.length; i++) {
      const v = Math.abs(b[i]);
      if (v > st.peak) st.peak = v;
      if (v >= 0.999) st.clips++;
    }
  }

  setMuted(m: boolean): void {
    this.muted = m;
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setTargetAtTime(m ? 0 : 0.92, t, 0.03);
    if (!m && ctx.state === 'suspended') void ctx.resume().catch(() => undefined);
  }

  /** Page hidden: stop burning CPU/battery. */
  suspend(): void {
    if (this.ctx && this.ctx.state === 'running') void this.ctx.suspend().catch(() => undefined);
  }
  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended' && !this.muted) void this.ctx.resume().catch(() => undefined);
  }

  // ------------------------------------------------------------ one-shots

  play(name: string, o: PlayRequest = {}): void {
    const ctx = this.ctx;
    if (!ctx || this.muted || !this.live) return;
    const dec = this.decoded.get(name);
    if (!dec) return;
    const mx: SoundMix = MIX[name] ?? DEFAULT_MIX;
    const now = ctx.currentTime;
    const when = now + Math.max(0, o.delay ?? 0);
    // Anti-spam: compare start times both ways (a delayed request may sit in
    // the future) and never move the reference backwards.
    const last = this.lastStart.get(name);
    if (last !== undefined && Math.abs(when - last) < mx.gap) return;
    this.lastStart.set(name, last === undefined ? when : Math.max(last, when));

    // voice limiting: per sound, then per choke group, then global
    this.voices = this.voices.filter((v) => v.end > now);
    const same = this.voices.filter((v) => v.name === name);
    if (same.length >= mx.voices) this.choke(same[0], when);
    if (mx.choke) for (const v of this.voices) if (v.choke === mx.choke && v.name !== name) this.choke(v, when);
    if (this.voices.length >= 40) this.choke(this.voices[0], when);

    const pitchJ = o.exact ? 0 : mx.pitchJ;
    const rate = Math.max(0.25, Math.min(4, (o.pitch ?? 1) * 2 ** (((Math.random() * 2 - 1) * pitchJ) / 12)));
    const vol = (o.volume ?? 1) * dbToGain(mx.db + (Math.random() * 2 - 1) * mx.volJ);
    const src = ctx.createBufferSource();
    src.buffer = dec.buffer;
    src.playbackRate.value = rate;
    const g = ctx.createGain();
    g.gain.value = vol;
    src.connect(g);
    let tail: AudioNode = g;
    if (this.canPan && o.pan && dec.buffer.numberOfChannels === 1) {
      const p = ctx.createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, o.pan));
      g.connect(p);
      tail = p;
    }
    tail.connect(this.buses[mx.bus]);
    src.start(when, dec.offset);
    const dur = (dec.buffer.duration - dec.offset) / rate;
    const v: Voice = { name, src, gain: g, start: when, end: when + dur, choke: mx.choke };
    this.voices.push(v);
    src.onended = () => {
      try {
        tail.disconnect();
        if (tail !== g) g.disconnect();
      } catch {
        // ignore
      }
    };
    this.counts[name] = (this.counts[name] ?? 0) + 1;
    if (mx.duck) this.duck(mx.duck, Math.min(dur, 3.2), when);
  }

  private choke(v: Voice, at: number): void {
    try {
      v.gain.gain.setTargetAtTime(0, at, 0.012);
      v.src.stop(at + 0.08);
    } catch {
      // already stopped
    }
    v.end = 0;
    this.voices = this.voices.filter((x) => x !== v);
  }

  /** Lower the music by `db` for `hold` seconds (jingles). */
  duck(dbAmt: number, hold: number, at?: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const t = Math.max(now, at ?? now);
    const active = this.duckUntil > t;
    const depth = active ? Math.max(this.duckDepth, dbAmt) : dbAmt;
    const end = Math.max(active ? this.duckUntil : 0, t + hold);
    this.duckDepth = depth;
    this.duckUntil = end;
    const g = this.musicDuck.gain;
    g.cancelScheduledValues(now);
    g.setValueAtTime(g.value, now);
    g.setTargetAtTime(dbToGain(-depth), t, 0.035);
    g.setTargetAtTime(1, Math.max(end - 0.1, t + 0.05), 0.35);
  }

  /**
   * Hit-stop: a short, crisp dip of the music (fast attack and release, on
   * its own gain so it never fights the slow jingle duck).
   */
  dip(dbAmt: number, hold: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    const g = this.musicDip.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.setTargetAtTime(dbToGain(-dbAmt), t, 0.008);
    g.setTargetAtTime(1, t + hold, 0.06);
  }

  /** Pause: sfx and jingles still ringing drop under the pause menu. */
  pauseFx(on: boolean): void {
    if (!this.ctx || on === this.fxPaused) return;
    this.fxPaused = on;
    const t = this.ctx.currentTime;
    for (const [bus, base] of [[this.buses.sfx, 1], [this.buses.jingle, 0.95]] as const) {
      bus.gain.cancelScheduledValues(t);
      bus.gain.setValueAtTime(bus.gain.value, t);
      bus.gain.setTargetAtTime(on ? base * 0.35 : base, t, on ? 0.06 : 0.12);
    }
  }

  // ------------------------------------------------------------ music

  get track(): string | null {
    return this.musicVoice?.track ?? null;
  }

  /** Playhead of a music voice at ctx time `t` (seconds into its period). */
  private posAt(mv: MusicVoice, t: number): number {
    const A = mv.anchor;
    let p = A.pos;
    if (t > A.t) {
      const d1 = Math.min(t, A.t1) - A.t;
      p += A.t1 > A.t ? d1 * A.r0 + ((A.r1 - A.r0) * d1 * d1) / (2 * (A.t1 - A.t)) : 0;
      p += Math.max(0, t - Math.max(A.t, A.t1)) * A.r1;
    }
    return ((p % mv.period) + mv.period) % mv.period;
  }

  /** Where `track` should start: its saved playhead snapped to the nearest 4-bar phrase. */
  private resumeAt(track: string, info: LoopInfo): number {
    const saved = this.savedPos.get(track);
    if (saved === undefined || track === 'title') return 0;
    const period = info.loopEnd - info.loopStart;
    const phrase = (60 / info.bpm) * info.beatsPerBar * 4;
    if (!(phrase > 0) || phrase >= period) return 0;
    const at = Math.round(saved / phrase) * phrase;
    return at >= period - 1e-3 ? 0 : at;
  }

  /** Crossfade to `track` (null = fade out). Returns false if the loop is not decoded yet. */
  music(track: string | null, fadeIn = 0.06, fadeOut = 0.8): boolean {
    const ctx = this.ctx;
    if (!ctx) return false;
    if ((this.musicVoice?.track ?? null) === track) return true;
    if (track && !this.decoded.get(track)) {
      void this.decode(track);
      return false;
    }
    const layerName = track ? `hurry_${track}` : '';
    if (track && this.manifest?.music[layerName] && !this.decoded.get(layerName)) {
      void this.decode(layerName);
      return false;
    }
    const now = ctx.currentTime;
    const old = this.musicVoice;
    if (old) {
      this.savedPos.set(old.track, this.posAt(old, now));
      old.out.gain.cancelScheduledValues(now);
      old.out.gain.setValueAtTime(old.out.gain.value, now);
      old.out.gain.setTargetAtTime(0, now, fadeOut / 4);
      try {
        old.main.stop(now + fadeOut + 0.2);
        old.layer?.stop(now + fadeOut + 0.2);
      } catch {
        // ignore
      }
      this.musicVoice = null;
    }
    if (!track) return true;
    const info = this.manifest!.music[track];
    const dec = this.decoded.get(track)!;
    const out = ctx.createGain();
    out.gain.value = 0;
    out.connect(this.musicFilter);
    const when = now + 0.04;
    out.gain.setTargetAtTime(1, when, Math.max(0.005, fadeIn / 3));
    const main = this.loopSource(dec.buffer, info, out);
    let layer: AudioBufferSourceNode | null = null;
    let layerGain: GainNode | null = null;
    const lDec = this.decoded.get(layerName);
    const lInfo = this.manifest!.music[layerName];
    if (lDec && lInfo) {
      layerGain = ctx.createGain();
      layerGain.gain.value = this.layerOn ? 0.9 : 0;
      layerGain.connect(out);
      layer = this.loopSource(lDec.buffer, lInfo, layerGain);
    }
    main.playbackRate.value = this.rate;
    if (layer) layer.playbackRate.value = this.rate;
    const period = info.loopEnd - info.loopStart;
    const pos = this.resumeAt(track, info);
    main.start(when, info.loopStart + pos);
    if (layer && lInfo) {
      // same period (or a divisor of it): the layer stays sample-locked from any start point
      const lp = lInfo.loopEnd - lInfo.loopStart;
      layer.start(when, lInfo.loopStart + (lp > 0 ? pos % lp : 0));
    }
    this.musicVoice = { track, main, layer, out, layerGain, period, anchor: { t: when, pos, r0: this.rate, r1: this.rate, t1: when } };
    return true;
  }

  private loopSource(buffer: AudioBuffer, info: LoopInfo, dest: AudioNode): AudioBufferSourceNode {
    const src = this.ctx!.createBufferSource();
    src.buffer = buffer;
    src.loop = true;
    src.loopStart = info.loopStart;
    src.loopEnd = Math.min(info.loopEnd, buffer.duration);
    src.connect(dest);
    return src;
  }

  /** Hurry: speed both sources up together and bring in the intensity layer. */
  setHurry(on: boolean): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const rate = on ? HURRY_RATE : 1;
    const t = ctx.currentTime;
    if (rate !== this.rate) {
      this.rate = rate;
      const mv = this.musicVoice;
      if (mv) {
        const A = mv.anchor;
        const cur = t >= A.t1 || A.t1 <= A.t ? A.r1 : A.r0 + ((A.r1 - A.r0) * (t - A.t)) / (A.t1 - A.t);
        mv.anchor = { t, pos: this.posAt(mv, t), r0: cur, r1: rate, t1: t + 0.6 };
        // identical automation on both sources keeps them sample-locked
        for (const s of [mv.main, mv.layer]) {
          if (!s) continue;
          s.playbackRate.cancelScheduledValues(t);
          s.playbackRate.setValueAtTime(s.playbackRate.value, t);
          s.playbackRate.linearRampToValueAtTime(rate, t + 0.6);
        }
      }
    }
    if (on !== this.layerOn) {
      this.layerOn = on;
      const lg = this.musicVoice?.layerGain;
      if (lg) {
        lg.gain.cancelScheduledValues(t);
        lg.gain.setTargetAtTime(on ? 0.9 : 0, t, on ? 0.15 : 0.4);
      }
    }
  }

  /** Continuous music shaping: muffle cutoff (Hz) and state gain (linear). */
  shape(cutoff: number, level: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    if (Math.abs(this.lastCut - cutoff) > 1) {
      this.lastCut = cutoff;
      const f = this.musicFilter.frequency;
      f.cancelScheduledValues(t);
      f.setValueAtTime(f.value, t);
      f.setTargetAtTime(cutoff, t, 0.12);
    }
    if (Math.abs(this.lastLevel - level) > 1e-3) {
      this.lastLevel = level;
      const g = this.musicState.gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.setTargetAtTime(level, t, 0.15);
    }
  }

  /** Music shaping snapshot for window.__audio (tests). */
  get musicInfo(): { rate: number; layer: boolean; cutoff: number; level: number; voices: number; pos: number; saved: Record<string, number>; decoded: string[]; duck: number; sfxBus: number } {
    const mv = this.musicVoice;
    const pos = mv && this.ctx ? +this.posAt(mv, this.ctx.currentTime).toFixed(3) : -1;
    return {
      rate: +this.rate.toFixed(4),
      layer: this.layerOn,
      cutoff: this.lastCut,
      level: this.lastLevel,
      voices: this.voices.length,
      pos,
      saved: Object.fromEntries([...this.savedPos].map(([k, v]) => [k, +v.toFixed(3)])),
      decoded: this.decodedLoops,
      duck: this.ctx ? +(this.musicDuck.gain.value * this.musicDip.gain.value).toFixed(3) : 1,
      sfxBus: this.ctx ? +this.buses.sfx.gain.value.toFixed(3) : 1,
    };
  }

  setMusicLevel(level: number): void {
    if (this.ctx) this.musicBus.gain.value = level;
  }

  // ------------------------------------------------------------ ambience

  ambience(on: boolean, level: number): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    if (on && !this.ambVoice) {
      const dec = this.decoded.get('ambience');
      const info = this.manifest?.music.ambience;
      if (!dec || !info) return;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      gain.connect(this.ambBus);
      const src = this.loopSource(dec.buffer, info, gain);
      src.start(t + 0.02, info.loopStart);
      gain.gain.setTargetAtTime(level, t, 0.8);
      this.ambVoice = { src, gain };
    } else if (!on && this.ambVoice) {
      const a = this.ambVoice;
      a.gain.gain.cancelScheduledValues(t);
      a.gain.gain.setTargetAtTime(0, t, 0.3);
      try {
        a.src.stop(t + 1.5);
      } catch {
        // ignore
      }
      this.ambVoice = null;
    }
  }

  /** Stop every one-shot (new game, title). */
  stopAll(fade = 0.05): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = ctx.currentTime;
    for (const v of this.voices) {
      try {
        v.gain.gain.setTargetAtTime(0, t, fade / 3);
        v.src.stop(t + fade + 0.05);
      } catch {
        // ignore
      }
    }
    this.voices = [];
    // a jingle's duck must not outlive it (quit to title during round clear / game over)
    this.duckUntil = 0;
    this.duckDepth = 0;
    for (const g of [this.musicDuck.gain, this.musicDip.gain]) {
      g.cancelScheduledValues(t);
      g.setValueAtTime(g.value, t);
      g.setTargetAtTime(1, t, 0.08);
    }
  }
}

/** decodeAudioData with the callback form as a fallback (old Safari). */
function decodeCompat(ctx: BaseAudioContext, data: ArrayBuffer): Promise<AudioBuffer> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const ok = (b: AudioBuffer) => {
      if (!settled) {
        settled = true;
        resolve(b);
      }
    };
    const bad = (e: unknown) => {
      if (!settled) {
        settled = true;
        reject(e);
      }
    };
    try {
      const p = ctx.decodeAudioData(data, ok, bad);
      if (p && typeof (p as Promise<AudioBuffer>).then === 'function') (p as Promise<AudioBuffer>).then(ok, bad);
    } catch (e) {
      bad(e);
    }
  });
}

/**
 * Make the loop wrap continuous in the decoded audio too. The file holds the
 * same music before loopStart and before loopEnd (see tools/gen_audio.mjs),
 * but MP3 quantisation noise differs between the two copies unless the period
 * is a multiple of the 1152-sample frame. Crossfading the last few ms before
 * loopEnd into the copy before loopStart means the sample played just before
 * the wrap is (almost) the one that precedes loopStart, so the jump at the
 * seam is a normal sample step whatever the decoder's delay (it shifts both
 * copies by the same amount, and the 0.25 s padding absorbs it).
 */
function blendSeam(b: AudioBuffer, info: LoopInfo): void {
  const sr = b.sampleRate;
  const a = Math.round(info.loopStart * sr);
  const e = Math.min(b.length, Math.round(info.loopEnd * sr));
  const M = Math.min(Math.round(sr * 0.03), a, e - a);
  if (M < 16) return;
  for (let c = 0; c < b.numberOfChannels; c++) {
    const d = b.getChannelData(c);
    for (let k = 0; k < M; k++) {
      const w = (k + 1) / M;
      d[e - M + k] = d[e - M + k] * (1 - w) + d[a - M + k] * w;
    }
  }
}

/** Seconds of leading near-silence (MP3 encoder/decoder delay), capped. */
function leadingSilence(b: AudioBuffer): number {
  const n = Math.min(b.length, Math.round(b.sampleRate * 0.1));
  let first = n;
  for (let c = 0; c < b.numberOfChannels; c++) {
    const d = b.getChannelData(c);
    for (let i = 0; i < n; i++) {
      if (Math.abs(d[i]) > 2e-4) {
        first = Math.min(first, i);
        break;
      }
    }
  }
  if (first >= n) return 0;
  return Math.max(0, first - 8) / b.sampleRate;
}
