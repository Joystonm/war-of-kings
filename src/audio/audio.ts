import type { SoundName } from '../game/sequence.ts';
import type { GameSettings } from '../game/types.ts';

type AudioSettings = Pick<GameSettings, 'sound' | 'music' | 'sfxVolume' | 'musicVolume'>;
type MusicScene = 'none' | 'menu' | 'battle';

interface PlayOptions {
  pan?: number;
  volume?: number;
  delay?: number;
}

/**
 * All audio in WAR OF KINGS is synthesised at runtime with the Web Audio API:
 * no samples, no third-party music, nothing copyrighted. Every cue is original.
 */
class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private ambienceBus: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;
  private settings: AudioSettings = { sound: true, music: true, sfxVolume: 0.7, musicVolume: 0.45 };
  private musicScene: MusicScene = 'none';
  private musicTimer: ReturnType<typeof setInterval> | null = null;
  private tickIndex = 0;
  private ambienceStarted = false;
  private listeners = new Set<() => void>();

  isUnlocked(): boolean {
    return Boolean(this.ctx && this.ctx.state === 'running');
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private notify() {
    for (const l of this.listeners) l();
  }

  /** Must be called from a user gesture (click/key) to satisfy autoplay policies. */
  async unlock(): Promise<void> {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const Ctor: typeof AudioContext | undefined =
        window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctor) return;
      try {
        this.ctx = new Ctor();
      } catch {
        return;
      }
      this.buildGraph();
    }
    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        // The context may still be blocked; sounds simply stay silent until a later gesture.
      }
    }
    if (this.ctx.state === 'running') {
      this.startAmbience();
      this.applySettings();
      this.startMusicTimer();
      this.notify();
    }
  }

  private buildGraph() {
    const ctx = this.ctx!;
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(ctx.destination);

    this.sfxBus = ctx.createGain();
    this.sfxBus.gain.value = 0.7;
    this.sfxBus.connect(this.master);

    this.musicBus = ctx.createGain();
    this.musicBus.gain.value = 0.3;
    this.musicBus.connect(this.master);

    this.ambienceBus = ctx.createGain();
    this.ambienceBus.gain.value = 0.5;
    this.ambienceBus.connect(this.master);

    const length = Math.floor(ctx.sampleRate * 2);
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      // Gently low-passed noise sounds more like wind than static.
      last = last * 0.72 + white * 0.28;
      data[i] = last;
    }
    this.noiseBuffer = buffer;
  }

  setSettings(settings: AudioSettings) {
    this.settings = { ...settings };
    this.applySettings();
  }

  private applySettings() {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.sfxBus || !this.musicBus || !this.ambienceBus) return;
    const t = ctx.currentTime;
    this.master.gain.setTargetAtTime(0.9, t, 0.05);
    this.sfxBus.gain.setTargetAtTime(this.settings.sound ? this.settings.sfxVolume * 0.85 : 0, t, 0.04);
    this.musicBus.gain.setTargetAtTime(this.settings.music ? this.settings.musicVolume * 0.55 : 0, t, 0.2);
    this.ambienceBus.gain.setTargetAtTime(this.settings.sound ? 0.5 : 0, t, 0.3);
  }

  setMusicScene(scene: MusicScene) {
    this.musicScene = scene;
    this.tickIndex = 0;
  }

  // -------------------------------------------------------------------------
  // Ambience
  // -------------------------------------------------------------------------

  private startAmbience() {
    if (this.ambienceStarted || !this.ctx || !this.noiseBuffer || !this.ambienceBus) return;
    this.ambienceStarted = true;
    const ctx = this.ctx;

    // Wind: looping filtered noise with a slow breathing LFO.
    const wind = ctx.createBufferSource();
    wind.buffer = this.noiseBuffer;
    wind.loop = true;
    const windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 360;
    windFilter.Q.value = 0.55;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.11;
    const lfo = ctx.createOscillator();
    lfo.frequency.value = 0.07;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.055;
    lfo.connect(lfoGain).connect(windGain.gain);
    wind.connect(windFilter).connect(windGain).connect(this.ambienceBus);
    wind.start();
    lfo.start();

    // Distant low drone.
    for (const [freq, gain] of [
      [55, 0.05],
      [82.4, 0.028],
    ] as const) {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.value = gain;
      const dlfo = ctx.createOscillator();
      dlfo.frequency.value = 0.045;
      const dg = ctx.createGain();
      dg.gain.value = gain * 0.5;
      dlfo.connect(dg).connect(g.gain);
      osc.connect(g).connect(this.ambienceBus);
      osc.start();
      dlfo.start();
    }

    // Far-off rumble of the siege.
    const rumble = ctx.createBufferSource();
    rumble.buffer = this.noiseBuffer;
    rumble.loop = true;
    rumble.playbackRate.value = 0.5;
    const rumbleFilter = ctx.createBiquadFilter();
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.value = 110;
    const rumbleGain = ctx.createGain();
    rumbleGain.gain.value = 0.16;
    rumble.connect(rumbleFilter).connect(rumbleGain).connect(this.ambienceBus);
    rumble.start();
  }

  // -------------------------------------------------------------------------
  // Music (original, procedural)
  // -------------------------------------------------------------------------

  private startMusicTimer() {
    if (this.musicTimer !== null) return;
    this.musicTimer = setInterval(() => this.musicTick(), 600);
  }

  private musicTick() {
    const ctx = this.ctx;
    if (!ctx || !this.musicBus || ctx.state !== 'running' || !this.settings.music || this.musicScene === 'none') return;
    const t = ctx.currentTime + 0.08;
    const i = this.tickIndex++;
    const bus = this.musicBus;

    if (this.musicScene === 'menu') {
      // D minor lament: Dm - Bb - F - C, one chord every 8 ticks (4.8 s).
      const chords: number[][] = [
        [146.83, 174.61, 220.0, 293.66],
        [116.54, 146.83, 174.61, 233.08],
        [130.81, 164.81, 196.0, 261.63],
        [130.81, 164.81, 196.0, 293.66],
      ];
      const melody: number[] = [587.33, 0, 523.25, 0, 440.0, 0, 466.16, 523.25, 587.33, 0, 698.46, 0, 659.25, 0, 587.33, 0];
      if (i % 8 === 0) {
        const chord = chords[(i / 8) % chords.length];
        for (const f of chord) this.pad(f, t, 4.9, 0.045, bus, 'sawtooth', 520);
        this.pad(chord[0] / 2, t, 4.9, 0.06, bus, 'triangle', 300);
      }
      const note = melody[i % melody.length];
      if (note) this.pluck(note, t, 0.05, bus);
      return;
    }

    // Battle: war-drum pulse with a low drone and occasional horn call.
    const beat = i % 8;
    if (beat === 0 || beat === 3 || beat === 4) this.drum(t, beat === 0 ? 0.2 : 0.12, bus);
    if (beat === 2 || beat === 6) this.tick(t, 0.035, bus);
    if (i % 16 === 0) {
      this.pad(73.42, t, 9.6, 0.07, bus, 'sawtooth', 240);
      this.pad(110.0, t, 9.6, 0.035, bus, 'triangle', 300);
    }
    if (i % 32 === 16) {
      for (const f of [146.83, 220.0, 293.66]) this.pad(f, t, 2.2, 0.04, bus, 'sawtooth', 700, 0.25);
    }
  }

  private pad(freq: number, t: number, dur: number, gain: number, dest: AudioNode, type: OscillatorType, cutoff: number, attack = 0.9) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = freq;
    osc.detune.value = (Math.random() - 0.5) * 8;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = cutoff;
    filter.Q.value = 0.4;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.setValueAtTime(gain, t + Math.max(attack + 0.01, dur - 1.1));
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    osc.connect(filter).connect(g).connect(dest);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  private pluck(freq: number, t: number, gain: number, dest: AudioNode) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.value = freq;
    const osc2 = ctx.createOscillator();
    osc2.type = 'sine';
    osc2.frequency.value = freq * 2.002;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);
    const g2 = ctx.createGain();
    g2.gain.value = 0.3;
    osc.connect(g);
    osc2.connect(g2).connect(g);
    g.connect(dest);
    osc.start(t);
    osc2.start(t);
    osc.stop(t + 1.7);
    osc2.stop(t + 1.7);
  }

  private drum(t: number, gain: number, dest: AudioNode) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(92, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.28);
    const g = ctx.createGain();
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
    osc.connect(g).connect(dest);
    osc.start(t);
    osc.stop(t + 0.45);
    this.noiseBurst({ t, dur: 0.09, gain: gain * 0.35, dest, type: 'lowpass', freq: 320, freqEnd: 120 });
  }

  private tick(t: number, gain: number, dest: AudioNode) {
    this.noiseBurst({ t, dur: 0.05, gain, dest, type: 'bandpass', freq: 1800, freqEnd: 1200, q: 2 });
  }

  // -------------------------------------------------------------------------
  // Synth primitives
  // -------------------------------------------------------------------------

  private makeOutput(pan: number, volume: number, delay = 0): { input: GainNode; start: number; dispose: () => void } | null {
    const ctx = this.ctx;
    if (!ctx || !this.sfxBus || ctx.state !== 'running') return null;
    const input = ctx.createGain();
    input.gain.value = volume;
    let tail: AudioNode = input;
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = Math.max(-1, Math.min(1, pan));
      input.connect(panner);
      tail = panner;
    }
    tail.connect(this.sfxBus);
    return { input, start: ctx.currentTime + 0.005 + delay, dispose: () => input.disconnect() };
  }

  private noiseBurst(opts: {
    t: number;
    dur: number;
    gain: number;
    dest: AudioNode;
    type: BiquadFilterType;
    freq: number;
    freqEnd?: number;
    q?: number;
    attack?: number;
  }) {
    const ctx = this.ctx;
    if (!ctx || !this.noiseBuffer) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.loop = true;
    const offset = Math.random() * 1.5;
    const filter = ctx.createBiquadFilter();
    filter.type = opts.type;
    filter.frequency.setValueAtTime(opts.freq, opts.t);
    if (opts.freqEnd !== undefined) filter.frequency.exponentialRampToValueAtTime(Math.max(20, opts.freqEnd), opts.t + opts.dur);
    filter.Q.value = opts.q ?? 0.8;
    const g = ctx.createGain();
    const attack = opts.attack ?? 0.008;
    g.gain.setValueAtTime(0.0001, opts.t);
    g.gain.linearRampToValueAtTime(opts.gain, opts.t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, opts.t + opts.dur);
    src.connect(filter).connect(g).connect(opts.dest);
    src.start(opts.t, offset);
    src.stop(opts.t + opts.dur + 0.05);
  }

  private tone(opts: {
    t: number;
    dur: number;
    gain: number;
    dest: AudioNode;
    freq: number;
    freqEnd?: number;
    type?: OscillatorType;
    attack?: number;
    release?: number;
    lowpass?: number;
    vibrato?: { rate: number; depth: number };
  }) {
    const ctx = this.ctx;
    if (!ctx) return;
    const osc = ctx.createOscillator();
    osc.type = opts.type ?? 'sine';
    osc.frequency.setValueAtTime(opts.freq, opts.t);
    if (opts.freqEnd !== undefined) osc.frequency.exponentialRampToValueAtTime(Math.max(10, opts.freqEnd), opts.t + opts.dur);
    const g = ctx.createGain();
    const attack = opts.attack ?? 0.01;
    const release = opts.release ?? opts.dur * 0.6;
    g.gain.setValueAtTime(0.0001, opts.t);
    g.gain.linearRampToValueAtTime(opts.gain, opts.t + attack);
    g.gain.setValueAtTime(opts.gain, Math.max(opts.t + attack, opts.t + opts.dur - release));
    g.gain.exponentialRampToValueAtTime(0.0001, opts.t + opts.dur);
    let node: AudioNode = osc;
    if (opts.lowpass) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = opts.lowpass;
      node.connect(f);
      node = f;
    }
    node.connect(g).connect(opts.dest);
    if (opts.vibrato) {
      const lfo = ctx.createOscillator();
      lfo.frequency.value = opts.vibrato.rate;
      const lg = ctx.createGain();
      lg.gain.value = opts.vibrato.depth;
      lfo.connect(lg).connect(osc.frequency);
      lfo.start(opts.t);
      lfo.stop(opts.t + opts.dur + 0.05);
    }
    osc.start(opts.t);
    osc.stop(opts.t + opts.dur + 0.05);
  }

  /** Metallic clang built from inharmonic partials. */
  private metal(t: number, base: number, dur: number, gain: number, dest: AudioNode, partials = [1, 2.01, 2.76, 4.07, 5.4]) {
    const ctx = this.ctx;
    if (!ctx) return;
    partials.forEach((ratio, idx) => {
      const osc = ctx.createOscillator();
      osc.type = idx % 2 === 0 ? 'triangle' : 'sine';
      osc.frequency.value = base * ratio * (1 + (Math.random() - 0.5) * 0.01);
      const g = ctx.createGain();
      const pg = gain / (1 + idx * 0.75);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(pg, t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur * (1 - idx * 0.11));
      osc.connect(g).connect(dest);
      osc.start(t);
      osc.stop(t + dur + 0.05);
    });
  }

  // -------------------------------------------------------------------------
  // Game sounds
  // -------------------------------------------------------------------------

  play(name: SoundName | 'click', opts: PlayOptions = {}) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running' || !this.settings.sound) return;
    const out = this.makeOutput(opts.pan ?? 0, opts.volume ?? 1, opts.delay ?? 0);
    if (!out) return;
    const t = out.start;
    const d = out.input;

    switch (name) {
      case 'click': {
        this.tone({ t, dur: 0.06, gain: 0.07, dest: d, freq: 700, freqEnd: 420, type: 'triangle' });
        break;
      }
      case 'select': {
        this.tone({ t, dur: 0.08, gain: 0.09, dest: d, freq: 560, freqEnd: 400, type: 'triangle' });
        this.noiseBurst({ t, dur: 0.035, gain: 0.06, dest: d, type: 'highpass', freq: 2400 });
        break;
      }
      case 'move': {
        this.tone({ t, dur: 0.18, gain: 0.2, dest: d, freq: 130, freqEnd: 62 });
        this.noiseBurst({ t, dur: 0.14, gain: 0.16, dest: d, type: 'lowpass', freq: 600, freqEnd: 220 });
        break;
      }
      case 'castle': {
        this.noiseBurst({ t, dur: 0.42, gain: 0.14, dest: d, type: 'bandpass', freq: 280, freqEnd: 900, q: 0.9, attack: 0.06 });
        this.metal(t + 0.32, 420, 0.35, 0.1, d, [1, 2.2, 3.4]);
        this.tone({ t: t + 0.3, dur: 0.2, gain: 0.18, dest: d, freq: 110, freqEnd: 60 });
        break;
      }
      case 'horse': {
        for (let i = 0; i < 3; i++) {
          this.noiseBurst({ t: t + i * 0.1, dur: 0.08, gain: 0.17, dest: d, type: 'bandpass', freq: 820 - i * 120, freqEnd: 420, q: 1.6 });
          this.tone({ t: t + i * 0.1, dur: 0.07, gain: 0.14, dest: d, freq: 150, freqEnd: 80 });
        }
        this.tone({ t: t + 0.06, dur: 0.32, gain: 0.045, dest: d, freq: 760, freqEnd: 520, type: 'sawtooth', lowpass: 1500, vibrato: { rate: 24, depth: 55 }, attack: 0.05 });
        break;
      }
      case 'swing': {
        this.noiseBurst({ t, dur: 0.24, gain: 0.22, dest: d, type: 'bandpass', freq: 480, freqEnd: 2300, q: 1.3, attack: 0.05 });
        break;
      }
      case 'clash': {
        this.metal(t, 1750, 0.5, 0.2, d);
        this.metal(t + 0.012, 2480, 0.42, 0.13, d, [1, 1.83, 2.6, 3.9]);
        this.noiseBurst({ t, dur: 0.06, gain: 0.2, dest: d, type: 'highpass', freq: 2600 });
        this.tone({ t, dur: 0.16, gain: 0.16, dest: d, freq: 150, freqEnd: 70 });
        break;
      }
      case 'heavy': {
        this.tone({ t, dur: 0.42, gain: 0.5, dest: d, freq: 95, freqEnd: 36 });
        this.noiseBurst({ t, dur: 0.32, gain: 0.34, dest: d, type: 'lowpass', freq: 520, freqEnd: 110 });
        this.metal(t + 0.02, 880, 0.45, 0.11, d, [1, 2.1, 3.2]);
        break;
      }
      case 'holy': {
        for (const [i, f] of [523.25, 659.25, 783.99, 1046.5, 1567.98].entries()) {
          this.tone({ t: t + i * 0.015, dur: 1.15, gain: 0.055, dest: d, freq: f, type: i < 3 ? 'sine' : 'triangle', attack: 0.09, release: 0.8 });
        }
        this.noiseBurst({ t: t + 0.04, dur: 0.7, gain: 0.05, dest: d, type: 'highpass', freq: 3800, attack: 0.12 });
        this.tone({ t, dur: 0.5, gain: 0.22, dest: d, freq: 70, freqEnd: 110, type: 'sine' });
        break;
      }
      case 'death': {
        this.noiseBurst({ t, dur: 0.5, gain: 0.22, dest: d, type: 'lowpass', freq: 640, freqEnd: 140, attack: 0.04 });
        this.tone({ t, dur: 0.48, gain: 0.13, dest: d, freq: 185, freqEnd: 70, type: 'sawtooth', lowpass: 520 });
        this.metal(t + 0.3, 640, 0.35, 0.07, d, [1, 1.7, 2.9]);
        break;
      }
      case 'check': {
        this.metal(t, 880, 1.0, 0.2, d, [1, 2.01, 2.76, 4.07]);
        this.metal(t + 0.14, 1174.66, 0.9, 0.16, d, [1, 2.01, 2.76, 4.07]);
        this.tone({ t, dur: 0.5, gain: 0.2, dest: d, freq: 90, freqEnd: 55 });
        break;
      }
      case 'promote': {
        [523.25, 659.25, 783.99, 1046.5, 1318.51].forEach((f, i) => {
          this.tone({ t: t + i * 0.085, dur: 0.55, gain: 0.11, dest: d, freq: f, type: 'triangle', attack: 0.01, release: 0.4 });
        });
        this.noiseBurst({ t: t + 0.1, dur: 0.7, gain: 0.05, dest: d, type: 'highpass', freq: 4200, attack: 0.1 });
        break;
      }
      case 'victory': {
        const seq: [number, number, number][] = [
          [293.66, 0.0, 0.22],
          [349.23, 0.2, 0.22],
          [440.0, 0.4, 0.22],
          [587.33, 0.6, 0.4],
        ];
        for (const [f, at, dur] of seq) {
          this.tone({ t: t + at, dur: dur + 0.15, gain: 0.09, dest: d, freq: f, type: 'sawtooth', lowpass: 1300, attack: 0.03, release: 0.15 });
          this.tone({ t: t + at, dur: dur + 0.15, gain: 0.05, dest: d, freq: f / 2, type: 'triangle', attack: 0.03, release: 0.15 });
        }
        for (const f of [293.66, 440.0, 587.33, 698.46]) {
          this.tone({ t: t + 1.05, dur: 1.5, gain: 0.065, dest: d, freq: f, type: 'sawtooth', lowpass: 1500, attack: 0.04, release: 1.1 });
        }
        this.tone({ t, dur: 0.5, gain: 0.35, dest: d, freq: 82, freqEnd: 48 });
        this.tone({ t: t + 1.05, dur: 0.6, gain: 0.4, dest: d, freq: 82, freqEnd: 46 });
        break;
      }
      case 'defeat': {
        for (const f of [110.0, 130.81, 164.81]) {
          this.tone({ t, dur: 1.9, gain: 0.075, dest: d, freq: f, freqEnd: f * 0.94, type: 'sawtooth', lowpass: 460, attack: 0.3, release: 1.2 });
        }
        this.tone({ t: t + 0.1, dur: 0.9, gain: 0.32, dest: d, freq: 70, freqEnd: 34 });
        break;
      }
      default:
        break;
    }
  }

  /** Plays a cue panned by its world x position (-4..4 maps to left..right). */
  playAt(name: SoundName, x: number, opts: { volume?: number; delay?: number } = {}) {
    this.play(name, { pan: Math.max(-1, Math.min(1, x / 4.5)) * 0.85, ...opts });
  }
}

export const audio = new AudioEngine();
