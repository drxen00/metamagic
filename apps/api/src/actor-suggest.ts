import type {
  ActorSuggestion,
  CollectionSuggestions,
  PlexCollection,
  ScanFilm,
  StudioSuggestion,
} from "@metamagic/shared";
import type { MediaServer } from "./media-server.js";
import { getAppSetting, serverKey, setAppSetting } from "./db.js";
import { tmdbThumbUrl, type CastMember } from "./tmdb.js";

/**
 * The actors and studios the last library scan found, for the Automations page.
 * They're stored so they survive a page reload. Whether you already have a
 * collection of one is looked up each time: that changes without a scan.
 */

const SETTING_KEY = "actor_suggestions";
/** Billing positions that count as a lead — matches the automation's default. */
export const LEAD_BILLING = 3;
/** Fewer than this many lead roles isn't worth suggesting. */
const MIN_SUGGEST = 2;
const MAX_SUGGESTIONS = 150;

/** A name to compare by: its letters and digits, in any alphabet. */
export function normTitle(s: string): string {
  return s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

/** Comparable name → title, of the collections you have. */
export const titlesByName = (collections: PlexCollection[]): Map<string, string> =>
  new Map(collections.map((c) => [normTitle(c.title), c.title]));

/** What the last scan found, as it was then. */
export function storedSuggestions(): CollectionSuggestions {
  try {
    // "suggestions" is what the actors were called before the studios joined them.
    const { suggestions, ...stored } = JSON.parse(getAppSetting(serverKey(SETTING_KEY)) ?? "{}");
    return { ...stored, actors: stored.actors ?? suggestions ?? [] };
  } catch {
    return { actors: [] }; // corrupt: as good as never scanned
  }
}

/** The last scan's finds, with the collections you have by now. */
export async function getSuggestions(client: MediaServer): Promise<CollectionSuggestions> {
  const { scannedAt, actors, studios } = storedSuggestions();
  const titles = titlesByName(await client.collections());
  const current = <T extends { name: string }>(s: T) => ({
    ...s,
    existingCollection: titles.get(normTitle(s.name)),
  });
  return { scannedAt, actors: actors.map(current), studios: studios?.map(current) };
}

export function saveSuggestions(actors: ActorSuggestion[], studios: StudioSuggestion[]): void {
  const found: CollectionSuggestions = { scannedAt: Date.now(), actors, studios };
  setAppSetting(serverKey(SETTING_KEY), JSON.stringify(found));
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
