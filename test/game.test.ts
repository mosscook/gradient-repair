import { describe, expect, it } from "vitest";
import names from "../src/client/names.json";
import { hexToLab, labToHex, seenDifference, toSeen } from "../src/shared/color";
import { Game, shuffled } from "../src/shared/game";
import { AUTHORED_LEVELS, SAME_COLOR, fits, getLevel } from "../src/shared/levels";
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
  const wrong = () => game.cells.flatMap((t, c) => (fits(game.level, t, c) ? [] : [c]));
  while (wrong().length > spare) {
    const to = wrong()[0]!;
    const from = wrong().find((c) => fits(game.level, game.cells[c]!, to))!;
    expect(game.pick(slot, from).ok).toBe(true);
    expect(game.drop(slot, to).ok).toBe(true);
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

  it("sends a tile home when its carrier leaves", () => {
    const { game, loose } = twoPlayers();
    const before = [...game.cells];
    game.pick(0, loose[0]!);
    expect(game.leave(0)).toMatchObject({ cell: loose[0], sent: null });
    expect(game.cells).toEqual(before);
  });

  it("never loses or copies a tile over thousands of random moves by four players", () => {
    const random = seeded(7);
    const game = new Game(5, random);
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
    solve(game, 0);
    game.won = false;
    game.pick(0, loose[0]!);
    expect(game.won).toBe(false);
    game.drop(0, loose[0]!);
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

  it.each(all.map((l) => [l.index + 1, l] as const))("level %i has no two tiles that are hard to tell apart", (_, l) => {
    const close: string[] = [];
    for (let a = 0; a < l.seen.length; a++) {
      for (let b = a + 1; b < l.seen.length; b++) {
        const d = seenDifference(l.seen[a]!, l.seen[b]!);
        if (d < 4.2) close.push(`${a}-${b}:${d.toFixed(1)}`);
      }
    }
    expect(close).toEqual([]);
    expect(SAME_COLOR).toBeLessThan(4.2);
  });

  it.each(all.map((l) => [l.index + 1, l] as const))("level %i changes gently from each tile to the next", (_, l) => {
    let largest = 0;
    l.seen.forEach((seen, i) => {
      if (i % l.cols < l.cols - 1) largest = Math.max(largest, seenDifference(seen, l.seen[i + 1]!));
      if (i + l.cols < l.seen.length) largest = Math.max(largest, seenDifference(seen, l.seen[i + l.cols]!));
    });
    // Small boards have fewer tiles to get from one side to the other, so their steps are a little larger.
    expect(largest).toBeLessThan(l.colors.length < 40 ? 11.5 : l.colors.length < 70 ? 10 : 9);
  });

  it("has a name of its own for every tile (run scripts/names.mjs after changing a level)", () => {
    const known = names as unknown as Record<string, string[]>;
    for (let i = 0; i < AUTHORED_LEVELS + 24; i++) {
      const hexes = getLevel(i).colors.map(labToHex);
      expect(hexes.filter((hex) => !known[hex]?.[0] || !known[hex]?.[1])).toEqual([]);
      expect(new Set(hexes.map((hex) => known[hex]![0])).size).toBe(hexes.length);
    }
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

  it("starts every loose tile in a wrong place", () => {
    for (const l of all) {
      for (let seed = 0; seed < 5; seed++) {
        const cells = shuffled(l, seeded(seed));
        expect(cells.filter((t, c) => !l.anchors.has(c) && fits(l, t, c))).toEqual([]);
        expect([...cells].sort((a, b) => a - b)).toEqual(cells.map((_, i) => i));
      }
    }
  });

  it("grows the board while the share of anchors shrinks", () => {
    const authored = all.slice(0, AUTHORED_LEVELS);
    const share = (i: number) => authored[i]!.anchors.size / authored[i]!.colors.length;
    for (let i = 1; i < authored.length; i++) expect(authored[i]!.colors.length).toBeGreaterThanOrEqual(authored[i - 1]!.colors.length);
    expect(share(0)).toBeGreaterThan(share(5));
    expect(share(5)).toBeGreaterThan(share(11));
  });
});
