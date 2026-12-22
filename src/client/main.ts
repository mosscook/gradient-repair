import qrcode from "qrcode-generator";
import { CODE_PATTERN, CRYSTALS, type Crystal, type ServerMessage, type Style, VERSION } from "../shared/protocol";
import { Connection } from "./connection";
import { Controls } from "./controls";
import { Lineup } from "./lineup";
import { Match } from "./match";
import { Sound } from "./sound";
import { type Insets, Stage } from "./stage";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

const NAMES: Record<Crystal, string> = {
  tetrahedron: "Tetra",
  cube: "Cube",
  octahedron: "Octa",
  dodecahedron: "Dodeca",
  icosahedron: "Icosa",
  triacontahedron: "Brilliant",
};

const stage = new Stage($<HTMLCanvasElement>("view"));
const sound = new Sound();
const actionButton = $("action");
const controls = new Controls($("touch"), $("stick"), $("knob"), () => match?.act());

let lineup: Lineup | null = new Lineup(stage);
let match: Match | null = null;
let connection: Connection | null = null;
let code = "";
let crystal: Crystal | null = null;
/** Identifies this tab to the room, so that a reload or a lost connection gets its place back. */
const token = (() => {
  const saved = sessionStorage.getItem("token") ?? crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) => n.toString(36)).join("");
  sessionStorage.setItem("token", saved);
  return saved;
})();

// ---- Screens

type Screen = "home" | "choose" | "play";

function insets(screen: Screen): Insets {
  const h = innerHeight;
  if (screen === "home") return { top: h * 0.2, bottom: Math.max(210, h * 0.3), left: 24, right: 24 };
  if (screen === "choose") return { top: h * 0.24, bottom: h * 0.2, left: 24, right: 24 };
  const portrait = innerHeight > innerWidth;
  return { top: 72, bottom: portrait ? 170 : 34, left: portrait ? 12 : 70, right: portrait ? 12 : 70 };
}

function show(screen: Screen) {
  document.body.dataset.screen = screen;
  controls.enabled = screen === "play";
  controls.release();
  frame();
}

function frame() {
  const screen = document.body.dataset.screen as Screen;
  const size = match ? match.level : { cols: 6, rows: 1 };
  stage.show(size.cols, size.rows, insets(screen));
  if (screen === "choose") placeCrystalButtons();
}

let toastTimer = 0;
function toast(text: string, ms = 3500) {
  clearTimeout(toastTimer);
  $("toast").textContent = text;
  $("toast").classList.add("on");
  if (ms) toastTimer = window.setTimeout(() => $("toast").classList.remove("on"), ms);
}
const hideToast = () => $("toast").classList.remove("on");

function openLineup() {
  match?.dispose();
  match = null;
  lineup ??= new Lineup(stage);
}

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
  connection = new Connection(code, {
    up: () => {
      if (crystal) connection!.send({ t: "join", token, crystal });
    },
    down: () => toast("Reconnecting", 0),
    message: receive,
  });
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
  crystal = null;
  code = "";
  history.replaceState(null, "", "/");
  openLineup();
  lineup!.setTaken([]);
  setStyle("crystals");
  show("home");
}

// ---- Choosing a crystal

for (const c of CRYSTALS) {
  const b = document.createElement("button");
  b.dataset.crystal = c;
  b.appendChild(Object.assign(document.createElement("span"), { textContent: NAMES[c] }));
  b.addEventListener("click", () => {
    sound.unlock();
    crystal = c;
    connection?.send({ t: "join", token, crystal: c });
  });
  $("crystals").appendChild(b);
}

function placeCrystalButtons() {
  for (const p of lineup?.places() ?? []) {
    const b = $("crystals").querySelector<HTMLElement>(`[data-crystal="${p.crystal}"]`)!;
    Object.assign(b.style, { left: `${p.left}px`, top: `${p.top}px`, width: `${p.width}px`, height: `${p.height}px` });
  }
}

function setTaken(taken: Crystal[]) {
  lineup?.setTaken(taken);
  $("crystals").querySelectorAll("button").forEach((b) => {
    const c = b.dataset.crystal as Crystal;
    b.disabled = taken.includes(c);
    b.firstElementChild!.textContent = b.disabled ? "Taken" : NAMES[c];
  });
}

// The whole game shares one style, so the same switch is on the choosing screen and in the menu.
function setStyle(style: Style) {
  lineup?.setStyle(style);
  $("choose-title").textContent = style === "droppers" ? "Choose your dropper" : "Choose your crystal";
  document.querySelectorAll<HTMLElement>("[data-style]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.style === style)));
}
document.querySelectorAll<HTMLElement>("[data-style]").forEach((b) =>
  b.addEventListener("click", () => connection?.send({ t: "style", style: b.dataset.style as Style })),
);

// ---- Messages from the room

function receive(m: ServerMessage) {
  switch (m.t) {
    case "lobby":
      if (m.version !== VERSION && sessionStorage.getItem("reloadedFor") !== String(m.version)) {
        sessionStorage.setItem("reloadedFor", String(m.version));
        location.reload();
        return;
      }
      if (crystal) return;
      hideToast();
      openLineup();
      setTaken(m.taken);
      setStyle(m.style);
      if (document.body.dataset.screen !== "choose") show("choose");
      return;
    case "refused":
      crystal = null;
      openLineup();
      show("choose");
      toast(m.why === "full" ? "Four people are already playing" : "Someone just took that crystal");
      return;
    case "welcome":
      hideToast();
      lineup?.dispose();
      lineup = null;
      match?.dispose();
      match = new Match(stage, controls, sound, (msg) => connection?.send(msg), m.slot, m.game);
      setStyle(m.game.style);
      show("play");
      levelChanged();
      if (match.playerCount === 1 && m.game.level === 0) toast(`Friends can join with the code ${code}`, 6000);
      void keepAwake();
      return;
    default:
      match?.receive(m);
      if (m.t === "game") levelChanged();
      if (m.t === "style") setStyle(m.style);
      if (m.t === "won" && match) {
        $("banner").textContent = "Gradient repaired!";
        $("banner").classList.add("on");
      }
  }
}

function levelChanged() {
  $("level").textContent = `Level ${match!.level.index + 1}`;
  $("banner").classList.toggle("on", match!.won);
  frame();
}

// ---- Playing

actionButton.addEventListener("pointerdown", (e) => {
  e.preventDefault();
  match?.act();
});
// Keyboard and VoiceOver presses arrive as clicks with no pointer behind them.
actionButton.addEventListener("click", (e) => {
  if (e.detail === 0) match?.act();
});

const menu = $<HTMLDialogElement>("menu");
$("menu-open").addEventListener("click", () => {
  resetShuffle();
  $("mute").textContent = sound.muted ? "Sound on" : "Sound off";
  controls.release();
  controls.enabled = false;
  menu.showModal();
});
$("menu-close").addEventListener("click", () => menu.close());
menu.addEventListener("click", (e) => {
  if (e.target === menu) menu.close();
});
menu.addEventListener("close", () => (controls.enabled = document.body.dataset.screen === "play"));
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

/** Stops the iPad from dimming while someone is thinking. */
async function keepAwake() {
  if (!match || document.hidden) return;
  await navigator.wakeLock?.request("screen").catch(() => {});
}
document.addEventListener("visibilitychange", () => {
  if (document.hidden) return;
  void keepAwake();
  if (match) sound.unlock();
});

for (const type of ["gesturestart", "dblclick", "contextmenu"]) document.addEventListener(type, (e) => e.preventDefault());
new ResizeObserver(() => frame()).observe($("view"));

// ---- Drawing

let shown = "";
function advance(dt: number) {
  stage.look.uTime.value += dt;
  if (!match) return lineup?.update(dt);
  match.update(dt);
  const { label, ready } = match.action();
  const carried = match.carried;
  if (shown !== label + ready + carried) {
    shown = label + ready + carried;
    actionButton.style.setProperty("--carried", carried ?? "transparent");
    actionButton.textContent = label;
    actionButton.setAttribute("aria-disabled", String(!ready));
  }
}

let last = performance.now();
stage.renderer.setAnimationLoop((now) => {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  advance(dt);
  stage.render();
});

if (location.hostname === "localhost") {
  // For the play-test script, which steps the game itself because its machine has no graphics card.
  Object.assign(window, { playtest: { stage, advance, match: () => match } });
}

show("home");
const linked = location.pathname.slice(1).toUpperCase();
if (CODE_PATTERN.test(linked)) void enter(linked);
