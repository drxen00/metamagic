import type { FastifyInstance } from "fastify";
import {
  SMART_TAGS,
  createSmartCollectionSchema,
  smartFilterSchema,
  type FilterOption,
  type LibrarySection,
  type LibraryType,
  type PlexCollection,
  type SmartCollection,
  type SmartFilter,
  type SmartPreview,
  type SmartSort,
  type SmartTag,
} from "@metamagic/shared";
import { recordActivity } from "./activity.js";
import { requirePlex } from "./client-store.js";
import type { MediaServer } from "./media-server.js";
import { PlexError } from "./plex.js";

/** Smart collections: Plex keeps them filled by itself, from a filter. */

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

async function sectionOf(client: MediaServer, id: string | undefined): Promise<LibrarySection> {
  const section = (await client.sections()).find((s) => s.id === id);
  if (!section) throw new PlexError(`Library section ${id} not found`, 404);
  return section;
}

const CHOICES_TTL = 5 * 60_000;
let kept: { client: MediaServer; at: number; lists: Map<string, Promise<FilterOption[]>> } | undefined;

/** What a library offers for a filter. Kept for a while: a big library has 100,000 actors. */
function choicesOf(
  client: MediaServer,
  section: LibrarySection,
  tag: SmartTag,
): Promise<FilterOption[]> {
  if (kept?.client !== client || Date.now() - kept.at > CHOICES_TTL) {
    kept = { client, at: Date.now(), lists: new Map() };
  }
  const { lists } = kept;
  const key = `${section.id}/${tag}`;
  const known = lists.get(key);
  if (known) return known;
  const list = client.filterChoices(section, tag);
  lists.set(key, list);
  list.catch(() => lists.delete(key));
  return list;
}

export function registerSmartRoutes(app: FastifyInstance): void {
  /** What a library offers for a filter, like its genres. With `q`, the best few by name. */
  app.get<{ Params: { id: string; field: string }; Querystring: { q?: string } }>(
    "/api/library/sections/:id/choices/:field",
    async (req, reply): Promise<FilterOption[] | undefined> => {
      const tag = req.params.field as SmartTag;
      if (!SMART_TAGS.includes(tag)) return reply.status(404).send({ error: "Unknown filter" });
      const client = requirePlex();
      const all = await choicesOf(client, await sectionOf(client, req.params.id), tag);
      if (req.query.q === undefined) return all;
      const q = req.query.q.trim().toLowerCase();
      const at = (c: FilterOption) => c.title.toLowerCase().indexOf(q);
      return all
        .filter((c) => at(c) >= 0)
        .sort((a, b) => at(a) - at(b))
        .slice(0, 8);
    },
  );

  /** How many titles a filter matches, and the first few of them. */
  app.post<{ Params: { id: string } }>(
    "/api/library/sections/:id/smart-preview",
    async (req): Promise<SmartPreview> => {
      const filter = smartFilterSchema.parse(req.body);
      const client = requirePlex();
      const section = await sectionOf(client, req.params.id);
      const { limit, ...rest } = filter;
      const found = await client.filteredItems(section.id, smartQuery(section.type, rest), 8);
      return {
        total: Math.min(found.total, limit ?? Infinity),
        items: found.items.slice(0, limit),
      };
    },
  );

  app.post("/api/smart-collections", async (req): Promise<PlexCollection> => {
    const { sectionId, title, filter } = createSmartCollectionSchema.parse(req.body);
    const client = requirePlex();
    const section = await sectionOf(client, sectionId);
    const same = (await client.collections(sectionId)).some(
      (c) => c.title.trim().toLowerCase() === title.toLowerCase(),
    );
    if (same) throw new PlexError(`${section.title} already has a collection named “${title}”.`, 409);
    const created = await client.createSmartCollection(
      section,
      title,
      smartQuery(section.type, filter),
    );
    recordActivity({
      kind: "collection-created",
      title: `Created smart collection “${title}”`,
      status: "ok",
      trigger: "manual",
    });
    return created;
  });

  app.get<{ Params: { ratingKey: string } }>(
    "/api/smart-collections/:ratingKey",
    async (req): Promise<SmartCollection> => {
      const client = requirePlex();
      const { sectionId, query } = await client.smartQueryOf(req.params.ratingKey);
      const section = await sectionOf(client, sectionId);
      const filter = parseSmartQuery(section.type, query) ?? null;
      const names: Record<string, string> = {};
      for (const tag of ["director", "actor", "country"] as const) {
        const ids = filter?.[tag];
        if (!ids) continue;
        for (const c of await choicesOf(client, section, tag)) {
          if (ids.includes(c.id)) names[`${tag}/${c.id}`] = c.title;
        }
      }
      return { filter, names };
    },
  );

  app.put<{ Params: { ratingKey: string } }>("/api/smart-collections/:ratingKey", async (req) => {
    const filter = smartFilterSchema.parse(req.body);
    const client = requirePlex();
    const { title, sectionId } = await client.smartQueryOf(req.params.ratingKey);
    const section = await sectionOf(client, sectionId);
    await client.setSmartQuery(req.params.ratingKey, section.id, smartQuery(section.type, filter));
    recordActivity({
      kind: "collection-updated",
      title,
      detail: "changed its filters",
      status: "ok",
      trigger: "manual",
    });
    return { ok: true };
  });
}
