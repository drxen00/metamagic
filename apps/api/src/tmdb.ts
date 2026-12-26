import type { ArtworkOption } from "@metamagic/shared";
import {
  cacheCast,
  cacheMovieCollection,
  cacheProviders,
  getCachedCast,
  getAppSetting,
  getCachedMovieCollection,
  getCachedProviders,
} from "./db.js";

const TMDB_API = "https://api.themoviedb.org/3";
const IMG_PREVIEW = "https://image.tmdb.org/t/p/w342";
const IMG_FULL = "https://image.tmdb.org/t/p/original";
const IMG_LOGO = "https://image.tmdb.org/t/p/w92";
/** Streaming-provider logo size downloaded for overlay badges (crisp up to 2× scale). */
const IMG_PROVIDER_LOGO = "https://image.tmdb.org/t/p/w300";

export class TmdbError extends Error {
  constructor(
    message: string,
    public status = 502,
  ) {
    super(message);
  }
}

/** The user's TMDb key. Without one it throws, saying where to add it. */
export function tmdbKey(): string {
  const key = getAppSetting("tmdb_api_key");
  if (!key) {
    throw new TmdbError("No TMDb API key yet. Add one in Settings, under Integrations.", 428);
  }
  return key;
}

async function tmdbFetch<T>(path: string, key = tmdbKey()): Promise<T> {
  const url = new URL(`${TMDB_API}${path}`);
  url.searchParams.set("api_key", key);
  const ask = () => fetch(url, { signal: AbortSignal.timeout(15_000) });
  let res = await ask();
  // Too many requests at once: wait as long as TMDb says, then try again.
  for (let tries = 0; res.status === 429 && tries < 3; tries++) {
    const seconds = Math.min(Number(res.headers.get("retry-after")) || 1, 10);
    await new Promise((r) => setTimeout(r, seconds * 1000));
    res = await ask();
  }
  if (res.status === 401) throw new TmdbError("TMDb rejected the API key.", 401);
  if (!res.ok) throw new TmdbError(`TMDb returned ${res.status}`, res.status === 404 ? 404 : 502);
  return (await res.json()) as T;
}

export async function validateTmdbKey(key: string): Promise<boolean> {
  try {
    await tmdbFetch("/configuration", key);
    return true;
  } catch (err) {
    if (err instanceof TmdbError && err.status === 401) return false;
    throw err;
  }
}

interface TmdbImage {
  file_path: string;
  iso_639_1: string | null;
  vote_average: number;
}

interface TmdbImages {
  posters?: TmdbImage[];
  backdrops?: TmdbImage[];
  stills?: TmdbImage[];
}

export interface PosterLanguagePrefs {
  /** ISO 639-1 codes, most preferred first. */
  languages: string[];
  includeTextless: boolean;
}

/** Which TMDb artwork languages to offer (Settings → Integrations). Defaults to
 *  English + textless, which was the only behavior before this was configurable. */
export function posterLanguagePrefs(): PosterLanguagePrefs {
  const languages = (getAppSetting("tmdb_poster_languages") ?? "")
    .split(",")
    .map((l) => l.trim().toLowerCase())
    .filter((l) => /^[a-z]{2}$/.test(l));
  return {
    languages: languages.length > 0 ? [...new Set(languages)] : ["en"],
    includeTextless: getAppSetting("tmdb_poster_textless") !== "false",
  };
}

/** TMDb's include_image_language value: the languages, plus "null" for textless. */
function imageLanguageParam(prefs: PosterLanguagePrefs): string {
  return [...prefs.languages, ...(prefs.includeTextless ? ["null"] : [])].join(",");
}

/**
 * Order artwork for the picker: the primary language and textless images first
 * (best-rated first, interleaved), then each fallback language in priority
 * order. With the default (English only) this is plain best-rated-first — the
 * order before languages were configurable.
 */
function toArtworkOptions(images: TmdbImage[], prefs: PosterLanguagePrefs): ArtworkOption[] {
  const rank = (lang: string | null) => {
    if (lang === null) return 0; // textless sits with the primary language
    const i = prefs.languages.indexOf(lang);
    return i < 0 ? prefs.languages.length : i;
  };
  return [...images]
    .sort((a, b) => rank(a.iso_639_1) - rank(b.iso_639_1) || b.vote_average - a.vote_average)
    .slice(0, 40)
    .map((img) => ({
      applyUrl: `${IMG_FULL}${img.file_path}`,
      previewUrl: `${IMG_PREVIEW}${img.file_path}`,
      provider: img.iso_639_1 ? `tmdb · ${img.iso_639_1}` : "tmdb · textless",
    }));
}

export async function tmdbArtwork(
  tmdbId: string,
  mediaType: "movie" | "tv" | "collection",
  kind: "poster" | "art",
): Promise<ArtworkOption[]> {
  const prefs = posterLanguagePrefs();
  const data = await tmdbFetch<TmdbImages>(
    `/${mediaType}/${tmdbId}/images?include_image_language=${imageLanguageParam(prefs)}`,
  );
  return toArtworkOptions((kind === "poster" ? data.posters : data.backdrops) ?? [], prefs);
}

/** Season posters (TMDb has no season backdrops). */
export async function tmdbSeasonArtwork(
  tmdbShowId: string,
  seasonNumber: number,
  kind: "poster" | "art",
): Promise<ArtworkOption[]> {
  if (kind === "art") return [];
  const prefs = posterLanguagePrefs();
  const data = await tmdbFetch<TmdbImages>(
    `/tv/${tmdbShowId}/season/${seasonNumber}/images?include_image_language=${imageLanguageParam(prefs)}`,
  );
  return toArtworkOptions(data.posters ?? [], prefs);
}

/** Episode stills, TMDb's nearest thing to title cards. */
export async function tmdbEpisodeArtwork(
  tmdbShowId: string,
  seasonNumber: number,
  episodeNumber: number,
): Promise<ArtworkOption[]> {
  const prefs = posterLanguagePrefs();
  const data = await tmdbFetch<TmdbImages>(
    `/tv/${tmdbShowId}/season/${seasonNumber}/episode/${episodeNumber}/images?include_image_language=${imageLanguageParam(prefs)}`,
  );
  return toArtworkOptions(data.stills ?? [], prefs);
}

interface TmdbCollectionSearch {
  results?: { id: number; name: string; poster_path?: string | null }[];
}

export interface TmdbCollectionOption {
  id: number;
  name: string;
  posterUrl?: string;
}

/** Full search results, for the "pick the right collection" UI. */
export async function searchTmdbCollections(query: string): Promise<TmdbCollectionOption[]> {
  const data = await tmdbFetch<TmdbCollectionSearch>(
    `/search/collection?query=${encodeURIComponent(query)}`,
  );
  return (data.results ?? []).slice(0, 12).map((r) => ({
    id: r.id,
    name: r.name,
    posterUrl: r.poster_path ? `${IMG_PREVIEW}${r.poster_path}` : undefined,
  }));
}

interface TmdbKeywordSearch {
  results?: { id: number; name: string }[];
}

/** Keyword search — powers character/franchise rules ("scooby-doo", "marvel cinematic universe"). */
export async function searchKeywords(query: string): Promise<{ id: number; name: string }[]> {
  const data = await tmdbFetch<TmdbKeywordSearch>(
    `/search/keyword?query=${encodeURIComponent(query)}`,
  );
  return (data.results ?? []).slice(0, 15);
}

/** A TV show's seasons from TMDb, for missing-season detection. */
export async function tmdbTvSeasons(
  tmdbId: string,
): Promise<{ season: number; name?: string; airDate?: string; episodes: number }[]> {
  const data = await tmdbFetch<{
    seasons?: { season_number: number; name?: string; air_date?: string; episode_count?: number }[];
  }>(`/tv/${tmdbId}`);
  return (data.seasons ?? []).map((s) => ({
    season: s.season_number,
    name: s.name,
    airDate: s.air_date || undefined,
    episodes: s.episode_count ?? 0,
  }));
}

export interface CompanySearchResult {
  id: number;
  name: string;
  logoUrl?: string;
  originCountry?: string;
}

/** Search TMDb production companies (studios) by name. */
export async function searchCompanies(query: string): Promise<CompanySearchResult[]> {
  const data = await tmdbFetch<{
    results?: { id: number; name: string; logo_path?: string | null; origin_country?: string }[];
  }>(`/search/company?query=${encodeURIComponent(query)}`);
  return (data.results ?? []).slice(0, 15).map((c) => ({
    id: c.id,
    name: c.name,
    logoUrl: c.logo_path ? `${IMG_LOGO}${c.logo_path}` : undefined,
    originCountry: c.origin_country || undefined,
  }));
}

export interface PersonSearchResult {
  id: number;
  name: string;
  profilePath?: string;
  profileUrl?: string;
  knownFor: string[];
}

/** Search TMDb people by name, actors first. */
export async function searchPeople(query: string): Promise<PersonSearchResult[]> {
  const data = await tmdbFetch<{
    results?: {
      id: number;
      name: string;
      profile_path?: string | null;
      known_for_department?: string;
      popularity?: number;
      known_for?: { title?: string; name?: string }[];
    }[];
  }>(`/search/person?query=${encodeURIComponent(query)}&include_adult=false`);
  return (data.results ?? [])
    .filter((p) => !p.known_for_department || p.known_for_department === "Acting")
    .slice(0, 15)
    .map((p) => ({
      id: p.id,
      name: p.name,
      profilePath: p.profile_path ?? undefined,
      profileUrl: p.profile_path ? `${IMG_LOGO}${p.profile_path}` : undefined,
      knownFor: (p.known_for ?? [])
        .map((k) => k.title ?? k.name)
        .filter((t): t is string => !!t)
        .slice(0, 3),
    }));
}

/** One film an actor appears in, with their billing position. */
export interface PersonMovieCredit {
  tmdbId: string;
  title: string;
  /** 0-based billing order (0 = top-billed). */
  order: number;
}

const personCreditsCache = new Map<number, { at: number; credits: PersonMovieCredit[] }>();

/**
 * Every film a person is credited in as cast, with billing order. Uncredited
 * cameos are dropped. Cached in-memory (6h) — the picker and the automation
 * run reuse the same lookup.
 */
export async function personMovieCredits(personId: number): Promise<PersonMovieCredit[]> {
  const hit = personCreditsCache.get(personId);
  if (hit && Date.now() - hit.at < COMPANY_STATS_TTL) return hit.credits;
  const data = await tmdbFetch<{
    cast?: { id: number; title?: string; order?: number; character?: string; adult?: boolean }[];
  }>(`/person/${personId}/movie_credits`);
  const best = new Map<string, PersonMovieCredit>();
  for (const c of data.cast ?? []) {
    if (c.adult || /uncredited/i.test(c.character ?? "")) continue;
    const credit = { tmdbId: String(c.id), title: c.title ?? "", order: c.order ?? 999 };
    // Same film listed twice (two characters) — keep the higher billing.
    const prev = best.get(credit.tmdbId);
    if (!prev || credit.order < prev.order) best.set(credit.tmdbId, credit);
  }
  const credits = [...best.values()];
  personCreditsCache.set(personId, { at: Date.now(), credits });
  return credits;
}

/** One top-billed cast member of a movie. */
export interface CastMember {
  personId: number;
  name: string;
  /** 0-based billing order. */
  order: number;
  profilePath?: string;
}

/**
 * A movie's top-billed cast (first 5, uncredited dropped), cached for 30 days —
 * credits rarely change, so a library rescan is nearly free after the first.
 */
export async function movieTopCast(tmdbMovieId: string): Promise<CastMember[]> {
  const cached = getCachedCast<CastMember>(tmdbMovieId);
  if (cached) return cached;
  return keepCast(tmdbMovieId, await tmdbFetch<TmdbCredits>(`/movie/${tmdbMovieId}/credits`));
}

interface TmdbCredits {
  cast?: { id: number; name: string; order?: number; character?: string; profile_path?: string | null }[];
}

function keepCast(tmdbMovieId: string, data: TmdbCredits): CastMember[] {
  const cast = (data.cast ?? [])
    .filter((c) => !/uncredited/i.test(c.character ?? ""))
    .sort((a, b) => (a.order ?? 999) - (b.order ?? 999))
    .slice(0, 5)
    .map((c) => ({
      personId: c.id,
      name: c.name,
      order: c.order ?? 999,
      profilePath: c.profile_path ?? undefined,
    }));
  cacheCast(tmdbMovieId, cast);
  return cast;
}

/** Small TMDb profile/poster thumbnail URL. */
export function tmdbThumbUrl(filePath: string): string {
  return `${IMG_LOGO}${filePath}`;
}

/** Full-size TMDb image URL for a profile/poster path. */
export function tmdbImageUrl(filePath: string): string {
  return `${IMG_FULL}${filePath}`;
}

const companyStatsCache = new Map<number, { at: number; ids: string[]; total: number }>();
const COMPANY_STATS_TTL = 6 * 60 * 60 * 1000;

/**
 * A company's movie TMDb ids (capped at 5 pages, like discovery) plus TMDb's
 * exact total film count. Cached in-memory so the studio picker can enrich many
 * candidates without hammering TMDb, and so the actual run reuses the ids.
 */
export async function companyMovieStats(
  companyId: number,
): Promise<{ ids: string[]; total: number }> {
  const hit = companyStatsCache.get(companyId);
  if (hit && Date.now() - hit.at < COMPANY_STATS_TTL) return { ids: hit.ids, total: hit.total };
  const ids: string[] = [];
  let total = 0;
  const maxPages = 5;
  for (let page = 1; page <= maxPages; page++) {
    const data = await tmdbFetch<TmdbDiscover & { total_results?: number }>(
      `/discover/movie?with_companies=${companyId}&page=${page}&include_adult=false`,
    );
    total = data.total_results ?? total;
    for (const r of data.results ?? []) ids.push(String(r.id));
    if (page >= (data.total_pages ?? 1)) break;
  }
  companyStatsCache.set(companyId, { at: Date.now(), ids, total });
  return { ids, total };
}

interface TmdbDiscover {
  page: number;
  total_pages: number;
  results?: (TmdbTitleResponse & { id: number })[];
}

/** TMDb ids from a chart endpoint (e.g. /trending/movie/week), in chart order. */
export async function chartTmdbIds(path: string, maxPages = 10): Promise<string[]> {
  const ids: string[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const data = await tmdbFetch<{ total_pages?: number; results?: { id: number }[] }>(
      `${path}?page=${page}`,
    );
    for (const r of data.results ?? []) ids.push(String(r.id));
    if (page >= (data.total_pages ?? 1)) break;
  }
  return ids;
}

/** A public TMDb list: its name, and its movies and shows in list order. */
export async function tmdbList(
  listId: string,
): Promise<{ name: string; titles: (ResolvedTitle & { tmdbId: string; type: "movie" | "show" })[] }> {
  const titles = new Map<string, ResolvedTitle & { tmdbId: string; type: "movie" | "show" }>();
  let name = "";
  for (let page = 1; page <= 100; page++) {
    const data = await tmdbFetch<{
      name?: string;
      item_count?: number;
      items?: (TmdbTitleResponse & { id: number; media_type?: string })[];
    }>(`/list/${encodeURIComponent(listId)}?page=${page}`).catch((err) => {
      if (err instanceof TmdbError && err.status === 404) {
        throw new TmdbError("TMDb has no public list at that address.", 404);
      }
      throw err;
    });
    name = data.name || name;
    const before = titles.size;
    for (const item of data.items ?? []) {
      const resolved = toResolved(item);
      const type = item.media_type === "tv" ? "show" : "movie";
      if (resolved) titles.set(`${type}-${item.id}`, { ...resolved, tmdbId: String(item.id), type });
    }
    // Some lists come in one piece whatever the page, so stop once nothing new appears.
    if (titles.size === before || titles.size >= (data.item_count ?? 0)) break;
  }
  return { name: name || `TMDb list ${listId}`, titles: [...titles.values()] };
}

/** Every movie carrying a keyword (paged, capped so one rule can't hammer the API). */
export async function discoverByKeyword(
  keywordId: number,
  maxPages = 5,
): Promise<(ResolvedTitle & { tmdbId: string })[]> {
  const out: (ResolvedTitle & { tmdbId: string })[] = [];
  for (let page = 1; page <= maxPages; page++) {
    const data = await tmdbFetch<TmdbDiscover>(
      `/discover/movie?with_keywords=${keywordId}&page=${page}&include_adult=false`,
    );
    for (const r of data.results ?? []) {
      const resolved = toResolved(r);
      if (resolved) out.push({ ...resolved, tmdbId: String(r.id) });
    }
    if (page >= (data.total_pages ?? 1)) break;
  }
  return out;
}

interface TmdbMovieDetail {
  belongs_to_collection?: { id: number; name: string } | null;
  production_companies?: { id: number; name: string; logo_path?: string | null }[];
}

/** A production company credited on a movie. */
export interface MovieCompany {
  id: number;
  name: string;
  logoPath?: string;
}

/**
 * A movie's TMDb collection (franchise) and production companies — one
 * `/movie/{id}` call, cached for 30 days.
 */
export async function movieDetails(
  tmdbMovieId: string,
): Promise<{ collection?: { id: number; name: string }; companies: MovieCompany[] }> {
  const cached = getCachedMovieCollection<MovieCompany>(tmdbMovieId);
  // Rows cached before companies were stored lack them: refetch once to fill in.
  if (cached?.companies) {
    return {
      collection:
        cached.collectionId && cached.collectionName
          ? { id: cached.collectionId, name: cached.collectionName }
          : undefined,
      companies: cached.companies,
    };
  }
  return keepDetails(tmdbMovieId, await tmdbFetch<TmdbMovieDetail>(`/movie/${tmdbMovieId}`));
}

/** Details and cast together: one call instead of two when neither is cached. */
export async function movieFacts(
  tmdbMovieId: string,
): Promise<{ collection?: { id: number; name: string }; companies: MovieCompany[]; cast: CastMember[] }> {
  if (!getCachedCast(tmdbMovieId) && !getCachedMovieCollection(tmdbMovieId)?.companies) {
    const data = await tmdbFetch<TmdbMovieDetail & { credits?: TmdbCredits }>(
      `/movie/${tmdbMovieId}?append_to_response=credits`,
    );
    return {
      ...keepDetails(tmdbMovieId, data),
      cast: keepCast(tmdbMovieId, data.credits ?? {}),
    };
  }
  const [details, cast] = await Promise.all([movieDetails(tmdbMovieId), movieTopCast(tmdbMovieId)]);
  return { ...details, cast };
}

function keepDetails(tmdbMovieId: string, data: TmdbMovieDetail) {
  const collection = data.belongs_to_collection ?? undefined;
  const companies: MovieCompany[] = (data.production_companies ?? []).map((c) => ({
    id: c.id,
    name: c.name,
    logoPath: c.logo_path ?? undefined,
  }));
  cacheMovieCollection(tmdbMovieId, collection?.id ?? null, collection?.name ?? null, companies);
  return { collection, companies };
}

/** The TMDb collection a specific movie belongs to, if any (30-day cached). */
export async function movieCollection(
  tmdbMovieId: string,
): Promise<{ id: number; name: string } | undefined> {
  const cached = getCachedMovieCollection(tmdbMovieId);
  if (cached) {
    return cached.collectionId && cached.collectionName
      ? { id: cached.collectionId, name: cached.collectionName }
      : undefined;
  }
  return (await movieDetails(tmdbMovieId)).collection;
}

export function collectionPosterUrl(posterPath?: string | null): string | undefined {
  return posterPath ? `${IMG_PREVIEW}${posterPath}` : undefined;
}

export function tmdbConfigured(): boolean {
  return !!getAppSetting("tmdb_api_key");
}

export interface ResolvedTitle {
  title: string;
  year?: number;
  posterUrl?: string;
  /** ISO date (YYYY-MM-DD) when known */
  releaseDate?: string;
}

interface TmdbTitleResponse {
  title?: string;
  name?: string;
  release_date?: string;
  first_air_date?: string;
  poster_path?: string | null;
}

interface TmdbFindResponse {
  movie_results?: TmdbTitleResponse[];
  tv_results?: TmdbTitleResponse[];
}

function toResolved(r: TmdbTitleResponse | undefined): ResolvedTitle | undefined {
  if (!r) return undefined;
  const title = r.title ?? r.name;
  if (!title) return undefined;
  const date = r.release_date ?? r.first_air_date;
  return {
    title,
    year: date ? Number(date.slice(0, 4)) || undefined : undefined,
    posterUrl: r.poster_path ? `${IMG_PREVIEW}${r.poster_path}` : undefined,
    releaseDate: date || undefined,
  };
}

/**
 * Best-effort title lookup for a bare id from a MediUX YAML (TMDb id for
 * movies, TVDb id for shows). Returns undefined when nothing matches or no
 * API key is configured.
 */
export async function resolveTitleById(id: string): Promise<ResolvedTitle | undefined> {
  if (!tmdbConfigured()) return undefined;
  const typed = id.match(/^(movie|show)-(\d+)$/);
  if (typed) {
    const path = `/${typed[1] === "show" ? "tv" : "movie"}/${typed[2]}`;
    return toResolved(await tmdbFetch<TmdbTitleResponse>(path));
  }
  // TVDb id (shows) via TMDb's find endpoint first — MediUX show sets use TVDb.
  try {
    const found = await tmdbFetch<TmdbFindResponse>(`/find/${id}?external_source=tvdb_id`);
    const hit = toResolved(found.tv_results?.[0]) ?? toResolved(found.movie_results?.[0]);
    if (hit) return hit;
  } catch {
    // fall through
  }
  for (const path of [`/movie/${id}`, `/tv/${id}`]) {
    try {
      const hit = toResolved(await tmdbFetch<TmdbTitleResponse>(path));
      if (hit) return hit;
    } catch {
      // try next
    }
  }
  return undefined;
}

interface TmdbCollectionDetail {
  name?: string;
  parts?: (TmdbTitleResponse & { id: number })[];
}

export interface TmdbCollectionParts {
  id: number;
  name: string;
  parts: (ResolvedTitle & { tmdbId: string })[];
}

/** A TMDb collection's backdrop image URL, if it has one. */
export async function tmdbCollectionBackdropUrl(collectionId: number): Promise<string | undefined> {
  const data = await tmdbFetch<{ backdrop_path?: string | null }>(`/collection/${collectionId}`);
  return data.backdrop_path ? `${IMG_FULL}${data.backdrop_path}` : undefined;
}

/** A streaming provider on TMDb (JustWatch-sourced), with its real colored logo. */
export interface WatchProvider {
  id: number;
  name: string;
  /** TMDb logo path, e.g. "/xxxx.jpg"; null when TMDb has no logo on file. */
  logoPath: string | null;
}

/** Full URL to a TMDb provider logo, for the picker / to download and stamp. */
export function providerLogoUrl(logoPath: string | null | undefined, full = false): string | undefined {
  if (!logoPath) return undefined;
  return `${full ? IMG_PROVIDER_LOGO : IMG_LOGO}${logoPath}`;
}

/**
 * The subscription (flatrate) streaming providers a title is on in a region, in
 * TMDb's display-priority order, each with its colored logo. Cached per
 * title+region. Powers the streaming-service overlay badge.
 */
export async function tmdbWatchProviders(
  tmdbId: string,
  mediaType: "movie" | "tv",
  region = "US",
): Promise<WatchProvider[]> {
  const key = `v2:${mediaType}:${tmdbId}:${region}`;
  const cached = getCachedProviders<WatchProvider>(key);
  if (cached) return cached;
  const data = await tmdbFetch<{
    results?: Record<string, { flatrate?: { provider_id: number; provider_name: string; logo_path?: string | null }[] }>;
  }>(`/${mediaType}/${tmdbId}/watch/providers`);
  const providers: WatchProvider[] = (data.results?.[region]?.flatrate ?? []).map((p) => ({
    id: p.provider_id,
    name: p.provider_name,
    logoPath: p.logo_path ?? null,
  }));
  cacheProviders(key, providers);
  return providers;
}

/**
 * Every streaming provider TMDb knows about in a region (id, name, logo path),
 * sorted by TMDb's display priority. Cached. Used for the overlay preview's
 * sample logo when the previewed title isn't on any service.
 */
export async function rawWatchProviders(region = "US"): Promise<WatchProvider[]> {
  const key = `providers-list:${region}`;
  const cached = getCachedProviders<WatchProvider>(key);
  if (cached) return cached;
  const data = await tmdbFetch<{
    results?: {
      provider_id: number;
      provider_name: string;
      logo_path?: string | null;
      display_priority?: number;
    }[];
  }>(`/watch/providers/movie?watch_region=${encodeURIComponent(region)}`);
  const providers: WatchProvider[] = (data.results ?? [])
    .filter((p) => p.logo_path)
    .sort((a, b) => (a.display_priority ?? 999) - (b.display_priority ?? 999))
    .map((p) => ({ id: p.provider_id, name: p.provider_name, logoPath: p.logo_path ?? null }));
  cacheProviders(key, providers);
  return providers;
}

/** Watch-provider region (TMDb/JustWatch country code); defaults to US. */
export function watchRegion(): string {
  return getAppSetting("watch_region") || "US";
}

/** Downloaded provider logos, keyed by logo path — a library-wide overlay apply
 *  stamps the same handful of logos thousands of times. */
const providerLogoCache = new Map<string, Promise<Buffer>>();

/** Download a provider's colored logo (for stamping). Cached in memory. */
export function fetchProviderLogo(logoPath: string): Promise<Buffer> {
  let hit = providerLogoCache.get(logoPath);
  if (!hit) {
    hit = (async () => {
      const res = await fetch(providerLogoUrl(logoPath, true)!, { signal: AbortSignal.timeout(15_000) });
      if (!res.ok) throw new TmdbError(`Couldn't download the provider logo (${res.status}).`, 502);
      return Buffer.from(await res.arrayBuffer());
    })();
    // Don't cache failures — the next title gets a fresh attempt.
    hit.catch(() => providerLogoCache.delete(logoPath));
    providerLogoCache.set(logoPath, hit);
  }
  return hit;
}

const partsCache = new Map<number, { at: number; parts: TmdbCollectionParts }>();

/** All movies belonging to a TMDb collection. Kept for 6 hours: every sweep asks for the same ones. */
export async function getTmdbCollectionParts(
  collectionId: number,
): Promise<TmdbCollectionParts | undefined> {
  const hit = partsCache.get(collectionId);
  if (hit && Date.now() - hit.at < COMPANY_STATS_TTL) return hit.parts;
  const data = await tmdbFetch<TmdbCollectionDetail>(`/collection/${collectionId}`);
  if (!data.name) return undefined;
  const parts = (data.parts ?? [])
    .map((p) => {
      const resolved = toResolved(p);
      return resolved ? { ...resolved, tmdbId: String(p.id) } : undefined;
    })
    .filter((p): p is ResolvedTitle & { tmdbId: string } => !!p);
  const found = { id: collectionId, name: data.name, parts };
  partsCache.set(collectionId, { at: Date.now(), parts: found });
  return found;
}
