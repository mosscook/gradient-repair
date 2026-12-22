import { env } from "cloudflare:workers";
import { evictDurableObject, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import worker from "../src/worker/index";
import { fits, getLevel } from "../src/shared/levels";
import type { ClientMessage, Crystal, GameView, ServerMessage } from "../src/shared/protocol";

type Of<T extends ServerMessage["t"]> = Extract<ServerMessage, { t: T }>;

/** A stand-in for one iPad. */
class Pad {
  private inbox: ServerMessage[] = [];
  private waiting: Array<() => void> = [];
  closed = false;

  constructor(private ws: WebSocket) {
    ws.accept();
    ws.addEventListener("message", (e) => {
      if (e.data === "pong") return;
      this.inbox.push(JSON.parse(e.data as string));
      this.waiting.splice(0).forEach((f) => f());
    });
    ws.addEventListener("close", () => (this.closed = true));
  }

  send(m: ClientMessage) {
    this.ws.send(JSON.stringify(m));
  }

  /** Takes messages until one of the given type arrives. */
  async next<T extends ServerMessage["t"]>(t: T): Promise<Of<T>> {
    for (;;) {
      while (this.inbox.length) {
        const m = this.inbox.shift()!;
        if (m.t === t) return m as Of<T>;
      }
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`No "${t}" message`)), 2000);
        this.waiting.push(() => (clearTimeout(timer), resolve()));
      });
    }
  }

  close() {
    this.ws.close(1000);
  }
}

const call = (path: string, init?: RequestInit) =>
  worker.fetch(new Request(`https://game.test${path}`, init) as Parameters<typeof worker.fetch>[0], env);

async function newRoom() {
  const { code } = (await (await call("/api/rooms", { method: "POST" })).json()) as { code: string };
  return { code, stub: env.ROOM.getByName(code) };
}

async function connect(code: string) {
  const res = await call(`/api/rooms/${code}/socket`, { headers: { Upgrade: "websocket" } });
  expect(res.status).toBe(101);
  return new Pad(res.webSocket!);
}

async function join(code: string, crystal: Crystal, token = `token-${crystal}`) {
  const pad = await connect(code);
  pad.send({ t: "join", token, crystal });
  return { pad, ...(await pad.next("welcome")) };
}

const looseCells = (g: GameView) => g.cells.map((_, i) => i).filter((i) => !getLevel(g.level).anchors.has(i));

describe("rooms", () => {
  it("hands out a code and knows which codes are real", async () => {
    const { code } = await newRoom();
    expect(code).toMatch(/^[B-Z]{4}$/);
    expect(await (await call(`/api/rooms/${code}`)).json()).toEqual({ exists: true });
    expect(await (await call("/api/rooms/ZZZZ")).json()).toEqual({ exists: false });
    expect((await call("/api/rooms/ZZZZ/socket", { headers: { Upgrade: "websocket" } })).status).toBe(404);
  });

  it("seats four iPads and turns the fifth away", async () => {
    const { code } = await newRoom();
    const slots: number[] = [];
    for (const c of ["tetrahedron", "cube", "octahedron", "dodecahedron"] as const) slots.push((await join(code, c)).slot);
    expect(slots).toEqual([0, 1, 2, 3]);
    const fifth = await connect(code);
    expect((await fifth.next("lobby")).taken).toHaveLength(4);
    fifth.send({ t: "join", token: "token-fifth", crystal: "icosahedron" });
    expect(await fifth.next("refused")).toEqual({ t: "refused", why: "full" });
  });

  it("refuses a crystal someone already has", async () => {
    const { code } = await newRoom();
    await join(code, "cube");
    const b = await connect(code);
    b.send({ t: "join", token: "token-other", crystal: "cube" });
    expect(await b.next("refused")).toEqual({ t: "refused", why: "taken" });
  });

  it("shows everyone the same swap, and lets only the first of two rivals have a tile", async () => {
    const { code } = await newRoom();
    const a = await join(code, "cube");
    const b = await join(code, "octahedron");
    const [x, y] = looseCells(a.game) as [number, number];
    a.pad.send({ t: "pick", cell: x });
    await b.pad.next("picked");
    b.pad.send({ t: "pick", cell: y });
    await a.pad.next("picked");
    await a.pad.next("picked");
    a.pad.send({ t: "drop", cell: y });
    expect(await a.pad.next("nope")).toEqual({ t: "nope", why: "reserved" });
    b.pad.send({ t: "drop", cell: y });
    expect(await a.pad.next("dropped")).toMatchObject({ slot: b.slot, sent: null });
    a.pad.send({ t: "drop", cell: y });
    const [seenA, seenB] = [await a.pad.next("dropped"), (await b.pad.next("dropped"), await b.pad.next("dropped"))];
    expect(seenA).toEqual(seenB);
    expect(seenA).toMatchObject({ slot: a.slot, cell: y, home: x, sent: a.game.cells[y] });
  });

  it("passes movement on to the others but not back to the sender", async () => {
    const { code } = await newRoom();
    const a = await join(code, "cube");
    const b = await join(code, "octahedron");
    a.pad.send({ t: "move", x: 1, y: 2, vx: 3, vy: 0 });
    expect(await b.pad.next("move")).toMatchObject({ slot: a.slot, x: 1, y: 2, vx: 3 });
    a.pad.send({ t: "pick", cell: looseCells(a.game)[0]! });
    b.pad.send({ t: "move", x: 0, y: 0, vx: 0, vy: 0 });
    expect(await a.pad.next("move")).toMatchObject({ slot: b.slot });
  });

  it("sends a carried tile home when its iPad disconnects", async () => {
    const { code } = await newRoom();
    const a = await join(code, "cube");
    const b = await join(code, "octahedron");
    const [x] = looseCells(a.game) as [number];
    a.pad.send({ t: "pick", cell: x });
    await b.pad.next("picked");
    a.pad.close();
    expect(await b.pad.next("dropped")).toMatchObject({ cell: x, tile: a.game.cells[x], sent: null });
    expect(await b.pad.next("left")).toEqual({ t: "left", slot: a.slot });
  });

  it("gives an iPad its place and tile back when it reconnects before the old socket dies", async () => {
    const { code } = await newRoom();
    const a = await join(code, "cube", "token-same-pad");
    const [x] = looseCells(a.game) as [number];
    a.pad.send({ t: "pick", cell: x });
    await a.pad.next("picked");
    const again = await join(code, "cube", "token-same-pad");
    expect(again.slot).toBe(a.slot);
    expect(again.game.players).toHaveLength(1);
    expect(again.game.players[0]!.held).toMatchObject({ home: x });
  });

  it("survives being put to sleep in the middle of a carry", async () => {
    const { code, stub } = await newRoom();
    const a = await join(code, "cube");
    const [x, y] = looseCells(a.game) as [number, number];
    a.pad.send({ t: "pick", cell: x });
    await a.pad.next("picked");
    await evictDurableObject(stub);
    a.pad.send({ t: "drop", cell: y });
    expect(await a.pad.next("dropped")).toMatchObject({ cell: y, home: x, tile: a.game.cells[x], sent: a.game.cells[y] });
  });

  it("switches the character style for everyone, even from the choosing screen", async () => {
    const { code } = await newRoom();
    const a = await join(code, "cube");
    const b = await connect(code);
    expect((await b.next("lobby")).style).toBe("crystals");
    b.send({ t: "style", style: "droppers" });
    expect(await a.pad.next("style")).toEqual({ t: "style", style: "droppers" });
    expect((await b.next("lobby")).style).toBe("droppers");
    expect((await join(code, "octahedron")).game.style).toBe("droppers");
  });

  it("ignores nonsense", async () => {
    const { code } = await newRoom();
    const a = await join(code, "cube");
    for (const m of ["", "{", "null", "[]", '{"t":"pick"}', '{"t":"pick","cell":1.5}', '{"t":"move","x":"a"}', '{"t":"style","style":"cats"}', "x".repeat(5000)]) {
      a.pad.send(m as unknown as ClientMessage);
      a.pad["ws"].send(m);
    }
    a.pad.send({ t: "shuffle" });
    expect((await a.pad.next("game")).game.level).toBe(0);
  });

  it("wins, then brings in the next level for everyone", async () => {
    const { code, stub } = await newRoom();
    const a = await join(code, "cube");
    const b = await join(code, "octahedron");
    const level = getLevel(0);
    const cells = [...a.game.cells];
    for (;;) {
      const to = cells.findIndex((t, c) => !fits(level, t, c));
      if (to < 0) break;
      const from = cells.findIndex((t, c) => !fits(level, t, c) && fits(level, t, to));
      a.pad.send({ t: "pick", cell: from });
      a.pad.send({ t: "drop", cell: to });
      const d = await a.pad.next("dropped");
      cells[d.cell] = d.tile;
      cells[d.home] = d.sent!;
    }
    await b.pad.next("won");
    a.pad.send({ t: "pick", cell: looseCells(a.game)[0]! });
    expect(await a.pad.next("nope")).toEqual({ t: "nope", why: "busy" });
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    const { game } = await b.pad.next("game");
    expect(game).toMatchObject({ level: 1, won: false });
    expect(game.players).toHaveLength(2);
    await runInDurableObject(stub, (room) => expect(room.exists()).toBe(true));
  });

  it("clears away an abandoned game", async () => {
    const { code, stub } = await newRoom();
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await (await call(`/api/rooms/${code}`)).json()).toEqual({ exists: false });
  });
});
