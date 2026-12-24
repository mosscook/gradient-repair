import { describe, expect, it } from "vitest";
import { type Body, type Point, SETTLE, moveBody, restingPlace, topSpeed } from "../src/client/physics";

const arena = { cols: 8, rows: 6 };
const DT = 1 / 120;
const STILL = { x: 0, y: 0 };
const body = (x = 3, y = 3): Body => ({ x, y, vx: 0, vy: 0 });
const speed = (b: Body) => Math.hypot(b.vx, b.vy);

function run(b: Body, stick: Point, goal: Point | null, seconds: number, each = () => {}) {
  for (let t = 0; t < seconds; t += DT) {
    moveBody(b, stick, goal, arena, DT);
    each();
  }
}

describe("the joystick", () => {
  it("speeds a lens up and keeps it under the limit", () => {
    const b = body(0);
    run(b, { x: 1, y: 0 }, null, 0.2);
    const early = b.vx;
    run(b, { x: 1, y: 0 }, null, 0.6);
    expect(b.vx).toBeGreaterThan(early);
    expect(speed(b)).toBeLessThanOrEqual(topSpeed(arena) + 0.1);
  });

  it("lets a lens glide on into the middle of a tile", () => {
    for (const push of [{ x: 1, y: 0.4 }, { x: -0.3, y: 0.7 }, { x: 0.2, y: 0 }]) {
      const b = body(3.3, 2.6);
      run(b, push, null, 0.35);
      const { x } = b;
      const faster = speed(b);
      let furthest = 0;
      const rest = restingPlace(b, arena);
      for (let t = 0; t < 0.7; t += DT) {
        moveBody(b, STILL, rest, arena, DT, SETTLE);
        furthest = Math.max(furthest, speed(b));
      }
      expect(Math.abs(b.x - Math.round(b.x)) + Math.abs(b.y - Math.round(b.y))).toBeLessThan(0.03);
      expect(Math.sign(b.x - x) * Math.sign(push.x)).toBeGreaterThanOrEqual(0);
      // It never lurches forward to reach the tile.
      expect(furthest).toBeLessThan(faster + 1.6);
    }
  });

  it("never pushes a lens off the board", () => {
    const b = body();
    for (const stick of [{ x: 1, y: 1 }, { x: -1, y: -1 }]) {
      run(b, stick, null, 5, () => {
        expect(b.x).toBeGreaterThan(-1);
        expect(b.x).toBeLessThan(arena.cols);
        expect(b.y).toBeGreaterThan(-1);
        expect(b.y).toBeLessThan(arena.rows);
      });
    }
  });
});

describe("a goal", () => {
  it("is reached quickly, with only a small overshoot, from anywhere on the board", () => {
    const b = body(0, 0);
    let furthest = 0;
    run(b, STILL, { x: 6, y: 4 }, 0.7, () => (furthest = Math.max(furthest, b.x)));
    expect(b.x).toBeCloseTo(6, 1);
    expect(b.y).toBeCloseTo(4, 1);
    expect(furthest).toBeLessThan(6.2);
  });

  it("wins over the joystick", () => {
    const b = body();
    run(b, { x: 1, y: 0 }, { x: 1, y: 1 }, 1);
    expect(b.x).toBeCloseTo(1, 1);
  });
});
