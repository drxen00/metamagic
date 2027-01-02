import type { FastifyInstance, FastifyRequest } from "fastify";

/**
 * MetaMagic answers 401 only when *its own* session is missing — the web app
 * treats any 401 as "signed out" and redirects to /login. A wrong Plex token,
 * TMDb key or Radarr/Sonarr API key is an upstream problem, so those 401s (and
 * anything that isn't an error status) are reported as 502 Bad Gateway.
 */
export function upstreamStatus(status: number | undefined): number {
  if (!status || status < 400 || status === 401) return 502;
  return status;
}

/** Ids in route params (ratingKey, section id): a number in Plex, 32 hex digits in Jellyfin. */
const SERVER_ID = /^(\d+|[0-9a-f]{32})$/i;
const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Request-level guards that run before any route handler:
 *
 * - CSRF: browsers can only send `application/json` / `image/*` bodies or
 *   custom headers cross-origin after a CORS preflight, which this API never
 *   grants. So a mutation must carry one of those, or the `X-MetaMagic` header
 *   the web app adds. A plain form or `text/plain` POST from another page on
 *   the same host (another self-hosted app, say) is refused.
 * - Ids in the path must look like one, so a crafted id can't add path
 *   segments or a query string to the request MetaMagic makes to the server.
 */
export function registerRequestGuards(app: FastifyInstance): void {
  app.addHook("onRequest", async (req, reply) => {
    if (!MUTATING.has(req.method)) return;
    const type = (req.headers["content-type"] ?? "").split(";")[0].trim().toLowerCase();
    const trusted =
      req.headers["x-metamagic"] !== undefined ||
      type === "application/json" ||
      type.startsWith("image/");
    if (!trusted) {
      return reply.status(403).send({ error: "Request blocked (missing MetaMagic request header)." });
    }
  });

  app.addHook("preValidation", async (req, reply) => {
    const params = (req.params ?? {}) as Record<string, unknown>;
    for (const [key, value] of Object.entries(params)) {
      const isServerId =
        /ratingkey$/i.test(key) ||
        // The route, not the address: "/api/library/%73ections/" is the same page to the router.
        (key === "id" && req.routeOptions.url?.startsWith("/api/library/sections/"));
      if (isServerId && !SERVER_ID.test(String(value))) {
        return reply.status(400).send({ error: `Invalid ${key}.` });
      }
    }
  });
}

// ---------- Login throttling ----------

// Two buckets, because the client address can't be fully trusted: the web
// server forwards a client-supplied X-Forwarded-For untouched. The per-address
// bucket gives an honest user who mistypes a short, personal lockout; the
// global bucket caps guessing for anyone who fakes a new address per attempt.
// Existing sessions keep working during a lockout — only new sign-ins wait.
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILURES_PER_CLIENT = 10;
const MAX_FAILURES_GLOBAL = 50;
const GLOBAL = "*";
const MAX_TRACKED = 10_000;
const failures = new Map<string, { count: number; first: number }>();

/**
 * The client address as best we can tell: the last X-Forwarded-For entry when
 * the request came through the web server on loopback, else the socket
 * address. Only used for the per-client bucket — the global cap doesn't
 * depend on it, so forging it gains nothing.
 */
export function clientIp(req: FastifyRequest): string {
  const fwd = req.headers["x-forwarded-for"];
  const last = (Array.isArray(fwd) ? fwd.join(",") : fwd)?.split(",").pop()?.trim();
  const fromLoopback = req.ip === "127.0.0.1" || req.ip === "::1" || req.ip === "::ffff:127.0.0.1";
  return fromLoopback && last ? last : req.ip;
}

function retryAfter(key: string, max: number): number {
  const entry = failures.get(key);
  if (!entry) return 0;
  const elapsed = Date.now() - entry.first;
  if (elapsed > WINDOW_MS) {
    failures.delete(key);
    return 0;
  }
  return entry.count >= max ? Math.ceil((WINDOW_MS - elapsed) / 1000) : 0;
}

function bump(key: string): void {
  const now = Date.now();
  const entry = failures.get(key);
  if (!entry || now - entry.first > WINDOW_MS) {
    if (failures.size >= MAX_TRACKED) {
      for (const [k, v] of failures) if (now - v.first > WINDOW_MS) failures.delete(k);
      if (failures.size >= MAX_TRACKED) {
        const global = failures.get(GLOBAL);
        failures.clear();
        if (global) failures.set(GLOBAL, global);
      }
    }
    failures.set(key, { count: 1, first: now });
  } else {
    entry.count++;
  }
}

/** Seconds until sign-in may be tried again from this client, or 0. */
export function loginRetryAfter(ip: string): number {
  return Math.max(
    retryAfter(`ip:${ip}`, MAX_FAILURES_PER_CLIENT),
    retryAfter(GLOBAL, MAX_FAILURES_GLOBAL),
  );
}

export function recordLoginFailure(ip: string): void {
  bump(`ip:${ip}`);
  bump(GLOBAL);
}

/** A correct password proves it's the owner: clear both buckets. */
export function clearLoginFailures(ip: string): void {
  failures.delete(`ip:${ip}`);
  failures.delete(GLOBAL);
}
