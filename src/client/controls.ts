const REACH = 58;

/** A joystick that appears wherever a thumb lands, plus arrow keys and WASD for playing on a computer. */
export class Controls {
  private stick = { x: 0, y: 0 };
  private pointer: number | null = null;
  private base = { x: 0, y: 0 };
  private readonly keys = new Set<string>();
  enabled = false;

  constructor(area: HTMLElement, private readonly ring: HTMLElement, private readonly knob: HTMLElement, onAction: () => void) {
    area.addEventListener("pointerdown", (e) => {
      if (!this.enabled || this.pointer !== null) return;
      this.pointer = e.pointerId;
      area.setPointerCapture(e.pointerId);
      this.base = { x: e.clientX, y: e.clientY };
      this.ring.classList.add("on");
      this.drag(e.clientX, e.clientY);
    });
    area.addEventListener("pointermove", (e) => {
      if (e.pointerId === this.pointer) this.drag(e.clientX, e.clientY);
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
      area.addEventListener(type, (e) => {
        if (e.pointerId === this.pointer) this.release();
      });
    }
    addEventListener("keydown", (e) => {
      if (!this.enabled || e.metaKey || e.ctrlKey || e.target instanceof HTMLInputElement) return;
      if (e.code === "Space" || e.code === "Enter") {
        if (e.target instanceof HTMLButtonElement && !e.target.matches("#action")) return;
        e.preventDefault();
        if (!e.repeat) onAction();
      } else if (e.code in KEYS) {
        e.preventDefault();
        this.keys.add(e.code);
      }
    });
    addEventListener("keyup", (e) => this.keys.delete(e.code));
    addEventListener("blur", () => {
      this.keys.clear();
      this.release();
    });
  }

  read(): { x: number; y: number } {
    if (!this.enabled) return { x: 0, y: 0 };
    let { x, y } = this.stick;
    for (const k of this.keys) {
      x += KEYS[k]![0];
      y += KEYS[k]![1];
    }
    const size = Math.hypot(x, y);
    return size > 1 ? { x: x / size, y: y / size } : { x, y };
  }

  release() {
    this.pointer = null;
    this.stick = { x: 0, y: 0 };
    this.ring.classList.remove("on");
  }

  private drag(px: number, py: number) {
    let dx = px - this.base.x;
    let dy = py - this.base.y;
    const d = Math.hypot(dx, dy);
    if (d > REACH) {
      // The base follows a thumb that slides too far, so turning around is always quick.
      this.base.x += (dx / d) * (d - REACH);
      this.base.y += (dy / d) * (d - REACH);
      dx *= REACH / d;
      dy *= REACH / d;
    }
    this.stick = { x: dx / REACH, y: dy / REACH };
    this.ring.style.transform = `translate(${this.base.x}px, ${this.base.y}px)`;
    this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
  }
}

const KEYS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
  KeyA: [-1, 0], KeyD: [1, 0], KeyW: [0, -1], KeyS: [0, 1],
};
