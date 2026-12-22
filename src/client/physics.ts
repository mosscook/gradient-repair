/** Movement on the board, in cells and seconds. It is meant to feel like scooting: quick to start, slow to stop, slidey in turns. */
export interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** True while the feet are braking against the direction of travel. */
  skidding: boolean;
}

export interface Arena {
  cols: number;
  rows: number;
}

export interface Bump {
  /** How hard the player just hit something, in cells per second. */
  force: number;
}

const START_PUSH = 19;
const RUN_PUSH = 8;
const SKID_BRAKE = 24;
const COAST_BRAKE = 10.5;
const TURN_GRIP = 5;
const RIM = 0.28;
const WALL_BOUNCE = 0.5;
const BODY_RADIUS = 0.27;
/** How hard overlapping friends push apart. It is weaker than running, so a run always gets through. */
const SQUEEZE = 34;

/** Bigger boards get a faster run so that crossing them never feels like a chore. */
export const topSpeed = (arena: Arena) => 3.9 + 0.23 * Math.min(12, arena.cols);

export function moveBody(b: Body, input: { x: number; y: number }, carrying: boolean, arena: Arena, dt: number): Bump {
  const push = Math.min(1, Math.hypot(input.x, input.y));
  const speed = Math.hypot(b.vx, b.vy);
  b.skidding = false;

  if (push > 0.08) {
    const dx = input.x / Math.hypot(input.x, input.y);
    const dy = input.y / Math.hypot(input.x, input.y);
    const along = b.vx * dx + b.vy * dy;
    const reversing = speed > 1.6 && along < -0.25 * speed;
    b.skidding = reversing;
    const accel = reversing ? SKID_BRAKE : speed < 3 ? START_PUSH : RUN_PUSH;
    const grip = 1 - Math.exp(-TURN_GRIP * dt);
    b.vx += dx * accel * push * dt - (b.vx - dx * along) * grip;
    b.vy += dy * accel * push * dt - (b.vy - dy * along) * grip;
    const limit = topSpeed(arena) * (carrying ? 0.86 : 1) * push;
    const now = Math.hypot(b.vx, b.vy);
    if (now > limit) {
      const next = Math.max(limit, now - 16 * dt);
      b.vx *= next / now;
      b.vy *= next / now;
    }
  } else if (speed > 0) {
    const next = Math.max(0, speed - COAST_BRAKE * dt);
    b.vx *= next / speed;
    b.vy *= next / speed;
    b.skidding = speed > 3.2;
  }

  b.x += b.vx * dt;
  b.y += b.vy * dt;
  let force = 0;
  const wall = (pos: "x" | "y", vel: "vx" | "vy", max: number) => {
    const lo = -0.5 - RIM;
    const hi = max - 0.5 + RIM;
    if (b[pos] < lo || b[pos] > hi) {
      b[pos] = Math.min(hi, Math.max(lo, b[pos]));
      force = Math.max(force, Math.abs(b[vel]));
      b[vel] *= Math.abs(b[vel]) > 0.8 ? -WALL_BOUNCE : 0;
    }
  };
  wall("x", "vx", arena.cols);
  wall("y", "vy", arena.rows);
  return { force };
}

/**
 * Lets friends jostle. Each iPad moves only its own player, so both sides of a bump are worked out separately.
 * Friends are soft: you bounce when you first touch, but you can always squeeze in, so nobody can block a
 * tile by standing on it. `touching` says whether these two were already in contact.
 */
export function bumpInto(b: Body, other: { x: number; y: number; vx: number; vy: number }, touching: boolean, dt: number): Bump & { touching: boolean } {
  const dx = b.x - other.x;
  const dy = b.y - other.y;
  const d = Math.hypot(dx, dy);
  const reach = BODY_RADIUS * 2;
  if (d >= reach || d < 1e-4) return { force: 0, touching: false };
  const nx = dx / d;
  const ny = dy / d;
  const push = (reach - d) * SQUEEZE * dt;
  b.vx += nx * push;
  b.vy += ny * push;
  const closing = (b.vx - other.vx) * nx + (b.vy - other.vy) * ny;
  if (touching || closing >= 0) return { force: 0, touching: true };
  b.vx -= closing * nx * 0.7;
  b.vy -= closing * ny * 0.7;
  return { force: -closing, touching: true };
}
