import { type Lab, type Seen, fitGamut, hexToLab, seenDifference, toSeen } from "./color";

export interface Level {
  index: number;
  cols: number;
  rows: number;
  /** Target color of every cell, row by row. Tile n is the tile that belongs in cell n. */
  colors: Lab[];
  /** The same colors in the form used to compare them. */
  seen: Seen[];
  /** Cells that start correct and stay put. */
  anchors: Set<number>;
}

/**
 * Tiles closer than this look the same, so either one is accepted in either place.
 * Without it a board could look finished and not count. The tests make sure that
 * tiles are either this close or clearly further apart.
 */
export const SAME_COLOR = 3;

type AnchorStyle = "top" | "sides" | "frame" | "dashes" | "studs" | "corners";

/**
 * line: colors blend along one direction. The step is in whole cells, so [2, 1]
 *       runs at an angle and cells on the same diagonal share a color exactly.
 * mesh: a coarse grid of colors with a smooth surface through all of them.
 */
type Gradient =
  | { kind: "line"; step: [number, number]; stops: string[] }
  | { kind: "mesh"; grid: string[][] };

interface LevelSpec {
  size: [cols: number, rows: number];
  gradient: Gradient;
  anchors: AnchorStyle;
}

const line = (step: [number, number], ...stops: string[]): Gradient => ({ kind: "line", step, stops });
const mesh = (...rows: string[]): Gradient => ({ kind: "mesh", grid: rows.map((r) => r.split(" ")) });

/**
 * These colors were tuned so that every two cells of a 12 by 9 board can be told
 * apart by eye. Run the level tests after changing any of them.
 */
const MESHES: Gradient[] = [
  mesh("#e90606 #d0b912 #fffbe1", "#8e0642 #cc7cbb #9ad5e2", "#0b0621 #3945b8 #108ce8"),
  mesh("#065b57 #58e9ff #ffffdc", "#0c2171 #745a6b #388a18", "#fd43e8 #d83c41 #ff8112"),
  mesh("#dfa51d #e96939 #c41548", "#dafaa9 #d0b0bd #8c5d99", "#13c4bf #2395d8 #0d2976"),
  mesh("#060657 #50a2e0 #56fff7", "#992889 #dd9faa #6c9a6c", "#e13343 #f39c0f #ffff2f"),
  mesh("#ffa8b1 #ca6aff #1406e5", "#ff9f07 #ad4f49 #4ba2c6", "#f3fc1e #648439 #144347"),
];

const SPECS: LevelSpec[] = [
  { size: [4, 3], gradient: line([1, 0], "#ff6b6b", "#ffc857", "#5fcf94", "#3a8fe0"), anchors: "top" },
  { size: [5, 4], gradient: mesh("#eae939 #fd9b54 #f05673", "#23b08f #469fee #5246c4"), anchors: "sides" },
  { size: [5, 4], gradient: mesh("#ff5d73 #ffe066", "#4a3fc0 #2fd0b0"), anchors: "dashes" },
  { size: [6, 4], gradient: MESHES[1]!, anchors: "dashes" },
  { size: [6, 5], gradient: mesh("#0d6fec #57c5ce #ffffaf", "#b61072 #b75a30 #ffb3d2"), anchors: "sides" },
  { size: [7, 5], gradient: MESHES[0]!, anchors: "dashes" },
  { size: [7, 6], gradient: MESHES[2]!, anchors: "dashes" },
  { size: [8, 6], gradient: MESHES[3]!, anchors: "studs" },
  { size: [9, 6], gradient: MESHES[4]!, anchors: "studs" },
  { size: [10, 7], gradient: MESHES[1]!, anchors: "studs" },
  { size: [11, 8], gradient: MESHES[0]!, anchors: "studs" },
  { size: [12, 9], gradient: MESHES[2]!, anchors: "corners" },
];

export const AUTHORED_LEVELS = SPECS.length;

/** After the authored levels the largest board repeats with the mesh gradients turned and flipped. */
function specFor(index: number): LevelSpec {
  const spec = SPECS[index];
  if (spec) return spec;
  const n = index - SPECS.length;
  const base = MESHES[(n + 3) % MESHES.length]!;
  if (base.kind !== "mesh") throw new Error("expected a mesh gradient");
  let grid = base.grid;
  if (n % 2 === 0) grid = grid.map((r) => [...r].reverse());
  if (n % 4 < 2) grid = [...grid].reverse();
  if (n % 8 < 4) grid = grid[0]!.map((_, c) => grid.map((r) => r[c]!));
  return { size: [12, 9], gradient: { kind: "mesh", grid }, anchors: "corners" };
}

/** Lagrange weights: the curve passes through every control color. */
function weights(count: number, t: number): number[] {
  if (count === 1) return [1];
  return Array.from({ length: count }, (_, i) => {
    let w = 1;
    for (let j = 0; j < count; j++) if (j !== i) w *= (t * (count - 1) - j) / (i - j);
    return w;
  });
}

function blend(parts: Array<[Lab, number]>): Lab {
  const out: Lab = [0, 0, 0];
  for (const [lab, w] of parts) for (let k = 0; k < 3; k++) out[k]! += lab[k]! * w;
  return out;
}

function paint(gradient: Gradient, cols: number, rows: number): Lab[] {
  const cells: Lab[] = [];
  if (gradient.kind === "line") {
    const stops = gradient.stops.map(hexToLab);
    const [dx, dy] = gradient.step;
    const total = dx * (cols - 1) + dy * (rows - 1);
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const t = ((c * dx + r * dy) / total) * (stops.length - 1);
        const i = Math.min(stops.length - 2, Math.floor(t));
        cells.push(fitGamut(blend([[stops[i]!, 1 - (t - i)], [stops[i + 1]!, t - i]])));
      }
    }
    return cells;
  }
  const grid = gradient.grid.map((r) => r.map(hexToLab));
  for (let r = 0; r < rows; r++) {
    const wy = weights(grid.length, r / (rows - 1));
    for (let c = 0; c < cols; c++) {
      const wx = weights(grid[0]!.length, c / (cols - 1));
      cells.push(fitGamut(blend(grid.flatMap((line, j) => line.map((lab, i): [Lab, number] => [lab, wx[i]! * wy[j]!])))));
    }
  }
  return cells;
}

function anchorCells(style: AnchorStyle, cols: number, rows: number): Set<number> {
  const out = new Set<number>();
  const midC = (cols - 1) / 2;
  const midR = (rows - 1) / 2;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const top = r === 0;
      const side = c === 0 || c === cols - 1;
      const edge = top || side || r === rows - 1;
      const corner = side && (top || r === rows - 1);
      const nearMid = (v: number, m: number) => v === Math.floor(m);
      const keep =
        style === "top" ? top
        : style === "sides" ? side
        : style === "frame" ? edge
        : style === "dashes" ? corner || (edge && (c + r) % 2 === 0)
        : style === "studs" ? corner || (edge && (nearMid(c, midC) || nearMid(r, midR))) || (nearMid(c, midC) && nearMid(r, midR))
        : corner;
      if (keep) out.add(r * cols + c);
    }
  }
  return out;
}

const cache = new Map<number, Level>();

export function getLevel(index: number): Level {
  let level = cache.get(index);
  if (!level) {
    const { size: [cols, rows], gradient, anchors } = specFor(index);
    const colors = paint(gradient, cols, rows);
    level = { index, cols, rows, colors, seen: colors.map(toSeen), anchors: anchorCells(anchors, cols, rows) };
    cache.set(index, level);
  }
  return level;
}

export const fits = (level: Level, tile: number, cell: number) =>
  tile === cell || seenDifference(level.seen[tile]!, level.seen[cell]!) < SAME_COLOR;
