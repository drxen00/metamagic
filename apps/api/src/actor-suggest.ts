import type { ActorSuggestion, ActorSuggestions, ScanFilm } from "@metamagic/shared";
import type { MediaServer } from "./media-server.js";
import { mapLimit } from "./map-limit.js";
import { getAppSetting, serverKey, setAppSetting } from "./db.js";
import { getActorAutomation } from "./automations.js";
import { movieTopCast, tmdbConfigured, tmdbThumbUrl, TmdbError, type CastMember } from "./tmdb.js";
import { count } from "./count.js";
import type { ProgressReporter } from "./mediux.js";

/**
 * Actor-collection suggestions: walk the movie libraries, look up each film's
 * top-billed cast on TMDb (cached 30 days), and rank the actors who lead the
 * most films you own. The last scan is stored so the suggestions survive a page
 * reload; whether each actor is already in the automation is filled in live.
 *
 * Both the Automations card's scan and the Collections page's library scan
 * rank and store through here, so they always show the same list.
 */

const SETTING_KEY = "actor_suggestions";
/** Billing positions that count as a lead — matches the automation's default. */
export const LEAD_BILLING = 3;
/** Fewer than this many lead roles isn't worth suggesting. */
const MIN_SUGGEST = 2;
const MAX_SUGGESTIONS = 150;
const CONCURRENCY = 6;

export function normTitle(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

/** The stored suggestions, with `configured` reflecting the current automation. */
export function getActorSuggestions(): ActorSuggestions {
  let stored: ActorSuggestions = { suggestions: [] };
  const raw = getAppSetting(serverKey(SETTING_KEY));
  if (raw) {
    try {
      stored = JSON.parse(raw) as ActorSuggestions;
    } catch {
      // corrupt — treat as never scanned
    }
  }
  const configured = new Set(getActorAutomation().actors.map((a) => a.personId));
  return {
    scannedAt: stored.scannedAt,
    suggestions: stored.suggestions.map((s) => ({ ...s, configured: configured.has(s.personId) })),
  };
}

/**
 * Rank actors by how many owned films they lead.
 * @param movies owned movies, one per TMDb id
 * @param casts  each movie's top-billed cast, by TMDb id (missing = lookup failed)
 * @param existingTitles normalised Plex collection title → actual title
 */
export function rankActors(
  movies: Map<string, ScanFilm>,
  casts: Map<string, CastMember[]>,
  existingTitles: Map<string, string>,
): ActorSuggestion[] {
  const tally = new Map<number, { name: string; profilePath?: string; films: ScanFilm[] }>();
  for (const [tmdbId, film] of movies) {
    for (const c of casts.get(tmdbId) ?? []) {
      if (c.order >= LEAD_BILLING) continue;
      const entry = tally.get(c.personId) ?? { name: c.name, profilePath: c.profilePath, films: [] };
      entry.films.push(film);
      tally.set(c.personId, entry);
    }
  }
  return [...tally]
    .filter(([, t]) => t.films.length >= MIN_SUGGEST)
    .map(([personId, t]) => ({
      personId,
      name: t.name,
      profilePath: t.profilePath,
      profileUrl: t.profilePath ? tmdbThumbUrl(t.profilePath) : undefined,
      leadCount: t.films.length,
      films: [...t.films].sort((a, b) => (b.year ?? 0) - (a.year ?? 0)),
      existingCollection: existingTitles.get(normTitle(t.name)),
    }))
    .sort((a, b) => b.leadCount - a.leadCount || a.name.localeCompare(b.name))
    .slice(0, MAX_SUGGESTIONS);
}

/** Store a scan's actor suggestions and return them with `configured` filled in. */
export function saveActorSuggestions(suggestions: ActorSuggestion[]): ActorSuggestions {
  const result: ActorSuggestions = { scannedAt: Date.now(), suggestions };
  setAppSetting(serverKey(SETTING_KEY), JSON.stringify(result));
  return getActorSuggestions();
}

/** Every owned movie once (first copy wins), even if it's in more than one library. */
export async function ownedMovies(
  client: MediaServer,
  report?: { setCurrent(s: string): void },
): Promise<Map<string, ScanFilm & { collections: string[] }>> {
  const movies = new Map<string, ScanFilm & { collections: string[] }>();
  for (const section of (await client.sections()).filter((s) => s.type === "movie")) {
    report?.setCurrent(`Reading ${section.title}…`);
    for (const item of await client.withCollections(await client.allItems(section.id))) {
      if (item.type !== "movie" || !item.tmdbId) continue;
      const memberships = (item.collections ?? []).map((c) => c.tag);
      const seen = movies.get(item.tmdbId);
      if (seen) {
        // A second copy (e.g. a 4K library): keep the first, but remember
        // which collections this copy is in too.
        seen.collections.push(...memberships);
        continue;
      }
      movies.set(item.tmdbId, {
        ratingKey: item.ratingKey,
        title: item.title,
        year: item.year,
        thumb: item.thumb,
        sectionId: item.librarySectionId ?? section.id,
        collections: memberships,
      });
    }
  }
  return movies;
}

/** Strip scan-internal fields before a film goes into a suggestion. */
export function toScanFilm(f: ScanFilm): ScanFilm {
  return { ratingKey: f.ratingKey, title: f.title, year: f.year, thumb: f.thumb, sectionId: f.sectionId };
}

export async function scanActorSuggestions(
  client: MediaServer,
  report?: ProgressReporter<ActorSuggestion>,
): Promise<ActorSuggestions> {
  if (!tmdbConfigured()) {
    throw new TmdbError("Add a TMDb API key in Settings to scan for actors.", 428);
  }

  const owned = await ownedMovies(client, report);
  const movies = new Map([...owned].map(([id, f]) => [id, toScanFilm(f)]));
  report?.log(`• checking the cast of ${movies.size} movies`);

  const casts = new Map<string, CastMember[]>();
  const entries = [...movies.keys()];
  let failures = 0;
  let lastError: unknown;
  let checked = 0;
  await mapLimit(entries, CONCURRENCY, async (tmdbId) => {
    try {
      casts.set(tmdbId, await movieTopCast(tmdbId));
    } catch (err) {
      failures++;
      lastError = err;
    }
    report?.setCurrent(`Checked ${++checked} of ${entries.length} movies…`);
  });
  // Every lookup failed (bad key, TMDb down) — say so instead of "no suggestions".
  if (entries.length > 0 && failures === entries.length) {
    throw lastError instanceof Error ? lastError : new TmdbError("TMDb lookups failed.", 502);
  }

  // A same-named collection exists but isn't auto-synced — still worth suggesting.
  const existingTitles = new Map((await client.collections()).map((c) => [normTitle(c.title), c.title]));
  const suggestions = rankActors(movies, casts, existingTitles);
  report?.log(
    `• found ${count(suggestions.length, "actor")} with ${MIN_SUGGEST}+ lead roles` +
      (failures ? ` (${count(failures, "movie")} couldn't be checked)` : ""),
  );
  return saveActorSuggestions(suggestions);
}
