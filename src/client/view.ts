import { MAX_DROPS, MAX_LENSES, fragmentSource, vertexSource } from "./shader";

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

/** What to draw. Everything is in cells, and colors are linear-light RGB. */
export interface Picture {
  cols: number;
  rows: number;
  /** Four numbers for each cell. See the shader for what they mean. */
  inner: Float32Array;
  outer: Float32Array;
  /** The finished colors, and how far each tile has melted into them. */
  target: Float32Array;
  zone: number;
  mine: number[];
  aim: number[];
  home: number[];
  lens: Float32Array;
  shape: Float32Array;
  mood: Float32Array;
  fill: Float32Array;
  drop: Float32Array;
  dropColor: Float32Array;
}

/** How large a cell can get by zooming in, in CSS pixels. Any board can be shown at twice its size at least. */
const LARGEST_CELL = 230;
/** Large boards start zoomed in this far, so that a finger can hit a tile. */
const EASY_CELL = 46;

/** The canvas, and the camera over the board: where it is and how far it is zoomed in. */
export class View {
  /** Where the camera is, in cells. */
  x = 0;
  y = 0;
  /** 1 shows the whole board. */
  zoom = 1;
  /** The most pixels drawn for each CSS pixel. */
  private sharpness = 2;
  private cols = 1;
  private rows = 1;
  private insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  private fitted = 1;
  private gl!: WebGL2RenderingContext;
  private readonly at = new Map<string, WebGLUniformLocation | null>();
  private textures: WebGLTexture[] = [];

  constructor(private readonly canvas: HTMLCanvasElement) {
    this.setUp();
    // iPads take the graphics away from pages in the background, so it all has to be set up again.
    canvas.addEventListener("webglcontextlost", (e) => e.preventDefault());
    canvas.addEventListener("webglcontextrestored", () => this.setUp());
  }

  private setUp() {
    const gl = this.canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("This browser can't show the game");
    this.gl = gl;
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertexSource], [gl.FRAGMENT_SHADER, fragmentSource]] as const) {
      const shader = gl.createShader(type)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(program, shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader) ?? "Shader error");
    }
    gl.bindAttribLocation(program, 0, "corner");
    gl.linkProgram(program);
    gl.useProgram(program);
    this.at.clear();
    for (const name of ["uCenter", "uScreen", "uCell", "uSize", "uInner", "uOuter", "uTarget", "uZone", "uMine", "uAim", "uHome", "uLens", "uShape", "uMood", "uFill", "uDrop", "uDropColor"]) {
      this.at.set(name, gl.getUniformLocation(program, name));
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    this.textures = [0, 1, 2].map((unit) => {
      const t = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      return t;
    });
    gl.uniform1i(this.at.get("uInner")!, 0);
    gl.uniform1i(this.at.get("uOuter")!, 1);
    gl.uniform1i(this.at.get("uTarget")!, 2);
  }

  /** Chooses the board to look at and the part of the screen it has to itself. */
  frame(cols: number, rows: number, insets: Insets) {
    if (cols !== this.cols || rows !== this.rows) this.zoom = 1;
    Object.assign(this, { cols, rows, insets });
    this.resize();
  }

  resize() {
    const w = this.width;
    const h = this.height;
    const ratio = Math.min(this.sharpness, devicePixelRatio);
    const pw = Math.round(w * ratio);
    const ph = Math.round(h * ratio);
    if (this.canvas.width !== pw || this.canvas.height !== ph) {
      this.canvas.width = pw;
      this.canvas.height = ph;
    }
    const roomW = Math.max(100, w - this.insets.left - this.insets.right);
    const roomH = Math.max(100, h - this.insets.top - this.insets.bottom);
    this.fitted = Math.min(roomW / this.cols, roomH / this.rows);
    this.settle();
  }

  /** Draws fewer pixels, for an iPad that can't keep up. */
  soften() {
    if (this.sharpness <= 1 || devicePixelRatio <= 1) return;
    this.sharpness = Math.max(1, Math.min(this.sharpness, devicePixelRatio) - 0.35);
    this.resize();
  }

  get width() {
    return this.canvas.clientWidth || innerWidth;
  }

  get height() {
    return this.canvas.clientHeight || innerHeight;
  }

  /** CSS pixels per cell. */
  get cell() {
    return this.fitted * this.zoom;
  }

  toBoard(x: number, y: number) {
    return { x: (x - this.width / 2) / this.cell + this.x, y: (y - this.height / 2) / this.cell + this.y };
  }

  toScreen(x: number, y: number) {
    return { x: (x - this.x) * this.cell + this.width / 2, y: (y - this.y) * this.cell + this.height / 2 };
  }

  /** Zooms around a point on the screen, and slides by a distance on the screen. */
  pinch(scale: number, x: number, y: number, dx = 0, dy = 0) {
    const under = this.toBoard(x - dx, y - dy);
    this.zoom = Math.min(Math.max(2, LARGEST_CELL / this.fitted), Math.max(1, this.zoom * scale));
    this.x = under.x - (x - this.width / 2) / this.cell;
    this.y = under.y - (y - this.height / 2) / this.cell;
    this.settle();
  }

  /** Opens a new board around a point, close enough to play. */
  start(x: number, y: number) {
    this.zoom = Math.max(1, EASY_CELL / this.fitted);
    this.x = x;
    this.y = y;
    this.settle();
  }

  /** While zoomed in, glides just enough to keep a point out of the outer part of the screen. */
  follow(point: { x: number; y: number }, margin: number, dt: number) {
    if (this.zoom <= 1) return;
    const at = this.toScreen(point.x, point.y);
    const glide = 1 - Math.exp(-6 * dt);
    const past = (v: number, size: number) => Math.min(0, v - size * margin) + Math.max(0, v - size * (1 - margin));
    this.x += (past(at.x, this.width) / this.cell) * glide;
    this.y += (past(at.y, this.height) / this.cell) * glide;
    this.settle();
  }

  /** Eases back out until the whole board is on the screen. */
  showAll(dt: number) {
    if (this.zoom === 1) return;
    this.zoom = Math.max(1, 1 + (this.zoom - 1) * Math.exp(-2.5 * dt) - 0.02 * dt);
    this.settle();
  }

  /** Keeps the board on the screen. At zoom 1 it sits in the middle of its own space. */
  private settle() {
    const { insets: i, cell } = this;
    // `first` puts the board's first edge at the start of its space, `last` puts its last edge at the end.
    const range = (count: number, size: number, before: number, after: number) => {
      const first = -0.5 - (before - size / 2) / cell;
      const last = count - 0.5 + (after - size / 2) / cell;
      return first < last ? [first, last] : [(first + last) / 2, (first + last) / 2];
    };
    const [x0, x1] = range(this.cols, this.width, i.left, i.right);
    const [y0, y1] = range(this.rows, this.height, i.top, i.bottom);
    this.x = Math.min(x1!, Math.max(x0!, this.x));
    this.y = Math.min(y1!, Math.max(y0!, this.y));
  }

  draw(p: Picture) {
    const { gl, at } = this;
    if (gl.isContextLost()) return;
    const ratio = this.canvas.width / this.width;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    [p.inner, p.outer, p.target].forEach((data, unit) => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, this.textures[unit]!);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, p.cols, p.rows, 0, gl.RGBA, gl.FLOAT, data);
    });
    gl.uniform2f(at.get("uCenter")!, this.x, this.y);
    gl.uniform2f(at.get("uScreen")!, this.canvas.width, this.canvas.height);
    gl.uniform1f(at.get("uCell")!, this.cell * ratio);
    gl.uniform2f(at.get("uSize")!, p.cols, p.rows);
    gl.uniform1f(at.get("uZone")!, p.zone);
    gl.uniform4fv(at.get("uMine")!, p.mine);
    gl.uniform3fv(at.get("uAim")!, p.aim.slice(0, 3));
    gl.uniform3fv(at.get("uHome")!, p.home.slice(0, 3));
    gl.uniform4fv(at.get("uLens")!, p.lens.subarray(0, MAX_LENSES * 4));
    gl.uniform4fv(at.get("uShape")!, p.shape.subarray(0, MAX_LENSES * 4));
    gl.uniform4fv(at.get("uMood")!, p.mood.subarray(0, MAX_LENSES * 4));
    gl.uniform4fv(at.get("uFill")!, p.fill.subarray(0, MAX_LENSES * 4));
    gl.uniform4fv(at.get("uDrop")!, p.drop.subarray(0, MAX_DROPS * 4));
    gl.uniform3fv(at.get("uDropColor")!, p.dropColor.subarray(0, MAX_DROPS * 3));
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
