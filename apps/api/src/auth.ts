import crypto from "node:crypto";
import { promisify } from "node:util";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { credentialsSchema, changePasswordSchema } from "@metamagic/shared";
import type { AuthStatus } from "@metamagic/shared";
import {
  createSession,
  createUser,
  deleteOtherSessions,
  deleteSession,
  getSessionUserId,
  getUserById,
  getUserByName,
  updateUserPassword,
  userCount,
} from "./db.js";
import { count } from "./count.js";
import { clearLoginFailures, clientIp, loginRetryAfter, recordLoginFailure } from "./security.js";

export const SESSION_COOKIE = "metamagic_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1 };
const KEY_LEN = 64;

// Async scrypt: the sync version blocks the event loop (~25ms per attempt), so
// a burst of login attempts would stall every other request.
const scrypt = promisify(crypto.scrypt) as (
  password: string,
  salt: Buffer,
  keylen: number,
  options: crypto.ScryptOptions,
) => Promise<Buffer>;

async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password, salt, KEY_LEN, SCRYPT_PARAMS);
  return `scrypt$${SCRYPT_PARAMS.N}$${SCRYPT_PARAMS.r}$${SCRYPT_PARAMS.p}$${salt.toString("hex")}$${hash.toString("hex")}`;
}

async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const [, n, r, p, saltHex, hashHex] = parts;
  const expected = Buffer.from(hashHex, "hex");
  const actual = await scrypt(password, Buffer.from(saltHex, "hex"), expected.length, {
    N: Number(n),
    r: Number(r),
    p: Number(p),
  });
  return crypto.timingSafeEqual(actual, expected);
}

/**
 * Checked when the username doesn't exist, so a wrong username takes as long
 * as a wrong password and response timing can't reveal which names are valid.
 */
const DUMMY_HASH = hashPassword(crypto.randomBytes(16).toString("hex"));

function hashToken(token: string): string {
  return crypto.createHash("sha256").update(token).digest("hex");
}

function issueSession(reply: FastifyReply, userId: number): void {
  const token = crypto.randomBytes(32).toString("hex");
  createSession(hashToken(token), userId, Date.now() + SESSION_TTL_MS);
  reply.setCookie(SESSION_COOKIE, token, {
    path: "/",
    httpOnly: true,
    sameSite: "lax",
    maxAge: SESSION_TTL_MS / 1000,
  });
}

export function sessionUserId(req: FastifyRequest): number | undefined {
  const token = req.cookies[SESSION_COOKIE];
  if (!token) return undefined;
  return getSessionUserId(hashToken(token));
}

/** Paths reachable without a session. */
const PUBLIC_PATHS = ["/api/health", "/api/auth/"];

export function registerAuth(app: FastifyInstance): void {
  app.addHook("onRequest", async (req, reply) => {
    const url = req.url.split("?")[0];
    if (PUBLIC_PATHS.some((p) => (p.endsWith("/") ? url.startsWith(p) : url === p))) return;
    if (sessionUserId(req) === undefined) {
      // `code` lets the web app tell "your session ended" apart from any other 401.
      return reply.status(401).send({ error: "Not authenticated", code: "unauthenticated" });
    }
  });

  app.get("/api/auth/status", async (req): Promise<AuthStatus> => {
    const setupRequired = userCount() === 0;
    const userId = sessionUserId(req);
    const user = userId !== undefined ? getUserById(userId) : undefined;
    return {
      setupRequired,
      authenticated: !!user,
      username: user?.username,
    };
  });

  // Credentials are tiny; don't parse megabytes on unauthenticated routes.
  const authBody = { bodyLimit: 16 * 1024 };

  app.post("/api/auth/setup", authBody, async (req, reply) => {
    if (userCount() > 0) {
      return reply.status(403).send({ error: "Setup has already been completed." });
    }
    const input = credentialsSchema.parse(req.body);
    const passHash = await hashPassword(input.password);
    // Re-check after the await: two racing setup requests must not both win.
    if (userCount() > 0) {
      return reply.status(403).send({ error: "Setup has already been completed." });
    }
    createUser(input.username, passHash);
    const user = getUserByName(input.username)!;
    issueSession(reply, user.id);
    return { ok: true };
  });

  /** Counts as a wrong password until it proves right, or guesses sent all at once would slip past the limit. */
  const mayTryPassword = (ip: string, reply: FastifyReply): boolean => {
    const retryAfter = loginRetryAfter(ip);
    if (retryAfter > 0) {
      reply.header("Retry-After", String(retryAfter));
      reply.status(429).send({
        error: `Too many wrong passwords. Try again in ${count(Math.ceil(retryAfter / 60), "minute")}.`,
      });
      return false;
    }
    recordLoginFailure(ip);
    return true;
  };

  app.post("/api/auth/login", authBody, async (req, reply) => {
    const ip = clientIp(req);
    const input = credentialsSchema.parse(req.body);
    if (!mayTryPassword(ip, reply)) return reply;
    const user = getUserByName(input.username);
    const ok = await verifyPassword(input.password, user?.pass_hash ?? (await DUMMY_HASH));
    if (!user || !ok) {
      return reply.status(401).send({ error: "Wrong username or password." });
    }
    clearLoginFailures(ip);
    issueSession(reply, user.id);
    return { ok: true };
  });

  app.post("/api/auth/logout", async (req, reply) => {
    const token = req.cookies[SESSION_COOKIE];
    if (token) deleteSession(hashToken(token));
    reply.clearCookie(SESSION_COOKIE, { path: "/" });
    return { ok: true };
  });

  app.post("/api/auth/password", authBody, async (req, reply) => {
    const userId = sessionUserId(req);
    if (userId === undefined) {
      return reply.status(401).send({ error: "Not authenticated", code: "unauthenticated" });
    }
    const input = changePasswordSchema.parse(req.body);
    const user = getUserById(userId)!;
    const ip = clientIp(req);
    if (!mayTryPassword(ip, reply)) return reply;
    if (!(await verifyPassword(input.currentPassword, user.pass_hash))) {
      return reply.status(403).send({ error: "Current password is incorrect." });
    }
    clearLoginFailures(ip);
    updateUserPassword(userId, await hashPassword(input.newPassword));
    // Sign out every other browser: a password change should cut off anyone
    // who had the old one. This browser stays signed in.
    deleteOtherSessions(userId, hashToken(req.cookies[SESSION_COOKIE]!));
    return { ok: true };
  });
}
