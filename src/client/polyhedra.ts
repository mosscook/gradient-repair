import { BufferGeometry, Float32BufferAttribute, Vector3 } from "three";
import type { Crystal } from "../shared/protocol";

export interface Polyhedron {
  geometry: BufferGeometry;
  /** Outward normal and distance from the center, for every flat face. */
  faces: Array<{ normal: Vector3; distance: number }>;
}

const PHI = (1 + Math.sqrt(5)) / 2;

/** The point and its two rotations through the axes, with every combination of signs. */
function cyclic(x: number, y: number, z: number): Vector3[] {
  const out: Vector3[] = [];
  for (const [a, b, c] of [[x, y, z], [y, z, x], [z, x, y]] as const) {
    for (const sa of a ? [1, -1] : [1]) for (const sb of b ? [1, -1] : [1]) for (const sc of c ? [1, -1] : [1]) out.push(new Vector3(a * sa, b * sb, c * sc));
  }
  return out;
}

const cubeCorners = () => [-1, 1].flatMap((x) => [-1, 1].flatMap((y) => [-1, 1].map((z) => new Vector3(x, y, z))));

/** Corner points, the direction that should point up, the turn that brings a flat face to the front, and a size that makes all six look equally big. */
const SHAPES: Record<Crystal, { points: () => Vector3[]; up: Vector3; spin: number; size: number }> = {
  tetrahedron: { points: () => [new Vector3(1, 1, 1), new Vector3(1, -1, -1), new Vector3(-1, 1, -1), new Vector3(-1, -1, 1)], up: new Vector3(1, 1, 1), spin: -0.785, size: 0.42 },
  cube: { points: cubeCorners, up: new Vector3(0, 1, 0), spin: 0, size: 0.36 },
  octahedron: { points: () => cyclic(1, 0, 0), up: new Vector3(0, 1, 0), spin: 0.785, size: 0.355 },
  dodecahedron: { points: () => [...cubeCorners(), ...cyclic(0, 1 / PHI, PHI)], up: new Vector3(0, 1, PHI), spin: 0, size: 0.31 },
  icosahedron: { points: () => cyclic(0, 1, PHI), up: new Vector3(0, 1, PHI), spin: 0.628, size: 0.31 },
  triacontahedron: { points: () => [...cubeCorners(), ...cyclic(0, 1 / PHI, PHI), ...cyclic(0, PHI, 1)], up: new Vector3(0, 0, 1), spin: 0.554, size: 0.305 },
};

export function buildPolyhedron(crystal: Crystal): Polyhedron {
  const shape = SHAPES[crystal];
  const points = shape.points();
  const reach = Math.max(...points.map((p) => p.length()));
  const up = shape.up.clone().normalize();
  const y = new Vector3(0, 1, 0);
  const axis = new Vector3().crossVectors(up, y);
  const angle = up.angleTo(y);
  for (const p of points) {
    if (axis.lengthSq() > 1e-9) p.applyAxisAngle(axis.clone().normalize(), angle);
    p.applyAxisAngle(y, shape.spin).multiplyScalar(shape.size / reach);
  }
  return buildConvex(points);
}

/** Finds the flat faces around a set of corner points. The center must be inside. */
export function buildConvex(points: Vector3[]): Polyhedron {
  // Every plane through three corners with all the other corners behind it is a face.
  const faces: Polyhedron["faces"] = [];
  const eps = 1e-5;
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      for (let k = j + 1; k < points.length; k++) {
        const normal = points[j]!.clone().sub(points[i]!).cross(points[k]!.clone().sub(points[i]!));
        if (normal.lengthSq() < 1e-12) continue;
        normal.normalize();
        let distance = normal.dot(points[i]!);
        if (distance < 0) {
          normal.negate();
          distance = -distance;
        }
        if (points.some((p) => normal.dot(p) > distance + eps)) continue;
        if (!faces.some((f) => f.normal.distanceTo(normal) < 1e-3)) faces.push({ normal, distance });
      }
    }
  }

  const position: number[] = [];
  const normals: number[] = [];
  const edge: number[] = [];
  for (const { normal, distance } of faces) {
    const ring = points.filter((p) => Math.abs(normal.dot(p) - distance) < eps * 10);
    const mid = ring.reduce((s, p) => s.add(p), new Vector3()).divideScalar(ring.length);
    const u = ring[0]!.clone().sub(mid).normalize();
    const v = new Vector3().crossVectors(normal, u);
    const turn = (p: Vector3) => Math.atan2(p.clone().sub(mid).dot(v), p.clone().sub(mid).dot(u));
    ring.sort((a, b) => turn(a) - turn(b));
    ring.forEach((a, i) => {
      const b = ring[(i + 1) % ring.length]!;
      const side = b.clone().sub(a);
      const toEdge = mid.clone().sub(a).cross(side).length() / side.length();
      for (const p of [mid, a, b]) {
        position.push(p.x, p.y, p.z);
        normals.push(normal.x, normal.y, normal.z);
      }
      edge.push(toEdge, 0, 0);
    });
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(position, 3));
  geometry.setAttribute("normal", new Float32BufferAttribute(normals, 3));
  geometry.setAttribute("edge", new Float32BufferAttribute(edge, 1));
  return { geometry, faces };
}

/** Where a line from the center in this direction leaves the crystal. */
export function surfacePoint(poly: Polyhedron, direction: Vector3): Vector3 {
  const d = direction.clone().normalize();
  let t = Infinity;
  for (const f of poly.faces) {
    const toward = f.normal.dot(d);
    if (toward > 1e-6) t = Math.min(t, f.distance / toward);
  }
  return d.multiplyScalar(t);
}
