import { Color, type Object3D, PerspectiveCamera, Scene, Vector2, Vector3, WebGLRenderer } from "three";
import { FLOOR_COLOR, TRAY_COLOR } from "./board";
import type { BoardLook } from "./crystal-material";

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const PITCH = (50 * Math.PI) / 180;
const point = new Vector3();

/** The renderer, plus a camera that always keeps the whole board in view. */
export class Stage {
  readonly scene = new Scene();
  readonly camera = new PerspectiveCamera(26, 1, 0.5, 120);
  readonly renderer: WebGLRenderer;
  readonly look: BoardLook = {
    uBoard: { value: null },
    uBoardSize: { value: new Vector2(1, 1) },
    uTray: { value: new Color(TRAY_COLOR) },
    uFloor: { value: new Color(FLOOR_COLOR) },
    uTime: { value: 0 },
  };
  private frame = { cols: 6, rows: 1, insets: { top: 0, right: 0, bottom: 0, left: 0 } };

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.renderer = new WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(2, devicePixelRatio));
    this.scene.background = new Color(FLOOR_COLOR);
    this.fit();
  }

  add(...things: Object3D[]) {
    this.scene.add(...things);
  }

  /** Points the camera at a board of this size, leaving room at the edges of the screen for the controls. */
  show(cols: number, rows: number, insets: Insets) {
    this.frame = { cols, rows, insets };
    this.fit();
  }

  fit() {
    const w = this.canvas.clientWidth || innerWidth;
    const h = this.canvas.clientHeight || innerHeight;
    this.renderer.setSize(w, h, false);
    const { cols, rows, insets } = this.frame;
    const roomW = Math.max(120, w - insets.left - insets.right);
    const roomH = Math.max(120, h - insets.top - insets.bottom);
    this.camera.aspect = w / h;
    this.camera.clearViewOffset();
    this.camera.updateProjectionMatrix();

    const x = cols / 2 + 0.56;
    const z = rows / 2 + 0.56;
    const corners = [[-x, 0, -z], [x, 0, -z], [-x, -0.4, z], [x, -0.4, z], [-x + 1, 1.3, -z + 1], [x - 1, 1.3, -z + 1]] as const;
    let near = 2;
    let far = 110;
    let box = { l: 0, r: 0, t: 0, b: 0 };
    for (let i = 0; i < 26; i++) {
      const d = (near + far) / 2;
      this.camera.position.set(0, Math.sin(PITCH) * d, Math.cos(PITCH) * d);
      this.camera.lookAt(0, 0, 0);
      this.camera.updateMatrixWorld();
      box = { l: 1e9, r: -1e9, t: 1e9, b: -1e9 };
      for (const c of corners) {
        point.set(c[0], c[1], c[2]).project(this.camera);
        box.l = Math.min(box.l, ((point.x + 1) / 2) * w);
        box.r = Math.max(box.r, ((point.x + 1) / 2) * w);
        box.t = Math.min(box.t, ((1 - point.y) / 2) * h);
        box.b = Math.max(box.b, ((1 - point.y) / 2) * h);
      }
      if (box.r - box.l > roomW || box.b - box.t > roomH || d < z + 2) near = d;
      else far = d;
    }
    const dx = (box.l + box.r) / 2 - (insets.left + roomW / 2);
    const dy = (box.t + box.b) / 2 - (insets.top + roomH / 2);
    this.camera.setViewOffset(w, h, dx, dy, w, h);
  }

  /** Where a point in the scene lands on the screen, in CSS pixels. */
  toScreen(at: Vector3): { x: number; y: number } {
    point.copy(at).project(this.camera);
    return { x: ((point.x + 1) / 2) * this.canvas.clientWidth, y: ((1 - point.y) / 2) * this.canvas.clientHeight };
  }

  render() {
    this.renderer.render(this.scene, this.camera);
  }
}
