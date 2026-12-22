import type { Rgb } from "../shared/color";
import { type Body, type Point } from "./physics";

const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);

/** How one gel lens looks: a head, two blobs that trail behind it, a wobble, and the color inside. */
export class Lens {
  private readonly head: Point;
  private readonly near: Point;
  private readonly far: Point;
  private wobble = 0;
  private wobbleSpeed = 0;
  private fill = 0;
  private full = false;
  private color: Rgb = [0, 0, 0];
  private size = 0;
  private readonly phase = Math.random() * 10;

  constructor(at: Point) {
    this.head = { ...at };
    this.near = { ...at };
    this.far = { ...at };
  }

  get position(): Point {
    return this.head;
  }

  absorb(color: Rgb, instantly = false) {
    this.color = color;
    this.full = true;
    if (instantly) this.fill = 1;
    else this.jiggle(0.7);
  }

  release() {
    this.full = false;
    this.jiggle(0.9);
  }

  jiggle(amount: number) {
    this.wobbleSpeed += amount * 1.6;
  }

  update(body: Body, time: number, dt: number) {
    // A slow figure of eight, so a lens at rest still seems to float.
    const t = time * 0.8 + this.phase;
    this.head.x = body.x + Math.sin(t) * 0.018;
    this.head.y = body.y + Math.sin(t * 2) * 0.012;
    const chase = (p: Point, to: Point, rate: number) => {
      p.x += (to.x - p.x) * damp(rate, dt);
      p.y += (to.y - p.y) * damp(rate, dt);
      const dx = p.x - to.x;
      const dy = p.y - to.y;
      const d = Math.hypot(dx, dy);
      if (d > 0.42) {
        p.x = to.x + (dx / d) * 0.42;
        p.y = to.y + (dy / d) * 0.42;
      }
    };
    chase(this.near, this.head, 13);
    chase(this.far, this.near, 9);
    this.wobbleSpeed += (-this.wobble * 260 - this.wobbleSpeed * 9) * dt;
    this.wobble = Math.max(-0.12, Math.min(0.12, this.wobble + this.wobbleSpeed * dt));
    this.fill += ((this.full ? 1 : 0) - this.fill) * damp(this.full ? 9 : 11, dt);
    if (!this.full && this.fill < 0.01) this.fill = 0;
    this.size += (1 + (this.full ? 0.06 : 0) + Math.sin(t * 1.3) * 0.012 - this.size) * damp(8, dt);
  }

  write(slot: number, lens: Float32Array, tail: Float32Array, fill: Float32Array) {
    lens.set([this.head.x, this.head.y, this.near.x, this.near.y], slot * 4);
    tail.set([this.far.x, this.far.y, this.size, this.wobble], slot * 4);
    fill.set([...this.color, this.fill], slot * 4);
  }
}
