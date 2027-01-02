import sharp from "sharp";
import type {
  EditItemInput,
  FilterOption,
  LibraryQuery,
  LibrarySection,
  LibraryType,
  MediaItem,
  PagedResult,
  PlexCollection,
  PlexServerInfo,
  ServerKind,
  CollectionDisplay,
  SmartTag,
} from "@metamagic/shared";
import { COLLECTION_MODES, COLLECTION_SORTS } from "@metamagic/shared";
import { CURRENT_VERSION } from "@metamagic/shared/changelog";
import { mapLimit } from "./map-limit.js";
import type { Artwork } from "./media-server.js";

/** Plex's collectionMode numbers (collectionSort is just the COLLECTION_SORTS index). */
const MODE_VALUES: Record<CollectionDisplay["mode"], number> = {
  default: -1,
  hide: 0,
  hideItems: 1,
  showItems: 2,
};
// Plex sends these as true/false or 1/0 depending on the version.
const flag = (v: unknown) => v === true || v === 1 || v === "1";

interface ManagedHub {
  identifier?: string;
  promotedToRecommended?: boolean | number | string;
  promotedToOwnHome?: boolean | number | string;
  promotedToSharedHome?: boolean | number | string;
}

const PLEX_HEADERS = {
  Accept: "application/json",
  "X-Plex-Product": "MetaMagic",
  "X-Plex-Version": CURRENT_VERSION,
  "X-Plex-Client-Identifier": "metamagic-server",
  "X-Plex-Platform": "Node",
  "X-Plex-Device-Name": "MetaMagic",
};

export class PlexError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
  }
}

interface PlexMetadata {
  ratingKey: string;
  key: string;
  /** Legacy agent guid, e.g. com.plexapp.agents.thetvdb://269586?lang=en */
  guid?: string;
  title: string;
  titleSort?: string;
  type: string;
  year?: number;
  thumb?: string;
  art?: string;
  summary?: string;
  rating?: number;
  audienceRating?: number;
  /** Whose scores those two are, like "imdb://image.rating". */
  ratingImage?: string;
  audienceRatingImage?: string;
  /** Every score. Only the per-item metadata call has these. */
  Rating?: { image?: string; value?: number }[];
  contentRating?: string;
  editionTitle?: string;
  studio?: string;
  duration?: number;
  addedAt?: number;
  viewCount?: number;
  childCount?: number;
  /** Collections: filled by Plex from filters. */
  smart?: boolean | number | string;
  /** Smart collections: the filter, as a link. */
  content?: string;
  /** Episodes in a season/show (Plex "leaf" items). */
  leafCount?: number;
  index?: number;
  parentRatingKey?: string;
  selected?: boolean;
  provider?: string;
  librarySectionID?: number | string;
  librarySectionTitle?: string;
  Genre?: { tag: string; id?: number }[];
  Collection?: { tag: string; id?: number }[];
  Label?: { tag: string }[];
  Guid?: { id: string }[];
  /** Fields a refresh won't touch. Only the per-item metadata call has these. */
  Field?: { name: string; locked?: boolean | number | string }[];
  Media?: {
    id?: number;
    videoResolution?: string;
    audioCodec?: string;
    audioProfile?: string;
    audioChannels?: number;
    Part?: {
      Stream?: {
        streamType?: number;
        codec?: string;
        colorTrc?: string;
        DOVIPresent?: boolean;
        displayTitle?: string;
        extendedDisplayTitle?: string;
        title?: string;
        selected?: boolean;
      }[];
    }[];
  }[];
}

interface PlexContainer {
  MediaContainer: {
    size?: number;
    totalSize?: number;
    friendlyName?: string;
    machineIdentifier?: string;
    version?: string;
    Metadata?: PlexMetadata[];
    Directory?: {
      key: string;
      title: string;
      type: string;
      fastKey?: string;
    }[];
  };
}

/** Plex hangs up on artwork over 10 MB. */
const MAX_ARTWORK_BYTES = 10_000_000;

/** Artwork Plex would refuse, as a JPEG of at most 4K. Anything smaller is left as it is. */
export async function fitArtwork(image: Buffer, contentType: string): Promise<{ body: Buffer; contentType: string }> {
  const { format } = await sharp(image).metadata().catch(() => ({ format: undefined }));
  if (!format || format === "svg") throw new PlexError("That file isn't a picture MetaMagic can use. Try a JPEG or PNG.", 400);
  if (image.length <= MAX_ARTWORK_BYTES) return { body: image, contentType };
  const small = sharp(image).rotate().resize(3840, 3840, { fit: "inside", withoutEnlargement: true });
  for (const quality of [95, 80, 60]) {
    const body = await small.clone().jpeg({ quality }).toBuffer().catch(() => undefined);
    if (body && body.length <= MAX_ARTWORK_BYTES) return { body, contentType: "image/jpeg" };
  }
  throw new PlexError("Images can be up to 10 MB, and this one couldn't be made smaller.", 400);
}

/** Rating keys per request when a collection changes: they all go in the address. */
const KEYS_PER_REQUEST = 200;

const SECTION_TYPE_IDS: Record<string, number> = { movie: 1, show: 2, artist: 8, photo: 13 };

/** Plex metadata type ids used by the /library/sections/{id}/all edit endpoint. */
const EDIT_TYPE_IDS: Record<string, number> = {
  movie: 1,
  show: 2,
  season: 3,
  episode: 4,
  collection: 18,
};

function editTypeId(itemType: string): number {
  const id = EDIT_TYPE_IDS[itemType];
  if (!id) throw new PlexError(`Editing is not supported for type "${itemType}"`, 400);
  return id;
}

export class PlexClient {
  readonly kind: ServerKind = "plex";

  constructor(
    private baseUrl: string,
    private token: string,
    private machineIdentifier?: string,
  ) {}

  private async request<T = PlexContainer>(
    pathname: string,
    params: Record<string, string | number | undefined> = {},
    init: { method?: string; body?: Buffer; contentType?: string } = {},
  ): Promise<T> {
    // Not "gone" (a 404), or its backups would be thrown away: they're needed after switching back.
    if (/\/[0-9a-f]{32}(\/|$)/i.test(pathname)) {
      throw new PlexError("That was saved from Jellyfin, not from this Plex server.", 400);
    }
    // Ids also come from request bodies. None may climb out of the path it's put in.
    if (/\.\.|%2e|[\\#]/i.test(pathname.split("?")[0])) throw new PlexError("Invalid id.", 400);
    const url = new URL(pathname, this.baseUrl);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }
    url.searchParams.set("X-Plex-Token", this.token);

    let res: Response;
    try {
      res = await fetch(url, {
        method: init.method ?? "GET",
        headers: init.body
          ? { ...PLEX_HEADERS, "Content-Type": init.contentType ?? "application/octet-stream" }
          : PLEX_HEADERS,
        body: init.body,
        signal: AbortSignal.timeout(30_000),
      });
    } catch (err) {
      throw new PlexError(
        `Could not reach Plex at ${this.baseUrl}. Check the URL and that the server is running.`,
      );
    }
    if (res.status === 401) {
      throw new PlexError("Plex rejected the token (401 Unauthorized).", 401);
    }
    if (!res.ok) {
      throw new PlexError(`Plex returned ${res.status} for ${pathname}`, res.status);
    }
    const text = await res.text();
    if (!text) return {} as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      // Some write endpoints (poster/art PUTs) answer with a plain-text path
      // even when Accept: application/json is sent — the operation succeeded.
      return {} as T;
    }
  }

  async identity(): Promise<PlexServerInfo> {
    const data = await this.request("/");
    const mc = data.MediaContainer;
    if (!mc?.machineIdentifier) {
      throw new PlexError("That URL responded, but not like a Plex server.");
    }
    this.machineIdentifier = mc.machineIdentifier;
    return {
      kind: this.kind,
      name: mc.friendlyName ?? "Plex Server",
      machineIdentifier: mc.machineIdentifier,
      version: mc.version ?? "unknown",
    };
  }

  async sections(): Promise<LibrarySection[]> {
    const data = await this.request("/library/sections");
    return (data.MediaContainer.Directory ?? [])
      .filter((d) => d.type === "movie" || d.type === "show")
      .map((d) => ({ id: d.key, title: d.title, type: d.type as LibraryType }));
  }

  async sectionCount(sectionId: string): Promise<number> {
    const data = await this.request(`/library/sections/${sectionId}/all`, {
      "X-Plex-Container-Start": 0,
      "X-Plex-Container-Size": 0,
    });
    return data.MediaContainer.totalSize ?? 0;
  }

  /**
   * How many movies or episodes a library has and when the newest arrived.
   * One light query, and it changes whenever something is added or removed.
   */
  async contentMarker(section: LibrarySection): Promise<string> {
    const data = await this.request(`/library/sections/${section.id}/all`, {
      type: EDIT_TYPE_IDS[section.type === "show" ? "episode" : "movie"],
      sort: "addedAt:desc",
      "X-Plex-Container-Start": 0,
      "X-Plex-Container-Size": 1,
    });
    const mc = data.MediaContainer;
    return `${mc.totalSize ?? mc.size ?? 0}:${mc.Metadata?.[0]?.addedAt ?? 0}`;
  }

  async sectionItems(sectionId: string, q: LibraryQuery): Promise<PagedResult<MediaItem>> {
    const params: Record<string, string | number | undefined> = {
      "X-Plex-Container-Start": q.offset,
      "X-Plex-Container-Size": q.limit,
      sort: q.sort ?? "titleSort:asc",
      includeCollections: q.excludeCollections ? 0 : 1,
      includeGuids: 1,
    };
    if (q.search) params.title = q.search;
    if (q.genre) params.genre = q.genre;
    if (q.year) params.year = q.year;
    if (q.unwatched) {
      const show = (await this.sections()).find((s) => s.id === sectionId)?.type === "show";
      params[show ? "show.unwatchedLeaves" : "unwatched"] = 1;
    }
    if (q.addedWithinDays) {
      // Plex filter operator `>>=` means "after"; the key is literally `addedAt>>`.
      const since = Math.floor(Date.now() / 1000) - q.addedWithinDays * 86400;
      params["addedAt>>"] = since;
    }

    const data = await this.request(`/library/sections/${sectionId}/all`, params);
    const mc = data.MediaContainer;
    return {
      items: (mc.Metadata ?? []).map(toMediaItem),
      totalSize: mc.totalSize ?? mc.size ?? 0,
      offset: q.offset,
    };
  }

  /** Every movie or show in a library, without its collections. */
  async allItems(sectionId: string): Promise<MediaItem[]> {
    const limit = 500;
    const page = (offset: number) =>
      this.sectionItems(sectionId, { offset, limit, excludeCollections: true });
    const first = await page(0);
    const offsets: number[] = [];
    for (let o = limit; o < first.totalSize; o += limit) offsets.push(o);
    const rest = await mapLimit(offsets, 4, page);
    return [first, ...rest].flatMap((p) => p.items);
  }

  /** What a library offers for a filter, like its genres. */
  async filterChoices(section: LibrarySection, field: SmartTag): Promise<FilterOption[]> {
    // Quality belongs to the files, which shows only have on their episodes.
    const type = section.type === "show" && field === "resolution" ? "episode" : section.type;
    const data = await this.request(`/library/sections/${section.id}/${field}`, {
      type: EDIT_TYPE_IDS[type],
    });
    return (data.MediaContainer.Directory ?? []).map((d) => {
      // The ready-made link has the id the way a filter wants it ("PG-13", not "PG%2D13").
      const link = [...new URLSearchParams(d.fastKey?.split("?")[1])];
      return {
        id: link.find(([k]) => k.split(".").pop() === field)?.[1] ?? d.key,
        title: d.title,
      };
    });
  }

  /** The first titles a filter query matches, and how many there are in all. */
  async filteredItems(
    sectionId: string,
    query: string,
    size: number,
  ): Promise<{ total: number; items: MediaItem[] }> {
    const data = await this.request(`/library/sections/${sectionId}/all?${query}`, {
      "X-Plex-Container-Start": 0,
      "X-Plex-Container-Size": size,
    });
    const mc = data.MediaContainer;
    return { total: mc.totalSize ?? mc.size ?? 0, items: (mc.Metadata ?? []).map(toMediaItem) };
  }

  async item(ratingKey: string): Promise<MediaItem> {
    const data = await this.request(`/library/metadata/${ratingKey}`, {
      includeCollections: 1,
    });
    const meta = data.MediaContainer.Metadata?.[0];
    if (!meta) throw new PlexError(`Item ${ratingKey} not found`, 404);
    return toMediaItem(meta);
  }

  /** Several items at once, each with what item() returns (listings leave some fields out). */
  async items(ratingKeys: string[]): Promise<MediaItem[]> {
    const chunks: string[][] = [];
    for (let i = 0; i < ratingKeys.length; i += 100) chunks.push(ratingKeys.slice(i, i + 100));
    const pages = await mapLimit(chunks, 4, async (keys) => {
      const data = await this.request(`/library/metadata/${keys.join(",")}`, {
        includeCollections: 1,
      });
      return (data.MediaContainer.Metadata ?? []).map(toMediaItem);
    });
    return pages.flat();
  }

  async collections(sectionId?: string): Promise<PlexCollection[]> {
    if (sectionId) {
      const data = await this.request(`/library/sections/${sectionId}/collections`);
      return (data.MediaContainer.Metadata ?? []).map((m) => toCollection(m, sectionId));
    }
    const perSection = await Promise.all(
      (await this.sections()).map(async (section) => {
        const data = await this.request(`/library/sections/${section.id}/collections`);
        return (data.MediaContainer.Metadata ?? []).map((m) =>
          toCollection(m, section.id, section.title),
        );
      }),
    );
    return perSection.flat();
  }

  async collectionChildren(ratingKey: string): Promise<MediaItem[]> {
    const data = await this.request(`/library/collections/${ratingKey}/children`, {
      includeGuids: 1,
    });
    return (data.MediaContainer.Metadata ?? []).map(toMediaItem);
  }

  /** The items with the collections they're in. Plex's always say so. */
  async withCollections(items: MediaItem[]): Promise<MediaItem[]> {
    return items;
  }

  /** Children of a show (seasons) or season (episodes). */
  async children(ratingKey: string): Promise<MediaItem[]> {
    const data = await this.request(`/library/metadata/${ratingKey}/children`, {
      includeGuids: 1,
    });
    return (data.MediaContainer.Metadata ?? []).map(toMediaItem);
  }

  private uri(path: string): string {
    if (!this.machineIdentifier) {
      throw new PlexError("MetaMagic doesn't know this server's ID yet. Connect to Plex again in Settings.");
    }
    return `server://${this.machineIdentifier}/com.plexapp.plugins.library${path}`;
  }

  private metadataUri(ratingKeys: string[]): string {
    return this.uri(`/library/metadata/${ratingKeys.join(",")}`);
  }

  /** A collection Plex keeps filled with whatever the filter query matches. */
  async createSmartCollection(
    section: LibrarySection,
    title: string,
    query: string,
  ): Promise<PlexCollection> {
    const data = await this.request(
      "/library/collections",
      {
        type: SECTION_TYPE_IDS[section.type] ?? 1,
        title,
        smart: 1,
        sectionId: section.id,
        uri: this.uri(`/library/sections/${section.id}/all?${query}`),
      },
      { method: "POST" },
    );
    const meta = data.MediaContainer.Metadata?.[0];
    if (!meta) throw new PlexError("Plex did not return the created collection.");
    return toCollection(meta, section.id, section.title);
  }

  async setSmartQuery(ratingKey: string, sectionId: string, query: string): Promise<void> {
    await this.request(
      `/library/collections/${ratingKey}/items`,
      { uri: this.uri(`/library/sections/${sectionId}/all?${query}`) },
      { method: "PUT" },
    );
  }

  /** The filter query a smart collection was made with. */
  async smartQueryOf(
    ratingKey: string,
  ): Promise<{ title: string; sectionId: string; query: string }> {
    const data = await this.request(`/library/collections/${ratingKey}`);
    const meta = data.MediaContainer.Metadata?.[0];
    if (!meta) throw new PlexError("Collection not found.", 404);
    if (!flag(meta.smart)) throw new PlexError(`“${meta.title}” isn't a smart collection.`, 400);
    const content = meta.content ?? "";
    const link = content.includes("?") ? content : decodeURIComponent(content);
    return {
      title: meta.title,
      sectionId: String(meta.librarySectionID),
      query: link.slice(link.indexOf("?") + 1),
    };
  }

  async createCollection(
    sectionId: string,
    sectionType: LibraryType,
    title: string,
    ratingKeys: string[],
  ): Promise<PlexCollection> {
    const data = await this.request(
      "/library/collections",
      {
        type: SECTION_TYPE_IDS[sectionType] ?? 1,
        title,
        smart: 0,
        sectionId,
        uri: this.metadataUri(ratingKeys.slice(0, KEYS_PER_REQUEST)),
      },
      { method: "POST" },
    );
    const meta = data.MediaContainer.Metadata?.[0];
    if (!meta) throw new PlexError("Plex did not return the created collection.");
    await this.addToCollection(meta.ratingKey, ratingKeys.slice(KEYS_PER_REQUEST));
    return toCollection(meta);
  }

  async addToCollection(collectionRatingKey: string, ratingKeys: string[]): Promise<void> {
    if (ratingKeys.length === 0) return;
    // The same call changes a smart collection's filter, so adding would wreck it.
    const { smart, title } = await this.collectionMeta(collectionRatingKey);
    if (flag(smart)) {
      throw new PlexError(`“${title}” is a smart collection, which Plex fills by itself.`, 400);
    }
    for (let i = 0; i < ratingKeys.length; i += KEYS_PER_REQUEST) {
      await this.request(
        `/library/collections/${collectionRatingKey}/items`,
        { uri: this.metadataUri(ratingKeys.slice(i, i + KEYS_PER_REQUEST)) },
        { method: "PUT" },
      );
    }
  }

  async removeFromCollection(collectionRatingKey: string, itemRatingKey: string): Promise<void> {
    await this.request(
      `/library/collections/${collectionRatingKey}/children/${itemRatingKey}`,
      {},
      { method: "DELETE" },
    );
  }

  async deleteCollection(ratingKey: string): Promise<void> {
    await this.request(`/library/collections/${ratingKey}`, {}, { method: "DELETE" });
  }

  /** Move a collection item to just after `afterRatingKey` (or to the front). Needs custom sort. */
  private async moveCollectionItem(
    collectionRatingKey: string,
    itemRatingKey: string,
    afterRatingKey?: string,
  ): Promise<void> {
    await this.request(
      `/library/collections/${collectionRatingKey}/items/${itemRatingKey}/move`,
      { after: afterRatingKey },
      { method: "PUT" },
    );
  }

  /** Sort a collection in this order, moving only what's out of place. Other items go last. */
  async setCollectionOrder(collectionRatingKey: string, order: string[]): Promise<void> {
    const read = async () =>
      (await this.collectionChildren(collectionRatingKey)).map((c) => c.ratingKey);
    let now = await read();
    const present = new Set(now);
    const want = order.filter((k) => present.has(k));
    if (want.every((k, i) => k === now[i])) return;

    // Under any other sort, the order Plex lists is not the one that moves change.
    await this.setCollectionDisplay(collectionRatingKey, { sort: "custom" });
    now = await read();
    for (const [i, key] of want.entries()) {
      if (now[i] === key) continue;
      await this.moveCollectionItem(collectionRatingKey, key, want[i - 1]);
      now.splice(now.indexOf(key), 1);
      now.splice(i, 0, key);
    }
  }

  private async collectionMeta(ratingKey: string) {
    const data = await this.request<{
      MediaContainer: {
        Metadata?: (PlexMetadata & { collectionSort?: string | number; collectionMode?: string | number })[];
      };
    }>(`/library/metadata/${ratingKey}`);
    const meta = data.MediaContainer.Metadata?.[0];
    if (!meta || meta.librarySectionID === undefined) throw new PlexError("Collection not found.", 404);
    return { ...meta, sectionId: String(meta.librarySectionID) };
  }

  /** The collection's managed hub (Home / Recommended rows), if Plex has one for it yet. */
  private async managedHub(sectionId: string, ratingKey: string) {
    const data = await this.request<{ MediaContainer: { Hub?: ManagedHub[] } }>(
      `/hubs/sections/${sectionId}/manage`,
      { metadataItemId: ratingKey },
    );
    return data.MediaContainer?.Hub?.[0];
  }

  async collectionDisplay(ratingKey: string): Promise<CollectionDisplay> {
    const meta = await this.collectionMeta(ratingKey);
    const hub = await this.managedHub(meta.sectionId, ratingKey);
    const mode = Number(meta.collectionMode ?? -1);
    return {
      recommended: flag(hub?.promotedToRecommended),
      home: flag(hub?.promotedToOwnHome),
      shared: flag(hub?.promotedToSharedHome),
      sort: COLLECTION_SORTS[Number(meta.collectionSort ?? 0)] ?? "release",
      mode: COLLECTION_MODES.find((m) => MODE_VALUES[m] === mode) ?? "default",
    };
  }

  /** Change only the fields given. Home rows need Plex Pass on the owner's account. */
  async setCollectionDisplay(ratingKey: string, patch: Partial<CollectionDisplay>): Promise<void> {
    const meta = await this.collectionMeta(ratingKey);
    if (patch.sort !== undefined || patch.mode !== undefined) {
      await this.request(
        `/library/metadata/${ratingKey}/prefs`,
        {
          collectionSort: patch.sort === undefined ? undefined : COLLECTION_SORTS.indexOf(patch.sort),
          collectionMode: patch.mode === undefined ? undefined : MODE_VALUES[patch.mode],
        },
        { method: "PUT" },
      );
    }
    if (patch.recommended === undefined && patch.home === undefined && patch.shared === undefined) {
      return;
    }
    const hub = await this.managedHub(meta.sectionId, ratingKey);
    const params = {
      promotedToRecommended: Number(patch.recommended ?? flag(hub?.promotedToRecommended)),
      promotedToOwnHome: Number(patch.home ?? flag(hub?.promotedToOwnHome)),
      promotedToSharedHome: Number(patch.shared ?? flag(hub?.promotedToSharedHome)),
    };
    try {
      if (hub?.identifier) {
        await this.request(
          `/hubs/sections/${meta.sectionId}/manage/${encodeURIComponent(hub.identifier)}`,
          params,
          { method: "PUT" },
        );
      } else {
        await this.request(
          `/hubs/sections/${meta.sectionId}/manage`,
          { ...params, metadataItemId: ratingKey },
          { method: "POST" },
        );
      }
    } catch (err) {
      if (err instanceof PlexError && (err.status === 401 || err.status === 403)) {
        throw new PlexError(
          "Plex refused to change the Home rows. Showing collections on Home needs Plex Pass on the server owner's account.",
          403,
        );
      }
      throw err;
    }
  }

  /**
   * Change an item's details; false when there was nothing to change. Values set
   * here are locked so agent refreshes don't overwrite them.
   */
  async editItem(item: MediaItem, edit: EditItemInput): Promise<boolean> {
    if (!item.librarySectionId) {
      throw new PlexError("Could not determine the item's library section.", 500);
    }
    const params = {
      ...this.buildFieldParams({
        title: edit.title,
        titleSort: edit.titleSort,
        summary: edit.summary,
      }),
      ...(edit.addLabels?.length || edit.removeLabels?.length
        ? this.buildTagParams("label", item.labels, edit.addLabels, edit.removeLabels)
        : {}),
      ...(edit.addGenres?.length || edit.removeGenres?.length
        ? this.buildTagParams("genre", item.genres, edit.addGenres, edit.removeGenres)
        : {}),
    };
    if (Object.keys(params).length === 0) return false;
    await this.editMetadata(item.librarySectionId, item.type, item.ratingKey, params);
    return true;
  }

  /** The section-level PUT endpoint, the same API the Plex web editor uses. */
  private async editMetadata(
    sectionId: string,
    itemType: string,
    ratingKey: string,
    params: Record<string, string | number>,
  ): Promise<void> {
    await this.request(
      `/library/sections/${sectionId}/all`,
      { type: editTypeId(itemType), id: ratingKey, ...params },
      { method: "PUT" },
    );
  }

  private buildFieldParams(fields: {
    title?: string;
    titleSort?: string;
    summary?: string;
  }): Record<string, string | number> {
    const params: Record<string, string | number> = {};
    for (const [key, value] of Object.entries(fields)) {
      if (value !== undefined) {
        params[`${key}.value`] = value;
        params[`${key}.locked`] = 1;
      }
    }
    return params;
  }

  private buildTagParams(
    tagType: "label" | "genre",
    current: string[] = [],
    add: string[] = [],
    remove: string[] = [],
  ): Record<string, string | number> {
    const params: Record<string, string | number> = {};
    const removeSet = new Set(remove.map((t) => t.toLowerCase()));
    const next = [...current.filter((t) => !removeSet.has(t.toLowerCase())), ...add];
    next.forEach((tag, i) => {
      params[`${tagType}[${i}].tag.tag`] = tag;
    });
    if (remove.length > 0) {
      params[`${tagType}[].tag.tag-`] = remove.join(",");
    }
    params[`${tagType}.locked`] = 1;
    return params;
  }

  async listArtwork(ratingKey: string, kind: "poster" | "art"): Promise<Artwork[]> {
    const data = await this.request(`/library/metadata/${ratingKey}/${kind}s`);
    return (data.MediaContainer.Metadata ?? []).map((m) => ({
      key: m.ratingKey ?? m.key,
      preview: m.thumb ?? m.key,
      provider: m.provider,
      selected: m.selected,
    }));
  }

  /** The key of the poster (or background) an item shows now. */
  async selectedPoster(ratingKey: string, kind: "poster" | "art" = "poster"): Promise<string | undefined> {
    return (await this.listArtwork(ratingKey, kind)).find((p) => p.selected)?.key;
  }

  /** Apply artwork: `url` is either a key from listArtwork or a remote http(s) URL. */
  async setArtwork(ratingKey: string, kind: "poster" | "art", url: string): Promise<void> {
    await this.request(`/library/metadata/${ratingKey}/${kind}`, { url }, { method: "PUT" });
  }

  async uploadArtwork(
    ratingKey: string,
    kind: "poster" | "art",
    image: Buffer,
    contentType: string,
  ): Promise<void> {
    await this.request(`/library/metadata/${ratingKey}/${kind}s`, {}, {
      method: "POST",
      ...(await fitArtwork(image, contentType)),
    });
  }

  /** Lock the artwork field (thumb/art) so metadata refreshes keep the choice. */
  async lockArtwork(
    sectionId: string,
    itemType: string,
    ratingKey: string,
    kind: "poster" | "art",
  ): Promise<void> {
    const field = kind === "poster" ? "thumb" : "art";
    await this.editMetadata(sectionId, itemType, ratingKey, { [`${field}.locked`]: 1 });
  }

  imageUrl(imagePath: string, width: number, height: number): string {
    const url = new URL("/photo/:/transcode", this.baseUrl);
    url.searchParams.set("width", String(width));
    url.searchParams.set("height", String(height));
    url.searchParams.set("minSize", "1");
    url.searchParams.set("upscale", "1");
    url.searchParams.set("url", imagePath);
    url.searchParams.set("X-Plex-Token", this.token);
    return url.toString();
  }
}

/**
 * Dolby Vision / HDR from the video stream. Streams only come back on the
 * per-item metadata call, so this is undefined in section listings.
 */
function detectHdr(m: PlexMetadata): MediaItem["hdr"] {
  const video = m.Media?.[0]?.Part?.[0]?.Stream?.find((s) => s.streamType === 1);
  if (!video) return undefined;
  if (video.DOVIPresent) return "dv";
  const title = video.displayTitle?.toLowerCase() ?? "";
  if (title.includes("hdr10+")) return "hdr10plus";
  if (video.colorTrc === "arib-std-b67") return "hlg";
  if (video.colorTrc === "smpte2084") return "hdr";
  if (title.includes("dolby vision") || title.includes("dv")) return "dv";
  if (title.includes("hdr")) return "hdr";
  return undefined;
}

/** Atmos and DTS:X hide inside other codecs. Only the names of the audio track tell. */
function detectAudioFormat(m: PlexMetadata): MediaItem["audioFormat"] {
  const tracks = m.Media?.[0]?.Part?.[0]?.Stream?.filter((s) => s.streamType === 2) ?? [];
  const track = tracks.find((s) => s.selected) ?? tracks[0];
  if (!track) return undefined;
  const names = `${track.displayTitle} ${track.extendedDisplayTitle} ${track.title}`.toLowerCase();
  if (names.includes("atmos")) return "atmos";
  return /dts[:-]?x\b/.test(names) ? "dtsx" : undefined;
}

function toMediaItem(m: PlexMetadata): MediaItem {
  const guid = (prefix: string) =>
    m.Guid?.find((g) => g.id.startsWith(prefix))?.id.slice(prefix.length);
  // Older agents (thetvdb, themoviedb, HAMA anime) put the id in the legacy
  // guid string instead of the Guid array.
  const legacy = m.guid ?? "";
  const legacyTvdb =
    legacy.match(/thetvdb:\/\/(\d+)/i)?.[1] ?? legacy.match(/tvdb[-=](\d+)/i)?.[1];
  const legacyTmdb =
    legacy.match(/themoviedb:\/\/(\d+)/i)?.[1] ?? legacy.match(/tmdb[-=](\d+)/i)?.[1];
  return {
    ratingKey: m.ratingKey,
    title: m.title,
    titleSort: m.titleSort,
    librarySectionId: m.librarySectionID !== undefined ? String(m.librarySectionID) : undefined,
    tmdbId: guid("tmdb://") ?? legacyTmdb,
    tvdbId: guid("tvdb://") ?? legacyTvdb,
    type: m.type,
    year: m.year,
    thumb: m.thumb,
    art: m.art,
    summary: m.summary,
    rating: m.rating,
    audienceRating: m.audienceRating,
    ratingImage: m.ratingImage,
    audienceRatingImage: m.audienceRatingImage,
    ratings: m.Rating?.flatMap(({ image, value }) => (image && value ? [{ image, value }] : [])),
    contentRating: m.contentRating,
    edition: m.editionTitle,
    studio: m.studio,
    duration: m.duration,
    addedAt: m.addedAt,
    viewCount: m.viewCount,
    index: m.index,
    leafCount: m.leafCount !== undefined ? Number(m.leafCount) : undefined,
    parentRatingKey: m.parentRatingKey,
    thumbLocked: m.Field?.some((f) => f.name === "thumb" && Number(f.locked) === 1),
    videoResolution: m.Media?.[0]?.videoResolution,
    audioCodec: m.Media?.[0]?.audioCodec,
    audioChannels: m.Media?.[0]?.audioChannels,
    audioProfile: m.Media?.[0]?.audioProfile,
    audioFormat: detectAudioFormat(m),
    hdr: detectHdr(m),
    mediaId: m.Media?.[0]?.id,
    genres: m.Genre?.map((g) => g.tag),
    collections: m.Collection?.map((c) => ({
      tag: c.tag,
      id: c.id !== undefined ? String(c.id) : undefined,
    })),
    labels: m.Label?.map((l) => l.tag),
  };
}

function toCollection(
  m: PlexMetadata,
  fallbackSectionId?: string,
  fallbackSectionTitle?: string,
): PlexCollection {
  return {
    ratingKey: m.ratingKey,
    title: m.title,
    summary: m.summary,
    thumb: m.thumb,
    childCount: Number(m.childCount ?? 0),
    sectionId:
      m.librarySectionID !== undefined ? String(m.librarySectionID) : fallbackSectionId,
    sectionTitle: m.librarySectionTitle ?? fallbackSectionTitle,
    smart: flag(m.smart),
  };
}
