// Sound engine: every sound effect is synthesised with the Web Audio API,
// so the game ships no audio files. Music is in music.js and plays through
// the music bus of this engine.
//
// Signal chain:  voices -> sfx bus  \
//                                     -> master -> compressor -> speakers
//                music -> music bus /      (+ a shared echo send)
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.musicOn = true;
    this.soundsOn = true;
    this.musicVolume = 0.55;
    this.soundVolume = 0.8;
    this.noiseBuf = null;
  }

  // unlock creates the AudioContext; browsers allow that only in reaction
  // to a user gesture.
  unlock() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return this.ctx; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    const ctx = new AC({ latencyHint: 'interactive' });
    this.ctx = ctx;
    this.comp = ctx.createDynamicsCompressor();
    this.comp.threshold.value = -14;
    this.comp.knee.value = 12;
    this.comp.ratio.value = 4;
    this.comp.attack.value = 0.004;
    this.comp.release.value = 0.2;
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(this.comp).connect(ctx.destination);
    this.musicBus = ctx.createGain();
    this.sfxBus = ctx.createGain();
    this.musicBus.connect(this.master);
    this.sfxBus.connect(this.master);
    // echo used by music leads and some effects
    this.echo = ctx.createDelay(1.5);
    this.echo.delayTime.value = 0.32;
    const fb = ctx.createGain();
    fb.gain.value = 0.32;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2400;
    this.echo.connect(lp).connect(fb).connect(this.echo);
    this.echoOut = ctx.createGain();
    this.echoOut.gain.value = 0.5;
    lp.connect(this.echoOut).connect(this.master);
    this.noiseBuf = this.makeNoise();
    this.applyVolumes();
    return ctx;
  }

  get now() { return this.ctx ? this.ctx.currentTime : 0; }

  configure({ music, sounds, musicVolume, soundVolume }) {
    this.musicOn = music; this.soundsOn = sounds;
    this.musicVolume = musicVolume; this.soundVolume = soundVolume;
    this.applyVolumes();
  }

  applyVolumes() {
    if (!this.ctx) return;
    const t = this.now;
    this.musicBus.gain.setTargetAtTime(this.musicOn ? this.musicVolume * 0.7 : 0, t, 0.08);
    this.sfxBus.gain.setTargetAtTime(this.soundsOn ? this.soundVolume : 0, t, 0.03);
  }

  makeNoise() {
    const len = this.ctx.sampleRate * 1.5;
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }

  // --- building blocks (shared with music.js) ---------------------------------

  // tone plays an oscillator note with an ADSR envelope.
  tone(dest, { freq, type = 'square', t = this.now, dur = 0.12, vol = 0.3, a = 0.004, d = 0.06, s = 0.6, r = 0.08,
    slide = 0, detune = 0, vibrato = 0, filter = 0, q = 1, echo = 0 }) {
    const ctx = this.ctx;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(20, freq * slide), t + dur);
    o.detune.value = detune;
    if (vibrato) {
      const lfo = ctx.createOscillator();
      const lg = ctx.createGain();
      lfo.frequency.value = 5.5;
      lg.gain.value = vibrato;
      lfo.connect(lg).connect(o.detune);
      lfo.start(t); lfo.stop(t + dur + r + 0.05);
    }
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + a);
    g.gain.linearRampToValueAtTime(vol * s, t + a + d);
    g.gain.setValueAtTime(vol * s, t + Math.max(a + d, dur));
    g.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(a + d, dur) + r);
    let node = o;
    if (filter) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = filter;
      f.Q.value = q;
      node.connect(f);
      node = f;
    }
    node.connect(g).connect(dest);
    if (echo) {
      const eg = ctx.createGain();
      eg.gain.value = echo;
      g.connect(eg).connect(this.echo);
    }
    o.start(t);
    o.stop(t + Math.max(a + d, dur) + r + 0.02);
    return o;
  }

  // noise plays filtered white noise.
  noise(dest, { t = this.now, dur = 0.1, vol = 0.3, type = 'bandpass', freq = 1000, q = 1, sweep = 0, a = 0.002, r = 0.05 }) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.setValueAtTime(freq, t);
    if (sweep) f.frequency.exponentialRampToValueAtTime(Math.max(30, freq * sweep), t + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur + r);
    src.connect(f).connect(g).connect(dest);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + r + 0.02);
  }

  // --- sound effects ------------------------------------------------------------

  play(name, opt = {}) {
    if (!this.ctx || !this.soundsOn || this.ctx.state !== 'running') return;
    const fn = SFX[name];
    if (fn) fn(this, this.sfxBus, this.now + 0.005, opt);
  }
}

const N = (semis, base = 440) => base * Math.pow(2, semis / 12);

const SFX = {
  eat(a, out, t, { combo = 1 }) {
    const base = 523.25 * Math.pow(2, (Math.min(combo, 5) - 1) * 2 / 12);
    a.tone(out, { freq: base, type: 'triangle', t, dur: 0.05, vol: 0.32, r: 0.06 });
    a.tone(out, { freq: base * 1.5, type: 'triangle', t: t + 0.05, dur: 0.07, vol: 0.3, r: 0.1, echo: 0.15 });
    a.tone(out, { freq: base * 2, type: 'sine', t: t + 0.05, dur: 0.05, vol: 0.12, r: 0.12 });
    a.noise(out, { t, dur: 0.03, vol: 0.12, freq: 3500, q: 2 });
  },
  bonus(a, out, t) {
    [0, 4, 7, 12, 16, 19].forEach((s, i) => a.tone(out, { freq: N(s + 3, 880), type: 'triangle', t: t + i * 0.045, dur: 0.06, vol: 0.22, r: 0.15, echo: 0.25 }));
    a.noise(out, { t, dur: 0.35, vol: 0.06, type: 'highpass', freq: 6000 });
  },
  bonusSpawn(a, out, t) {
    a.tone(out, { freq: N(7, 1760), type: 'sine', t, dur: 0.05, vol: 0.12, r: 0.4, echo: 0.3 });
    a.tone(out, { freq: N(12, 1760), type: 'sine', t: t + 0.08, dur: 0.05, vol: 0.1, r: 0.4, echo: 0.3 });
  },
  bonusExpire(a, out, t) {
    a.tone(out, { freq: 880, type: 'sine', t, dur: 0.15, vol: 0.1, slide: 0.5, r: 0.1 });
  },
  die(a, out, t) {
    a.noise(out, { t, dur: 0.5, vol: 0.5, type: 'lowpass', freq: 3000, sweep: 0.05, q: 0.8 });
    a.tone(out, { freq: 330, type: 'sawtooth', t, dur: 0.6, vol: 0.25, slide: 0.18, filter: 1800, r: 0.2 });
    a.tone(out, { freq: 82, type: 'sine', t, dur: 0.35, vol: 0.5, slide: 0.5, r: 0.15 });
  },
  cut(a, out, t) {
    a.noise(out, { t, dur: 0.08, vol: 0.35, type: 'highpass', freq: 1800 });
    a.noise(out, { t: t + 0.06, dur: 0.06, vol: 0.25, type: 'bandpass', freq: 900, q: 3 });
    a.tone(out, { freq: 200, type: 'square', t, dur: 0.12, vol: 0.12, slide: 0.5, filter: 1200 });
  },
  portal(a, out, t) {
    a.tone(out, { freq: 220, type: 'sine', t, dur: 0.35, vol: 0.25, slide: 4, vibrato: 60, r: 0.1, echo: 0.3 });
    a.noise(out, { t, dur: 0.35, vol: 0.12, type: 'bandpass', freq: 400, sweep: 8, q: 4 });
  },
  wrap(a, out, t) {
    a.noise(out, { t, dur: 0.12, vol: 0.06, type: 'bandpass', freq: 2500, sweep: 0.4, q: 3 });
  },
  turn(a, out, t) {
    a.tone(out, { freq: 1200, type: 'sine', t, dur: 0.012, vol: 0.05, r: 0.02 });
  },
  count(a, out, t) {
    a.tone(out, { freq: 660, type: 'square', t, dur: 0.08, vol: 0.12, filter: 2500, r: 0.08 });
  },
  go(a, out, t) {
    a.tone(out, { freq: 1320, type: 'square', t, dur: 0.18, vol: 0.12, filter: 3000, r: 0.15, echo: 0.2 });
    a.tone(out, { freq: 660, type: 'triangle', t, dur: 0.18, vol: 0.2, r: 0.15 });
  },
  clear(a, out, t) {
    const notes = [0, 4, 7, 12, 7, 12, 16];
    notes.forEach((s, i) => {
      a.tone(out, { freq: N(s + 3, 523.25 / 1.189), type: 'square', t: t + i * 0.09, dur: 0.08, vol: 0.13, filter: 3500, r: 0.06 });
      a.tone(out, { freq: N(s + 3 + 12, 523.25 / 1.189), type: 'triangle', t: t + i * 0.09, dur: 0.08, vol: 0.12, r: 0.1, echo: 0.2 });
    });
    [0, 4, 7, 12].forEach((s) => a.tone(out, { freq: N(s + 3, 261.63 / 1.189), type: 'sawtooth', t: t + 0.63, dur: 0.6, vol: 0.07, filter: 2000, r: 0.5 }));
  },
  gameover(a, out, t) {
    [7, 6, 5, 4].forEach((s, i) => a.tone(out, { freq: N(s - 12, 440), type: 'square', t: t + i * 0.28, dur: i === 3 ? 0.7 : 0.22, vol: 0.13, filter: 1500, vibrato: i === 3 ? 25 : 0, r: 0.2 }));
    a.tone(out, { freq: 55, type: 'sine', t: t + 0.84, dur: 0.8, vol: 0.35, r: 0.4 });
  },
  victory(a, out, t) {
    const seq = [0, 4, 7, 12, 4, 7, 12, 16, 7, 12, 16, 19, 24];
    seq.forEach((s, i) => a.tone(out, { freq: N(s, 392), type: 'square', t: t + i * 0.08, dur: 0.07, vol: 0.12, filter: 4000, echo: 0.2 }));
    [0, 4, 7, 12, 16].forEach((s) => a.tone(out, { freq: N(s, 196), type: 'sawtooth', t: t + 1.05, dur: 1.4, vol: 0.06, filter: 2400, r: 1 }));
  },
  highscore(a, out, t) {
    [0, 7, 12, 16, 19, 24].forEach((s, i) => a.tone(out, { freq: N(s, 523.25), type: 'triangle', t: t + i * 0.07, dur: 0.1, vol: 0.2, echo: 0.35, r: 0.2 }));
  },
  move(a, out, t) {
    a.tone(out, { freq: 880, type: 'triangle', t, dur: 0.02, vol: 0.1, r: 0.03 });
  },
  select(a, out, t) {
    a.tone(out, { freq: 660, type: 'triangle', t, dur: 0.04, vol: 0.16, r: 0.05 });
    a.tone(out, { freq: 990, type: 'triangle', t: t + 0.05, dur: 0.06, vol: 0.16, r: 0.08 });
  },
  back(a, out, t) {
    a.tone(out, { freq: 660, type: 'triangle', t, dur: 0.04, vol: 0.14, r: 0.05 });
    a.tone(out, { freq: 440, type: 'triangle', t: t + 0.05, dur: 0.06, vol: 0.14, r: 0.08 });
  },
  pause(a, out, t) {
    a.tone(out, { freq: 784, type: 'sine', t, dur: 0.06, vol: 0.16, r: 0.05 });
    a.tone(out, { freq: 523, type: 'sine', t: t + 0.07, dur: 0.08, vol: 0.16, r: 0.08 });
  },
  extra(a, out, t) {
    [0, 12, 7, 19].forEach((s, i) => a.tone(out, { freq: N(s, 659), type: 'square', t: t + i * 0.06, dur: 0.05, vol: 0.1, filter: 3000 }));
  },
};

export const audio = new AudioEngine();
