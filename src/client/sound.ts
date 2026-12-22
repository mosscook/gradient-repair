/** Small glassy sounds made on the spot, so there is nothing to download. */
export class Sound {
  private ctx: AudioContext | null = null;
  private out: GainNode | null = null;
  muted = localStorage.getItem("muted") === "1";

  /** iPads only allow sound after a tap, so this is called from one. */
  unlock() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.out = this.ctx.createGain();
      this.out.gain.value = this.muted ? 0 : 0.5;
      this.out.connect(this.ctx.destination);
    }
    void this.ctx.resume();
  }

  setMuted(on: boolean) {
    this.muted = on;
    localStorage.setItem("muted", on ? "1" : "0");
    if (this.out) this.out.gain.value = on ? 0 : 0.5;
  }

  private ping(freq: number, { at = 0, length = 0.4, volume = 0.3, bend = 1, type = "sine" as OscillatorType } = {}) {
    if (!this.ctx || !this.out || this.ctx.state !== "running") return;
    const t = this.ctx.currentTime + at;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    osc.frequency.exponentialRampToValueAtTime(freq * bend, t + length);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    osc.connect(gain).connect(this.out);
    osc.start(t);
    osc.stop(t + length + 0.02);
  }

  pick() {
    this.ping(520, { bend: 1.5, length: 0.16, volume: 0.22 });
    this.ping(1560, { at: 0.05, length: 0.3, volume: 0.08 });
  }

  land() {
    this.ping(330, { bend: 0.7, length: 0.12, volume: 0.25, type: "triangle" });
    this.ping(1320, { length: 0.25, volume: 0.06 });
  }

  nope() {
    this.ping(210, { length: 0.1, volume: 0.22, type: "triangle" });
    this.ping(170, { at: 0.1, length: 0.16, volume: 0.22, type: "triangle" });
  }

  bump(force: number) {
    this.ping(900 + Math.random() * 300, { length: 0.18, volume: Math.min(0.16, force * 0.03) });
  }

  win() {
    [523, 659, 784, 1047, 1319, 1568].forEach((f, i) => {
      this.ping(f, { at: i * 0.11, length: 1.1, volume: 0.2 });
      this.ping(f * 2, { at: i * 0.11 + 0.02, length: 0.7, volume: 0.05 });
    });
  }
}
