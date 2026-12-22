import table from "./names.json";

export interface NamedColor {
  hex: string;
  /** The closest of about 32,000 names collected by the color-names project. */
  poetic: string;
  /** The closest of the 267 names in the ISCC-NBS standard. */
  standard: string;
}

const NAMES = table as unknown as Record<string, [poetic: string, standard: string]>;

export function nameOf(hex: string): NamedColor {
  const [poetic, standard] = NAMES[hex] ?? [hex, ""];
  return { hex, poetic, standard };
}

const $ = (id: string) => document.getElementById(id)!;
const KEY = "savedColors";

/** The side panel with the colors saved on this iPad, newest first. */
export class Palette {
  open = false;
  private colors: NamedColor[] = load();

  constructor(private readonly changed: () => void) {
    $("saved-open").addEventListener("click", () => this.toggle(!this.open));
    $("saved-close").addEventListener("click", () => this.toggle(false));
    $("saved-copy").addEventListener("click", () => void this.copy());
    // Another tab on this iPad may be saving colors too.
    addEventListener("storage", (e) => {
      if (e.key !== KEY) return;
      this.colors = load();
      this.show();
    });
    this.show();
  }

  has(hex: string) {
    return this.colors.some((c) => c.hex === hex);
  }

  /** Saves a color, or takes it off the list again. */
  flip(color: NamedColor) {
    this.colors = this.has(color.hex) ? this.colors.filter((c) => c.hex !== color.hex) : [color, ...this.colors];
    try {
      localStorage.setItem(KEY, JSON.stringify(this.colors));
    } catch {
      // Private browsing can refuse to store anything. The list then lasts until the page closes.
    }
    // Asks the browser not to clear the list when it runs low on space.
    void navigator.storage?.persist?.().catch(() => false);
    this.show();
    this.changed();
  }

  toggle(open: boolean) {
    if (open === this.open) return;
    this.open = open;
    document.body.classList.toggle("saved-open", open);
    $("saved").inert = !open;
    $("saved-open").setAttribute("aria-expanded", String(open));
    this.changed();
  }

  private show() {
    $("saved-empty").hidden = this.colors.length > 0;
    $("saved-list").replaceChildren(
      ...this.colors.map((c) => {
        const row = document.createElement("li");
        const swatch = element("div", "swatch");
        swatch.style.background = c.hex;
        const names = element("div");
        names.replaceChildren(element("p", "poetic", c.poetic), element("p", "standard", c.standard), element("p", "standard", c.hex.toUpperCase()));
        const remove = element("button", "", "×");
        remove.setAttribute("aria-label", `Remove ${c.poetic}`);
        remove.addEventListener("click", () => this.flip(c));
        row.replaceChildren(swatch, names, remove);
        return row;
      }),
    );
  }

  private async copy() {
    const text = this.colors.map((c) => `${c.poetic} (${c.standard}) ${c.hex.toUpperCase()}`).join("\n");
    const done = await navigator.clipboard.writeText(text).then(() => true, () => false);
    $("saved-copy").textContent = done ? "Copied" : "Couldn't copy";
    setTimeout(() => ($("saved-copy").textContent = "Copy list"), 1800);
  }
}

function element(tag: string, className = "", text = "") {
  return Object.assign(document.createElement(tag), { className, textContent: text });
}

function load(): NamedColor[] {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    if (!Array.isArray(saved)) return [];
    return saved.filter((c) => /^#[0-9a-f]{6}$/.test(c?.hex) && typeof c.poetic === "string" && typeof c.standard === "string");
  } catch {
    return [];
  }
}
