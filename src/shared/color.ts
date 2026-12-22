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

export const labDistance = (p: Lab, q: Lab) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
