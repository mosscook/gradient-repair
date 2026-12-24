export const MAX_PLAYERS = 4;

/**
 * Raise this whenever the levels, the rules or these messages change. A page left open
 * from before an update then reloads itself instead of showing different colors than
 * the server is checking.
 */
export const VERSION = 4;

/** Room codes leave out vowels, so they never spell a word, and letters that look alike. */
export const CODE_LETTERS = "BCDFGHJKLMNPQRSTVWXZ";
export const CODE_PATTERN = /^[BCDFGHJKLMNPQRSTVWXZ]{4}$/;

/** Where a player is, in cells. Whole numbers are the middle of a cell. */
export interface Motion {
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** Set on the last message before a player stands still. */
  rest?: boolean;
}

export interface Held {
  tile: number;
  /** The empty spot that is reserved for this tile until it is placed. */
  home: number;
}

export interface PlayerView {
  slot: number;
  held: Held | null;
  motion: Motion;
}

export interface GameView {
  level: number;
  /** Tile in each cell, or -1 where a tile has been lifted out. */
  cells: number[];
  won: boolean;
  players: PlayerView[];
}

export type ClientMessage =
  | { t: "join"; token: string }
  | ({ t: "move" } & Motion)
  | { t: "pick"; cell: number }
  | { t: "drop"; cell: number }
  | { t: "shuffle" };

export type Refusal = "anchor" | "reserved" | "empty" | "busy" | "zone" | "done";

export type ServerMessage =
  /** The first message on every connection. The page answers with "join". */
  | { t: "lobby"; version: number }
  | { t: "full" }
  | { t: "welcome"; slot: number; game: GameView }
  | { t: "game"; game: GameView }
  | { t: "joined"; player: PlayerView }
  | { t: "left"; slot: number }
  | ({ t: "move"; slot: number } & Motion)
  | { t: "picked"; slot: number; cell: number; tile: number }
  /** `cell` got the carried tile. `sent` is the tile that flew to `home`, or null when the tile was put back. */
  | { t: "dropped"; slot: number; cell: number; tile: number; home: number; sent: number | null }
  | { t: "nope"; why: Refusal }
  | { t: "won" };
