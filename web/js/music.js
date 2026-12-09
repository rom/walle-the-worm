// Procedural background music. Every level gets its own tune, composed
// from the level number: key, tempo, chord progression, melody, bass line,
// arpeggio and drum pattern. Each world has its own style (scale,
// instruments, groove). The tunes are generated at run time and played
// with a look-ahead scheduler on the Web Audio clock.
import { audio } from './audio.js';
import { rng } from './rng.js';

const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  lydian: [0, 2, 4, 6, 7, 9, 11],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  phrygianDom: [0, 1, 4, 5, 7, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
};

// Chord progressions as scale degrees (0 = I).
const PROGS = {
  happy: [[0, 4, 5, 3], [0, 5, 3, 4], [3, 4, 0, 0], [0, 3, 4, 3], [5, 3, 0, 4]],
  minor: [[0, 5, 2, 6], [0, 3, 4, 0], [0, 6, 5, 6], [0, 3, 6, 2], [5, 6, 0, 0]],
  dreamy: [[0, 3, 0, 4], [3, 0, 3, 4], [0, 2, 3, 3], [0, 4, 3, 1]],
  exotic: [[0, 1, 0, 6], [0, 1, 3, 1], [0, 6, 5, 1]],
};

const DRUMS = {
  pop: { kick: [0, 8, 10], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], hatVol: 0.05 },
  four: { kick: [0, 4, 8, 12], snare: [4, 12], hat: [2, 6, 10, 14], hatVol: 0.07, clap: true, ghost: [1, 3, 5, 7, 9, 11, 13, 15] },
  half: { kick: [0, 7, 10], snare: [8], hat: [0, 4, 8, 12, 14], hatVol: 0.05 },
  rock: { kick: [0, 3, 8, 10, 11], snare: [4, 12], hat: [0, 2, 4, 6, 8, 10, 12, 14], hatVol: 0.06, ghost: [15] },
  soft: { kick: [0, 11], snare: [], hat: [4, 12], hatVol: 0.04, shaker: true },
  desert: { kick: [0, 6, 8], snare: [12], hat: [2, 4, 10, 14], hatVol: 0.07, tamb: true },
  march: { kick: [0, 8], snare: [4, 12, 14, 15], hat: [0, 2, 4, 6, 8, 10, 12, 14], hatVol: 0.04 },
};

// [step, semitones above the chord root, length in steps]
const BASS = {
  bounce: [[0, 0, 3], [3, 12, 1], [4, 7, 2], [8, 0, 3], [11, 12, 1], [12, 7, 2]],
  eighths: [[0, 0, 2], [2, 0, 2], [4, 0, 2], [6, 12, 2], [8, 0, 2], [10, 0, 2], [12, 7, 2], [14, 12, 2]],
  long: [[0, 0, 7], [8, 7, 6], [14, 12, 2]],
  ostinato: [[0, 0, 2], [2, 0, 1], [3, 7, 2], [6, 12, 2], [8, 0, 2], [10, 7, 2], [12, 10, 2], [14, 7, 2]],
  drive: [[0, 0, 1], [1, 0, 1], [2, 0, 1], [3, 0, 1], [4, 0, 1], [5, 0, 1], [6, 12, 1], [7, 0, 1], [8, 0, 1], [9, 0, 1], [10, 0, 1], [11, 0, 1], [12, 7, 1], [13, 7, 1], [14, 12, 1], [15, 7, 1]],
  syncop: [[0, 0, 3], [3, 0, 3], [6, 7, 2], [8, 0, 3], [11, 12, 3], [14, 10, 2]],
};

const RHYTHMS = [
  [0, 4, 6, 8, 12],
  [0, 2, 4, 7, 10, 12],
  [0, 3, 6, 8, 11, 14],
  [0, 6, 8, 10, 12],
  [0, 2, 3, 4, 8, 10, 12, 14],
  [0, 4, 8, 10, 11, 12],
  [2, 4, 6, 10, 12],
];

// Style of each world: scale, progressions, tempo range, grooves, sounds.
const STYLES = [
  { name: 'meadow', scales: ['major', 'mixolydian'], prog: 'happy', bpm: [104, 118], drums: ['pop', 'march'], bass: ['bounce', 'syncop'],
    lead: { type: 'triangle', vol: 0.15, echo: 0.2, vib: 0, oct: 1 }, pad: { type: 'sine', vol: 0.035 }, arp: { type: 'square', vol: 0.03, filter: 2200 }, bassType: 'triangle' },
  { name: 'desert', scales: ['phrygianDom', 'harmonicMinor'], prog: 'exotic', bpm: [96, 110], drums: ['desert'], bass: ['ostinato'],
    lead: { type: 'square', vol: 0.075, echo: 0.25, vib: 18, oct: 1, filter: 2600 }, pad: { type: 'sawtooth', vol: 0.02, filter: 900 }, arp: { type: 'triangle', vol: 0.05 }, bassType: 'triangle' },
  { name: 'glacier', scales: ['lydian', 'major'], prog: 'dreamy', bpm: [86, 98], drums: ['soft'], bass: ['long'],
    lead: { type: 'sine', vol: 0.15, echo: 0.45, vib: 8, oct: 2 }, pad: { type: 'triangle', vol: 0.04 }, arp: { type: 'sine', vol: 0.06, echo: 0.4 }, bassType: 'sine' },
  { name: 'abyss', scales: ['dorian', 'minor'], prog: 'minor', bpm: [90, 102], drums: ['half'], bass: ['long', 'syncop'],
    lead: { type: 'triangle', vol: 0.14, echo: 0.4, vib: 14, oct: 1 }, pad: { type: 'sawtooth', vol: 0.02, filter: 700 }, arp: { type: 'sine', vol: 0.05, echo: 0.35 }, bassType: 'sine' },
  { name: 'volcano', scales: ['minor', 'harmonicMinor'], prog: 'minor', bpm: [128, 142], drums: ['rock'], bass: ['drive', 'eighths'],
    lead: { type: 'square', vol: 0.07, echo: 0.15, vib: 10, oct: 1, filter: 3000 }, pad: { type: 'sawtooth', vol: 0.02, filter: 1100 }, arp: { type: 'sawtooth', vol: 0.025, filter: 1800 }, bassType: 'sawtooth' },
  { name: 'neon', scales: ['minor', 'dorian'], prog: 'minor', bpm: [116, 126], drums: ['four'], bass: ['eighths', 'syncop'],
    lead: { type: 'sawtooth', vol: 0.06, echo: 0.3, vib: 6, oct: 1, filter: 2800 }, pad: { type: 'sawtooth', vol: 0.025, filter: 1400 }, arp: { type: 'square', vol: 0.03, filter: 2600, echo: 0.25 }, bassType: 'sawtooth' },
];

const MENU_STYLE = { ...STYLES[0], name: 'menu', scales: ['major'], prog: 'happy', bpm: [100, 100], drums: ['pop'], bass: ['bounce'],
  lead: { type: 'triangle', vol: 0.13, echo: 0.3, vib: 4, oct: 1 } };

function midiToFreq(m) { return 440 * Math.pow(2, (m - 69) / 12); }

// compose builds a song description from a seed and a style.
export function compose(seed, style) {
  const r = rng(seed * 7919 + 17);
  const scale = SCALES[r.pick(style.scales)];
  const root = 45 + r.int(12); // A2 .. G#3
  const prog = r.pick(PROGS[style.prog]);
  const bpm = Math.round(r.range(style.bpm[0], style.bpm[1]));
  const drums = DRUMS[r.pick(style.drums)];
  const bass = BASS[r.pick(style.bass)];
  const arpPattern = r.pick([[0, 1, 2, 3, 2, 1], [0, 2, 1, 3], [0, 1, 2, 1], [3, 2, 1, 0], [0, 2, 3, 1, 2, 3]]);

  const degreeToMidi = (deg, base = root) => {
    const o = Math.floor(deg / 7), d = ((deg % 7) + 7) % 7;
    return base + 12 * o + scale[d];
  };
  const chordOf = (deg) => [deg, deg + 2, deg + 4, deg + 7].map((d) => degreeToMidi(d));

  // Melody: for each of 4 bars of two phrases, notes on a rhythm. Strong
  // beats land on chord tones, the rest walks the scale.
  const phrase = () => {
    const bars = [];
    let cur = 7 + prog[0] + 2 * r.int(2); // in degrees above root, one octave up
    for (let b = 0; b < 4; b++) {
      const rhythm = r.pick(RHYTHMS);
      const chordDeg = prog[b];
      const notes = [];
      rhythm.forEach((step, i) => {
        const strong = step % 4 === 0;
        if (strong) {
          const opts = [chordDeg, chordDeg + 2, chordDeg + 4, chordDeg + 7].map((d) => d + 7 * Math.round((cur - d) / 7));
          opts.sort((a, b2) => Math.abs(a - cur) - Math.abs(b2 - cur));
          cur = opts[r.int(2)];
        } else {
          cur += r.pick([-2, -1, -1, 1, 1, 2, 0]);
        }
        cur = Math.max(3, Math.min(16, cur));
        const next = rhythm[i + 1] ?? 16;
        const len = Math.max(1, Math.min(next - step, r.chance(0.3) ? 1 : 4));
        if (r.chance(0.08) && i > 0) return; // a rest now and then
        notes.push({ step, deg: cur, len });
      });
      bars.push(notes);
    }
    return bars;
  };
  const A = phrase();
  const B = phrase();
  return { bpm, root, scale, prog, drums, bass, arpPattern, A, B, degreeToMidi, chordOf, style };
}

class Player {
  constructor() {
    this.song = null;
    this.timer = 0;
    this.out = null;
    this.ducked = false;
  }

  playLevel(n) { this.play(compose(n, STYLES[Math.floor((n - 1) / 5) % STYLES.length]), 'level' + n); }
  playMenu() { this.play(compose(424242, MENU_STYLE), 'menu'); }

  play(song, id) {
    if (!audio.ctx) { this.pending = [song, id]; return; }
    if (this.id === id && this.song) return;
    this.stop(0.6);
    this.id = id;
    this.song = song;
    const ctx = audio.ctx;
    this.out = ctx.createGain();
    this.out.gain.setValueAtTime(0, ctx.currentTime);
    this.out.gain.linearRampToValueAtTime(this.ducked ? 0.25 : 1, ctx.currentTime + 0.8);
    this.out.connect(audio.musicBus);
    this.stepDur = 60 / song.bpm / 4;
    this.step = 0;
    this.next = ctx.currentTime + 0.1;
    clearInterval(this.timer);
    this.timer = setInterval(() => this.schedule(), 25);
    this.schedule();
  }

  // resume starts a song chosen before audio was unlocked.
  resume() {
    if (this.pending && audio.ctx) { const [s, id] = this.pending; this.pending = null; this.play(s, id); }
  }

  stop(fade = 0.4) {
    clearInterval(this.timer);
    this.timer = 0;
    this.pending = null;
    if (this.out && audio.ctx) {
      const out = this.out, t = audio.ctx.currentTime;
      out.gain.cancelScheduledValues(t);
      out.gain.setValueAtTime(out.gain.value, t);
      out.gain.linearRampToValueAtTime(0, t + fade);
      setTimeout(() => out.disconnect(), fade * 1000 + 600);
    }
    this.out = null;
    this.song = null;
    this.id = null;
  }

  duck(on) {
    this.ducked = on;
    if (this.out && audio.ctx) this.out.gain.setTargetAtTime(on ? 0.25 : 1, audio.ctx.currentTime, 0.15);
  }

  schedule() {
    if (!this.song || !audio.ctx) return;
    const ctx = audio.ctx;
    if (ctx.state !== 'running') { this.next = ctx.currentTime + 0.05; return; }
    if (this.next < ctx.currentTime - 0.5) this.next = ctx.currentTime + 0.05; // tab was in background
    while (this.next < ctx.currentTime + 0.15) {
      this.playStep(this.step, this.next);
      this.step++;
      this.next += this.stepDur;
    }
  }

  playStep(step, t) {
    const s = this.song, st = s.style, out = this.out;
    const sd = this.stepDur;
    const bar = Math.floor(step / 16), inBar = step % 16;
    const section = Math.floor(bar / 4) % 4; // A, A+arp, B+arp, A
    const intro = bar < 4;
    const chordDeg = s.prog[bar % 4];
    const chord = s.chordOf(chordDeg);

    // drums
    const d = s.drums;
    if (d.kick.includes(inBar)) kick(out, t);
    if (!intro || bar >= 2) {
      if (d.snare.includes(inBar)) snare(out, t, d.clap);
      if (d.hat.includes(inBar)) hat(out, t, d.hatVol);
      if (d.ghost && d.ghost.includes(inBar)) hat(out, t, d.hatVol * 0.4);
      if (d.tamb && inBar % 2 === 1) hat(out, t, 0.025, 9000);
      if (d.shaker && inBar % 2 === 0) hat(out, t, 0.02, 6000);
    }
    // fill on the last bar of every section
    if (bar % 4 === 3 && inBar >= 12 && !intro) snare(out, t, false, 0.06 + (inBar - 12) * 0.02);

    // bass
    for (const [bs, semi, len] of s.bass) {
      if (bs !== inBar) continue;
      const m = chord[0] - 12 + semi;
      audio.tone(out, { freq: midiToFreq(m), type: st.bassType, t, dur: len * sd * 0.9, vol: st.bassType === 'sawtooth' ? 0.09 : 0.2,
        a: 0.005, d: 0.05, s: 0.7, r: 0.05, filter: st.bassType === 'sawtooth' ? 700 : 0 });
    }
    // pad: chord held over the bar
    if (inBar === 0) {
      for (const m of chord.slice(0, 3)) {
        for (const det of [-7, 7]) {
          audio.tone(out, { freq: midiToFreq(m + 12), type: st.pad.type, t, dur: 16 * sd * 0.95, vol: st.pad.vol, a: 0.25, d: 0.3, s: 0.8, r: 0.4,
            detune: det, filter: st.pad.filter || 0 });
        }
      }
    }
    // arpeggio in the second and third section
    if ((section === 1 || section === 2) && !intro) {
      const p = s.arpPattern;
      const idx = p[inBar % p.length];
      const m = chord[idx % 4] + 24;
      audio.tone(out, { freq: midiToFreq(m), type: st.arp.type, t, dur: sd * 0.5, vol: st.arp.vol, a: 0.003, d: 0.04, s: 0.3, r: 0.06,
        filter: st.arp.filter || 0, echo: st.arp.echo || 0 });
    }
    // lead melody
    if (!intro) {
      const phrase = section === 2 ? s.B : s.A;
      const notes = phrase[bar % 4];
      for (const n of notes) {
        if (n.step !== inBar) continue;
        let m = s.degreeToMidi(n.deg) + 12 * st.lead.oct;
        if (section === 3 && bar % 4 === 3 && n === notes[notes.length - 1]) m = chord[0] + 12 * (st.lead.oct + 1); // resolve
        audio.tone(out, { freq: midiToFreq(m), type: st.lead.type, t, dur: n.len * sd * 0.85, vol: st.lead.vol, a: 0.01, d: 0.08, s: 0.6, r: 0.12,
          vibrato: st.lead.vib, echo: st.lead.echo, filter: st.lead.filter || 0 });
      }
    }
  }
}

function kick(out, t) {
  audio.tone(out, { freq: 150, type: 'sine', t, dur: 0.12, vol: 0.55, slide: 0.3, a: 0.002, d: 0.05, s: 0.6, r: 0.08 });
}
function snare(out, t, clap, vol = 0.16) {
  audio.noise(out, { t, dur: 0.1, vol, type: 'bandpass', freq: clap ? 1400 : 2000, q: 0.8, r: 0.08 });
  if (!clap) audio.tone(out, { freq: 190, type: 'triangle', t, dur: 0.05, vol: vol * 0.8, slide: 0.6 });
}
function hat(out, t, vol, freq = 7500) {
  audio.noise(out, { t, dur: 0.025, vol, type: 'highpass', freq, r: 0.03 });
}

export const music = new Player();
