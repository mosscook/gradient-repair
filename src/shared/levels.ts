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

type AnchorStyle = "sides" | "dashes" | "studs" | "corners";

/** A coarse grid of colors. The board is a smooth surface through all of them. */
type Mesh = string[][];

interface LevelSpec {
  size: [cols: number, rows: number];
  mesh: Mesh;
  anchors: AnchorStyle;
}

const mesh = (...rows: string[]): Mesh => rows.map((r) => r.split(" "));

/**
 * The colors were tuned together with the board sizes, for two things at once: the step from
 * any tile to the next is gentle, and any two tiles can still be told apart by eye. Run the
 * level tests after changing a color or a size.
 */
const BIG: Mesh[] = [
  mesh("#fffaff #ef988e #e1005a", "#bae5dc #a99694 #6d4262", "#00b9dd #9179d3 #451878"),
  mesh("#00011c #58448a #c79ee2", "#4b0044 #87767a #c2d0eb", "#9c34a1 #e2876d #ffebc6"),
  mesh("#ffbcdb #a5adf0 #324499", "#f7d1b8 #8a7a78 #075d5f", "#f8f8dc #9c8c46 #333d22"),
  mesh("#12484b #5aa4ab #c6e1b1", "#2d5188 #94a0c4 #f7fdff", "#770fb1 #c77497 #f9d5bd"),
];

const SPECS: LevelSpec[] = [
  { size: [5, 4], mesh: mesh("#fffafb #eb8faa", "#99adbe #725e93"), anchors: "sides" },
  { size: [6, 4], mesh: mesh("#f2ffed #00a29e", "#d8d1e2 #1c6d8e"), anchors: "dashes" },
  { size: [6, 5], mesh: mesh("#ffc7c1 #d4487b", "#97a2e9 #2b234e"), anchors: "dashes" },
  { size: [7, 5], mesh: mesh("#ffd2cd #babcd6 #498aa2", "#f097a4 #9e8fbf #386d94", "#f277be #9163af #044589"), anchors: "dashes" },
  { size: [8, 5], mesh: mesh("#005374 #889998 #e0dcbe", "#384ea3 #8da0c5 #dbc9c3", "#7c32c6 #a082d2 #eadfed"), anchors: "dashes" },
  { size: [8, 6], mesh: mesh("#fff6ef #e2a9ac #ea5e99", "#b3d8e7 #bba4c2 #8f5e97", "#12c5dd #869dd7 #5659a3"), anchors: "studs" },
  { size: [9, 6], mesh: mesh("#50285e #4d628c #7591f7", "#934169 #8b888d #b6d1fe", "#ed3373 #c9a0a5 #fffafe"), anchors: "studs" },
  { size: [10, 7], mesh: mesh("#f1cef3 #cae6e3 #4fa690", "#e8b6a4 #8ca09e #00738a", "#dd716a #8e889e #4358a8"), anchors: "studs" },
  { size: [11, 8], mesh: mesh("#14454a #2d91b5 #57ccb6", "#2f3f79 #8484a9 #c4cebe", "#9446c2 #d597a2 #c6c57f"), anchors: "studs" },
  { size: [12, 9], mesh: BIG[0]!, anchors: "studs" },
  { size: [12, 9], mesh: BIG[1]!, anchors: "corners" },
  { size: [12, 9], mesh: BIG[2]!, anchors: "corners" },
];

export const AUTHORED_LEVELS = SPECS.length;

/** After the authored levels the largest board repeats, with its gradients flipped so they look new. */
function specFor(index: number): LevelSpec {
  const spec = SPECS[index];
  if (spec) return spec;
  const n = index - SPECS.length;
  let grid = BIG[(n + 3) % BIG.length]!;
  if (n % 2 === 1) grid = grid.map((r) => [...r].reverse());
  if (n % 8 < 4) grid = [...grid].reverse();
  return { size: [12, 9], mesh: grid, anchors: "corners" };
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

function paint(colors: Mesh, cols: number, rows: number): Lab[] {
  const grid = colors.map((r) => r.map(hexToLab));
  const cells: Lab[] = [];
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
        style === "sides" ? side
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
    const { size: [cols, rows], mesh: colorGrid, anchors } = specFor(index);
    const colors = paint(colorGrid, cols, rows);
    level = { index, cols, rows, colors, seen: colors.map(toSeen), anchors: anchorCells(anchors, cols, rows) };
    cache.set(index, level);
  }
  return level;
}

export const fits = (level: Level, tile: number, cell: number) =>
  tile === cell || seenDifference(level.seen[tile]!, level.seen[cell]!) < SAME_COLOR;
