/** Everything one hand on the board can mean. Positions are in CSS pixels. */
export interface GestureEvents {
  tap(x: number, y: number): void;
  /** A finger has rested in one place long enough to mean "take this". Dragging may follow. */
  hold(x: number, y: number): void;
  /** One finger moved by this much. */
  drag(dx: number, dy: number): void;
  /** One finger let go after a drag or a hold, still moving this fast, in pixels per second. */
  release(vx: number, vy: number): void;
  /** Two fingers: spread by `scale` around a point, which itself moved. */
  pinch(scale: number, x: number, y: number, dx: number, dy: number): void;
}

const SLOP = 9;
export const HOLD_MS = 280;

interface Finger {
  x: number;
  y: number;
}

/**
 * Tells taps, holds, drags and pinches apart. A second finger always turns the gesture into a
 * pinch, and nothing else happens until every finger is up, so zooming never picks up a tile
 * and lifting one finger first never moves the lens.
 */
export class Gestures {
  private readonly fingers = new Map<number, Finger>();
  private mode: "none" | "waiting" | "drag" | "pinch" | "spent" = "none";
  private start: Finger = { x: 0, y: 0 };
  private timer: ReturnType<typeof setTimeout> | undefined;
  private trail: Array<Finger & { at: number }> = [];

  constructor(private readonly on: GestureEvents) {}

  down(id: number, x: number, y: number) {
    this.fingers.set(id, { x, y });
    if (this.fingers.size === 1) {
      this.mode = "waiting";
      this.start = { x, y };
      this.trail = [];
      this.timer = setTimeout(() => {
        this.mode = "drag";
        this.on.hold(x, y);
      }, HOLD_MS);
    } else if (this.mode !== "spent") {
      clearTimeout(this.timer);
      if (this.mode === "drag") this.on.release(0, 0);
      this.mode = "pinch";
    }
  }

  move(id: number, x: number, y: number, at: number) {
    const f = this.fingers.get(id);
    if (!f) return;
    if (this.mode === "pinch") {
      const other = [...this.fingers].find(([k]) => k !== id)?.[1];
      if (other) {
        const before = Math.max(12, Math.hypot(f.x - other.x, f.y - other.y));
        const after = Math.max(12, Math.hypot(x - other.x, y - other.y));
        this.on.pinch(after / before, (x + other.x) / 2, (y + other.y) / 2, (x - f.x) / 2, (y - f.y) / 2);
      }
    } else if (this.mode === "waiting") {
      if (Math.hypot(x - this.start.x, y - this.start.y) > SLOP) {
        clearTimeout(this.timer);
        this.mode = "drag";
        this.on.drag(x - this.start.x, y - this.start.y);
      }
    } else if (this.mode === "drag") {
      this.on.drag(x - f.x, y - f.y);
    }
    f.x = x;
    f.y = y;
    this.trail.push({ x, y, at });
    if (this.trail.length > 6) this.trail.shift();
  }

  up(id: number, at: number, cancelled = false) {
    const f = this.fingers.get(id);
    if (!f) return;
    this.fingers.delete(id);
    clearTimeout(this.timer);
    if (this.mode === "waiting" && !cancelled) this.on.tap(f.x, f.y);
    if (this.mode === "drag") {
      const from = this.trail.find((p) => at - p.at < 90);
      const time = from ? (at - from.at) / 1000 : 0;
      if (from && time > 0.01 && !cancelled) this.on.release((f.x - from.x) / time, (f.y - from.y) / time);
      else this.on.release(0, 0);
    }
    this.mode = this.fingers.size > 0 ? "spent" : "none";
  }

  /** Forgets every finger, for when the page loses focus. */
  reset() {
    for (const id of [...this.fingers.keys()]) this.up(id, 0, true);
  }
}
