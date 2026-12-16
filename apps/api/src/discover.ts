import type {
  DiscoveredCollection,
  LibraryScanResult,
  ScanFilm,
  StudioSuggestion,
} from "@metamagic/shared";
import type { PlexClient } from "./plex.js";
import {
  collectionPosterUrl,
  movieDetails,
  movieTopCast,
  tmdbConfigured,
  tmdbThumbUrl,
  TmdbError,
  type CastMember,
  type MovieCompany,
} from "./tmdb.js";
import type { ProgressReporter } from "./mediux.js";
import { getStudioAutomation } from "./automations.js";
import {
  normTitle,
  ownedMovies,
  rankActors,
  saveActorSuggestions,
  toScanFilm,
} from "./actor-suggest.js";

/** Movies looked up on TMDb at once (two cached calls each). */
const CONCURRENCY = 6;
/** Fewer owned films than this isn't worth suggesting a studio for. */
const MIN_STUDIO_FILMS = 2;
const MAX_STUDIOS = 150;

interface Bucket {
  id: number;
  name: string;
  owned: ScanFilm[];
  sectionId: string;
  /** How many of the owned films sit in each existing Plex collection (by normalised title). */
  collectionVotes: Map<string, number>;
}

/** Franchise names drop a trailing "Collection" so "Alien" matches "Alien Collection". */
function normalize(name: string): string {
  return name
    .toLowerCase()
    .replace(/\s+collection\s*$/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** The library the most films are in — a collection can only hold one library's items. */
function majoritySection(films: ScanFilm[], fallback: string): string {
  const counts = new Map<string, number>();
  for (const f of films) if (f.sectionId) counts.set(f.sectionId, (counts.get(f.sectionId) ?? 0) + 1);
  let best = fallback;
  let bestCount = 0;
  for (const [id, n] of counts) {
    if (n > bestCount) {
      best = id;
      bestCount = n;
    }
  }
  return best;
}

/**
 * "Collections you could create": one pass over the movie libraries that finds
 * every kind of collection MetaMagic can build — franchises (TMDb collections),
 * actors who lead several of your films, and studios you own several films
 * from. TMDb lookups are cached for 30 days, so a rescan is nearly free.
 *
 * A franchise is only *recommended* when its films aren't already grouped in a
 * Plex collection. We detect that by membership (which existing collection the
 * owned films actually live in), not just by name — a "Batman (Nolan)"
 * collection should stop us re-suggesting "The Dark Knight Collection". Ones
 * that already exist are still returned, flagged with `existing`.
 *
 * Actor results are also stored as the Automations card's suggestions, so
 * both places always agree.
 */
export async function scanLibrary(
  client: PlexClient,
  report?: ProgressReporter<LibraryScanResult>,
  /** Which kinds to look for; the franchise automation only needs franchises. */
  kinds: ReadonlySet<LibraryScanResult["kind"]> = new Set(["franchise", "actor", "studio"]),
): Promise<LibraryScanResult[]> {
  if (!tmdbConfigured()) {
    throw new TmdbError("Add a TMDb API key in Settings → Integrations to scan for collections.", 428);
  }

  const existing = await client.collections();
  // Normalised title → the Plex collection, for resolving membership back to a
  // real collection (item memberships only carry the collection's title).
  const existingByNorm = new Map<string, (typeof existing)[number]>();
  for (const c of existing) existingByNorm.set(normalize(c.title), c);
  const existingTitles = new Map(existing.map((c) => [normTitle(c.title), c.title]));

  const owned = await ownedMovies(client, report);
  const fallbackSection = [...owned.values()][0]?.sectionId ?? "";
  report?.log(`• checking ${owned.size} movies`);

  // ---- TMDb lookups (collection + companies, and top cast) ----
  const details = new Map<string, { collection?: { id: number; name: string }; companies: MovieCompany[] }>();
  const casts = new Map<string, CastMember[]>();
  const ids = [...owned.keys()];
  let failures = 0;
  let lastError: unknown;
  for (let i = 0; i < ids.length; i += CONCURRENCY) {
    const batch = ids.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (tmdbId) => {
        const wantCast = kinds.has("actor");
        const [d, c] = await Promise.allSettled([
          movieDetails(tmdbId),
          wantCast ? movieTopCast(tmdbId) : Promise.resolve([]),
        ]);
        if (d.status === "fulfilled") details.set(tmdbId, d.value);
        if (c.status === "fulfilled" && wantCast) casts.set(tmdbId, c.value);
        if (d.status === "rejected" && (!wantCast || c.status === "rejected")) {
          failures++;
          lastError = d.reason;
        }
      }),
    );
    report?.setCurrent(`Checked ${Math.min(i + CONCURRENCY, ids.length)} of ${ids.length} movies…`);
  }
  // Every lookup failed (bad key, TMDb down) — say so instead of "nothing found".
  if (ids.length > 0 && failures === ids.length) {
    throw lastError instanceof Error ? lastError : new TmdbError("TMDb lookups failed.", 502);
  }

  // ---- Franchises ----
  const buckets = new Map<number, Bucket>();
  for (const [tmdbId, film] of owned) {
    const belongs = details.get(tmdbId)?.collection;
    if (!belongs) continue;
    const bucket = buckets.get(belongs.id) ?? {
      id: belongs.id,
      name: belongs.name,
      owned: [],
      sectionId: film.sectionId ?? fallbackSection,
      collectionVotes: new Map<string, number>(),
    };
    bucket.owned.push(toScanFilm(film));
    // Tally which existing collections this film already belongs to.
    for (const tag of new Set(film.collections)) {
      const key = normalize(tag);
      bucket.collectionVotes.set(key, (bucket.collectionVotes.get(key) ?? 0) + 1);
    }
    buckets.set(belongs.id, bucket);
  }

  /** The existing collection these films already live in, if any. */
  function resolveExisting(b: Bucket): DiscoveredCollection["existing"] {
    // A collection named after the franchise is the clearest signal.
    const byName = existingByNorm.get(normalize(b.name));
    if (byName) {
      const ownedCount = b.collectionVotes.get(normalize(byName.title)) ?? 0;
      return { ratingKey: byName.ratingKey, title: byName.title, ownedCount };
    }
    // Otherwise, an existing collection that holds a strong majority of the
    // franchise's owned films (differently named, e.g. a director cut) counts.
    const need = Math.max(2, Math.ceil(b.owned.length * 0.6));
    let best: { norm: string; count: number } | undefined;
    for (const [norm, count] of b.collectionVotes) {
      if (count >= need && (!best || count > best.count)) best = { norm, count };
    }
    if (best) {
      const coll = existingByNorm.get(best.norm);
      if (coll) return { ratingKey: coll.ratingKey, title: coll.title, ownedCount: best.count };
    }
    return undefined;
  }

  const franchises: LibraryScanResult[] = [...buckets.values()]
    .map<LibraryScanResult>((b) => ({
      kind: "franchise",
      tmdbCollectionId: b.id,
      name: b.name,
      posterUrl: collectionPosterUrl(undefined),
      owned: b.owned,
      totalParts: b.owned.length,
      sectionId: majoritySection(b.owned, b.sectionId),
      existing: resolveExisting(b),
    }))
    // Franchises you can create come first; ones you already have sink below.
    .sort((a, b) => {
      const ea = a.kind === "franchise" && !!a.existing;
      const eb = b.kind === "franchise" && !!b.existing;
      if (ea !== eb) return ea ? 1 : -1;
      return (b as DiscoveredCollection).owned.length - (a as DiscoveredCollection).owned.length;
    });

  // ---- Actors (shared with the Automations card) ----
  const films = new Map([...owned].map(([id, f]) => [id, toScanFilm(f)]));
  const actors: LibraryScanResult[] = kinds.has("actor")
    ? saveActorSuggestions(rankActors(films, casts, existingTitles)).suggestions.map((a) => ({
        kind: "actor" as const,
        ...a,
      }))
    : [];

  // ---- Studios ----
  const studioTally = new Map<number, { company: MovieCompany; films: ScanFilm[] }>();
  for (const [tmdbId, film] of kinds.has("studio") ? films : new Map<string, ScanFilm>()) {
    // A company credited twice on one film still counts that film once.
    const seen = new Set<number>();
    for (const company of details.get(tmdbId)?.companies ?? []) {
      if (seen.has(company.id)) continue;
      seen.add(company.id);
      const entry = studioTally.get(company.id) ?? { company, films: [] };
      entry.films.push(film);
      studioTally.set(company.id, entry);
    }
  }
  const automatedStudios = new Set(getStudioAutomation().studios.map((s) => s.companyId));
  const studios: LibraryScanResult[] = [...studioTally.values()]
    .filter((s) => s.films.length >= MIN_STUDIO_FILMS)
    .map<StudioSuggestion>((s) => ({
      companyId: s.company.id,
      name: s.company.name,
      logoUrl: s.company.logoPath ? tmdbThumbUrl(s.company.logoPath) : undefined,
      films: [...s.films].sort((a, b) => (b.year ?? 0) - (a.year ?? 0)),
      configured: automatedStudios.has(s.company.id),
      existingCollection: existingTitles.get(normTitle(s.company.name)),
    }))
    .sort((a, b) => b.films.length - a.films.length || a.name.localeCompare(b.name))
    .slice(0, MAX_STUDIOS)
    .map((s) => ({ kind: "studio", ...s }));

  const creatable = franchises.filter((f) => f.kind === "franchise" && !f.existing).length;
  report?.log(
    `• franchises: ${creatable} you could create, ${franchises.length - creatable} already in a collection`,
  );
  if (kinds.has("actor")) report?.log(`• actors & actresses: ${actors.length} leading 2+ of your films`);
  if (kinds.has("studio")) report?.log(`• studios: ${studios.length} with ${MIN_STUDIO_FILMS}+ of your films`);
  if (failures) report?.log(`· ${failures} movie(s) couldn't be checked on TMDb`);

  const all = [...(kinds.has("franchise") ? franchises : []), ...actors, ...studios];
  for (const r of all) report?.push(r);
  return all;
}

/** Franchise-only scan, for the franchise auto-create automation. */
export async function discoverCollections(client: PlexClient): Promise<DiscoveredCollection[]> {
  const results = await scanLibrary(client, undefined, new Set(["franchise"]));
  return results.flatMap((r) => {
    if (r.kind !== "franchise") return [];
    const { kind: _kind, ...franchise } = r;
    return [franchise];
  });
}
