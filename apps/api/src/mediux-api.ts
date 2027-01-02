import { stringify } from "yaml";
import { CURRENT_VERSION } from "@metamagic/shared/changelog";
import type { ArtworkOption, MediuxSetImage, MediuxSetOption, MediuxSetPage } from "@metamagic/shared";
import { PlexError } from "./plex.js";
import { posterLanguagePrefs } from "./tmdb.js";

/** MediUX asks apps to keep concurrency low and ask for each URL once. */
const CONCURRENCY = 4;
const PAGE_SIZE = 12;
const FRESH_MS = 5 * 60_000;

const cache = new Map<string, { at: number; etag: string | null; body: unknown }>();
const inflight = new Map<string, Promise<unknown>>();
let pausedUntil = 0;

/** How long background work waits when MediUX says to slow down (a bare 429 means 10 minutes). */
export const BACKGROUND_WAIT_MS = 15 * 60_000;

/** MediUX wants a longer pause than the caller can wait. */
export class MediuxBusyError extends PlexError {
  constructor(message = "MediUX asked for fewer requests. Try again in a few minutes.") {
    super(message, 503);
  }
}

/**
 * Every request to MediUX, API or image, goes through here. It says who we are,
 * and after a 429 or 503 it holds everything back for as long as MediUX asks,
 * then tries once more. A wait longer than `maxWaitMs` fails instead.
 */
export async function mediuxFetch(
  url: string,
  { headers, timeoutMs, maxWaitMs = 60_000 }: { headers?: Record<string, string>; timeoutMs: number; maxWaitMs?: number },
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    for (let wait = pausedUntil - Date.now(); wait > 0; wait = pausedUntil - Date.now()) {
      if (wait > maxWaitMs) throw new MediuxBusyError();
      await new Promise((r) => setTimeout(r, wait));
    }
    const res = await fetch(url, {
      headers: { ...headers, "User-Agent": `MetaMagic/${CURRENT_VERSION} (+https://github.com/drxen00/metamagic)` },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status !== 429 && res.status !== 503) return res;
    const seconds = Number(res.headers.get("retry-after")) || (res.status === 429 ? 600 : 30);
    pausedUntil = Math.max(pausedUntil, Date.now() + seconds * 1000);
    if (attempt > 0) throw new MediuxBusyError();
  }
}

/** GET a path from MediUX's public API. Undefined when MediUX doesn't have it. */
export async function mediuxGet<T>(path: string, maxWaitMs?: number): Promise<T | undefined> {
  return (await mediuxBody<{ data: T }>(path, maxWaitMs))?.data;
}

/** The sets that changed on a day (UTC, "2027-01-31"). MediUX keeps 14 days. */
export const mediuxChangedSets = (day: string) =>
  mediuxBody<{ data: { id: number; updatedAt: string }[]; meta: { truncated: boolean } }>(`/feeds/media-sets/${day}`);

export const getMediuxSet = (type: "show" | "collection", id: string) => mediuxGet<ApiSet>(`/${type}-set/${id}`);

function mediuxBody<T>(path: string, maxWaitMs?: number): Promise<T | undefined> {
  const hit = cache.get(path);
  if (hit && Date.now() - hit.at < FRESH_MS) return Promise.resolve(hit.body as T);
  let pending = inflight.get(path);
  if (!pending) {
    pending = request(path, maxWaitMs).finally(() => inflight.delete(path));
    inflight.set(path, pending);
  }
  return pending as Promise<T | undefined>;
}

async function request(path: string, maxWaitMs?: number): Promise<unknown> {
  const hit = cache.get(path);
  const ask = () =>
    mediuxFetch(`https://api.mediux.io${path}`, {
      headers: hit?.etag ? { "If-None-Match": hit.etag } : {},
      timeoutMs: 20_000,
      maxWaitMs,
    });
  const res = await ask()
    .catch((err: unknown) => {
      if (err instanceof MediuxBusyError) throw err;
      return ask(); // one retry for a dropped connection
    })
    .catch((err: unknown) => {
      if (err instanceof PlexError) throw err;
      throw new PlexError(`Couldn't reach MediUX (${err instanceof Error ? err.message : "network error"}).`, 502);
    });

  if (res.status === 304 && hit) {
    hit.at = Date.now();
    return hit.body;
  }
  const gone = res.status === 404 || res.status === 410; // remembered like any other answer
  if (!res.ok && !gone) throw new PlexError(`MediUX returned ${res.status}. Try again later.`, 502);
  const body: unknown = gone ? undefined : await res.json();
  // shortcut: drops everything when full, use an LRU if 500 paths ever gets tight
  if (cache.size >= 500) cache.clear();
  cache.set(path, { at: Date.now(), etag: res.headers.get("etag"), body });
  return body;
}

interface ApiImage {
  id: string;
  extension: string;
}

interface ApiTitle {
  id: number;
  title: string;
  poster?: ApiImage | null;
  backdrop?: ApiImage | null;
  seasons?: {
    seasonNumber: number;
    poster?: ApiImage | null;
    episodes?: { episodeNumber: number; titlecard?: ApiImage | null }[];
  }[];
  movies?: ApiTitle[];
}

export interface ApiSet {
  id: number;
  title: string;
  creator: { username: string };
  language: string;
  downloadCount: number;
  updatedAt: string;
  show?: ApiTitle | null;
  movie?: ApiTitle | null;
  collection?: ApiTitle | null;
}

type ApiSetSummary = Pick<ApiSet, "id" | "language" | "downloadCount">;

const originalUrl = (img: ApiImage | null | undefined) =>
  img ? `https://img.mediux.io/assets/original/${img.id}.${img.extension}` : undefined;

const titleArt = (t: ApiTitle) => ({
  url_poster: originalUrl(t.poster),
  url_background: originalUrl(t.backdrop),
});

/** What a set is being picked for. `title` is the Plex title, which a collection is matched by. */
export interface MediuxTarget {
  type: "movie" | "show" | "collection";
  tmdbId: string;
  title: string;
}

/**
 * A set in the same shape as MediUX's "Copy YAML", so applying and auto-sync
 * treat picked and pasted sets alike. Ids carry their type ("show-549") because
 * TMDb numbers movies and shows separately. Picked for a single movie, a
 * franchise set is cut down to that movie.
 */
export function setToOption(set: ApiSet, target: MediuxTarget): MediuxSetOption | undefined {
  const doc: Record<string, unknown> = {};
  const images: MediuxSetImage[] = [];
  const add = (kind: MediuxSetImage["kind"], label: string, img: ApiImage | null | undefined) => {
    if (img) images.push({ id: img.id, kind, label });
  };
  const addTitle = (t: ApiTitle, kind: "title" | "collection" = "title") => {
    add(kind, t.title, t.poster);
    add("background", t.title, t.backdrop);
  };

  if (target.type === "movie") {
    const movie = [set.movie, ...(set.collection?.movies ?? [])].find((m) => String(m?.id) === target.tmdbId);
    if (movie) {
      doc[`movie-${movie.id}`] = titleArt(movie);
      addTitle(movie);
    }
  } else if (set.collection) {
    doc.collections = { [target.title]: titleArt(set.collection) };
    addTitle(set.collection, "collection");
    for (const m of set.collection.movies ?? []) {
      doc[`movie-${m.id}`] = titleArt(m);
      addTitle(m);
    }
  } else if (set.show) {
    const seasons: Record<string, unknown> = {};
    addTitle(set.show);
    for (const s of set.show.seasons ?? []) {
      add("season", s.seasonNumber === 0 ? "Specials" : `Season ${s.seasonNumber}`, s.poster);
      const episodes: Record<string, unknown> = {};
      for (const e of s.episodes ?? []) {
        if (!e.titlecard) continue;
        episodes[e.episodeNumber] = { url_poster: originalUrl(e.titlecard) };
        add("card", `S${s.seasonNumber} E${e.episodeNumber}`, e.titlecard);
      }
      seasons[s.seasonNumber] = { url_poster: originalUrl(s.poster), episodes };
    }
    doc[`show-${set.show.id}`] = { ...titleArt(set.show), seasons };
  }

  const posters = images.filter((i) => i.kind !== "background" && i.kind !== "card");
  const cards = images.filter((i) => i.kind === "card");
  const yaml = stringify(doc);
  if (!yaml.includes("url_")) return undefined;
  const url = `https://mediux.io/sets/${set.id}`;
  return {
    id: set.id,
    title: set.title,
    creator: set.creator.username,
    language: set.language,
    url,
    previews: ([posters, cards].find((l) => l.length > 0) ?? images).slice(0, 4).map((i) => i.id),
    posterCount: posters.length,
    cardCount: cards.length,
    images,
    yaml: `# ${url}\n${yaml}`,
  };
}

/** Sorts your poster languages (Settings → Integrations) before the rest. */
function byLanguage(): (a: { language: string }, b: { language: string }) => number {
  const prefs = posterLanguagePrefs();
  const preferred = (l: string) => (l === "xx" ? prefs.includeTextless : prefs.languages.includes(l));
  return (a, b) => Number(preferred(b.language)) - Number(preferred(a.language));
}

/** Every title card on MediUX for one episode: your languages first, then newest. */
export async function listEpisodeCards(
  showTmdbId: string,
  season: number,
  episode: number,
): Promise<ArtworkOption[]> {
  const show = await mediuxGet<{ seasons?: { id: number; seasonNumber: number }[] }>(`/shows/${showTmdbId}`);
  const seasonId = show?.seasons?.find((s) => s.seasonNumber === season)?.id;
  if (!seasonId) return [];
  const assets = await mediuxGet<{
    episodes: {
      episodeNumber: number;
      titlecards: (ApiImage & { language: string; creator: { username: string }; set?: { id: number } | null })[];
    }[];
  }>(`/seasons/${seasonId}/assets`);
  const cards = assets?.episodes.find((e) => e.episodeNumber === episode)?.titlecards ?? [];
  return [...cards].sort(byLanguage()).map((c) => ({
    applyUrl: originalUrl(c)!,
    previewUrl: `https://img.mediux.io/assets/w300/${c.id}.avif`,
    provider: `${c.creator.username} · ${c.language === "xx" ? "textless" : c.language}`,
    sourceUrl: c.set ? `https://mediux.io/sets/${c.set.id}` : undefined,
  }));
}

/** One page of the sets MediUX has for a title: your languages first, then most downloaded. */
export async function listMediuxSets(target: MediuxTarget, offset: number): Promise<MediuxSetPage> {
  const refs: (ApiSetSummary & { path: string })[] = [];
  const add = async (listPath: string, family: string) => {
    for (const s of (await mediuxGet<ApiSetSummary[]>(listPath)) ?? []) {
      refs.push({ ...s, path: `/${family}/${s.id}` });
    }
  };
  if (target.type === "movie") {
    await add(`/movies/${target.tmdbId}/sets`, "movie-set");
    // Most movie art is published in sets for the whole franchise.
    const movie = await mediuxGet<{ collection?: { id: number } | null }>(`/movies/${target.tmdbId}`);
    if (movie?.collection) await add(`/collections/${movie.collection.id}/sets`, "collection-set");
  } else {
    await add(`/${target.type}s/${target.tmdbId}/sets`, `${target.type}-set`);
  }

  const language = byLanguage();
  refs.sort((a, b) => language(a, b) || b.downloadCount - a.downloadCount);

  const page = refs.slice(offset, offset + PAGE_SIZE);
  const sets: MediuxSetOption[] = [];
  for (let i = 0; i < page.length; i += CONCURRENCY) {
    const batch = await Promise.all(page.slice(i, i + CONCURRENCY).map((r) => mediuxGet<ApiSet>(r.path)));
    for (const set of batch) {
      const option = set && setToOption(set, target);
      if (option) sets.push(option);
    }
  }
  const next = offset + PAGE_SIZE;
  return { sets, nextOffset: next < refs.length ? next : undefined };
}
