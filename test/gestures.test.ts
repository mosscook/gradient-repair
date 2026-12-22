import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Gestures, HOLD_MS } from "../src/client/gestures";

let log: string[] = [];
let g: Gestures;
let now = 0;

beforeEach(() => {
  vi.useFakeTimers();
  log = [];
  now = 0;
  g = new Gestures({
    tap: (x, y) => log.push(`tap ${x},${y}`),
    hold: (x, y) => log.push(`hold ${x},${y}`),
    drag: (dx, dy) => log.push(`drag ${dx},${dy}`),
    release: (vx, vy) => log.push(`release ${Math.round(vx)},${Math.round(vy)}`),
    pinch: (scale, x, y) => log.push(`pinch ${scale.toFixed(2)} ${x},${y}`),
  });
});
afterEach(() => vi.useRealTimers());

const wait = (ms: number) => {
  now += ms;
  vi.advanceTimersByTime(ms);
};
const kinds = () => [...new Set(log.map((l) => l.split(" ")[0]))];

describe("one finger", () => {
  it("taps, even when it wobbles a little", () => {
    g.down(1, 100, 100);
    wait(40);
    g.move(1, 104, 103, now);
    g.up(1, now);
    wait(1000);
    expect(log).toEqual(["tap 104,103"]);
  });

  it("drags without losing the first few pixels, and lets go with the speed it had", () => {
    g.down(1, 100, 100);
    for (let i = 1; i <= 6; i++) {
      wait(16);
      g.move(1, 100 + i * 8, 100, now);
    }
    g.up(1, now);
    const moved = log.filter((l) => l.startsWith("drag")).reduce((sum, l) => sum + Number(l.slice(5).split(",")[0]), 0);
    expect(moved).toBe(48);
    expect(log.at(-1)).toBe("release 500,0");
    expect(kinds()).toEqual(["drag", "release"]);
  });

  it("lets go without speed when it stopped first", () => {
    g.down(1, 0, 0);
    wait(16);
    g.move(1, 50, 0, now);
    wait(400);
    g.up(1, now);
    expect(log.at(-1)).toBe("release 0,0");
  });

  it("holds after resting, then drags, and never taps as well", () => {
    g.down(1, 100, 100);
    wait(HOLD_MS + 5);
    g.move(1, 103, 100, now);
    wait(300);
    g.up(1, now);
    expect(log).toEqual(["hold 100,100", "drag 3,0", "release 0,0"]);
  });
});

describe("two fingers", () => {
  it("pinch, and never tap, hold or drag", () => {
    g.down(1, 100, 100);
    wait(30);
    g.down(2, 200, 100);
    g.move(2, 300, 100, now);
    wait(1000);
    g.up(2, now);
    g.move(1, 160, 160, now);
    g.up(1, now);
    wait(1000);
    expect(log).toEqual(["pinch 2.00 200,100"]);
  });

  it("end a drag before pinching", () => {
    g.down(1, 100, 100);
    g.move(1, 130, 100, 0);
    g.down(2, 230, 100);
    g.move(2, 180, 100, 10);
    expect(kinds()).toEqual(["drag", "release", "pinch"]);
    expect(log.at(-1)).toBe("pinch 0.50 155,100");
  });

  it("do nothing until both are up, and then one finger works again", () => {
    g.down(1, 0, 0);
    g.down(2, 100, 0);
    g.up(1, 0);
    g.down(3, 50, 50);
    g.move(3, 90, 90, 0);
    g.up(3, 0);
    g.up(2, 0);
    expect(log).toEqual([]);
    g.down(4, 10, 10);
    g.up(4, 0);
    expect(log).toEqual(["tap 10,10"]);
  });
});

it("forgets fingers when the system takes them away", () => {
  g.down(1, 10, 10);
  g.reset();
  wait(1000);
  expect(log).toEqual([]);
});
