/** Colors are blended in OKLab so equal steps on the board look like equal steps to the eye. */
export type Lab = [L: number, a: number, b: number];
/** Linear-light sRGB, each channel 0..1. */
export type Rgb = [r: number, g: number, b: number];

const toLinear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);

export function hexToLab(hex: string): Lab {
  const n = parseInt(hex.replace("#", ""), 16);
  const r = toLinear(((n >> 16) & 255) / 255);
  const g = toLinear(((n >> 8) & 255) / 255);
  const b = toLinear((n & 255) / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function labToRgbRaw([L, a, b]: Lab): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

const inGamut = (c: Rgb) => c.every((v) => v >= -0.0005 && v <= 1.0005);

/** Pulls a color toward gray just far enough that a normal screen can show it. */
export function fitGamut(lab: Lab): Lab {
  const L = Math.min(0.99, Math.max(0.02, lab[0]));
  if (inGamut(labToRgbRaw([L, lab[1], lab[2]]))) return [L, lab[1], lab[2]];
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 18; i++) {
    const k = (lo + hi) / 2;
    if (inGamut(labToRgbRaw([L, lab[1] * k, lab[2] * k]))) lo = k;
    else hi = k;
  }
  return [L, lab[1] * lo, lab[2] * lo];
}

export function labToRgb(lab: Lab): Rgb {
  return labToRgbRaw(lab).map((v) => Math.min(1, Math.max(0, v))) as Rgb;
}

/** A blended color in CIELAB, which is what the difference formula below works in. */
export type Seen = [L: number, a: number, b: number];

export function toSeen(lab: Lab): Seen {
  const [r, g, b] = labToRgb(lab);
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 / 116) * t + 16 / 116);
  const x = f((0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047);
  const y = f(0.2126729 * r + 0.7151522 * g + 0.072175 * b);
  const z = f((0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

/**
 * How different two colors look to a person (CIEDE2000). Around 2 can only be seen
 * with the two side by side, and 10 is obvious at a glance.
 */
export function seenDifference([L1, a1, b1]: Seen, [L2, a2, b2]: Seen): number {
  const rad = Math.PI / 180;
  const meanC7 = ((Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2) ** 7;
  const g = 1.5 - 0.5 * Math.sqrt(meanC7 / (meanC7 + 25 ** 7));
  const c1 = Math.hypot(a1 * g, b1);
  const c2 = Math.hypot(a2 * g, b2);
  const hue = (a: number, b: number) => (a === 0 && b === 0 ? 0 : (Math.atan2(b, a) / rad + 360) % 360);
  const h1 = hue(a1 * g, b1);
  const h2 = hue(a2 * g, b2);
  const gray = c1 * c2 === 0;
  let dh = gray ? 0 : h2 - h1;
  if (dh > 180) dh -= 360;
  if (dh < -180) dh += 360;
  let h = h1 + h2;
  if (!gray) {
    if (Math.abs(h1 - h2) > 180) h += h < 360 ? 360 : -360;
    h /= 2;
  }
  const L = (L1 + L2) / 2;
  const c = (c1 + c2) / 2;
  const t =
    1 - 0.17 * Math.cos((h - 30) * rad) + 0.24 * Math.cos(2 * h * rad) + 0.32 * Math.cos((3 * h + 6) * rad) - 0.2 * Math.cos((4 * h - 63) * rad);
  const dL = (L2 - L1) / (1 + (0.015 * (L - 50) ** 2) / Math.sqrt(20 + (L - 50) ** 2));
  const dC = (c2 - c1) / (1 + 0.045 * c);
  const dH = (2 * Math.sqrt(c1 * c2) * Math.sin((dh / 2) * rad)) / (1 + 0.015 * c * t);
  const twist = -2 * Math.sqrt(c ** 7 / (c ** 7 + 25 ** 7)) * Math.sin(60 * rad * Math.exp(-(((h - 275) / 25) ** 2)));
  return Math.sqrt(dL * dL + dC * dC + dH * dH + twist * dC * dH);
}

export function labToHex(lab: Lab): string {
  const byte = (v: number) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
  return `#${labToRgb(lab).map((v) => byte(v).toString(16).padStart(2, "0")).join("")}`;
}
