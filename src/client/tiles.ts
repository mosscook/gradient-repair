import { type Rgb, labToRgb } from "../shared/color";
import { type Level, zoneCells, zoneCount } from "../shared/levels";
import type { Point } from "./physics";
import { MAX_DROPS } from "./shader";

/** How far a color has to reach from the middle of its cell to cover the corners. */
const FULL = 0.62;
const EMPTY: Rgb = [0.0068, 0.0072, 0.009];

const SOAK_TIME = 0.3;
const POUR_TIME = 0.34;
/** How long a new board takes to appear, from the first tile to the last. */
const WAVE = 1.3;

interface Cell {
  inner: Rgb;
  outer: Rgb;
  from: number;
  to: number;
  t: number;
  time: number;
  /** Goes up with every change, so that a drop landing late can tell it is no longer wanted. */
  turn: number;
}

interface Drop {
  color: Rgb;
  from: Point;
  to: number;
  turn: number;
  t: number;
  time: number;
}

const smooth = (t: number) => t * t * (3 - 2 * t);

/** The colors on the board and how they move: soaking away, pouring in, flying home as drops, and melting together. */
export class Tiles {
  readonly inner: Float32Array;
  readonly outer: Float32Array;
  readonly target: Float32Array;
  readonly drop = new Float32Array(MAX_DROPS * 4);
  readonly dropColor = new Float32Array(MAX_DROPS * 3);
  private readonly colors: Rgb[];
  private readonly cells: Cell[];
  /** Cells that are changing. The rest of a large board costs nothing. */
  private readonly moving = new Set<number>();
  /** Cells melting into the finished gradient, with the time each still waits. */
  private readonly melting = new Map<number, number>();
  private drops: Drop[] = [];

  /** With `origin`, the board appears in a wave from there. */
  constructor(private readonly level: Level, tiles: readonly number[], origin: Point | null, private readonly onLand: (tile: Rgb) => void) {
    this.colors = level.colors.map(labToRgb);
    this.inner = new Float32Array(tiles.length * 4);
    this.outer = new Float32Array(tiles.length * 4);
    this.target = new Float32Array(tiles.length * 4);
    const pace = WAVE / Math.hypot(level.cols, level.rows);
    this.cells = tiles.map((tile, i) => {
      this.target.set(this.colors[i]!, i * 4);
      const inner = tile < 0 ? EMPTY : this.colors[tile]!;
      if (!origin) return { inner, outer: inner, from: FULL, to: FULL, t: 1, time: 1, turn: 0 };
      const { x, y } = this.place(i);
      const wait = 0.1 + Math.hypot(x - origin.x, y - origin.y) * pace;
      return { inner, outer: EMPTY, from: 0, to: FULL, t: -wait / 0.7, time: 0.7, turn: 0 };
    });
    this.cells.forEach((_, i) => {
      this.write(i);
      if (origin) this.moving.add(i);
    });
  }

  color(tile: number): Rgb {
    return this.colors[tile]!;
  }

  /** The tile's color shrinks into the lens above it. */
  soak(cell: number, tile: number) {
    this.change(cell, this.colors[tile]!, EMPTY, FULL, 0, SOAK_TIME);
  }

  /** A color flows out of the lens, over whatever was there. */
  pour(cell: number, tile: number, over: number | null) {
    this.change(cell, this.colors[tile]!, over === null ? EMPTY : this.colors[over]!, 0.45, FULL, POUR_TIME);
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
    this.change(cell, EMPTY, EMPTY, FULL, FULL, 0.01);
  }

  /** The edges between the tiles of a zone dissolve, starting from one cell. */
  finish(zone: number, from: number | null) {
    const start = from === null ? null : this.place(from);
    for (const cell of zoneCells(this.level, zone)) {
      if (!start) this.target[cell * 4 + 3] = 1;
      else {
        const { x, y } = this.place(cell);
        this.melting.set(cell, 0.35 + Math.hypot(x - start.x, y - start.y) * 0.09);
      }
    }
  }

  finishAll() {
    for (let zone = 0; zone < zoneCount(this.level); zone++) this.finish(zone, null);
  }

  place(cell: number): Point {
    return { x: cell % this.level.cols, y: Math.floor(cell / this.level.cols) };
  }

  update(dt: number) {
    for (const i of this.moving) {
      const c = this.cells[i]!;
      c.t = Math.min(1, c.t + dt / c.time);
      if (c.t >= 1) {
        // Once a color is all gone, what was around it is all there is.
        if (c.to === 0) c.inner = c.outer;
        c.from = c.to = FULL;
        this.moving.delete(i);
      }
      this.write(i);
    }
    for (const [cell, wait] of this.melting) {
      if (wait > 0) {
        this.melting.set(cell, wait - dt);
        continue;
      }
      const melt = Math.min(1, this.target[cell * 4 + 3]! + dt / 1.1);
      this.target[cell * 4 + 3] = melt;
      if (melt === 1) this.melting.delete(cell);
    }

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

  private write(i: number) {
    const c = this.cells[i]!;
    this.inner.set(c.inner, i * 4);
    this.inner[i * 4 + 3] = c.t >= 1 ? 1 : c.from + (c.to - c.from) * smooth(Math.max(0, c.t));
    this.outer.set(c.outer, i * 4);
    this.outer[i * 4 + 3] = this.level.anchors.has(i) ? 1 : 0;
  }

  private land(d: Drop) {
    if (this.cells[d.to]!.turn !== d.turn) return;
    this.change(d.to, d.color, EMPTY, 0.12, FULL, POUR_TIME);
    this.onLand(d.color);
  }

  private change(cell: number, inner: Rgb, outer: Rgb, from: number, to: number, time: number) {
    const c = this.cells[cell]!;
    Object.assign(c, { inner, outer, from, to, t: 0, time, turn: c.turn + 1 });
    this.moving.add(cell);
    this.write(cell);
  }
}
