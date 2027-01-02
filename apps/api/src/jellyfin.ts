import { createHash } from "node:crypto";
import type {
  CollectionDisplay,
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
  SmartSort,
  SmartTag,
} from "@metamagic/shared";
import { CURRENT_VERSION } from "@metamagic/shared/changelog";
import { deleteMove, deleteSmartQuery, listMoves, listSmartQueries, saveMove, saveSmartQuery } from "./db.js";
import { mapLimit } from "./map-limit.js";
import type { Artwork, MediaServer } from "./media-server.js";
import { fitArtwork, PlexError } from "./plex.js";
import { parseSmartQuery } from "./smart-query.js";

interface MediaStream {
  Type?: string;
  Index?: number;
  Codec?: string;
  Profile?: string;
  Channels?: number;
  Width?: number;
  Height?: number;
  VideoRangeType?: string;
  AudioSpatialFormat?: string;
}

/** Jellyfin's BaseItemDto: the parts MetaMagic reads. */
interface JellyfinItem {
  Id: string;
  Name?: string;
  Type?: string;
  SortName?: string;
  ForcedSortName?: string;
  ProductionYear?: number;
  Overview?: string;
  /** Rotten Tomatoes' critics, in percent. */
  CriticRating?: number;
  CommunityRating?: number;
  OfficialRating?: string;
  RunTimeTicks?: number;
  DateCreated?: string;
  IndexNumber?: number;
  ChildCount?: number;
  RecursiveItemCount?: number;
  SeriesId?: string;
  SeasonId?: string;
  Genres?: string[];
  Tags?: string[];
  Studios?: { Name?: string }[];
  ProviderIds?: Record<string, string | undefined>;
  ImageTags?: Record<string, string | undefined>;
  BackdropImageTags?: string[];
  UserData?: { Played?: boolean; PlayCount?: number };
  LockedFields?: string[];
  Path?: string;
  /** Collections: what their titles are sorted by. */
  DisplayOrder?: string;
  ProductionLocations?: string[];
  People?: unknown;
  MediaSources?: { Size?: number; DefaultAudioStreamIndex?: number; MediaStreams?: MediaStream[] }[];
}

interface JellyfinPage {
  Items?: JellyfinItem[];
  TotalRecordCount?: number;
}

interface ImageInfo {
  ImageType: string;
  ImageIndex?: number;
  ImageTag?: string;
  Size?: number;
  Width?: number;
  Height?: number;
}

type Params = Record<string, string | number | boolean | undefined>;

const FIELDS =
  "ChildCount,DateCreated,Genres,MediaSources,Overview,ProviderIds,RecursiveItemCount,SortName,Studios,Tags";
const PAGE = 500;
/** Ids that fit in an address. */
const KEYS_PER_REQUEST = 100;
const DAY_MS = 86_400_000;

const TYPES: Record<string, string> = {
  Movie: "movie",
  Series: "show",
  Season: "season",
  Episode: "episode",
  BoxSet: "collection",
};
const IMAGE_TYPES = { poster: "Primary", art: "Backdrop" } as const;
const SORTS: Record<string, string> = {
  titleSort: "SortName",
  addedAt: "DateCreated",
  year: "ProductionYear,SortName",
  audienceRating: "CommunityRating,SortName",
};

/** A collection's DisplayOrder. "Default" is the order its titles were added in. */
const DISPLAY_ORDERS = { release: "PremiereDate", alpha: "SortName", custom: "Default" } as const;
const SMART_SORTS: Record<SmartSort, [by: string, order: "Ascending" | "Descending"]> = {
  title: ["SortName", "Ascending"],
  added: ["DateCreated", "Descending"],
  released: ["PremiereDate,SortName", "Descending"],
  rating: ["CommunityRating,SortName", "Descending"],
  random: ["SortName", "Ascending"],
};
const RESOLUTIONS = { "4k": "4K", "1080": "1080p", "720": "720p", "576": "576p", "480": "480p", sd: "SD" };

const JELLYFIN_ID = /^[0-9a-f]{32}$/i;
/**
 * Ids go into addresses. One saved while connected to Plex isn't "gone" (a 404),
 * or its backups would be thrown away: they're needed after switching back.
 */
function checked(id: string): string {
  if (!JELLYFIN_ID.test(id)) throw new PlexError("That was saved from Plex, not from this Jellyfin server.", 400);
  return id;
}

const chunksOf = (keys: string[]): string[][] =>
  Array.from({ length: Math.ceil(keys.length / KEYS_PER_REQUEST) }, (_, i) =>
    keys.slice(i * KEYS_PER_REQUEST, (i + 1) * KEYS_PER_REQUEST),
  );

/** The folder Jellyfin makes for a collection. Two with one folder would be the same collection. */
const folderOf = (title: string) =>
  `${title.replace(/["<>|:*?\\/\x00-\x1f]/g, " ").trim().toLowerCase()} [boxset]`;
const slashes = (path = "") => path.replace(/[\\/]+/g, "/").replace(/\/$/, "").toLowerCase();

/**
 * Jellyfin as a MediaServer. Deleting an item there removes its files from disk
 * too, so only deleteCollection does that, after making sure of what it is.
 */
export class JellyfinClient implements MediaServer {
  readonly kind: ServerKind = "jellyfin";
  private user?: Promise<string>;

  constructor(
    private baseUrl: string,
    private apiKey: string,
  ) {}

  private async request<T>(
    pathname: string,
    params: Params = {},
    init: { body: string; contentType: string } | { method: "POST" | "DELETE" } | undefined = undefined,
  ): Promise<T> {
    const url = new URL(this.baseUrl + pathname);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }
    let res: Response;
    try {
      res = await fetch(url, {
        method: init ? ("method" in init ? init.method : "POST") : "GET",
        headers: {
          Accept: "application/json",
          Authorization: `MediaBrowser Client="MetaMagic", Device="MetaMagic", DeviceId="metamagic-server", Version="${CURRENT_VERSION}", Token="${encodeURIComponent(this.apiKey)}"`,
          ...(init && "body" in init ? { "Content-Type": init.contentType } : {}),
        },
        body: init && "body" in init ? init.body : undefined,
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new PlexError(
        `Could not reach Jellyfin at ${this.baseUrl}. Check the URL and that the server is running.`,
      );
    }
    if (res.status === 401 || res.status === 403) {
      throw new PlexError("Jellyfin rejected the API key.", 401);
    }
    if (!res.ok) throw new PlexError(`Jellyfin returned ${res.status} for ${pathname}`, res.status);
    const text = await res.text();
    if (!text) return {} as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new PlexError("That URL responded, but not like a Jellyfin server.");
    }
  }

  /**
   * What's watched belongs to a person, and an API key isn't one.
   * shortcut: the first administrator's, until somebody wants to pick.
   */
  private userId(): Promise<string> {
    this.user ??= this.request<{ Id: string; Policy?: { IsAdministrator?: boolean } }[]>("/Users").then(
      (users) => {
        const admin = users.find((u) => u.Policy?.IsAdministrator);
        if (!admin) throw new PlexError("Jellyfin has no administrator account.", 502);
        return admin.Id;
      },
    );
    this.user.catch(() => (this.user = undefined));
    return this.user;
  }

  private async list(params: Params): Promise<{ items: JellyfinItem[]; total: number }> {
    const data = await this.request<JellyfinPage>("/Items", {
      userId: await this.userId(),
      recursive: true,
      fields: FIELDS,
      ...params,
    });
    return { items: data.Items ?? [], total: data.TotalRecordCount ?? 0 };
  }

  /** Everything goes back, not just the change: Jellyfin empties the fields it isn't sent. */
  private async save({ People: _people, ...dto }: JellyfinItem): Promise<void> {
    // Except the cast, which it leaves alone when missing and would strip of its ids.
    await this.request(`/Items/${dto.Id}`, {}, { body: JSON.stringify(dto), contentType: "application/json" });
  }

  private async dto(id: string): Promise<JellyfinItem> {
    return this.request<JellyfinItem>(`/Items/${checked(id)}`, { userId: await this.userId() });
  }

  async identity(): Promise<PlexServerInfo> {
    const info = await this.request<{ ServerName?: string; Id?: string; Version?: string }>("/System/Info");
    if (!info.Id) throw new PlexError("That URL responded, but not like a Jellyfin server.");
    await this.userId();
    return {
      kind: this.kind,
      name: info.ServerName ?? "Jellyfin",
      machineIdentifier: info.Id,
      version: info.Version ?? "unknown",
    };
  }

  async sections(): Promise<LibrarySection[]> {
    const folders =
      await this.request<{ ItemId: string; Name: string; CollectionType?: string }[]>("/Library/VirtualFolders");
    return folders.flatMap((f) =>
      f.CollectionType === "movies" || f.CollectionType === "tvshows"
        ? [{ id: f.ItemId, title: f.Name, type: f.CollectionType === "movies" ? "movie" : "show" } as const]
        : [],
    );
  }

  private async inSection(sectionId: string): Promise<Params> {
    const section = (await this.sections()).find((s) => s.id === checked(sectionId));
    if (!section) throw new PlexError(`Library ${sectionId} not found`, 404);
    return {
      parentId: section.id,
      includeItemTypes: section.type === "movie" ? "Movie" : "Series",
      collapseBoxSetItems: false,
    };
  }

  async sectionCount(sectionId: string): Promise<number> {
    return (await this.list({ ...(await this.inSection(sectionId)), limit: 0 })).total;
  }

  async contentMarker(section: LibrarySection): Promise<string> {
    const { items, total } = await this.list({
      parentId: checked(section.id),
      includeItemTypes: section.type === "show" ? "Episode" : "Movie",
      isMissing: false,
      sortBy: "DateCreated",
      sortOrder: "Descending",
      fields: "DateCreated",
      limit: 1,
    });
    return `${total}:${items[0]?.DateCreated ?? 0}`;
  }

  async sectionItems(sectionId: string, q: LibraryQuery): Promise<PagedResult<MediaItem>> {
    const [field, order] = (q.sort ?? "titleSort:asc").split(":");
    const params: Params = {
      ...(await this.inSection(sectionId)),
      sortBy: SORTS[field] ?? "SortName",
      sortOrder: order === "desc" ? "Descending" : "Ascending",
      searchTerm: q.search || undefined,
      genreIds: q.genre,
      years: q.year,
      isPlayed: q.unwatched ? false : undefined,
    };
    const toItem = (i: JellyfinItem) => toMediaItem(i, sectionId);
    if (q.addedWithinDays) {
      const items = (await this.addedSince(params, Date.now() - q.addedWithinDays * DAY_MS)).map(toItem);
      if (field !== "addedAt") items.sort(byField(field, order === "desc"));
      return {
        items: items.slice(q.offset, q.offset + q.limit),
        totalSize: items.length,
        offset: q.offset,
      };
    }
    const { items, total } = await this.list({ ...params, startIndex: q.offset, limit: q.limit });
    return { items: items.map(toItem), totalSize: total, offset: q.offset };
  }

  /** Jellyfin has no filter for this, so it reads newest first until it's far enough back. */
  private async addedSince(params: Params, since: number): Promise<JellyfinItem[]> {
    const out: JellyfinItem[] = [];
    for (let startIndex = 0; ; startIndex += PAGE) {
      const { items } = await this.list({
        ...params,
        sortBy: "DateCreated",
        sortOrder: "Descending",
        startIndex,
        limit: PAGE,
      });
      const recent = items.filter((i) => Date.parse(i.DateCreated ?? "") >= since);
      out.push(...recent);
      if (recent.length < PAGE) return out;
    }
  }

  /** Every item a query finds, page by page. */
  private async all(params: Params): Promise<JellyfinItem[]> {
    const page = (startIndex: number) => this.list({ sortBy: "SortName", ...params, startIndex, limit: PAGE });
    const first = await page(0);
    const offsets: number[] = [];
    for (let o = PAGE; o < first.total; o += PAGE) offsets.push(o);
    const rest = await mapLimit(offsets, 4, page);
    return [first, ...rest].flatMap((p) => p.items);
  }

  async allItems(sectionId: string): Promise<MediaItem[]> {
    return (await this.all(await this.inSection(sectionId))).map((i) => toMediaItem(i, sectionId));
  }

  async filterChoices(section: LibrarySection, field: SmartTag): Promise<FilterOption[]> {
    const inLibrary = {
      parentId: checked(section.id),
      // Otherwise a show's episodes bring theirs along, which match no show.
      includeItemTypes: section.type === "movie" ? "Movie" : "Series",
      userId: await this.userId(),
    };
    // A filter's choices are joined with commas, so none can have one.
    const named = (names: string[]) =>
      names.filter((n) => n && !n.includes(",")).map((n) => ({ id: n, title: n }));
    switch (field) {
      case "resolution":
        return Object.entries(RESOLUTIONS).map(([id, title]) => ({ id, title }));
      case "contentRating": {
        const found = await this.request<{ OfficialRatings?: string[] }>("/Items/Filters", inLibrary);
        return named(found.OfficialRatings ?? []);
      }
      case "country": {
        const items = await this.all({ ...(await this.inSection(section.id)), fields: "ProductionLocations" });
        return named([...new Set(items.flatMap((i) => i.ProductionLocations ?? []))].sort());
      }
      default: {
        const { includeItemTypes: _type, ...people } = inLibrary;
        const data = await (field === "genre"
          ? this.request<JellyfinPage>("/Genres", { ...inLibrary, sortBy: "SortName" })
          : this.request<JellyfinPage>("/Persons", {
              ...people,
              personTypes: field === "actor" ? "Actor" : "Director",
              enableImages: false,
            }));
        return (data.Items ?? []).map((g) => ({ id: g.Id, title: g.Name ?? "" }));
      }
    }
  }

  async item(ratingKey: string): Promise<MediaItem> {
    return toMediaItem(await this.dto(ratingKey));
  }

  async items(ratingKeys: string[]): Promise<MediaItem[]> {
    const known = ratingKeys.filter((k) => JELLYFIN_ID.test(k));
    const pages = await mapLimit(chunksOf(known), 4, (keys) => this.list({ ids: keys.join(",") }));
    return pages.flatMap((p) => p.items.map((i) => toMediaItem(i)));
  }

  async children(ratingKey: string): Promise<MediaItem[]> {
    const parent = await this.dto(ratingKey);
    const params = { userId: await this.userId(), fields: FIELDS, isMissing: false };
    // Asked for this way, because a show without season folders has its episodes directly under it.
    const data =
      parent.Type === "Season"
        ? await this.request<JellyfinPage>(`/Shows/${checked(parent.SeriesId ?? "")}/Episodes`, {
            ...params,
            seasonId: parent.Id,
          })
        : await this.request<JellyfinPage>(`/Shows/${parent.Id}/Seasons`, params);
    return (data.Items ?? []).map((i) => toMediaItem(i));
  }

  // ---------- Collections ----------

  /** Jellyfin's collections belong to the whole server, not to a library. */
  async collections(_sectionId?: string): Promise<PlexCollection[]> {
    await this.finishMoves();
    const { items } = await this.list({ includeItemTypes: "BoxSet", sortBy: "SortName" });
    const smart = listSmartQueries();
    return items.map((c) => ({
      ratingKey: c.Id,
      title: c.Name ?? "",
      summary: c.Overview,
      thumb: imagePath(c, "Primary"),
      childCount: c.ChildCount ?? 0,
      ...(smart.has(c.Id) && { smart: true, sectionId: smart.get(c.Id)!.sectionId }),
    }));
  }

  async collectionChildren(ratingKey: string): Promise<MediaItem[]> {
    const { items } = await this.list({ parentId: checked(ratingKey), recursive: false });
    return items.map((i) => toMediaItem(i));
  }

  /** The items with the collections they're in, which Jellyfin only tells when asked. */
  async withCollections(items: MediaItem[]): Promise<MediaItem[]> {
    const tags = new Map<string, { tag: string; id: string }[]>();
    const note = (ratingKey: string, c: JellyfinItem) =>
      tags.set(ratingKey, [...(tags.get(ratingKey) ?? []), { tag: c.Name ?? "", id: c.Id }]);
    if (items.length === 1) {
      const [{ ratingKey }] = items;
      const found = await this.request<JellyfinPage>(`/Items/${checked(ratingKey)}/Collections`, {
        userId: await this.userId(),
      }).catch((): JellyfinPage => ({})); // older versions can't tell
      for (const c of found.Items ?? []) note(ratingKey, c);
    } else {
      const { items: sets } = await this.list({ includeItemTypes: "BoxSet", fields: undefined });
      await mapLimit(sets, 4, async (c) => {
        const inside = await this.list({ parentId: c.Id, recursive: false, fields: undefined });
        for (const i of inside.items) note(i.Id, c);
      });
    }
    return items.map((i) => ({ ...i, collections: tags.get(i.ratingKey) }));
  }

  /** Make a collection. Its name has to be free, or Jellyfin would write over the one that has it. */
  private async newBoxSet(title: string, ratingKeys: string[]): Promise<PlexCollection> {
    const { items } = await this.list({ includeItemTypes: "BoxSet", fields: "Path" });
    const folder = folderOf(title);
    const taken = items.find((c) => folderOf(c.Name ?? "") === folder || slashes(c.Path).endsWith(`/${folder}`));
    if (taken) {
      throw new PlexError(
        folderOf(taken.Name ?? "") === folder
          ? `Jellyfin already has a collection called “${taken.Name}”.`
          : `“${taken.Name}” was called that before, and Jellyfin still holds on to the name. Pick another one.`,
        409,
      );
    }
    const [first = [], ...rest] = chunksOf(ratingKeys.map(checked));
    const { Id } = await this.request<{ Id?: string }>(
      "/Collections",
      { name: title, ids: first.join(",") || undefined },
      { method: "POST" },
    );
    if (!Id) throw new PlexError("Jellyfin did not return the created collection.");
    await this.link(Id, rest.flat());
    return { ratingKey: Id, title, childCount: ratingKeys.length };
  }

  async createCollection(
    _sectionId: string,
    _type: LibraryType,
    title: string,
    ratingKeys: string[],
  ): Promise<PlexCollection> {
    return this.newBoxSet(title, ratingKeys);
  }

  private async link(ratingKey: string, itemKeys: string[]): Promise<void> {
    for (const ids of chunksOf(itemKeys.map(checked))) {
      await this.request(`/Collections/${checked(ratingKey)}/Items`, { ids: ids.join(",") }, { method: "POST" });
    }
  }

  /** Takes titles out of a collection. Their files stay. */
  private async unlink(ratingKey: string, itemKeys: string[]): Promise<void> {
    for (const ids of chunksOf(itemKeys.map(checked))) {
      await this.request(`/Collections/${checked(ratingKey)}/Items`, { ids: ids.join(",") }, { method: "DELETE" });
    }
  }

  private refuseSmart(ratingKey: string): void {
    if (listSmartQueries().has(ratingKey)) {
      throw new PlexError("That's a smart collection, which MetaMagic fills by its rules.", 400);
    }
  }

  async addToCollection(ratingKey: string, itemKeys: string[]): Promise<void> {
    this.refuseSmart(ratingKey);
    await this.link(ratingKey, itemKeys);
  }

  async removeFromCollection(ratingKey: string, itemKey: string): Promise<void> {
    this.refuseSmart(ratingKey);
    await this.unlink(ratingKey, [itemKey]);
  }

  /**
   * Deletes a collection, never its titles. Jellyfin also treats a media folder
   * named "… [boxset]" as a collection, and deleting that one takes the films
   * with it. So it has to be in the folder Jellyfin makes its own collections in.
   */
  async deleteCollection(ratingKey: string): Promise<void> {
    const [set, info] = await Promise.all([
      this.dto(ratingKey),
      this.request<{ ProgramDataPath?: string }>("/System/Info"),
    ]);
    const own = info.ProgramDataPath && `${slashes(info.ProgramDataPath)}/data/collections/`;
    if (set.Type !== "BoxSet" || !own || !slashes(set.Path).startsWith(own)) {
      throw new PlexError(
        `“${set.Name}” isn't one of the collections Jellyfin keeps itself, so deleting it could delete the titles in it. Delete it in Jellyfin.`,
        400,
      );
    }
    await this.request(`/Items/${set.Id}`, {}, { method: "DELETE" });
    deleteSmartQuery(ratingKey);
    deleteMove(ratingKey);
  }

  // ---------- Order ----------

  private moving = new Set<string>();

  /**
   * Put these at the end, in this order. Jellyfin can only do that by taking them
   * out and adding them again, so they're noted down first: see finishMoves.
   */
  private async moveToEnd(ratingKey: string, itemKeys: string[]): Promise<void> {
    if (itemKeys.length === 0) return;
    this.moving.add(ratingKey);
    try {
      saveMove(ratingKey, itemKeys);
      await this.unlink(ratingKey, itemKeys);
      await this.link(ratingKey, itemKeys);
      deleteMove(ratingKey);
    } finally {
      this.moving.delete(ratingKey);
    }
  }

  /** Put titles back that a move had taken out when it was cut off. */
  private async finishMoves(): Promise<void> {
    for (const { ratingKey, itemKeys } of listMoves()) {
      if (this.moving.has(ratingKey)) continue;
      try {
        await this.dto(ratingKey);
        const there = new Set((await this.items(itemKeys)).map((i) => i.ratingKey));
        await this.link(ratingKey, itemKeys.filter((k) => there.has(k)));
        deleteMove(ratingKey);
      } catch (err) {
        if (err instanceof PlexError && err.status === 404) deleteMove(ratingKey);
        // Otherwise it's tried again the next time.
      }
    }
  }

  async setCollectionOrder(ratingKey: string, order: string[]): Promise<void> {
    await this.finishMoves();
    if (listMoves().some((m) => m.ratingKey === ratingKey)) {
      throw new PlexError("Jellyfin is still putting this collection back in order. Try again in a minute.", 409);
    }
    const read = async () => (await this.collectionChildren(ratingKey)).map((c) => c.ratingKey);
    let now = await read();
    const arranged = () => {
      const present = new Set(now);
      const first = order.filter((k) => present.has(k));
      return [...first, ...now.filter((k) => !first.includes(k))];
    };
    if (arranged().every((k, i) => k === now[i])) return;

    // Under any other sort, the order Jellyfin lists is not the one they were added in.
    await this.setCollectionDisplay(ratingKey, { sort: "custom" });
    now = await read();
    const want = arranged();
    const from = want.findIndex((k, i) => k !== now[i]);
    if (from >= 0) await this.moveToEnd(ratingKey, want.slice(from));
  }

  async collectionDisplay(ratingKey: string): Promise<CollectionDisplay> {
    const { DisplayOrder } = await this.dto(ratingKey);
    const sort = (["alpha", "custom"] as const).find((s) => DISPLAY_ORDERS[s] === DisplayOrder);
    return { recommended: false, home: false, shared: false, sort: sort ?? "release", mode: "default" };
  }

  async setCollectionDisplay(ratingKey: string, { sort, ...rest }: Partial<CollectionDisplay>): Promise<void> {
    if (Object.values(rest).some((v) => v !== undefined)) {
      throw new PlexError("Jellyfin can't show a collection on Home, or hide one from a library.", 400);
    }
    if (!sort) return;
    const set = await this.dto(ratingKey);
    if (set.Type !== "BoxSet") throw new PlexError("Collection not found.", 404);
    if (set.DisplayOrder !== DISPLAY_ORDERS[sort]) await this.save({ ...set, DisplayOrder: DISPLAY_ORDERS[sort] });
  }

  // ---------- Smart collections: Jellyfin has none, so MetaMagic fills ordinary ones ----------

  /** What a filter finds, in its order. */
  private async matches(sectionId: string, query: string): Promise<{ items: MediaItem[]; sort: SmartSort }> {
    const inSection = await this.inSection(sectionId);
    const shows = inSection.includeItemTypes === "Series";
    const f = parseSmartQuery(shows ? "show" : "movie", query);
    if (!f) throw new PlexError("MetaMagic can't read that filter.", 400);

    const [sortBy, sortOrder] = SMART_SORTS[f.sort];
    let found = await this.all({
      ...inSection,
      sortBy,
      sortOrder,
      fields: f.country ? `${FIELDS},ProductionLocations` : FIELDS,
    });
    const only = async (params: Params) => {
      const ids = new Set((await this.all({ ...inSection, ...params, fields: undefined })).map((i) => i.Id));
      found = found.filter((i) => ids.has(i.Id));
    };
    if (f.genre) for (const genreIds of f.allGenres ? f.genre : [f.genre.join(",")]) await only({ genreIds });
    if (f.director) await only({ personIds: f.director.join(","), personTypes: "Director" });
    if (f.actor) await only({ personIds: f.actor.join(","), personTypes: "Actor" });
    if (f.country) found = found.filter((i) => i.ProductionLocations?.some((c) => f.country!.includes(c)));

    // A show has no picture of its own, so its episodes count.
    const episodes = new Map<string, MediaItem[]>();
    if (shows && (f.resolution || f.hdr)) {
      const all = await this.all({
        parentId: sectionId,
        includeItemTypes: "Episode",
        isMissing: false,
        fields: "MediaSources",
      });
      for (const e of all) {
        const show = e.SeriesId ?? "";
        episodes.set(show, [...(episodes.get(show) ?? []), toMediaItem(e)]);
      }
    }
    const since = f.addedDays && (Date.now() - f.addedDays * DAY_MS) / 1000;
    const items = found
      .map((i) => toMediaItem(i, sectionId))
      .filter(
        (i) =>
          (!f.contentRating || f.contentRating.includes(i.contentRating ?? "")) &&
          (!f.yearFrom || (i.year ?? 0) >= f.yearFrom) &&
          (!f.yearTo || (i.year ?? Infinity) <= f.yearTo) &&
          (!f.minRating || (i.audienceRating ?? 0) >= f.minRating) &&
          (!since || (i.addedAt ?? 0) >= since) &&
          (!f.unwatched || !i.viewCount) &&
          (shows ? (episodes.get(i.ratingKey) ?? [undefined]) : [i]).some(
            (file) =>
              (!f.resolution || f.resolution.includes(file?.videoResolution ?? "")) && (!f.hdr || !!file?.hdr),
          ),
      );
    if (f.sort === "random") {
      // A new mix every day. A new one every hour would keep the collection moving all day.
      const today = new Date().toDateString();
      const roll = (i: MediaItem) => createHash("md5").update(today + i.ratingKey).digest("hex");
      items.sort((a, b) => (roll(a) < roll(b) ? -1 : 1));
    }
    return { items: items.slice(0, f.limit), sort: f.sort };
  }

  async filteredItems(
    sectionId: string,
    query: string,
    size: number,
  ): Promise<{ total: number; items: MediaItem[] }> {
    const { items } = await this.matches(sectionId, query);
    return { total: items.length, items: items.slice(0, size) };
  }

  async createSmartCollection(section: LibrarySection, title: string, query: string): Promise<PlexCollection> {
    const { items } = await this.matches(section.id, query);
    const created = await this.newBoxSet(title, items.map((i) => i.ratingKey));
    await this.setSmartQuery(created.ratingKey, section.id, query);
    return { ...created, smart: true, sectionId: section.id };
  }

  /** Keep a filter for a collection and make it hold exactly what that finds. */
  async setSmartQuery(ratingKey: string, sectionId: string, query: string): Promise<void> {
    await this.finishMoves();
    const { items, sort } = await this.matches(sectionId, query);
    const want = items.map((i) => i.ratingKey);
    const now = (await this.collectionChildren(ratingKey)).map((c) => c.ratingKey);
    if (now.length === 0) await this.dto(ratingKey); // throws when it's gone
    saveSmartQuery(ratingKey, sectionId, query);
    const [wanted, present] = [new Set(want), new Set(now)];
    await this.unlink(ratingKey, now.filter((k) => !wanted.has(k)));
    await this.link(ratingKey, want.filter((k) => !present.has(k)));
    // Jellyfin sorts by title itself, so a new one doesn't move all that follow.
    if (sort === "title") await this.setCollectionDisplay(ratingKey, { sort: "alpha" });
    else {
      await this.setCollectionDisplay(ratingKey, { sort: "custom" });
      await this.setCollectionOrder(ratingKey, want);
    }
  }

  async smartQueryOf(ratingKey: string): Promise<{ title: string; sectionId: string; query: string }> {
    const { Name = "" } = await this.dto(ratingKey);
    const smart = listSmartQueries().get(ratingKey);
    if (!smart) throw new PlexError(`“${Name}” isn't a smart collection.`, 400);
    return { title: Name, ...smart };
  }

  // ---------- Details ----------

  async editItem(item: MediaItem, edit: EditItemInput): Promise<boolean> {
    const dto = await this.dto(item.ratingKey);
    const locked = new Set(dto.LockedFields);
    const before = JSON.stringify(dto);
    if (edit.title !== undefined) {
      dto.Name = edit.title;
      locked.add("Name");
    }
    if (edit.titleSort !== undefined) dto.ForcedSortName = edit.titleSort;
    if (edit.summary !== undefined) {
      dto.Overview = edit.summary;
      locked.add("Overview");
    }
    if (edit.addLabels?.length || edit.removeLabels?.length) {
      dto.Tags = changeTags(dto.Tags, edit.addLabels, edit.removeLabels);
      locked.add("Tags");
    }
    if (edit.addGenres?.length || edit.removeGenres?.length) {
      dto.Genres = changeTags(dto.Genres, edit.addGenres, edit.removeGenres);
      locked.add("Genres");
    }
    dto.LockedFields = [...locked];
    if (JSON.stringify(dto) === before) return false;
    await this.save(dto);
    return true;
  }

  // ---------- Artwork ----------

  private async currentImage(ratingKey: string, kind: "poster" | "art"): Promise<ImageInfo | undefined> {
    const images = await this.request<ImageInfo[]>(`/Items/${checked(ratingKey)}/Images`);
    return images.find((i) => i.ImageType === IMAGE_TYPES[kind] && !i.ImageIndex);
  }

  async selectedPoster(ratingKey: string, kind: "poster" | "art" = "poster"): Promise<string | undefined> {
    const image = await this.currentImage(ratingKey, kind);
    return image && fingerprint(image);
  }

  async listArtwork(ratingKey: string, kind: "poster" | "art"): Promise<Artwork[]> {
    const type = IMAGE_TYPES[kind];
    const [current, remote] = await Promise.all([
      this.currentImage(ratingKey, kind),
      this.request<{ Images?: { ProviderName?: string; Url?: string; ThumbnailUrl?: string }[] }>(
        `/Items/${checked(ratingKey)}/RemoteImages`,
        { type, limit: 60 },
      ).catch(() => ({ Images: [] })), // a provider that is down shouldn't hide the poster in use
    ]);
    return [
      ...(current
        ? [
            {
              key: fingerprint(current),
              preview: `/Items/${ratingKey}/Images/${type}?tag=${current.ImageTag ?? ""}`,
              provider: "jellyfin",
              selected: true,
            },
          ]
        : []),
      ...(remote.Images ?? []).flatMap((i) =>
        i.Url ? [{ key: i.Url, preview: i.ThumbnailUrl ?? i.Url, provider: i.ProviderName }] : [],
      ),
    ];
  }

  /** Jellyfin keeps no earlier posters, so the one in use is all there is to pick. */
  async setArtwork(ratingKey: string, kind: "poster" | "art", key: string): Promise<void> {
    const current = await this.currentImage(ratingKey, kind);
    if (!current || fingerprint(current) !== key) {
      throw new PlexError("Jellyfin no longer has that picture. Pick another one.", 404);
    }
  }

  async uploadArtwork(
    ratingKey: string,
    kind: "poster" | "art",
    image: Buffer,
    contentType: string,
  ): Promise<void> {
    const type = IMAGE_TYPES[kind];
    const fit = await fitArtwork(image, contentType);
    await this.request(`/Items/${checked(ratingKey)}/Images/${type}`, {}, {
      body: fit.body.toString("base64"),
      contentType: fit.contentType,
    });
    if (kind === "poster") return;
    // A background joins the end of the list, and apps show the first.
    const images = await this.request<ImageInfo[]>(`/Items/${ratingKey}/Images`);
    const last = Math.max(0, ...images.filter((i) => i.ImageType === type).map((i) => i.ImageIndex ?? 0));
    if (last > 0) {
      await this.request(`/Items/${ratingKey}/Images/${type}/${last}/Index`, { newIndex: 0 }, { method: "POST" });
    }
  }

  /** Nothing to do: a refresh only replaces pictures when somebody asks it to. */
  async lockArtwork(): Promise<void> {}

  imageUrl(imagePath: string, width: number, height: number): string {
    // The browser names this path, so it can only ever be a picture.
    if (!/^\/Items\/[0-9a-f]{32}\/Images\/(Primary|Backdrop)(\/\d+)?(\?tag=\w*)?$/i.test(imagePath)) {
      throw new PlexError("Missing or invalid image path", 400);
    }
    const url = new URL(this.baseUrl + imagePath);
    // At full size it's the file itself. That copy is what "restore" puts back.
    if (width < 1000) {
      url.searchParams.set("fillWidth", String(width));
      url.searchParams.set("fillHeight", String(height));
    }
    return url.toString();
  }
}

/** Tells pictures apart by the file. Jellyfin's own tag also changes when the file is only moved or copied. */
const fingerprint = (i: ImageInfo) => `${i.Size ?? 0}-${i.Width ?? 0}x${i.Height ?? 0}`;

function changeTags(current: string[] = [], add: string[] = [], remove: string[] = []): string[] {
  const gone = new Set(remove.map((t) => t.toLowerCase()));
  const kept = current.filter((t) => !gone.has(t.toLowerCase()));
  const has = new Set(kept.map((t) => t.toLowerCase()));
  return [...kept, ...add.filter((t) => !has.has(t.toLowerCase()))];
}

function byField(field: string, descending: boolean) {
  const value = (i: MediaItem) =>
    field === "year" ? (i.year ?? 0) : field === "audienceRating" ? (i.audienceRating ?? 0) : 0;
  const title = (i: MediaItem) => i.titleSort ?? i.title;
  return (a: MediaItem, b: MediaItem) =>
    (value(a) - value(b) || title(a).localeCompare(title(b))) * (descending ? -1 : 1);
}

function imagePath(i: JellyfinItem, type: "Primary" | "Backdrop"): string | undefined {
  const tag = type === "Primary" ? i.ImageTags?.Primary : i.BackdropImageTags?.[0];
  return tag && `/Items/${i.Id}/Images/${type}?tag=${tag}`;
}

/** Plex's names, which the badges know: "4k", "1080", "720". Films are often cropped, so either side counts. */
function resolution({ Width = 0, Height = 0 }: MediaStream): string | undefined {
  if (!Width && !Height) return undefined;
  if (Width >= 3200 || Height >= 2000) return "4k";
  if (Width >= 1800 || Height >= 1000) return "1080";
  if (Width >= 1200 || Height >= 700) return "720";
  return Height >= 560 ? "576" : Height >= 460 ? "480" : "sd";
}

function hdr(range = ""): MediaItem["hdr"] {
  if (range.startsWith("DOVI") && range !== "DOVIInvalid") return "dv";
  return ({ HDR10Plus: "hdr10plus", HDR10: "hdr", HLG: "hlg" } as const)[range];
}

function audio(s: MediaStream | undefined): Partial<MediaItem> {
  if (!s) return {};
  const profile = s.Profile?.toUpperCase() ?? "";
  const dts = s.Codec === "dts";
  return {
    audioCodec: dts ? "dca" : s.Codec?.startsWith("pcm") ? "pcm" : s.Codec,
    audioProfile: !dts ? undefined : profile.includes("MA") ? "ma" : profile.includes("HRA") ? "hra" : undefined,
    audioChannels: s.Channels,
    audioFormat: ({ DolbyAtmos: "atmos", DTSX: "dtsx" } as const)[s.AudioSpatialFormat ?? ""],
  };
}

function toMediaItem(i: JellyfinItem, sectionId?: string): MediaItem {
  const source = i.MediaSources?.[0];
  const streams = source?.MediaStreams ?? [];
  const video = streams.find((s) => s.Type === "Video");
  const sounds = streams.filter((s) => s.Type === "Audio");
  const sound = sounds.find((s) => s.Index === source?.DefaultAudioStreamIndex) ?? sounds[0];
  // Out of ten, like Plex. shortcut: Jellyfin doesn't say whose score the first is; TMDb's unless a plugin changed it.
  const audienceRating = i.CommunityRating || undefined;
  const rating = i.CriticRating ? i.CriticRating / 10 : undefined;
  const audienceRatingImage = audienceRating && "themoviedb://image.rating";
  const ratingImage = rating && `rottentomatoes://image.rating.${rating >= 6 ? "ripe" : "rotten"}`;
  return {
    ratingKey: i.Id,
    title: i.Name ?? "",
    titleSort: i.SortName,
    type: TYPES[i.Type ?? ""] ?? (i.Type ?? "").toLowerCase(),
    librarySectionId: sectionId,
    tmdbId: i.ProviderIds?.Tmdb,
    tvdbId: i.ProviderIds?.Tvdb,
    year: i.ProductionYear,
    thumb: imagePath(i, "Primary"),
    art: imagePath(i, "Backdrop"),
    summary: i.Overview,
    rating,
    ratingImage: ratingImage || undefined,
    audienceRating,
    audienceRatingImage: audienceRatingImage || undefined,
    ratings: [
      ...(audienceRating && audienceRatingImage ? [{ image: audienceRatingImage, value: audienceRating }] : []),
      ...(rating && ratingImage ? [{ image: ratingImage, value: rating }] : []),
    ],
    contentRating: i.OfficialRating,
    studio: i.Studios?.[0]?.Name,
    duration: i.RunTimeTicks ? Math.round(i.RunTimeTicks / 10_000) : undefined,
    addedAt: i.DateCreated ? Math.floor(Date.parse(i.DateCreated) / 1000) : undefined,
    viewCount: i.UserData?.Played ? i.UserData.PlayCount || 1 : undefined,
    index: i.IndexNumber,
    leafCount: i.Type === "Series" ? i.RecursiveItemCount : i.ChildCount,
    parentRatingKey: i.Type === "Season" ? i.SeriesId : i.SeasonId,
    videoResolution: video && resolution(video),
    hdr: hdr(video?.VideoRangeType),
    mediaId: source?.Size,
    genres: i.Genres,
    labels: i.Tags,
    ...audio(sound),
  };
}
