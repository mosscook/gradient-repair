import { BufferAttribute, BufferGeometry, type Material, Mesh, Vector3 } from "three";

const RINGS = 9;
const SIDES = 6;

const mid = new Vector3();
const span = new Vector3();
const side = new Vector3();
const lift = new Vector3();
const tangent = new Vector3();
const point = new Vector3();

/** A bendy stick arm or leg. It keeps its length, so it folds at the knee or elbow when the ends come together. */
export class Limb extends Mesh<BufferGeometry, Material> {
  private readonly data = new Float32Array(RINGS * SIDES * 3);

  constructor(material: Material, private readonly reach: number, private readonly radius: number) {
    super(new BufferGeometry(), material);
    this.geometry.setAttribute("position", new BufferAttribute(this.data, 3));
    const index: number[] = [];
    for (let r = 0; r < RINGS - 1; r++) {
      for (let s = 0; s < SIDES; s++) {
        const a = r * SIDES + s;
        const b = r * SIDES + ((s + 1) % SIDES);
        index.push(a, b, a + SIDES, b, b + SIDES, a + SIDES);
      }
    }
    this.geometry.setIndex(index);
    this.frustumCulled = false;
  }

  /** `bend` is the direction the knee or elbow points. */
  pose(from: Vector3, to: Vector3, bend: Vector3) {
    span.subVectors(to, from);
    const d = span.length();
    const slack = Math.sqrt(Math.max(0, this.reach * this.reach - d * d));
    mid.addVectors(from, to).multiplyScalar(0.5).addScaledVector(bend, slack * 0.95);
    let v = 0;
    for (let r = 0; r < RINGS; r++) {
      const t = r / (RINGS - 1);
      const u = 1 - t;
      point.set(0, 0, 0).addScaledVector(from, u * u).addScaledVector(mid, 2 * u * t).addScaledVector(to, t * t);
      tangent.set(0, 0, 0).addScaledVector(from, -2 * u).addScaledVector(mid, 2 * u - 2 * t).addScaledVector(to, 2 * t);
      if (tangent.lengthSq() < 1e-10) tangent.copy(span);
      tangent.normalize();
      side.crossVectors(tangent, Math.abs(tangent.x) < 0.9 ? X : Z).normalize();
      lift.crossVectors(tangent, side);
      for (let s = 0; s < SIDES; s++) {
        const a = (s / SIDES) * Math.PI * 2;
        const cs = Math.cos(a) * this.radius;
        const sn = Math.sin(a) * this.radius;
        this.data[v++] = point.x + side.x * cs + lift.x * sn;
        this.data[v++] = point.y + side.y * cs + lift.y * sn;
        this.data[v++] = point.z + side.z * cs + lift.z * sn;
      }
    }
    this.geometry.getAttribute("position").needsUpdate = true;
  }
}

const X = new Vector3(1, 0, 0);
const Z = new Vector3(0, 0, 1);
