import { DurableObject } from "cloudflare:workers";
import { ImageResponse } from "workers-og";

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

    if (url.pathname.startsWith("/s/")) {
      return renderSharePage(url, request);
    }

    if (url.pathname.startsWith("/og/")) {
      return renderOgImage(url);
    }

    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;

function renderSharePage(url: URL, request: Request): Response {
  const token = url.pathname.slice(3);
  const unixSec = parseInt(token, 36);
  if (!Number.isFinite(unixSec) || unixSec < 1_000_000_000 || unixSec > 4_000_000_000) {
    return new Response("not found", { status: 404 });
  }
  const startsAt = unixSec * 1000;
  const duration = clampInt(url.searchParams.get("d"), 30, 240, 90);
  const location = (url.searchParams.get("l") || "The Padel Bègles").slice(0, 80);
  const endsAt = startsAt + duration * 60_000;

  const host = request.headers.get("host") ?? url.host;
  const proto = host.startsWith("localhost") || host.startsWith("127.0.0.1") ? "http" : "https";
  const origin = `${proto}://${host}`;

  const date = new Date(startsAt);
  const end = new Date(endsAt);
  const dayLabel = date.toLocaleDateString("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "Europe/Paris",
  });
  const startTime = date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
  const endTime = end.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
  const titleDay = dayLabel.charAt(0).toUpperCase() + dayLabel.slice(1);

  const ogTitle = `🎾 ${titleDay} · ${startTime}`;
  const ogDesc = `${duration} min · ${location} — vote sur ${host}`;
  const shareUrl = `${origin}${url.pathname}${url.search}`;
  const appUrl = `${origin}/`;
  const ogImageUrl = `${origin}/og/${token}${url.search}`;

  const html = `<!doctype html>
<html lang="fr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="theme-color" content="#0c1410">
<title>${escapeHtml(ogTitle)}</title>
<meta property="og:type" content="website">
<meta property="og:title" content="${escapeAttr(ogTitle)}">
<meta property="og:description" content="${escapeAttr(ogDesc)}">
<meta property="og:url" content="${escapeAttr(shareUrl)}">
<meta property="og:site_name" content="Padel">
<meta property="og:locale" content="fr_FR">
<meta property="og:image" content="${escapeAttr(ogImageUrl)}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta property="og:image:alt" content="${escapeAttr(ogTitle)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeAttr(ogTitle)}">
<meta name="twitter:description" content="${escapeAttr(ogDesc)}">
<meta name="twitter:image" content="${escapeAttr(ogImageUrl)}">
<link rel="icon" href="data:image/svg+xml,<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 100 100'><text y='.9em' font-size='90'>🎾</text></svg>">
<style>
  :root { --bg:#0c1410; --surface:#15201a; --line:#243831; --text:#e8f3ec; --muted:#7c8c83; --green:#00d27a; --shadow:0 14px 40px rgba(0,0,0,.45); }
  *{box-sizing:border-box}
  html,body{margin:0;padding:0;background:var(--bg);color:var(--text);font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Inter",system-ui,sans-serif;-webkit-font-smoothing:antialiased;min-height:100dvh}
  main{max-width:520px;margin:0 auto;padding:32px 20px calc(20px + env(safe-area-inset-bottom));display:flex;flex-direction:column;min-height:100dvh}
  .brand{display:flex;align-items:center;gap:10px;font-weight:800;letter-spacing:.08em;font-size:16px;margin-bottom:28px}
  .brand .ball{width:24px;height:24px;border-radius:50%;background:radial-gradient(circle at 35% 35%,#d8ff4a,#b9e83a 60%,#8bbf24);box-shadow:0 0 0 2px var(--bg) inset}
  .card{background:var(--surface);border:1px solid var(--line);border-radius:18px;padding:24px;box-shadow:var(--shadow)}
  .eyebrow{font-size:12px;font-weight:800;letter-spacing:.18em;text-transform:uppercase;color:var(--green);margin-bottom:10px}
  .day{font-size:22px;font-weight:800;letter-spacing:-.01em;margin-bottom:4px}
  .time{font-size:38px;font-weight:800;letter-spacing:-.02em;line-height:1.05;margin-bottom:6px}
  .time .arrow{color:var(--muted);font-weight:600;font-size:22px}
  .meta{color:var(--muted);font-weight:600;font-size:14px;margin-bottom:18px}
  .where{display:flex;align-items:center;gap:8px;color:var(--text);font-size:15px;padding:12px 14px;background:rgba(0,210,122,.06);border:1px solid rgba(0,210,122,.18);border-radius:12px}
  .cta{display:inline-flex;align-items:center;justify-content:center;gap:10px;margin-top:24px;height:54px;border-radius:14px;background:var(--green);color:#042419;font-weight:800;font-size:16px;text-decoration:none;padding:0 22px;box-shadow:0 10px 26px rgba(0,210,122,.25)}
  .cta:active{transform:scale(.98)}
  .foot{margin-top:auto;padding-top:32px;color:var(--muted);font-size:12px;text-align:center}
  .foot a{color:var(--muted)}
</style>
</head>
<body>
<main>
  <div class="brand"><span class="ball"></span><span>PADEL</span></div>
  <div class="card">
    <div class="eyebrow">Créneau partagé</div>
    <div class="day">${escapeHtml(titleDay)}</div>
    <div class="time">${escapeHtml(startTime)} <span class="arrow">→ ${escapeHtml(endTime)}</span></div>
    <div class="meta">${duration} min</div>
    <div class="where">📍 ${escapeHtml(location)}</div>
    <a class="cta" href="${escapeAttr(appUrl)}">Voir tous les créneaux et voter →</a>
  </div>
  <div class="foot">Aucune donnée stockée — toute l'info est dans le lien.</div>
</main>
</body>
</html>`;

  return new Response(html, {
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "public, max-age=300, s-maxage=300",
    },
  });
}

function renderOgImage(url: URL): Response {
  const token = url.pathname.slice(4);
  const unixSec = parseInt(token, 36);
  if (!Number.isFinite(unixSec) || unixSec < 1_000_000_000 || unixSec > 4_000_000_000) {
    return new Response("not found", { status: 404 });
  }
  const startsAt = unixSec * 1000;
  const duration = clampInt(url.searchParams.get("d"), 30, 240, 90);
  const location = (url.searchParams.get("l") || "The Padel Bègles").slice(0, 80);
  const endsAt = startsAt + duration * 60_000;

  const date = new Date(startsAt);
  const end = new Date(endsAt);
  const dayLabel = date.toLocaleDateString("fr-FR", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "Europe/Paris",
  });
  const startTime = date.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
  const endTime = end.toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
  const titleDay = dayLabel.charAt(0).toUpperCase() + dayLabel.slice(1);

  const html = `<div style="display:flex;width:1200px;height:630px;flex-direction:column;background:linear-gradient(135deg,#0c1410 0%,#1a2a22 60%,#0c1410 100%);color:#e8f3ec;padding:64px;font-family:'Inter'">
    <div style="display:flex;align-items:center">
      <div style="display:flex;width:48px;height:48px;border-radius:24px;background:#d8ff4a;margin-right:16px"></div>
      <span style="font-size:28px;font-weight:800;letter-spacing:6px">PADEL</span>
    </div>
    <div style="display:flex;flex-direction:column;margin-top:auto">
      <span style="color:#00d27a;font-size:24px;font-weight:800;letter-spacing:6px;margin-bottom:20px">CRÉNEAU PARTAGÉ</span>
      <span style="color:#e8f3ec;font-size:60px;font-weight:700;line-height:1.05;margin-bottom:12px">${escapeHtml(titleDay)}</span>
      <div style="display:flex;align-items:flex-end;color:#e8f3ec">
        <span style="font-size:128px;font-weight:800;letter-spacing:-3px;line-height:1">${escapeHtml(startTime)}</span>
        <span style="font-size:56px;color:#7c8c83;margin:0 28px 18px 28px">→</span>
        <span style="font-size:80px;font-weight:700;letter-spacing:-2px;line-height:1;color:#7c8c83;padding-bottom:6px">${escapeHtml(endTime)}</span>
      </div>
      <div style="display:flex;align-items:center;margin-top:32px">
        <div style="display:flex;align-items:center;background:rgba(0,210,122,0.14);color:#b8ffd9;border-radius:999px;padding:14px 26px;font-size:30px;font-weight:600;margin-right:16px;border:1px solid rgba(0,210,122,0.32)">${escapeHtml(location)}</div>
        <div style="display:flex;background:rgba(255,255,255,0.06);color:#7c8c83;border-radius:999px;padding:14px 26px;font-size:30px;font-weight:600">${duration} min</div>
      </div>
    </div>
  </div>`;

  return new ImageResponse(html, {
    width: 1200,
    height: 630,
    format: "png",
    headers: {
      "cache-control": "public, max-age=31536000, immutable",
    },
  });
}

function clampInt(raw: string | null, min: number, max: number, fallback: number): number {
  if (!raw) return fallback;
  const n = parseInt(raw, 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
}
function escapeAttr(s: string): string {
  return escapeHtml(s);
}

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
