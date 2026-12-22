import { Color, Vector3 } from "three";
import { getLevel, type Level } from "../shared/levels";
import type { ClientMessage, GameView, Held, Motion, PlayerView, ServerMessage } from "../shared/protocol";
import { Board } from "./board";
import { Character } from "./character";
import type { Controls } from "./controls";
import { type Body, bumpInto, moveBody } from "./physics";
import type { Sound } from "./sound";
import { Sparks } from "./sparks";
import type { Stage } from "./stage";

const STEP = 1 / 120;
const SEND_EVERY = 1 / 15;
/** Friends are drawn slightly in the past, so there is always a next position to glide toward. */
const PLAYBACK_DELAY = 0.11;
const LONGEST_GUESS = 0.15;

export type ActionState = { label: string; ready: boolean };

interface Friend {
  kind: "friend";
  track: Array<Motion & { at: number }>;
}

interface Me {
  kind: "me";
  body: Body;
}

interface Player {
  character: Character;
  held: Held | null;
  now: Body;
  source: Friend | Me;
  dust: number;
}

/** Everything on the board while playing: tiles, friends, and this iPad's own player. */
export class Match {
  level!: Level;
  won = false;
  private board!: Board;
  private readonly players = new Map<number, Player>();
  private readonly sparks = new Sparks();
  private clock = 0;
  private spare = 0;
  private sendIn = 0;
  private atRest = true;
  private waitingUntil = 0;

  constructor(
    private readonly stage: Stage,
    private readonly controls: Controls,
    private readonly sound: Sound,
    private readonly send: (m: ClientMessage) => void,
    private readonly slot: number,
    game: GameView,
  ) {
    stage.add(this.sparks.mesh);
    this.load(game);
  }

  get me(): Player | undefined {
    return this.players.get(this.slot);
  }

  get playerCount() {
    return this.players.size;
  }

  /** Lays out a board from scratch. Used for a new level and after a lost connection. */
  load(game: GameView) {
    const newBoard = !this.board || this.level.index !== game.level || this.won !== game.won;
    this.board?.dispose();
    this.level = getLevel(game.level);
    this.won = game.won;
    this.board = new Board(this.level, game.cells, this.stage.look, (cell) => this.landed(cell));
    this.stage.add(this.board.group);
    for (const slot of [...this.players.keys()]) this.remove(slot);
    for (const p of game.players) this.addPlayer(p);
    if (newBoard && !game.won) this.board.dealIn();
    this.waitingUntil = 0;
  }

  receive(m: ServerMessage) {
    switch (m.t) {
      case "game":
        this.load(m.game);
        break;
      case "joined":
        this.addPlayer(m.player);
        this.sound.land();
        break;
      case "left":
        this.remove(m.slot);
        break;
      case "move": {
        const p = this.players.get(m.slot);
        if (p?.source.kind === "friend") {
          p.source.track.push({ x: m.x, y: m.y, vx: m.vx, vy: m.vy, rest: m.rest, at: this.clock });
          if (p.source.track.length > 30) p.source.track.shift();
        }
        break;
      }
      case "picked": {
        const p = this.players.get(m.slot);
        if (!p) break;
        p.held = { tile: m.tile, home: m.cell };
        p.character.carrying = true;
        p.character.pick();
        this.board.lift(m.cell, m.tile, p.character, p.character.accent);
        if (m.slot === this.slot) {
          this.waitingUntil = 0;
          this.sound.pick();
        }
        break;
      }
      case "dropped": {
        const p = this.players.get(m.slot);
        if (p) {
          p.held = null;
          p.character.carrying = false;
          p.character.drop();
        }
        this.board.place(m.cell, m.tile, m.home, m.sent);
        if (m.slot === this.slot) this.waitingUntil = 0;
        break;
      }
      case "nope":
        this.waitingUntil = 0;
        this.refuse();
        break;
      case "won":
        this.won = true;
        this.board.celebrate();
        this.sound.win();
        break;
    }
  }

  /** What the round button would do right now. */
  action(): ActionState & { cell: number } {
    const me = this.me;
    if (!me || this.won) return { label: "Pick up", ready: false, cell: -1 };
    const cell = this.board.cellAt(me.now.x, me.now.y);
    const verb = me.held ? "Drop" : "Pick up";
    if (cell < 0) return { label: verb, ready: false, cell };
    if (me.held?.home === cell) return { label: "Put back", ready: true, cell };
    if (this.board.tileAt(cell) < 0) return { label: "Taken", ready: false, cell };
    if (this.level.anchors.has(cell)) return { label: "Fixed", ready: false, cell };
    return { label: verb, ready: true, cell };
  }

  act() {
    const { ready, cell } = this.action();
    if (this.clock < this.waitingUntil || this.won) return;
    if (!ready) return this.refuse();
    this.waitingUntil = this.clock + 1;
    this.send({ t: this.me!.held ? "drop" : "pick", cell });
  }

  update(dt: number) {
    this.clock += dt;
    const { cols, rows } = this.level;
    const me = this.me;

    if (me?.source.kind === "me") {
      const body = me.source.body;
      const input = this.won ? { x: 0, y: 0 } : this.controls.read();
      this.spare = Math.min(0.1, this.spare + dt);
      while (this.spare >= STEP) {
        this.spare -= STEP;
        const wall = moveBody(body, input, me.held !== null, this.level, STEP);
        if (wall.force > 1.5) this.hit(me, wall.force);
        for (const p of this.players.values()) {
          if (p === me) continue;
          const bump = bumpInto(body, p.now);
          if (bump.force > 1.2) {
            this.hit(me, bump.force);
            p.character.jolt(bump.force * 0.6);
          }
        }
      }
      this.share(body, dt);
    }

    for (const p of this.players.values()) {
      if (p.source.kind === "friend") this.follow(p, p.source);
      const { x, y, vx, vy, skidding } = p.now;
      p.character.ground = this.board.groundAt(x, y);
      p.character.cheering = this.won;
      const wx = x - (cols - 1) / 2;
      const wz = y - (rows - 1) / 2;
      p.character.update({ x: wx, z: wz, vx, vz: vy, skidding }, dt);
      p.dust -= dt;
      if (skidding && p.dust < 0) {
        p.dust = 0.035;
        spot.set(wx, 0.05, wz);
        this.sparks.burst(spot, p.character.accent, 1, 0.8, { x: vx * 0.35, z: vy * 0.35 });
      }
    }

    const target = this.action();
    this.board.aim(target.ready ? target.cell : -1, me?.character.accent ?? null);
    this.board.update(dt);
    this.sparks.update(dt);
  }

  dispose() {
    for (const slot of [...this.players.keys()]) this.remove(slot);
    this.board.dispose();
    this.sparks.mesh.removeFromParent();
  }

  private addPlayer(view: PlayerView) {
    this.remove(view.slot);
    const character = new Character(view.crystal, this.stage.look);
    const { x, y, vx, vy } = view.motion;
    const body: Body = { x, y, vx, vy, skidding: false };
    const mine = view.slot === this.slot;
    const player: Player = {
      character,
      held: view.held,
      now: body,
      source: mine ? { kind: "me", body } : { kind: "friend", track: [{ ...view.motion, at: this.clock }] },
      dust: 0,
    };
    this.players.set(view.slot, player);
    this.stage.add(character.root);
    if (view.held) {
      character.carrying = true;
      this.board.lift(view.held.home, view.held.tile, character, character.accent, true);
    }
  }

  private remove(slot: number) {
    this.players.get(slot)?.character.dispose();
    this.players.delete(slot);
  }

  /** Tells the others where this player is, but only while moving. */
  private share(body: Body, dt: number) {
    this.sendIn -= dt;
    if (this.sendIn > 0) return;
    const moving = Math.hypot(body.vx, body.vy) > 0.01;
    if (!moving && this.atRest) return;
    this.sendIn = SEND_EVERY;
    this.atRest = !moving;
    const r = (v: number) => Math.round(v * 1000) / 1000;
    this.send({ t: "move", x: r(body.x), y: r(body.y), vx: r(body.vx), vy: r(body.vy), ...(moving ? {} : { rest: true }) });
  }

  private follow(p: Player, { track }: Friend) {
    const t = this.clock - PLAYBACK_DELAY;
    while (track.length > 2 && track[1]!.at <= t) track.shift();
    const a = track[0]!;
    const b = track[1];
    const now = p.now;
    const before = Math.hypot(now.vx, now.vy);
    if (b && b.at > t) {
      // After standing still there is a long gap in the track, so the glide starts one step before the next position.
      const from = Math.max(a.at, b.at - SEND_EVERY * 1.6);
      const k = Math.min(1, Math.max(0, (t - from) / Math.max(0.001, b.at - from)));
      now.x = a.x + (b.x - a.x) * k;
      now.y = a.y + (b.y - a.y) * k;
      now.vx = a.vx + (b.vx - a.vx) * k;
      now.vy = a.vy + (b.vy - a.vy) * k;
    } else {
      const last = b ?? a;
      const ahead = last.rest ? 0 : Math.min(LONGEST_GUESS, Math.max(0, t - last.at));
      now.x = last.x + last.vx * ahead;
      now.y = last.y + last.vy * ahead;
      const stale = last.rest || t - last.at > 0.5;
      now.vx = stale ? 0 : last.vx;
      now.vy = stale ? 0 : last.vy;
    }
    const speed = Math.hypot(now.vx, now.vy);
    now.skidding = speed > 1.2 && speed < before - 0.04;
  }

  private hit(p: Player, force: number) {
    p.character.jolt(force * 0.7);
    this.sound.bump(force);
  }

  private refuse() {
    this.me?.character.jolt(2);
    this.sound.nope();
  }

  private landed(cell: number) {
    this.board.center(cell, spot).setY(0.05);
    this.sparks.burst(spot, white, 7, 1.3);
    this.sound.land();
  }
}

const spot = new Vector3();
const white = new Color("#ffffff");
