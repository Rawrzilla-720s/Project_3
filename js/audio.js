// Generated soundscape (Web Audio API, no audio files). Nothing plays until the player presses
// "Start sound" in this visit, it stops on "Stop sound", and the on/off state is never saved,
// so a reload is always silent.
//
// What the sound responds to:
//   puzzle complexity -> setComplexity(0..1): the pad's filter opens and the chord rises as the
//                        board gets closer to solved (heuristic falls).
//   algorithm work    -> solverPulse(expanded, frontier): a tick whose pitch follows the
//                        log of nodes expanded and whose loudness follows the frontier size.
//   completion        -> celebrate(): a rising arpeggio.

const CHORD = [196.0, 246.94, 293.66]; // G3 B3 D4: a warm major triad

export class Soundscape {
  constructor() {
    this.ctx = null;
    this.on = false;
  }

  start() {
    if (this.on) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    this.ctx = this.ctx || new Ctx();
    const ctx = this.ctx;
    ctx.resume();

    this.master = ctx.createGain();
    this.master.gain.value = 0;
    this.master.connect(ctx.destination);
    this.master.gain.linearRampToValueAtTime(0.5, ctx.currentTime + 1.2);

    // Pad: three detuned triangles through a low-pass filter with a slow wobble.
    this.filter = ctx.createBiquadFilter();
    this.filter.type = 'lowpass';
    this.filter.frequency.value = 500;
    this.filter.Q.value = 4;
    this.filter.connect(this.master);
    this.padGain = ctx.createGain();
    this.padGain.gain.value = 0.12;
    this.padGain.connect(this.filter);
    this.oscs = CHORD.map((f, i) => {
      const o = ctx.createOscillator();
      o.type = 'triangle';
      o.frequency.value = f;
      o.detune.value = (i - 1) * 6;
      o.connect(this.padGain);
      o.start();
      return o;
    });
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    lfo.frequency.value = 0.08;
    lfoGain.gain.value = 120;
    lfo.connect(lfoGain).connect(this.filter.frequency);
    lfo.start();
    this.lfo = lfo;

    // Wind: filtered noise, quiet.
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1;
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.value = 700;
    band.Q.value = 0.6;
    const windGain = ctx.createGain();
    windGain.gain.value = 0.025;
    noise.connect(band).connect(windGain).connect(this.master);
    noise.start();
    this.noise = noise;

    this.on = true;
  }

  stop() {
    if (!this.on || !this.ctx) return;
    const ctx = this.ctx;
    const t = ctx.currentTime;
    this.master.gain.cancelScheduledValues(t);
    this.master.gain.setValueAtTime(this.master.gain.value, t);
    this.master.gain.linearRampToValueAtTime(0, t + 0.3);
    const nodes = [...this.oscs, this.lfo, this.noise];
    setTimeout(() => {
      nodes.forEach((n) => { try { n.stop(); } catch (e) { /* already stopped */ } });
      ctx.suspend();
    }, 350);
    this.on = false;
  }

  /** 0 = far from solved, 1 = solved. Opens the filter and lifts the chord. */
  setComplexity(progress) {
    if (!this.on) return;
    const p = Math.max(0, Math.min(1, progress));
    const t = this.ctx.currentTime;
    this.filter.frequency.setTargetAtTime(350 + p * 2200, t, 0.4);
    this.oscs.forEach((o, i) => o.frequency.setTargetAtTime(CHORD[i] * (1 + p * 0.5), t, 0.6));
  }

  /** A soft tick for each legal move. */
  tick() {
    if (!this.on) return;
    this.blip(880, 0.04, 0.06);
  }

  /** Called with search progress: higher pitch as the search grows, louder with a bigger frontier. */
  solverPulse(expanded, frontier) {
    if (!this.on) return;
    const pitch = 220 * Math.pow(2, Math.min(4, Math.log10(Math.max(10, expanded)) - 1));
    const vol = Math.min(0.12, 0.03 + Math.log10(Math.max(10, frontier)) * 0.015);
    this.blip(pitch, vol, 0.08);
  }

  /** Cutoff: a low falling tone, so a stopped search never sounds like a win. */
  cutoff() {
    if (!this.on) return;
    this.blip(180, 0.1, 0.5, 110);
  }

  celebrate() {
    if (!this.on) return;
    [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => setTimeout(() => this.blip(f, 0.12, 0.4), i * 120));
  }

  blip(freq, vol, dur, endFreq) {
    const ctx = this.ctx;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.setValueAtTime(freq, t);
    if (endFreq) o.frequency.exponentialRampToValueAtTime(endFreq, t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }
}
