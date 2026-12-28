import type { FastifyBaseLogger } from "fastify";
import type {
  ActorAutomation,
  AutoAddExisting,
  ChartAutomation,
  ChartId,
  FranchiseAutoCreate,
  LibrarySection,
  PlexCollection,
  SeasonalAutomation,
  SeasonId,
  StudioAutomation,
} from "@metamagic/shared";
import type { MediaServer } from "./media-server.js";
import { mapLimit } from "./map-limit.js";
import { getAppSetting, listRules, recordArtworkSource, serverKey, setAppSetting } from "./db.js";
import { discoverCollections } from "./discover.js";
import { copyIn, indexByIds, type IndexedItem, type LibraryIndex } from "./mediux.js";
import { normTitle, storedSuggestions } from "./actor-suggest.js";
import { resolveTmdbCollection } from "./collection-match.js";
import {
  chartTmdbIds,
  companyMovieStats,
  discoverByKeyword,
  searchKeywords,
  getTmdbCollectionParts,
  personMovieCredits,
  tmdbConfigured,
  tmdbImageUrl,
  type PersonMovieCredit,
} from "./tmdb.js";
import { fetchRemoteImage } from "./remote-image.js";
import { recordActivity } from "./activity.js";
import { notifyActivityEvent } from "./notify.js";
import { arrAlreadyRequested, markArrRequested } from "./db.js";
import { count } from "./count.js";
import { getArrAutoRequest, getArrConfig, radarrRequest } from "./arr.js";

const DAILY = 24 * 60 * 60 * 1000;

/** Minimal progress sink so "Run now" can stream a transcript to a job. */
export interface AutomationReporter {
  setCurrent: (line: string) => void;
  log: (line: string) => void;
}

interface RunOpts {
  report?: AutomationReporter;
  /** Manual "Run now" — bypasses the enabled toggle. */
  manual?: boolean;
  /** One look at the libraries, shared by every automation in a sweep. */
  ctx?: LibraryContext;
}

function readJson<T>(key: string, fallback: T): T {
  const raw = getAppSetting(serverKey(key));
  if (!raw) return fallback;
  try {
    return { ...fallback, ...(JSON.parse(raw) as Partial<T>) };
  } catch {
    return fallback;
  }
}

export function getFranchiseAutoCreate(): FranchiseAutoCreate {
  return readJson<FranchiseAutoCreate>("auto_create_franchise", { enabled: false, minMovies: 2 });
}

export function setFranchiseAutoCreate(cfg: FranchiseAutoCreate): void {
  setAppSetting(serverKey("auto_create_franchise"), JSON.stringify(cfg));
}

export function getAutoAddExisting(): AutoAddExisting {
  return readJson<AutoAddExisting>("auto_add_existing", { enabled: false, excludeRatingKeys: [] });
}

export function setAutoAddExisting(cfg: AutoAddExisting): void {
  setAppSetting(serverKey("auto_add_existing"), JSON.stringify(cfg));
}

export function getStudioAutomation(): StudioAutomation {
  return readJson<StudioAutomation>("auto_studio", { enabled: false, studios: [] });
}

export function setStudioAutomation(cfg: StudioAutomation): void {
  setAppSetting(serverKey("auto_studio"), JSON.stringify(cfg));
}

export function getActorAutomation(): ActorAutomation {
  return readJson<ActorAutomation>("auto_actor", { enabled: false, actors: [] });
}

export function setActorAutomation(cfg: ActorAutomation): void {
  setAppSetting(serverKey("auto_actor"), JSON.stringify(cfg));
}

export function getChartAutomation(): ChartAutomation {
  return readJson<ChartAutomation>("auto_charts", { enabled: false, charts: [], showOnHome: true });
}

export function setChartAutomation(cfg: ChartAutomation): void {
  setAppSetting(serverKey("auto_charts"), JSON.stringify(cfg));
}

export function getSeasonalAutomation(): SeasonalAutomation {
  return readJson<SeasonalAutomation>("auto_seasonal", { enabled: false, seasons: [] });
}

export function setSeasonalAutomation(cfg: SeasonalAutomation): void {
  setAppSetting(serverKey("auto_seasonal"), JSON.stringify(cfg));
}

/**
 * Titles of the collections MetaMagic fills by itself. Whatever they hold, they
 * aren't a franchise: holiday films under "Halloween" aren't the Michael Myers series.
 * The same goes for the actors and studios the scan found, automated or not.
 */
export function managedCollectionTitles(): Set<string> {
  const scanned = storedSuggestions();
  const names = [
    ...[...scanned.actors, ...(scanned.studios ?? [])].map((s) => s.name),
    ...getStudioAutomation().studios.map((s) => s.name),
    ...getActorAutomation().actors.map((a) => a.name),
    ...getChartAutomation().charts.map((id) => CHARTS[id].name),
    ...getSeasonalAutomation().seasons.map((id) => SEASONS[id].name),
    ...listRules()
      .filter((r) => r.source.kind !== "tmdb-collection")
      .map((r) => r.collectionTitle),
  ];
  return new Set(names.map(normTitle));
}

export function automationsLastRunAt(): number | undefined {
  const v = getAppSetting(serverKey("automations_presets_last_run"));
  return v ? Number(v) : undefined;
}

/** Create collections for owned TMDb franchises that don't have one yet. */
export async function runFranchiseAutoCreate(
  client: MediaServer,
  log: FastifyBaseLogger,
  opts: RunOpts = {},
): Promise<void> {
  const cfg = getFranchiseAutoCreate();
  if (!opts.manual && !cfg.enabled) return;
  if (!tmdbConfigured()) {
    opts.report?.log("✗ Add a TMDb API key in Settings first.");
    return;
  }

  opts.report?.setCurrent("Scanning your movie libraries for franchises…");
  const suggestions = await discoverCollections(client);
  const sections = await client.sections();
  let created = 0;
  for (const s of suggestions) {
    if (s.existing || s.owned.length < cfg.minMovies) continue;
    const section = sections.find((sec) => sec.id === s.sectionId);
    if (!section) continue;
    // On Plex, a collection can only hold items from its own library.
    const members = s.owned.filter(
      (o) => client.kind === "jellyfin" || !o.sectionId || o.sectionId === s.sectionId,
    );
    if (members.length < cfg.minMovies) continue;
    try {
      await client.createCollection(
        s.sectionId,
        section.type,
        s.name,
        members.map((o) => o.ratingKey),
      );
      created++;
      opts.report?.log(`✓ created “${s.name}” (${members.length} films)`);
      recordActivity({
        kind: "collection-created",
        title: `Created collection “${s.name}”`,
        detail: `${count(members.length, "film")}`,
        status: "ok",
        trigger: "franchise auto-create",
      });
      log.info({ name: s.name }, "franchise auto-create");
    } catch (err) {
      opts.report?.log(`✗ ${s.name} — ${err instanceof Error ? err.message : "failed"}`);
      log.error({ err, name: s.name }, "franchise auto-create failed");
    }
  }
  opts.report?.log(`• done — ${count(created, "collection")} created`);
}

/** Add newly-owned franchise films to the collections that already exist. */
export async function runAutoAddExisting(
  client: MediaServer,
  log: FastifyBaseLogger,
  opts: RunOpts = {},
): Promise<void> {
  const cfg = getAutoAddExisting();
  if (!opts.manual && !cfg.enabled) return;
  if (!tmdbConfigured()) {
    opts.report?.log("✗ Add a TMDb API key in Settings first.");
    return;
  }

  const exclude = new Set(cfg.excludeRatingKeys);
  opts.report?.setCurrent("Scanning your libraries…");
  const { index, collections } = opts.ctx ?? (await libraryContext(client));
  let added = 0;

  const open = collections.filter((c) => !c.smart && !exclude.has(c.ratingKey));
  await mapLimit(open, 4, async (coll) => {
    try {
      opts.report?.setCurrent(`Checking “${coll.title}”…`);
      const children = await client.collectionChildren(coll.ratingKey);
      const resolved = await resolveTmdbCollection(coll.ratingKey, coll.title, children).catch(
        () => undefined,
      );
      if (!resolved) return;
      const parts = await getTmdbCollectionParts(resolved.id);
      if (!parts) return;

      const present = new Set(children.map((c) => c.tmdbId).filter(Boolean));
      const toAdd: string[] = [];
      for (const p of parts.parts) {
        if (present.has(p.tmdbId)) continue;
        const owned = copyIn(index, coll.sectionId, "movie", p.tmdbId);
        if (owned) toAdd.push(owned.ratingKey);
      }
      if (toAdd.length === 0) return;

      await client.addToCollection(coll.ratingKey, toAdd);
      added += toAdd.length;
      opts.report?.log(`✓ ${coll.title} — added ${toAdd.length}`);
      recordActivity({
        kind: "collection-updated",
        title: coll.title,
        detail: `added ${count(toAdd.length, "newly owned film")}`,
        status: "ok",
        trigger: "auto-add to existing",
      });
      log.info({ collection: coll.title, added: toAdd.length }, "auto-add to existing");
    } catch (err) {
      opts.report?.log(`✗ ${coll.title} — ${err instanceof Error ? err.message : "failed"}`);
      log.error({ err, collection: coll.title }, "auto-add to existing failed");
    }
  });
  opts.report?.log(`• done — ${count(added, "film")} added`);
}

/** Create/maintain a collection of owned movies for each configured studio. */
export async function runStudioAutomation(
  client: MediaServer,
  log: FastifyBaseLogger,
  opts: RunOpts = {},
): Promise<void> {
  const cfg = getStudioAutomation();
  if (!opts.manual && !cfg.enabled) return;
  if (cfg.studios.length === 0) {
    opts.report?.log("• no studios configured — add one in settings.");
    return;
  }
  if (!tmdbConfigured()) {
    opts.report?.log("✗ Add a TMDb API key in Settings first.");
    return;
  }

  const ctx = opts.ctx ?? (await libraryContext(client));

  for (const studio of cfg.studios) {
    try {
      opts.report?.setCurrent(`Checking ${studio.name}…`);
      const { ids } = await companyMovieStats(studio.companyId);
      const { owned, count: n } = ownedCopies(ctx, ids);
      if (n < studio.minMovies) {
        opts.report?.log(`· ${studio.name} — only ${n} owned (min ${studio.minMovies})`);
        continue;
      }
      await syncNamedCollection(client, ctx, studio.name, owned, {
        trigger: "studio automation",
        report: opts.report,
      });
      log.info({ studio: studio.name }, "studio automation");
    } catch (err) {
      opts.report?.log(`✗ ${studio.name} — ${err instanceof Error ? err.message : "failed"}`);
      log.error({ err, studio: studio.name }, "studio automation failed");
    }
  }
  opts.report?.log("• done");
}

/** Owned films that count for an actor: a top-`maxBilling` role (0 = any role). */
export function qualifyingCredits(
  credits: PersonMovieCredit[],
  maxBilling: number,
): PersonMovieCredit[] {
  return maxBilling > 0 ? credits.filter((c) => c.order < maxBilling) : credits;
}

/**
 * Create/maintain a collection per configured actor, holding the owned movies
 * where they play a main character (top-billed, per TMDb's cast order). New
 * collections get the actor's TMDb portrait as their poster.
 */
export async function runActorAutomation(
  client: MediaServer,
  log: FastifyBaseLogger,
  opts: RunOpts = {},
): Promise<void> {
  const cfg = getActorAutomation();
  if (!opts.manual && !cfg.enabled) return;
  if (cfg.actors.length === 0) {
    opts.report?.log("• no actors configured — add one in settings.");
    return;
  }
  if (!tmdbConfigured()) {
    opts.report?.log("✗ Add a TMDb API key in Settings first.");
    return;
  }

  const ctx = opts.ctx ?? (await libraryContext(client));

  for (const actor of cfg.actors) {
    try {
      opts.report?.setCurrent(`Checking ${actor.name}…`);
      const credits = qualifyingCredits(await personMovieCredits(actor.personId), actor.maxBilling);
      const { owned, count: n } = ownedCopies(ctx, credits.map((c) => c.tmdbId));
      const roleNote = actor.maxBilling > 0 ? "lead-role " : "";
      if (n < actor.minMovies) {
        opts.report?.log(
          `· ${actor.name} — only ${n} owned ${roleNote}${n === 1 ? "film" : "films"} (min ${actor.minMovies})`,
        );
        continue;
      }
      await syncNamedCollection(client, ctx, actor.name, owned, {
        trigger: "actor automation",
        report: opts.report,
        onCreated: actor.profilePath
          ? (ratingKey, sectionId) => setPortraitPoster(client, ratingKey, sectionId, actor.profilePath!)
          : undefined,
      });
      log.info({ actor: actor.name }, "actor automation");
    } catch (err) {
      opts.report?.log(`✗ ${actor.name} — ${err instanceof Error ? err.message : "failed"}`);
      log.error({ err, actor: actor.name }, "actor automation failed");
    }
  }
  opts.report?.log("• done");
}

/** Use a TMDb portrait as a freshly created collection's poster (best effort). */
async function setPortraitPoster(
  client: MediaServer,
  ratingKey: string,
  sectionId: string,
  profilePath: string,
): Promise<void> {
  try {
    const url = tmdbImageUrl(profilePath);
    const image = await fetchRemoteImage(url);
    await client.uploadArtwork(ratingKey, "poster", image.buffer, image.contentType);
    await client.lockArtwork(sectionId, "collection", ratingKey, "poster");
    recordArtworkSource(ratingKey, "poster", "tmdb", "TMDb portrait", url);
  } catch {
    // A missing poster isn't worth failing the collection over.
  }
}

// ---------- Named-collection maintenance (studio / actor) ----------

interface LibraryContext {
  index: LibraryIndex;
  sections: LibrarySection[];
  collections: PlexCollection[];
  /** Existing collections, see nameKey(). */
  byName: Map<string, { ratingKey: string; smart?: boolean }>;
  /** On Plex a collection belongs to one library, on Jellyfin to the whole server. */
  perLibrary: boolean;
}

const nameKey = (perLibrary: boolean, sectionId: string | undefined, name: string) =>
  `${perLibrary ? (sectionId ?? "") : ""}:${normTitle(name)}`;

async function libraryContext(client: MediaServer): Promise<LibraryContext> {
  const [index, collections, sections] = await Promise.all([
    indexByIds(client),
    client.collections(),
    client.sections(),
  ]);
  const byName: LibraryContext["byName"] = new Map();
  const perLibrary = client.kind === "plex";
  for (const c of collections) byName.set(nameKey(perLibrary, c.sectionId, c.title), c);
  return { index, sections, collections, byName, perLibrary };
}

/** Every library's copies of these movies, and how many different ones that is. */
function ownedCopies(ctx: LibraryContext, tmdbIds: string[]) {
  const owned: IndexedItem[] = [];
  let count = 0;
  for (const id of tmdbIds) {
    const copies = ctx.sections.flatMap((s) => copyIn(ctx.index, s.id, "movie", id) ?? []);
    owned.push(...copies);
    if (copies.length > 0) count++;
  }
  return { owned, count };
}

/**
 * Make sure a collection called `name` holds every owned film in `owned`. Films
 * can live in different libraries and a Plex collection belongs to exactly one,
 * so there's one collection per library the films are in. On Jellyfin one holds
 * them all. Adds only — never removes what the user put there.
 */
async function syncNamedCollection(
  client: MediaServer,
  ctx: LibraryContext,
  name: string,
  owned: { ratingKey: string; sectionId: string }[],
  opts: {
    trigger: string;
    report?: AutomationReporter;
    onCreated?: (ratingKey: string, sectionId: string) => Promise<void>;
  },
): Promise<string[]> {
  const touched: string[] = [];
  const bySection = new Map<string, string[]>();
  for (const o of owned) {
    const { sectionId } = ctx.perLibrary ? o : owned[0];
    const keys = bySection.get(sectionId) ?? [];
    if (!keys.includes(o.ratingKey)) keys.push(o.ratingKey);
    bySection.set(sectionId, keys);
  }
  const multi = bySection.size > 1;

  for (const [sectionId, keys] of bySection) {
    const section = ctx.sections.find((s) => s.id === sectionId);
    if (!section) continue;
    const where = multi ? ` (${section.title})` : "";
    const key = nameKey(ctx.perLibrary, sectionId, name);
    const existing = ctx.byName.get(key);

    if (existing?.smart) {
      opts.report?.log(`· ${name}${where} — left alone: a smart collection has that name`);
    } else if (existing) {
      touched.push(existing.ratingKey);
      const children = await client.collectionChildren(existing.ratingKey);
      const present = new Set(children.map((c) => c.ratingKey));
      const toAdd = keys.filter((k) => !present.has(k));
      if (toAdd.length === 0) {
        opts.report?.log(`· ${name}${where} — already complete`);
        continue;
      }
      await client.addToCollection(existing.ratingKey, toAdd);
      opts.report?.log(`✓ ${name}${where} — added ${toAdd.length}`);
      recordActivity({
        kind: "collection-updated",
        title: name,
        detail: `added ${count(toAdd.length, "film")}`,
        status: "ok",
        trigger: opts.trigger,
      });
    } else {
      const created = await client.createCollection(sectionId, section.type, name, keys);
      touched.push(created.ratingKey);
      ctx.byName.set(key, { ratingKey: created.ratingKey });
      await opts.onCreated?.(created.ratingKey, sectionId);
      opts.report?.log(`✓ created “${name}”${where} (${keys.length} films)`);
      recordActivity({
        kind: "collection-created",
        title: `Created collection “${name}”`,
        detail: `${count(keys.length, "film")}`,
        status: "ok",
        trigger: opts.trigger,
      });
    }
  }
  return touched;
}

// ---------- Chart collections (trending / popular / top rated) ----------

const CHART_SIZE = 20;

const CHARTS: Record<ChartId, { name: string; path: string; type: "movie" | "show" }> = {
  "trending-movie": { name: "Trending movies", path: "/trending/movie/week", type: "movie" },
  "popular-movie": { name: "Popular movies", path: "/movie/popular", type: "movie" },
  "top_rated-movie": { name: "Top rated movies", path: "/movie/top_rated", type: "movie" },
  "trending-tv": { name: "Trending shows", path: "/trending/tv/week", type: "show" },
  "popular-tv": { name: "Popular shows", path: "/tv/popular", type: "show" },
  "top_rated-tv": { name: "Top rated shows", path: "/tv/top_rated", type: "show" },
};

/**
 * Keep a collection per chart holding the owned titles on it, in chart order.
 * MetaMagic owns these: titles that fall off the chart are removed.
 */
export async function runChartAutomation(
  client: MediaServer,
  log: FastifyBaseLogger,
  opts: RunOpts = {},
): Promise<void> {
  const cfg = getChartAutomation();
  if (!opts.manual && !cfg.enabled) return;
  if (cfg.charts.length === 0) {
    opts.report?.log("• no charts picked — choose some in settings.");
    return;
  }
  if (!tmdbConfigured()) {
    opts.report?.log("✗ Add a TMDb API key in Settings first.");
    return;
  }

  const ctx = opts.ctx ?? (await libraryContext(client));
  for (const id of cfg.charts) {
    const chart = CHARTS[id];
    try {
      opts.report?.setCurrent(`Checking ${chart.name}…`);
      const ranked = await chartTmdbIds(chart.path);
      const bySection = new Map<string, string[]>();
      const fitting = ctx.sections.filter((s) => s.type === chart.type);
      for (const libraries of ctx.perLibrary ? fitting.map((s) => [s]) : [fitting]) {
        const keys = ranked.flatMap((tmdbId) =>
          libraries.flatMap((s) => copyIn(ctx.index, s.id, chart.type, tmdbId)?.ratingKey ?? []),
        );
        if (keys.length > 0) bySection.set(libraries[0].id, [...new Set(keys)].slice(0, CHART_SIZE));
      }
      if (bySection.size === 0) {
        opts.report?.log(`· ${chart.name} — nothing on the chart is in your library`);
        continue;
      }
      for (const [sectionId, keys] of bySection) {
        await syncChartCollection(client, ctx, chart.name, sectionId, keys, {
          showOnHome: cfg.showOnHome,
          report: opts.report,
        });
      }
      log.info({ chart: id }, "chart automation");
    } catch (err) {
      opts.report?.log(`✗ ${chart.name} — ${err instanceof Error ? err.message : "failed"}`);
      log.error({ err, chart: id }, "chart automation failed");
    }
  }
  opts.report?.log("• done");
}

/** Make a collection hold exactly `keys`, in that order. */
async function syncChartCollection(
  client: MediaServer,
  ctx: LibraryContext,
  name: string,
  sectionId: string,
  keys: string[],
  opts: { showOnHome: boolean; report?: AutomationReporter },
): Promise<void> {
  const section = ctx.sections.find((s) => s.id === sectionId);
  if (!section) return;
  const several = ctx.perLibrary && ctx.sections.filter((s) => s.type === section.type).length > 1;
  const where = several ? ` (${section.title})` : "";
  const mapKey = nameKey(ctx.perLibrary, sectionId, name);
  if (ctx.byName.get(mapKey)?.smart) {
    opts.report?.log(`· ${name}${where} — left alone: a smart collection has that name`);
    return;
  }
  let ratingKey = ctx.byName.get(mapKey)?.ratingKey;

  if (!ratingKey) {
    ratingKey = (await client.createCollection(sectionId, section.type, name, keys)).ratingKey;
    ctx.byName.set(mapKey, { ratingKey });
    // New collections sort by release date; charts read in chart order.
    await client.setCollectionDisplay(ratingKey, { sort: "custom" });
    // Jellyfin has no rows for collections on its Home.
    if (opts.showOnHome && client.kind === "plex") {
      await client
        .setCollectionDisplay(ratingKey, { home: true, recommended: true })
        .catch((err) => opts.report?.log(`· ${name}${where} — not put on Home: ${(err as Error).message}`));
    }
    opts.report?.log(`✓ created “${name}”${where} (${keys.length})`);
    recordActivity({
      kind: "collection-created",
      title: `Created collection “${name}”`,
      detail: `${count(keys.length, "title")}`,
      status: "ok",
      trigger: "chart collections",
    });
  } else {
    const children = await client.collectionChildren(ratingKey);
    const want = new Set(keys);
    const present = new Set(children.map((c) => c.ratingKey));
    const stale = children.filter((c) => !want.has(c.ratingKey));
    const toAdd = keys.filter((k) => !present.has(k));
    for (const c of stale) await client.removeFromCollection(ratingKey, c.ratingKey);
    if (toAdd.length > 0) await client.addToCollection(ratingKey, toAdd);
    if (stale.length + toAdd.length === 0) {
      opts.report?.log(`· ${name}${where} — unchanged`);
    } else {
      opts.report?.log(`✓ ${name}${where} — ${toAdd.length} in, ${stale.length} out`);
      recordActivity({
        kind: "collection-updated",
        title: name,
        detail: `${toAdd.length} added, ${stale.length} removed`,
        status: "ok",
        trigger: "chart collections",
      });
    }
  }

  await client.setCollectionOrder(ratingKey, keys);
}

// ---------- Seasonal collections ----------

/** Dates are MM-DD; a window may wrap past New Year. */
export const SEASONS: Record<SeasonId, { name: string; keyword: string; start: string; end: string }> = {
  valentines: { name: "Valentine's Day", keyword: "valentine's day", start: "02-01", end: "02-14" },
  halloween: { name: "Halloween", keyword: "halloween", start: "10-01", end: "10-31" },
  thanksgiving: { name: "Thanksgiving", keyword: "thanksgiving", start: "11-01", end: "11-30" },
  christmas: { name: "Christmas", keyword: "christmas", start: "12-01", end: "12-31" },
};

export function inSeason(today: string, start: string, end: string): boolean {
  return start <= end ? today >= start && today <= end : today >= start || today <= end;
}

/**
 * Keep a collection of owned movies per holiday (by TMDb keyword) and show it
 * on Plex's Home only during its dates. Adds only, like the studio collections.
 */
export async function runSeasonalAutomation(
  client: MediaServer,
  log: FastifyBaseLogger,
  opts: RunOpts = {},
): Promise<void> {
  const cfg = getSeasonalAutomation();
  if (!opts.manual && !cfg.enabled) return;
  if (cfg.seasons.length === 0) {
    opts.report?.log("• no holidays picked — choose some in settings.");
    return;
  }
  if (!tmdbConfigured()) {
    opts.report?.log("✗ Add a TMDb API key in Settings first.");
    return;
  }

  const now = new Date();
  const today = `${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  const ctx = opts.ctx ?? (await libraryContext(client));

  for (const id of cfg.seasons) {
    const season = SEASONS[id];
    try {
      opts.report?.setCurrent(`Checking ${season.name}…`);
      const keyword = (await searchKeywords(season.keyword)).find(
        (k) => k.name.toLowerCase() === season.keyword,
      );
      if (!keyword) {
        opts.report?.log(`✗ ${season.name} — TMDb has no “${season.keyword}” keyword`);
        continue;
      }
      // shortcut: reads TMDb's 500 most popular titles for the keyword, so very obscure
      // holiday films are missed; page further if users report gaps.
      const movies = await discoverByKeyword(keyword.id, 25);
      const { owned } = ownedCopies(ctx, movies.map((m) => m.tmdbId));
      if (owned.length === 0) {
        opts.report?.log(`· ${season.name} — no holiday films in your library`);
        continue;
      }
      const collections = await syncNamedCollection(client, ctx, season.name, owned, {
        trigger: "seasonal collections",
        report: opts.report,
      });
      if (client.kind !== "plex") continue;
      const on = inSeason(today, season.start, season.end);
      for (const ratingKey of collections) {
        await client
          .setCollectionDisplay(ratingKey, { home: on, recommended: on })
          .catch((err) => opts.report?.log(`· ${season.name} — ${(err as Error).message}`));
      }
      opts.report?.log(`· ${season.name} — ${on ? "on Home now" : "off Home until its dates"}`);
      log.info({ season: id, on }, "seasonal automation");
    } catch (err) {
      opts.report?.log(`✗ ${season.name} — ${err instanceof Error ? err.message : "failed"}`);
      log.error({ err, season: id }, "seasonal automation failed");
    }
  }
  opts.report?.log("• done");
}

/** For each preset automation, whether it's switched on. */
export function presetSwitches(): boolean[] {
  return [
    getFranchiseAutoCreate().enabled,
    getAutoAddExisting().enabled,
    getStudioAutomation().enabled,
    getActorAutomation().enabled,
    getChartAutomation().enabled,
    getSeasonalAutomation().enabled,
  ];
}

export const presetAutomationsAnyEnabled = (): boolean => presetSwitches().some(Boolean);

/**
 * Auto-request missing (released, unowned) collection movies from Radarr.
 * Opt-in + acknowledged only; deduped so a movie is requested at most once, and
 * capped per sweep so it never dumps a giant search all at once. Daily-gated.
 */
export async function runAutoRequest(client: MediaServer, log: FastifyBaseLogger): Promise<void> {
  const auto = getArrAutoRequest();
  if (!auto.enabled || !auto.acknowledged || !tmdbConfigured()) return;
  const cfg = getArrConfig("radarr");
  if (!cfg?.rootFolder || !cfg.qualityProfileId) return;

  const last = getAppSetting(serverKey("arr_auto_request_last"));
  if (last && Date.now() - Number(last) < DAILY) return;

  const CAP = 40;
  const today = new Date().toISOString().slice(0, 10);
  // Read the libraries first: while it's down, today's turn isn't used up.
  const { index, collections } = await libraryContext(client);
  setAppSetting(serverKey("arr_auto_request_last"), String(Date.now()));
  let requested = 0;
  const titles: string[] = [];

  for (const coll of collections) {
    if (requested >= CAP) break;
    if (coll.smart) continue;
    try {
      const children = await client.collectionChildren(coll.ratingKey);
      const resolved = await resolveTmdbCollection(coll.ratingKey, coll.title, children).catch(
        () => undefined,
      );
      if (!resolved) continue;
      const parts = await getTmdbCollectionParts(resolved.id);
      if (!parts) continue;

      for (const p of parts.parts) {
        if (requested >= CAP) break;
        if (index.has(`tmdb:movie-${p.tmdbId}`)) continue; // already owned
        if (!p.releaseDate || p.releaseDate > today) continue; // unreleased
        if (arrAlreadyRequested(p.tmdbId)) continue;
        try {
          await radarrRequest(cfg, p.tmdbId);
          markArrRequested(p.tmdbId);
          requested++;
          titles.push(p.title);
          recordActivity(
            {
              kind: "download-request",
              title: `Requested “${p.title}”`,
              detail: `Radarr (auto) — for ${coll.title}`,
              status: "ok",
              trigger: "auto",
            },
            { notify: false },
          );
        } catch (err) {
          log.error({ err, tmdbId: p.tmdbId }, "auto-request failed");
        }
      }
    } catch (err) {
      log.error({ err, collection: coll.title }, "auto-request collection failed");
    }
  }
  if (requested > 0) {
    log.info({ requested }, "radarr auto-request sweep");
    // One message for the whole sweep instead of up to 40.
    void notifyActivityEvent({
      id: 0,
      ts: Date.now(),
      kind: "download-request",
      title: `Requested ${requested} missing film${requested === 1 ? "" : "s"}`,
      detail: titles.join("\n"),
      status: "ok",
      trigger: "Radarr (auto)",
    });
  }
}

let turn: Promise<unknown> = Promise.resolve();

/** One run after the other: two at once would each make the collection that's missing. */
export function inTurn(run: () => Promise<void>): Promise<void> {
  const mine = turn.then(run);
  turn = mine.catch(() => {});
  return mine;
}

/**
 * Scheduler entry point — the preset automations. Gated to once per day on the
 * time-based tick; `ignoreGate` lets the change-watcher fire them the moment new
 * content appears.
 */
export const runPresetAutomations = (
  client: MediaServer,
  log: FastifyBaseLogger,
  opts: { ignoreGate?: boolean } = {},
): Promise<void> => inTurn(() => presetSweep(client, log, opts));

async function presetSweep(
  client: MediaServer,
  log: FastifyBaseLogger,
  opts: { ignoreGate?: boolean },
): Promise<void> {
  if (!presetAutomationsAnyEnabled()) return;

  const last = automationsLastRunAt();
  if (!opts.ignoreGate && last && Date.now() - last < DAILY) return;
  // Read the libraries first: while it's down, today's turn isn't used up.
  const ctx = await libraryContext(client);
  setAppSetting(serverKey("automations_presets_last_run"), String(Date.now()));

  const sweep = {
    "franchise auto-create": runFranchiseAutoCreate,
    "auto-add": runAutoAddExisting,
    "studio automation": runStudioAutomation,
    "actor automation": runActorAutomation,
    "chart automation": runChartAutomation,
    "seasonal automation": runSeasonalAutomation,
  };
  for (const [name, run] of Object.entries(sweep)) {
    try {
      await run(client, log, { ctx });
    } catch (err) {
      log.error({ err }, `${name} threw`);
    }
  }
}
