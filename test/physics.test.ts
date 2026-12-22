import { describe, expect, it } from "vitest";
import { type Body, type Point, drift, moveBody, topSpeed } from "../src/client/physics";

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
  it("speeds a lens up, keeps it under the limit, and lets it glide to a stop", () => {
    const b = body(0);
    run(b, { x: 1, y: 0 }, null, 0.2);
    const early = b.vx;
    run(b, { x: 1, y: 0 }, null, 0.6);
    expect(b.vx).toBeGreaterThan(early);
    expect(speed(b)).toBeLessThanOrEqual(topSpeed(arena) + 0.1);
    const x = b.x;
    run(b, STILL, null, 2);
    expect(speed(b)).toBe(0);
    expect(b.x - x).toBeGreaterThan(0.4);
    expect(b.x - x).toBeLessThan(2.5);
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

describe("friends", () => {
  it("never block a tile: a lens can stop right on top of another one", () => {
    const b = body(1);
    run(b, STILL, { x: 3, y: 3 }, 1, () => {});
    expect(Math.hypot(b.x - 3, b.y - 3)).toBeLessThan(0.05);
  });

  it("drift apart at rest until they only just touch", () => {
    const b = body(3.1);
    const friend = { x: 3, y: 3 };
    run(b, STILL, null, 3, () => drift(b, friend, DT));
    const apart = Math.hypot(b.x - friend.x, b.y - friend.y);
    expect(apart).toBeGreaterThan(0.6);
    expect(apart).toBeLessThan(1.3);
  });
});
