// Makes the color meshes behind the levels and writes them to src/shared/meshes.json.
// Run it after changing the list of levels below: node scripts/meshes.mjs
// or, to leave the other levels as they are: node scripts/meshes.mjs 3 12
//
// A pattern suggests a color for every corner of every zone. The tuner then nudges those colors
// until, inside each zone, any two tiles can be told apart, while the step from any tile to the
// next stays gentle and the colors stay vivid.
import { readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { runnerImport } from "vite";

const f3 = [[0.2, 0.25, 20], [0.85, 0.4, 150], [0.4, 0.9, 270]];
const f5 = [[0, 0.1, 330], [0.9, 0, 80], [0.15, 1, 190], [1, 0.8, 270], [0.5, 0.5, 20]];
const LEVELS = [
  { size: 16, zone: 4, pattern: "sweep", hue: 20, turn: 11, legs: 0.5 },
  { size: 16, zone: 4, pattern: "rose", hue: 200, petals: 1 },
  { size: 16, zone: 4, pattern: "blooms", at: f3, reach: 1.7 },
  { size: 20, zone: 5, pattern: "sweep", hue: 250, turn: 9, slant: 5, legs: 0.5 },
  { size: 20, zone: 4, pattern: "vortex", hue: 0, turn: 4, petals: 1, arms: 2, twist: 8 },
  { size: 20, zone: 4, pattern: "rings", hue: 40, turn: 5, legs: 0.5 },
  { size: 24, zone: 6, pattern: "ribbons", hue: 300, turn: 9, legs: 1 },
  { size: 24, zone: 4, pattern: "blooms", at: f5, reach: 1.9, dark: true },
  { size: 24, zone: 4, pattern: "rose", hue: 60, petals: 2, spiral: 150 },
  { size: 28, zone: 7, pattern: "sweep", hue: 130, turn: 9, slant: -4, legs: 1 },
  { size: 28, zone: 4, pattern: "drift", hue: 100, turn: 7, seed: 1 },
  { size: 32, zone: 8, pattern: "ribbons", hue: 180, turn: 10, legs: 1 },
  { size: 32, zone: 4, pattern: "rings", hue: 220, turn: 5, legs: 0.5 },
  { size: 32, zone: 8, pattern: "sweep", hue: 0, turn: 10, slant: 3, legs: 1 },
  { size: 32, zone: 4, pattern: "drift", hue: 300, turn: 6, seed: 4 },
];

const DEG = Math.PI / 180;
const DARK = 0.44;
const LIGHT = 0.89;
const shade = (k) => DARK + (LIGHT - DARK) * k;
const zigzag = (x) => 1 - Math.abs((((x % 2) + 2) % 2) - 1);

/** Each returns [lightness, vividness, hue] in OKLCH for the corner in column i and row j of n. */
const PATTERNS = {
  /** Hue runs across while the light rises and falls. */
  sweep: (i, j, n, o) => [shade(zigzag(j * o.legs)), 0.17, o.hue + o.turn * o.zone * i + (o.slant ?? 0) * o.zone * j],
  /** Upright bands of light with the hue swaying through them. */
  ribbons: (i, j, n, o) => [shade(zigzag(i * o.legs)), 0.17, o.hue + o.turn * o.zone * (j + 0.14 * n * Math.sin((i / n) * Math.PI * 2))],
  /** A color wheel around a pale center. */
  rose: (i, j, n, o) => {
    const { angle, r } = polar(i, j, n);
    const far = r / (n * Math.SQRT1_2);
    return [shade(1 - far), 0.06 + 0.13 * Math.min(1, far * 2), o.hue + o.petals * angle + (o.spiral ?? 0) * far];
  },
  /** Square rings of light. */
  rings: (i, j, n, o) => {
    const { angle } = polar(i, j, n);
    const r = Math.max(Math.abs(i - n / 2), Math.abs(j - n / 2));
    return [shade(zigzag(r * o.legs)), 0.03 + 0.14 * Math.min(1, r / 1.5), o.hue + angle + o.turn * o.zone * r];
  },
  /** Spiral arms. */
  vortex: (i, j, n, o) => {
    const { angle, r } = polar(i, j, n);
    return [shade(0.5 + 0.5 * Math.cos((angle * o.arms + r * o.zone * o.twist) * DEG)), 0.05 + 0.13 * Math.min(1, r / 1.5), o.hue + angle * o.petals + r * o.zone * o.turn];
  },
  /** Several glows, or several shadows, that melt into each other. */
  blooms: (i, j, n, o) => {
    let nearest = 9;
    let a = 0;
    let b = 0;
    for (const [x, y, hue] of o.at) {
      const d = Math.hypot(i / n - x, j / n - y);
      nearest = Math.min(nearest, d);
      a += Math.cos(hue * DEG) / (0.02 + d ** 3);
      b += Math.sin(hue * DEG) / (0.02 + d ** 3);
    }
    const k = Math.min(1, nearest * o.reach);
    return [shade(o.dark ? k : 1 - k), 0.17, Math.atan2(b, a) / DEG + nearest * 90];
  },
  /** Clouds of light over a slanted run of hues. */
  drift: (i, j, n, o) => {
    const cloud = Math.sin(i * 1.9 + j * 0.7 + o.seed) + Math.sin(j * 2.3 - i * 0.9 + o.seed * 2);
    return [shade(0.5 + cloud / 4), 0.17, o.hue + o.turn * o.zone * (i + 0.6 * j) + 40 * Math.sin(j * 1.3 + o.seed)];
  },
};
const polar = (i, j, n) => ({ angle: Math.atan2(j - n / 2, i - n / 2) / DEG, r: Math.hypot(i - n / 2, j - n / 2) });

/** The least difference between two tiles of a zone, and the largest step between neighbors, to aim for. */
const APART = 4.4;
const STEP = 8.4;
/** What is good enough. The level tests check the same two numbers. */
const GOOD_APART = 3.4;
const GOOD_STEP = 9.5;

function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

async function tune(o, seed) {
  const { module: color } = await runnerImport("./src/shared/color.ts");
  // levels.ts reads the file this script writes, so only its two helpers are used here.
  const { module: levels } = await runnerImport("./src/shared/levels.ts");
  const { seenDifference, toSeen } = color;
  const { size, zone } = o;
  const n = size / zone;
  const random = seeded(seed);
  const lines = levels.spread(n + 1, zone);
  const toLab = ([L, c, h]) => color.fitGamut([L, c * Math.cos(h * DEG), c * Math.sin(h * DEG)]);
  const corners = Array.from({ length: n + 1 }, (_, j) => Array.from({ length: n + 1 }, (_, i) => PATTERNS[o.pattern](i, j, n, o)));
  const wished = corners.map((r) => r.map((p) => toSeen(toLab(p))));
  const mesh = corners.map((r) => r.map(toLab));
  let cells = new Array(size * size);

  const inZone = Array.from({ length: n * n }, (_, z) =>
    Array.from({ length: zone * zone }, (_, k) => (Math.floor(z / n) * zone + Math.floor(k / zone)) * size + (z % n) * zone + (k % zone)),
  );
  const paint = (z, into) => {
    for (const c of inZone[z]) into[c] = toSeen(levels.blend(mesh, lines[c % size], lines[Math.floor(c / size)]));
  };
  let strict = 1;
  const cost = (z, seen) => {
    const ids = inZone[z];
    let sum = 0;
    let vivid = 0;
    for (let a = 0; a < ids.length; a++) {
      const p = seen[ids[a]];
      vivid += Math.hypot(p[1], p[2]);
      for (let b = a + 1; b < ids.length; b++) {
        const q = seen[ids[b]];
        // Colors this far apart in plain CIELAB never come out close in the slower, truer measure.
        if (Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) + Math.abs(p[2] - q[2]) > 38) continue;
        const d = seenDifference(p, q);
        if (d < APART) sum += 2 * strict * (APART - d) ** 2;
      }
      const c = ids[a];
      for (const next of [c % size < size - 1 ? c + 1 : -1, c + size < size * size ? c + size : -1]) {
        if (next < 0) continue;
        const d = seenDifference(p, seen[next]);
        if (d > STEP) sum += 1.5 * strict * (d - STEP) ** 2;
      }
    }
    return sum - (vivid / ids.length) * 0.1 * zone;
  };
  const strayed = (i, j) => 0.004 * seenDifference(toSeen(mesh[j][i]), wished[j][i]) ** 1.5;

  for (let z = 0; z < n * n; z++) paint(z, cells);
  let costs = inZone.map((_, z) => cost(z, cells));
  const rounds = zone > 6 ? 7000 : 260 * (n + 1) ** 2;
  for (let round = 0; round < rounds; round++) {
    const left = 1 - round / rounds;
    // The last stretch cares almost only about the two limits.
    if (round === Math.floor(rounds * 0.55)) {
      strict = 6;
      costs = inZone.map((_, z) => cost(z, cells));
    }
    const i = Math.floor(random() * (n + 1));
    const j = Math.floor(random() * (n + 1));
    const nudge = () => (random() + random() + random() - 1.5) * (0.15 + 0.85 * left);
    const [corner, lab, away] = [corners[j][i], mesh[j][i], strayed(i, j)];
    const limit = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
    corners[j][i] = [limit(corner[0] + 0.1 * nudge(), 0.36, 0.94), limit(corner[1] + 0.05 * nudge(), 0.02, 0.26), corner[2] + 34 * nudge()];
    mesh[j][i] = toLab(corners[j][i]);
    const touched = [];
    for (let y = Math.max(0, j - 2); y <= Math.min(n - 1, j + 1); y++) for (let x = Math.max(0, i - 2); x <= Math.min(n - 1, i + 1); x++) touched.push(y * n + x);
    const trial = cells.slice();
    for (const z of touched) paint(z, trial);
    const after = touched.map((z) => cost(z, trial));
    const worse = after.reduce((s, v) => s + v, 0) - touched.reduce((s, z) => s + costs[z], 0) + strayed(i, j) - away;
    if (worse < 0 || random() < Math.exp(-worse / (0.01 + 1.5 * left * left))) {
      touched.forEach((z, k) => (costs[z] = after[k]));
      cells = trial;
    } else {
      corners[j][i] = corner;
      mesh[j][i] = lab;
    }
  }

  let apart = Infinity;
  let step = 0;
  for (const ids of inZone) ids.forEach((a, k) => ids.slice(k + 1).forEach((b) => (apart = Math.min(apart, seenDifference(cells[a], cells[b])))));
  cells.forEach((p, c) => {
    if (c % size < size - 1) step = Math.max(step, seenDifference(p, cells[c + 1]));
    if (c + size < cells.length) step = Math.max(step, seenDifference(p, cells[c + size]));
  });
  const vivid = cells.reduce((s, p) => s + Math.hypot(p[1], p[2]), 0) / cells.length;
  const score = Math.min(apart - GOOD_APART, (GOOD_STEP - step) / 2);
  return { score, zone, mesh: mesh.map((r) => r.map(color.labToHex).join(" ")), report: `closest pair ${apart.toFixed(1)}, largest step ${step.toFixed(1)}, vividness ${vivid.toFixed(0)}` };
}

if (isMainThread) {
  const only = process.argv.slice(2).map((n) => Number(n) - 1);
  const done = only.length ? JSON.parse(readFileSync("src/shared/meshes.json", "utf8")) : [];
  const queue = only.length ? only : LEVELS.map((_, k) => k);
  const work = async () => {
    for (let k = queue.shift(); k !== undefined; k = queue.shift()) {
      done[k] = await new Promise((resolve, reject) => new Worker(new URL(import.meta.url), { workerData: k }).once("message", resolve).once("error", reject));
      console.log(`${String(k + 1).padStart(2)} ${LEVELS[k].size}x${LEVELS[k].size} ${LEVELS[k].pattern}: ${done[k].report}`);
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, work));
  writeFileSync("src/shared/meshes.json", `${JSON.stringify(done.map(({ zone, mesh }) => ({ zone, mesh })), null, 2)}\n`);
} else {
  // Some starts get stuck, so a few are tried and the best one is kept.
  let best = null;
  for (let seed = 1; seed <= 8 && !(best?.score >= 0); seed++) {
    const result = await tune(LEVELS[workerData], seed);
    if (!best || result.score > best.score) best = result;
  }
  parentPort.postMessage(best);
}
