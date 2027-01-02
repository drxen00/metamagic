import { z } from "zod";

/**
 * An optional http(s) URL; "" clears the setting. Anything else (a typo, a
 * file:// or javascript: URL) is rejected before the server ever calls it.
 */
const optionalHttpUrl = z
  .string()
  .trim()
  .refine(
    (v) => v === "" || (/^https?:\/\//i.test(v) && URL.canParse(v)),
    "Must be an http:// or https:// URL",
  )
  .optional();

// ---------- Media server connection ----------

export const SERVER_KINDS = ["plex", "jellyfin"] as const;
export type ServerKind = (typeof SERVER_KINDS)[number];

export const plexConnectionInputSchema = z.object({
  kind: z.enum(SERVER_KINDS).default("plex"),
  url: z
    .string()
    .url("Must be a valid URL, e.g. http://192.168.1.10:32400")
    .regex(/^https?:\/\//i, "Must start with http:// or https://")
    .transform((u) => u.replace(/\/+$/, "")),
  token: z.string().trim().min(1, "Token or API key is required"),
});
export type PlexConnectionInput = z.infer<typeof plexConnectionInputSchema>;

export interface PlexServerInfo {
  kind: ServerKind;
  name: string;
  machineIdentifier: string;
  version: string;
}

export interface ConnectedServer extends PlexServerInfo {
  url: string;
}

/** The server a request is for (the one picked in the web app), and all that are connected. */
export interface ConnectionStatus {
  connected: boolean;
  server?: ConnectedServer;
  servers: ConnectedServer[];
}

/** Request header that says which server it's for. Without it: the first one connected. */
export const SERVER_HEADER = "x-metamagic-server";

// ---------- Library ----------

export type LibraryType = "movie" | "show" | "artist" | "photo";

export interface LibrarySection {
  id: string;
  title: string;
  type: LibraryType;
  count?: number;
}

export interface PlexRating {
  /** Whose score it is, and for Rotten Tomatoes how good: "rottentomatoes://image.rating.ripe". */
  image: string;
  value: number;
}

export interface MediaItem {
  ratingKey: string;
  title: string;
  type: string;
  year?: number;
  thumb?: string;
  art?: string;
  summary?: string;
  rating?: number;
  audienceRating?: number;
  contentRating?: string;
  duration?: number;
  addedAt?: number;
  viewCount?: number;
  /** Season or episode number for children of a show/season */
  index?: number;
  /** Seasons/shows: how many episodes Plex has. */
  leafCount?: number;
  parentRatingKey?: string;
  /** The poster was picked (in MetaMagic, Plex or elsewhere). Per-item metadata only. */
  thumbLocked?: boolean;
  videoResolution?: string;
  audioCodec?: string;
  audioChannels?: number;
  /** Only populated by the per-item metadata call, not section listings */
  hdr?: "dv" | "hdr10plus" | "hdr" | "hlg";
  /** Like Plex's "ma" for DTS-HD Master Audio. */
  audioProfile?: string;
  /** Object audio inside the codec. Per-item metadata only, like hdr. */
  audioFormat?: "atmos" | "dtsx";
  /** Every score Plex has. Per-item metadata only, like hdr. */
  ratings?: PlexRating[];
  /** Where `rating` and `audienceRating` come from, like "imdb://image.rating". */
  ratingImage?: string;
  audienceRatingImage?: string;
  edition?: string;
  /** Movies: the studio. Shows: the network. */
  studio?: string;
  /** Plex's id for the file, so a replaced file can be told apart. */
  mediaId?: number;
  genres?: string[];
  collections?: { tag: string; id?: string }[];
  labels?: string[];
  titleSort?: string;
  librarySectionId?: string;
  tmdbId?: string;
  tvdbId?: string;
}

export interface PagedResult<T> {
  items: T[];
  totalSize: number;
  offset: number;
}

export interface FilterOption {
  id: string;
  title: string;
}

export const libraryQuerySchema = z.object({
  offset: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(200).default(60),
  search: z.string().optional(),
  sort: z.string().optional(),
  genre: z.string().optional(),
  year: z.coerce.number().int().optional(),
  // stringbool, not coerce.boolean: coercion turns the string "false" into true.
  unwatched: z.stringbool().optional(),
  /** Only items added to Plex within this many days (e.g. 30 for "New"). */
  addedWithinDays: z.coerce.number().int().min(1).max(3650).optional(),
  /** Drop collections from the listing (they have no quality attributes). */
  excludeCollections: z.stringbool().optional(),
});
export type LibraryQuery = z.infer<typeof libraryQuerySchema>;

// ---------- Collections ----------

export interface PlexCollection {
  ratingKey: string;
  title: string;
  summary?: string;
  thumb?: string;
  childCount: number;
  sectionId?: string;
  sectionTitle?: string;
  /** Plex fills it by itself from filters, so nothing can be added or removed. */
  smart?: boolean;
}

export const createCollectionSchema = z.object({
  sectionId: z.string().min(1),
  title: z.string().min(1, "Collection name is required"),
  itemRatingKeys: z.array(z.string()).min(1, "Select at least one item"),
});
export type CreateCollectionInput = z.infer<typeof createCollectionSchema>;

/** Creating one of the collections the library scan found. */
export const createScannedSchema = createCollectionSchema.extend({
  kind: z.enum(["franchise", "actor", "studio"]),
});

// ---------- Smart collections ----------

/** Filters that pick from what a library has, like its genres. */
export const SMART_TAGS = [
  "genre",
  "contentRating",
  "resolution",
  "country",
  "director",
  "actor",
] as const;
export type SmartTag = (typeof SMART_TAGS)[number];

export const SMART_SORTS = ["title", "added", "released", "rating", "random"] as const;
export type SmartSort = (typeof SMART_SORTS)[number];

/** Plex's ids for the chosen ones. It joins them with commas, so none can have one. */
const choiceIds = z.array(z.string().max(100).regex(/^[^,]+$/)).max(50).optional();

/** What a smart collection holds. Everything given has to match. */
export const smartFilterSchema = z.object({
  genre: choiceIds,
  /** Every genre has to match, not just one of them. */
  allGenres: z.boolean().optional(),
  contentRating: choiceIds,
  resolution: choiceIds,
  country: choiceIds,
  director: choiceIds,
  actor: choiceIds,
  yearFrom: z.number().int().min(1870).max(2100).optional(),
  yearTo: z.number().int().min(1870).max(2100).optional(),
  /** Audience rating, 0 to 10 */
  minRating: z.number().min(0.1).max(10).optional(),
  addedDays: z.number().int().min(1).max(3650).optional(),
  unwatched: z.boolean().optional(),
  hdr: z.boolean().optional(),
  sort: z.enum(SMART_SORTS).default("title"),
  limit: z.number().int().min(1).max(5000).optional(),
});
export type SmartFilter = z.infer<typeof smartFilterSchema>;

export const createSmartCollectionSchema = z.object({
  sectionId: z.string().min(1),
  title: z.string().trim().min(1).max(200),
  filter: smartFilterSchema,
});

export interface SmartPreview {
  total: number;
  items: MediaItem[];
}

export interface SmartCollection {
  /** null when it was made in Plex with rules a SmartFilter can't hold */
  filter: SmartFilter | null;
  /** What the people and countries in it are called, by "tag/id" */
  names: Record<string, string>;
}

export const collectionItemsSchema = z.object({
  itemRatingKeys: z.array(z.string()).min(1),
});
export type CollectionItemsInput = z.infer<typeof collectionItemsSchema>;

// ---------- Dashboard ----------

export interface DashboardData {
  connected: boolean;
  server?: PlexServerInfo;
  sections: LibrarySection[];
  collectionCount: number;
  /** Items whose poster MetaMagic has set. */
  curatedCount?: number;
  rules?: { enabled: number; total: number };
  /** Newest first: the status of the most recent automation runs. */
  recentRuns?: { status: RunStatus; startedAt: number }[];
  /** Titles added to Plex per week, oldest first, the last entry is this week. */
  addedByWeek?: number[];
}

// ---------- Auth ----------

export const credentialsSchema = z.object({
  username: z.string().min(1, "Username is required").max(64),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(256, "Password must be at most 256 characters"),
});
export type CredentialsInput = z.infer<typeof credentialsSchema>;

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(256, "Password must be at most 256 characters"),
});
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export interface AuthStatus {
  setupRequired: boolean;
  authenticated: boolean;
  username?: string;
}

// ---------- Metadata editing ----------

export const editItemSchema = z.object({
  title: z.string().min(1).optional(),
  titleSort: z.string().optional(),
  summary: z.string().optional(),
  addLabels: z.array(z.string().min(1)).optional(),
  removeLabels: z.array(z.string().min(1)).optional(),
  addGenres: z.array(z.string().min(1)).optional(),
  removeGenres: z.array(z.string().min(1)).optional(),
});
export type EditItemInput = z.infer<typeof editItemSchema>;

// ---------- Artwork ----------

export type ArtworkKind = "poster" | "art";

export interface ArtworkOption {
  /** Value to POST back to apply this artwork (plex poster ratingKey or remote URL) */
  applyUrl: string;
  /** Browser-loadable preview URL */
  previewUrl: string;
  provider: string;
  selected?: boolean;
  /** Page to credit; POST it back with applyUrl */
  sourceUrl?: string;
}

export const applyArtworkSchema = z.object({
  kind: z.enum(["poster", "art"]),
  url: z.string().min(1),
  /** Optional page URL recorded as the artwork's provenance */
  sourceUrl: z.string().url().regex(/^https?:\/\//i, "Must be an http:// or https:// link").optional(),
});
export type ApplyArtworkInput = z.infer<typeof applyArtworkSchema>;

// ---------- Collections editing ----------

export const editCollectionSchema = z.object({
  title: z.string().min(1).optional(),
  summary: z.string().optional(),
});
export type EditCollectionInput = z.infer<typeof editCollectionSchema>;

export const COLLECTION_SORTS = ["release", "alpha", "custom"] as const;
export const COLLECTION_MODES = ["default", "hide", "hideItems", "showItems"] as const;

/** Where a collection shows up in Plex and how it's ordered. */
export interface CollectionDisplay {
  /** A row on the library's Recommended tab. */
  recommended: boolean;
  /** A row on the owner's Home screen. */
  home: boolean;
  /** A row on the Home screens of people the server is shared with. */
  shared: boolean;
  sort: (typeof COLLECTION_SORTS)[number];
  /** Plex's "collection mode": whether the collection and/or its items show in the library. */
  mode: (typeof COLLECTION_MODES)[number];
}

export const collectionDisplaySchema = z
  .object({
    recommended: z.boolean(),
    home: z.boolean(),
    shared: z.boolean(),
    sort: z.enum(COLLECTION_SORTS),
    mode: z.enum(COLLECTION_MODES),
  })
  .partial();

// ---------- Integrations ----------

export interface IntegrationsStatus {
  tmdbConfigured: boolean;
  mdblistConfigured: boolean;
  /** TMDb poster languages (ISO 639-1), most preferred first. Default ["en"]. */
  posterLanguages: string[];
  /** Also offer textless TMDb posters. Default true. */
  posterIncludeTextless: boolean;
}

export const integrationsSchema = z.object({
  tmdbApiKey: z.string().optional(),
  mdblistApiKey: z.string().trim().optional(),
  posterLanguages: z
    .array(
      z
        .string()
        .trim()
        .toLowerCase()
        .regex(/^[a-z]{2}$/, "Use two-letter language codes, e.g. fr, en"),
    )
    .min(1, "Keep at least one poster language")
    .max(10)
    .optional(),
  posterIncludeTextless: z.boolean().optional(),
});
export type IntegrationsInput = z.infer<typeof integrationsSchema>;

// ---------- MediUX import ----------

/** The kinds of artwork a set can hold. "title" is a movie's or show's own poster. */
export const MEDIUX_KINDS = ["collection", "title", "season", "background", "card"] as const;
export type MediuxKind = (typeof MEDIUX_KINDS)[number];

export const mediuxImportSchema = z.object({
  yaml: z.string().min(1, "Paste the YAML from a MediUX set page"),
  /** Use only these kinds of artwork from the set. Everything when unset. */
  parts: z.array(z.enum(MEDIUX_KINDS)).min(1).optional(),
  /**
   * When the YAML is applied from a collection's or show's poster picker, the
   * target it's scoped to. Lets MetaMagic remember the set for auto-sync so new
   * franchise movies / seasons get re-styled automatically.
   */
  scopeRatingKey: z.string().optional(),
  scopeType: z.enum(["collection", "show", "season", "movie"]).optional(),
  /**
   * Shows/seasons only: which tracked set this is. "main" (default) is the show
   * & season posters set; "episodes" is a separate set used only for episode
   * title cards — both are remembered and re-applied by auto-sync.
   */
  slot: z.enum(["main", "episodes"]).optional(),
});
export type MediuxImportInput = z.infer<typeof mediuxImportSchema>;

export interface MediuxSetImage {
  id: string;
  kind: MediuxKind;
  /** What it's for: "Season 1", "S1 E3" or a title */
  label: string;
}

/** A set on MediUX, ready to apply from the poster picker. */
export interface MediuxSetOption {
  id: number;
  title: string;
  /** MediUX username — shown wherever the artwork is. */
  creator: string;
  /** Two-letter code, or "xx" for textless. */
  language: string;
  url: string;
  /** Up to four image ids: posters, or title cards when the set has no posters. */
  previews: string[];
  posterCount: number;
  cardCount: number;
  /** Everything in the set */
  images: MediuxSetImage[];
  /** The set as YAML, for /api/mediux/preview and /api/mediux/apply. */
  yaml: string;
}

export interface MediuxSetPage {
  sets: MediuxSetOption[];
  /** Pass as ?offset= for the next page; absent on the last one. */
  nextOffset?: number;
}

export interface MediuxMatch {
  /** TMDb id for movies, TVDb id for shows, "movie-1"/"show-1" from a picked set, or collection name */
  id: string;
  kind: "item" | "collection";
  title?: string;
  ratingKey?: string;
  thumb?: string;
  hasPoster: boolean;
  hasBackground: boolean;
  /** Season posters present in the set */
  seasonCount: number;
  /** Episode title cards present in the set */
  episodeCount: number;
  /** Only present in apply results */
  applied?: boolean;
  appliedSeasons?: number;
  appliedEpisodes?: number;
  error?: string;
}

// ---------- Artwork provenance ----------

export interface ArtworkSource {
  source: "tpdb" | "mediux" | "tmdb" | "plex" | "upload" | "url" | string;
  /** Human-readable origin, e.g. "ThePosterDB" or "MediUX set 7028" */
  label: string;
  /** Page to revisit the origin, when known */
  url?: string;
  appliedAt: number;
}

export interface ArtworkProvenance {
  poster?: ArtworkSource;
  art?: ArtworkSource;
}

/** An episode and whether it has its own title card or still Plex's image. */
export interface EpisodeCard extends MediaItem {
  hasCard: boolean;
  /** Where the card came from, when MetaMagic applied it */
  source?: ArtworkSource;
}

// ---------- External artwork links ----------

export interface ArtworkLinks {
  /** ThePosterDB search for the (cleaned) title */
  tpdbUrl: string;
  /** Direct MediUX page for this exact item, when resolvable */
  mediuxUrl?: string;
}

// ---------- Background jobs ----------

export interface JobStatus<T = unknown> {
  id: string;
  kind: string;
  status: "running" | "done" | "error";
  /** Human-readable line for what's happening right now */
  current?: string;
  /** Results accumulated so far (full list once status is done) */
  results: T[];
  /** Rolling per-step transcript ("✓ Family Guy s03e12 card", …) */
  log: string[];
  error?: string;
}

// ---------- Missing from collection ----------

export interface MissingCollectionItem {
  tmdbId: string;
  title: string;
  year?: number;
  /** Absolute TMDb poster URL, when available */
  posterUrl?: string;
  /** Set when the movie is in the library (but not in the collection) — enables one-click add */
  ratingKey?: string;
  /** Not yet released (or unannounced date) per TMDb */
  unreleased?: boolean;
}

export interface TmdbCollectionOption {
  id: number;
  name: string;
  posterUrl?: string;
}

export const linkCollectionSchema = z.object({
  tmdbCollectionId: z.number().int().positive(),
  tmdbCollectionName: z.string().min(1),
});
export type LinkCollectionInput = z.infer<typeof linkCollectionSchema>;

export interface CollectionCompleteness {
  /** TMDb collection the Plex collection was matched to */
  tmdbCollectionId?: number;
  tmdbCollectionName?: string;
  tmdbCollectionUrl?: string;
  /** How the match was made: pinned by the user, inferred from the collection's
   *  movies, guessed from the title, or not matched at all */
  matchSource?: "manual" | "contents" | "title" | "none";
  /** Titles in the TMDb collection that aren't in this Plex collection */
  missing: MissingCollectionItem[];
  /** Of which: already in the library, just not added to the collection */
  inLibraryNotInCollection: MissingCollectionItem[];
}

export interface TpdbSetResult {
  title: string;
  status: "applied" | "no-match" | "failed";
  error?: string;
}

export const tpdbSetSchema = z.object({
  url: z.string().url().refine((u) => /theposterdb\.com\/set\/\d+/i.test(u), {
    message: "Paste a ThePosterDB set link (theposterdb.com/set/…)",
  }),
});
export type TpdbSetInput = z.infer<typeof tpdbSetSchema>;

// ---------- Rules & automations ----------

export const ruleSourceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("tmdb-collection"),
    tmdbCollectionId: z.number().int().positive(),
    tmdbCollectionName: z.string().min(1),
  }),
  z.object({
    kind: z.literal("tmdb-keyword"),
    keywordId: z.number().int().positive(),
    keywordName: z.string().min(1),
  }),
  z.object({
    kind: z.literal("list"),
    /** Where the list is read from, e.g. "tmdb/8136" or "mdblist/user/slug". */
    listId: z
      .string()
      .regex(/^(tmdb|mdblist(-id|-external|-official)?)(\/[^/?#\s]*\w[^/?#\s]*){1,2}$/, "Pick a list"),
    listName: z.string().min(1),
  }),
]);
export type RuleSource = z.infer<typeof ruleSourceSchema>;

/** A list a collection can follow, as the picker shows it. */
export interface ListOption {
  id: string;
  name: string;
  /** Who made it or which site it's from. */
  by?: string;
  items?: number;
  /** Set when it holds only movies or only shows. */
  type?: LibraryType;
}

export const ruleScheduleSchema = z.enum(["manual", "hourly", "daily", "weekly"]);
export type RuleSchedule = z.infer<typeof ruleScheduleSchema>;

export const ruleInputSchema = z.object({
  name: z.string().min(1, "Give the rule a name"),
  enabled: z.boolean().default(true),
  requireApproval: z.boolean().default(false),
  sectionId: z.string().min(1),
  source: ruleSourceSchema,
  collectionTitle: z.string().min(1, "Collection name is required"),
  collectionRatingKey: z.string().optional(),
  addMatching: z.boolean().default(true),
  removeStrays: z.boolean().default(false),
  /** Sort the collection in the source's order. */
  keepOrder: z.boolean().default(false),
  mediuxYaml: z.string().optional(),
  schedule: ruleScheduleSchema.default("daily"),
});
export type RuleInput = z.infer<typeof ruleInputSchema>;

export interface Rule extends Omit<RuleInput, "enabled" | "requireApproval" | "addMatching" | "removeStrays" | "keepOrder" | "schedule"> {
  id: number;
  enabled: boolean;
  requireApproval: boolean;
  addMatching: boolean;
  removeStrays: boolean;
  keepOrder: boolean;
  schedule: RuleSchedule;
  lastRunAt?: number;
  lastResult?: string;
}

export interface RuleChange {
  ratingKey: string;
  title: string;
  year?: number;
  thumb?: string;
}

export interface RuleDiff {
  toAdd: RuleChange[];
  toRemove: RuleChange[];
  /** Rating keys in the order the collection should have. */
  order?: string[];
}

export interface RuleEvaluation {
  ruleId: number;
  ruleName: string;
  collectionTitle: string;
  /** In the library + matched by the source, not yet in the collection */
  toAdd: RuleChange[];
  /** In the collection but not matched by the source (only when removeStrays) */
  toRemove: RuleChange[];
  /** Matched by source but not in the library at all */
  missingFromLibrary: { tmdbId: string; title: string; year?: number; posterUrl?: string }[];
  applied: boolean;
}

export type RunStatus = "applied" | "pending" | "no-changes" | "error" | "dismissed";

export interface RuleRun {
  id: number;
  ruleId: number;
  ruleName: string;
  startedAt: number;
  status: RunStatus;
  trigger: "manual" | "schedule";
  addedCount: number;
  removedCount: number;
  error?: string;
  log: string[];
  /** Present while status is "pending" — the diff awaiting approval */
  pending?: RuleDiff;
}

export interface AutomationSettings {
  paused: boolean;
}

// ---------- Predefined automations ----------

/** Auto-create Plex collections from TMDb franchises you own films from. */
export interface FranchiseAutoCreate {
  enabled: boolean;
  /** Only create when at least this many of the franchise's films are owned. */
  minMovies: number;
}

/** Auto-add newly-owned franchise films to the collections you already have. */
export interface AutoAddExisting {
  enabled: boolean;
  /** Collections (by ratingKey) to leave untouched. */
  excludeRatingKeys: string[];
}

/** One studio → collection mapping. */
export interface StudioCollection {
  /** TMDb production company id. */
  companyId: number;
  /** Studio name; also the collection title. */
  name: string;
  /** Only create/keep when at least this many of the studio's films are owned. */
  minMovies: number;
}

/** Auto-create/maintain collections of movies by studio (TMDb company). */
export interface StudioAutomation {
  enabled: boolean;
  studios: StudioCollection[];
}

/** One actor → collection mapping. */
export interface ActorCollection {
  /** TMDb person id. */
  personId: number;
  /** Actor name; also the collection title. */
  name: string;
  /** Only create/keep when at least this many qualifying films are owned. */
  minMovies: number;
  /**
   * Billing cutoff that counts as a "main character" role: the actor must be
   * among the top N billed (1 = headliner, 3 = lead roles). 0 = any role.
   */
  maxBilling: number;
  /** TMDb profile image path, used as the collection poster when created. */
  profilePath?: string;
}

/** Auto-create/maintain collections of an actor's (lead-role) movies. */
export interface ActorAutomation {
  enabled: boolean;
  actors: ActorCollection[];
}

export const CHART_IDS = [
  "trending-movie",
  "popular-movie",
  "top_rated-movie",
  "trending-tv",
  "popular-tv",
  "top_rated-tv",
] as const;
export type ChartId = (typeof CHART_IDS)[number];

/** Collections of owned titles that are trending / popular / top rated on TMDb. */
export interface ChartAutomation {
  enabled: boolean;
  charts: ChartId[];
  /** Show newly created chart collections as rows on Home. */
  showOnHome: boolean;
}

export const chartAutomationSchema = z.object({
  enabled: z.boolean(),
  charts: z.array(z.enum(CHART_IDS)).max(CHART_IDS.length),
  showOnHome: z.boolean(),
});

export const SEASON_IDS = ["valentines", "halloween", "thanksgiving", "christmas"] as const;
export type SeasonId = (typeof SEASON_IDS)[number];

/** Holiday collections that appear on Home only during their dates. */
export interface SeasonalAutomation {
  enabled: boolean;
  seasons: SeasonId[];
}

export const seasonalAutomationSchema = z.object({
  enabled: z.boolean(),
  seasons: z.array(z.enum(SEASON_IDS)).max(SEASON_IDS.length),
});

export interface AutomationPresets {
  franchise: FranchiseAutoCreate;
  autoAdd: AutoAddExisting;
  studio: StudioAutomation;
  actor: ActorAutomation;
  charts: ChartAutomation;
  seasonal: SeasonalAutomation;
  /** When the preset automations last ran (they're gated to once a day). */
  lastRunAt?: number;
}

/** The most each of these automations can hold. */
export const MAX_STUDIOS = 50;
export const MAX_ACTORS = 100;

export const studioAutomationSchema = z.object({
  enabled: z.boolean(),
  studios: z
    .array(
      z.object({
        companyId: z.number().int().positive(),
        name: z.string().min(1),
        minMovies: z.number().int().min(1).max(50),
      }),
    )
    .max(MAX_STUDIOS),
});
export type StudioAutomationInput = z.infer<typeof studioAutomationSchema>;

export const actorAutomationSchema = z.object({
  enabled: z.boolean(),
  actors: z
    .array(
      z.object({
        personId: z.number().int().positive(),
        name: z.string().min(1),
        minMovies: z.number().int().min(1).max(50),
        maxBilling: z.number().int().min(0).max(20),
        profilePath: z.string().optional(),
      }),
    )
    .max(MAX_ACTORS),
});
export type ActorAutomationInput = z.infer<typeof actorAutomationSchema>;

export const franchiseAutoCreateSchema = z.object({
  enabled: z.boolean(),
  minMovies: z.number().int().min(1).max(20),
});
export type FranchiseAutoCreateInput = z.infer<typeof franchiseAutoCreateSchema>;

export const autoAddExistingSchema = z.object({
  enabled: z.boolean(),
  excludeRatingKeys: z.array(z.string()),
});
export type AutoAddExistingInput = z.infer<typeof autoAddExistingSchema>;

export const automationSettingsSchema = z.object({
  paused: z.boolean(),
});
export type AutomationSettingsInput = z.infer<typeof automationSettingsSchema>;

// ---------- Discord notifications ----------

/** Which categories of change should ping Discord. */
export interface DiscordEvents {
  /** Scheduled/manual rule runs that changed something. */
  rules: boolean;
  /** MediUX auto-sync runs (and what triggered them). */
  mediuxSync: boolean;
  /** Manual MediUX set applies. */
  mediuxApply: boolean;
  /** Overlay apply / restore. */
  overlays: boolean;
  /** Collections created, updated, or deleted. */
  collections: boolean;
  /** Poster/background/metadata changes. */
  artwork: boolean;
  /** Radarr/Sonarr download requests. */
  downloads: boolean;
}

export interface DiscordSettings {
  configured: boolean;
  events: DiscordEvents;
  /** Which servers' news to send. */
  servers: Record<ServerKind, boolean>;
}

export const discordEventsSchema = z.object({
  rules: z.boolean(),
  mediuxSync: z.boolean(),
  mediuxApply: z.boolean(),
  overlays: z.boolean(),
  collections: z.boolean(),
  artwork: z.boolean(),
  downloads: z.boolean(),
});

export const discordSettingsInputSchema = z.object({
  webhookUrl: optionalHttpUrl,
  servers: z.object({ plex: z.boolean(), jellyfin: z.boolean() }).partial().optional(),
  events: discordEventsSchema.partial().optional(),
});
export type DiscordSettingsInput = z.infer<typeof discordSettingsInputSchema>;

// ---------- Radarr / Sonarr ----------

export interface ArrIntegration {
  configured: boolean;
  url?: string;
  rootFolder?: string;
  qualityProfileId?: number;
}

export interface ArrSettings {
  radarr: ArrIntegration;
  sonarr: ArrIntegration;
  /** Auto-request missing collection movies from Radarr (behind an ack). */
  autoRequest: { enabled: boolean; acknowledged: boolean };
}

export const arrAutoRequestSchema = z.object({
  enabled: z.boolean(),
  acknowledged: z.boolean().optional(),
});
export type ArrAutoRequestInput = z.infer<typeof arrAutoRequestSchema>;

export interface ArrOptions {
  rootFolders: { path: string; freeSpace?: number }[];
  qualityProfiles: { id: number; name: string }[];
}

export const arrConfigInputSchema = z.object({
  kind: z.enum(["radarr", "sonarr"]),
  url: optionalHttpUrl,
  apiKey: z.string().optional(),
  rootFolder: z.string().optional(),
  qualityProfileId: z.number().int().positive().optional(),
});
export type ArrConfigInput = z.infer<typeof arrConfigInputSchema>;

export const arrTestSchema = z.object({
  kind: z.enum(["radarr", "sonarr"]),
  url: optionalHttpUrl,
  apiKey: z.string().optional(),
});

/** Seasons a show is missing vs TMDb, for the Sonarr request UI. */
export interface ShowCompleteness {
  tvdbId?: string;
  sonarrConfigured: boolean;
  /** Aired seasons (>=1) present on TMDb but not in Plex. */
  missing: { season: number; name?: string; airDate?: string }[];
}

/** A download request: `id` is a TMDb id for radarr, a TVDb id for sonarr. */
export const arrRequestSchema = z.object({
  kind: z.enum(["radarr", "sonarr"]),
  id: z.string().min(1),
  title: z.string().optional(),
});
export type ArrRequestInput = z.infer<typeof arrRequestSchema>;

export interface KeywordOption {
  id: number;
  name: string;
}

/** A TMDb production company candidate for the studio-automation picker. */
export interface CompanyOption {
  id: number;
  name: string;
  /** Small logo, for telling apart same-named companies. */
  logoUrl?: string;
  /** ISO country code (e.g. "US"), when TMDb knows it. */
  originCountry?: string;
  /** Films from this company you already own (capped at the discovery window). */
  ownedCount?: number;
  /** Total films TMDb lists for this company. */
  movieCount?: number;
  /** The collection you already have with this name. */
  existingCollection?: string;
}

/** An owned film listed in a library-scan suggestion. */
export interface ScanFilm {
  ratingKey: string;
  title: string;
  year?: number;
  thumb?: string;
  /** Library the film is in — a collection can only hold one library's items. */
  sectionId?: string;
}

/** An actor with several lead roles in your library — from the suggestions scan. */
export interface ActorSuggestion {
  personId: number;
  name: string;
  profilePath?: string;
  profileUrl?: string;
  /** Owned films (unique by TMDb id) where they're top-3 billed. */
  leadCount: number;
  /** Those films, most recent first. */
  films: ScanFilm[];
  /** The collection you already have with this name. */
  existingCollection?: string;
}

/** What the last library scan found for the actor and studio automations. */
export interface CollectionSuggestions {
  /** When the library was last scanned; undefined = never. */
  scannedAt?: number;
  actors: ActorSuggestion[];
  /** Undefined when the last scan was before studios were kept. */
  studios?: StudioSuggestion[];
}

/** A TMDb person candidate for the actor-automation picker. */
export interface PersonOption {
  id: number;
  name: string;
  /** TMDb profile image path (pass back when adding, for the collection poster). */
  profilePath?: string;
  /** Small headshot URL for the picker. */
  profileUrl?: string;
  /** A couple of their best-known titles, for telling apart same-named people. */
  knownFor?: string[];
  /** Owned films where they're one of the top-3 billed (a lead role). */
  ownedLeadCount?: number;
  /** Owned films they appear in at all. */
  ownedCount?: number;
  /** The collection you already have with this name. */
  existingCollection?: string;
}

// ---------- MediUX auto-sync ----------

/**
 * A collection or show whose MediUX set MetaMagic remembers, so it can re-apply
 * the artwork (and, for collections, keep membership complete) when new content
 * is detected. Created automatically when a MediUX set is applied from that
 * item's poster picker.
 */
export interface MediuxWatch {
  ratingKey: string;
  type: "collection" | "show";
  title: string;
  /** Plex poster path for a small preview thumbnail. */
  thumb?: string;
  /** TMDb collection id (collections) or TMDb id (shows), when resolved. */
  tmdbId?: string;
  /** The MediUX set page the YAML came from, when derivable. */
  setUrl?: string;
  /** Shows: the separate episode-title-card set's page, when derivable. */
  episodeSetUrl?: string;
  /** A main set is tracked (show & season posters, or a collection's set). */
  hasMainSet: boolean;
  /** Shows: a separate episode-title-card set is tracked. */
  hasEpisodeSet: boolean;
  /** Per-item override so users can keep sync on globally but skip a few. */
  enabled: boolean;
  lastSyncedAt?: number;
  lastResult?: string;
  /** When first tracked (stable — survives re-applies). */
  createdAt: number;
  updatedAt: number;
}

/** The MediUX sets tracked for the show a poster picker is scoped to. */
export interface MediuxTrackedSets {
  /** The show the sets belong to (a season resolves to its show). */
  ratingKey?: string;
  main?: { setUrl?: string };
  episodes?: { setUrl?: string };
  /** Every set some of its artwork comes from. */
  setUrls?: string[];
}

export const mediuxSortSchema = z.enum(["title", "first-tracked", "recently-synced"]);
export type MediuxSort = z.infer<typeof mediuxSortSchema>;

/**
 * How auto-sync decides when to act:
 * - `detect`: check often (~every 15 min) and act only when a collection/show
 *   actually changed (a new movie or season appeared).
 * - `hourly`/`daily`/`weekly`: re-apply on that fixed cadence regardless.
 */
export const mediuxSyncModeSchema = z.enum(["detect", "hourly", "daily", "weekly"]);
export type MediuxSyncMode = z.infer<typeof mediuxSyncModeSchema>;

export interface MediuxSyncState {
  /** The global auto-sync toggle. */
  enabled: boolean;
  mode: MediuxSyncMode;
  /** Swap artwork when its creator replaced it in the set */
  replace: boolean;
  /** When the scheduler last looked (any mode). */
  lastCheckedAt?: number;
  watches: MediuxWatch[];
}

/**
 * A Plex collection that isn't tracked by MediUX Auto-Sync yet, because no
 * MediUX set has been applied to it (e.g. a collection just created from the
 * "Collections you could create" scan or a rule). Apply a set to start tracking.
 */
export interface UntrackedCollection {
  ratingKey: string;
  title: string;
  thumb?: string;
  sectionTitle?: string;
  childCount: number;
}

/** Candidate source images the poster generator can build a collection poster from. */
export interface PosterSources {
  /** Collection members (posters), for the "pick a source" / shuffle strip. */
  members: { ratingKey: string; title: string; thumb?: string }[];
  /** The collection has its own backdrop art. */
  collectionArt: boolean;
  /** A TMDb collection backdrop is available. */
  tmdbBackdrop: boolean;
}

/** Looks for a generated poster: light to dark, with artwork to match on the server. */
export const POSTER_THEMES = [
  { id: "cinema", label: "Cinema", colors: ["#ffb347", "#7a3b12", "#120b08"] },
  { id: "best", label: "Best of", colors: ["#ffdf85", "#a8700f", "#120d05"] },
  { id: "action", label: "Action", colors: ["#ff8a1f", "#c2200f", "#16060a"] },
  { id: "adventure", label: "Adventure", colors: ["#ffc46b", "#1f7a6d", "#06191d"] },
  { id: "animation", label: "Animation", colors: ["#5ef0e0", "#4a5cf0", "#2a1166"] },
  { id: "comedy", label: "Comedy", colors: ["#ffd23f", "#ff7a3d", "#7a1f3d"] },
  { id: "crime", label: "Crime", colors: ["#e8c15a", "#4a3a1c", "#0b0a08"] },
  { id: "documentary", label: "Documentary", colors: ["#8fd3c7", "#2f6475", "#0a1a24"] },
  { id: "drama", label: "Drama", colors: ["#ff9b85", "#8c1c2f", "#17060d"] },
  { id: "family", label: "Family", colors: ["#ffd98a", "#3aa17e", "#0c3b4a"] },
  { id: "fantasy", label: "Fantasy", colors: ["#d3b0ff", "#6a35d4", "#130a2e"] },
  { id: "holiday", label: "Holiday", colors: ["#ffe3a3", "#0f7a4f", "#04211d"] },
  { id: "horror", label: "Horror", colors: ["#ff3b30", "#6e0612", "#080204"] },
  { id: "music", label: "Music", colors: ["#ff6ee0", "#7b2ff7", "#14083a"] },
  { id: "mystery", label: "Mystery", colors: ["#9fb4ff", "#33447f", "#080c1c"] },
  { id: "romance", label: "Romance", colors: ["#ffb3ba", "#e0457b", "#3d0b2e"] },
  { id: "scifi", label: "Sci-fi", colors: ["#3fe0ff", "#4b3fe0", "#070822"] },
  { id: "thriller", label: "Thriller", colors: ["#9af0d8", "#14616a", "#031015"] },
  { id: "war", label: "War", colors: ["#e3c98f", "#5c5a36", "#11120b"] },
  { id: "western", label: "Western", colors: ["#ffc27a", "#c2501f", "#2a0e08"] },
] as const satisfies { id: string; label: string; colors: [string, string, string] }[];
export type PosterTheme = (typeof POSTER_THEMES)[number]["id"];

export const POSTER_STYLES = [
  { id: "backdrop", label: "Backdrop", hint: "One picture with the title over it" },
  { id: "tinted", label: "Tinted", hint: "One picture in two colors" },
  { id: "wall", label: "Poster wall", hint: "The collection’s own posters, tilted" },
  { id: "trio", label: "Trio", hint: "Three of its posters, fanned out" },
  { id: "art", label: "Artwork", hint: "Drawn to suit the genre" },
  { id: "gradient", label: "Gradient", hint: "Color and type only" },
] as const;
export type PosterStyle = (typeof POSTER_STYLES)[number]["id"];

const idsOf = <T extends string>(list: readonly { id: T }[]) => list.map((x) => x.id) as [T, ...T[]];

export const posterGenerateSchema = z.object({
  title: z.string().trim().max(120).optional(),
  /** The small line under the title. */
  subtitle: z.string().trim().max(60).optional(),
  style: z.enum(idsOf(POSTER_STYLES)).default("backdrop"),
  /** Nothing picks one from the title and what's in the collection. */
  theme: z.enum(idsOf(POSTER_THEMES)).optional(),
  /** "auto" | "collection" | "tmdb" | a member ratingKey. */
  source: z.string().optional(),
  /** Another number is another arrangement of the same design. */
  seed: z.number().int().min(0).default(0),
});
export type PosterGenerateInput = z.infer<typeof posterGenerateSchema>;

export const mediuxSyncSettingsSchema = z.object({
  enabled: z.boolean().optional(),
  mode: mediuxSyncModeSchema.optional(),
  replace: z.boolean().optional(),
});
export type MediuxSyncSettingsInput = z.infer<typeof mediuxSyncSettingsSchema>;

export const mediuxWatchUpdateSchema = z.object({ enabled: z.boolean() });
export type MediuxWatchUpdateInput = z.infer<typeof mediuxWatchUpdateSchema>;

// ---------- Activity feed ----------

export type ActivityKind =
  | "mediux-sync"
  | "mediux-apply"
  | "overlay-apply"
  | "overlay-restore"
  | "collection-created"
  | "collection-deleted"
  | "collection-updated"
  | "poster-set"
  | "art-set"
  | "metadata-edit"
  | "tpdb-set"
  | "download-request";

/** A lightweight record of something MetaMagic did, for the Activity timeline. */
export interface ActivityEvent {
  id: number;
  ts: number;
  kind: ActivityKind;
  title: string;
  detail?: string;
  status: "ok" | "error";
  /** What set it off, e.g. "detected a change", "daily schedule", "manual". */
  trigger?: string;
  /** A relevant link, e.g. the poster source that was applied. */
  url?: string;
}

// ---------- Overlays ----------

export const badgeTypeSchema = z.enum([
  "resolution",
  "hdr",
  "audio",
  "rating",
  "new",
  "text",
  /** The streaming service a title is on (auto-detected via TMDb), as its real logo. */
  "streaming",
  "edition",
  "ageRating",
  "network",
  "runtime",
]);
export type BadgeType = z.infer<typeof badgeTypeSchema>;

export const badgePositionSchema = z.enum([
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
  "top-center",
  "bottom-center",
]);
export type BadgePosition = z.infer<typeof badgePositionSchema>;

export const badgeSchema = z.object({
  type: badgeTypeSchema,
  position: badgePositionSchema.default("bottom-right"),
  /** Relative badge scale, 1 = default */
  scale: z.number().min(0.5).max(2).default(1),
  /** Background colour (hex) — the accent bar behind the label */
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#111827"),
  /**
   * For type "text": the literal label. For "new": days threshold as text.
   * For "rating": one of RATING_SOURCES, or nothing for the score Plex shows.
   */
  value: z.string().optional(),
  /**
   * Free placement as a fraction of the poster (0–1, top-left anchor). When both
   * are set they override `position` — this is what dragging a badge in the live
   * preview records. Leave undefined to keep the six-corner preset placement.
   */
  x: z.number().min(0).max(1).optional(),
  y: z.number().min(0).max(1).optional(),
});
export type Badge = z.infer<typeof badgeSchema>;

export const RATING_SOURCES = [
  { id: "imdb", label: "IMDb" },
  { id: "rt-critics", label: "Rotten Tomatoes critics" },
  { id: "rt-audience", label: "Rotten Tomatoes audience" },
  { id: "tmdb", label: "TMDb" },
] as const;

/** How a preset's badges look. "marquee" puts them all in one bar, in the order of the list. */
export const overlayStyleSchema = z.enum(["glass", "onyx", "marquee", "gauge", "classic"]);
export type OverlayStyle = z.infer<typeof overlayStyleSchema>;

/** The side of the poster a marquee's bar is on. */
export const barSideSchema = z.enum(["bottom", "top", "left", "right"]);
export type BarSide = z.infer<typeof barSideSchema>;

export const overlayPresetInputSchema = z.object({
  name: z.string().min(1, "Give the preset a name"),
  /** Presets from before there were styles are "classic", and keep looking the same. */
  style: overlayStyleSchema.default("classic"),
  bar: barSideSchema.default("bottom"),
  badges: z.array(badgeSchema).min(1, "Add at least one badge"),
});
export type OverlayPresetInput = z.infer<typeof overlayPresetInputSchema>;

export interface OverlayPreset extends OverlayPresetInput {
  id: number;
}

export const applyOverlaySchema = z.object({
  presetId: z.number().int().positive(),
  sectionId: z.string().min(1),
  /** Limit to specific items; omit to apply across the whole section */
  ratingKeys: z.array(z.string()).optional(),
  /** Whole section only: keep redrawing it as titles arrive and change. */
  keepUpdated: z.boolean().optional(),
});
export type ApplyOverlayInput = z.infer<typeof applyOverlaySchema>;

export interface OverlayStatus {
  /** Items whose original poster MetaMagic has stored (i.e. overlaid) */
  overlaidCount: number;
  /** Libraries kept up to date, and with which preset. */
  auto: { sectionId: string; presetId: number }[];
}

/** Where one badge lands on the preview poster, as fractions (0–1) of its size. */
export interface BadgeBox {
  /** Index into the preset's badges array. */
  index: number;
  label: string;
  /** A second badge drawn inside this one (HDR next to the resolution). They move together. */
  joined?: number;
  /** The badge as an image, to show while it's dragged. */
  imageUrl: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

// ---------- Collection discovery ----------

export interface DiscoveredCollection {
  tmdbCollectionId: number;
  name: string;
  posterUrl?: string;
  /** Library items already owned that belong to this collection */
  owned: ScanFilm[];
  totalParts: number;
  sectionId: string;
  /**
   * Set when the owned films already live in a Plex collection (matched by
   * membership, not just name). The UI shows "already have this" instead of a
   * Create button so franchises you've collected aren't recommended again.
   */
  existing?: { ratingKey: string; title: string; ownedCount: number };
}

/** A production company you own several films from — from the library scan. */
export interface StudioSuggestion {
  /** TMDb production company id (what the studio automation keys on). */
  companyId: number;
  name: string;
  logoUrl?: string;
  /** Owned films (unique by TMDb id) TMDb credits to this company, most recent first. */
  films: ScanFilm[];
  /** The collection you already have with this name. */
  existingCollection?: string;
}

/**
 * One result of the "Collections you could create" scan. A single pass over
 * the library yields every collection type MetaMagic can automate.
 */
export type LibraryScanResult =
  | ({ kind: "franchise" } & DiscoveredCollection)
  | ({ kind: "actor" } & ActorSuggestion)
  | ({ kind: "studio" } & StudioSuggestion);

// ---------- API error envelope ----------

export interface ApiError {
  error: string;
}
