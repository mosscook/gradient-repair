export const MAX_PLAYERS = 4;

/**
 * Raise this whenever the levels, the rules or these messages change. A page left open
 * from before an update then reloads itself instead of showing different colors than
 * the server is checking.
 */
export const VERSION = 2;

/** Crystals from simplest to most complex. The client owns their shapes and looks. */
export const CRYSTALS = ["tetrahedron", "cube", "octahedron", "dodecahedron", "icosahedron", "triacontahedron"] as const;
export type Crystal = (typeof CRYSTALS)[number];

/** How the players are drawn. It is one setting for the whole game, so everyone sees the same thing. */
export const STYLES = ["crystals", "droppers"] as const;
export type Style = (typeof STYLES)[number];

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
  crystal: Crystal;
  held: Held | null;
  motion: Motion;
}

export interface GameView {
  level: number;
  /** Tile in each cell, or -1 where a tile has been lifted out. */
  cells: number[];
  won: boolean;
  style: Style;
  players: PlayerView[];
}

export type ClientMessage =
  | { t: "join"; token: string; crystal: Crystal }
  | ({ t: "move" } & Motion)
  | { t: "pick"; cell: number }
  | { t: "drop"; cell: number }
  | { t: "shuffle" }
  /** Allowed before joining too, from the screen where crystals are chosen. */
  | { t: "style"; style: Style };

export type Refusal = "anchor" | "reserved" | "empty" | "busy";

export type ServerMessage =
  /** Sent before joining, so the picker can show which crystals are taken. */
  | { t: "lobby"; version: number; taken: Crystal[]; style: Style }
  | { t: "refused"; why: "taken" | "full" }
  | { t: "welcome"; slot: number; game: GameView }
  | { t: "game"; game: GameView }
  | { t: "joined"; player: PlayerView }
  | { t: "left"; slot: number }
  | ({ t: "move"; slot: number } & Motion)
  | { t: "picked"; slot: number; cell: number; tile: number }
  /** `cell` got the carried tile. `sent` is the tile that flew to `home`, or null when the tile was put back. */
  | { t: "dropped"; slot: number; cell: number; tile: number; home: number; sent: number | null }
  | { t: "nope"; why: Refusal }
  | { t: "style"; style: Style }
  | { t: "won" };
