import type { Rgb } from "../shared/color";
import type { Point } from "./physics";

/** Sizes in cells. An empty lens is half as wide as a tile. */
const EMPTY = 0.25;
const HOLDING = 0.4;
const HELD_COLOR = 0.31;
/** How far the gel reaches while it closes around a tile, and for how long. */
const AROUND = 0.62;
const SPREAD_TIME = 0.17;

/** A lens that has been in one place this long, in seconds, goes quiet. */
const RESTLESS = 5;
const QUIET_RIM = 0.4;

const TAU = Math.PI * 2;
const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

/** A value on a spring. A low `damping` makes it swing past its target a few times. */
class Spring {
  v = 0;
  constructor(public x: number, private readonly beats: number, private readonly damping: number) {}

  update(target: number, dt: number) {
    const w = TAU * this.beats;
    // Small steps keep a stiff spring steady when a frame takes long.
    const steps = Math.ceil(dt / 0.008);
    for (let i = 0; i < steps; i++) {
      this.v += ((target - this.x) * w * w - 2 * this.damping * w * this.v) * (dt / steps);
      this.x += this.v * (dt / steps);
    }
  }
}

/** How one gel lens looks and moves. Where it goes is decided elsewhere. */
export class Lens {
  private readonly head: Point;
  private readonly tail: Point;
  private readonly last: Point;
  private readonly speed: Point = { x: 0, y: 0 };
  /** The stretch along the way it moves, stored at twice its angle, so that back and forth are the same. */
  private readonly stretchX = new Spring(0, 2.6, 0.17);
  private readonly stretchY = new Spring(0, 2.6, 0.17);
  private readonly radius = new Spring(0, 2.7, 0.4);
  private readonly core = new Spring(0, 3, 0.55);
  private square = 0;
  private color: Rgb = [0, 0, 0];
  private full = false;
  /** Runs once the gel has closed around the tile below. */
  private closing: { left: number; then(): void } | null = null;
  private still = 0;
  private calm = 0;
  private turn = Math.random() * TAU;
  private beat = Math.random() * TAU;

  /** `scale` is for the first screen, where the lenses are larger than the tiles. */
  constructor(at: Point, private readonly scale = 1) {
    this.head = { ...at };
    this.tail = { ...at };
    this.last = { ...at };
  }

  get position(): Point {
    return this.head;
  }

  /** True while the gel is closing around a tile. */
  get busy() {
    return this.closing !== null;
  }

  hold(color: Rgb) {
    this.color = color;
    this.full = true;
    this.core.x = HELD_COLOR;
  }

  /** Flows out around the tile below, and then takes its color in. */
  take(color: Rgb, then: () => void) {
    this.close(() => {
      this.color = color;
      this.full = true;
      this.core.x = HELD_COLOR * 1.25;
      then();
    });
  }

  /** Flows out over the tile below, and then leaves its color there. */
  give(then: () => void) {
    this.close(() => {
      this.full = false;
      this.core.x = 0;
      this.core.v = 0;
      then();
    });
  }

  /** Skips to the end of whatever it is doing. */
  finish() {
    const done = this.closing;
    this.closing = null;
    done?.then();
  }

  jiggle() {
    this.stretchX.v += 4.5;
    this.still = 0;
  }

  private close(then: () => void) {
    this.finish();
    this.closing = { left: SPREAD_TIME, then };
    this.still = 0;
  }

  update(at: Point, dt: number) {
    if (dt <= 0) return;
    const { speed, last, head, tail } = this;
    speed.x += ((at.x - last.x) / dt - speed.x) * ease(28, dt);
    speed.y += ((at.y - last.y) / dt - speed.y) * ease(28, dt);
    last.x = at.x;
    last.y = at.y;
    const pace = Math.hypot(speed.x, speed.y);

    this.still = pace > 0.06 ? 0 : this.still + dt;
    this.calm += ((this.still > RESTLESS ? 1 : 0) - this.calm) * ease(this.still > RESTLESS ? 0.9 : 7, dt);
    const lively = 1 - this.calm;

    // At rest it turns slowly, breathes, and drifts a hair around its place.
    this.turn = (this.turn + 0.55 * lively * dt) % (TAU * 10);
    this.beat += 1.5 * lively * dt;
    const drift = 0.022 * this.scale * lively;
    head.x = at.x + Math.sin(this.beat) * drift;
    head.y = at.y + Math.sin(this.beat * 2) * drift * 0.7;

    const long = Math.min(0.4, pace * 0.05);
    const angle = 2 * Math.atan2(speed.y, speed.x);
    this.stretchX.update(long * Math.cos(angle), dt);
    this.stretchY.update(long * Math.sin(angle), dt);

    tail.x += (head.x - tail.x) * ease(15, dt);
    tail.y += (head.y - tail.y) * ease(15, dt);
    const behind = Math.hypot(tail.x - head.x, tail.y - head.y);
    const most = 0.5 * this.scale;
    if (behind > most) {
      tail.x = head.x + ((tail.x - head.x) / behind) * most;
      tail.y = head.y + ((tail.y - head.y) / behind) * most;
    }

    if (this.closing && (this.closing.left -= dt) <= 0) this.finish();
    const around = this.closing !== null;
    this.square += ((around ? 1 : this.full ? 0.3 : 0) - this.square) * ease(13, dt);
    this.radius.update(around ? AROUND : this.full ? HOLDING : EMPTY * (1 + 0.05 * lively * Math.sin(this.beat * 1.3)), dt);
    this.core.update(!this.full ? 0 : around ? AROUND * 0.8 : HELD_COLOR, dt);
  }

  write(slot: number, out: Gel) {
    const { head, tail, scale } = this;
    const limit = (v: number) => Math.min(0.46, Math.max(-0.46, v));
    out.lens.set([head.x, head.y, tail.x, tail.y], slot * 4);
    out.shape.set([limit(this.stretchX.x), limit(this.stretchY.x), Math.max(0, this.radius.x) * scale, this.square], slot * 4);
    out.mood.set([this.turn, (1 - this.calm) * (this.full ? 0.45 : 1), 1 - (1 - QUIET_RIM) * this.calm, 0], slot * 4);
    out.fill.set([...this.color, this.full ? Math.max(0, this.core.x) * scale : 0], slot * 4);
  }
}

/** The numbers the shader needs for every lens. */
export class Gel {
  readonly lens: Float32Array;
  readonly shape: Float32Array;
  readonly mood: Float32Array;
  readonly fill: Float32Array;

  constructor(count: number) {
    [this.lens, this.shape, this.mood, this.fill] = Array.from({ length: 4 }, () => new Float32Array(count * 4)) as [Float32Array, Float32Array, Float32Array, Float32Array];
  }

  clear() {
    // A radius of 0 means there is no lens.
    this.shape.fill(0);
    this.fill.fill(0);
  }
}
