import type {
  CollectionDisplay,
  EditItemInput,
  FilterOption,
  LibraryQuery,
  LibrarySection,
  MediaItem,
  PagedResult,
  PlexCollection,
  PlexServerInfo,
  ServerKind,
  SmartTag,
} from "@metamagic/shared";
import { CURRENT_VERSION } from "@metamagic/shared/changelog";
import { mapLimit } from "./map-limit.js";
import type { Artwork, MediaServer } from "./media-server.js";
import { fitArtwork, PlexError } from "./plex.js";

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

const JELLYFIN_ID = /^[0-9a-f]{32}$/i;
/**
 * Ids go into addresses. One saved while connected to Plex isn't "gone" (a 404),
 * or its backups would be thrown away: they're needed after switching back.
 */
function checked(id: string): string {
  if (!JELLYFIN_ID.test(id)) throw new PlexError("That was saved from Plex, not from this Jellyfin server.", 400);
  return id;
}

function notYet(): never {
  throw new PlexError("MetaMagic can't change collections on Jellyfin yet.", 400);
}

/**
 * Jellyfin as a MediaServer. It never sends a DELETE: Jellyfin's removes the
 * files from disk too.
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
    init: { body: string; contentType: string } | { method: "POST" } | undefined = undefined,
  ): Promise<T> {
    const url = new URL(this.baseUrl + pathname);
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined) url.searchParams.set(k, String(v));
    }
    let res: Response;
    try {
      res = await fetch(url, {
        method: init ? "POST" : "GET",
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

  async allItems(sectionId: string): Promise<MediaItem[]> {
    const page = (offset: number) => this.sectionItems(sectionId, { offset, limit: PAGE });
    const first = await page(0);
    const offsets: number[] = [];
    for (let o = PAGE; o < first.totalSize; o += PAGE) offsets.push(o);
    const rest = await mapLimit(offsets, 4, page);
    return [first, ...rest].flatMap((p) => p.items);
  }

  async filterChoices(section: LibrarySection, field: SmartTag): Promise<FilterOption[]> {
    if (field !== "genre") return notYet();
    const data = await this.request<JellyfinPage>("/Genres", {
      parentId: checked(section.id),
      // Otherwise a show's episodes bring theirs along, which match no show.
      includeItemTypes: section.type === "movie" ? "Movie" : "Series",
      userId: await this.userId(),
      sortBy: "SortName",
    });
    return (data.Items ?? []).map((g) => ({ id: g.Id, title: g.Name ?? "" }));
  }

  async item(ratingKey: string): Promise<MediaItem> {
    return toMediaItem(await this.dto(ratingKey));
  }

  async items(ratingKeys: string[]): Promise<MediaItem[]> {
    const known = ratingKeys.filter((k) => JELLYFIN_ID.test(k));
    const chunks: string[][] = [];
    for (let i = 0; i < known.length; i += 100) chunks.push(known.slice(i, i + 100));
    const pages = await mapLimit(chunks, 4, (keys) => this.list({ ids: keys.join(",") }));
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

  // ---------- Collections: read only for now ----------

  /** Jellyfin's collections belong to the whole server, not to a library. */
  async collections(_sectionId?: string): Promise<PlexCollection[]> {
    const { items } = await this.list({ includeItemTypes: "BoxSet", sortBy: "SortName" });
    return items.map((c) => ({
      ratingKey: c.Id,
      title: c.Name ?? "",
      summary: c.Overview,
      thumb: imagePath(c, "Primary"),
      childCount: c.ChildCount ?? 0,
    }));
  }

  async collectionChildren(ratingKey: string): Promise<MediaItem[]> {
    const { items } = await this.list({ parentId: checked(ratingKey), recursive: false });
    return items.map((i) => toMediaItem(i));
  }

  filteredItems = async (): Promise<{ total: number; items: MediaItem[] }> => notYet();
  createSmartCollection = async (): Promise<PlexCollection> => notYet();
  setSmartQuery = async (): Promise<void> => notYet();
  smartQueryOf = async (): Promise<{ title: string; sectionId: string; query: string }> => notYet();
  createCollection = async (): Promise<PlexCollection> => notYet();
  addToCollection = async (): Promise<void> => notYet();
  removeFromCollection = async (): Promise<void> => notYet();
  deleteCollection = async (): Promise<void> => notYet();
  moveCollectionItem = async (): Promise<void> => notYet();
  setCollectionOrder = async (): Promise<void> => notYet();
  collectionDisplay = async (): Promise<CollectionDisplay> => notYet();
  setCollectionDisplay = async (): Promise<void> => notYet();

  // ---------- Details ----------

  async editItem(item: MediaItem, edit: EditItemInput): Promise<boolean> {
    const { People: _people, ...dto } = await this.dto(item.ratingKey);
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
    // Everything goes back, not just the change: Jellyfin empties the fields it isn't sent.
    // Except the cast, which it leaves alone when missing and would strip of its ids.
    await this.request(`/Items/${dto.Id}`, {}, { body: JSON.stringify(dto), contentType: "application/json" });
    return true;
  }

  // ---------- Artwork ----------

  private async currentImage(ratingKey: string, kind: "poster" | "art"): Promise<ImageInfo | undefined> {
    const images = await this.request<ImageInfo[]>(`/Items/${checked(ratingKey)}/Images`);
    return images.find((i) => i.ImageType === IMAGE_TYPES[kind] && !i.ImageIndex);
  }

  async selectedPoster(ratingKey: string): Promise<string | undefined> {
    const image = await this.currentImage(ratingKey, "poster");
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
