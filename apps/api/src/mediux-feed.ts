import type { FastifyBaseLogger } from "fastify";
import type { MediaServer } from "./media-server.js";
import type { MediuxSetSlot, MediuxWatchFull } from "./db.js";
import {
  getAppSetting,
  getMediuxWatch,
  listMediuxWatches,
  serverKey,
  setAppSetting,
  setMediuxWatchResult,
  updateMediuxWatchYaml,
} from "./db.js";
import {
  applyMediux,
  extractSetUrl,
  filterSet,
  hasPart,
  indexByIds,
  joinSets,
  parseMediuxYaml,
  partKinds,
  retryMediuxImages,
  setsIn,
  setToYaml,
  setUrlsIn,
  type LibraryIndex,
  type MediuxEntry,
  type MediuxPart,
  type MediuxSet,
} from "./mediux.js";
import { mediuxImageId } from "./remote-image.js";
import { getMediuxSet, MediuxBusyError, mediuxChangedSets, setToOption, type ApiSet } from "./mediux-api.js";
import { mainSetPart, mediuxAutoSyncEnabled, mediuxReplaceEnabled, mediuxSyncMode } from "./mediux-sync.js";
import { recordActivity } from "./activity.js";
import { notifyMediuxSweep, type MediuxSweepChange } from "./notify.js";

const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;

interface FeedState {
  /** Changes from here on still have to be read */
  from: number;
  checkedAt?: number;
  replace?: boolean;
  /** Set id → its `updatedAt` when MetaMagic last looked at it */
  seen: Record<string, string>;
}

const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function report(title: string, detail: string, trigger: string): MediuxSweepChange {
  recordActivity({ kind: "mediux-sync", title, detail, status: "ok", trigger }, { notify: false });
  return { title, detail, status: "ok" };
}

/** Add the images that a long pause held up, once MediUX takes requests again. */
export async function finishMediuxImages(client: MediaServer): Promise<void> {
  const n = await retryMediuxImages(client);
  if (!n) return;
  const trigger = "after a pause MediUX asked for";
  await notifyMediuxSweep([report("MediUX artwork", `${n} image${n === 1 ? "" : "s"} added`, trigger)], trigger);
}

/**
 * Once a day (or a week, in that mode), read which sets changed on MediUX and
 * add what the ones you follow gained. A set is looked up when it's in the feed,
 * or when MetaMagic hasn't looked at it yet.
 */
export async function checkMediuxFeed(client: MediaServer, log: FastifyBaseLogger): Promise<void> {
  if (!mediuxAutoSyncEnabled()) return;
  const now = Date.now();
  const replace = mediuxReplaceEnabled();
  const key = serverKey("mediux_feed");
  let state: FeedState = JSON.parse(getAppSetting(key) ?? "null") ?? { from: now, seen: {} };
  // Just turned on: what was replaced before today counts too.
  if (replace && !state.replace) state = { from: now, seen: {} };
  if (state.checkedAt && now - state.checkedAt < (mediuxSyncMode() === "weekly" ? 7 * DAY : DAY)) return;
  state.replace = replace;

  const followed = new Map<string, Set<string>>();
  for (const w of listMediuxWatches()) {
    if (!w.enabled) continue;
    for (const url of [...setUrlsIn(w.yaml), ...setUrlsIn(w.episodesYaml ?? "")]) {
      const id = url.split("/").pop()!;
      followed.set(id, (followed.get(id) ?? new Set()).add(w.ratingKey));
    }
  }
  if (!followed.size) return;
  state.seen = Object.fromEntries(Object.entries(state.seen).filter(([id]) => followed.has(id)));

  // MediUX keeps 14 days. After a longer break, or on a day it cut short, look at every set.
  let all = now - state.from > 12 * DAY;
  const updated = new Map<string, string>();
  // The feed can be an hour behind.
  for (let t = state.from - 2 * HOUR; !all && dayOf(t) <= dayOf(now); t += DAY) {
    const page = await mediuxChangedSets(dayOf(t));
    // Right after midnight today's page may not be there yet. The next check starts with it.
    if (page) for (const s of page.data) updated.set(String(s.id), s.updatedAt);
    all = page ? page.meta.truncated : dayOf(t) !== dayOf(now);
  }

  const changes: MediuxSweepChange[] = [];
  const trigger = "set changed on MediUX";
  let index: LibraryIndex | undefined;
  let failed = 0;
  let done = true;
  for (const [id, ratingKeys] of followed) {
    const change = updated.get(id);
    if (!all && state.seen[id] && !(change && change > state.seen[id])) continue;
    try {
      const watches = [...ratingKeys].flatMap((k) => getMediuxWatch(k) ?? []);
      const set = watches.length ? await getMediuxSet(watches[0].type, id) : undefined;
      for (const w of set ? watches : []) {
        if (await addChanges(client, w, set!, replace, async () => (index ??= await indexByIds(client)))) {
          const detail = "new artwork from its MediUX set";
          setMediuxWatchResult(w.ratingKey, detail);
          changes.push(report(w.title, detail, trigger));
        }
      }
      // A deleted set counts as looked at too: its artwork stays.
      state.seen[id] = set?.updatedAt ?? change ?? new Date(now).toISOString();
    } catch (err) {
      log.warn({ err, set: id }, "couldn't check a MediUX set");
      // After a few in a row it isn't the set: MediUX or the server is away.
      if (err instanceof MediuxBusyError || ++failed === 3) {
        done = false;
        break;
      }
      delete state.seen[id]; // so the next check looks at it again
    }
    setAppSetting(key, JSON.stringify(state));
  }
  // Otherwise the next tick carries on with the sets that are left.
  if (done) setAppSetting(key, JSON.stringify({ ...state, from: now, checkedAt: now }));
  await notifyMediuxSweep(changes, trigger);
}

/** Apply what `set` has that the remembered copy doesn't. True when the library changed. */
async function addChanges(
  client: MediaServer,
  watch: MediuxWatchFull,
  set: ApiSet,
  replace: boolean,
  index: () => Promise<LibraryIndex>,
): Promise<boolean> {
  let applied = false;
  const slots: [MediuxSetSlot, string, MediuxPart][] = [
    ["main", watch.yaml, mainSetPart(watch)],
    ["episodes", watch.episodesYaml ?? "", "episodes"],
  ];
  for (const [slot, yaml, part] of slots) {
    const pieces = setsIn(yaml);
    for (const [i, piece] of pieces.entries()) {
      if (!extractSetUrl(piece).url?.endsWith(`/${set.id}`)) continue;
      const found = setChanges(piece, set, watch, part, replace);
      if (!found) continue;
      const results = await applyMediux(client, found.changed, undefined, "all", { update: true, index: await index() });
      applied ||= results.some((r) => r.applied);
      pieces[i] = found.merged;
    }
    updateMediuxWatchYaml(watch.ratingKey, slot, yaml, joinSets(pieces));
  }
  return applied;
}

/**
 * Compare a remembered set with what MediUX has now, for the kinds of artwork
 * taken from it. Images that are gone stay remembered.
 * shortcut: a kind the set didn't have at first (its first title cards, say)
 * isn't picked up, because the YAML doesn't tell "had none" from "not wanted".
 */
export function setChanges(
  yaml: string,
  set: ApiSet,
  watch: Pick<MediuxWatchFull, "type" | "tmdbId" | "title">,
  part: MediuxPart,
  replace: boolean,
): { changed: string; merged: string } | undefined {
  // Links from before MediUX moved could point at another title's set by now.
  const title = watch.type === "show" ? set.show : set.collection;
  if (!watch.tmdbId || String(title?.id) !== watch.tmdbId) return undefined;

  const kinds = partKinds(part).filter((k) => hasPart(yaml, [k]));
  if (!kinds.length) return undefined;
  const merged = parseMediuxYaml(yaml);
  const option = setToOption(set, {
    type: watch.type,
    tmdbId: watch.tmdbId,
    title: merged.collections[0]?.name ?? watch.title,
  });
  if (!option || !hasPart(option.yaml, kinds)) return undefined;
  const now = filterSet(parseMediuxYaml(option.yaml), kinds);
  // Pasted for several titles at once: no telling which one this is.
  if (watch.type === "show" ? merged.entries.length !== 1 : merged.collections.length > 1) return undefined;

  const isNew = (was: string | undefined, is: string | undefined) => {
    if (!is || !was) return !!is;
    const image = mediuxImageId(was);
    return replace && !!image && image !== mediuxImageId(is);
  };
  type Art = { urlPoster?: string; urlBackground?: string };
  const takeArt = (was: Art, is: Art): Art => {
    const art: Art = {};
    if (isNew(was.urlPoster, is.urlPoster)) art.urlPoster = was.urlPoster = is.urlPoster;
    if (isNew(was.urlBackground, is.urlBackground)) art.urlBackground = was.urlBackground = is.urlBackground;
    return art;
  };

  const changed: MediuxSet = { entries: [], collections: [] };
  for (const is of now.collections) {
    let was = merged.collections[0];
    if (!was) merged.collections.push((was = { name: is.name }));
    const art = takeArt(was, is);
    if (Object.keys(art).length) changed.collections.push({ name: was.name, ...art });
  }
  for (const is of now.entries) {
    // Pasted sets have bare ids, and a show's is its TVDb id.
    let was: MediuxEntry | undefined =
      watch.type === "show"
        ? merged.entries[0]
        : merged.entries.find((e) => e.id.replace("movie-", "") === is.id.replace("movie-", ""));
    if (!was) merged.entries.push((was = { id: is.id, seasons: {} }));
    const entry: MediuxEntry = { id: was.id, ...takeArt(was, is), seasons: {} };
    for (const [n, season] of Object.entries(is.seasons)) {
      const had = (was.seasons[n] ??= { episodes: {} });
      const art = takeArt(had, season);
      const episodes = Object.fromEntries(Object.entries(season.episodes).filter(([e, url]) => isNew(had.episodes[e], url)));
      Object.assign(had.episodes, episodes);
      if (art.urlPoster || Object.keys(episodes).length) entry.seasons[n] = { ...art, episodes };
    }
    if (entry.urlPoster || entry.urlBackground || Object.keys(entry.seasons).length) changed.entries.push(entry);
  }
  if (!changed.collections.length && !changed.entries.length) return undefined;
  const { url } = extractSetUrl(yaml);
  return { changed: setToYaml(changed, url), merged: setToYaml(merged, url) };
}
