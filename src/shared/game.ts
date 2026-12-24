import { type Level, getLevel, zoneCells, zoneCount, zoneDone, zoneOf } from "./levels";
import { type GameView, type Held, MAX_PLAYERS, type Motion, type PlayerView, type Refusal, VERSION } from "./protocol";

export interface Player extends PlayerView {
  /** Private to the player's own iPad, so it can take its place back after a dropped connection. */
  token: string;
}

export interface GameSnapshot {
  level: number;
  cells: number[];
  won: boolean;
  /** The version of the levels this board was made for. */
  version: number;
  players: Player[];
}

export interface Placement {
  cell: number;
  tile: number;
  home: number;
  sent: number | null;
}

type Result<T> = { ok: true; value: T } | { ok: false; why: Refusal };
const no = (why: Refusal) => ({ ok: false, why }) as const;
const EMPTY = -1;

/** Mixes the loose tiles of each zone among themselves, so that none of them starts in its own place. */
export function shuffled(level: Level, random: () => number): number[] {
  const cells = level.colors.map((_, i) => i);
  for (let zone = 0; zone < zoneCount(level); zone++) {
    // Swapping each tile only with earlier ones makes a single loop through all of them, so nothing stays put.
    const loose = zoneCells(level, zone).filter((c) => !level.anchors.has(c));
    for (let i = loose.length - 1; i > 0; i--) {
      const [a, b] = [loose[i]!, loose[Math.floor(random() * i)]!];
      [cells[a], cells[b]] = [cells[b]!, cells[a]!];
    }
  }
  return cells;
}

/** The rules of the game, with no networking or storage in them. */
export class Game {
  level: Level;
  cells: number[];
  won = false;
  players = new Map<number, Player>();

  constructor(from: GameSnapshot | number = 0, private random: () => number = Math.random) {
    if (typeof from === "number") {
      this.level = getLevel(from);
      this.cells = shuffled(this.level, random);
    } else {
      this.level = getLevel(from.level);
      for (const { slot, token, held, motion } of from.players) this.players.set(slot, structuredClone({ slot, token, held, motion }));
      if (from.version === VERSION) {
        this.cells = [...from.cells];
        this.won = from.won;
      } else {
        // The levels have changed since this game was saved, so its board no longer makes sense. Mix the same level again.
        this.cells = [];
        this.start(from.level);
      }
    }
  }

  snapshot(): GameSnapshot {
    return { level: this.level.index, cells: [...this.cells], won: this.won, version: VERSION, players: [...this.players.values()] };
  }

  view(): GameView {
    return { level: this.level.index, cells: this.cells, won: this.won, players: [...this.players.values()].map(viewPlayer) };
  }

  playerByToken(token: string): Player | undefined {
    return [...this.players.values()].find((p) => p.token === token);
  }

  join(token: string): Player | null {
    const slot = Array.from({ length: MAX_PLAYERS }, (_, i) => i).find((i) => !this.players.has(i));
    if (slot === undefined) return null;
    const player: Player = { slot, token, held: null, motion: this.startingSpot(slot) };
    this.players.set(slot, player);
    return player;
  }

  /** Removes a player. A tile in their hands goes back to the spot reserved for it. */
  leave(slot: number): Placement | null {
    const player = this.players.get(slot);
    if (!player) return null;
    this.players.delete(slot);
    if (!player.held) return null;
    const { tile, home } = player.held;
    this.cells[home] = tile;
    this.checkWin();
    return { cell: home, tile, home, sent: null };
  }

  move(slot: number, m: Motion): Motion | null {
    const player = this.players.get(slot);
    if (!player || ![m.x, m.y, m.vx, m.vy].every(Number.isFinite)) return null;
    const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
    player.motion = {
      x: clamp(m.x, -2, this.level.cols + 1),
      y: clamp(m.y, -2, this.level.rows + 1),
      vx: clamp(m.vx, -20, 20),
      vy: clamp(m.vy, -20, 20),
      ...(m.rest ? { rest: true } : {}),
    };
    return player.motion;
  }

  pick(slot: number, cell: number): Result<{ cell: number; tile: number }> {
    const player = this.players.get(slot);
    if (!player || player.held || this.won) return no("busy");
    const tile = this.cells[cell];
    if (tile === undefined) return no("empty");
    if (tile === EMPTY) return no("reserved");
    if (this.level.anchors.has(cell)) return no("anchor");
    if (zoneDone(this.level, this.cells, zoneOf(this.level, cell))) return no("done");
    this.cells[cell] = EMPTY;
    player.held = { tile, home: cell };
    return { ok: true, value: { cell, tile } };
  }

  /**
   * Puts the carried tile down. The tile that was there goes to the carrier's
   * reserved spot. Putting it down on the reserved spot cancels the move.
   */
  drop(slot: number, cell: number): Result<Placement> {
    const player = this.players.get(slot);
    if (!player?.held) return no("busy");
    const { tile, home }: Held = player.held;
    if (cell === home) {
      this.cells[home] = tile;
      player.held = null;
      this.checkWin();
      return { ok: true, value: { cell, tile, home, sent: null } };
    }
    const sent = this.cells[cell];
    if (sent === undefined) return no("empty");
    if (sent === EMPTY) return no("reserved");
    if (this.level.anchors.has(cell)) return no("anchor");
    if (zoneOf(this.level, cell) !== zoneOf(this.level, home)) return no("zone");
    this.cells[cell] = tile;
    this.cells[home] = sent;
    player.held = null;
    this.checkWin();
    return { ok: true, value: { cell, tile, home, sent } };
  }

  /** Starts a level over with a new mix. Everyone keeps playing with empty hands. */
  start(index: number) {
    this.level = getLevel(index);
    this.cells = shuffled(this.level, this.random);
    this.won = false;
    for (const p of this.players.values()) {
      p.held = null;
      p.motion = this.startingSpot(p.slot);
    }
  }

  private checkWin() {
    this.won = this.cells.every((tile, cell) => tile === cell);
  }

  /** Everyone starts in a different quarter of the board, in the middle of a tile. */
  private startingSpot(slot: number): Motion {
    const { cols, rows } = this.level;
    return { x: Math.floor(cols * (slot % 2 ? 0.75 : 0.25)), y: Math.floor(rows * (slot === 1 || slot === 2 ? 0.75 : 0.25)), vx: 0, vy: 0, rest: true };
  }
}

export function viewPlayer({ slot, held, motion }: Player): PlayerView {
  return { slot, held, motion };
}
