import { getLevel } from "../shared/levels";
import { Gel, Lens } from "./lens";
import { MAX_LENSES } from "./shader";
import { Tiles } from "./tiles";
import type { View } from "./view";

/** What the first screen shows: a finished gradient with four lenses drifting over it. */
export class Backdrop {
  readonly level = getLevel(1);
  private readonly tiles = new Tiles(this.level, this.level.colors.map((_, i) => i), { x: 8, y: 8 }, () => {});
  private readonly lenses = Array.from({ length: MAX_LENSES }, (_, i) => new Lens(this.path(i, 0), 4));
  private readonly gel = new Gel(MAX_LENSES);
  private time = 0;

  constructor(private readonly view: View) {
    this.tiles.finishAll();
  }

  /** Slow loops that cross now and then, so the lenses meet, flow together and part. */
  private path(i: number, t: number) {
    const { cols, rows } = this.level;
    const x = Math.sin(t * (0.11 + i * 0.017) + i * 1.9);
    const y = Math.sin(t * (0.15 - i * 0.013) + i * 2.6 + 0.8);
    return { x: (cols - 1) * (0.5 + 0.44 * x), y: (rows - 1) * (0.5 + 0.42 * y) };
  }

  update(dt: number) {
    this.time += dt;
    this.tiles.update(dt);
    this.lenses.forEach((lens, i) => {
      lens.update(this.path(i, this.time), dt);
      lens.write(i, this.gel);
    });
  }

  draw() {
    const { cols, rows, zone } = this.level;
    const { inner, outer, target, drop, dropColor } = this.tiles;
    const { lens, shape, mood, fill } = this.gel;
    this.view.draw({ cols, rows, zone, inner, outer, target, aim: NOWHERE, home: NOWHERE, mine: NOWHERE, lens, shape, mood, fill, drop, dropColor });
  }
}

const NOWHERE = [0, 0, 0, 0];
