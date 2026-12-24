import { describe, expect, it } from "vitest";
import { hexToLab, labToHex, seenDifference, toSeen } from "../src/shared/color";
import { Game, shuffled } from "../src/shared/game";
import { AUTHORED_LEVELS, getLevel, zoneCells, zoneCount, zoneDone, zoneOf } from "../src/shared/levels";
import { nameOf } from "../src/client/names";
import type { Placement } from "../src/shared/game";
import { VERSION } from "../src/shared/protocol";

function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function twoPlayers(level = 0) {
  const game = new Game(level, seeded(1));
  game.join("token-aaaa");
  game.join("token-bbbb");
  const loose = game.cells.map((_, i) => i).filter((i) => !game.level.anchors.has(i));
  return { game, loose };
}

/** Works through the board with ordinary moves until at most `spare` tiles are wrong. */
function solve(game: Game, slot: number, spare = 0) {
  let wrong = game.cells.filter((t, c) => t !== c).length;
  for (let to = 0; to < game.cells.length && wrong > spare; to++) {
    if (game.cells[to] === to) continue;
    expect(game.pick(slot, game.cells.indexOf(to)).ok).toBe(true);
    expect(game.drop(slot, to).ok).toBe(true);
    wrong = game.cells.filter((t, c) => t !== c).length;
  }
}

describe("moving tiles", () => {
  it("swaps: the displaced tile goes to the carrier's spot", () => {
    const { game, loose } = twoPlayers();
    const [a, b] = loose as [number, number];
    const [ta, tb] = [game.cells[a]!, game.cells[b]!];
    expect(game.pick(0, a)).toEqual({ ok: true, value: { cell: a, tile: ta } });
    expect(game.cells[a]).toBe(-1);
    const r = game.drop(0, b) as { ok: true; value: Placement };
    expect(r.value).toEqual({ cell: b, tile: ta, home: a, sent: tb });
    expect([game.cells[a], game.cells[b]]).toEqual([tb, ta]);
    expect(game.players.get(0)!.held).toBeNull();
  });

  it("reserves the empty spot for its carrier", () => {
    const { game, loose } = twoPlayers();
    const [a, b] = loose as [number, number];
    game.pick(0, a);
    game.pick(1, b);
    expect(game.drop(1, a)).toEqual({ ok: false, why: "reserved" });
    expect(game.pick(1, a).ok).toBe(false);
    expect(game.players.get(1)!.held).toMatchObject({ home: b });
  });

  it("cancels when the tile is put back on its own spot", () => {
    const { game, loose } = twoPlayers();
    const before = [...game.cells];
    game.pick(0, loose[0]!);
    expect(game.drop(0, loose[0]!)).toMatchObject({ ok: true, value: { sent: null } });
    expect(game.cells).toEqual(before);
  });

  it("gives a contested tile to whoever was first, and the other keeps carrying", () => {
    const { game, loose } = twoPlayers();
    const [a, b] = loose as [number, number];
    game.pick(0, a);
    game.pick(1, b);
    expect(game.drop(0, b)).toEqual({ ok: false, why: "reserved" });
    expect(game.players.get(0)!.held).not.toBeNull();
  });

  it("keeps anchors in place", () => {
    const { game, loose } = twoPlayers();
    const anchor = [...game.level.anchors][0]!;
    expect(game.pick(0, anchor)).toEqual({ ok: false, why: "anchor" });
    game.pick(0, loose[0]!);
    expect(game.drop(0, anchor)).toEqual({ ok: false, why: "anchor" });
  });

  it("refuses cells that do not exist and a second tile", () => {
    const { game, loose } = twoPlayers();
    for (const cell of [-1, 999]) expect(game.pick(0, cell).ok).toBe(false);
    game.pick(0, loose[0]!);
    expect(game.pick(0, loose[1]!)).toEqual({ ok: false, why: "busy" });
    for (const cell of [-1, 999]) expect(game.drop(0, cell).ok).toBe(false);
  });

  it("keeps a tile inside its own zone", () => {
    const { game, loose } = twoPlayers();
    const a = loose[0]!;
    const inside = loose.find((c) => c !== a && zoneOf(game.level, c) === zoneOf(game.level, a))!;
    const outside = loose.find((c) => zoneOf(game.level, c) !== zoneOf(game.level, a))!;
    game.pick(0, a);
    expect(game.drop(0, outside)).toEqual({ ok: false, why: "zone" });
    expect(game.players.get(0)!.held).not.toBeNull();
    expect(game.drop(0, inside).ok).toBe(true);
  });

  it("locks a zone once it is finished", () => {
    const { game } = twoPlayers();
    const cells = zoneCells(game.level, 0);
    for (const c of cells) {
      if (game.cells[c] === c) continue;
      expect(zoneDone(game.level, game.cells, 0)).toBe(false);
      game.pick(0, game.cells.indexOf(c));
      game.drop(0, c);
    }
    expect(zoneDone(game.level, game.cells, 0)).toBe(true);
    expect(game.pick(0, cells.find((c) => !game.level.anchors.has(c))!)).toEqual({ ok: false, why: "done" });
    expect(game.won).toBe(false);
  });

  it("sends a tile home when its carrier leaves", () => {
    const { game, loose } = twoPlayers();
    const before = [...game.cells];
    game.pick(0, loose[0]!);
    expect(game.leave(0)).toMatchObject({ cell: loose[0], sent: null });
    expect(game.cells).toEqual(before);
  });

  it("never loses or copies a tile over thousands of random moves by four players", () => {
    const random = seeded(7);
    const game = new Game(0, random);
    for (let i = 0; i < 4; i++) game.join(`token-${i}xxx`);
    const n = game.cells.length;
    for (let i = 0; i < 6000 && !game.won; i++) {
      const slot = Math.floor(random() * 4);
      const cell = Math.floor(random() * n);
      if (game.players.get(slot)!.held) game.drop(slot, cell);
      else game.pick(slot, cell);
      const held = [...game.players.values()].flatMap((p) => (p.held ? [p.held.tile] : []));
      const all = [...game.cells.filter((t) => t >= 0), ...held].sort((x, y) => x - y);
      expect(all).toEqual(Array.from({ length: n }, (_, k) => k));
      for (const a of game.level.anchors) expect(game.cells[a]).toBe(a);
    }
  });
});

describe("players", () => {
  it("allows four, and hands a free seat to the next one", () => {
    const game = new Game(0, seeded(1));
    expect(["t1", "t2", "t3", "t4"].map((t) => game.join(t)?.slot)).toEqual([0, 1, 2, 3]);
    expect(game.join("t5")).toBeNull();
    game.leave(1);
    expect(game.join("t5")).toMatchObject({ slot: 1 });
  });
});

describe("winning", () => {
  it.each(Array.from({ length: AUTHORED_LEVELS + 10 }, (_, i) => i))("level index %i can be finished with ordinary moves, and only the last one wins", (n) => {
    const { game } = twoPlayers(n);
    solve(game, 0, 2);
    expect(game.won).toBe(false);
    solve(game, 0);
    expect(game.won).toBe(true);
  });

  it("does not win while the last tile is still in someone's hands", () => {
    const { game, loose } = twoPlayers();
    game.pick(1, loose[0]!);
    game.leave(1);
    solve(game, 0, 2);
    const last = game.cells.findIndex((t, c) => t !== c);
    game.pick(0, game.cells.indexOf(last));
    expect(game.won).toBe(false);
    game.drop(0, last);
    expect(game.won).toBe(true);
  });

  it("restores exactly from a snapshot", () => {
    const { game, loose } = twoPlayers();
    game.pick(0, loose[0]!);
    const copy = new Game(JSON.parse(JSON.stringify(game.snapshot())));
    expect(copy.snapshot()).toEqual(game.snapshot());
  });

  it("mixes the same level again when the save comes from before an update", () => {
    const { game, loose } = twoPlayers(3);
    game.pick(0, loose[0]!);
    // The earlier version had other board sizes and kept more about each player.
    const old = { ...game.snapshot(), version: VERSION - 1, cells: [2, 0, 1], players: game.snapshot().players.map((p) => ({ ...p, crystal: "cube" })) };
    const next = new Game(JSON.parse(JSON.stringify(old)), seeded(2));
    expect(next.level.index).toBe(3);
    expect([...next.cells].sort((a, b) => a - b)).toEqual(next.level.colors.map((_, i) => i));
    expect(next.view().players.map((p) => p.held)).toEqual([null, null]);
    expect(next.view().players[0]).not.toHaveProperty("crystal");
  });
});

describe("levels", () => {
  const all = Array.from({ length: AUTHORED_LEVELS + 10 }, (_, i) => getLevel(i));

  it.each(all.map((l) => [l.index + 1, l] as const))("level %i has clearly different tiles in every zone, and gentle steps", (_, l) => {
    const seen = l.colors.map(toSeen);
    let closest = Infinity;
    for (let zone = 0; zone < zoneCount(l); zone++) {
      const cells = zoneCells(l, zone);
      cells.forEach((a, i) => {
        for (const b of cells.slice(i + 1)) closest = Math.min(closest, seenDifference(seen[a]!, seen[b]!));
      });
    }
    let largest = 0;
    seen.forEach((s, i) => {
      if (i % l.cols < l.cols - 1) largest = Math.max(largest, seenDifference(s, seen[i + 1]!));
      if (i + l.cols < seen.length) largest = Math.max(largest, seenDifference(s, seen[i + l.cols]!));
    });
    expect(closest).toBeGreaterThan(3.3);
    expect(largest).toBeLessThan(9.6);
  });

  it("uses vivid colors", () => {
    for (const l of all) {
      const vivid = l.colors.map(toSeen).reduce((sum, [, a, b]) => sum + Math.hypot(a, b), 0) / l.colors.length;
      expect(vivid).toBeGreaterThan(45);
    }
  });

  it("starts at 16 by 16 and grows to 32 by 32, always in whole zones", () => {
    expect([all[0]!.cols, all[0]!.rows]).toEqual([16, 16]);
    all.forEach((l, i) => {
      expect(l.cols).toBe(l.rows);
      expect(l.cols % l.zone).toBe(0);
      expect(l.cols).toBeGreaterThanOrEqual(all[i - 1]?.cols ?? 0);
      if (i >= AUTHORED_LEVELS) expect(l.cols).toBe(32);
    });
  });

  it("sorts every cell into one zone", () => {
    for (const l of all) {
      const cells = Array.from({ length: zoneCount(l) }, (_, z) => zoneCells(l, z).map((c) => (expect(zoneOf(l, c)).toBe(z), c))).flat();
      expect(new Set(cells).size).toBe(l.colors.length);
    }
  });

  it("knows a color by name", () => {
    expect(nameOf("#be0032").standard).toBe("Vivid Red");
    expect(nameOf("#c93f38").poetic).toBe("100 Mph");
  });

  it("turns colors back into the same hex code", () => {
    for (const hex of ["#000000", "#ffffff", "#1c6d8e", "#ffc7c1"]) expect(labToHex(hexToLab(hex))).toBe(hex);
  });

  it("measures color difference the way the published CIEDE2000 examples do", () => {
    expect(seenDifference([50, 2.6772, -79.7751], [50, 0, -82.7485])).toBeCloseTo(2.0425, 3);
    expect(seenDifference([50, 2.5, 0], [73, 25, -18])).toBeCloseTo(27.1492, 3);
    expect(seenDifference([60.2574, -34.0099, 36.2677], [60.4626, -34.1751, 39.4387])).toBeCloseTo(1.2644, 3);
    expect(toSeen(hexToLab("#ffffff"))[0]).toBeCloseTo(100, 1);
  });

  it("mixes tiles only within their zone, and leaves none in its own place", () => {
    for (const l of all) {
      const cells = shuffled(l, seeded(l.index));
      cells.forEach((tile, c) => {
        expect(zoneOf(l, tile)).toBe(zoneOf(l, c));
        expect(tile === c).toBe(l.anchors.has(c));
      });
      expect(new Set(cells).size).toBe(cells.length);
    }
  });
});
