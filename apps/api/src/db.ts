import { AsyncLocalStorage } from "node:async_hooks";
import Database from "better-sqlite3";
import path from "node:path";
import type {
  ActivityEvent,
  Badge,
  BarSide,
  MediuxWatch,
  OverlayPreset,
  OverlayPresetInput,
  OverlayStyle,
  Rule,
  RuleInput,
  RuleRun,
  RuleSource,
  RunStatus,
  ServerKind,
} from "@metamagic/shared";
import { CONFIG_DIR } from "./env.js";
import { encrypt, decrypt } from "./crypto.js";

const db = new Database(path.join(CONFIG_DIR, "metamagic.db"));
db.pragma("journal_mode = WAL");
// Safe with WAL, and it saves a disk flush on every write (a library scan makes thousands).
db.pragma("synchronous = NORMAL");

db.exec(`
  CREATE TABLE IF NOT EXISTS plex_connection (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    url TEXT NOT NULL,
    token_enc TEXT NOT NULL,
    server_name TEXT,
    machine_identifier TEXT,
    server_version TEXT,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    pass_hash TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value_enc TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS collection_links (
    rating_key TEXT PRIMARY KEY,
    tmdb_collection_id INTEGER NOT NULL,
    tmdb_collection_name TEXT NOT NULL,
    linked_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS artwork_sources (
    rating_key TEXT NOT NULL,
    kind TEXT NOT NULL,
    source TEXT NOT NULL,
    label TEXT NOT NULL,
    url TEXT,
    applied_at INTEGER NOT NULL,
    PRIMARY KEY (rating_key, kind)
  );

  CREATE TABLE IF NOT EXISTS rules (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    require_approval INTEGER NOT NULL DEFAULT 0,
    section_id TEXT NOT NULL,
    source_json TEXT NOT NULL,
    collection_title TEXT NOT NULL,
    collection_rating_key TEXT,
    add_matching INTEGER NOT NULL DEFAULT 1,
    remove_strays INTEGER NOT NULL DEFAULT 0,
    mediux_yaml TEXT,
    schedule TEXT NOT NULL DEFAULT 'daily',
    last_run_at INTEGER,
    last_result TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS rule_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    rule_id INTEGER NOT NULL,
    rule_name TEXT NOT NULL,
    started_at INTEGER NOT NULL,
    status TEXT NOT NULL,
    trigger TEXT NOT NULL,
    added_count INTEGER NOT NULL DEFAULT 0,
    removed_count INTEGER NOT NULL DEFAULT 0,
    error TEXT,
    log_json TEXT NOT NULL DEFAULT '[]',
    pending_json TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_rule_runs_started ON rule_runs(started_at DESC);

  /* Jellyfin has no smart collections, so MetaMagic keeps their filters. */
  CREATE TABLE IF NOT EXISTS jellyfin_smart_collections (
    rating_key TEXT PRIMARY KEY,
    section_id TEXT NOT NULL,
    query TEXT NOT NULL
  );

  /* Titles taken out of a Jellyfin collection to go back in at another place. */
  CREATE TABLE IF NOT EXISTS jellyfin_moves (
    rating_key TEXT PRIMARY KEY,
    item_keys TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS overlay_presets (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    badges_json TEXT NOT NULL,
    created_at INTEGER NOT NULL
  );

  /* The untouched poster, saved before the first overlay is burned in, so
     overlays are always composited from the original and can be undone. */
  CREATE TABLE IF NOT EXISTS original_artwork (
    rating_key TEXT PRIMARY KEY,
    file_name TEXT NOT NULL,
    content_type TEXT NOT NULL,
    saved_at INTEGER NOT NULL
  );

  /* What each poster in an overlaid library shows, to redraw only what changed:
     a fingerprint of the design and its labels, and the poster as Plex listed it
     afterwards (its address, and the key of the one we uploaded, if any). */
  CREATE TABLE IF NOT EXISTS overlay_state (
    rating_key TEXT PRIMARY KEY,
    hash TEXT NOT NULL,
    thumb TEXT,
    poster TEXT
  );

  /* Retired (0.30.0): collections that had a streaming logo stamped on their
     poster. Kept only so the one-time cleanup can restore the clean poster
     (base_file) — see collection-logo.ts. */
  CREATE TABLE IF NOT EXISTS collection_logos (
    rating_key TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    region TEXT NOT NULL,
    base_file TEXT,
    base_content_type TEXT,
    stamped_hash TEXT,
    updated_at INTEGER NOT NULL
  );

  /* Cached TMDb movie → collection lookups so repeat discovery scans are cheap */
  CREATE TABLE IF NOT EXISTS tmdb_movie_cache (
    tmdb_id TEXT PRIMARY KEY,
    collection_id INTEGER,
    collection_name TEXT,
    fetched_at INTEGER NOT NULL
  );

  /* Cached TMDb top-billed cast per movie, for actor-collection suggestions */
  CREATE TABLE IF NOT EXISTS tmdb_cast_cache (
    tmdb_id TEXT PRIMARY KEY,
    cast_json TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
  );

  /* Cached TMDb watch-provider lookups (per title + region) for auto logo overlays */
  CREATE TABLE IF NOT EXISTS tmdb_provider_cache (
    key TEXT PRIMARY KEY,
    providers TEXT NOT NULL,
    fetched_at INTEGER NOT NULL
  );

  /* TMDb ids MetaMagic has already auto-requested from Radarr, so an auto
     sweep never re-requests the same movie. */
  CREATE TABLE IF NOT EXISTS arr_requested (
    tmdb_id TEXT PRIMARY KEY,
    requested_at INTEGER NOT NULL
  );

  /* A rolling log of things MetaMagic did (auto-syncs, applies, overlays…),
     shown on the Activity page alongside rule runs. */
  CREATE TABLE IF NOT EXISTS activity_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    ts INTEGER NOT NULL,
    kind TEXT NOT NULL,
    title TEXT NOT NULL,
    detail TEXT,
    status TEXT NOT NULL,
    trigger TEXT,
    url TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_activity_ts ON activity_events(ts DESC);

  /* Collections/shows whose MediUX set we remember, for auto-sync of new
     content. Created when a MediUX set is applied from the item's picker. */
  CREATE TABLE IF NOT EXISTS mediux_watches (
    rating_key TEXT PRIMARY KEY,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    thumb TEXT,
    tmdb_id TEXT,
    yaml TEXT NOT NULL,
    set_url TEXT,
    enabled INTEGER NOT NULL DEFAULT 1,
    last_signature TEXT,
    last_synced_at INTEGER,
    last_result TEXT,
    created_at INTEGER,
    updated_at INTEGER NOT NULL
  );

  /* Images that still have to come, because MediUX asked for a long pause. */
  CREATE TABLE IF NOT EXISTS mediux_retry (
    rating_key TEXT NOT NULL,
    kind TEXT NOT NULL,
    url TEXT NOT NULL,
    section_id TEXT,
    item_type TEXT NOT NULL,
    label TEXT NOT NULL,
    origin_url TEXT,
    PRIMARY KEY (rating_key, kind)
  );
`);

// Lightweight migrations for columns added after a table first shipped.
function ensureColumn(table: string, column: string, ddl: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  if (!cols.some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
}
ensureColumn("activity_events", "url", "url TEXT");
// The MediUX image put there, and what the server calls the result.
ensureColumn("artwork_sources", "image", "image TEXT");
ensureColumn("artwork_sources", "shown", "shown TEXT");
// Empty on rows from before 1.3.2: nobody knows which server those were on.
ensureColumn("activity_events", "server", "server TEXT");
// The table is older than Jellyfin support, hence its name.
ensureColumn("plex_connection", "kind", "kind TEXT NOT NULL DEFAULT 'plex'");

// Up to 1.0 there was one connection, in plex_connection. It's copied once, so going back a version still works.
if (!db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'server_connections'").get()) {
  db.exec(`
    BEGIN;
    CREATE TABLE server_connections (
      kind TEXT PRIMARY KEY,
      url TEXT NOT NULL,
      token_enc TEXT NOT NULL,
      server_name TEXT,
      machine_identifier TEXT,
      server_version TEXT,
      updated_at INTEGER NOT NULL
    );
    INSERT INTO server_connections
      SELECT kind, url, token_enc, server_name, machine_identifier, server_version, updated_at FROM plex_connection;
    -- What was switched on for Jellyfin stays on for Jellyfin only, see serverKey().
    UPDATE app_settings SET key = key || '_jellyfin'
      WHERE key IN ('mediux_autosync', 'mediux_sync_mode', 'mediux_last_check', 'automations_paused')
        AND EXISTS (SELECT 1 FROM plex_connection WHERE kind = 'jellyfin');
    COMMIT;
  `);
}
// Production companies ride along with the cached movie → collection lookup
// (same TMDb call), for the library scan's studio suggestions.
ensureColumn("tmdb_movie_cache", "companies_json", "companies_json TEXT");
ensureColumn("mediux_watches", "created_at", "created_at INTEGER");
ensureColumn("mediux_watches", "thumb", "thumb TEXT");
// Plex's key for the saved poster, so a restore can pick the very same one again.
ensureColumn("original_artwork", "poster_key", "poster_key TEXT");
ensureColumn("rules", "keep_order", "keep_order INTEGER NOT NULL DEFAULT 0");
// A show can track a second MediUX set just for episode title cards.
ensureColumn("mediux_watches", "episodes_yaml", "episodes_yaml TEXT");
ensureColumn("mediux_watches", "episodes_set_url", "episodes_set_url TEXT");
ensureColumn("overlay_presets", "style", "style TEXT NOT NULL DEFAULT 'classic'");
ensureColumn("overlay_presets", "bar", "bar TEXT NOT NULL DEFAULT 'bottom'");
ensureColumn("overlay_state", "preset_id", "preset_id INTEGER");
// MediUX moved to mediux.io with the same ids; its old links no longer resolve.
db.exec(`
  UPDATE mediux_watches SET
    set_url = replace(set_url, 'mediux.pro/sets/', 'mediux.io/sets/'),
    episodes_set_url = replace(episodes_set_url, 'mediux.pro/sets/', 'mediux.io/sets/');
  UPDATE artwork_sources
    SET url = 'https://img.mediux.io/assets/jpg/' || substr(url, 31, 36) || '.jpg'
    WHERE url LIKE 'https://api.mediux.pro/assets/%';
  UPDATE artwork_sources SET url = replace(url, 'mediux.pro/', 'mediux.io/')
    WHERE source = 'mediux' AND url LIKE '%mediux.pro/%';
`);

// Saved before 1.3.2, never used: MediUX needs no token for what MetaMagic reads.
db.exec("DELETE FROM app_settings WHERE key = 'mediux_token'");

/** Point saved sets at an image's new MediUX link. */
export function replaceMediuxLink(from: string, to: string): void {
  db.prepare(
    "UPDATE mediux_watches SET yaml = replace(yaml, @from, @to), episodes_yaml = replace(episodes_yaml, @from, @to)",
  ).run({ from, to });
  db.prepare("UPDATE rules SET mediux_yaml = replace(mediux_yaml, @from, @to)").run({ from, to });
}

export interface StoredConnection {
  kind: ServerKind;
  url: string;
  token: string;
  serverName?: string;
  machineIdentifier?: string;
  serverVersion?: string;
}

const activeServer = new AsyncLocalStorage<ServerKind | undefined>();

/** Run something for one server: everything it calls or starts, background jobs too, works with that one. */
export const onServer = <T>(kind: ServerKind | undefined, run: () => T): T => activeServer.run(kind, run);

/** The connected servers, Plex first. */
export function connectedServers(): ServerKind[] {
  const rows = db.prepare("SELECT kind FROM server_connections ORDER BY kind DESC").all() as { kind: ServerKind }[];
  return rows.map((r) => r.kind);
}

/** The server this is for: see onServer(). Otherwise the first one connected. */
export const currentServer = (): ServerKind | undefined => activeServer.getStore() ?? connectedServers()[0];

/** Whose id this is: Jellyfin's are 32 characters, Plex's are short numbers. */
export const serverOf = (id: string): ServerKind => (id.length === 32 ? "jellyfin" : "plex");

export function getConnection(kind = currentServer()): StoredConnection | null {
  const row = db
    .prepare("SELECT * FROM server_connections WHERE kind = ?")
    .get(kind ?? null) as
    | {
        kind: ServerKind;
        url: string;
        token_enc: string;
        server_name?: string;
        machine_identifier?: string;
        server_version?: string;
      }
    | undefined;
  if (!row) return null;
  return {
    kind: row.kind,
    url: row.url,
    token: decrypt(row.token_enc),
    serverName: row.server_name ?? undefined,
    machineIdentifier: row.machine_identifier ?? undefined,
    serverVersion: row.server_version ?? undefined,
  };
}

export function saveConnection(conn: StoredConnection): void {
  db.prepare(
    `INSERT INTO server_connections (kind, url, token_enc, server_name, machine_identifier, server_version, updated_at)
     VALUES (@kind, @url, @tokenEnc, @serverName, @machineIdentifier, @serverVersion, @updatedAt)
     ON CONFLICT(kind) DO UPDATE SET
       url = excluded.url,
       token_enc = excluded.token_enc,
       server_name = excluded.server_name,
       machine_identifier = excluded.machine_identifier,
       server_version = excluded.server_version,
       updated_at = excluded.updated_at`,
  ).run({
    kind: conn.kind,
    url: conn.url,
    tokenEnc: encrypt(conn.token),
    serverName: conn.serverName ?? null,
    machineIdentifier: conn.machineIdentifier ?? null,
    serverVersion: conn.serverVersion ?? null,
    updatedAt: Date.now(),
  });
}

export function deleteConnection(kind: ServerKind): void {
  db.prepare("DELETE FROM server_connections WHERE kind = ?").run(kind);
  db.prepare("DELETE FROM plex_connection WHERE kind = ?").run(kind); // 1.0's copy of the key
}

// ---------- Users & sessions ----------

export interface UserRow {
  id: number;
  username: string;
  pass_hash: string;
}

export function userCount(): number {
  const row = db.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number };
  return row.n;
}

export function getUserByName(username: string): UserRow | undefined {
  return db
    .prepare("SELECT id, username, pass_hash FROM users WHERE username = ?")
    .get(username) as UserRow | undefined;
}

export function getUserById(id: number): UserRow | undefined {
  return db
    .prepare("SELECT id, username, pass_hash FROM users WHERE id = ?")
    .get(id) as UserRow | undefined;
}

export function createUser(username: string, passHash: string): void {
  db.prepare("INSERT INTO users (username, pass_hash, created_at) VALUES (?, ?, ?)").run(
    username,
    passHash,
    Date.now(),
  );
}

export function updateUserPassword(id: number, passHash: string): void {
  db.prepare("UPDATE users SET pass_hash = ? WHERE id = ?").run(passHash, id);
}

export function createSession(tokenHash: string, userId: number, expiresAt: number): void {
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(
    tokenHash,
    userId,
    expiresAt,
  );
  db.prepare("DELETE FROM sessions WHERE expires_at < ?").run(Date.now());
}

export function getSessionUserId(tokenHash: string): number | undefined {
  const row = db
    .prepare("SELECT user_id, expires_at FROM sessions WHERE token_hash = ?")
    .get(tokenHash) as { user_id: number; expires_at: number } | undefined;
  if (!row || row.expires_at < Date.now()) return undefined;
  return row.user_id;
}

export function deleteSession(tokenHash: string): void {
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
}

/** Revoke every session for a user except the one making the request. */
export function deleteOtherSessions(userId: number, keepTokenHash: string): void {
  db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").run(userId, keepTokenHash);
}

// ---------- Collection ↔ TMDb collection links ----------

export interface CollectionLinkRow {
  tmdbCollectionId: number;
  tmdbCollectionName: string;
}

export function getCollectionLink(ratingKey: string): CollectionLinkRow | undefined {
  const row = db
    .prepare(
      "SELECT tmdb_collection_id, tmdb_collection_name FROM collection_links WHERE rating_key = ?",
    )
    .get(ratingKey) as
    | { tmdb_collection_id: number; tmdb_collection_name: string }
    | undefined;
  return row
    ? { tmdbCollectionId: row.tmdb_collection_id, tmdbCollectionName: row.tmdb_collection_name }
    : undefined;
}

export function setCollectionLink(ratingKey: string, id: number, name: string): void {
  db.prepare(
    `INSERT INTO collection_links (rating_key, tmdb_collection_id, tmdb_collection_name, linked_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(rating_key) DO UPDATE SET
       tmdb_collection_id = excluded.tmdb_collection_id,
       tmdb_collection_name = excluded.tmdb_collection_name,
       linked_at = excluded.linked_at`,
  ).run(ratingKey, id, name, Date.now());
}

export function deleteCollectionLink(ratingKey: string): void {
  db.prepare("DELETE FROM collection_links WHERE rating_key = ?").run(ratingKey);
}

// ---------- Artwork provenance ----------

export interface ArtworkSourceRow {
  source: string;
  label: string;
  url?: string;
  appliedAt: number;
  image?: string;
  shown?: string;
}

export function recordArtworkSource(
  ratingKey: string,
  kind: "poster" | "art",
  source: string,
  label: string,
  url?: string,
  image?: string,
  shown?: string,
): void {
  db.prepare(
    `INSERT INTO artwork_sources (rating_key, kind, source, label, url, applied_at, image, shown)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(rating_key, kind) DO UPDATE SET
       source = excluded.source,
       label = excluded.label,
       url = excluded.url,
       applied_at = excluded.applied_at,
       image = excluded.image,
       shown = excluded.shown`,
  ).run(ratingKey, kind, source, label, url ?? null, Date.now(), image ?? null, shown ?? null);
  dropMediuxRetry(ratingKey, kind); // whatever was still to come is outdated now
}

export interface MediuxRetry {
  ratingKey: string;
  kind: "poster" | "art";
  url: string;
  sectionId: string | null;
  itemType: string;
  label: string;
  originUrl: string | null;
}

export function addMediuxRetry(r: MediuxRetry): void {
  db.prepare(
    `INSERT OR REPLACE INTO mediux_retry (rating_key, kind, url, section_id, item_type, label, origin_url)
     VALUES (@ratingKey, @kind, @url, @sectionId, @itemType, @label, @originUrl)`,
  ).run(r);
}

export function listMediuxRetries(): MediuxRetry[] {
  return db
    .prepare(
      `SELECT rating_key AS ratingKey, kind, url, section_id AS sectionId, item_type AS itemType, label, origin_url AS originUrl
       FROM mediux_retry WHERE ${FROM_THIS_SERVER} ORDER BY rowid`,
    )
    .all(isJellyfin()) as MediuxRetry[];
}

export function dropMediuxRetry(ratingKey: string, kind: string): void {
  db.prepare("DELETE FROM mediux_retry WHERE rating_key = ? AND kind = ?").run(ratingKey, kind);
}

export function getArtworkSources(
  ratingKey: string,
): { poster?: ArtworkSourceRow; art?: ArtworkSourceRow } {
  const rows = db
    .prepare("SELECT * FROM artwork_sources WHERE rating_key = ?")
    .all(ratingKey) as { kind: string; source: string; label: string; url: string | null; applied_at: number; image: string | null; shown: string | null }[];
  const result: { poster?: ArtworkSourceRow; art?: ArtworkSourceRow } = {};
  for (const row of rows) {
    const entry: ArtworkSourceRow = {
      source: row.source,
      label: row.label,
      url: row.url ?? undefined,
      appliedAt: row.applied_at,
      image: row.image ?? undefined,
      shown: row.shown ?? undefined,
    };
    if (row.kind === "poster") result.poster = entry;
    else if (row.kind === "art") result.art = entry;
  }
  return result;
}

// ---------- Rules ----------

interface RuleRow {
  id: number;
  name: string;
  enabled: number;
  require_approval: number;
  section_id: string;
  source_json: string;
  collection_title: string;
  collection_rating_key: string | null;
  add_matching: number;
  remove_strays: number;
  keep_order: number;
  mediux_yaml: string | null;
  schedule: string;
  last_run_at: number | null;
  last_result: string | null;
}

function toRule(row: RuleRow): Rule {
  return {
    id: row.id,
    name: row.name,
    enabled: !!row.enabled,
    requireApproval: !!row.require_approval,
    sectionId: row.section_id,
    source: JSON.parse(row.source_json) as RuleSource,
    collectionTitle: row.collection_title,
    collectionRatingKey: row.collection_rating_key ?? undefined,
    addMatching: !!row.add_matching,
    removeStrays: !!row.remove_strays,
    keepOrder: !!row.keep_order,
    mediuxYaml: row.mediux_yaml ?? undefined,
    schedule: row.schedule as Rule["schedule"],
    lastRunAt: row.last_run_at ?? undefined,
    lastResult: row.last_result ?? undefined,
  };
}

/** The rules for the current server's libraries. */
export function listRules(): Rule[] {
  return (
    db.prepare(`SELECT * FROM rules WHERE ${RULE_FROM_THIS_SERVER} ORDER BY id`).all(isJellyfin()) as RuleRow[]
  ).map(toRule);
}

export function getRule(id: number): Rule | undefined {
  const row = db.prepare("SELECT * FROM rules WHERE id = ?").get(id) as RuleRow | undefined;
  return row ? toRule(row) : undefined;
}

export function createRule(input: RuleInput): Rule {
  const info = db
    .prepare(
      `INSERT INTO rules (name, enabled, require_approval, section_id, source_json,
        collection_title, collection_rating_key, add_matching, remove_strays, keep_order,
        mediux_yaml, schedule, created_at)
       VALUES (@name, @enabled, @requireApproval, @sectionId, @sourceJson, @collectionTitle,
        @collectionRatingKey, @addMatching, @removeStrays, @keepOrder, @mediuxYaml, @schedule,
        @createdAt)`,
    )
    .run({
      name: input.name,
      enabled: input.enabled ? 1 : 0,
      requireApproval: input.requireApproval ? 1 : 0,
      sectionId: input.sectionId,
      sourceJson: JSON.stringify(input.source),
      collectionTitle: input.collectionTitle,
      collectionRatingKey: input.collectionRatingKey ?? null,
      addMatching: input.addMatching ? 1 : 0,
      removeStrays: input.removeStrays ? 1 : 0,
      keepOrder: input.keepOrder ? 1 : 0,
      mediuxYaml: input.mediuxYaml ?? null,
      schedule: input.schedule,
      createdAt: Date.now(),
    });
  return getRule(Number(info.lastInsertRowid))!;
}

export function updateRule(id: number, input: RuleInput): Rule | undefined {
  db.prepare(
    `UPDATE rules SET name = @name, enabled = @enabled, require_approval = @requireApproval,
       section_id = @sectionId, source_json = @sourceJson, collection_title = @collectionTitle,
       collection_rating_key = @collectionRatingKey, add_matching = @addMatching,
       remove_strays = @removeStrays, keep_order = @keepOrder, mediux_yaml = @mediuxYaml,
       schedule = @schedule
     WHERE id = @id`,
  ).run({
    id,
    name: input.name,
    enabled: input.enabled ? 1 : 0,
    requireApproval: input.requireApproval ? 1 : 0,
    sectionId: input.sectionId,
    sourceJson: JSON.stringify(input.source),
    collectionTitle: input.collectionTitle,
    collectionRatingKey: input.collectionRatingKey ?? null,
    addMatching: input.addMatching ? 1 : 0,
    removeStrays: input.removeStrays ? 1 : 0,
    keepOrder: input.keepOrder ? 1 : 0,
    mediuxYaml: input.mediuxYaml ?? null,
    schedule: input.schedule,
  });
  return getRule(id);
}

export function deleteRule(id: number): void {
  db.prepare("DELETE FROM rules WHERE id = ?").run(id);
  db.prepare("DELETE FROM rule_runs WHERE rule_id = ?").run(id);
}

export function setRuleCollectionKey(id: number, ratingKey: string): void {
  db.prepare("UPDATE rules SET collection_rating_key = ? WHERE id = ?").run(ratingKey, id);
}

export function recordRuleOutcome(id: number, result: string): void {
  db.prepare("UPDATE rules SET last_run_at = ?, last_result = ? WHERE id = ?").run(
    Date.now(),
    result,
    id,
  );
}

// ---------- Jellyfin collections ----------

export function listSmartQueries(): Map<string, { sectionId: string; query: string }> {
  const rows = db.prepare("SELECT * FROM jellyfin_smart_collections").all() as {
    rating_key: string;
    section_id: string;
    query: string;
  }[];
  return new Map(rows.map((r) => [r.rating_key, { sectionId: r.section_id, query: r.query }]));
}

export function saveSmartQuery(ratingKey: string, sectionId: string, query: string): void {
  db.prepare("INSERT OR REPLACE INTO jellyfin_smart_collections VALUES (?, ?, ?)").run(ratingKey, sectionId, query);
}

export function deleteSmartQuery(ratingKey: string): void {
  db.prepare("DELETE FROM jellyfin_smart_collections WHERE rating_key = ?").run(ratingKey);
}

/** Moves that were started. One still listed later was cut off halfway. */
export function listMoves(): { ratingKey: string; itemKeys: string[] }[] {
  const rows = db.prepare("SELECT * FROM jellyfin_moves").all() as { rating_key: string; item_keys: string }[];
  return rows.map((r) => ({ ratingKey: r.rating_key, itemKeys: r.item_keys.split(",") }));
}

export function saveMove(ratingKey: string, itemKeys: string[]): void {
  db.prepare("INSERT OR REPLACE INTO jellyfin_moves VALUES (?, ?)").run(ratingKey, itemKeys.join(","));
}

export function deleteMove(ratingKey: string): void {
  db.prepare("DELETE FROM jellyfin_moves WHERE rating_key = ?").run(ratingKey);
}

// ---------- Rule runs ----------

interface RuleRunRow {
  id: number;
  rule_id: number;
  rule_name: string;
  started_at: number;
  status: string;
  trigger: string;
  added_count: number;
  removed_count: number;
  error: string | null;
  log_json: string;
  pending_json: string | null;
}

function toRuleRun(row: RuleRunRow): RuleRun {
  return {
    id: row.id,
    ruleId: row.rule_id,
    ruleName: row.rule_name,
    startedAt: row.started_at,
    status: row.status as RunStatus,
    trigger: row.trigger as RuleRun["trigger"],
    addedCount: row.added_count,
    removedCount: row.removed_count,
    error: row.error ?? undefined,
    log: JSON.parse(row.log_json) as string[],
    pending: row.pending_json ? (JSON.parse(row.pending_json) as RuleRun["pending"]) : undefined,
  };
}

export function recordRun(run: Omit<RuleRun, "id">): RuleRun {
  const info = db
    .prepare(
      `INSERT INTO rule_runs (rule_id, rule_name, started_at, status, trigger, added_count,
        removed_count, error, log_json, pending_json)
       VALUES (@ruleId, @ruleName, @startedAt, @status, @trigger, @addedCount, @removedCount,
        @error, @logJson, @pendingJson)`,
    )
    .run({
      ruleId: run.ruleId,
      ruleName: run.ruleName,
      startedAt: run.startedAt,
      status: run.status,
      trigger: run.trigger,
      addedCount: run.addedCount,
      removedCount: run.removedCount,
      error: run.error ?? null,
      logJson: JSON.stringify(run.log),
      pendingJson: run.pending ? JSON.stringify(run.pending) : null,
    });
  // Keep the history bounded, but never drop something that waits for an answer.
  db.prepare(
    `DELETE FROM rule_runs WHERE status != 'pending'
       AND id NOT IN (SELECT id FROM rule_runs ORDER BY id DESC LIMIT 500)`,
  ).run();
  return { ...run, id: Number(info.lastInsertRowid) };
}

/** A rule's runs that wait for approval, newest first. */
export function listPendingRuns(ruleId: number): RuleRun[] {
  return (
    db
      .prepare("SELECT * FROM rule_runs WHERE rule_id = ? AND status = 'pending' ORDER BY id DESC")
      .all(ruleId) as RuleRunRow[]
  ).map(toRuleRun);
}

export function deleteRun(id: number): void {
  db.prepare("DELETE FROM rule_runs WHERE id = ?").run(id);
}

export function listRuns(limit = 60): RuleRun[] {
  return (
    db
      .prepare(
        `SELECT * FROM rule_runs WHERE rule_id IN (SELECT id FROM rules WHERE ${RULE_FROM_THIS_SERVER})
         ORDER BY started_at DESC LIMIT ?`,
      )
      .all(isJellyfin(), limit) as RuleRunRow[]
  ).map(toRuleRun);
}

export function getRun(id: number): RuleRun | undefined {
  const row = db.prepare("SELECT * FROM rule_runs WHERE id = ?").get(id) as RuleRunRow | undefined;
  return row ? toRuleRun(row) : undefined;
}

export function resolveRun(id: number, status: RunStatus, addedCount = 0, removedCount = 0): void {
  db.prepare(
    "UPDATE rule_runs SET status = ?, pending_json = NULL, added_count = ?, removed_count = ? WHERE id = ?",
  ).run(status, addedCount, removedCount, id);
}

// ---------- Overlay presets ----------

interface OverlayPresetRow {
  id: number;
  name: string;
  style: OverlayStyle;
  bar: BarSide;
  badges_json: string;
}

function toPreset(row: OverlayPresetRow): OverlayPreset {
  const { id, name, style, bar } = row;
  return { id, name, style, bar, badges: JSON.parse(row.badges_json) as Badge[] };
}

export function listOverlayPresets(): OverlayPreset[] {
  return (
    db.prepare("SELECT * FROM overlay_presets ORDER BY id").all() as OverlayPresetRow[]
  ).map(toPreset);
}

export function getOverlayPreset(id: number): OverlayPreset | undefined {
  const row = db.prepare("SELECT * FROM overlay_presets WHERE id = ?").get(id) as
    | OverlayPresetRow
    | undefined;
  return row ? toPreset(row) : undefined;
}

export function createOverlayPreset(input: OverlayPresetInput): OverlayPreset {
  const info = db
    .prepare("INSERT INTO overlay_presets (name, style, bar, badges_json, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(input.name, input.style, input.bar, JSON.stringify(input.badges), Date.now());
  return getOverlayPreset(Number(info.lastInsertRowid))!;
}

export function updateOverlayPreset(
  id: number,
  input: OverlayPresetInput,
): OverlayPreset | undefined {
  db.prepare("UPDATE overlay_presets SET name = ?, style = ?, bar = ?, badges_json = ? WHERE id = ?").run(
    input.name,
    input.style,
    input.bar,
    JSON.stringify(input.badges),
    id,
  );
  return getOverlayPreset(id);
}

export function deleteOverlayPreset(id: number): void {
  db.prepare("DELETE FROM overlay_presets WHERE id = ?").run(id);
}

// ---------- Original artwork (overlay safety net) ----------

export interface OriginalArtworkRow {
  ratingKey: string;
  fileName: string;
  contentType: string;
  posterKey?: string;
}

export function getOriginalArtwork(ratingKey: string): OriginalArtworkRow | undefined {
  const row = db
    .prepare(
      "SELECT rating_key, file_name, content_type, poster_key FROM original_artwork WHERE rating_key = ?",
    )
    .get(ratingKey) as
    | { rating_key: string; file_name: string; content_type: string; poster_key: string | null }
    | undefined;
  return row
    ? {
        ratingKey: row.rating_key,
        fileName: row.file_name,
        contentType: row.content_type,
        posterKey: row.poster_key ?? undefined,
      }
    : undefined;
}

export function recordOriginalArtwork(
  ratingKey: string,
  fileName: string,
  contentType: string,
  posterKey?: string,
): void {
  db.prepare(
    `INSERT INTO original_artwork (rating_key, file_name, content_type, poster_key, saved_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(rating_key) DO NOTHING`,
  ).run(ratingKey, fileName, contentType, posterKey ?? null, Date.now());
}

export function deleteOriginalArtwork(ratingKey: string): void {
  db.prepare("DELETE FROM original_artwork WHERE rating_key = ?").run(ratingKey);
}

/** Rows for the current server's items, see serverOf(). Takes isJellyfin() as its parameter. */
const FROM_THIS_SERVER = "(length(rating_key) = 32) = ?";
const RULE_FROM_THIS_SERVER = "(length(section_id) = 32) = ?";
const isJellyfin = () => Number(currentServer() === "jellyfin");

export function listOriginalArtwork(): OriginalArtworkRow[] {
  return (
    db.prepare(`SELECT rating_key, file_name, content_type FROM original_artwork WHERE ${FROM_THIS_SERVER}`).all(isJellyfin()) as {
      rating_key: string;
      file_name: string;
      content_type: string;
    }[]
  ).map((r) => ({ ratingKey: r.rating_key, fileName: r.file_name, contentType: r.content_type }));
}

export interface OverlayState {
  hash: string;
  /** Missing when the poster was replaced and its badges still have to go on the new one. */
  thumb?: string;
  poster?: string;
  /** Missing on titles drawn before 1.1.1. */
  presetId?: number;
}

export function getOverlayState(ratingKey: string): OverlayState | undefined {
  const row = db
    .prepare("SELECT hash, thumb, poster, preset_id FROM overlay_state WHERE rating_key = ?")
    .get(ratingKey) as
    | { hash: string; thumb: string | null; poster: string | null; preset_id: number | null }
    | undefined;
  return (
    row && {
      hash: row.hash,
      thumb: row.thumb ?? undefined,
      poster: row.poster ?? undefined,
      presetId: row.preset_id ?? undefined,
    }
  );
}

export function saveOverlayState(ratingKey: string, state: OverlayState): void {
  db.prepare(
    "INSERT OR REPLACE INTO overlay_state (rating_key, hash, thumb, poster, preset_id) VALUES (?, ?, ?, ?, ?)",
  ).run(ratingKey, state.hash, state.thumb ?? null, state.poster ?? null, state.presetId ?? null);
}

/** Returns whether there was anything to forget. */
export function deleteOverlayState(ratingKey: string): boolean {
  return db.prepare("DELETE FROM overlay_state WHERE rating_key = ?").run(ratingKey).changes > 0;
}

/** Titles on the current server whose new poster still misses its badges. */
export function listMissingBadges(): string[] {
  const rows = db
    .prepare(`SELECT rating_key FROM overlay_state WHERE thumb IS NULL AND ${FROM_THIS_SERVER}`)
    .all(isJellyfin()) as { rating_key: string }[];
  return rows.map((r) => r.rating_key);
}

/** After a restore: titles without a saved original have nothing on them, and shouldn't get badges again. */
export function forgetPlainPosters(): void {
  db.prepare(
    `DELETE FROM overlay_state WHERE ${FROM_THIS_SERVER}
     AND rating_key NOT IN (SELECT rating_key FROM original_artwork)`,
  ).run(isJellyfin());
}

export function countCuratedPosters(): number {
  const row = db
    .prepare(`SELECT COUNT(*) AS n FROM artwork_sources WHERE kind = 'poster' AND ${FROM_THIS_SERVER}`)
    .get(isJellyfin()) as { n: number };
  return row.n;
}

export function countOriginalArtwork(): number {
  const row = db.prepare(`SELECT COUNT(*) AS n FROM original_artwork WHERE ${FROM_THIS_SERVER}`).get(isJellyfin()) as { n: number };
  return row.n;
}

// ---------- Collection streaming-logo stamps ----------

export interface CollectionLogoRow {
  ratingKey: string;
  provider: string;
  region: string;
  baseFile: string | null;
  baseContentType: string | null;
  /** sha256 of the stamped poster we last uploaded, to detect external changes. */
  stampedHash: string | null;
}

function toCollectionLogoRow(r: {
  rating_key: string;
  provider: string;
  region: string;
  base_file: string | null;
  base_content_type: string | null;
  stamped_hash: string | null;
}): CollectionLogoRow {
  return {
    ratingKey: r.rating_key,
    provider: r.provider,
    region: r.region,
    baseFile: r.base_file,
    baseContentType: r.base_content_type,
    stampedHash: r.stamped_hash,
  };
}

const COLLECTION_LOGO_COLS =
  "rating_key, provider, region, base_file, base_content_type, stamped_hash";

export function listCollectionLogos(): CollectionLogoRow[] {
  return (
    db.prepare(`SELECT ${COLLECTION_LOGO_COLS} FROM collection_logos`).all() as Parameters<
      typeof toCollectionLogoRow
    >[0][]
  ).map(toCollectionLogoRow);
}

export function deleteCollectionLogo(ratingKey: string): void {
  db.prepare("DELETE FROM collection_logos WHERE rating_key = ?").run(ratingKey);
}

// ---------- MediUX auto-sync watches ----------

interface MediuxWatchRow {
  rating_key: string;
  type: string;
  title: string;
  thumb: string | null;
  tmdb_id: string | null;
  yaml: string;
  set_url: string | null;
  episodes_yaml: string | null;
  episodes_set_url: string | null;
  enabled: number;
  last_signature: string | null;
  last_synced_at: number | null;
  last_result: string | null;
  created_at: number | null;
  updated_at: number;
}

/** Full row including the YAML + signature (server-internal, not sent to the browser). */
export interface MediuxWatchFull extends MediuxWatch {
  /** The main set (show & season posters, or a collection's set). "" when only
   *  an episode-card set is tracked. */
  yaml: string;
  /** Shows only: a separate set applied just for episode title cards. */
  episodesYaml?: string;
  lastSignature?: string;
}

/** Which of a watch's sets: the main one, or a show's episode-card set. */
export type MediuxSetSlot = "main" | "episodes";

function toWatch(row: MediuxWatchRow): MediuxWatchFull {
  return {
    ratingKey: row.rating_key,
    type: row.type === "show" ? "show" : "collection",
    title: row.title,
    thumb: row.thumb ?? undefined,
    tmdbId: row.tmdb_id ?? undefined,
    yaml: row.yaml,
    setUrl: row.set_url ?? undefined,
    episodesYaml: row.episodes_yaml || undefined,
    episodeSetUrl: row.episodes_set_url ?? undefined,
    hasMainSet: row.yaml.trim().length > 0,
    hasEpisodeSet: !!row.episodes_yaml,
    enabled: row.enabled !== 0,
    lastSignature: row.last_signature ?? undefined,
    lastSyncedAt: row.last_synced_at ?? undefined,
    lastResult: row.last_result ?? undefined,
    createdAt: row.created_at ?? row.updated_at,
    updatedAt: row.updated_at,
  };
}

export function listMediuxWatches(): MediuxWatchFull[] {
  return (
    db.prepare(`SELECT * FROM mediux_watches WHERE ${FROM_THIS_SERVER} ORDER BY title`).all(isJellyfin()) as MediuxWatchRow[]
  ).map(toWatch);
}

export function getMediuxWatch(ratingKey: string): MediuxWatchFull | undefined {
  const row = db.prepare("SELECT * FROM mediux_watches WHERE rating_key = ?").get(ratingKey) as
    | MediuxWatchRow
    | undefined;
  return row ? toWatch(row) : undefined;
}

/** Create or update a remembered set for a collection/show. `slot` picks the
 *  main set or (shows) the episode-card set; the other slot is left alone.
 *  Preserves the enabled flag on update so a user's opt-out survives
 *  re-applying the set. */
export function upsertMediuxWatch(input: {
  ratingKey: string;
  type: "collection" | "show";
  title: string;
  thumb?: string;
  tmdbId?: string;
  yaml: string;
  setUrl?: string;
  signature?: string;
  slot?: MediuxSetSlot;
}): void {
  const episodes = input.slot === "episodes";
  // On insert the unused slot starts empty (main yaml is NOT NULL → "").
  const setCols = episodes
    ? `episodes_yaml = excluded.episodes_yaml,
       episodes_set_url = excluded.episodes_set_url,`
    : `yaml = excluded.yaml,
       set_url = excluded.set_url,`;
  db.prepare(
    `INSERT INTO mediux_watches
       (rating_key, type, title, thumb, tmdb_id, yaml, set_url, episodes_yaml, episodes_set_url,
        enabled, last_signature, created_at, updated_at)
     VALUES (@ratingKey, @type, @title, @thumb, @tmdbId, @yaml, @setUrl, @episodesYaml,
        @episodesSetUrl, 1, @signature, @now, @now)
     ON CONFLICT(rating_key) DO UPDATE SET
       type = excluded.type,
       title = excluded.title,
       thumb = COALESCE(excluded.thumb, mediux_watches.thumb),
       tmdb_id = COALESCE(excluded.tmdb_id, mediux_watches.tmdb_id),
       ${setCols}
       last_signature = excluded.last_signature,
       updated_at = excluded.updated_at`,
  ).run({
    ratingKey: input.ratingKey,
    type: input.type,
    title: input.title,
    thumb: input.thumb ?? null,
    tmdbId: input.tmdbId ?? null,
    yaml: episodes ? "" : input.yaml,
    setUrl: episodes ? null : (input.setUrl ?? null),
    episodesYaml: episodes ? input.yaml : null,
    episodesSetUrl: episodes ? (input.setUrl ?? null) : null,
    signature: input.signature ?? null,
    now: Date.now(),
  });
}

/**
 * Forget one of a watch's sets. When nothing is left the watch itself is
 * removed. Returns false when the watch doesn't exist.
 */
export function clearMediuxWatchSlot(ratingKey: string, slot: MediuxSetSlot): boolean {
  const watch = getMediuxWatch(ratingKey);
  if (!watch) return false;
  const otherLeft = slot === "episodes" ? watch.hasMainSet : watch.hasEpisodeSet;
  if (!otherLeft) {
    deleteMediuxWatch(ratingKey);
    return true;
  }
  if (slot === "episodes") {
    db.prepare(
      "UPDATE mediux_watches SET episodes_yaml = NULL, episodes_set_url = NULL, updated_at = ? WHERE rating_key = ?",
    ).run(Date.now(), ratingKey);
  } else {
    db.prepare(
      "UPDATE mediux_watches SET yaml = '', set_url = NULL, updated_at = ? WHERE rating_key = ?",
    ).run(Date.now(), ratingKey);
  }
  return true;
}

export function setMediuxWatchEnabled(ratingKey: string, enabled: boolean): void {
  db.prepare("UPDATE mediux_watches SET enabled = ?, updated_at = ? WHERE rating_key = ?").run(
    enabled ? 1 : 0,
    Date.now(),
    ratingKey,
  );
}

export function recordMediuxWatchSync(
  ratingKey: string,
  signature: string | undefined,
  result: string,
): void {
  db.prepare(
    "UPDATE mediux_watches SET last_signature = ?, last_synced_at = ?, last_result = ? WHERE rating_key = ?",
  ).run(signature ?? null, Date.now(), result, ratingKey);
}

/** Note why a watch isn't synced (no "last synced" change). */
export function setMediuxWatchResult(ratingKey: string, result: string): void {
  db.prepare("UPDATE mediux_watches SET last_result = ? WHERE rating_key = ?").run(result, ratingKey);
}

/** Save what a set looks like now, unless another one was picked in the meantime. */
export function updateMediuxWatchYaml(ratingKey: string, slot: MediuxSetSlot, from: string, to: string): void {
  const column = slot === "episodes" ? "episodes_yaml" : "yaml";
  db.prepare(`UPDATE mediux_watches SET ${column} = ? WHERE rating_key = ? AND ${column} = ?`).run(to, ratingKey, from);
}

/** Update only the stored fingerprint (no "last synced" change) — used to adopt
 *  a new signature format without triggering a sync. */
export function setMediuxWatchSignature(ratingKey: string, signature: string): void {
  db.prepare("UPDATE mediux_watches SET last_signature = ? WHERE rating_key = ?").run(
    signature,
    ratingKey,
  );
}

export function deleteMediuxWatch(ratingKey: string): void {
  db.prepare("DELETE FROM mediux_watches WHERE rating_key = ?").run(ratingKey);
}

// ---------- Radarr auto-request dedupe ----------

export function arrAlreadyRequested(tmdbId: string): boolean {
  return !!db.prepare("SELECT 1 FROM arr_requested WHERE tmdb_id = ?").get(tmdbId);
}

export function markArrRequested(tmdbId: string): void {
  db.prepare(
    "INSERT INTO arr_requested (tmdb_id, requested_at) VALUES (?, ?) ON CONFLICT(tmdb_id) DO NOTHING",
  ).run(tmdbId, Date.now());
}

// ---------- Activity feed ----------

export function recordActivityEvent(e: Omit<ActivityEvent, "id" | "ts"> & { ts?: number }): void {
  db.prepare(
    "INSERT INTO activity_events (ts, kind, title, detail, status, trigger, url, server) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
  ).run(
    e.ts ?? Date.now(),
    e.kind,
    e.title,
    e.detail ?? null,
    e.status,
    e.trigger ?? null,
    e.url ?? null,
    currentServer() ?? null,
  );
  // Keep the log bounded.
  db.prepare(
    "DELETE FROM activity_events WHERE id NOT IN (SELECT id FROM activity_events ORDER BY ts DESC LIMIT 500)",
  ).run();
}

export function listActivityEvents(limit = 100): ActivityEvent[] {
  const rows = db
    .prepare("SELECT * FROM activity_events WHERE server IS NULL OR server = ? ORDER BY ts DESC LIMIT ?")
    .all(currentServer() ?? null, limit) as {
    id: number;
    ts: number;
    kind: string;
    title: string;
    detail: string | null;
    status: string;
    trigger: string | null;
    url: string | null;
  }[];
  return rows.map((r) => ({
    id: r.id,
    ts: r.ts,
    kind: r.kind as ActivityEvent["kind"],
    title: r.title,
    detail: r.detail ?? undefined,
    status: r.status === "error" ? "error" : "ok",
    trigger: r.trigger ?? undefined,
    url: r.url ?? undefined,
  }));
}

// ---------- TMDb movie → collection cache ----------

const TMDB_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export function getCachedMovieCollection<C = unknown>(
  tmdbId: string,
):
  | {
      collectionId: number | null;
      collectionName: string | null;
      /** undefined = cached before companies were stored; refetch to fill in. */
      companies?: C[];
    }
  | undefined {
  const row = db
    .prepare(
      "SELECT collection_id, collection_name, companies_json, fetched_at FROM tmdb_movie_cache WHERE tmdb_id = ?",
    )
    .get(tmdbId) as
    | {
        collection_id: number | null;
        collection_name: string | null;
        companies_json: string | null;
        fetched_at: number;
      }
    | undefined;
  if (!row || Date.now() - row.fetched_at > TMDB_CACHE_TTL_MS) return undefined;
  let companies: C[] | undefined;
  if (row.companies_json) {
    try {
      companies = JSON.parse(row.companies_json) as C[];
    } catch {
      companies = undefined;
    }
  }
  return { collectionId: row.collection_id, collectionName: row.collection_name, companies };
}

export function cacheMovieCollection(
  tmdbId: string,
  collectionId: number | null,
  collectionName: string | null,
  companies: unknown[],
): void {
  db.prepare(
    `INSERT INTO tmdb_movie_cache (tmdb_id, collection_id, collection_name, companies_json, fetched_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(tmdb_id) DO UPDATE SET
       collection_id = excluded.collection_id,
       collection_name = excluded.collection_name,
       companies_json = excluded.companies_json,
       fetched_at = excluded.fetched_at`,
  ).run(tmdbId, collectionId, collectionName, JSON.stringify(companies), Date.now());
}

const CAST_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

/** A movie's cached top-billed cast (JSON payload owned by tmdb.ts). */
export function getCachedCast<T>(tmdbId: string): T[] | undefined {
  const row = db
    .prepare("SELECT cast_json, fetched_at FROM tmdb_cast_cache WHERE tmdb_id = ?")
    .get(tmdbId) as { cast_json: string; fetched_at: number } | undefined;
  if (!row || Date.now() - row.fetched_at > CAST_CACHE_TTL_MS) return undefined;
  try {
    return JSON.parse(row.cast_json) as T[];
  } catch {
    return undefined;
  }
}

export function cacheCast(tmdbId: string, cast: unknown[]): void {
  db.prepare(
    `INSERT INTO tmdb_cast_cache (tmdb_id, cast_json, fetched_at)
     VALUES (?, ?, ?)
     ON CONFLICT(tmdb_id) DO UPDATE SET cast_json = excluded.cast_json, fetched_at = excluded.fetched_at`,
  ).run(tmdbId, JSON.stringify(cast), Date.now());
}

const PROVIDER_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/** Cached TMDb watch-provider payloads (per title+region, and the full list). */
export function getCachedProviders<T = unknown>(key: string): T[] | undefined {
  const row = db
    .prepare("SELECT providers, fetched_at FROM tmdb_provider_cache WHERE key = ?")
    .get(key) as { providers: string; fetched_at: number } | undefined;
  if (!row || Date.now() - row.fetched_at > PROVIDER_CACHE_TTL_MS) return undefined;
  try {
    return JSON.parse(row.providers) as T[];
  } catch {
    return undefined;
  }
}

export function cacheProviders(key: string, providers: unknown[]): void {
  db.prepare(
    `INSERT INTO tmdb_provider_cache (key, providers, fetched_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET providers = excluded.providers, fetched_at = excluded.fetched_at`,
  ).run(key, JSON.stringify(providers), Date.now());
}

// ---------- Encrypted app settings (API keys etc.) ----------

/** A setting each server has its own of. Plex keeps the name from when there was one server. */
export function serverKey(key: string): string {
  return currentServer() === "jellyfin" ? `${key}_jellyfin` : key;
}

export function getAppSetting(key: string): string | undefined {
  const row = db.prepare("SELECT value_enc FROM app_settings WHERE key = ?").get(key) as
    | { value_enc: string }
    | undefined;
  return row ? decrypt(row.value_enc) : undefined;
}

export function setAppSetting(key: string, value: string): void {
  if (!value) {
    db.prepare("DELETE FROM app_settings WHERE key = ?").run(key);
    return;
  }
  db.prepare(
    `INSERT INTO app_settings (key, value_enc) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value_enc = excluded.value_enc`,
  ).run(key, encrypt(value));
}
