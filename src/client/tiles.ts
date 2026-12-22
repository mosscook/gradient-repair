import { type Rgb, labToRgb } from "../shared/color";
import type { Level } from "../shared/levels";
import { MAX_DROPS } from "./shader";

/** How far a color has to reach from the middle of its cell to cover the corners. */
const FULL = 0.62;
const EMPTY: Rgb = [0.0068, 0.0072, 0.009];

const SOAK_TIME = 0.42;
const POUR_TIME = 0.5;

interface Cell {
  inner: Rgb;
  outer: Rgb;
  reach: number;
  from: number;
  to: number;
  t: number;
  time: number;
  /** Goes up with every change, so that a drop landing late can tell it is no longer wanted. */
  turn: number;
}

interface Drop {
  color: Rgb;
  from: { x: number; y: number };
  to: number;
  turn: number;
  t: number;
  time: number;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** The colors on the board and how they move: soaking away, pouring in, and flying home as drops. */
export class Tiles {
  readonly inner: Float32Array;
  readonly outer: Float32Array;
  readonly drop = new Float32Array(MAX_DROPS * 4);
  readonly dropColor = new Float32Array(MAX_DROPS * 3);
  melt = 0;
  private melting = false;
  private readonly colors: Rgb[];
  private readonly cells: Cell[];
  private drops: Drop[] = [];

  constructor(private readonly level: Level, tiles: readonly number[], fadeIn: boolean, private readonly onLand: (tile: Rgb) => void) {
    this.colors = level.colors.map(labToRgb);
    const midX = (level.cols - 1) / 2;
    const midY = (level.rows - 1) / 2;
    this.cells = tiles.map((tile, i) => {
      const inner = tile < 0 ? EMPTY : this.colors[tile]!;
      const far = Math.hypot((i % level.cols) - midX, Math.floor(i / level.cols) - midY);
      return fadeIn
        ? { inner, outer: EMPTY, reach: 0, from: 0, to: FULL, t: -0.15 - far * 0.13, time: 0.8, turn: 0 }
        : { inner, outer: inner, reach: FULL, from: FULL, to: FULL, t: 1, time: 1, turn: 0 };
    });
    this.inner = new Float32Array(tiles.length * 4);
    this.outer = new Float32Array(tiles.length * 4);
    this.update(0);
  }

  color(tile: number): Rgb {
    return this.colors[tile]!;
  }

  /** The tile's color shrinks to a point under the lens. */
  soak(cell: number, tile: number) {
    this.change(cell, this.colors[tile]!, EMPTY, FULL, 0, SOAK_TIME);
  }

  /** A color spreads from the middle, over whatever was there. */
  pour(cell: number, tile: number, over: number | null) {
    this.change(cell, this.colors[tile]!, over === null ? EMPTY : this.colors[over]!, 0, FULL, POUR_TIME);
  }

  /** The displaced color beads up and glides to its new cell. */
  fly(tile: number, from: number, to: number) {
    const start = this.place(from);
    const end = this.place(to);
    const far = Math.hypot(end.x - start.x, end.y - start.y);
    this.drops.push({ color: this.colors[tile]!, from: start, to, turn: ++this.cells[to]!.turn, t: 0, time: 0.55 + far * 0.05 });
    if (this.drops.length > MAX_DROPS) this.land(this.drops.shift()!);
  }

  /** Shows an empty cell without any animation. */
  clear(cell: number) {
    this.change(cell, EMPTY, EMPTY, FULL, FULL, 1);
  }

  /** The steps between tiles dissolve, and the gradient is whole again. */
  finish(instantly = false) {
    this.melting = true;
    if (instantly) this.melt = 1;
  }

  place(cell: number) {
    return { x: cell % this.level.cols, y: Math.floor(cell / this.level.cols) };
  }

  update(dt: number) {
    if (this.melting) this.melt += (1 - this.melt) * (1 - Math.exp(-1.6 * dt));
    this.cells.forEach((c, i) => {
      if (c.t < 1) c.t = Math.min(1, c.t + dt / c.time);
      c.reach = c.from + (c.to - c.from) * smooth(Math.max(0, c.t));
      // Once a color is all gone, what was around it is all there is.
      const done = c.t >= 1 && c.to === 0;
      this.inner.set([...(done ? c.outer : c.inner), done ? 1 : c.t >= 1 ? 1 : c.reach], i * 4);
      this.outer.set([...c.outer, this.level.anchors.has(i) ? 1 : 0], i * 4);
    });

    this.drops = this.drops.filter((d) => {
      d.t += dt / d.time;
      if (d.t < 1) return true;
      this.land(d);
      return false;
    });
    this.drop.fill(0);
    this.drops.forEach((d, i) => {
      const end = this.place(d.to);
      const k = smooth(d.t);
      const height = Math.sin(Math.PI * d.t);
      const grown = Math.min(1, d.t * 5) * Math.min(1, (1 - d.t) * 6 + 0.55);
      this.drop.set([d.from.x + (end.x - d.from.x) * k, d.from.y + (end.y - d.from.y) * k - height * 0.25, (0.2 + 0.07 * height) * grown, height], i * 4);
      this.dropColor.set(d.color, i * 3);
    });
  }

  private land(d: Drop) {
    const cell = this.cells[d.to]!;
    if (cell.turn !== d.turn) return;
    this.change(d.to, d.color, EMPTY, 0.12, FULL, POUR_TIME * 0.8);
    this.onLand(d.color);
  }

  private change(cell: number, inner: Rgb, outer: Rgb, from: number, to: number, time: number) {
    const c = this.cells[cell]!;
    Object.assign(c, { inner, outer, from, to, t: 0, time, turn: c.turn + 1 });
  }
}
