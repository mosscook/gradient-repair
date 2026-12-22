import { Color, InstancedMesh, Matrix4, MeshBasicMaterial, Quaternion, TetrahedronGeometry, Vector3 } from "three";

const MAX = 160;
const matrix = new Matrix4();
const scale = new Vector3();

/** Little shards kicked up by skids, landings and wins. */
export class Sparks {
  readonly mesh = new InstancedMesh(new TetrahedronGeometry(0.05), new MeshBasicMaterial(), MAX);
  private readonly bits = Array.from({ length: MAX }, () => ({
    at: new Vector3(), v: new Vector3(), q: new Quaternion().random(), spin: new Vector3().randomDirection(), age: 1, life: 0, size: 1,
  }));
  private next = 0;

  constructor() {
    this.mesh.frustumCulled = false;
    const white = new Color("#ffffff");
    for (let i = 0; i < MAX; i++) this.mesh.setColorAt(i, white);
  }

  burst(at: Vector3, color: Color, count: number, power: number, drift?: { x: number; z: number }) {
    for (let i = 0; i < count; i++) {
      const b = this.bits[this.next]!;
      const a = Math.random() * Math.PI * 2;
      const out = power * (0.4 + Math.random() * 0.8);
      b.at.copy(at);
      b.v.set(Math.cos(a) * out + (drift?.x ?? 0), power * (0.7 + Math.random()), Math.sin(a) * out + (drift?.z ?? 0));
      b.age = 0;
      b.life = 0.3 + Math.random() * 0.3 + power * 0.06;
      b.size = 0.5 + Math.random() * 0.8;
      this.mesh.setColorAt(this.next, color);
      this.next = (this.next + 1) % MAX;
    }
    this.mesh.instanceColor!.needsUpdate = true;
  }

  update(dt: number) {
    this.bits.forEach((b, i) => {
      b.age += dt;
      const left = Math.max(0, 1 - b.age / Math.max(0.01, b.life));
      if (left > 0) {
        b.v.y -= 9 * dt;
        b.at.addScaledVector(b.v, dt);
        if (b.at.y < 0.02) {
          b.at.y = 0.02;
          b.v.y *= -0.4;
        }
        b.q.multiply(spin.setFromAxisAngle(b.spin, dt * 9));
      }
      this.mesh.setMatrixAt(i, matrix.compose(b.at, b.q, scale.setScalar(left * b.size + 1e-5)));
    });
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

const spin = new Quaternion();
