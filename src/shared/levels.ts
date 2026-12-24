import { type Lab, fitGamut, hexToLab } from "./color";
import meshes from "./meshes.json";

export interface Level {
  index: number;
  cols: number;
  rows: number;
  /** The board is a grid of square puzzles this many tiles wide. A tile never leaves its own zone. */
  zone: number;
  /** Target color of every cell, row by row. Tile n is the tile that belongs in cell n. */
  colors: Lab[];
  /** Cells that start correct and stay put. */
  anchors: Set<number>;
}

/** Colors at the corners of the zones. The board is a surface stretched through them. */
export type Mesh = Lab[][];

/**
 * How the surface runs through the mesh: 0 is a rounded curve and 1 is straight lines. Straight
 * lines keep neighboring tiles evenly apart, and curves hide the seams between zones.
 */
const STRAIGHT = 0.5;

/** How much each mesh line counts at a point between line `floor(x)` and the next. */
function weights(count: number, x: number): Array<[line: number, weight: number]> {
  const last = count - 1;
  const i = Math.min(last - 1, Math.floor(x));
  const f = x - i;
  const out = new Map<number, number>();
  const add = (line: number, w: number): void => {
    // Past the edge the mesh carries on in the same direction.
    if (line < 0) {
      add(0, 2 * w);
      add(1, -w);
    } else if (line > last) {
      add(last, 2 * w);
      add(last - 1, -w);
    } else out.set(line, (out.get(line) ?? 0) + w);
  };
  const curved = (1 - STRAIGHT) / 2;
  add(i - 1, curved * (-(f ** 3) + 2 * f * f - f));
  add(i, STRAIGHT * (1 - f) + curved * (3 * f ** 3 - 5 * f * f + 2));
  add(i + 1, STRAIGHT * f + curved * (-3 * f ** 3 + 4 * f * f + f));
  add(i + 2, curved * (f ** 3 - f * f));
  return [...out];
}

/** The weights for each row or column of tiles. */
export const spread = (lines: number, zone: number) => Array.from({ length: (lines - 1) * zone }, (_, k) => weights(lines, (k + 0.5) / zone));

/**
 * Blends mesh colors. A plain blend of two hues passes through gray, so the vividness is
 * blended on its own and put back afterwards, which leads the way around the color wheel.
 */
export function blend(mesh: Mesh, across: Array<[number, number]>, down: Array<[number, number]>): Lab {
  let L = 0;
  let a = 0;
  let b = 0;
  let vivid = 0;
  for (const [j, wy] of down) {
    for (const [i, wx] of across) {
      const p = mesh[j]![i]!;
      const w = wx * wy;
      L += w * p[0];
      a += w * p[1];
      b += w * p[2];
      vivid += w * Math.hypot(p[1], p[2]);
    }
  }
  const boost = Math.min(3, Math.max(1, vivid / Math.max(1e-6, Math.hypot(a, b))));
  return fitGamut([L, a * boost, b * boost]);
}

interface Spec {
  zone: number;
  /** Corner colors, one string of hex codes for each row. scripts/meshes.mjs makes them. */
  mesh: string[];
}

const SPECS: Spec[] = meshes;
export const AUTHORED_LEVELS = SPECS.length;
const LARGEST = SPECS.filter((s) => (s.mesh.length - 1) * s.zone === 32);

/** After the authored levels the largest boards come back turned and mirrored, so they look new. */
function meshFor(index: number): { zone: number; mesh: Mesh } {
  const n = index - SPECS.length;
  const { zone, mesh: rows } = SPECS[index] ?? LARGEST[n % LARGEST.length]!;
  let mesh = rows.map((r) => r.split(" ").map(hexToLab));
  if (n < 0) return { zone, mesh };
  const turn = (Math.floor(n / LARGEST.length) % 7) + 1;
  if (turn & 1) mesh = mesh.map((r) => [...r].reverse());
  if (turn & 2) mesh = [...mesh].reverse();
  if (turn & 4) mesh = mesh.map((_, j) => mesh.map((r) => r[j]!));
  return { zone, mesh };
}

/** Each zone keeps its corners. Larger zones also keep the middle of every side and their center. */
function anchorCells(size: number, zone: number): Set<number> {
  const fixed = new Set(zone < 6 ? [0, zone - 1] : [0, zone >> 1, zone - 1]);
  const out = new Set<number>();
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) if (fixed.has(c % zone) && fixed.has(r % zone)) out.add(r * size + c);
  }
  return out;
}

const cache = new Map<number, Level>();

export function getLevel(index: number): Level {
  let level = cache.get(index);
  if (!level) {
    const { zone, mesh } = meshFor(index);
    const lines = spread(mesh.length, zone);
    const size = lines.length;
    const colors = lines.flatMap((down) => lines.map((across) => blend(mesh, across, down)));
    level = { index, cols: size, rows: size, zone, colors, anchors: anchorCells(size, zone) };
    cache.set(index, level);
  }
  return level;
}

export const zoneCount = (l: Level) => (l.cols / l.zone) * (l.rows / l.zone);

export const zoneOf = (l: Level, cell: number) => Math.floor(Math.floor(cell / l.cols) / l.zone) * (l.cols / l.zone) + Math.floor((cell % l.cols) / l.zone);

export function zoneCells(l: Level, zone: number): number[] {
  const across = l.cols / l.zone;
  const first = Math.floor(zone / across) * l.zone * l.cols + (zone % across) * l.zone;
  return Array.from({ length: l.zone ** 2 }, (_, i) => first + Math.floor(i / l.zone) * l.cols + (i % l.zone));
}

/** A finished zone locks, so nobody can disturb it by accident. */
export const zoneDone = (l: Level, cells: readonly number[], zone: number) => zoneCells(l, zone).every((c) => cells[c] === c);
