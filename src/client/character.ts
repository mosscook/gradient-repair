import { CircleGeometry, Color, Group, Mesh, MeshBasicMaterial, SphereGeometry, Vector3 } from "three";
import type { Crystal } from "../shared/protocol";
import { type BoardLook, crystalMaterial } from "./crystal-material";
import { Limb } from "./limb";
import { buildPolyhedron, surfacePoint } from "./polyhedra";

export const ACCENTS: Record<Crystal, string> = {
  tetrahedron: "#f0483e",
  cube: "#2a74f0",
  octahedron: "#0f9d6c",
  dodecahedron: "#f09a00",
  icosahedron: "#7d45f0",
  triacontahedron: "#f04f9e",
};

const INK = "#25252b";
const BODY_Y = 0.68;
const HIP = { x: 0.085, y: 0.47 };
const LEG = 0.5;
const ARM = 0.4;
const PICK_TIME = 0.34;
const DROP_TIME = 0.26;

const footShape = new SphereGeometry(0.062, 12, 8).scale(1, 0.7, 1.45).translate(0, 0.04, 0.025);
const handShape = new SphereGeometry(0.042, 10, 8);
const eyeShape = new SphereGeometry(0.034, 12, 10);
const glintShape = new SphereGeometry(0.011, 6, 6);
const shadowShape = new CircleGeometry(0.23, 28).rotateX(-Math.PI / 2);

const damp = (rate: number, dt: number) => 1 - Math.exp(-rate * dt);
const smooth = (t: number) => t * t * (3 - 2 * t);

export interface CharacterMotion {
  x: number;
  z: number;
  vx: number;
  vz: number;
  skidding: boolean;
}

/** One crystal with stick arms and legs. All of its movement is worked out from how fast it is going and what it is doing. */
export class Character {
  readonly root = new Group();
  readonly accent: Color;
  /** Where the middle of a carried tile should be, in world space. */
  readonly grip = new Vector3();
  carrying = false;
  cheering = false;
  /** Height of the ground under the feet. */
  ground = 0;

  private readonly body = new Group();
  private readonly gem: Mesh;
  private readonly material: ReturnType<typeof crystalMaterial>;
  private readonly eyes: Mesh[] = [];
  private readonly feet: Mesh[] = [];
  private readonly hands: Mesh[] = [];
  private readonly legs: Limb[] = [];
  private readonly arms: Limb[] = [];
  private readonly shadow: Mesh;
  private readonly handAt = [new Vector3(-0.3, 0.47, 0), new Vector3(0.3, 0.47, 0)];

  private yaw = 0;
  private stride = Math.random();
  private leanX = 0;
  private leanZ = 0;
  private leanVX = 0;
  private leanVZ = 0;
  private lastVX = 0;
  private lastVZ = 0;
  private squash = 0;
  private squashV = 0;
  private height = 0;
  private idle = 0;
  private clock = Math.random() * 10;
  private blinkAt = 1 + Math.random() * 3;
  private action: { kind: "pick" | "drop"; t: number } | null = null;

  constructor(readonly crystal: Crystal, look: BoardLook) {
    this.accent = new Color(ACCENTS[crystal]);
    const poly = buildPolyhedron(crystal);
    const tint = this.accent.clone().lerp(new Color("#ffffff"), 0.35);
    this.material = crystalMaterial(poly, tint, this.accent.getHSL({ h: 0, s: 0, l: 0 }).h, look);
    this.gem = new Mesh(poly.geometry, this.material);
    this.gem.onBeforeRender = () => {
      this.material.uniforms.uToWorld!.value.copy(this.gem.matrixWorld);
      this.material.uniforms.uToLocal!.value.copy(this.gem.matrixWorld).invert();
      this.material.uniformsNeedUpdate = true;
    };
    this.body.add(this.gem);

    const ink = new MeshBasicMaterial({ color: INK });
    const white = new MeshBasicMaterial({ color: "#ffffff" });
    const bright = new MeshBasicMaterial({ color: this.accent });
    for (const s of [-1, 1]) {
      const eye = new Mesh(eyeShape, ink);
      eye.position.copy(surfacePoint(poly, new Vector3(s * 0.36, 0.36, 1)));
      eye.scale.set(1, 1.3, 0.6);
      eye.rotation.x = -0.4;
      const glint = new Mesh(glintShape, white);
      glint.position.set(0.01, 0.013, 0.031);
      eye.add(glint);
      this.eyes.push(eye);
      this.body.add(eye);

      const leg = new Limb(ink, LEG, 0.017);
      const arm = new Limb(ink, ARM, 0.015);
      const foot = new Mesh(footShape, bright);
      const hand = new Mesh(handShape, bright);
      this.legs.push(leg);
      this.arms.push(arm);
      this.feet.push(foot);
      this.hands.push(hand);
      this.root.add(leg, arm, foot, hand);
    }
    this.shadow = new Mesh(shadowShape, new MeshBasicMaterial({ color: "#000000", transparent: true, opacity: 0.14, depthWrite: false }));
    this.root.add(this.body, this.shadow);
  }

  pick() {
    this.action = { kind: "pick", t: 0 };
    this.idle = 0;
  }

  drop() {
    this.action = { kind: "drop", t: 0 };
    this.idle = 0;
  }

  /** A quick squash, for bumps and landings. */
  jolt(amount: number) {
    this.squashV -= Math.min(5, amount);
  }

  set faded(on: boolean) {
    this.material.uniforms.uFade!.value = on ? 1 : 0;
  }

  update(m: CharacterMotion, dt: number) {
    if (dt <= 0) return;
    this.clock += dt;
    const speed = Math.hypot(m.vx, m.vz);
    this.idle = speed > 0.15 ? 0 : this.idle + dt;

    // Face the way we are going. After standing around for a bit, turn back to the player.
    const wanted = speed > 0.35 ? Math.atan2(m.vx, m.vz) : this.idle > 1.2 || this.cheering ? 0 : this.yaw;
    if (!m.skidding) {
      const turn = Math.atan2(Math.sin(wanted - this.yaw), Math.cos(wanted - this.yaw));
      this.yaw += turn * damp(speed > 0.35 ? 15 : 5, dt);
    }
    const cos = Math.cos(this.yaw);
    const sin = Math.sin(this.yaw);
    const toLocal = (x: number, z: number) => [x * cos - z * sin, x * sin + z * cos] as const;
    const [vx, vz] = toLocal(m.vx, m.vz);

    // Lean into pushes and away from brakes, on a spring so it wobbles back.
    const [ax, az] = toLocal((m.vx - this.lastVX) / dt, (m.vz - this.lastVZ) / dt);
    this.lastVX = m.vx;
    this.lastVZ = m.vz;
    const limit = (v: number, k: number) => Math.max(-k, Math.min(k, v));
    const wantX = limit(ax * 0.02 + vx * 0.02, 0.45);
    const wantZ = limit(az * 0.02 + vz * 0.035, 0.45);
    this.leanVX += ((wantX - this.leanX) * 190 - this.leanVX * 17) * dt;
    this.leanVZ += ((wantZ - this.leanZ) * 190 - this.leanVZ * 17) * dt;
    this.leanX += this.leanVX * dt;
    this.leanZ += this.leanVZ * dt;
    this.squashV += (-this.squash * 320 - this.squashV * 15) * dt;
    this.squash = limit(this.squash + this.squashV * dt, 0.35);
    this.height += (this.ground - this.height) * damp(16, dt);

    let crouch = 0;
    let reachDown = 0;
    if (this.action) {
      this.action.t += dt;
      const t = this.action.t / (this.action.kind === "pick" ? PICK_TIME : DROP_TIME);
      if (t >= 1) {
        if (this.action.kind === "pick") this.squashV += 2.6;
        this.action = null;
      } else {
        reachDown = Math.sin(Math.PI * Math.min(1, t * 1.15));
        crouch = reachDown * 0.12;
      }
    }

    const hopPhase = (this.clock * 2.1) % 1;
    const hop = this.cheering ? Math.sin(hopPhase * Math.PI) * 0.3 : 0;

    // Feet: while a foot is down it slides back exactly as fast as the body moves on, so it looks planted.
    const running = Math.min(1, speed / 0.6);
    const duty = 0.62 - 0.24 * Math.min(1, speed / 6);
    let cadence = 1.5 + speed * 0.5;
    if ((speed * duty) / cadence > 0.4) cadence = (speed * duty) / 0.4;
    if (!m.skidding && !this.cheering) this.stride = (this.stride + cadence * running * dt) % 1;
    const travel = (speed * duty) / cadence;
    const dirX = speed > 0.01 ? vx / speed : 0;
    const dirZ = speed > 0.01 ? vz / speed : 0;
    const bob = this.cheering || m.skidding ? 0 : running * (0.018 + 0.006 * speed) * Math.cos(this.stride * Math.PI * 4);
    const breath = (1 - running) * Math.sin(this.clock * 2.4) * 0.008;

    const wide = 1 - this.squash * 0.5;
    this.body.scale.set(wide, 1 + this.squash, wide);
    this.body.position.set(this.leanX * 0.3, BODY_Y - crouch + bob + breath + hop - (m.skidding ? 0.05 : 0), this.leanZ * 0.3);
    this.body.rotation.set(this.leanZ + reachDown * 0.35, 0, -this.leanX);
    this.body.updateMatrix();

    for (let i = 0; i < 2; i++) {
      const s = i === 0 ? -1 : 1;
      const foot = this.feet[i]!.position;
      if (this.cheering) {
        foot.set(s * 0.1, hop * 0.9, 0);
      } else if (m.skidding) {
        const ahead = i === 0 ? 0.2 : 0.06;
        foot.set(s * 0.1 + dirX * ahead, 0, dirZ * ahead);
      } else {
        const phase = (this.stride + i * 0.5) % 1;
        let along: number;
        let up = 0;
        if (phase < duty) along = travel * (0.5 - phase / duty);
        else {
          const u = (phase - duty) / (1 - duty);
          along = travel * (smooth(u) - 0.5);
          up = Math.sin(u * Math.PI) * (0.05 + 0.022 * speed) * running;
        }
        foot.set(s * 0.09 + dirX * along, up, dirZ * along);
      }
      this.feet[i]!.rotation.x = m.skidding ? -0.45 : foot.y * 2.2;
      hip.set(s * HIP.x, HIP.y - BODY_Y, 0).applyMatrix4(this.body.matrix);
      ankle.copy(foot).setY(foot.y + 0.05);
      this.legs[i]!.pose(hip, ankle, FORWARD);

      const hand = hands[i]!;
      const swing = Math.sin((this.stride + (1 - i) * 0.5) * Math.PI * 2) * Math.min(1, speed / 4);
      if (reachDown > 0 && this.action?.kind === "pick") hand.set(s * 0.2, 0.72 - reachDown * 0.66, 0.24);
      else if (reachDown > 0) hand.set(s * 0.2, 1.05 - reachDown * 0.85, 0.3);
      else if (this.carrying) hand.set(s * 0.24, 1.08 + bob + hop, 0.06);
      else if (this.cheering) hand.set(s * (0.34 + 0.05 * Math.sin(this.clock * 13 + i)), 1.0 + hop, 0.02);
      else if (m.skidding) hand.set(s * 0.44, 0.76, -0.02);
      else hand.set(s * (0.31 + 0.03 * Math.abs(swing)), 0.47 + bob + breath * 2 + Math.abs(swing) * 0.13, swing * 0.24 + 0.02);
      this.handAt[i]!.lerp(hand, damp(24, dt));
      this.hands[i]!.position.copy(this.handAt[i]!);
      shoulder.set(s * 0.2, 0.0, 0).applyMatrix4(this.body.matrix);
      this.arms[i]!.pose(shoulder, this.handAt[i]!, this.carrying ? (i === 0 ? LEFT : RIGHT) : BACK_DOWN);
    }

    this.blinkAt -= dt;
    if (this.blinkAt < -0.13) this.blinkAt = 1.5 + Math.random() * 3.5;
    const open = this.blinkAt < 0 ? 0.12 : this.cheering ? 0.45 : 1.3;
    for (const eye of this.eyes) eye.scale.y += (open - eye.scale.y) * damp(40, dt);

    this.root.position.set(m.x, this.height, m.z);
    this.root.rotation.y = this.yaw;
    this.shadow.position.y = 0.006;
    this.shadow.scale.setScalar(1 - hop * 0.8);
    this.grip.set(this.leanX * 0.55, 1.2 + bob * 1.4 + hop, this.leanZ * 0.55).applyAxisAngle(UP, this.yaw).add(this.root.position);
  }

  /** How far a carried tile tips over, in world space. */
  get tilt() {
    return {
      x: this.leanZ * 0.6 * Math.cos(this.yaw) - this.leanX * -0.6 * Math.sin(this.yaw),
      z: -(this.leanX * 0.6 * Math.cos(this.yaw) + this.leanZ * 0.6 * Math.sin(this.yaw)),
    };
  }

  dispose() {
    this.gem.geometry.dispose();
    this.material.dispose();
    for (const l of [...this.legs, ...this.arms]) l.geometry.dispose();
    this.root.removeFromParent();
  }
}

const hip = new Vector3();
const ankle = new Vector3();
const shoulder = new Vector3();
const hands = [new Vector3(), new Vector3()];
const UP = new Vector3(0, 1, 0);
const FORWARD = new Vector3(0, 0.1, 1).normalize();
const LEFT = new Vector3(-1, -0.2, 0).normalize();
const RIGHT = new Vector3(1, -0.2, 0).normalize();
const BACK_DOWN = new Vector3(0, -0.5, -1).normalize();
