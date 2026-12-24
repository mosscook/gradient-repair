import { colornames } from "color-name-list";
import { type Seen, hexToLab, seenDifference, toSeen } from "../shared/color";
import standard from "./iscc-nbs.json";

export interface NamedColor {
  hex: string;
  /** The closest of about 32,000 names collected by the color-names project. */
  poetic: string;
  /** The closest of the 267 names in the ISCC-NBS standard. */
  standard: string;
}

/** Names that don't suit a game children play. */
const UNSUITABLE =
  /\b(vodka|whisk(e)?y|rum|gin|tequila|beer|absinthe|opium|weed|vape|cigar(ette)?|nud(e|ity)|naked|nipple|breast|chest(y)?|boot(y|ie)|lingerie|kinky|fetish|naughty|lust(y)?|slut|sexy?|succubus|incub(i|us)|satan|devil|demon|hell|killing|murder|dead(ly)?|death|gore|gory|blood(y|ed|thirsty)?|poison(ing)?|toxic|bastard|snot|barf|dirty|flesh|hooker|drunk|virgin)(s|’s)?\b/i;

const look = (list: ReadonlyArray<{ name: string; hex: string }>) => list.map(({ name, hex }) => ({ name, seen: toSeen(hexToLab(hex)) }));
const POETIC = look(colornames.filter(({ name }) => !UNSUITABLE.test(name)));
const STANDARD = look(standard);

/** The closest name is never further off than this, in either list. The tests check it. */
const LIGHTNESS_APART = 25;

function closest(list: typeof POETIC, to: Seen): string {
  let best = "";
  let least = Infinity;
  for (const { name, seen } of list) {
    // How light a color is takes no time to compare, and rules out most of the long list.
    if (Math.abs(seen[0] - to[0]) > LIGHTNESS_APART) continue;
    const d = seenDifference(seen, to);
    if (d < least) [best, least] = [name, d];
  }
  return best;
}

export function nameOf(hex: string): NamedColor {
  const seen = toSeen(hexToLab(hex));
  return { hex, poetic: closest(POETIC, seen), standard: closest(STANDARD, seen) };
}
