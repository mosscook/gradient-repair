import { getLevel } from "../shared/levels";
import { Lens } from "./lens";
import { MAX_LENSES } from "./shader";
import { Tiles } from "./tiles";
import type { View } from "./view";

/** What the first screen shows: a finished gradient with four lenses drifting over it. */
export class Backdrop {
  readonly level = getLevel(7);
  private readonly tiles = new Tiles(this.level, this.level.colors.map((_, i) => i), true, () => {});
  private readonly lenses = Array.from({ length: MAX_LENSES }, (_, i) => new Lens(this.path(i, 0)));
  private readonly lens = new Float32Array(MAX_LENSES * 4);
  private readonly tail = new Float32Array(MAX_LENSES * 4);
  private readonly fill = new Float32Array(MAX_LENSES * 4);
  private time = 0;

  constructor(private readonly view: View) {
    this.tiles.finish();
  }

  /** Slow loops that cross now and then, so the lenses meet, flow together and part. */
  private path(i: number, t: number) {
    const { cols, rows } = this.level;
    const x = Math.sin(t * (0.11 + i * 0.017) + i * 1.9);
    const y = Math.sin(t * (0.15 - i * 0.013) + i * 2.6 + 0.8);
    return { x: (cols - 1) * (0.5 + 0.44 * x), y: (rows - 1) * (0.5 + 0.42 * y), vx: 0, vy: 0 };
  }

  update(dt: number) {
    this.time += dt;
    this.tiles.update(dt);
    this.lenses.forEach((lens, i) => {
      lens.update(this.path(i, this.time), this.time, dt);
      lens.write(i, this.lens, this.tail, this.fill);
    });
  }

  draw() {
    const { cols, rows } = this.level;
    const { inner, outer, melt, drop, dropColor } = this.tiles;
    this.view.draw({ cols, rows, inner, outer, melt, time: this.time, aim: NOWHERE, home: NOWHERE, lens: this.lens, tail: this.tail, fill: this.fill, drop, dropColor });
  }
}

const NOWHERE = [0, 0, 0];
