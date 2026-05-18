import { DurableObject } from "cloudflare:workers";

export interface Env {
  ROOM: DurableObjectNamespace<PadelRoom>;
  ASSETS: Fetcher;
}

type Status = "yes" | "no" | "maybe";

interface SlotRow {
  id: string;
  starts_at: number;
  duration_minutes: number;
  location: string | null;
  notes: string | null;
}

interface AvailRow {
  slot_id: string;
  player_name: string;
  status: Status;
  updated_at: number;
}

interface RoomState {
  slots: SlotRow[];
  availability: AvailRow[];
  threshold: number;
}

const DEFAULT_THRESHOLD = 4;

export class PadelRoom extends DurableObject<Env> {
  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      const sql = this.ctx.storage.sql;
      sql.exec(`
        CREATE TABLE IF NOT EXISTS slots (
          id TEXT PRIMARY KEY,
          starts_at INTEGER NOT NULL,
          duration_minutes INTEGER NOT NULL DEFAULT 90,
          location TEXT,
          notes TEXT,
          created_at INTEGER NOT NULL
        )
      `);
      sql.exec(`
        CREATE TABLE IF NOT EXISTS availability (
          slot_id TEXT NOT NULL,
          player_name TEXT NOT NULL,
          status TEXT NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY (slot_id, player_name)
        )
      `);
      sql.exec(`
        CREATE TABLE IF NOT EXISTS settings (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        )
      `);
    });
  }

  private snapshot(): RoomState {
    const sql = this.ctx.storage.sql;
    const slots = sql
      .exec(`SELECT id, starts_at, duration_minutes, location, notes FROM slots ORDER BY starts_at ASC`)
      .toArray() as unknown as SlotRow[];
    const availability = sql
      .exec(`SELECT slot_id, player_name, status, updated_at FROM availability`)
      .toArray() as unknown as AvailRow[];
    const t = sql
      .exec(`SELECT value FROM settings WHERE key = 'threshold'`)
      .toArray()[0] as { value: string } | undefined;
    const threshold = t ? parseInt(t.value, 10) : DEFAULT_THRESHOLD;
    return { slots, availability, threshold };
  }

  async getState(): Promise<RoomState> {
    return this.snapshot();
  }

  async addSlot(input: {
    starts_at: number;
    duration_minutes?: number;
    location?: string | null;
    notes?: string | null;
  }): Promise<string> {
    const id = crypto.randomUUID();
    this.ctx.storage.sql.exec(
      `INSERT INTO slots (id, starts_at, duration_minutes, location, notes, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      id,
      input.starts_at,
      input.duration_minutes ?? 90,
      input.location ?? null,
      input.notes ?? null,
      Date.now(),
    );
    this.broadcast();
    return id;
  }

  async updateSlot(
    id: string,
    input: {
      starts_at?: number;
      duration_minutes?: number;
      location?: string | null;
      notes?: string | null;
    },
  ): Promise<void> {
    const sets: string[] = [];
    const values: unknown[] = [];
    if (input.starts_at !== undefined) {
      sets.push("starts_at = ?");
      values.push(input.starts_at);
    }
    if (input.duration_minutes !== undefined) {
      sets.push("duration_minutes = ?");
      values.push(input.duration_minutes);
    }
    if (input.location !== undefined) {
      sets.push("location = ?");
      values.push(input.location);
    }
    if (input.notes !== undefined) {
      sets.push("notes = ?");
      values.push(input.notes);
    }
    if (sets.length === 0) return;
    values.push(id);
    this.ctx.storage.sql.exec(
      `UPDATE slots SET ${sets.join(", ")} WHERE id = ?`,
      ...(values as never[]),
    );
    this.broadcast();
  }

  async deleteSlot(id: string): Promise<void> {
    this.ctx.storage.sql.exec(`DELETE FROM availability WHERE slot_id = ?`, id);
    this.ctx.storage.sql.exec(`DELETE FROM slots WHERE id = ?`, id);
    this.broadcast();
  }

  async setAvailability(
    slotId: string,
    playerName: string,
    status: Status,
  ): Promise<void> {
    const name = playerName.trim();
    if (!name) throw new Error("player name required");
    this.ctx.storage.sql.exec(
      `INSERT INTO availability (slot_id, player_name, status, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(slot_id, player_name) DO UPDATE SET
         status = excluded.status,
         updated_at = excluded.updated_at`,
      slotId,
      name,
      status,
      Date.now(),
    );
    this.broadcast();
  }

  async clearAvailability(slotId: string, playerName: string): Promise<void> {
    this.ctx.storage.sql.exec(
      `DELETE FROM availability WHERE slot_id = ? AND player_name = ?`,
      slotId,
      playerName.trim(),
    );
    this.broadcast();
  }

  async renamePlayer(oldName: string, newName: string): Promise<void> {
    const from = oldName.trim();
    const to = newName.trim();
    if (!from || !to || from === to) return;
    this.ctx.storage.sql.exec(
      `UPDATE OR REPLACE availability SET player_name = ? WHERE player_name = ?`,
      to,
      from,
    );
    this.broadcast();
  }

  async setThreshold(value: number): Promise<void> {
    const n = Math.max(1, Math.min(20, Math.floor(value)));
    this.ctx.storage.sql.exec(
      `INSERT INTO settings (key, value) VALUES ('threshold', ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
      String(n),
    );
    this.broadcast();
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/ws") {
      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("expected websocket", { status: 426 });
      }
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      this.ctx.acceptWebSocket(server);
      server.send(
        JSON.stringify({ type: "state", payload: this.snapshot() }),
      );
      return new Response(null, { status: 101, webSocket: client });
    }
    return new Response("not found", { status: 404 });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== "string") return;
    if (message === "ping") {
      try {
        ws.send("pong");
      } catch {}
    }
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    try {
      ws.close();
    } catch {}
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close();
    } catch {}
  }

  private broadcast(): void {
    const msg = JSON.stringify({ type: "state", payload: this.snapshot() });
    for (const ws of this.ctx.getWebSockets()) {
      try {
        ws.send(msg);
      } catch {}
    }
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const stub = env.ROOM.getByName("default");

    if (url.pathname === "/ws") {
      return stub.fetch(request);
    }

    if (url.pathname.startsWith("/api/")) {
      try {
        return await routeApi(request, url, stub);
      } catch (err) {
        const message = err instanceof Error ? err.message : "unknown error";
        return Response.json({ error: message }, { status: 400 });
      }
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;

async function routeApi(
  request: Request,
  url: URL,
  stub: DurableObjectStub<PadelRoom>,
): Promise<Response> {
  const { pathname } = url;
  const method = request.method;

  if (pathname === "/api/state" && method === "GET") {
    return Response.json(await stub.getState());
  }

  if (pathname === "/api/slots" && method === "POST") {
    const body = (await request.json()) as Partial<{
      starts_at: number;
      duration_minutes: number;
      location: string;
      notes: string;
    }>;
    if (typeof body.starts_at !== "number") {
      throw new Error("starts_at must be a unix-ms number");
    }
    const id = await stub.addSlot({
      starts_at: body.starts_at,
      duration_minutes: body.duration_minutes,
      location: body.location ?? null,
      notes: body.notes ?? null,
    });
    return Response.json({ id }, { status: 201 });
  }

  const slotMatch = pathname.match(/^\/api\/slots\/([^/]+)$/);
  if (slotMatch) {
    const id = slotMatch[1];
    if (method === "DELETE") {
      await stub.deleteSlot(id);
      return new Response(null, { status: 204 });
    }
    if (method === "PATCH") {
      const body = (await request.json()) as Partial<SlotRow>;
      await stub.updateSlot(id, body);
      return new Response(null, { status: 204 });
    }
  }

  if (pathname === "/api/availability" && method === "POST") {
    const body = (await request.json()) as {
      slot_id?: string;
      player_name?: string;
      status?: Status | null;
    };
    if (!body.slot_id) throw new Error("slot_id required");
    if (!body.player_name) throw new Error("player_name required");
    if (body.status === null || body.status === undefined) {
      await stub.clearAvailability(body.slot_id, body.player_name);
    } else if (body.status === "yes" || body.status === "no" || body.status === "maybe") {
      await stub.setAvailability(body.slot_id, body.player_name, body.status);
    } else {
      throw new Error("status must be yes, no, maybe, or null");
    }
    return new Response(null, { status: 204 });
  }

  if (pathname === "/api/rename" && method === "POST") {
    const body = (await request.json()) as { from?: string; to?: string };
    if (!body.from || !body.to) throw new Error("from and to required");
    await stub.renamePlayer(body.from, body.to);
    return new Response(null, { status: 204 });
  }

  if (pathname === "/api/settings" && method === "POST") {
    const body = (await request.json()) as { threshold?: number };
    if (typeof body.threshold === "number") {
      await stub.setThreshold(body.threshold);
    }
    return new Response(null, { status: 204 });
  }

  return new Response("not found", { status: 404 });
}
