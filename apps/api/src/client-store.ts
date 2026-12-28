import type { FastifyBaseLogger } from "fastify";
import { connectedServers, getConnection, onServer } from "./db.js";
import type { MediaServer } from "./media-server.js";
import type { PlexConnectionInput, ServerKind } from "@metamagic/shared";
import { JellyfinClient } from "./jellyfin.js";
import { PlexClient, PlexError } from "./plex.js";

export function connect(
  { kind, url, token }: PlexConnectionInput,
  machineIdentifier?: string,
): MediaServer {
  return kind === "jellyfin" ? new JellyfinClient(url, token) : new PlexClient(url, token, machineIdentifier);
}

const cached = new Map<ServerKind, { client: MediaServer; url: string; token: string }>();

/** The client for the current server (see onServer), or null if none is connected. */
export function plexClient(): MediaServer | null {
  const conn = getConnection();
  if (!conn) return null;
  let known = cached.get(conn.kind);
  if (known?.url !== conn.url || known.token !== conn.token) {
    known = {
      client: connect(conn, conn.machineIdentifier),
      url: conn.url,
      token: conn.token,
    };
    cached.set(conn.kind, known);
  }
  return known.client;
}

/** Do something on each connected server in turn. One that fails doesn't stop the next. */
export async function eachServer(
  log: FastifyBaseLogger,
  run: (client: MediaServer) => Promise<void>,
): Promise<void> {
  for (const kind of connectedServers()) {
    await onServer(kind, async () => {
      const client = plexClient();
      if (client) await run(client);
    }).catch((err: unknown) => log.error({ err, kind }, "background work threw"));
  }
}

export function requirePlex(): MediaServer {
  const client = plexClient();
  if (!client) {
    throw new PlexError("No media server is connected. Add yours in Settings.", 428);
  }
  return client;
}
