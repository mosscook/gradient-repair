import {
  CircleGeometry, Color, DataTexture, ExtrudeGeometry, Group, InstancedMesh, Matrix4, Mesh, MeshBasicMaterial, NearestFilter,
  Quaternion, RGBAFormat, Euler, FloatType, Shape, Vector2, Vector3, LinearSRGBColorSpace, BufferGeometry, Float32BufferAttribute,
} from "three";
import { labToRgb, type Lab } from "../shared/color";
import type { BoardLook } from "./crystal-material";

export interface BoardPlan {
  cols: number;
  rows: number;
  colors: Lab[];
  anchors: Set<number>;
}

export interface Carrier {
  readonly grip: Vector3;
  readonly tilt: { x: number; z: number };
  /** Soaks tiles up instead of holding them. */
  readonly soaks: boolean;
}

export const TRAY_COLOR = "#f3f2ee";
export const FLOOR_COLOR = "#cfd0d4";
export const TRAY_DEPTH = 0.15;
const TRAY_RIM = 0.52;
const TILE = 0.94;
const CARRIED_SIZE = 0.62;

type Move =
  | { kind: "rest" }
  | { kind: "wait"; left: number }
  | { kind: "lift"; t: number; from: Vector3; by: Carrier }
  | { kind: "held"; by: Carrier }
  | { kind: "soak"; t: number; from: Vector3; by: Carrier }
  | { kind: "inside" }
  | { kind: "pour"; t: number }
  | { kind: "fly"; t: number; time: number; from: Vector3; fromSize: number; arc: number; flips: number }
  | { kind: "hop"; t: number };

interface Tile {
  cell: number;
  at: Vector3;
  size: number;
  tiltX: number;
  tiltZ: number;
  move: Move;
}

function roundedSquare(size: number, radius: number): Shape {
  return roundedRect(size, size, radius);
}

function roundedRect(w: number, h: number, r: number): Shape {
  const s = new Shape();
  const x = -w / 2;
  const y = -h / 2;
  s.moveTo(x + r, y).lineTo(x + w - r, y).quadraticCurveTo(x + w, y, x + w, y + r);
  s.lineTo(x + w, y + h - r).quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  s.lineTo(x + r, y + h).quadraticCurveTo(x, y + h, x, y + h - r);
  s.lineTo(x, y + r).quadraticCurveTo(x, y, x + r, y);
  return s;
}

/** A flat slab with its top at height 0. The top shows its exact color and the sides are a little darker. */
function slab(shape: Shape, depth: number, bevel: number, sideShade: number): BufferGeometry {
  const g = new ExtrudeGeometry(shape, { depth: depth - bevel, bevelEnabled: true, bevelSize: bevel, bevelThickness: bevel, bevelOffset: -bevel, bevelSegments: 2, curveSegments: 6 });
  g.rotateX(-Math.PI / 2);
  g.computeBoundingBox();
  g.translate(0, -g.boundingBox!.max.y, 0);
  const n = g.getAttribute("normal");
  const colors = new Float32Array(n.count * 3);
  for (let i = 0; i < n.count; i++) {
    const up = n.getY(i);
    const shade = up > 0.99 ? 1 : up > 0.2 ? 0.93 : sideShade - 0.08 * Math.abs(n.getX(i));
    colors.fill(shade, i * 3, i * 3 + 3);
  }
  g.setAttribute("color", new Float32BufferAttribute(colors, 3));
  return g;
}

function ringShape(outer: number, inner: number, radius: number): BufferGeometry {
  const s = roundedSquare(outer, radius);
  s.holes.push(roundedSquare(inner, Math.max(0.02, radius - (outer - inner) / 2)));
  return new ExtrudeGeometry(s, { depth: 0.001, bevelEnabled: false, curveSegments: 6 }).rotateX(-Math.PI / 2);
}

const tileShape = slab(roundedSquare(TILE, 0.12), 0.14, 0.018, 0.74);
const pinShape = new CircleGeometry(0.055, 20).rotateX(-Math.PI / 2);
const holeRing = ringShape(0.9, 0.76, 0.12);
const targetRing = ringShape(1.0, 0.86, 0.15);
const targetHalo = ringShape(1.07, 0.79, 0.18);

const matrix = new Matrix4();
const quat = new Quaternion();
const euler = new Euler();
const scale = new Vector3();
const goal = new Vector3();

/** The tiles, the tray they sit in, and every move a tile can make. */
export class Board {
  readonly group = new Group();
  private readonly tiles: Tile[];
  private readonly mesh: InstancedMesh;
  private readonly tileOf: number[];
  private readonly rings = new Map<number, Mesh>();
  private readonly target = new Group();
  private readonly targetInk: MeshBasicMaterial;
  private readonly pixels: Float32Array;
  private readonly texture: DataTexture;
  private pixelsStale = true;

  constructor(readonly plan: BoardPlan, cells: number[], look: BoardLook, private readonly onLand: (cell: number) => void = () => {}) {
    const { cols, rows, colors, anchors } = plan;
    this.tileOf = [...cells];

    const tray = new Mesh(slab(roundedRect(cols + TRAY_RIM * 2, rows + TRAY_RIM * 2, 0.45), 0.42, 0.05, 0.8), new MeshBasicMaterial({ color: TRAY_COLOR, vertexColors: true }));
    tray.position.y = -TRAY_DEPTH;
    this.group.add(tray);

    this.mesh = new InstancedMesh(tileShape, new MeshBasicMaterial({ vertexColors: true }), colors.length);
    this.mesh.frustumCulled = false;
    const color = new Color();
    colors.forEach((lab, i) => this.mesh.setColorAt(i, color.setRGB(...labToRgb(lab), LinearSRGBColorSpace)));
    this.group.add(this.mesh);

    this.tiles = colors.map(() => ({ cell: -1, at: new Vector3(), size: 1, tiltX: 0, tiltZ: 0, move: { kind: "rest" } }));
    cells.forEach((tile, cell) => {
      if (tile < 0) return;
      this.tiles[tile]!.cell = cell;
      this.center(cell, this.tiles[tile]!.at);
    });

    const pins = new InstancedMesh(pinShape, new MeshBasicMaterial({ transparent: true, opacity: 0.6, depthWrite: false }), Math.max(1, anchors.size));
    pins.count = anchors.size;
    [...anchors].forEach((cell, i) => {
      pins.setMatrixAt(i, matrix.makeTranslation(this.center(cell, goal).setY(0.004)));
      pins.setColorAt(i, color.set(colors[cell]![0] < 0.5 ? "#ffffff" : "#1c1c22"));
    });
    this.group.add(pins);

    this.targetInk = new MeshBasicMaterial({ color: "#000000" });
    const halo = new Mesh(targetHalo, new MeshBasicMaterial({ color: "#ffffff" }));
    const ink = new Mesh(targetRing, this.targetInk);
    ink.position.y = 0.003;
    this.target.add(halo, ink);
    this.target.position.y = 0.008;
    this.target.visible = false;
    this.group.add(this.target);

    this.pixels = new Float32Array(cols * rows * 4);
    this.texture = new DataTexture(this.pixels, cols, rows, RGBAFormat, FloatType);
    this.texture.minFilter = this.texture.magFilter = NearestFilter;
    look.uBoard.value = this.texture;
    look.uBoardSize.value = new Vector2(cols, rows);
    this.update(0);
  }

  center(cell: number, out: Vector3): Vector3 {
    const { cols, rows } = this.plan;
    return out.set((cell % cols) - (cols - 1) / 2, 0, Math.floor(cell / cols) - (rows - 1) / 2);
  }

  /** The cell at a position given in cells, or -1 off the board. */
  cellAt(x: number, y: number): number {
    const c = Math.round(x);
    const r = Math.round(y);
    return c >= 0 && r >= 0 && c < this.plan.cols && r < this.plan.rows ? r * this.plan.cols + c : -1;
  }

  tileAt(cell: number): number {
    return this.tileOf[cell] ?? -1;
  }

  colorOf(tile: number): Color {
    return new Color().setRGB(...labToRgb(this.plan.colors[tile]!), LinearSRGBColorSpace);
  }

  /** Drops the tiles in one after another from the top left corner. */
  dealIn() {
    for (const t of this.tiles) {
      if (t.cell < 0) continue;
      const wait = 0.05 * ((t.cell % this.plan.cols) + Math.floor(t.cell / this.plan.cols));
      t.size = 0;
      t.move = { kind: "wait", left: wait };
    }
  }

  /** A tile leaves its cell and rises into someone's hands. */
  lift(cell: number, tile: number, by: Carrier, ringColor: Color, instantly = false) {
    const t = this.tiles[tile]!;
    if (cell >= 0) this.tileOf[cell] = -1;
    t.cell = -1;
    if (by.soaks) t.move = instantly ? { kind: "inside" } : { kind: "soak", t: 0, from: t.at.clone(), by };
    else t.move = instantly ? { kind: "held", by } : { kind: "lift", t: 0, from: t.at.clone(), by };
    this.pixelsStale = true;
    const ring = new Mesh(holeRing, new MeshBasicMaterial({ color: ringColor }));
    this.center(cell, ring.position).setY(-TRAY_DEPTH + 0.004);
    this.rings.get(cell)?.removeFromParent();
    this.rings.set(cell, ring);
    this.group.add(ring);
  }

  /** The carried tile goes down on `cell`, and the tile that was there, if any, leaps to `home`. */
  place(cell: number, tile: number, home: number, sent: number | null) {
    this.tileOf[cell] = tile;
    const t = this.tiles[tile]!;
    if (t.move.kind === "soak" || t.move.kind === "inside") {
      t.cell = cell;
      t.size = 0;
      t.move = { kind: "pour", t: 0 };
    } else this.send(tile, cell, 0.2, 0.12, 0);
    if (sent !== null) {
      this.tileOf[home] = sent;
      const far = this.center(cell, new Vector3()).distanceTo(this.center(home, goal));
      this.send(sent, home, 0.42 + far * 0.035, 1.1 + far * 0.16, 1);
    }
    this.rings.get(home)?.removeFromParent();
    this.rings.delete(home);
    this.pixelsStale = true;
  }

  /** Runs a wave through the finished board, starting from the middle. */
  celebrate() {
    for (const t of this.tiles) {
      if (t.cell < 0) continue;
      t.move = { kind: "hop", t: -this.center(t.cell, goal).length() * 0.09 - 0.35 };
    }
  }

  /** Shows which cell the button will act on. */
  aim(cell: number, color: Color | null) {
    this.target.visible = cell >= 0 && color !== null;
    if (!color || cell < 0) return;
    this.center(cell, goal);
    const hole = this.tileAt(cell) < 0;
    this.target.position.set(goal.x, hole ? -TRAY_DEPTH + 0.01 : 0.008, goal.z);
    this.targetInk.color.copy(color);
  }

  /** Height of whatever is under someone's feet. */
  groundAt(x: number, y: number): number {
    const cell = this.cellAt(x, y);
    return cell >= 0 && this.tileAt(cell) >= 0 ? 0 : -TRAY_DEPTH;
  }

  private send(tile: number, cell: number, time: number, arc: number, flips: number) {
    const t = this.tiles[tile]!;
    t.cell = cell;
    t.move = { kind: "fly", t: 0, time, from: t.at.clone(), fromSize: t.size, arc, flips };
  }

  update(dt: number) {
    for (let i = 0; i < this.tiles.length; i++) {
      const t = this.tiles[i]!;
      const m = t.move;
      let flip = 0;
      switch (m.kind) {
        case "rest":
          this.center(t.cell, t.at);
          t.size += (1 - t.size) * Math.min(1, dt * 14);
          t.tiltX = t.tiltZ = 0;
          break;
        case "wait":
          m.left -= dt;
          if (m.left <= 0) t.move = { kind: "rest" };
          break;
        case "lift": {
          m.t = Math.min(1, m.t + dt / 0.36);
          const u = Math.max(0, (m.t - 0.35) / 0.65);
          const e = u * u * (3 - 2 * u);
          t.at.lerpVectors(m.from, m.by.grip, e);
          t.at.y += Math.sin(u * Math.PI) * 0.22;
          t.size = 1 + (CARRIED_SIZE - 1) * e;
          if (m.t >= 1) t.move = { kind: "held", by: m.by };
          break;
        }
        case "held": {
          const k = Math.min(1, dt * 26);
          t.at.lerp(m.by.grip, k);
          t.size += (CARRIED_SIZE - t.size) * k;
          t.tiltX += (m.by.tilt.x - t.tiltX) * k;
          t.tiltZ += (m.by.tilt.z - t.tiltZ) * k;
          break;
        }
        case "soak": {
          // The tile melts into a blob in its cell, then runs up into the tip.
          m.t = Math.min(1, m.t + dt / 0.46);
          const u = Math.max(0, (m.t - 0.55) / 0.45);
          t.size = 1 - 0.97 * m.t ** 1.6;
          t.at.lerpVectors(m.from, m.by.grip, u * u);
          t.tiltX = t.tiltZ = Math.sin(m.t * 30) * 0.05;
          if (m.t >= 1) t.move = { kind: "inside" };
          break;
        }
        case "inside":
          t.size = 0;
          break;
        case "pour": {
          // The color lands as a drop and spreads out to fill the cell, a touch too far at first.
          m.t = Math.min(1, m.t + dt / 0.42);
          const u = Math.max(0, (m.t - 0.2) / 0.8);
          this.center(t.cell, t.at);
          t.at.y = Math.sin(u * Math.PI) * 0.05;
          t.tiltX = t.tiltZ = 0;
          t.size = u === 0 ? 0 : 1 + 1.9 * (u - 1) ** 3 + 0.9 * (u - 1) ** 2;
          if (m.t >= 1) {
            t.move = { kind: "rest" };
            this.onLand(t.cell);
          }
          break;
        }
        case "fly": {
          m.t = Math.min(1, m.t + dt / m.time);
          const e = m.t * m.t * (3 - 2 * m.t);
          t.at.lerpVectors(m.from, this.center(t.cell, goal), e);
          t.at.y += Math.sin(m.t * Math.PI) * m.arc;
          t.size = m.fromSize + (1 - m.fromSize) * e;
          t.tiltX *= 1 - e;
          t.tiltZ *= 1 - e;
          flip = e * m.flips * Math.PI * 2;
          if (m.t >= 1) {
            t.move = { kind: "rest" };
            this.onLand(t.cell);
          }
          break;
        }
        case "hop":
          m.t += dt;
          this.center(t.cell, t.at);
          t.at.y = m.t > 0 && m.t < 0.5 ? Math.sin((m.t / 0.5) * Math.PI) * 0.55 : 0;
          if (m.t >= 0.5) t.move = { kind: "rest" };
          break;
      }
      quat.setFromEuler(euler.set(t.tiltX + flip, 0, t.tiltZ));
      this.mesh.setMatrixAt(i, matrix.compose(t.at, quat, scale.setScalar(Math.max(0.0001, t.size))));
    }
    this.mesh.instanceMatrix.needsUpdate = true;
    if (this.pixelsStale) this.repaint();
  }

  private repaint() {
    this.pixelsStale = false;
    const tray = new Color(TRAY_COLOR);
    this.tileOf.forEach((tile, cell) => {
      const [r, g, b] = tile >= 0 ? labToRgb(this.plan.colors[tile]!) : [tray.r, tray.g, tray.b];
      this.pixels.set([r, g, b, 1], cell * 4);
    });
    this.texture.needsUpdate = true;
  }

  dispose() {
    this.group.removeFromParent();
    this.texture.dispose();
    this.mesh.dispose();
  }
}
