import { Vector3 } from "three";
import { hexToLab } from "../shared/color";
import { CRYSTALS, type Crystal, type Style } from "../shared/protocol";
import { type Avatar, makeAvatar } from "./avatar";
import { Board } from "./board";
import type { Stage } from "./stage";

const STEPS = ["#ff7a6b", "#ffc163", "#f4ec8a", "#6fd6a4", "#4a9fe8", "#7a5ad8"];
const at = new Vector3();

/** All six characters standing in a row, for the title screen and for choosing one. */
export class Lineup {
  private readonly board: Board;
  private crystals: Avatar[] = [];
  private style: Style | null = null;
  private taken: readonly Crystal[] = [];
  private waveAt = 2;
  private waving = -1;

  constructor(private readonly stage: Stage) {
    const plan = { cols: 6, rows: 1, colors: STEPS.map(hexToLab), anchors: new Set<number>() };
    this.board = new Board(plan, [0, 1, 2, 3, 4, 5], stage.look);
    stage.add(this.board.group);
    this.setStyle("crystals");
  }

  setStyle(style: Style) {
    if (style === this.style) return;
    this.style = style;
    this.crystals.forEach((c) => c.dispose());
    this.crystals = CRYSTALS.map((c) => makeAvatar(style, c, this.stage.look));
    this.stage.add(...this.crystals.map((c) => c.root));
    this.setTaken(this.taken);
  }

  setTaken(taken: readonly Crystal[]) {
    this.taken = taken;
    this.crystals.forEach((c) => (c.faded = taken.includes(c.crystal)));
  }

  update(dt: number) {
    this.waveAt -= dt;
    if (this.waveAt < 0) {
      const free = this.crystals.map((_, i) => i).filter((i) => !this.taken.includes(CRYSTALS[i]!));
      this.waving = this.waving >= 0 || free.length === 0 ? -1 : free[Math.floor(Math.random() * free.length)]!;
      this.waveAt = this.waving >= 0 ? 1.4 : 1;
    }
    this.crystals.forEach((c, i) => {
      this.board.center(i, at);
      c.cheering = i === this.waving;
      c.update({ x: at.x, z: at.z + 0.04, vx: 0, vz: 0, skidding: false }, dt);
    });
    this.board.update(dt);
  }

  /** Where each crystal is on the screen, so that a real button can sit over it. */
  places(): Array<{ crystal: Crystal; left: number; top: number; width: number; height: number }> {
    return CRYSTALS.map((crystal, i) => {
      this.board.center(i, at);
      const a = this.stage.toScreen(new Vector3(at.x - 0.5, 0, at.z + 0.5));
      const b = this.stage.toScreen(new Vector3(at.x + 0.5, 0, at.z + 0.5));
      const top = this.stage.toScreen(new Vector3(at.x, 1.25, at.z));
      return { crystal, left: a.x, top: top.y, width: b.x - a.x, height: a.y - top.y + 74 };
    });
  }

  dispose() {
    this.board.dispose();
    this.crystals.forEach((c) => c.dispose());
  }
}
