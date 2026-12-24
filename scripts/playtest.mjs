// Four pretend iPads join one game, try every gesture with real touches, and finish levels together,
// using the real page and the real server.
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
  await step(page);
  pads.push(page);
  return page;
}

/** Steps the game on a timer and draws only the frames that get looked at. */
async function step(page) {
  await page.waitForFunction(() => window.playtest);
  await page.evaluate(() => {
    window.playtest.stop();
    let last = performance.now();
    setInterval(() => {
      const now = performance.now();
      window.playtest.advance(Math.min(0.05, (now - last) / 1000));
      last = now;
    }, 12);
  });
}

async function shoot(page, name) {
  await page.evaluate(() => window.playtest.draw());
  await page.screenshot({ path: `${shots}/${name}.png` });
}

const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) problems.push(what);
};
const state = (page) =>
  page.evaluate(() => {
    const { view, match } = window.playtest;
    const m = match();
    return {
      level: m.level.index,
      won: m.won,
      cells: [...m.cells],
      zoom: view.zoom,
      me: m.slot,
      players: [...m.players].map(([slot, p]) => ({ slot, held: p.held, x: p.now.x, y: p.now.y })),
    };
  });
const player = async (page, slot) => (await state(page)).players.find((p) => p.slot === slot);
const far = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Joining
const first = await openPad("/");
await first.waitForTimeout(900);
await shoot(first, "1-home");
await first.tap("#start");
await first.waitForSelector('[data-screen="play"]');
const code = await first.locator("#menu-open .code").textContent();
for (let i = 0; i < 3; i++) await (await openPad(`/${code}`)).waitForSelector('[data-screen="play"]');
await first.waitForFunction(() => window.playtest.match().players.size === 4);
check(true, "one tap starts a game, and three links join it");
const fifth = await openPad(`/${code}`);
await fifth.waitForFunction(() => document.getElementById("toast").textContent.includes("already playing"));
check((await fifth.getAttribute("body", "data-screen")) === "home", "a fifth iPad is told that the game is full");
await pads.pop().context().close();
await first.waitForTimeout(1800);
await shoot(first, "2-level-1");

// Real touches
const cdp = await first.context().newCDPSession(first);
const touch = (type, ...points) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
const screen = async (cell) => {
  const p = await first.evaluate((c) => {
    const { view, match } = window.playtest;
    const { cols } = match().level;
    return view.toScreen(c % cols, Math.floor(c / cols));
  }, cell);
  return [p.x, p.y];
};
const tap = async (...at) => {
  await touch("touchStart", at);
  await first.waitForTimeout(40);
  await touch("touchEnd");
};
const slide = async (from, to, steps = 10) => {
  for (let i = 1; i <= steps; i++) {
    await touch("touchMove", ...from.map(([x, y], k) => [x + ((to[k][0] - x) * i) / steps, y + ((to[k][1] - y) * i) / steps]));
    await first.waitForTimeout(16);
  }
};
// Three loose tiles of one zone near the middle of level 1, its first fixed corner, and a tile of the zone next to it.
const [corner, a, b, c, stray] = [[4, 4], [5, 4], [4, 6], [6, 6], [9, 5]].map(([x, y]) => y * 16 + x);
const centered = (p) => Math.abs(p.x - Math.round(p.x)) < 0.03 && Math.abs(p.y - Math.round(p.y)) < 0.03;
const start = (await state(first)).cells;

await tap(...(await screen(a)));
await first.waitForTimeout(260);
await shoot(first, "3-absorbing");
await first.waitForTimeout(500);
check((await player(pads[2], 0)).held?.tile === start[a], "tapping a tile picks it up, and friends see it");
await shoot(first, "4-holding");
const card = async () => ((await first.locator("#name.on").count()) ? (await first.locator("#name .names").innerText()).split("\n").filter(Boolean) : []);
await first.waitForSelector("#name.on");
const held = await card();
check(held.length === 2, `holding a tile shows both names: ${held.join(" / ")}`);
await first.tap("#save");
check((await first.textContent("#save")) === "Saved", "one tap saves the color");
await tap(...(await screen(stray)));
await first.waitForTimeout(700);
const visiting = await player(first, 0);
check(visiting.held !== null && Math.round(visiting.x) === 9 && (await first.textContent("#toast")).includes("outlined square"), "a tile can visit another zone, but it can't be put down there");
await tap(...(await screen(b)));
await first.waitForTimeout(380);
await shoot(first, "5-swapping");
await first.waitForTimeout(900);
check((await card()).length === 0, "the names go away with the tile");
let now = await state(pads[1]);
check(now.cells[b] === start[a] && now.cells[a] === start[b] && !now.players.some((p) => p.held), "tapping another tile swaps the two");
await tap(...(await screen(b)));
await tap(...(await screen(b)));
await first.waitForTimeout(500);
now = await state(first);
check(now.cells[b] === start[a] && !now.players.some((p) => p.held), "two quick taps on one tile pick it up and put it back");

await tap(...(await screen(corner)));
await first.waitForTimeout(400);
check((await card()).length === 2 && (await player(first, 0)).held === null, "tapping a fixed tile shows its names without picking it up");
await first.tap("#save");
await first.tap("#saved-open");
await first.waitForTimeout(700);
await shoot(first, "5-saved-colors");
check((await first.locator("#saved-list li").count()) === 2 && (await first.locator("#saved-list").innerText()).includes(held[0]), "the side panel lists the saved colors");
await first.context().grantPermissions(["clipboard-read", "clipboard-write"]);
await first.tap("#saved-copy");
await first.waitForFunction(() => document.getElementById("saved-copy").textContent === "Copied");
check((await first.evaluate(() => navigator.clipboard.readText())).includes(`${held[0]} (${held[1]}) #`), "the list can be copied as text");
await first.locator("#saved-list li button").first().tap();
check((await first.locator("#saved-list li").count()) === 1, "a color can be taken off the list");
await first.tap("#saved-close");
await first.waitForTimeout(700);

const swiped = await player(first, 0);
await touch("touchStart", [500, 600]);
await slide([[500, 600]], [[650, 500]]);
await touch("touchEnd");
await first.waitForTimeout(700);
const landed = await player(first, 0);
check(landed.x - swiped.x > 0.6 && landed.y < swiped.y - 0.3 && landed.held === null, "dragging anywhere on the board moves the lens and picks up nothing");
check(centered(landed), "the lens comes to rest in the middle of a tile");

const spot = await screen(c);
const beforeHold = (await state(first)).cells;
await touch("touchStart", spot);
await first.waitForTimeout(900);
await slide([spot], [[spot[0] - 170, spot[1] - 60]], 16);
await first.waitForTimeout(300);
await shoot(first, "6-comparing");
const comparing = await player(first, 0);
const finger = await first.evaluate(([x, y]) => window.playtest.view.toBoard(x, y), [spot[0] - 170, spot[1] - 60]);
check(comparing.held?.tile === beforeHold[c], "resting a finger on a tile picks it up");
check(Math.abs(comparing.x - finger.x) < 0.6 && finger.y - comparing.y > 0.2 && centered(comparing), "the tile then floats just above the finger, over the middle of a tile");
await touch("touchEnd");
await first.waitForTimeout(400);
check((await player(first, 0)).held !== null, "letting go keeps the tile in the gel");

await touch("touchStart", [500, 400], [700, 400]);
await slide([[500, 400], [700, 400]], [[380, 400], [820, 400]]);
await touch("touchEnd");
await first.waitForTimeout(200);
now = await state(first);
check(now.zoom > 1.6 && now.players.find((p) => p.slot === 0).held !== null, "pinching zooms in and doesn't drop the tile");
await shoot(first, "7-zoomed");
await first.waitForTimeout(700);
await tap(...(await screen(c)));
await first.waitForTimeout(900);
check((await player(first, 0)).held === null, "while zoomed in, tapping the empty spot puts the tile back");
await touch("touchStart", [300, 400], [900, 400]);
await slide([[300, 400], [900, 400]], [[540, 400], [660, 400]]);
await touch("touchEnd");
await first.waitForTimeout(200);
check((await state(first)).zoom === 1, "pinching in shows the whole board again");

const box = await first.locator("#stick").boundingBox();
const middle = [box.x + box.width / 2, box.y + box.height / 2];
const before = await player(first, 0);
await touch("touchStart", middle);
await touch("touchMove", [middle[0] - 50, middle[1] - 20]);
await first.waitForTimeout(350);
const pushed = await player(first, 0);
check(pushed.x < before.x - 0.3, "the joystick moves the lens");
await touch("touchStart", [middle[0] - 50, middle[1] - 20], await screen(a));
await first.waitForTimeout(40);
await touch("touchEnd");
await first.waitForTimeout(900);
check((await player(first, 0)).held?.home === a && (await state(first)).zoom === 1, "a tap works while the other thumb is on the joystick");
const [mine, theirs] = [await player(first, 0), await player(pads[1], 0)];
check(far(mine, theirs) < 0.05, "the other iPads see the lens in the same place");
await tap(...(await screen(a)));
await first.waitForTimeout(500);

// Everyone plays. Each robot finds a tile that is out of place and takes it home by tapping.
// After level 1 they skip the tapping and the flying, because big boards hold up to a thousand tiles.
for (const page of pads) {
  await page.evaluate((levels) => {
    const { view, match } = window.playtest;
    let restUntil = 0;
    let carriedSince = 0;
    const tapCell = (m, c) => {
      const p = view.toScreen(c % m.level.cols, Math.floor(c / m.level.cols));
      m.tap(p.x, p.y);
    };
    window.robot = setInterval(() => {
      const m = match();
      const now = performance.now();
      if (!m?.me || m.won || m.unanswered || now < restUntil) return;
      const { anchors, index } = m.level;
      const { held } = m.me;
      const wrong = m.cells.map((_, c) => c).filter((c) => !anchors.has(c) && m.cells[c] >= 0 && m.cells[c] !== c);
      if (index > 0 && index < levels) {
        if (held) {
          // Another robot was holding the tile that sat in the right place.
          m.send({ t: "drop", cell: held.home });
          m.unanswered++;
          return;
        }
        const to = wrong.find((c) => c % 4 === m.mySlot && m.cells.includes(c)) ?? wrong.find((c) => m.cells.includes(c));
        if (to === undefined) return;
        m.send({ t: "pick", cell: m.cells.indexOf(to) });
        m.send({ t: "drop", cell: to });
        m.unanswered += 2;
        return;
      }
      restUntil = now + 120 + Math.random() * 120;
      if (!held) {
        const from = wrong[Math.floor(Math.random() * wrong.length)];
        if (from !== undefined) tapCell(m, from);
        carriedSince = now;
      } else if (held.tile === held.home || wrong.includes(held.tile)) tapCell(m, held.tile);
      else if (now - carriedSince > 1500) {
        // Two robots can each hold the tile the other one needs. Whoever gives up waits for a moment.
        tapCell(m, held.home);
        restUntil = now + 300 + Math.random() * 1800;
      }
    }, 25);
  }, levels);
}
await first.waitForTimeout(1300);
await shoot(pads[1], "8-everyone");
const finished = await first.waitForFunction(() => [...window.playtest.match().done].find((zone) => zone > 3) ?? null, null, { timeout: 60000 });
const zone = await finished.jsonValue();
await pads[2].evaluate(() => clearInterval(window.robot));
await pads[2].waitForTimeout(1200);
const locked = await pads[2].evaluate((zone) => {
  const { view, match } = window.playtest;
  const m = match();
  if (m.me.held) m.tap(...Object.values(view.toScreen(m.me.held.home % 16, Math.floor(m.me.held.home / 16))));
  const cell = Math.floor(zone / 4) * 64 + 16 + (zone % 4) * 4 + 1;
  return new Promise((done) =>
    setTimeout(() => {
      const p = view.toScreen(cell % 16, Math.floor(cell / 16));
      m.tap(p.x, p.y);
      setTimeout(() => done(m.me.held === null && m.lookingAt === cell), 600);
    }, 600),
  );
}, zone);
check(locked, "a finished zone is locked, and still shows the names of its colors");
await shoot(pads[2], "8-finished-zone");
for (let n = 0; n < levels; n++) {
  const began = Date.now();
  const done = await first
    .waitForFunction((n) => window.playtest.match().level.index === n && window.playtest.match().won, n, { timeout: 90000 })
    .catch(() => null);
  if (!done) {
    await shoot(first, "stuck");
    console.log(JSON.stringify(await Promise.all(pads.map(state))));
    throw new Error(`Level ${n + 1} was not finished in time`);
  }
  check(true, `level ${n + 1} finished in ${((Date.now() - began) / 1000).toFixed(1)}s`);
  await first.waitForTimeout(2600);
  await shoot(first, `9-win-${n + 1}`);
  await Promise.all(pads.map((p) => p.waitForFunction((n) => window.playtest.match().level.index === n + 1, n, { timeout: 9000 })));
  check(true, `level ${n + 2} starts on all four iPads`);
  await first.waitForTimeout(500);
  await shoot(first, `9-level-${n + 2}`);
}

// Losing an iPad in the middle of a carry
const gone = pads[3];
await gone.waitForFunction(() => window.playtest.match().me?.held, null, { timeout: 15000 });
await gone.context().close();
await Promise.all(pads.slice(0, 3).map((p) => p.evaluate(() => clearInterval(window.robot))));
await first.waitForTimeout(1200);
const boards = await Promise.all(pads.slice(0, 3).map(state));
check(boards[0].players.length === 3, "a closed iPad leaves the game");
check(new Set(boards.map((s) => s.cells.join())).size === 1, "the remaining iPads agree on every tile");
check(boards[0].cells.filter((t) => t < 0).length === boards[0].players.filter((p) => p.held).length, "the lost iPad's tile went home");

// Reloading keeps the seat
await first.reload();
await first.waitForSelector('[data-screen="play"]');
await step(first);
await first.waitForTimeout(300);
const back = await state(first);
check(back.players.length === 3 && back.cells.filter((t) => t >= 0).length >= back.cells.length - 3, "a reloaded iPad goes straight back into its game");
check((await first.locator("#saved-list").textContent()).includes(held[0]), "saved colors are still there after a reload");
await first.tap("#menu-open");
await first.waitForTimeout(450);
await shoot(first, "10-menu");

await browser.close();
if (problems.length) {
  console.log(`\n${problems.length} problem(s):\n${[...new Set(problems)].join("\n")}`);
  process.exit(1);
}
console.log("\nAll good");
