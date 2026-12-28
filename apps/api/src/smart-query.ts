import {
  SMART_TAGS,
  smartFilterSchema,
  type LibraryType,
  type SmartFilter,
  type SmartSort,
} from "@metamagic/shared";

/**
 * A smart collection's filter as the query Plex stores with it. MetaMagic keeps
 * the same query for Jellyfin, which has no smart collections of its own.
 */

const SORTS: Record<SmartSort, string> = {
  title: "titleSort",
  added: "addedAt:desc",
  released: "originallyAvailableAt:desc",
  rating: "audienceRating:desc",
  random: "random",
};

/** Plex's name for a filter. In a TV library it also says what the filter looks at. */
function field(type: LibraryType, name: string): string {
  if (type !== "show") return name;
  if (name === "unwatched") return "show.unwatchedLeaves";
  return `${name === "resolution" || name === "hdr" ? "episode" : "show"}.${name}`;
}

/** A filter as the query Plex stores with a smart collection. */
export function smartQuery(type: LibraryType, f: SmartFilter): string {
  const query = new URLSearchParams({ type: type === "show" ? "2" : "1", sort: SORTS[f.sort] });
  for (const tag of SMART_TAGS) {
    const ids = f[tag];
    if (!ids?.length) continue;
    // A name with commas in it means "any of these", one that repeats means "all of these".
    if (tag === "genre" && f.allGenres) for (const id of ids) query.append(field(type, tag), id);
    else query.set(field(type, tag), ids.join(","));
  }
  // Plex only knows "more than" and "less than".
  if (f.yearFrom) query.set(`${field(type, "year")}>>`, String(f.yearFrom - 1));
  if (f.yearTo) query.set(`${field(type, "year")}<<`, String(f.yearTo + 1));
  if (f.minRating) {
    query.set(`${field(type, "audienceRating")}>>`, (f.minRating - 0.1).toFixed(1));
  }
  if (f.addedDays) query.set(`${field(type, "addedAt")}>>`, `-${f.addedDays}d`);
  if (f.unwatched) query.set(field(type, "unwatched"), "1");
  if (f.hdr) query.set(field(type, "hdr"), "1");
  if (f.limit) query.set("limit", String(f.limit));
  return query.toString();
}

/** The filter behind a query, or undefined when it says something SmartFilter can't. */
export function parseSmartQuery(type: LibraryType, query: string): SmartFilter | undefined {
  const params = new URLSearchParams(query);
  const get = (name: string) => params.get(name) ?? undefined;
  const number = (name: string, plus = 0) =>
    get(name) === undefined ? undefined : Number((Number(get(name)) + plus).toFixed(1));
  const genres = params.getAll(field(type, "genre"));
  const filter: Record<string, unknown> = {
    allGenres: genres.length > 1 || undefined,
    yearFrom: number(`${field(type, "year")}>>`, 1),
    yearTo: number(`${field(type, "year")}<<`, -1),
    minRating: number(`${field(type, "audienceRating")}>>`, 0.1),
    addedDays: Number(get(`${field(type, "addedAt")}>>`)?.match(/^-(\d+)d$/)?.[1]) || undefined,
    unwatched: params.has(field(type, "unwatched")) || undefined,
    hdr: params.has(field(type, "hdr")) || undefined,
    limit: number("limit"),
    sort: Object.keys(SORTS).find((s) => SORTS[s as SmartSort] === get("sort")),
  };
  for (const tag of SMART_TAGS) filter[tag] = get(field(type, tag))?.split(",");
  if (genres.length > 1) filter.genre = genres;

  const parsed = smartFilterSchema.safeParse(filter);
  // Only what comes back out the same was understood completely.
  const sorted = (q: string) => [...new URLSearchParams(q)].map(String).sort().join("&");
  return parsed.success && sorted(smartQuery(type, parsed.data)) === sorted(query)
    ? parsed.data
    : undefined;
}
