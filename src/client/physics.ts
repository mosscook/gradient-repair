/** How a lens moves, in cells and seconds. It should feel like gel on glass: eager to go, soft to settle. */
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
/** The pull toward a finger or a tapped tile. */
const PULL = 13;
const PULL_DAMPING = 0.88;
/** The softer pull that brings a lens to the middle of a tile after a push or a flick. */
export const SETTLE = 8.5;
/** How far ahead of a gliding lens, in seconds, to look for the tile it will stop on. */
const COAST = 0.2;
const NUDGE = 0.25;
const PULL_LIMIT = 26;
const EDGE = 0.42;

/** Bigger boards get a faster lens, so crossing them never feels like a chore. */
export const topSpeed = (arena: Arena) => 3.6 + 0.24 * arena.cols;

/** The middle of the tile where a lens comes to rest if nothing pushes it anymore. */
export function restingPlace(b: Body, { cols, rows }: Arena): Point {
  // Leaning toward the tile ahead keeps a small nudge from sliding back to where it began.
  const stop = (at: number, speed: number, count: number) =>
    Math.min(count - 1, Math.max(0, Math.round(at + speed * COAST + NUDGE * Math.tanh(speed))));
  return { x: stop(b.x, b.vx, cols), y: stop(b.y, b.vy, rows) };
}

/** `stick` pushes like a joystick. `goal` pulls to a point and wins when both are given. */
export function moveBody(b: Body, stick: Point, goal: Point | null, arena: Arena, dt: number, pull = PULL) {
  const push = Math.min(1, Math.hypot(stick.x, stick.y));
  if (goal) {
    b.vx += ((goal.x - b.x) * pull * pull - 2 * PULL_DAMPING * pull * b.vx) * dt;
    b.vy += ((goal.y - b.y) * pull * pull - 2 * PULL_DAMPING * pull * b.vy) * dt;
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
