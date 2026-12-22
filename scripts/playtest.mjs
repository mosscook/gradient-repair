// Four pretend iPads join one game and finish levels together, using the real page and the real server.
// Start "npm run dev" first, then run: node scripts/playtest.mjs [levels]
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";

const url = process.env.URL ?? "http://localhost:8787";
const levels = Number(process.argv[2] ?? 1);
const shots = "shots";
mkdirSync(shots, { recursive: true });

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const problems = [];
const pads = [];

async function openPad(path) {
  const context = await browser.newContext({ viewport: { width: 1180, height: 820 }, deviceScaleFactor: 1, hasTouch: true });
  const page = await context.newPage();
  page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && problems.push(`console: ${m.text()}`));
  await page.goto(url + path);
  await page.waitForFunction(() => window.playtest);
  // Step the game on a timer and draw only the frames that get looked at.
  await page.evaluate(() => {
    const { stage, advance } = window.playtest;
    stage.renderer.setAnimationLoop(null);
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      advance(Math.min(0.05, (now - last) / 1000));
      last = now;
    }, 12);
  });
  pads.push(page);
  return page;
}

async function shoot(page, name) {
  await page.evaluate(() => window.playtest.stage.render());
  await page.screenshot({ path: `${shots}/${name}.png` });
}

const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) problems.push(what);
};
const state = (page) =>
  page.evaluate(() => {
    const m = window.playtest.match();
    return { level: m.level.index, won: m.won, cells: [...m.board.tileOf], players: [...m.players].map(([slot, p]) => ({ slot, held: p.held, x: p.now.x, y: p.now.y })), style: m.style };
  });

// Joining
const first = await openPad("/");
await first.waitForTimeout(400);
await shoot(first, "1-home");
await first.tap("#start");
await first.waitForSelector('[data-screen="choose"]');
await first.waitForTimeout(300);
await shoot(first, "2-choose");
const code = await first.locator("#choose .code").textContent();
await first.tap('[data-crystal="tetrahedron"]');
await first.waitForSelector('[data-screen="play"]');
for (const crystal of ["dodecahedron", "octahedron", "triacontahedron"]) {
  const page = await openPad(`/${code}`);
  await page.waitForSelector('[data-screen="choose"]');
  if (crystal === "octahedron") {
    check(await page.locator('[data-crystal="tetrahedron"]').isDisabled(), "a taken crystal can't be chosen");
    await page.waitForTimeout(200);
    await shoot(page, "3-choose-taken");
  }
  await page.tap(`[data-crystal="${crystal}"]`);
  await page.waitForSelector('[data-screen="play"]');
}
check((await state(first)).players.length === 4, "four iPads are in the game");
await first.waitForTimeout(700);
await shoot(first, "4-level-1");

// Joystick, with a real touch
const cdp = await first.context().newCDPSession(first);
const touch = (type, x, y) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
const before = (await state(first)).players.find((p) => p.slot === 0);
await touch("touchStart", 220, 600);
await touch("touchMove", 280, 560);
await first.waitForTimeout(420);
await shoot(first, "5-running");
await touch("touchEnd");
const letGo = (await state(first)).players.find((p) => p.slot === 0);
await first.waitForTimeout(700);
const after = (await state(first)).players.find((p) => p.slot === 0);
check(letGo.x - before.x > 0.5 && letGo.y < before.y, "the joystick moves the crystal the right way");
check(Math.hypot(after.x - letGo.x, after.y - letGo.y) > 0.25, "the crystal keeps sliding after letting go");
const seen = (await state(pads[1])).players.find((p) => p.slot === 0);
check(Math.hypot(after.x - seen.x, after.y - seen.y) < 0.05, "the other iPads see it stop in the same place");

// The pick up button, with a real touch
await first.evaluate(() => {
  const m = window.playtest.match();
  const cell = m.board.tileOf.findIndex((_, c) => !m.level.anchors.has(c));
  Object.assign(m.me.source.body, { x: cell % m.level.cols, y: Math.floor(cell / m.level.cols), vx: 0, vy: 0 });
});
await first.waitForTimeout(100);
await first.tap("#action");
await first.waitForTimeout(700);
const holding = (await state(pads[2])).players.find((p) => p.slot === 0);
check(holding.held !== null, "tapping the button picks up a tile, and friends see it");
check((await first.textContent("#action")) === "Put back", "the button offers to put it back");
await shoot(first, "6-carrying");

// Switching everyone to droppers from the menu, in the middle of a carry
await first.tap("#menu-open");
await first.tap('#menu [data-style="droppers"]');
await first.tap("#menu-close");
await first.waitForTimeout(300);
const switched = await Promise.all(pads.map(state));
check(switched.every((s) => s.style === "droppers"), "switching to droppers changes all four iPads");
check(switched.every((s) => s.players.find((p) => p.slot === 0).held?.tile === holding.held.tile), "the carried tile survives the switch");
await shoot(first, "6-carrying-dropper");
await first.tap("#action");
await first.waitForTimeout(400);
check((await state(pads[2])).players.every((p) => p.held === null), "tapping again puts it back");

// Everyone plays. Each robot finds a tile that is out of place, runs to it and carries it home.
for (const page of pads) {
  await page.evaluate(() => {
    const colorGap = (l, a, b) => Math.hypot(...[0, 1, 2].map((k) => l.colors[a][k] - l.colors[b][k]));
    let goal = null;
    let next = 0;
    let stuck = 0;
    let restUntil = 0;
    const m0 = window.playtest.match();
    m0.controls.read = () => {
      const m = window.playtest.match();
      const me = m.me;
      if (!me || m.won) return { x: 0, y: 0 };
      const cells = m.board.tileOf;
      const { cols, anchors } = m.level;
      const right = (t, c) => t >= 0 && (t === c || colorGap(m.level, t, c) < 0.011);
      // Two robots can each hold the tile the other one needs. Whoever gives up steps aside for a moment.
      if (performance.now() < restUntil) return me.now.y < m.level.rows - 0.7 ? { x: 0, y: 0.6 } : { x: 0, y: 0 };
      if (goal !== null && ((me.held && (cells[goal] < 0 || right(cells[goal], goal))) || (!me.held && (cells[goal] < 0 || right(cells[goal], goal))) || stuck > 500)) goal = null;
      if (goal === null) {
        stuck = 0;
        const all = cells.map((_, c) => c).filter((c) => !anchors.has(c) && cells[c] >= 0 && !right(cells[c], c));
        const fits = me.held ? all.filter((c) => right(me.held.tile, c)) : all.filter((from) => all.some((to) => to !== from && right(cells[from], to)));
        goal = fits.length ? fits[Math.floor(Math.random() * fits.length)] : me.held ? me.held.home : null;
        if (goal === null) return { x: 0, y: 0 };
      }
      stuck++;
      const dx = (goal % cols) - me.now.x;
      const dy = Math.floor(goal / cols) - me.now.y;
      const d = Math.hypot(dx, dy);
      if (d < 0.35 && performance.now() > next) {
        next = performance.now() + 250;
        if (me.held?.home === goal) restUntil = performance.now() + 300 + Math.random() * 1800;
        m.act();
        goal = null;
      }
      const speed = Math.hypot(me.now.vx, me.now.vy);
      const want = Math.min(1, d * 0.75);
      return d < 0.2 || speed > 2 + d * 3 ? { x: 0, y: 0 } : { x: (dx / d) * want, y: (dy / d) * want };
    };
  });
}
await first.waitForTimeout(1500);
await shoot(pads[1], "7-everyone");
for (let n = 0; n < levels; n++) {
  const start = Date.now();
  const done = await first
    .waitForFunction((n) => window.playtest.match().level.index === n && window.playtest.match().won, n, { timeout: 25000 + n * 8000 })
    .catch(() => null);
  if (!done) {
    await shoot(first, "stuck");
    console.log(JSON.stringify(await Promise.all(pads.map(state))));
    throw new Error(`Level ${n + 1} was not finished in time`);
  }
  check(true, `level ${n + 1} finished in ${((Date.now() - start) / 1000).toFixed(1)}s`);
  await first.waitForTimeout(900);
  await shoot(first, `8-win-${n + 1}`);
  await Promise.all(pads.map((p) => p.waitForFunction((n) => window.playtest.match().level.index === n + 1, n, { timeout: 9000 })));
  const boards = await Promise.all(pads.map(state));
  check(boards.every((b) => b.level === n + 1), `level ${n + 2} starts on all four iPads`);
  await first.waitForTimeout(1800);
  await shoot(first, `9-level-${n + 2}`);
}

// Losing an iPad in the middle of a carry
const gone = pads[3];
await gone.waitForFunction(() => window.playtest.match().me?.held, null, { timeout: 15000 });
await gone.context().close();
await first.waitForTimeout(800);
check((await state(first)).players.length === 3, "a closed iPad leaves the game");
await Promise.all(pads.slice(0, 3).map((p) => p.evaluate(() => (window.playtest.match().controls.read = () => ({ x: 0, y: 0 })))));
await first.waitForTimeout(900);
const boards = await Promise.all(pads.slice(0, 3).map(state));
check(new Set(boards.map((b) => b.cells.join())).size === 1, "the remaining iPads agree on every tile");
const out = boards[0].cells.filter((t) => t < 0).length;
check(out === boards[0].players.filter((p) => p.held).length, "the lost iPad's tile went home");

// Reload keeps the seat
await first.reload();
await first.waitForSelector('[data-screen="choose"]');
check(true, "a reloaded iPad comes back to the crystal picker");

await browser.close();
if (problems.length) {
  console.log(`\n${problems.length} problem(s):\n${[...new Set(problems)].join("\n")}`);
  process.exit(1);
}
console.log("\nAll good");
