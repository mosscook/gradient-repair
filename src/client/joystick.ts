const REACH = 46;

/** The joystick in the bottom left corner, plus arrow keys and WASD on a computer. */
export class Joystick {
  enabled = false;
  private tilt = { x: 0, y: 0 };
  private pointer: number | null = null;
  private readonly keys = new Set<string>();

  constructor(private readonly base: HTMLElement, private readonly knob: HTMLElement, onSpace: () => void) {
    base.addEventListener("pointerdown", (e) => {
      if (!this.enabled || this.pointer !== null) return;
      this.pointer = e.pointerId;
      base.setPointerCapture(e.pointerId);
      base.classList.add("on");
      this.lean(e);
    });
    base.addEventListener("pointermove", (e) => {
      if (e.pointerId === this.pointer) this.lean(e);
    });
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) {
      base.addEventListener(type, (e) => {
        if (e.pointerId === this.pointer) this.release();
      });
    }
    addEventListener("keydown", (e) => {
      if (!this.enabled || e.metaKey || e.ctrlKey || e.target instanceof HTMLInputElement) return;
      if (e.code === "Space" && !(e.target instanceof HTMLButtonElement)) {
        e.preventDefault();
        if (!e.repeat) onSpace();
      } else if (e.code in KEYS) {
        e.preventDefault();
        this.keys.add(e.code);
      }
    });
    addEventListener("keyup", (e) => this.keys.delete(e.code));
    addEventListener("blur", () => this.release());
  }

  read(): { x: number; y: number } {
    if (!this.enabled) return { x: 0, y: 0 };
    let { x, y } = this.tilt;
    for (const k of this.keys) {
      x += KEYS[k]![0];
      y += KEYS[k]![1];
    }
    const size = Math.hypot(x, y);
    return size > 1 ? { x: x / size, y: y / size } : { x, y };
  }

  release() {
    this.pointer = null;
    this.keys.clear();
    this.tilt = { x: 0, y: 0 };
    this.base.classList.remove("on");
    this.knob.style.transform = "";
  }

  private lean(e: PointerEvent) {
    const box = this.base.getBoundingClientRect();
    let dx = e.clientX - (box.left + box.width / 2);
    let dy = e.clientY - (box.top + box.height / 2);
    const over = Math.hypot(dx, dy) / REACH;
    if (over > 1) {
      dx /= over;
      dy /= over;
    }
    this.tilt = { x: dx / REACH, y: dy / REACH };
    this.knob.style.transform = `translate(${dx}px, ${dy}px)`;
  }
}

const KEYS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1],
  KeyA: [-1, 0], KeyD: [1, 0], KeyW: [0, -1], KeyS: [0, 1],
};
