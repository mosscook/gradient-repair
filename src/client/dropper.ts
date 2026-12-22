import { Color, CylinderGeometry, Group, LatheGeometry, Mesh, MeshBasicMaterial, SphereGeometry, Vector2, Vector3 } from "three";
import type { Crystal } from "../shared/protocol";
import { ACCENTS, type Avatar, type AvatarMotion, INK } from "./avatar";
import { type BoardLook, crystalMaterial } from "./crystal-material";
import { buildConvex } from "./polyhedra";
import { Sway } from "./sway";

/** The stems get more facets in the same order as the crystals do. */
const SIDES: Record<Crystal, number> = { tetrahedron: 3, cube: 4, octahedron: 5, dodecahedron: 6, icosahedron: 8, triacontahedron: 12 };

const TIP = -0.42;
const SHOULDER = -0.16;
const NECK = 0.3;
const HOVER = 0.66;
const SOAK_TIME = 0.5;
const SQUIRT_TIME = 0.34;

const bulbShape = new LatheGeometry(
  [[0, 0], [0.135, 0], [0.13, 0.045], [0.125, 0.07], [0.145, 0.14], [0.163, 0.23], [0.16, 0.31], [0.13, 0.385], [0.07, 0.43], [0, 0.44]].map(([x, y]) => new Vector2(x, y)),
  28,
);
const collarShape = new CylinderGeometry(0.15, 0.15, 0.055, 28);
const shineShape = new SphereGeometry(0.03, 10, 8).scale(0.7, 1.9, 0.5);
const eyeShape = new SphereGeometry(0.042, 14, 10).scale(1, 1.25, 0.5);
const pupilShape = new SphereGeometry(0.021, 10, 8).scale(1, 1.3, 0.6);
const streamShape = new CylinderGeometry(0.022, 0.034, 1, 10).translate(0, -0.5, 0);
const shadowShape = new CylinderGeometry(0.17, 0.17, 0.001, 24);

const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const smooth = (t: number) => t * t * (3 - 2 * t);

/** A hovering eyedropper: a faceted crystal stem under a black rubber bulb. It soaks a tile up and squirts it out again. */
export class Dropper implements Avatar {
  readonly root = new Group();
  readonly accent: Color;
  readonly grip = new Vector3();
  readonly tilt = { x: 0, z: 0 };
  readonly soaks = true;
  cheering = false;
  ground = 0;

  private readonly body = new Group();
  private readonly glass: Mesh;
  private readonly material: ReturnType<typeof crystalMaterial>;
  private readonly bulb = new Group();
  private readonly eyes: Mesh[] = [];
  private readonly stream: Mesh;
  private readonly streamInk = new MeshBasicMaterial();
  private readonly shadow: Mesh;
  private readonly sway = new Sway(0.022, 0.05, 0.5, 120, 11);

  private yaw = 0;
  private idle = 0;
  private clock = Math.random() * 10;
  private height = 0;
  private blinkAt = 1 + Math.random() * 3;
  private spin = 0;
  /** How full the stem is, from 0 to 1. */
  private level = 0;
  private squeeze = 0;
  private action: { kind: "soak" | "squirt"; t: number } | null = null;

  constructor(readonly crystal: Crystal, look: BoardLook) {
    this.accent = new Color(ACCENTS[crystal]);
    const sides = SIDES[crystal];
    const ring = (r: number, y: number) =>
      Array.from({ length: sides }, (_, i) => {
        const a = ((i + 0.5) / sides) * Math.PI * 2 + Math.PI / 2;
        return new Vector3(Math.cos(a) * r, y, Math.sin(a) * r);
      });
    const wide = sides === 3 ? 0.18 : sides === 4 ? 0.165 : 0.15;
    const poly = buildConvex([...ring(0.03, TIP), ...ring(wide, SHOULDER), ...ring(wide * 0.88, NECK)]);
    this.material = crystalMaterial(poly, this.accent.clone().lerp(new Color("#ffffff"), 0.75), this.accent.getHSL({ h: 0, s: 0, l: 0 }).h, look);
    this.glass = new Mesh(poly.geometry, this.material);

    const rubber = new MeshBasicMaterial({ color: INK });
    const collar = new Mesh(collarShape, new MeshBasicMaterial({ color: this.accent }));
    collar.position.y = NECK + 0.02;
    this.bulb.position.y = NECK + 0.045;
    const shine = new Mesh(shineShape, new MeshBasicMaterial({ color: "#8b8b96" }));
    shine.position.set(-0.092, 0.315, 0.1);
    shine.rotation.set(-0.35, 0, 0.35);
    this.bulb.add(new Mesh(bulbShape, rubber), shine);
    for (const s of [-1, 1]) {
      const eye = new Mesh(eyeShape, new MeshBasicMaterial({ color: "#ffffff" }));
      eye.position.set(s * 0.058, 0.215, 0.146);
      eye.rotation.y = s * 0.35;
      const pupil = new Mesh(pupilShape, rubber);
      pupil.position.set(-s * 0.006, 0.004, 0.017);
      eye.add(pupil);
      this.eyes.push(eye);
      this.bulb.add(eye);
    }

    this.stream = new Mesh(streamShape, this.streamInk);
    this.stream.visible = false;
    this.shadow = new Mesh(shadowShape, new MeshBasicMaterial({ color: "#000000", transparent: true, opacity: 0.15, depthWrite: false }));
    this.body.add(this.glass, collar, this.bulb);
    this.root.add(this.body, this.stream, this.shadow);
  }

  set faded(on: boolean) {
    this.material.uniforms.uFade!.value = on ? 1 : 0;
  }

  pick(color: Color, instantly = false) {
    this.material.uniforms.uLiquid!.value.copy(color);
    this.streamInk.color.copy(color);
    this.idle = 0;
    if (instantly) this.level = 1;
    else this.action = { kind: "soak", t: 0 };
  }

  drop() {
    this.action = { kind: "squirt", t: 0 };
    this.idle = 0;
  }

  jolt(amount: number) {
    this.sway.jolt(-amount);
  }

  update(m: AvatarMotion, dt: number) {
    if (dt <= 0) return;
    this.clock += dt;
    const speed = Math.hypot(m.vx, m.vz);
    this.idle = speed > 0.15 ? 0 : this.idle + dt;
    const wanted = speed > 0.35 ? Math.atan2(m.vx, m.vz) : this.idle > 0.8 || this.cheering ? 0 : this.yaw;
    this.yaw += Math.atan2(Math.sin(wanted - this.yaw), Math.cos(wanted - this.yaw)) * damp(speed > 0.35 ? 9 : 5, dt);
    this.sway.update(m.vx, m.vz, this.yaw, dt);
    this.height += (this.ground - this.height) * damp(10, dt);

    // The bulb is squeezed before soaking and lets go to draw the color in. Squirting is one hard squeeze.
    let dip = 0;
    let press = 0;
    let flow = 0;
    if (this.action) {
      const soak = this.action.kind === "soak";
      this.action.t = Math.min(1, this.action.t + dt / (soak ? SOAK_TIME : SQUIRT_TIME));
      const t = this.action.t;
      if (soak) {
        dip = Math.sin(Math.min(1, t * 1.25) * Math.PI) * 0.17;
        press = t < 0.3 ? t / 0.3 : Math.max(0, 1 - (t - 0.3) / 0.5);
        this.level = smooth(Math.max(0, Math.min(1, (t - 0.25) / 0.7)));
        flow = t > 0.2 && t < 0.92 ? 1 : 0;
      } else {
        dip = Math.sin(t * Math.PI) * 0.07;
        press = Math.sin(Math.min(1, t * 1.2) * Math.PI);
        this.level = 1 - smooth(Math.min(1, t / 0.75));
        flow = t < 0.75 ? 1 : 0;
      }
      if (t >= 1) {
        if (soak) this.jolt(-1.6);
        this.action = null;
      }
    }
    this.squeeze += (press - this.squeeze) * damp(30, dt);

    const bobbing = Math.sin(this.clock * 2.7) * 0.03;
    const party = this.cheering ? Math.abs(Math.sin(this.clock * 5)) * 0.22 : 0;
    this.spin = this.cheering ? this.spin + dt * 7 : this.spin * (1 - damp(6, dt));
    const y = HOVER + bobbing - dip + party;
    const { leanX, leanZ, squash } = this.sway;
    this.body.position.set(0, y, 0);
    this.body.rotation.set(leanZ, 0, -leanX);
    this.body.scale.set(1 - squash * 0.4, 1 + squash, 1 - squash * 0.4);
    this.bulb.scale.set(1 - this.squeeze * 0.34, 1 + this.squeeze * 0.06, 1 - this.squeeze * 0.2);

    // The liquid stays level while the glass tips, with a little slosh.
    const slosh = Math.sin(this.clock * 9) * Math.min(0.12, speed * 0.02);
    this.material.uniforms.uFill!.value.set(leanX * 1.2 + slosh, leanZ * 1.2, this.level > 0.01 ? TIP + 0.03 + this.level * (NECK - TIP - 0.1) : -9);

    this.root.position.set(m.x, this.height, m.z);
    this.root.rotation.y = this.yaw + this.spin;
    this.root.updateMatrixWorld();
    this.grip.set(0, TIP, 0).applyMatrix4(this.body.matrixWorld);

    this.stream.visible = flow > 0;
    if (flow) {
      this.stream.position.set(0, TIP + 0.02, 0).applyMatrix4(this.body.matrix);
      this.stream.scale.set(0.9 + 0.3 * Math.sin(this.clock * 50), Math.max(0.02, this.stream.position.y), 0.9 + 0.3 * Math.sin(this.clock * 50));
    }
    this.shadow.position.y = 0.007;
    this.shadow.scale.setScalar(1 - party * 0.8 + dip * 0.6);

    this.blinkAt -= dt;
    if (this.blinkAt < -0.13) this.blinkAt = 1.5 + Math.random() * 3.5;
    const open = this.blinkAt < 0 || this.squeeze > 0.6 ? 0.15 : 1;
    for (const eye of this.eyes) eye.scale.y += (open - eye.scale.y) * damp(40, dt);
  }

  dispose() {
    this.glass.geometry.dispose();
    this.material.dispose();
    this.root.removeFromParent();
  }
}
