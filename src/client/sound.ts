/** Notes that sound calm in any order: a pentatonic scale, low to high. */
const SCALE = [196, 220, 261.6, 293.7, 329.6, 392, 440, 523.3, 587.3, 659.3];
const VOLUME = 0.5;

/** Soft, round sounds made on the spot, so there is nothing to download. */
export class Sound {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  muted = localStorage.getItem("muted") === "1";

  /** iPads only allow sound after a tap, so this is called from one. */
  unlock() {
    if (!this.ctx) {
      const ctx = new AudioContext();
      this.ctx = ctx;
      this.out = ctx.createGain();
      this.out.gain.value = this.muted ? 0 : VOLUME;
      // A dark echo gives the notes some room to fade in.
      const soften = new BiquadFilterNode(ctx, { type: "lowpass", frequency: 1800 });
      const echo = new DelayNode(ctx, { delayTime: 0.31, maxDelayTime: 1 });
      const again = new GainNode(ctx, { gain: 0.34 });
      const dark = new BiquadFilterNode(ctx, { type: "lowpass", frequency: 900 });
      this.out.connect(soften).connect(ctx.destination);
      soften.connect(echo).connect(dark).connect(again).connect(echo);
      again.connect(ctx.destination);
    }
    void this.ctx.resume();
  }

  setMuted(on: boolean) {
    this.muted = on;
    localStorage.setItem("muted", on ? "1" : "0");
    if (this.out) this.out.gain.value = on ? 0 : VOLUME;
  }

  private note(freq: number, { at = 0, attack = 0.02, length = 0.9, volume = 0.16, from = 1 } = {}) {
    if (!this.ctx || !this.out || this.ctx.state !== "running") return;
    const t = this.ctx.currentTime + at;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.frequency.setValueAtTime(freq * from, t);
    osc.frequency.exponentialRampToValueAtTime(freq, t + 0.09);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    osc.connect(gain).connect(this.out);
    osc.start(t);
    osc.stop(t + length + 0.05);
  }

  /** `light` is how light the tile is, from 0 to 1. Lighter tiles sound higher. */
  private pitch(light: number) {
    return SCALE[Math.min(SCALE.length - 1, Math.max(0, Math.round(light * (SCALE.length - 1))))]!;
  }

  pick(light: number) {
    this.note(this.pitch(light), { from: 0.72, volume: 0.17 });
  }

  drop(light: number) {
    this.note(this.pitch(light), { from: 1.3, volume: 0.17 });
    this.note(this.pitch(light) / 2, { from: 1.4, length: 0.5, volume: 0.12 });
  }

  /** A displaced tile settling into its new spot. */
  land(light: number) {
    this.note(this.pitch(light) * 2, { attack: 0.03, length: 0.7, volume: 0.045 });
  }

  nope() {
    this.note(110, { from: 1.25, attack: 0.012, length: 0.24, volume: 0.24 });
  }

  /** A finished zone. */
  zone() {
    [293.7, 440, 587.3].forEach((f, i) => this.note(f, { at: 0.3 + i * 0.13, attack: 0.05, length: 1.8, volume: 0.1 }));
  }

  join() {
    this.note(392, { length: 1.2, volume: 0.08 });
    this.note(587.3, { at: 0.14, length: 1.4, volume: 0.08 });
  }

  win() {
    [196, 293.7, 392, 440, 587.3, 659.3, 880].forEach((f, i) => this.note(f, { at: i * 0.24, attack: 0.12, length: 3.2, volume: 0.11 }));
  }
}
