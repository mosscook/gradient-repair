import qrcode from "qrcode-generator";
import { CODE_PATTERN, type ServerMessage, VERSION } from "../shared/protocol";
import { labToHex } from "../shared/color";
import { Backdrop } from "./backdrop";
import { Connection } from "./connection";
import { Gestures } from "./gestures";
import { Joystick } from "./joystick";
import { Match } from "./match";
import type { NamedColor } from "./names";
import { Palette } from "./palette";
import { Sound } from "./sound";
import { type Insets, View } from "./view";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const canvas = $<HTMLCanvasElement>("view");
const view = new View(canvas);
const sound = new Sound();
const joystick = new Joystick($("stick"), $("knob"), () => match?.actHere());

const palette = new Palette(() => {
  frame();
  showName();
});
let backdrop: Backdrop | null = new Backdrop(view);
let match: Match | null = null;
let connection: Connection | null = null;
let code = "";
/** Identifies this tab to the room, so that a reload or a lost connection gets its place back. */
const token = (() => {
  const saved = sessionStorage.getItem("token") ?? crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(36)).join("");
  sessionStorage.setItem("token", saved);
  return saved;
})();

// ---- Screens

type Screen = "home" | "play";

function insets(screen: Screen): Insets {
  const w = innerWidth;
  const h = innerHeight;
  const portrait = h > w;
  if (screen === "home") return { top: h * 0.2, bottom: Math.max(250, h * 0.38), left: 32, right: 32 };
  // In landscape the joystick sits beside the board, in portrait below it.
  return portrait ? { top: 76, bottom: 196, left: 14, right: 14 } : { top: 28, bottom: 28, left: 168, right: palette.open ? 468 : 168 };
}

function show(screen: Screen) {
  document.body.dataset.screen = screen;
  if (screen === "home") palette.toggle(false);
  joystick.enabled = screen === "play";
  joystick.release();
  gestures.reset();
  frame();
}

function frame() {
  const { cols, rows } = (match ?? backdrop)!.level;
  view.frame(cols, rows, insets(document.body.dataset.screen as Screen));
}

let toastTimer = 0;
function toast(text: string, ms = 3500) {
  clearTimeout(toastTimer);
  $("toast").textContent = text;
  $("toast").classList.add("on");
  if (ms) toastTimer = window.setTimeout(hideToast, ms);
}
const hideToast = () => $("toast").classList.remove("on");

// ---- Getting into a game

async function enter(next: string) {
  const res = await fetch(`/api/rooms/${next}`).catch(() => null);
  if (!res) return toast("Can't reach the game. Check the Wi-Fi.");
  const { exists } = (await res.json()) as { exists?: boolean };
  if (!exists) {
    history.replaceState(null, "", "/");
    return toast(`There is no game called ${next}`);
  }
  code = next;
  history.replaceState(null, "", `/${code}`);
  document.querySelectorAll(".code").forEach((el) => (el.textContent = code));
  drawQr();
  connection?.close();
  connection = new Connection(code, { up: () => {}, down: () => toast("Reconnecting", 0), message: receive });
}

$("start").addEventListener("click", async () => {
  sound.unlock();
  const res = await fetch("/api/rooms", { method: "POST" }).catch(() => null);
  if (!res?.ok) return toast("Can't start a game. Check the Wi-Fi.");
  await enter(((await res.json()) as { code: string }).code);
});

$<HTMLFormElement>("join").addEventListener("submit", (e) => {
  e.preventDefault();
  sound.unlock();
  const typed = $<HTMLInputElement>("code").value.trim().toUpperCase();
  if (!CODE_PATTERN.test(typed)) return toast("A game code has 4 letters");
  $("code").blur();
  void enter(typed);
});

function leave() {
  connection?.close();
  connection = null;
  code = "";
  history.replaceState(null, "", "/");
  match = null;
  backdrop ??= new Backdrop(view);
  hideToast();
  show("home");
}

// ---- Messages from the room

function receive(m: ServerMessage) {
  switch (m.t) {
    case "lobby":
      if (m.version !== VERSION && sessionStorage.getItem("reloadedFor") !== String(m.version)) {
        sessionStorage.setItem("reloadedFor", String(m.version));
        location.reload();
        return;
      }
      connection?.send({ t: "join", token });
      return;
    case "full":
      leave();
      toast("Four people are already playing");
      return;
    case "welcome": {
      hideToast();
      const again = match !== null;
      match = new Match(view, joystick, sound, (msg) => connection?.send(msg), m.slot, strayed, m.game, !match);
      void names();
      backdrop = null;
      show("play");
      levelChanged(!again);
      void keepAwake();
      return;
    }
    default:
      match?.receive(m);
      if (m.t === "game") levelChanged(true);
      if (m.t === "picked" && m.slot === match?.mySlot && hint === "tap") showHint("done");
  }
}

/** `fresh` means that the board starts over, and not that this iPad only came back to it. */
function levelChanged(fresh: boolean) {
  frame();
  const { x, y } = match!.me!.now;
  if (fresh) view.start(x, y);
  if (match!.level.index === 0 && !match!.won && hint !== "done") showHint("tap");
}

let shownProgress = "";
function showProgress({ level, progress: [done, all] }: Match) {
  const text = `Level ${level.index + 1} · ${done} of ${all}`;
  if (text !== shownProgress) $("level").textContent = shownProgress = text;
}

/** Players often look for a tile's place too far away, so the first few times say where it can be. */
let straysTold = 0;
function strayed() {
  if (straysTold++ < 3) toast("This tile belongs inside the outlined square", 4000);
}

/** Two quiet lines on the first level say how the game is played. */
let hint: "none" | "tap" | "done" = "none";
function showHint(next: "tap" | "done") {
  hint = next;
  if (next === "tap") toast("Tap a tile to pick it up. Tap another to swap.", 12000);
  else toast("Hold and drag to compare colors. Pinch to zoom.", 9000);
}

// ---- Fingers on the board

const gestures = new Gestures({
  tap: (x, y) => match?.tap(x, y),
  hold: (x, y) => match?.hold(x, y),
  drag: (dx, dy) => match?.drag(dx, dy),
  release: (vx, vy) => match?.release(vx, vy),
  pinch: (scale, x, y, dx, dy) => {
    if (match && !match.won) view.pinch(scale, x, y, dx, dy);
  },
});

canvas.addEventListener("pointerdown", (e) => {
  if (!match || e.button !== 0) return;
  canvas.setPointerCapture(e.pointerId);
  sound.unlock();
  gestures.down(e.pointerId, e.clientX, e.clientY);
});
canvas.addEventListener("pointermove", (e) => gestures.move(e.pointerId, e.clientX, e.clientY, e.timeStamp));
canvas.addEventListener("pointerup", (e) => gestures.up(e.pointerId, e.timeStamp));
canvas.addEventListener("pointercancel", (e) => gestures.up(e.pointerId, e.timeStamp, true));
addEventListener("blur", () => gestures.reset());
canvas.addEventListener(
  "wheel",
  (e) => {
    e.preventDefault();
    if (match && !match.won) view.pinch(Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.002)), e.clientX, e.clientY);
  },
  { passive: false },
);

// Safari would otherwise answer a long press with its magnifier, and a pinch by zooming the page.
for (const el of [canvas, $("stick")]) el.addEventListener("touchstart", (e) => e.preventDefault(), { passive: false });
for (const type of ["gesturestart", "gesturechange", "dblclick", "contextmenu"]) document.addEventListener(type, (e) => e.preventDefault());

// ---- The color this player is looking at

/** The names are a large list, so they load once a game has started. */
const names = () => import("./names");

let named: NamedColor | null = null;
let shownTile = "";
const tileKey = () => (match?.lookingAt == null ? "" : `${match.level.index}:${match.lookingAt}`);
function showName() {
  const key = tileKey();
  if (key !== shownTile) {
    shownTile = key;
    // An old name stays readable while the card fades away.
    $("name").classList.remove("on");
    $("name").inert = true;
    if (key) {
      const hex = labToHex(match!.level.colors[match!.lookingAt!]!);
      void names().then(({ nameOf }) => {
        if (shownTile !== key) return;
        named = nameOf(hex);
        $("name-poetic").textContent = named.poetic;
        $("name-standard").textContent = named.standard;
        $("name").classList.add("on");
        $("name").inert = false;
        showSaved();
      });
    }
  }
  showSaved();
}
function showSaved() {
  const saved = named !== null && palette.has(named.hex);
  $("save").textContent = saved ? "Saved" : "Save";
  $("save").setAttribute("aria-pressed", String(saved));
}
$("save").addEventListener("click", () => {
  if (named) palette.flip(named);
});

// ---- Menu

const menu = $<HTMLDialogElement>("menu");
$("menu-open").addEventListener("click", () => {
  resetShuffle();
  $("mute").textContent = sound.muted ? "Sound on" : "Sound off";
  joystick.release();
  gestures.reset();
  joystick.enabled = false;
  menu.showModal();
});
$("menu-close").addEventListener("click", () => menu.close());
menu.addEventListener("click", (e) => {
  if (e.target === menu) menu.close();
});
menu.addEventListener("close", () => (joystick.enabled = document.body.dataset.screen === "play"));
$("mute").addEventListener("click", () => {
  sound.setMuted(!sound.muted);
  $("mute").textContent = sound.muted ? "Sound on" : "Sound off";
});
$("leave").addEventListener("click", () => {
  menu.close();
  leave();
});

// Mixing the board undoes everyone's work, so it takes a second tap.
let shuffleArmed = false;
function resetShuffle() {
  shuffleArmed = false;
  $("shuffle").textContent = "Mix again";
}
$("shuffle").addEventListener("click", () => {
  if (!shuffleArmed) {
    shuffleArmed = true;
    $("shuffle").textContent = "Really mix?";
    return;
  }
  connection?.send({ t: "shuffle" });
  menu.close();
});

function drawQr() {
  const qr = qrcode(0, "M");
  qr.addData(`${location.origin}/${code}`);
  qr.make();
  $("qr").innerHTML = qr.createSvgTag({ cellSize: 6, margin: 0, scalable: true });
}

// ---- Staying awake

/** Stops the iPad from dimming while someone is thinking. */
async function keepAwake() {
  if (!match || document.hidden) return;
  await navigator.wakeLock?.request("screen").catch(() => {});
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return gestures.reset();
  void keepAwake();
  if (match) sound.unlock();
});

// ---- Drawing

const advance = (dt: number) => {
  (match ?? backdrop)?.update(dt);
  if (tileKey() !== shownTile) showName();
  if (match) showProgress(match);
};
const draw = () => (match ?? backdrop)?.draw();

let running = true;
let last = performance.now();
/** Goes up with every slow frame and down with every quick one. */
let strain = 0;
function tick(now: number) {
  if (!running) return;
  requestAnimationFrame(tick);
  const took = now - last;
  // Low Power Mode draws 30 frames a second on purpose, so only slower ones count.
  // Frames over a quarter of a second are the page coming back from the background, not slow drawing.
  if (took < 250) strain = Math.max(0, strain + (took > 40 ? 1 : -0.5));
  if (strain > 45) {
    strain = 0;
    view.soften();
  }
  advance(Math.min(0.05, Math.max(0, took) / 1000));
  last = now;
  draw();
}

if (location.hostname === "localhost") {
  // For the play-test script, which steps the game itself because its machine has no graphics card.
  Object.assign(window, { playtest: { view, joystick, advance, draw, match: () => match, stop: () => (running = false) } });
}

show("home");
// Resizing wipes the canvas, so it is drawn again at once.
new ResizeObserver(() => {
  frame();
  draw();
}).observe(canvas);
requestAnimationFrame(tick);
const linked = location.pathname.slice(1).toUpperCase();
if (CODE_PATTERN.test(linked)) void enter(linked);
