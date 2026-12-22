import type { Rgb } from "../shared/color";
import { type Level, getLevel } from "../shared/levels";
import type { ClientMessage, GameView, Held, Motion, PlayerView, ServerMessage } from "../shared/protocol";
import type { Joystick } from "./joystick";
import { Lens } from "./lens";
import { type Body, type Point, drift, moveBody } from "./physics";
import { MAX_LENSES } from "./shader";
import type { Sound } from "./sound";
import { Tiles } from "./tiles";
import type { View } from "./view";

const STEP = 1 / 120;
const SEND_EVERY = 1 / 20;
/** Friends are drawn slightly in the past, so there is always a next position to glide toward. */
const PLAYBACK_DELAY = 0.09;
const LONGEST_GUESS = 0.12;
/** While a finger holds a tile, the lens floats this many pixels above it so it can be seen. */
const ABOVE_FINGER = 62;
const LATEST = 0.6;

/** Something to show once a lens has reached the cell it happens in. */
interface Pending {
  cell: number;
  by: number;
  show(): void;
}

interface Player {
  lens: Lens;
  held: Held | null;
  now: Body;
  /** Positions received from a friend's iPad. This iPad's own player has none. */
  track: Array<Motion & { at: number }> | null;
  pending: Pending[];
}

/** Everything on the board while playing: tiles, friends, and this iPad's own lens. */
export class Match {
  level!: Level;
  won = false;
  private cells: number[] = [];
  private tiles!: Tiles;
  private readonly players = new Map<number, Player>();
  private clock = 0;
  private spare = 0;
  private sendIn = 0;
  private atRest = true;
  private goal: Point | null = null;
  /** True while a finger is moving the lens, so reaching the goal doesn't end the trip. */
  private dragging = false;
  /** Where the finger is on the screen while the lens floats above it. */
  private finger: Point | null = null;
  /** The tile a resting finger asked for. The lens goes there first, and then floats up. */
  private fetching: number | null = null;
  /** What this iPad expects to be carrying once the room has answered everything it sent. */
  private carrying = false;
  private unanswered = 0;
  /** A fixed tile this player tapped to read its name. */
  private reading: number | null = null;
  private aimShown = 0;
  private homeShown = 0;
  private readonly aim = [0, 0, 0];
  private readonly home = [0, 0, 0];
  private readonly lens = new Float32Array(MAX_LENSES * 4);
  private readonly tail = new Float32Array(MAX_LENSES * 4);
  private readonly fill = new Float32Array(MAX_LENSES * 4);

  constructor(
    private readonly view: View,
    private readonly joystick: Joystick,
    private readonly sound: Sound,
    private readonly send: (m: ClientMessage) => void,
    private readonly slot: number,
    game: GameView,
    fadeIn: boolean,
  ) {
    this.load(game, fadeIn);
  }

  get me(): Player | undefined {
    return this.players.get(this.slot);
  }

  get mySlot() {
    return this.slot;
  }

  /** Lays out a board from scratch, for a new level or after a lost connection. */
  load(game: GameView, fadeIn: boolean) {
    this.level = getLevel(game.level);
    this.won = game.won;
    this.cells = [...game.cells];
    this.tiles = new Tiles(this.level, game.cells, fadeIn && !game.won, (color) => this.sound.land(brightness(color)));
    if (game.won) this.tiles.finish(true);
    this.players.clear();
    for (const p of game.players) this.addPlayer(p);
    this.letGo();
    this.unanswered = 0;
    this.reading = null;
    this.carrying = this.me?.held != null;
  }

  /** The tile whose color this player is looking at: the one in the gel, or a fixed one they tapped. */
  get lookingAt(): number | null {
    return this.me?.held?.tile ?? this.reading;
  }

  private letGo() {
    this.goal = null;
    this.finger = null;
    this.fetching = null;
    this.dragging = false;
  }

  receive(m: ServerMessage) {
    switch (m.t) {
      case "game":
        this.load(m.game, true);
        break;
      case "joined":
        this.addPlayer(m.player);
        this.sound.join();
        break;
      case "left":
        this.flush(this.players.get(m.slot));
        this.players.delete(m.slot);
        break;
      case "move": {
        const track = this.players.get(m.slot)?.track;
        track?.push({ x: m.x, y: m.y, vx: m.vx, vy: m.vy, rest: m.rest, at: this.clock });
        if (track && track.length > 30) track.shift();
        break;
      }
      case "picked":
        this.picked(m.slot, m.cell, m.tile);
        break;
      case "dropped":
        this.dropped(m);
        break;
      case "nope":
        this.fetching = null;
        this.answered();
        this.refuse();
        break;
      case "won":
        this.won = true;
        this.letGo();
        for (const p of this.players.values()) this.flush(p);
        this.tiles.finish();
        this.sound.win();
        break;
    }
  }

  // ---- What fingers and keys ask for

  /** A tap: go to that tile, and take it or put the carried one there. */
  tap(x: number, y: number) {
    const cell = this.cellAt(this.view.toBoard(x, y));
    if (cell < 0 || !this.me || this.won) return;
    this.letGo();
    this.goal = this.tiles.place(cell);
    // Fixed tiles can't be picked up, but a tap still shows what their color is called.
    this.reading = !this.carrying && this.level.anchors.has(cell) ? cell : null;
    if (this.reading === null) this.act(cell);
  }

  /** A finger resting on a tile takes it. If something is being carried already, the lens comes to the finger. */
  hold(x: number, y: number) {
    if (!this.me || this.won) return;
    const cell = this.cellAt(this.view.toBoard(x, y));
    if (!this.carrying) {
      if (cell < 0 || !this.free(cell)) return;
      this.fetching = cell;
      this.act(cell);
    }
    this.dragging = true;
    this.finger = { x, y };
  }

  /** The lens moves exactly as far as the finger does, wherever on the screen that is. */
  drag(dx: number, dy: number) {
    if (!this.me || this.won) return;
    this.dragging = true;
    this.reading = null;
    if (this.finger) {
      this.finger.x += dx;
      this.finger.y += dy;
      return;
    }
    this.goal ??= { x: this.me.now.x, y: this.me.now.y };
    this.goal = this.inside(this.goal.x + dx / this.view.cell, this.goal.y + dy / this.view.cell);
  }

  /** The lens slides on when a finger lets go in the middle of a movement. It keeps what it carries. */
  release(vx: number, vy: number) {
    const me = this.me;
    if (!this.dragging || !me) return;
    this.dragging = false;
    this.finger = null;
    const speed = Math.hypot(vx, vy) / this.view.cell;
    if (speed < 1) return;
    this.goal = null;
    const k = Math.min(1, 9 / speed) / this.view.cell;
    me.now.vx = vx * k;
    me.now.vy = vy * k;
  }

  /** Takes or puts down whatever is right below the lens. */
  actHere() {
    if (!this.me || this.won) return;
    const cell = this.cellAt(this.me.now);
    if (cell >= 0) this.act(cell);
  }

  private act(cell: number) {
    if (!this.free(cell)) return this.refuse();
    this.send({ t: this.carrying ? "drop" : "pick", cell });
    this.carrying = !this.carrying;
    this.unanswered++;
  }

  /** Whether this player could take the tile in a cell, or put one there. */
  private free(cell: number) {
    return !this.level.anchors.has(cell) && (this.cells[cell]! >= 0 || cell === this.me?.held?.home);
  }

  /** Several taps can be on their way at once, so only the last answer settles what is being carried. */
  private answered() {
    this.unanswered = Math.max(0, this.unanswered - 1);
    if (this.unanswered === 0) this.carrying = this.me?.held != null;
  }

  private inside(x: number, y: number): Point {
    return { x: Math.min(this.level.cols - 0.6, Math.max(-0.4, x)), y: Math.min(this.level.rows - 0.6, Math.max(-0.4, y)) };
  }

  private refuse() {
    this.me?.lens.jiggle(1);
    this.sound.nope();
  }

  // ---- What the room says happened

  private picked(slot: number, cell: number, tile: number) {
    const p = this.players.get(slot);
    this.cells[cell] = -1;
    if (!p) return this.tiles.clear(cell);
    p.held = { tile, home: cell };
    if (slot === this.slot) this.answered();
    this.later(p, cell, () => {
      if (slot === this.slot && this.fetching === cell) this.fetching = null;
      this.tiles.soak(cell, tile);
      p.lens.absorb(this.tiles.color(tile));
      if (slot === this.slot) this.sound.pick(brightness(this.tiles.color(tile)));
    });
  }

  private dropped(m: { slot: number; cell: number; tile: number; home: number; sent: number | null }) {
    const p = this.players.get(m.slot);
    this.cells[m.cell] = m.tile;
    if (m.sent !== null) this.cells[m.home] = m.sent;
    const show = () => {
      this.tiles.pour(m.cell, m.tile, m.sent);
      if (m.sent !== null) this.tiles.fly(m.sent, m.cell, m.home);
      p?.lens.release();
      if (m.slot === this.slot) this.sound.drop(brightness(this.tiles.color(m.tile)));
    };
    if (!p) return show();
    p.held = null;
    if (m.slot === this.slot) this.answered();
    this.later(p, m.cell, show);
  }

  private later(p: Player, cell: number, show: () => void) {
    p.pending.push({ cell, by: this.clock + LATEST, show });
    this.reveal(p);
  }

  /** Shows what a player did as soon as their lens is over the cell, in the order it happened. */
  private reveal(p: Player) {
    for (let next = p.pending[0]; next; next = p.pending[0]) {
      const at = this.tiles.place(next.cell);
      const near = Math.hypot(at.x - p.lens.position.x, at.y - p.lens.position.y) < 0.6;
      if (!near && this.clock < next.by) return;
      p.pending.shift();
      next.show();
    }
  }

  private flush(p: Player | undefined) {
    for (const next of p?.pending.splice(0) ?? []) next.show();
  }

  private addPlayer(view: PlayerView) {
    const { x, y, vx, vy } = view.motion;
    const lens = new Lens({ x, y });
    if (view.held) lens.absorb(this.tiles.color(view.held.tile), true);
    const mine = view.slot === this.slot;
    this.players.set(view.slot, { lens, held: view.held, now: { x, y, vx, vy }, track: mine ? null : [{ ...view.motion, at: this.clock }], pending: [] });
  }

  private cellAt({ x, y }: Point): number {
    const c = Math.round(x);
    const r = Math.round(y);
    return c >= 0 && r >= 0 && c < this.level.cols && r < this.level.rows ? r * this.level.cols + c : -1;
  }

  // ---- Every frame

  update(dt: number) {
    this.clock += dt;
    const me = this.me;
    if (me) {
      this.steer(me.now, dt);
      this.share(me.now, dt);
    }
    this.lens.fill(0);
    this.tail.fill(0);
    this.fill.fill(0);
    for (const [slot, p] of this.players) {
      if (p.track) this.trace(p.now, p.track);
      p.lens.update(p.now, this.clock, dt);
      this.reveal(p);
      p.lens.write(slot, this.lens, this.tail, this.fill);
    }
    this.tiles.update(dt);
    this.point(me, dt);
  }

  draw() {
    const { cols, rows } = this.level;
    const { inner, outer, melt, drop, dropColor } = this.tiles;
    this.view.draw({ cols, rows, inner, outer, melt, time: this.clock, aim: this.aim, home: this.home, lens: this.lens, tail: this.tail, fill: this.fill, drop, dropColor });
  }

  private steer(body: Body, dt: number) {
    const stick = this.won ? { x: 0, y: 0 } : this.joystick.read();
    const pushing = Math.hypot(stick.x, stick.y) > 0.06;
    if (pushing) this.reading = null;
    if (pushing && !this.dragging) this.goal = null;
    if (this.finger) {
      const at = this.view.toBoard(this.finger.x, this.finger.y - ABOVE_FINGER);
      this.goal = this.inside(at.x, at.y);
    }
    // A lens with something to take or put down goes there first, even if the next tap is already somewhere else.
    const errand = this.fetching ?? (pushing ? undefined : this.me?.pending[0]?.cell);
    const goal = errand === undefined ? this.goal : this.tiles.place(errand);

    this.spare = Math.min(0.1, this.spare + dt);
    while (this.spare >= STEP) {
      this.spare -= STEP;
      moveBody(body, stick, goal, this.level, STEP);
      if (goal || pushing) continue;
      for (const p of this.players.values()) if (p.track) drift(body, p.now, STEP);
    }

    // The camera comes along while this player is moving, and otherwise stays where two fingers left it.
    if (this.won) this.view.showAll(dt);
    else if (this.finger) this.view.follow(this.goal!, 0.14, dt);
    else if (this.goal) this.view.follow(this.goal, this.dragging ? 0.26 : 0.12, dt);
    else if (pushing || Math.hypot(body.vx, body.vy) > 0.4) this.view.follow(body, 0.3, dt);

    const there = this.goal && Math.hypot(this.goal.x - body.x, this.goal.y - body.y) < 0.01 && Math.hypot(body.vx, body.vy) < 0.05;
    if (there && !this.dragging) this.goal = null;
  }

  /** Outlines the cell under this player's lens and, while carrying, the spot kept for its tile. */
  private point(me: Player | undefined, dt: number) {
    const ease = 1 - Math.exp(-10 * dt);
    const cell = me && !this.won ? this.cellAt(me.now) : -1;
    const useful = cell >= 0 && this.free(cell);
    if (cell >= 0) {
      const { x, y } = this.tiles.place(cell);
      this.aim[0] = x;
      this.aim[1] = y;
    }
    this.aimShown += ((useful ? 1 : 0) - this.aimShown) * ease;
    this.aim[2] = this.aimShown;
    if (me?.held) {
      const { x, y } = this.tiles.place(me.held.home);
      this.home[0] = x;
      this.home[1] = y;
    }
    this.homeShown += ((me?.held ? 1 : 0) - this.homeShown) * ease;
    this.home[2] = this.homeShown;
  }

  /** Tells the others where this lens is, but only while it moves. */
  private share(body: Body, dt: number) {
    this.sendIn -= dt;
    if (this.sendIn > 0) return;
    const moving = Math.hypot(body.vx, body.vy) > 0.02;
    if (!moving && this.atRest) return;
    this.sendIn = SEND_EVERY;
    this.atRest = !moving;
    const r = (v: number) => Math.round(v * 1000) / 1000;
    this.send({ t: "move", x: r(body.x), y: r(body.y), vx: r(body.vx), vy: r(body.vy), ...(moving ? {} : { rest: true }) });
  }

  private trace(now: Body, track: Array<Motion & { at: number }>) {
    const t = this.clock - PLAYBACK_DELAY;
    while (track.length > 2 && track[1]!.at <= t) track.shift();
    const a = track[0]!;
    const b = track[1];
    if (b && b.at > t) {
      // After standing still there is a long gap in the track, so the glide starts one step before the next position.
      const from = Math.max(a.at, b.at - SEND_EVERY * 1.6);
      const k = Math.min(1, Math.max(0, (t - from) / Math.max(0.001, b.at - from)));
      now.x = a.x + (b.x - a.x) * k;
      now.y = a.y + (b.y - a.y) * k;
    } else {
      const last = b ?? a;
      const ahead = last.rest ? 0 : Math.min(LONGEST_GUESS, Math.max(0, t - last.at));
      now.x = last.x + last.vx * ahead;
      now.y = last.y + last.vy * ahead;
    }
  }
}

/** 0 for the darkest colors, 1 for the lightest. Sounds use it to choose a note. */
const brightness = ([r, g, b]: Rgb) => Math.cbrt(0.21 * r + 0.72 * g + 0.07 * b);
