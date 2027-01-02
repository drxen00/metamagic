import Fastify from "fastify";
import cookie from "@fastify/cookie";
import {
  collectionItemsSchema,
  createCollectionSchema,
  libraryQuerySchema,
  plexConnectionInputSchema,
} from "@metamagic/shared";
import { SERVER_HEADER, SERVER_KINDS } from "@metamagic/shared";
import type { ConnectionStatus, DashboardData } from "@metamagic/shared";
import { HOST, PORT } from "./env.js";
import {
  connectedServers,
  countCuratedPosters,
  currentServer,
  deleteConnection,
  getConnection,
  listRules,
  listRuns,
  onServer,
  saveConnection,
} from "./db.js";
import type { MediaServer } from "./media-server.js";
import { PlexError } from "./plex.js";
import { mapLimit } from "./map-limit.js";
import { presetSwitches } from "./automations.js";
import { mediuxAutoSyncEnabled } from "./mediux-sync.js";
import { connect, plexClient, requirePlex } from "./client-store.js";
import { registerAuth } from "./auth.js";
import { registerEditingRoutes } from "./routes-editing.js";
import { registerRuleRoutes } from "./routes-rules.js";
import { registerOverlayRoutes } from "./routes-overlays.js";
import { registerArrRoutes } from "./routes-arr.js";
import { registerSmartRoutes } from "./smart.js";
import { startScheduler } from "./scheduler.js";
import { recordActivity } from "./activity.js";
import { TmdbError } from "./tmdb.js";
import { ListError } from "./lists.js";
import { MediuxError } from "./mediux.js";
import { ArrError } from "./arr.js";
import { count } from "./count.js";
import { registerRequestGuards, upstreamStatus } from "./security.js";

const app = Fastify({ logger: { level: "info" }, bodyLimit: 20 * 1024 * 1024 });

// Keep the process alive no matter what. A single stray rejection (a flaky
// Plex/TMDb/MediUX fetch, a background job, sharp) must never kill the API —
// the container entrypoint exits when this process dies, taking the whole app
// down until a manual restart. Log and carry on instead.
process.on("unhandledRejection", (reason) => {
  app.log.error({ reason }, "unhandled promise rejection (ignored)");
});
process.on("uncaughtException", (err) => {
  app.log.error({ err }, "uncaught exception (ignored)");
});

await app.register(cookie);

// Raw image bodies for poster uploads
app.addContentTypeParser(/^image\//, { parseAs: "buffer" }, (_req, body, done) => {
  done(null, body);
});

app.setErrorHandler((err: unknown, _req, reply) => {
  if (
    err instanceof PlexError ||
    err instanceof TmdbError ||
    err instanceof ArrError ||
    err instanceof ListError
  ) {
    return reply.status(upstreamStatus(err.status)).send({ error: err.message });
  }
  const e = err as {
    validation?: unknown;
    name?: string;
    message?: string;
    statusCode?: number;
    issues?: { message: string; path?: (string | number)[] }[];
  };
  if (e.validation || e.name === "ZodError") {
    // Surface the first issue in plain language — raw Zod JSON is unreadable
    // in a form error, which is exactly where these land.
    const issue = e.issues?.[0];
    const field = issue?.path?.filter((p) => typeof p === "string").join(".");
    const message = issue
      ? field
        ? `${field}: ${issue.message}`
        : issue.message
      : (e.message ?? "Invalid request");
    return reply.status(400).send({ error: message });
  }
  if (err instanceof MediuxError) {
    return reply.status(400).send({ error: err.message });
  }
  // Fastify's own client errors (malformed JSON, empty body, too large,
  // unsupported content type) carry a 4xx statusCode — keep it, don't 500.
  if (typeof e.statusCode === "number" && e.statusCode >= 400 && e.statusCode < 500) {
    return reply.status(e.statusCode).send({ error: e.message ?? "Bad request" });
  }
  app.log.error(err);
  return reply.status(500).send({ error: "Internal server error" });
});

registerRequestGuards(app);
registerAuth(app);

// Last before the handler, so all of it runs for the server picked in the web app. If that one was
// disconnected since, the request fails: it must never land on the other server.
app.addHook("preHandler", (req, _reply, done) => {
  onServer(SERVER_KINDS.find((k) => k === req.headers[SERVER_HEADER]), done);
});

registerEditingRoutes(app);
registerRuleRoutes(app);
registerOverlayRoutes(app);
registerArrRoutes(app);
registerSmartRoutes(app);

app.get("/api/health", async () => ({ status: "ok", app: "metamagic" }));

// ---------- Settings ----------

function connectionStatus(kind = currentServer()): ConnectionStatus {
  const servers = connectedServers().flatMap((k) => {
    const conn = getConnection(k);
    if (!conn) return [];
    const { url, serverName, machineIdentifier = "", serverVersion: version = "" } = conn;
    return { kind: k, url, name: serverName ?? "Media server", machineIdentifier, version };
  });
  return { connected: servers.length > 0, server: servers.find((s) => s.kind === kind), servers };
}

app.get("/api/settings/connection", async () => connectionStatus());

app.post("/api/settings/connection/test", async (req) => {
  const input = plexConnectionInputSchema.parse(req.body);
  const client = connect(input);
  const server = await client.identity();
  const sections = await client.sections();
  return { server, sections };
});

app.put("/api/settings/connection", async (req) => {
  const input = plexConnectionInputSchema.parse(req.body);
  const client = connect(input);
  const server = await client.identity();
  saveConnection({
    kind: input.kind,
    url: input.url,
    token: input.token,
    serverName: server.name,
    machineIdentifier: server.machineIdentifier,
    serverVersion: server.version,
  });
  return connectionStatus(input.kind);
});

app.delete<{ Params: { kind: string } }>("/api/settings/connection/:kind", async (req, reply) => {
  const kind = SERVER_KINDS.find((k) => k === req.params.kind);
  if (!kind) return reply.status(400).send({ error: "Unknown server." });
  deleteConnection(kind);
  return onServer(undefined, () => connectionStatus());
});

// ---------- Dashboard ----------

const WEEKS = 52;
const WEEK_S = 7 * 86400;

/** Buckets Plex addedAt times (seconds) into weekly counts, oldest first; the last bucket ends now. */
function weeklyCounts(addedAt: number[], nowS: number, weeks = WEEKS): number[] {
  const out = new Array<number>(weeks).fill(0);
  for (const t of addedAt) {
    const ago = Math.floor((nowS - t) / WEEK_S);
    if (ago >= 0 && ago < weeks) out[weeks - 1 - ago]++;
  }
  return out;
}

// Paging a year of additions is the slow part of the dashboard, so it's reused for a while.
let addedCache: { key: string; at: number; weeks: number[] } | undefined;
const ADDED_TTL_MS = 10 * 60_000;
// shortcut: stops after this many titles per library, enough for a year of additions on any home server.
const ADDED_MAX_PER_SECTION = 5000;

async function addedByWeek(
  client: MediaServer,
  key: string,
  sectionIds: string[],
): Promise<number[]> {
  if (addedCache?.key === key && Date.now() - addedCache.at < ADDED_TTL_MS) return addedCache.weeks;
  const times: number[] = [];
  await Promise.all(
    sectionIds.map(async (id) => {
      const page = async (offset: number) => {
        const { items, totalSize } = await client.sectionItems(id, {
          offset,
          limit: 500,
          sort: "addedAt:desc",
          addedWithinDays: WEEKS * 7,
          excludeCollections: true,
        });
        for (const it of items) if (it.addedAt) times.push(it.addedAt);
        return totalSize;
      };
      const total = Math.min(await page(0), ADDED_MAX_PER_SECTION);
      const rest: number[] = [];
      for (let o = 500; o < total; o += 500) rest.push(o);
      await mapLimit(rest, 4, page);
    }),
  );
  const weeks = weeklyCounts(times, Math.floor(Date.now() / 1000));
  addedCache = { key, at: Date.now(), weeks };
  return weeks;
}

app.get("/api/dashboard", async (): Promise<DashboardData> => {
  const client = plexClient();
  const conn = getConnection();
  if (!client || !conn) return { connected: false, sections: [], collectionCount: 0 };

  const sections = await client.sections();
  const [counts, collections, added] = await Promise.all([
    Promise.all(sections.map((s) => client.sectionCount(s.id).catch(() => 0))),
    client.collections().catch(() => []),
    addedByWeek(
      client,
      conn.url,
      sections.map((s) => s.id),
    ).catch(() => undefined),
  ]);
  // Everything with a switch on the Automations page.
  const automations = [mediuxAutoSyncEnabled(), ...presetSwitches(), ...listRules().map((r) => r.enabled)];
  return {
    curatedCount: countCuratedPosters(),
    rules: { enabled: automations.filter(Boolean).length, total: automations.length },
    recentRuns: listRuns(24).map((r) => ({ status: r.status, startedAt: r.startedAt })),
    addedByWeek: added,
    connected: true,
    server: conn.serverName
      ? {
          kind: conn.kind,
          name: conn.serverName,
          machineIdentifier: conn.machineIdentifier ?? "",
          version: conn.serverVersion ?? "",
        }
      : undefined,
    sections: sections.map((s, i) => ({ ...s, count: counts[i] })),
    collectionCount: collections.length,
  };
});

// ---------- Library ----------

app.get("/api/library/sections", async () => requirePlex().sections());

app.get<{ Params: { id: string } }>("/api/library/sections/:id/items", async (req) => {
  const q = libraryQuerySchema.parse(req.query);
  return requirePlex().sectionItems(req.params.id, q);
});

app.get<{ Params: { ratingKey: string } }>("/api/library/items/:ratingKey", async (req) => {
  const client = requirePlex();
  const [item] = await client.withCollections([await client.item(req.params.ratingKey)]);
  return item;
});

// ---------- Collections ----------

app.get<{ Querystring: { sectionId?: string } }>("/api/collections", async (req) =>
  requirePlex().collections(req.query.sectionId),
);

app.get<{ Params: { ratingKey: string } }>("/api/collections/:ratingKey/items", async (req) =>
  requirePlex().collectionChildren(req.params.ratingKey),
);

app.post("/api/collections", async (req) => {
  const input = createCollectionSchema.parse(req.body);
  const client = requirePlex();
  const sections = await client.sections();
  const section = sections.find((s) => s.id === input.sectionId);
  if (!section) throw new PlexError(`Library section ${input.sectionId} not found`, 404);
  const created = await client.createCollection(
    input.sectionId,
    section.type,
    input.title,
    input.itemRatingKeys,
  );
  recordActivity({
    kind: "collection-created",
    title: `Created collection “${input.title}”`,
    detail: `${count(input.itemRatingKeys.length, "item")}`,
    status: "ok",
    trigger: "manual",
  });
  return created;
});

app.post<{ Params: { ratingKey: string } }>("/api/collections/:ratingKey/items", async (req) => {
  const input = collectionItemsSchema.parse(req.body);
  const client = requirePlex();
  await client.addToCollection(req.params.ratingKey, input.itemRatingKeys);
  const coll = await client.item(req.params.ratingKey).catch(() => undefined);
  recordActivity({
    kind: "collection-updated",
    title: coll?.title ?? "Collection",
    detail: `added ${count(input.itemRatingKeys.length, "item")}`,
    status: "ok",
    trigger: "manual",
  });
  return { ok: true };
});

app.delete<{ Params: { ratingKey: string; itemRatingKey: string } }>(
  "/api/collections/:ratingKey/items/:itemRatingKey",
  async (req) => {
    const client = requirePlex();
    const coll = await client.item(req.params.ratingKey).catch(() => undefined);
    await client.removeFromCollection(req.params.ratingKey, req.params.itemRatingKey);
    recordActivity({
      kind: "collection-updated",
      title: coll?.title ?? "Collection",
      detail: "removed an item",
      status: "ok",
      trigger: "manual",
    });
    return { ok: true };
  },
);

app.delete<{ Params: { ratingKey: string } }>("/api/collections/:ratingKey", async (req) => {
  const client = requirePlex();
  const coll = await client.item(req.params.ratingKey).catch(() => undefined);
  await client.deleteCollection(req.params.ratingKey);
  recordActivity({
    kind: "collection-deleted",
    title: `Deleted collection “${coll?.title ?? req.params.ratingKey}”`,
    status: "ok",
    trigger: "manual",
  });
  return { ok: true };
});

// ---------- Image proxy (token never reaches the browser) ----------

app.get<{ Querystring: { path?: string; w?: string; h?: string } }>(
  "/api/image",
  async (req, reply) => {
    const { path: imagePath, w, h } = req.query;
    // Must be a path on the media server. Reject protocol-relative ("//host") and any
    // absolute URL so the proxy can't be pointed at another host.
    // Backslashes are rejected too: URL parsers treat "/\host" like "//host".
    if (
      !imagePath ||
      !imagePath.startsWith("/") ||
      imagePath.startsWith("//") ||
      imagePath.includes("\\")
    ) {
      return reply.status(400).send({ error: "Missing or invalid image path" });
    }
    // Plex is asked to upscale, so an unbounded size would make it render a
    // gigantic image. Clamp to something sane (posters are ≤ ~1000px wide).
    const size = (v: string | undefined, fallback: number) => {
      const n = Math.round(Number(v ?? fallback));
      return Number.isFinite(n) ? Math.min(Math.max(n, 16), 2000) : fallback;
    };
    // An <img> can't say which server it's for, but the path can.
    const client = onServer(imagePath.startsWith("/Items/") ? "jellyfin" : "plex", requirePlex);
    const url = client.imageUrl(imagePath, size(w, 300), size(h, 450));
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) {
      return reply.status(upstreamStatus(res.status)).send({ error: "Image fetch failed" });
    }
    const type = res.headers.get("content-type") ?? "image/jpeg";
    // An SVG can hold scripts, and opened on its own it would run them as MetaMagic.
    if (!type.startsWith("image/") || type.includes("svg")) {
      return reply.status(502).send({ error: "Your media server did not return an image" });
    }
    reply.header("Content-Type", type);
    reply.header("X-Content-Type-Options", "nosniff");
    // private: these come from a signed-in session; shared caches must not keep them.
    reply.header("Cache-Control", "private, max-age=86400");
    return reply.send(Buffer.from(await res.arrayBuffer()));
  },
);

app
  .listen({ port: PORT, host: HOST })
  .then(() => {
    app.log.info(`MetaMagic API on :${PORT}`);
    startScheduler(app.log);
  })
  .catch((err) => {
    app.log.error(err);
    process.exit(1);
  });
