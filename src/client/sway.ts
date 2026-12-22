const limit = (v: number, k: number) => Math.max(-k, Math.min(k, v));

/** Leaning and squashing, both on springs so they wobble back to rest. Directions are the body's own right and forward. */
export class Sway {
  leanX = 0;
  leanZ = 0;
  squash = 0;
  private leanVX = 0;
  private leanVZ = 0;
  private squashV = 0;
  private lastVX = 0;
  private lastVZ = 0;

  /** `withPush` is how much it leans into speeding up, and `withSpeed` how much it leans while cruising. */
  constructor(private readonly withPush: number, private readonly withSpeed: number, private readonly most: number, private readonly stiffness = 190, private readonly drag = 17) {}

  jolt(amount: number) {
    this.squashV += limit(amount, 5);
  }

  /** Velocity comes in world space. `yaw` is the way the body faces. */
  update(vx: number, vz: number, yaw: number, dt: number) {
    const cos = Math.cos(yaw);
    const sin = Math.sin(yaw);
    const wx = ((vx - this.lastVX) / dt) * this.withPush + vx * this.withSpeed;
    const wz = ((vz - this.lastVZ) / dt) * this.withPush + vz * this.withSpeed;
    this.lastVX = vx;
    this.lastVZ = vz;
    const wantX = limit(wx * cos - wz * sin, this.most);
    const wantZ = limit(wx * sin + wz * cos, this.most);
    this.leanVX += ((wantX - this.leanX) * this.stiffness - this.leanVX * this.drag) * dt;
    this.leanVZ += ((wantZ - this.leanZ) * this.stiffness - this.leanVZ * this.drag) * dt;
    this.leanX += this.leanVX * dt;
    this.leanZ += this.leanVZ * dt;
    this.squashV += (-this.squash * 320 - this.squashV * 15) * dt;
    this.squash = limit(this.squash + this.squashV * dt, 0.35);
  }
}
