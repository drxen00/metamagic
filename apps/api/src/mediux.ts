import { parse, stringify } from "yaml";
import {
  MEDIUX_KINDS,
  type LibraryType,
  type MediuxKind,
  type MediuxMatch,
  type PlexCollection,
} from "@metamagic/shared";
import type { MediaServer } from "./media-server.js";
import { fetchRemoteImage } from "./remote-image.js";
import { BACKGROUND_WAIT_MS, MediuxBusyError } from "./mediux-api.js";
import { addMediuxRetry, dropMediuxRetry, getArtworkSources, getOriginalArtwork, getOverlayState, listMediuxRetries, recordArtworkSource } from "./db.js";
import { resolveTitleById } from "./tmdb.js";
import { replacePoster } from "./overlays.js";

/** MediUX "Copy YAML" embeds the set link in a comment — pull it out for provenance. */
export function extractSetUrl(yamlText: string): { url?: string; label: string } {
  const m = yamlText.match(/https?:\/\/(?:www\.)?mediux\.(?:pro|io)\/sets\/(\d+)/i);
  if (m) return { url: `https://mediux.io/sets/${m[1]}`, label: `MediUX set ${m[1]}` };
  return { label: "MediUX YAML" };
}

export class MediuxError extends Error {
  status = 400;
}

export interface MediuxSeason {
  urlPoster?: string;
  /** episode number -> title card URL */
  episodes: Record<string, string>;
}

export interface MediuxEntry {
  /** TMDb id for movies, TVDb id for shows */
  id: string;
  urlPoster?: string;
  urlBackground?: string;
  /** season number -> season assets */
  seasons: Record<string, MediuxSeason>;
}

export interface MediuxCollectionEntry {
  name: string;
  urlPoster?: string;
  urlBackground?: string;
}

export interface MediuxSet {
  entries: MediuxEntry[];
  collections: MediuxCollectionEntry[];
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

function isMap(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

/** Strip the common leading indentation MediUX copies sometimes carry. */
function dedent(text: string): string {
  const lines = text.replace(/\t/g, "  ").split("\n");
  const indents = lines
    .filter((l) => l.trim().length > 0)
    .map((l) => l.match(/^ */)![0].length);
  const min = indents.length > 0 ? Math.min(...indents) : 0;
  return min > 0 ? lines.map((l) => l.slice(min)).join("\n") : text;
}

function parseSeasons(raw: unknown): Record<string, MediuxSeason> {
  const seasons: Record<string, MediuxSeason> = {};
  if (!isMap(raw)) return seasons;
  for (const [num, sRaw] of Object.entries(raw)) {
    if (!isMap(sRaw)) continue;
    const episodes: Record<string, string> = {};
    if (isMap(sRaw.episodes)) {
      for (const [eNum, eRaw] of Object.entries(sRaw.episodes)) {
        const url = isMap(eRaw) ? str(eRaw.url_poster) : undefined;
        if (url) episodes[eNum] = url;
      }
    }
    const urlPoster = str(sRaw.url_poster);
    if (urlPoster || Object.keys(episodes).length > 0) {
      seasons[num] = { urlPoster, episodes };
    }
  }
  return seasons;
}

/**
 * Parse the YAML copied from a MediUX set page. The real "Copy YAML" format
 * is id-keyed at the top level (TMDb ids for movies, TVDb ids for shows),
 * with optional per-season posters and per-episode title cards, plus an
 * optional Kometa-style `collections:` block keyed by collection name.
 * A `metadata:` wrapper is accepted too.
 */
export function parseMediuxYaml(text: string): MediuxSet {
  let doc: unknown;
  try {
    doc = parse(dedent(text));
  } catch {
    throw new MediuxError("That doesn't parse as YAML. Copy the full YAML block from the MediUX set page.");
  }
  if (!isMap(doc)) {
    throw new MediuxError("That isn't a MediUX set. Copy the full YAML block from the MediUX set page.");
  }

  const collections: MediuxCollectionEntry[] = [];
  if (isMap(doc.collections)) {
    for (const [name, raw] of Object.entries(doc.collections)) {
      if (!isMap(raw)) continue;
      const urlPoster = str(raw.url_poster);
      const urlBackground = str(raw.url_background);
      if (urlPoster || urlBackground) collections.push({ name, urlPoster, urlBackground });
    }
  }

  const itemMap = isMap(doc.metadata) ? doc.metadata : doc;
  const entries: MediuxEntry[] = [];
  for (const [id, raw] of Object.entries(itemMap)) {
    if (id === "collections" || id === "metadata") continue;
    if (!isMap(raw)) continue;
    const urlPoster = str(raw.url_poster);
    const urlBackground = str(raw.url_background);
    const seasons = parseSeasons(raw.seasons);
    if (urlPoster || urlBackground || Object.keys(seasons).length > 0) {
      entries.push({ id: String(id), urlPoster, urlBackground, seasons });
    }
  }

  // MediUX copies often put the id line at the SAME indent as its assets
  // ("360893:" followed by sibling url_poster/seasons keys). YAML then parses
  // the id as a null-valued key with the assets at root — reassemble that.
  if (entries.length === 0) {
    const urlPoster = str(itemMap.url_poster);
    const urlBackground = str(itemMap.url_background);
    const seasons = parseSeasons(itemMap.seasons);
    if (urlPoster || urlBackground || Object.keys(seasons).length > 0) {
      const idKey = Object.entries(itemMap).find(
        ([k, v]) => v === null && /^\d+$/.test(k),
      )?.[0];
      if (idKey) {
        entries.push({ id: idKey, urlPoster, urlBackground, seasons });
      }
    }
  }

  if (entries.length === 0 && collections.length === 0) {
    throw new MediuxError(
      "The YAML parsed, but no url_poster/url_background entries were found in it.",
    );
  }
  return { entries, collections };
}

/**
 * Which part of a set to apply. A show can track two MediUX sets — one for the
 * show & season posters, one for episode title cards (MediUX uploaders often
 * publish them separately):
 * - `all`: everything in the YAML
 * - `posters`: show/movie/collection posters & backgrounds and season posters —
 *   no episode cards (used when a separate episode-card set is tracked)
 * - `episodes`: only episode title cards
 * - a list: just those kinds of artwork, picked in the app
 */
export type MediuxPart = "all" | "posters" | "episodes" | MediuxKind[];

export const partKinds = (part: MediuxPart): readonly MediuxKind[] =>
  part === "all"
    ? MEDIUX_KINDS
    : part === "posters"
      ? MEDIUX_KINDS.filter((k) => k !== "card")
      : part === "episodes"
        ? ["card"]
        : part;

/** Keep only the requested part of a parsed set; empty entries are dropped. */
export function filterSet(set: MediuxSet, part: MediuxPart): MediuxSet {
  if (part === "all") return set;
  const kinds = partKinds(part);
  const only = (kind: MediuxKind, url?: string) => (kinds.includes(kind) ? url : undefined);
  const entries: MediuxEntry[] = [];
  for (const e of set.entries) {
    const seasons: Record<string, MediuxSeason> = {};
    for (const [num, sd] of Object.entries(e.seasons)) {
      const season: MediuxSeason = {
        urlPoster: only("season", sd.urlPoster),
        episodes: kinds.includes("card") ? sd.episodes : {},
      };
      if (season.urlPoster || Object.keys(season.episodes).length > 0) seasons[num] = season;
    }
    const entry: MediuxEntry = {
      id: e.id,
      urlPoster: only("title", e.urlPoster),
      urlBackground: only("background", e.urlBackground),
      seasons,
    };
    if (entry.urlPoster || entry.urlBackground || Object.keys(seasons).length > 0) {
      entries.push(entry);
    }
  }
  const collections = set.collections
    .map((c) => ({
      name: c.name,
      urlPoster: only("collection", c.urlPoster),
      urlBackground: only("background", c.urlBackground),
    }))
    .filter((c) => c.urlPoster || c.urlBackground);
  if (entries.length === 0 && collections.length === 0) {
    throw new MediuxError(
      part === "episodes"
        ? "This set has no episode title cards. Paste it into the show & season posters box instead."
        : part === "posters"
          ? "This set only has episode title cards. Paste it into the episode cards box instead."
          : "This set has none of the artwork you chose.",
    );
  }
  return { entries, collections };
}

/** Splits a remembered YAML whose artwork comes from more than one set. */
const ALSO_FROM = "\n--- # also from\n";
export const setsIn = (yaml: string) => yaml.split(ALSO_FROM);
export const joinSets = (yamls: string[]) => yamls.join(ALSO_FROM);

/** The pages of every set in a remembered YAML. */
export const setUrlsIn = (yaml: string) => setsIn(yaml).flatMap((y) => extractSetUrl(y).url ?? []);

/** One set's YAML cut down to these kinds. Undefined when nothing is left. */
function narrowYaml(yaml: string, kinds: MediuxKind[]): string | undefined {
  let set: MediuxSet;
  try {
    set = filterSet(parseMediuxYaml(yaml), kinds);
  } catch {
    return undefined;
  }
  return setToYaml(set, extractSetUrl(yaml).url);
}

export function setToYaml(set: MediuxSet, url: string | undefined): string {
  const art = (a: { urlPoster?: string; urlBackground?: string }) => ({
    url_poster: a.urlPoster,
    url_background: a.urlBackground,
  });
  const mapValues = <T, R>(o: Record<string, T>, f: (v: T) => R) =>
    Object.fromEntries(Object.entries(o).map(([k, v]) => [k, f(v)]));
  const doc = {
    ...(set.collections.length > 0 && {
      collections: Object.fromEntries(set.collections.map((c) => [c.name, art(c)])),
    }),
    ...Object.fromEntries(
      set.entries.map((e) => [
        e.id,
        {
          ...art(e),
          seasons: mapValues(e.seasons, (s) => ({
            url_poster: s.urlPoster,
            episodes: mapValues(s.episodes, (url) => ({ url_poster: url })),
          })),
        },
      ]),
    ),
  };
  return `${url ? `# ${url}\n` : ""}${stringify(doc)}`;
}

/** Whether a YAML has anything for this part (no throw). */
export function hasPart(yaml: string, part: MediuxPart): boolean {
  return setsIn(yaml).some((y) => narrowYaml(y, [...partKinds(part)]) !== undefined);
}

/**
 * What to remember after applying `parts` of a set: those, plus whatever the
 * sets before it still supply. Without this, taking only the season posters
 * from one set would stop new episodes getting title cards from another.
 */
export function rememberAlongside(yaml: string, parts: MediuxKind[] | undefined, before: string): string {
  const brought = (parts ?? MEDIUX_KINDS).filter((k) => hasPart(yaml, [k]));
  const others = MEDIUX_KINDS.filter((k) => !brought.includes(k));
  const kept = setsIn(before).flatMap((y) => narrowYaml(y, others) ?? []);
  return joinSets([(parts && narrowYaml(yaml, parts)) ?? yaml, ...kept]);
}

/**
 * Narrow a set to just some seasons — their posters and episode cards — and
 * drop show-level art and collections. Used by auto-sync so a new episode
 * re-applies only its season, not every card the show has.
 */
export function restrictToSeasons(set: MediuxSet, seasons: string[]): MediuxSet {
  const keep = new Set(seasons.map(String));
  const entries: MediuxEntry[] = [];
  for (const e of set.entries) {
    const picked = Object.fromEntries(Object.entries(e.seasons).filter(([num]) => keep.has(num)));
    if (Object.keys(picked).length > 0) entries.push({ id: e.id, seasons: picked });
  }
  return { entries, collections: [] };
}

function seasonCount(e: MediuxEntry): number {
  return Object.values(e.seasons).filter((s) => s.urlPoster).length;
}

function episodeCount(e: MediuxEntry): number {
  return Object.values(e.seasons).reduce((n, s) => n + Object.keys(s.episodes).length, 0);
}

export interface IndexedItem {
  ratingKey: string;
  title: string;
  thumb?: string;
  type: string;
  sectionId: string;
}

/** The library by id and title. For the copies in each library, see copyIn(). */
export type LibraryIndex = Map<string, IndexedItem>;

/**
 * Index the movies and shows of every library, or of one, by TMDb id, TVDb id
 * and title. When libraries share a title, the plain keys give the first copy.
 */
export async function indexByIds(client: MediaServer, sectionId?: string): Promise<LibraryIndex> {
  const index: LibraryIndex = new Map();
  const first = (key: string, item: IndexedItem) => {
    if (!index.has(key)) index.set(key, item);
  };
  const ids = sectionId ? [sectionId] : (await client.sections()).map((s) => s.id);
  const libraries = await Promise.all(ids.map((id) => client.allItems(id)));
  for (const [i, items] of libraries.entries()) {
    for (const item of items) {
      const indexed: IndexedItem = {
        ratingKey: item.ratingKey,
        title: item.title,
        thumb: item.thumb,
        type: item.type,
        sectionId: item.librarySectionId ?? ids[i],
      };
      if (item.tmdbId) {
        first(`tmdb:${item.tmdbId}`, indexed);
        // A movie and a show can have the same number ("show-549").
        first(`tmdb:${item.type}-${item.tmdbId}`, indexed);
        first(`${ids[i]}/tmdb:${item.type}-${item.tmdbId}`, indexed);
      }
      if (item.tvdbId) {
        first(`tvdb:${item.tvdbId}`, indexed);
        first(`${ids[i]}/tvdb:${item.tvdbId}`, indexed);
      }
      first(`title:${normTitle(item.title)}`, indexed);
    }
  }
  return index;
}

/**
 * A library's own copy of a title: a Plex collection can only hold its library's
 * items. Without a library, any copy: a Jellyfin collection can hold them all.
 */
export function copyIn(
  index: LibraryIndex,
  sectionId: string | undefined,
  type: LibraryType,
  tmdbId: string,
  tvdbId?: string,
): IndexedItem | undefined {
  const library = sectionId ? `${sectionId}/` : "";
  const byTmdb = index.get(`${library}tmdb:${type}-${tmdbId}`);
  return byTmdb ?? (tvdbId ? index.get(`${library}tvdb:${tvdbId}`) : undefined);
}

let indexCache: { client: MediaServer; at: number; index: LibraryIndex } | null = null;
const INDEX_TTL = 2 * 60 * 1000;

/**
 * indexByIds with a short in-memory cache, for interactive lookups (e.g. the
 * studio picker) that would otherwise rescan the whole library on every
 * keystroke. Scheduled automations keep calling indexByIds directly so they
 * always see a fresh library.
 */
export async function getLibraryIndexCached(client: MediaServer): Promise<LibraryIndex> {
  if (indexCache?.client === client && Date.now() - indexCache.at < INDEX_TTL) return indexCache.index;
  const index = await indexByIds(client);
  indexCache = { client, at: Date.now(), index };
  return index;
}

/**
 * Sets copied from MediUX use bare numbers: TMDb ids for movies, TVDb ids for
 * shows. Only shows have seasons, so those are looked up as shows first.
 */
function lookup(index: LibraryIndex, id: string, isShow: boolean): IndexedItem | undefined {
  const show = index.get(`tvdb:${id}`);
  if (isShow && show?.type === "show") return show;
  return index.get(`tmdb:${id}`) ?? show;
}

function normTitle(t: string): string {
  return t
    .toLowerCase()
    .replace(/[:'’!.,–—-]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Match a YAML entry to a library item: by TMDb/TVDb id first, then — for
 * items whose Plex agent didn't expose ids — by exact (normalized) title
 * resolved through TMDb.
 */
async function matchEntry(
  index: LibraryIndex,
  { id, seasons }: MediuxEntry,
): Promise<{ hit?: IndexedItem; external?: Awaited<ReturnType<typeof resolveTitleById>> }> {
  const direct = lookup(index, id, Object.keys(seasons).length > 0);
  if (direct) return { hit: direct };
  const external = await resolveTitleById(id).catch(() => undefined);
  if (external) {
    const byTitle = index.get(`title:${normTitle(external.title)}`);
    if (byTitle) return { hit: byTitle, external };
  }
  return { external };
}

function normalizeName(name: string): string {
  return name.toLowerCase().replace(/\s+collection\s*$/, "").trim();
}

function findCollection(all: PlexCollection[], name: string) {
  const target = normalizeName(name);
  return all.find((c) => normalizeName(c.title) === target);
}

/** A MediUX image never changes at its id. Undefined for links to anywhere else. */
export const mediuxImageId = (url: string) =>
  url.match(/^https?:\/\/(?:api|img)\.mediux\.(?:pro|io)\/assets\/(?:[^?#]*\/)?([0-9a-f-]{36})/i)?.[1].toLowerCase();

/** What the title shows, looking under MetaMagic's own badges. */
async function shownArtwork(client: MediaServer, ratingKey: string, kind: "poster" | "art") {
  const key = await client.selectedPoster(ratingKey, kind);
  return kind === "poster" && key && key === getOverlayState(ratingKey)?.poster
    ? getOriginalArtwork(ratingKey)?.posterKey
    : key;
}

interface ArtworkOrigin {
  url?: string;
  label: string;
  /** Only where this set's artwork still is, or where nothing was picked yet. */
  update?: boolean;
}

/** False when `origin.update` left the artwork alone. */
async function applyImage(
  client: MediaServer,
  ratingKey: string,
  kind: "poster" | "art",
  url: string,
  sectionId: string | undefined,
  itemType: string,
  origin: ArtworkOrigin,
): Promise<boolean> {
  const image = mediuxImageId(url);
  const before = getArtworkSources(ratingKey)[kind];
  if (origin.update) {
    const now = await shownArtwork(client, ratingKey, kind);
    // shortcut: only Plex marks a file picked on the server itself; Jellyfin gives no sign of it
    if (before ? before.label !== origin.label || now !== before.shown : now?.startsWith("upload:")) return false;
  }
  let shown = before?.shown;
  // MediUX asks not to download what is already in place.
  if (!image || !shown || before?.image !== image || (await shownArtwork(client, ratingKey, kind)) !== shown) {
    const img = await fetchRemoteImage(url, BACKGROUND_WAIT_MS).catch((err: unknown) => {
      if (!(err instanceof MediuxBusyError)) throw err;
      addMediuxRetry({
        ratingKey,
        kind,
        url,
        sectionId: sectionId ?? null,
        itemType,
        label: origin.label,
        originUrl: origin.url ?? null,
      });
      throw new MediuxBusyError("MediUX asked for a pause. MetaMagic adds this by itself once it’s over.");
    });
    const upload = async () => {
      await client.uploadArtwork(ratingKey, kind, img.buffer, img.contentType);
      shown = await client.selectedPoster(ratingKey, kind).catch(() => undefined);
    };
    await (kind === "poster" ? replacePoster(client, ratingKey, upload) : upload());
    if (sectionId) await client.lockArtwork(sectionId, itemType, ratingKey, kind);
  }
  recordArtworkSource(ratingKey, kind, "mediux", origin.label, origin.url, image, shown);
  return true;
}

/** Fetch what MediUX's last long pause held up. Returns how many images it put in place. */
export async function retryMediuxImages(client: MediaServer): Promise<number> {
  const waiting = listMediuxRetries();
  if (waiting.length) await client.sections(); // throws when the server is away, so nothing is dropped for that
  let applied = 0;
  for (const r of waiting) {
    try {
      await applyImage(client, r.ratingKey, r.kind, r.url, r.sectionId ?? undefined, r.itemType, {
        label: r.label,
        url: r.originUrl ?? undefined,
      });
      applied++;
    } catch (err) {
      if (err instanceof MediuxBusyError) break;
      dropMediuxRetry(r.ratingKey, r.kind); // the image or the title is gone
    }
  }
  return applied;
}

export async function previewMediux(
  client: MediaServer,
  yamlText: string,
  part: MediuxPart = "all",
): Promise<MediuxMatch[]> {
  const set = filterSet(parseMediuxYaml(yamlText), part);
  const index = await indexByIds(client);
  const results: MediuxMatch[] = [];

  const collections = set.collections.length > 0 ? await client.collections() : [];
  for (const c of set.collections) {
    const hit = findCollection(collections, c.name);
    results.push({
      id: c.name,
      kind: "collection",
      title: hit?.title ?? c.name,
      ratingKey: hit?.ratingKey,
      thumb: hit?.thumb,
      hasPoster: !!c.urlPoster,
      hasBackground: !!c.urlBackground,
      seasonCount: 0,
      episodeCount: 0,
    });
  }

  for (const e of set.entries) {
    const { hit, external } = await matchEntry(index, e);
    results.push({
      id: e.id,
      kind: "item",
      title: hit?.title ?? formatResolved(external),
      ratingKey: hit?.ratingKey,
      thumb: hit?.thumb ?? external?.posterUrl,
      hasPoster: !!e.urlPoster,
      hasBackground: !!e.urlBackground,
      seasonCount: seasonCount(e),
      episodeCount: episodeCount(e),
    });
  }
  return results;
}

function formatResolved(r: { title: string; year?: number } | undefined): string | undefined {
  if (!r) return undefined;
  return r.year ? `${r.title} (${r.year})` : r.title;
}

export interface ProgressReporter<T> {
  setCurrent: (line: string) => void;
  push: (result: T) => void;
  log: (line: string) => void;
}

export async function applyMediux(
  client: MediaServer,
  yamlText: string,
  report?: ProgressReporter<MediuxMatch>,
  part: MediuxPart = "all",
  /** Syncs keep title cards picked one by one; applying a set by hand replaces them. */
  opts: { onlySeasons?: string[]; replacePicked?: boolean; index?: LibraryIndex; update?: boolean } = {},
): Promise<MediuxMatch[]> {
  const sets = setsIn(yamlText).filter((y, _, all) => all.length === 1 || hasPart(y, part));
  if (sets.length > 1) {
    const index = opts.index ?? (await indexByIds(client));
    const all: MediuxMatch[] = [];
    for (const y of sets) all.push(...(await applyMediux(client, y, report, part, { ...opts, index })));
    return all;
  }
  yamlText = sets[0] ?? yamlText;
  let set = filterSet(parseMediuxYaml(yamlText), part);
  if (opts.onlySeasons) set = restrictToSeasons(set, opts.onlySeasons);
  report?.setCurrent("Scanning your libraries…");
  const index = opts.index ?? (await indexByIds(client));
  const origin: ArtworkOrigin = { ...extractSetUrl(yamlText), update: opts.update };
  const results: MediuxMatch[] = [];
  const total = set.collections.length + set.entries.length;
  let done = 0;

  const collections = set.collections.length > 0 ? await client.collections() : [];
  for (const c of set.collections) {
    report?.setCurrent(`Applying collection “${c.name}” (${++done}/${total})…`);
    const hit = findCollection(collections, c.name);
    const result: MediuxMatch = {
      id: c.name,
      kind: "collection",
      title: hit?.title ?? c.name,
      ratingKey: hit?.ratingKey,
      thumb: hit?.thumb,
      hasPoster: !!c.urlPoster,
      hasBackground: !!c.urlBackground,
      seasonCount: 0,
      episodeCount: 0,
      applied: false,
    };
    if (hit) {
      for (const [kind, url] of [["poster", c.urlPoster], ["art", c.urlBackground]] as const) {
        if (!url) continue;
        try {
          if (await applyImage(client, hit.ratingKey, kind, url, hit.sectionId, "collection", origin)) result.applied = true;
        } catch (err) {
          result.error = err instanceof Error ? err.message : "Failed to apply";
          report?.log(`✗ ${result.title} — ${result.error}`);
        }
      }
      if (!result.error) report?.log(`✓ ${result.title} — collection artwork applied`);
    } else {
      result.error = "No matching collection in your library";
      report?.log(`✗ ${c.name} — no matching collection in your library`);
    }
    results.push(result);
    report?.push(result);
  }

  for (const e of set.entries) {
    const { hit, external } = await matchEntry(index, e);
    report?.setCurrent(
      `Applying ${hit?.title ?? formatResolved(external) ?? `id ${e.id}`} (${++done}/${total})…`,
    );
    const result: MediuxMatch = {
      id: e.id,
      kind: "item",
      title: hit?.title ?? formatResolved(external),
      ratingKey: hit?.ratingKey,
      thumb: hit?.thumb ?? external?.posterUrl,
      hasPoster: !!e.urlPoster,
      hasBackground: !!e.urlBackground,
      seasonCount: seasonCount(e),
      episodeCount: episodeCount(e),
      applied: false,
      appliedSeasons: 0,
      appliedEpisodes: 0,
    };
    if (!hit) {
      result.error = "Not found in your libraries";
      report?.log(`✗ ${result.title ?? `id ${e.id}`} — not found in your libraries`);
      results.push(result);
      report?.push(result);
      continue;
    }

    const failures: string[] = [];
    for (const [kind, url] of [["poster", e.urlPoster], ["art", e.urlBackground]] as const) {
      if (!url) continue;
      try {
        if (!(await applyImage(client, hit.ratingKey, kind, url, hit.sectionId, hit.type, origin))) continue;
        result.applied = true;
        report?.log(`✓ ${hit.title} — ${kind === "art" ? "background" : "poster"} applied`);
      } catch (err) {
        const msg = err instanceof Error ? err.message : "poster/background failed";
        if (!failures.includes(msg)) failures.push(msg);
        report?.log(`✗ ${hit.title} — ${msg}`);
      }
    }
    if (!opts.update && !failures.length) result.applied = true;

    if (Object.keys(e.seasons).length > 0 && hit.type === "show") {
      try {
        const plexSeasons = await client.children(hit.ratingKey);
        for (const [num, sd] of Object.entries(e.seasons)) {
          const season = plexSeasons.find((s) => s.index === Number(num));
          if (!season) {
            failures.push(`season ${num} not in your library`);
            report?.log(`✗ ${hit.title} — season ${num} not in your library`);
            continue;
          }
          if (sd.urlPoster) {
            try {
              if (await applyImage(client, season.ratingKey, "poster", sd.urlPoster, hit.sectionId, "season", origin)) {
                result.appliedSeasons = (result.appliedSeasons ?? 0) + 1;
                result.applied = true;
                report?.log(`✓ ${hit.title} — season ${num} poster applied`);
              }
            } catch (err) {
              failures.push(`season ${num} poster failed`);
              report?.log(`✗ ${hit.title} — season ${num} poster failed. ${err instanceof Error ? err.message : ""}`);
            }
          }
          const episodeEntries = Object.entries(sd.episodes);
          if (episodeEntries.length > 0) {
            const plexEpisodes = await client.children(season.ratingKey);
            for (const [eNum, url] of episodeEntries) {
              const episode = plexEpisodes.find((p) => p.index === Number(eNum));
              if (!episode) {
                failures.push(`s${num}e${eNum} not in your library`);
                report?.log(`✗ ${hit.title} — s${num}e${eNum} not in your library`);
                continue;
              }
              const current = getArtworkSources(episode.ratingKey).poster;
              if (!opts.replacePicked && current && current.label !== origin.label) {
                report?.log(`• ${hit.title} — s${num}e${eNum} keeps its own card (${current.label})`);
                continue;
              }
              report?.setCurrent(`${hit.title} — applying s${num}e${eNum} card…`);
              try {
                if (await applyImage(client, episode.ratingKey, "poster", url, hit.sectionId, "episode", origin)) {
                  result.appliedEpisodes = (result.appliedEpisodes ?? 0) + 1;
                  result.applied = true;
                  report?.log(`✓ ${hit.title} — s${num}e${eNum} card applied`);
                }
              } catch (err) {
                failures.push(`s${num}e${eNum} card failed`);
                report?.log(`✗ ${hit.title} — s${num}e${eNum} card failed. ${err instanceof Error ? err.message : ""}`);
              }
            }
          }
        }
      } catch (err) {
        failures.push(err instanceof Error ? err.message : "season traversal failed");
      }
    }

    if (failures.length > 0) result.error = failures.slice(0, 4).join("; ");
    results.push(result);
    report?.push(result);
  }
  return results;
}
