import type { Color, Group, Vector3 } from "three";
import type { Crystal, Style } from "../shared/protocol";
import { Character } from "./character";
import type { BoardLook } from "./crystal-material";
import { Dropper } from "./dropper";

export const ACCENTS: Record<Crystal, string> = {
  tetrahedron: "#f0483e",
  cube: "#2a74f0",
  octahedron: "#0f9d6c",
  dodecahedron: "#f09a00",
  icosahedron: "#7d45f0",
  triacontahedron: "#f04f9e",
};

export const INK = "#25252b";

export interface AvatarMotion {
  x: number;
  z: number;
  vx: number;
  vz: number;
  skidding: boolean;
}

/** What the game needs from a player's body, whichever style it is drawn in. */
export interface Avatar {
  readonly crystal: Crystal;
  readonly root: Group;
  readonly accent: Color;
  /** Where a carried tile goes, in world space. */
  readonly grip: Vector3;
  /** How far a carried tile tips over, in world space. */
  readonly tilt: { x: number; z: number };
  /** True when tiles are soaked up instead of carried in the hands. */
  readonly soaks: boolean;
  cheering: boolean;
  /** Height of the ground below. */
  ground: number;
  faded: boolean;
  /** Takes a tile of this color. `instantly` skips the animation, for joining in the middle of a carry. */
  pick(color: Color, instantly?: boolean): void;
  drop(): void;
  /** A quick squash, for bumps and landings. */
  jolt(amount: number): void;
  update(m: AvatarMotion, dt: number): void;
  dispose(): void;
}

export const makeAvatar = (style: Style, crystal: Crystal, look: BoardLook): Avatar =>
  style === "droppers" ? new Dropper(crystal, look) : new Character(crystal, look);
