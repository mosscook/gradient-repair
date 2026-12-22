import { describe, expect, it } from "vitest";
import { type Body, bumpInto, moveBody, topSpeed } from "../src/client/physics";

const arena = { cols: 8, rows: 6 };
const DT = 1 / 120;
const body = (x = 3, y = 3): Body => ({ x, y, vx: 0, vy: 0, skidding: false });
const speed = (b: Body) => Math.hypot(b.vx, b.vy);

function run(b: Body, input: { x: number; y: number }, seconds: number) {
  for (let t = 0; t < seconds; t += DT) moveBody(b, input, false, arena, DT);
}

describe("scooting", () => {
  it("speeds up, stays under the limit, and slides to a stop", () => {
    const b = body(0);
    run(b, { x: 1, y: 0 }, 0.2);
    const early = b.vx;
    run(b, { x: 1, y: 0 }, 0.8);
    expect(b.vx).toBeGreaterThan(early);
    expect(speed(b)).toBeLessThanOrEqual(topSpeed(arena) + 0.1);
    const x = b.x;
    run(b, { x: 0, y: 0 }, 1);
    expect(speed(b)).toBe(0);
    expect(b.x - x).toBeGreaterThan(0.6);
    expect(b.x - x).toBeLessThan(2.2);
  });

  it("skids when turning around at speed", () => {
    const b = body(1);
    run(b, { x: 1, y: 0 }, 0.6);
    moveBody(b, { x: -1, y: 0 }, false, arena, DT);
    expect(b.skidding).toBe(true);
    expect(b.vx).toBeGreaterThan(0);
  });

  it("never leaves the board", () => {
    const b = body();
    for (const input of [{ x: 1, y: 1 }, { x: -1, y: -1 }]) {
      run(b, input, 5);
      expect(b.x).toBeGreaterThan(-1);
      expect(b.x).toBeLessThan(arena.cols);
      expect(b.y).toBeGreaterThan(-1);
      expect(b.y).toBeLessThan(arena.rows);
    }
  });
});

describe("friends", () => {
  it("can't block a tile by standing on it", () => {
    for (const push of [1, 0.5]) {
      const me = body(1);
      const friend = body(3);
      let touching = false;
      let closest = Infinity;
      for (let t = 0; t < 4; t += DT) {
        moveBody(me, { x: push, y: 0 }, false, arena, DT);
        touching = bumpInto(me, friend, touching, DT).touching;
        closest = Math.min(closest, Math.abs(me.x - friend.x));
      }
      expect(closest).toBeLessThan(0.3);
    }
  });

  it("bounce when they run into each other", () => {
    const me = body(1);
    me.vx = 5;
    me.x = 2.5;
    const bump = bumpInto(me, body(3), false, DT);
    expect(bump.force).toBeGreaterThan(4);
    expect(me.vx).toBeLessThan(2);
  });
});
