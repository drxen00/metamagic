import type { LibraryType, ListOption, MediaItem, PlexRating } from "@metamagic/shared";
import { CURRENT_VERSION } from "@metamagic/shared/changelog";
import { getAppSetting } from "./db.js";
import { tmdbList } from "./tmdb.js";

/**
 * Lists a collection can follow. A list's id says where to read it:
 *   tmdb/8136                      a public TMDb list
 *   mdblist/linaspurinis/top-250   a public MDBList list
 *   mdblist-id/123                 one of your own MDBList lists
 *   mdblist-external/123           a list you added to MDBList (IMDb, Trakt, Letterboxd…)
 *   mdblist-official/trending      a list MDBList keeps itself
 * Public MDBList lists work without a key; the last three need the user's own.
 */

const API = "https://api.mdblist.com";
/** MDBList's largest page. */
const PAGE = 1000;
/** No list is this long; stops a page counter that never ends. */
const MAX_PAGES = 20;

export class ListError extends Error {
  constructor(
    message: string,
    public status = 502,
  ) {
    super(message);
  }
}

export interface ListTitle {
  tmdbId: string;
  type: LibraryType;
  tvdbId?: string;
  title: string;
  year?: number;
  posterUrl?: string;
}

const apiKey = () => getAppSetting("mdblist_api_key") || undefined;

export function mdblistConfigured(): boolean {
  return !!apiKey();
}

async function get<T>(url: string, body?: object): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method: body ? "POST" : "GET",
      body: body ? JSON.stringify(body) : undefined,
      headers: {
        Accept: "application/json",
        "User-Agent": `MetaMagic/${CURRENT_VERSION}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new ListError("Couldn't reach MDBList. Try again in a moment.");
  }
  if (res.status === 401 || res.status === 403) {
    throw new ListError("MDBList turned the request down. The list may be private, or the API key wrong.", 401);
  }
  if (res.status === 404) throw new ListError("MDBList has no public list at that address.", 404);
  if (res.status === 429) {
    throw new ListError("MDBList's request limit for today is used up. It works again tomorrow.", 429);
  }
  if (!res.ok) throw new ListError(`MDBList returned ${res.status}.`);
  try {
    return (await res.json()) as T;
  } catch {
    throw new ListError("MDBList sent something that isn't a list.");
  }
}

function api<T>(
  path: string,
  params: Record<string, string | number> = {},
  key = apiKey(),
  body?: object,
): Promise<T> {
  if (!key) throw new ListError("That list needs your MDBList API key. Add it in Settings.", 428);
  const url = new URL(API + path);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, String(v));
  url.searchParams.set("apikey", key);
  return get<T>(url.toString(), body);
}

export async function validateMdblistKey(key: string): Promise<boolean> {
  try {
    await api("/user", {}, key);
    return true;
  } catch (err) {
    if (err instanceof ListError && err.status === 401) return false;
    throw err;
  }
}

// ---------- Scores ----------

/** As many titles as MDBList looks up in one request. */
const SCORE_BATCH = 200;
/** As long as MDBList lets a self-hosted app keep them. */
const KEEP_SCORES_MS = 7 * 24 * 60 * 60 * 1000;
const scores = new Map<string, { at: number; ratings: PlexRating[] }>();

/** IMDb's score and the Rotten Tomatoes audience's, by rating key. Needs the user's own MDBList key. */
export async function mdblistRatings(items: MediaItem[]): Promise<Map<string, PlexRating[]>> {
  const idOf = (i: MediaItem) =>
    /^\d+$/.test(i.tmdbId ?? "") && (i.type === "movie" || i.type === "show") ? `${i.type}/${i.tmdbId}` : undefined;
  const fresh = (id: string) => Date.now() - (scores.get(id)?.at ?? 0) < KEEP_SCORES_MS;
  const wanted = [...new Set(items.map(idOf))].filter((id): id is string => !!id && !fresh(id));
  for (const type of ["movie", "show"]) {
    const ids = wanted.filter((id) => id.startsWith(type)).map((id) => Number(id.split("/")[1]));
    for (let i = 0; i < ids.length; i += SCORE_BATCH) {
      const batch = ids.slice(i, i + SCORE_BATCH);
      const found = await api<{ id?: number; ids?: { tmdb?: number }; ratings?: { source?: string; value?: number | null }[] }[]>(
        `/tmdb/${type}/`,
        {},
        undefined,
        { ids: batch },
      );
      if (!Array.isArray(found)) throw new ListError("MDBList sent something that isn't a list of titles.");
      const byId = new Map(found.map((f) => [f.ids?.tmdb ?? f.id, f.ratings]));
      for (const id of batch) {
        const of = (...sources: string[]) => byId.get(id)?.find((r) => sources.includes(r.source ?? ""))?.value || 0;
        const imdb = of("imdb");
        const audience = of("popcorn", "tomatoesaudience"); // in percent; the second is its older name
        scores.set(`${type}/${id}`, {
          at: Date.now(),
          ratings: [
            ...(imdb ? [{ image: "imdb://image.rating", value: imdb }] : []),
            ...(audience
              ? [{ image: `rottentomatoes://image.rating.${audience >= 60 ? "upright" : "spilled"}`, value: audience / 10 }]
              : []),
          ],
        });
      }
    }
  }
  return new Map(items.map((i) => [i.ratingKey, scores.get(idOf(i) ?? "")?.ratings ?? []]));
}

// ---------- Lists ----------

interface MdbItem {
  /** TMDb id */
  id: number | null;
  title: string;
  mediatype: string;
  release_year?: number | null;
  tvdb_id?: number | null;
  /** The public export spells it this way. */
  tvdbid?: number | null;
}

/** Where MDBList's API keeps a list. */
function apiPath(id: string): string {
  const [source, ...rest] = id.split("/");
  const tail = rest.join("/");
  if (source === "mdblist-external") return `/external/lists/${tail}`;
  if (source === "mdblist-official") return `/lists/official/${tail}`;
  return `/lists/${tail}`;
}

/** A public list, through the export Radarr and Sonarr use. */
async function publicItems(id: string): Promise<MdbItem[]> {
  const items: MdbItem[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const next = await get<MdbItem[]>(
      `https://mdblist.com${apiPath(id)}/json?limit=${PAGE}&offset=${page * PAGE}`,
    );
    if (!Array.isArray(next)) throw new ListError("MDBList sent something that isn't a list.");
    items.push(...next);
    if (next.length < PAGE) break;
  }
  return items;
}

async function apiItems(id: string, type: LibraryType): Promise<MdbItem[]> {
  const items: MdbItem[] = [];
  let cursor = "";
  for (let page = 0; page < MAX_PAGES; page++) {
    const next = await api<{
      movies?: MdbItem[];
      shows?: MdbItem[];
      pagination?: { next_cursor?: string | null };
    }>(`${apiPath(id)}/items`, { limit: PAGE, mediatype: type, ...(cursor && { cursor }) });
    items.push(...(next.movies ?? []), ...(next.shows ?? []));
    cursor = next.pagination?.next_cursor ?? "";
    if (!cursor) break;
  }
  return items;
}

/** The movies or shows on a list, in list order. */
export async function readList(id: string, type: LibraryType): Promise<ListTitle[]> {
  if (id.startsWith("tmdb/")) {
    return (await tmdbList(id.slice(5))).titles.filter((t) => t.type === type);
  }
  const usePublic = id.startsWith("mdblist/") && !apiKey();
  const items = usePublic ? await publicItems(id) : await apiItems(id, type);
  return items
    .filter((i) => i.id && i.mediatype === type)
    .map((i) => ({
      tmdbId: String(i.id),
      type,
      tvdbId: (i.tvdb_id ?? i.tvdbid)?.toString(),
      title: i.title,
      year: i.release_year ?? undefined,
    }));
}

// ---------- Finding a list ----------

/** The list a pasted link points to. */
export function parseListLink(text: string): string | undefined {
  const mdb = text.match(/mdblist\.com\/lists\/([^/?#\s]+)\/(?:external\/(\d+)|([^/?#\s]+))/i);
  if (mdb) return mdb[2] ? `mdblist-external/${mdb[2]}` : `mdblist/${mdb[1]}/${mdb[3]}`;
  const tmdb = text.match(/(?:themoviedb|tmdb)\.org\/list\/(\d+)/i);
  return tmdb ? `tmdb/${tmdb[1]}` : undefined;
}

interface MdbList {
  id: number;
  name: string;
  slug?: string;
  user_name?: string;
  /** Which site an external list comes from. */
  source?: string;
  items?: number;
  mediatype?: string | null;
}

function decode(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}

/** "movie" or "show" when a list holds only one of them. */
const onlyType = (type: unknown): LibraryType | undefined =>
  type === "movie" || type === "show" ? type : undefined;

const option = (id: string, list: MdbList, by: string): ListOption => ({
  id,
  name: list.name,
  by,
  items: list.items,
  type: onlyType(list.mediatype),
});

async function describe(id: string): Promise<ListOption> {
  if (id.startsWith("tmdb/")) {
    const list = await tmdbList(id.slice(5));
    const types = new Set(list.titles.map((t) => t.type));
    return {
      id,
      name: list.name,
      by: "TMDb",
      items: list.titles.length,
      type: types.size === 1 ? [...types][0] : undefined,
    };
  }
  if (id.startsWith("mdblist-external/")) {
    const mine = await api<MdbList[]>("/external/lists/user");
    const list = mine.find((l) => `mdblist-external/${l.id}` === id);
    if (!list) throw new ListError("That external list isn't in your MDBList account.", 404);
    return option(id, list, list.source ?? "MDBList");
  }
  const user = decode(id.split("/")[1]);
  if (apiKey()) {
    const found = await api<MdbList | MdbList[]>(apiPath(id));
    const list = Array.isArray(found) ? found[0] : found;
    if (!list) throw new ListError("MDBList has no list at that address.", 404);
    return option(id, list, `by ${user}`);
  }
  // Without a key there's only the export, which has no name: take it from the link.
  const items = await publicItems(id);
  const types = new Set(items.map((i) => i.mediatype));
  const words = decode(id.split("/")[2] ?? "").replace(/[-_]+/g, " ").trim();
  return {
    id,
    name: words.charAt(0).toUpperCase() + words.slice(1),
    by: `by ${user}`,
    items: items.length,
    type: types.size === 1 ? onlyType([...types][0]) : undefined,
  };
}

/**
 * Lists to choose from. A pasted link gives that list, anything else searches
 * MDBList, and nothing gives the lists in your own account.
 */
export async function findLists(query: string): Promise<ListOption[]> {
  const link = parseListLink(query);
  if (link) return [await describe(link)];
  if (/^https?:\/\/|^www\./i.test(query)) {
    throw new ListError(
      /imdb\.|trakt\.|letterboxd\.|rottentomatoes\.|justwatch\.|flixpatrol\./i.test(query)
        ? "Add that list to your MDBList account as an external list, and it shows up here."
        : "Paste a list link from mdblist.com or themoviedb.org.",
      400,
    );
  }
  if (!apiKey()) return [];
  if (query) {
    const found = await api<MdbList[]>("/lists/search", { query, limit: 20 });
    return found
      .filter((l) => l.user_name && l.slug)
      .map((l) => option(`mdblist/${encodeURIComponent(l.user_name!)}/${l.slug}`, l, `by ${l.user_name}`));
  }
  const [own, external, official] = await Promise.all([
    api<MdbList[]>("/lists/user"),
    api<MdbList[]>("/external/lists/user"),
    api<(MdbList & { media?: string })[]>("/lists/official"),
  ]);
  return [
    ...own.map((l) => option(`mdblist-id/${l.id}`, l, "yours")),
    ...external.map((l) => option(`mdblist-external/${l.id}`, l, l.source ?? "external")),
    ...official
      .filter((l) => l.slug)
      .map((l) => option(`mdblist-official/${l.slug}`, { ...l, mediatype: l.mediatype ?? l.media }, "MDBList")),
  ];
}

