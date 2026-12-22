import type { ClientMessage, ServerMessage } from "../shared/protocol";

const PING_EVERY = 3000;
const GIVE_UP_AFTER = 8000;

/** A socket to the room that keeps coming back. Wi-Fi drops and iPads going to sleep are normal here. */
export class Connection {
  private ws: WebSocket | null = null;
  private heard = 0;
  private retry = 0;
  private retryTimer = 0;
  private readonly pinger: number;
  private done = false;

  constructor(
    private readonly code: string,
    private readonly on: { message(m: ServerMessage): void; up(): void; down(): void },
  ) {
    this.pinger = window.setInterval(() => this.check(), PING_EVERY);
    document.addEventListener("visibilitychange", this.wake);
    addEventListener("online", this.wake);
    this.open();
  }

  send(m: ClientMessage) {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m));
  }

  close() {
    this.done = true;
    clearInterval(this.pinger);
    clearTimeout(this.retryTimer);
    document.removeEventListener("visibilitychange", this.wake);
    removeEventListener("online", this.wake);
    this.ws?.close(1000);
  }

  private open() {
    clearTimeout(this.retryTimer);
    const url = new URL(`/api/rooms/${this.code}/socket`, location.href);
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(url);
    this.ws = ws;
    this.heard = Date.now();
    ws.onopen = () => {
      this.retry = 0;
      this.on.up();
    };
    ws.onmessage = (e) => {
      if (ws !== this.ws) return;
      this.heard = Date.now();
      if (e.data !== "pong") this.on.message(JSON.parse(e.data));
    };
    ws.onclose = () => {
      if (ws === this.ws) this.lost();
    };
  }

  private lost() {
    if (this.done) return;
    this.ws = null;
    this.on.down();
    const wait = Math.min(5000, 400 * 2 ** this.retry++);
    this.retryTimer = window.setTimeout(() => this.open(), wait);
  }

  private check() {
    const ws = this.ws;
    if (!ws) return;
    if (Date.now() - this.heard > GIVE_UP_AFTER) {
      this.ws = null;
      ws.close();
      this.lost();
    } else if (ws.readyState === WebSocket.OPEN) ws.send("ping");
  }

  private readonly wake = () => {
    if (document.hidden || this.done) return;
    if (!this.ws) this.open();
    else this.check();
  };
}
