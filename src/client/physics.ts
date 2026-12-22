/** How a lens moves, in cells and seconds. It should feel like gel on glass: eager to go, slow to settle. */
export interface Body {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface Arena {
  cols: number;
  rows: number;
}

const START_PUSH = 17;
const RUN_PUSH = 8;
const TURN_GRIP = 5;
const GLIDE_DRAG = 2.4;
const GLIDE_STOP = 1.4;
/** The pull toward a finger or a tapped tile. A little under-damped, so it arrives with a wobble. */
const PULL = 13;
const PULL_DAMPING = 0.82;
const PULL_LIMIT = 26;
const EDGE = 0.42;

/** Bigger boards get a faster lens, so crossing them never feels like a chore. */
export const topSpeed = (arena: Arena) => 3.6 + 0.24 * arena.cols;

/** `stick` pushes like a joystick. `goal` pulls to a point and wins when both are given. */
export function moveBody(b: Body, stick: Point, goal: Point | null, arena: Arena, dt: number) {
  const push = Math.min(1, Math.hypot(stick.x, stick.y));
  if (goal) {
    b.vx += ((goal.x - b.x) * PULL * PULL - 2 * PULL_DAMPING * PULL * b.vx) * dt;
    b.vy += ((goal.y - b.y) * PULL * PULL - 2 * PULL_DAMPING * PULL * b.vy) * dt;
    slow(b, PULL_LIMIT);
  } else if (push > 0.06) {
    const dx = stick.x / Math.hypot(stick.x, stick.y);
    const dy = stick.y / Math.hypot(stick.x, stick.y);
    const along = b.vx * dx + b.vy * dy;
    const accel = along < 3 ? START_PUSH : RUN_PUSH;
    const grip = 1 - Math.exp(-TURN_GRIP * dt);
    b.vx += dx * accel * push * dt - (b.vx - dx * along) * grip;
    b.vy += dy * accel * push * dt - (b.vy - dy * along) * grip;
    slow(b, Math.max(topSpeed(arena) * push, Math.hypot(b.vx, b.vy) - 14 * dt));
  } else {
    const speed = Math.hypot(b.vx, b.vy);
    slow(b, Math.max(0, speed * Math.exp(-GLIDE_DRAG * dt) - GLIDE_STOP * dt));
  }

  b.x += b.vx * dt;
  b.y += b.vy * dt;
  for (const [pos, vel, max] of [["x", "vx", arena.cols], ["y", "vy", arena.rows]] as const) {
    const held = Math.min(max - 1 + EDGE, Math.max(-EDGE, b[pos]));
    if (held !== b[pos]) {
      b[pos] = held;
      b[vel] *= -0.25;
    }
  }
}

function slow(b: Body, limit: number) {
  const speed = Math.hypot(b.vx, b.vy);
  if (speed <= limit || speed === 0) return;
  b.vx *= limit / speed;
  b.vy *= limit / speed;
}

/** Lenses at rest drift apart until they only just touch. Moving ones pass through each other. */
export function drift(b: Body, other: Point, dt: number) {
  const dx = b.x - other.x;
  const dy = b.y - other.y;
  const d = Math.hypot(dx, dy);
  if (d >= 0.8 || d < 1e-4) return;
  b.vx += (dx / d) * (0.8 - d) * 16 * dt;
  b.vy += (dy / d) * (0.8 - d) * 16 * dt;
}
