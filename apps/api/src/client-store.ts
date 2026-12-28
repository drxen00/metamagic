import { getConnection } from "./db.js";
import type { MediaServer } from "./media-server.js";
import type { PlexConnectionInput } from "@metamagic/shared";
import { JellyfinClient } from "./jellyfin.js";
import { PlexClient, PlexError } from "./plex.js";

export function connect(
  { kind, url, token }: PlexConnectionInput,
  machineIdentifier?: string,
): MediaServer {
  return kind === "jellyfin" ? new JellyfinClient(url, token) : new PlexClient(url, token, machineIdentifier);
}

let cached: { client: MediaServer; url: string; token: string } | null = null;

/** The client for the stored connection, or null if not configured. */
export function plexClient(): MediaServer | null {
  const conn = getConnection();
  if (!conn) {
    cached = null;
    return null;
  }
  if (!cached || cached.client.kind !== conn.kind || cached.url !== conn.url || cached.token !== conn.token) {
    cached = {
      client: connect(conn, conn.machineIdentifier),
      url: conn.url,
      token: conn.token,
    };
  }
  return cached.client;
}

export function requirePlex(): MediaServer {
  const client = plexClient();
  if (!client) {
    throw new PlexError("No media server is connected. Add yours in Settings.", 428);
  }
  return client;
}
