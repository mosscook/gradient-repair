import { CODE_LETTERS, CODE_PATTERN } from "../shared/protocol";
import type { Room } from "./room";

export { Room } from "./room";

function randomCode(): string {
  const bytes = crypto.getRandomValues(new Uint32Array(4));
  return Array.from(bytes, (b) => CODE_LETTERS[b % CODE_LETTERS.length]).join("");
}

export default {
  async fetch(request, env): Promise<Response> {
    const { pathname } = new URL(request.url);
    const rooms = env.ROOM as DurableObjectNamespace<Room>;
    const room = (code: string) => rooms.getByName(code);

    if (pathname === "/api/rooms" && request.method === "POST") {
      for (let i = 0; i < 8; i++) {
        const code = randomCode();
        if (await room(code).create()) return Response.json({ code });
      }
      return Response.json({ error: "No free game code" }, { status: 503 });
    }

    const match = pathname.match(/^\/api\/rooms\/([A-Z]{4})(\/socket)?$/);
    if (match && CODE_PATTERN.test(match[1]!)) {
      const stub = room(match[1]!);
      if (match[2]) return stub.fetch(request);
      if (request.method === "GET") return Response.json({ exists: await stub.exists() });
    }
    return Response.json({ error: "Not found" }, { status: 404 });
  },
} satisfies ExportedHandler<Env>;
