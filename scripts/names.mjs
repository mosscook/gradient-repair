// Writes the 267 ISCC-NBS color names to src/client/iscc-nbs.json: node scripts/names.mjs
// The package they come from holds many other lists too, which the page has no use for.
import { writeFileSync } from "node:fs";
import lists from "color-name-lists";

const lines = lists.lists.nbsIscc.map(({ name, hex }) => `  ${JSON.stringify({ name, hex })}`);
writeFileSync("src/client/iscc-nbs.json", `[\n${lines.join(",\n")}\n]\n`);
