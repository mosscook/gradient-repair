// Finds the closest name for every tile color, in two lists, and writes src/client/names.json.
// No two colors get the same name from the longer list.
// Run it after changing a level: node scripts/names.mjs
//
// - ISCC-NBS, 267 plain names published by the US National Bureau of Standards. Public domain.
// - color-name-list by David Aerne and contributors, about 32,000 names. MIT license.
import { writeFileSync } from "node:fs";
import { colornames } from "color-name-list";
import lists from "color-name-lists";
import { runnerImport } from "vite";

const { module: levels } = await runnerImport("./src/shared/levels.ts");
const { module: color } = await runnerImport("./src/shared/color.ts");

const see = (list) => list.map(({ name, hex }) => ({ name, seen: color.toSeen(color.hexToLab(hex)) }));
const standard = see(lists.lists.nbsIscc);
// Children play this too.
const poetic = see(colornames.filter(({ name }) => !/\b(vodka|nude|lusty|chesty|booty|bloodthirsty)\b/i.test(name)));
const byDistance = (list, seen) => list.map(({ name, seen: s }) => ({ name, d: color.seenDifference(seen, s) })).sort((a, b) => a.d - b.d);

const names = {};
const taken = new Set();
let furthest = [0, 0];
// The levels after the authored ones reuse the same colors, flipped in eight ways.
for (let i = 0; i < levels.AUTHORED_LEVELS + 8; i++) {
  for (const lab of levels.getLevel(i).colors) {
    const hex = color.labToHex(lab);
    if (names[hex]) continue;
    const seen = color.toSeen(color.hexToLab(hex));
    const [a, b] = [byDistance(poetic, seen).find(({ name }) => !taken.has(name)), byDistance(standard, seen)[0]];
    names[hex] = [a.name, b.name];
    taken.add(a.name);
    furthest = [Math.max(furthest[0], a.d), Math.max(furthest[1], b.d)];
  }
}

const lines = Object.keys(names).sort().map((hex) => `  ${JSON.stringify(hex)}: ${JSON.stringify(names[hex])}`);
writeFileSync("src/client/names.json", `{\n${lines.join(",\n")}\n}\n`);
console.log(`${lines.length} colors named. The furthest names are ${furthest.map((d) => d.toFixed(1)).join(" and ")} away.`);
