import { DurableObject } from "cloudflare:workers";
import { Game, type GameSnapshot, type Placement, viewPlayer } from "../shared/game";
import { CRYSTALS, STYLES, type ClientMessage, type ServerMessage, VERSION } from "../shared/protocol";

/** How long everyone gets to celebrate before the next board appears. */
const CELEBRATION_MS = 6500;
/** An iPad that has sent nothing for this long is gone, even if its socket never closed. */
const SILENT_MS = 12_000;
/** A game nobody has touched for this long is deleted. */
const KEEP_MS = 60 * 24 * 60 * 60 * 1000;

interface Seat {
  slot: number | null;
  connectedAt: number;
}

/** One game. Every iPad in the game is connected to the same Room. */
export class Room extends DurableObject<Env> {
  private game: Game | null;
  private lastSweep = 0;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair("ping", "pong"));
    const saved = ctx.storage.kv.get<GameSnapshot>("game");
    this.game = saved ? new Game(saved) : null;
  }

  async create(level = 0): Promise<boolean> {
    if (this.game) return false;
    this.game = new Game(level);
    this.save();
    await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
    return true;
  }

  exists(): boolean {
    return this.game !== null;
  }

  override async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") return new Response("Expected a WebSocket", { status: 426 });
    if (!this.game) return new Response("No such game", { status: 404 });
    const { 0: client, 1: server } = new WebSocketPair();
    this.ctx.acceptWebSocket(server);
    this.setSeat(server, { slot: null, connectedAt: Date.now() });
    this.sweep(true);
    this.send(server, this.lobby(this.game));
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    const game = this.game;
    const msg = parse(raw);
    if (!game || !msg) return;
    const { slot } = this.seat(ws);

    if (msg.t === "join") {
      if (slot === null) this.join(ws, game, msg.token, msg.crystal);
      return;
    }
    if (msg.t === "style") {
      if (game.style === msg.style) return;
      game.style = msg.style;
      this.save();
      this.broadcast({ t: "style", style: game.style });
      this.announceLobby();
      return;
    }
    if (slot === null || !game.players.has(slot)) return;
    this.sweep();

    switch (msg.t) {
      case "move": {
        const motion = game.move(slot, msg);
        if (motion) this.broadcast({ t: "move", slot, ...motion }, ws);
        return;
      }
      case "pick": {
        const r = game.pick(slot, msg.cell);
        if (!r.ok) return this.send(ws, { t: "nope", why: r.why });
        this.save();
        this.broadcast({ t: "picked", slot, ...r.value });
        return;
      }
      case "drop": {
        const r = game.drop(slot, msg.cell);
        if (!r.ok) return this.send(ws, { t: "nope", why: r.why });
        await this.placed(slot, r.value);
        return;
      }
      case "shuffle": {
        if (game.won) return;
        game.start(game.level.index);
        this.save();
        this.broadcast({ t: "game", game: game.view() });
        return;
      }
    }
  }

  override async webSocketClose(ws: WebSocket) {
    await this.vacate(ws);
  }

  override async webSocketError(ws: WebSocket) {
    await this.vacate(ws);
  }

  /** The one alarm either brings in the next level or clears away an abandoned game. */
  override async alarm() {
    if (this.game?.won) {
      this.game.start(this.game.level.index + 1);
      this.save();
      this.broadcast({ t: "game", game: this.game.view() });
      await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
      return;
    }
    if (this.ctx.getWebSockets().length > 0) {
      await this.ctx.storage.setAlarm(Date.now() + KEEP_MS);
      return;
    }
    await this.ctx.storage.deleteAll();
    this.game = null;
  }

  private join(ws: WebSocket, game: Game, token: string, crystal: (typeof CRYSTALS)[number]) {
    // The same iPad coming back before its old connection was noticed as dead takes its place over, tile and all.
    let player = game.playerByToken(token);
    if (player) {
      for (const other of this.ctx.getWebSockets()) {
        if (other !== ws && this.seat(other).slot === player.slot) {
          this.setSeat(other, { ...this.seat(other), slot: null });
          other.close(4000, "Opened somewhere else");
        }
      }
    } else {
      const result = game.join(token, crystal);
      if (typeof result === "string") return this.send(ws, { t: "refused", why: result });
      player = result;
      this.broadcast({ t: "joined", player: viewPlayer(player) }, ws);
    }
    this.setSeat(ws, { ...this.seat(ws), slot: player.slot });
    this.save();
    this.send(ws, { t: "welcome", slot: player.slot, game: game.view() });
    this.announceLobby();
  }

  private async vacate(ws: WebSocket) {
    const seat = this.seat(ws);
    if (seat.slot === null || !this.game) return;
    this.setSeat(ws, { ...seat, slot: null });
    await this.removePlayer(seat.slot);
  }

  private async removePlayer(slot: number) {
    const returned = this.game!.leave(slot);
    if (returned) await this.placed(slot, returned);
    else this.save();
    this.broadcast({ t: "left", slot });
    this.announceLobby();
  }

  private async placed(slot: number, p: Placement) {
    this.save();
    this.broadcast({ t: "dropped", slot, ...p });
    if (this.game!.won) {
      this.broadcast({ t: "won" });
      await this.ctx.storage.setAlarm(Date.now() + CELEBRATION_MS);
    }
  }

  /** Drops players whose iPad went quiet, and players saved from before a restart that have no socket. */
  private sweep(force = false) {
    const now = Date.now();
    if (!this.game || (!force && now - this.lastSweep < 2000)) return;
    this.lastSweep = now;
    const seated = new Set<number>();
    for (const ws of this.ctx.getWebSockets()) {
      const { slot, connectedAt } = this.seat(ws);
      if (slot === null) continue;
      const heard = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? connectedAt;
      if (now - Math.max(heard, connectedAt) < SILENT_MS) seated.add(slot);
      else {
        this.setSeat(ws, { slot: null, connectedAt });
        ws.close(4001, "No answer");
      }
    }
    for (const slot of [...this.game.players.keys()]) {
      if (!seated.has(slot)) this.ctx.waitUntil(this.removePlayer(slot));
    }
  }

  private seat(ws: WebSocket): Seat {
    return (ws.deserializeAttachment() as Seat | null) ?? { slot: null, connectedAt: 0 };
  }

  private setSeat(ws: WebSocket, seat: Seat) {
    ws.serializeAttachment(seat);
  }

  private save() {
    if (this.game) this.ctx.storage.kv.put("game", this.game.snapshot());
  }

  private send(ws: WebSocket, msg: ServerMessage) {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(msg));
  }

  /** Reaches everyone who has joined, except the sender when one is given. */
  private broadcast(msg: ServerMessage, except?: WebSocket) {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws !== except && this.seat(ws).slot !== null) this.send(ws, msg);
    }
  }

  /** Reaches only the iPads that are still choosing a crystal. */
  private announceLobby() {
    for (const ws of this.ctx.getWebSockets()) {
      if (this.seat(ws).slot === null) this.send(ws, this.lobby(this.game!));
    }
  }

  private lobby(game: Game): ServerMessage {
    return { t: "lobby", version: VERSION, taken: game.takenCrystals(), style: game.style };
  }
}

function parse(raw: string | ArrayBuffer): ClientMessage | null {
  if (typeof raw !== "string" || raw.length > 1000) return null;
  let m: Record<string, unknown>;
  try {
    m = JSON.parse(raw);
  } catch {
    return null;
  }
  if (typeof m !== "object" || m === null) return null;
  switch (m.t) {
    case "join":
      return typeof m.token === "string" && m.token.length >= 8 && m.token.length <= 64 && (CRYSTALS as readonly unknown[]).includes(m.crystal)
        ? (m as ClientMessage)
        : null;
    case "pick":
    case "drop":
      return Number.isInteger(m.cell) ? (m as ClientMessage) : null;
    case "style":
      return (STYLES as readonly unknown[]).includes(m.style) ? (m as ClientMessage) : null;
    case "move":
    case "shuffle":
      return m as ClientMessage;
    default:
      return null;
  }
}
