import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import {
  SMART_TAGS,
  createSmartCollectionSchema,
  smartFilterSchema,
  type FilterOption,
  type LibrarySection,
  type PlexCollection,
  type SmartCollection,
  type SmartPreview,
  type SmartTag,
} from "@metamagic/shared";
import { recordActivity } from "./activity.js";
import { requirePlex } from "./client-store.js";
import type { MediaServer } from "./media-server.js";
import { PlexError } from "./plex.js";
import { parseSmartQuery, smartQuery } from "./smart-query.js";
import { listSmartQueries, deleteSmartQuery } from "./db.js";

/** Smart collections: filled from a filter. Plex does that by itself, for Jellyfin MetaMagic does. */

const REFILL_MS = 60 * 60_000;
let refilled = 0;

/** Bring Jellyfin's smart collections up to date: hourly, or right away with `now`. */
export async function refillSmartCollections(
  client: MediaServer,
  log: FastifyBaseLogger,
  now = false,
): Promise<void> {
  if (client.kind !== "jellyfin" || (!now && Date.now() - refilled < REFILL_MS)) return;
  refilled = Date.now();
  for (const [ratingKey, { sectionId, query }] of listSmartQueries()) {
    try {
      await client.setSmartQuery(ratingKey, sectionId, query);
    } catch (err) {
      // Deleted in Jellyfin. A new one with that name gets the same id, and isn't smart.
      const gone = await client.item(ratingKey).then(
        () => false,
        (e: unknown) => e instanceof PlexError && e.status === 404,
      );
      if (gone) deleteSmartQuery(ratingKey);
      else log.error({ err, ratingKey }, "smart collection refill failed");
    }
  }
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
    if (same) throw new PlexError(`There’s already a collection named “${title}”.`, 409);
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
