import type { FastifyBaseLogger } from "fastify";
import type { Rule } from "@metamagic/shared";
import type { MediaServer } from "./media-server.js";
import { PlexError } from "./plex.js";
import { mapLimit } from "./map-limit.js";
import {
  clearMediuxWatchSlot,
  getAppSetting,
  getMediuxWatch,
  listMediuxWatches,
  recordMediuxWatchSync,
  serverKey,
  setAppSetting,
  setMediuxWatchResult,
  setMediuxWatchSignature,
  upsertMediuxWatch,
  type MediuxSetSlot,
  type MediuxWatchFull,
} from "./db.js";
import {
  applyMediux,
  extractSetUrl,
  hasPart,
  rememberAlongside,
  type MediuxPart,
  type ProgressReporter,
} from "./mediux.js";
import { evaluateRule } from "./rules.js";
import { resolveTmdbCollection } from "./collection-match.js";
import { recordActivity } from "./activity.js";
import { notifyMediuxSweep, type MediuxSweepChange } from "./notify.js";
import type { MediuxKind, MediuxMatch, MediuxSyncMode, RuleChange } from "@metamagic/shared";

const SCHEDULE_INTERVALS: Record<Exclude<MediuxSyncMode, "detect">, number> = {
  hourly: 60 * 60 * 1000,
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000,
};

export function mediuxAutoSyncEnabled(): boolean {
  return getAppSetting(serverKey("mediux_autosync")) === "true";
}

/** Whether artwork that its creator replaced is swapped too. */
export function mediuxReplaceEnabled(): boolean {
  return getAppSetting(serverKey("mediux_replace")) === "true";
}

export function mediuxSyncMode(): MediuxSyncMode {
  const v = getAppSetting(serverKey("mediux_sync_mode"));
  return v === "hourly" || v === "daily" || v === "weekly" ? v : "detect";
}

/** When the scheduler last ran an auto-sync sweep (any mode). */
export function mediuxLastCheckedAt(): number | undefined {
  const v = getAppSetting(serverKey("mediux_last_check"));
  return v ? Number(v) : undefined;
}

/**
 * A cheap fingerprint of "has anything changed that could need a re-sync".
 * - shows: each season with its episode count ("show2:1x10,2x8") — a new
 *   season *or* a new episode flips it, from the single seasons listing
 * - collections: the collection's size + its library's total (on Jellyfin: every movie library's) (a new movie
 *   anywhere in the library flips it, which is when we re-check membership)
 */
export async function computeSignature(
  client: MediaServer,
  watch: { ratingKey: string; type: "collection" | "show" },
): Promise<string> {
  if (watch.type === "show") {
    const seasons = await client.children(watch.ratingKey);
    if (seasons.length === 0) await client.item(watch.ratingKey); // throws when the show is gone
    const parts = seasons.map((s) => `${s.index ?? s.ratingKey}x${s.leafCount ?? 0}`).sort();
    return `show2:${parts.join(",")}`;
  }
  const children = await client.collectionChildren(watch.ratingKey);
  const item = await client.item(watch.ratingKey);
  let total = 0;
  if (item.librarySectionId) {
    const page = await client.sectionItems(item.librarySectionId, { offset: 0, limit: 1 });
    total = page.totalSize;
  } else if (client.kind === "jellyfin") {
    const movies = (await client.sections()).filter((s) => s.type === "movie");
    for (const s of movies) total += await client.sectionCount(s.id);
  }
  return `coll:${children.length}:${total}`;
}

/** Collection size from a "coll:" signature; 0 for any other. */
const memberCount = (sig: string | undefined) => Number(sig?.match(/^coll:(\d+):/)?.[1] ?? 0);

/** The collection/show a picker scope tracks sets for (a season → its show). */
export interface WatchTarget {
  ratingKey: string;
  type: "collection" | "show";
  title: string;
  thumb?: string;
  tmdbId?: string;
}

/**
 * Resolve a picker scope to the collection or show whose MediUX sets are
 * remembered. Season scopes map to their parent show; movies (and anything
 * else) have no franchise-level target, so they resolve to undefined.
 */
export async function resolveWatchTarget(
  client: MediaServer,
  scopeRatingKey: string,
  scopeType: "collection" | "show" | "season" | "movie" | undefined,
): Promise<WatchTarget | undefined> {
  const item = await client.item(scopeRatingKey).catch(() => undefined);
  if (!item) return undefined;
  const effectiveType = scopeType ?? item.type;

  if (effectiveType === "collection") {
    const children = await client.collectionChildren(scopeRatingKey).catch(() => []);
    const resolved = await resolveTmdbCollection(scopeRatingKey, item.title, children).catch(
      () => undefined,
    );
    return {
      ratingKey: scopeRatingKey,
      type: "collection",
      title: item.title,
      thumb: item.thumb,
      tmdbId: resolved ? String(resolved.id) : undefined,
    };
  }
  if (effectiveType === "show") {
    return { ratingKey: scopeRatingKey, type: "show", title: item.title, thumb: item.thumb, tmdbId: item.tmdbId };
  }
  if (effectiveType === "season" && item.parentRatingKey) {
    const show = await client.item(item.parentRatingKey).catch(() => undefined);
    if (!show) return undefined;
    return { ratingKey: show.ratingKey, type: "show", title: show.title, thumb: show.thumb, tmdbId: show.tmdbId };
  }
  return undefined;
}

/** Season → episode count from a "show2:" signature; undefined for any other. */
function parseShowSignature(sig: string | undefined): Map<string, number> | undefined {
  if (!sig?.startsWith("show2:")) return undefined;
  const map = new Map<string, number>();
  for (const part of sig.slice("show2:".length).split(",")) {
    const [season, count] = part.split("x");
    if (season) map.set(season, Number(count) || 0);
  }
  return map;
}

/**
 * Seasons that gained episodes (or are new) between two show signatures, so
 * auto-sync can re-apply just those. Undefined when either signature can't be
 * compared — the caller then re-applies everything.
 */
export function changedSeasons(before: string | undefined, after: string): string[] | undefined {
  const a = parseShowSignature(before);
  const b = parseShowSignature(after);
  if (!a || !b) return undefined;
  return [...b].filter(([season, count]) => count > (a.get(season) ?? -1)).map(([s]) => s);
}

/**
 * Remember (or refresh) a MediUX set applied to a collection or show so it can
 * be re-applied automatically later. A show has two slots — `main` (show &
 * season posters) and `episodes` (episode title cards only) — so sets that
 * MediUX uploaders publish separately can both be tracked. `parts` is what was
 * taken from the set; earlier sets are kept for the kinds this one didn't bring.
 */
export async function rememberMediuxSet(
  client: MediaServer,
  scopeRatingKey: string,
  scopeType: "collection" | "show" | "season" | "movie" | undefined,
  yaml: string,
  slot: MediuxSetSlot = "main",
  parts?: MediuxKind[],
): Promise<void> {
  const target = await resolveWatchTarget(client, scopeRatingKey, scopeType);
  if (!target) return;
  // Episode cards only exist on shows.
  const effectiveSlot = target.type === "show" ? slot : "main";
  const setUrl = extractSetUrl(yaml).url;
  const signature = await computeSignature(client, target).catch(() => undefined);
  const remembered =
    effectiveSlot === "main"
      ? rememberAlongside(yaml, parts, getMediuxWatch(target.ratingKey)?.yaml ?? "")
      : yaml;
  upsertMediuxWatch({ ...target, yaml: remembered, setUrl, signature, slot: effectiveSlot });
  // Title cards picked together with other artwork replace a separate card set.
  if (effectiveSlot === "main" && parts?.includes("card") && hasPart(yaml, ["card"])) {
    clearMediuxWatchSlot(target.ratingKey, "episodes");
  }
}

/**
 * The part of a show's main set to apply: everything, unless a separate
 * episode-card set is tracked — then its own cards are skipped so the two
 * sets don't fight over the same episodes.
 */
export function mainSetPart(watch: { episodesYaml?: string } | undefined): MediuxPart {
  return watch?.episodesYaml ? "posters" : "all";
}

/** The part a new apply should use, given the show's currently tracked sets. */
export function partForSlot(slot: MediuxSetSlot, targetRatingKey: string | undefined): MediuxPart {
  if (slot === "episodes") return "episodes";
  return targetRatingKey ? mainSetPart(getMediuxWatch(targetRatingKey)) : "all";
}

/**
 * Re-apply every set a show tracks: the main set (minus its episode cards when
 * a separate card set exists), then the episode-card set — so the card set
 * always wins for episode cards.
 */
async function applyShowSets(
  client: MediaServer,
  watch: MediuxWatchFull,
  report?: ProgressReporter<MediuxMatch>,
  onlySeasons?: string[],
): Promise<void> {
  const scope = onlySeasons ? { onlySeasons } : {};
  const mainPart = mainSetPart(watch);
  if (watch.yaml.trim() && hasPart(watch.yaml, mainPart)) {
    if (watch.episodesYaml) report?.log("• show & season posters set");
    await applyMediux(client, watch.yaml, report, mainPart, scope);
  }
  if (watch.episodesYaml) {
    report?.log("• episode title cards set");
    await applyMediux(client, watch.episodesYaml, report, "episodes", scope);
  }
}

/** Build the transient collection-sync rule a watch stands in for. */
function watchRule(watch: MediuxWatchFull, sectionId: string): Rule {
  return {
    id: 0,
    name: `MediUX sync — ${watch.title}`,
    enabled: true,
    requireApproval: false,
    sectionId,
    source: {
      kind: "tmdb-collection",
      tmdbCollectionId: Number(watch.tmdbId),
      tmdbCollectionName: watch.title,
    },
    collectionTitle: watch.title,
    collectionRatingKey: watch.ratingKey,
    addMatching: true,
    removeStrays: false,
    keepOrder: false,
    mediuxYaml: watch.yaml,
    schedule: "manual",
  };
}

export interface SyncOutcome {
  /**
   * Whether something actually happened worth reporting. In detect mode a
   * collection that gained no new members is `false`, so unrelated library
   * growth no longer spams the timeline/Discord for every tracked item.
   */
  changed: boolean;
  added: number;
  /** Human-readable summary for the timeline / job feed. */
  result: string;
}

/**
 * Sync one watch: for collections, add any newly-owned franchise films and
 * re-apply the set to them (via the rules engine); for shows, re-apply the set
 * so new seasons/episode cards get their art. `force` re-applies even when a
 * collection gained no new members (used by "Run now").
 */
export async function syncWatch(
  client: MediaServer,
  watch: MediuxWatchFull,
  opts: {
    force: boolean;
    report?: ProgressReporter<MediuxMatch>;
    /** Shows: re-apply only these seasons (auto-sync); everything when unset. */
    onlySeasons?: string[];
  },
): Promise<SyncOutcome> {
  const log = (line: string) => opts.report?.log(line);

  if (watch.type === "show") {
    // Auto-sync: only the seasons that gained episodes. Nothing new (e.g. an
    // episode was deleted) means nothing to re-apply.
    if (opts.onlySeasons && opts.onlySeasons.length === 0) {
      return { changed: false, added: 0, result: "no change" };
    }
    opts.report?.setCurrent(`Re-applying “${watch.title}” artwork…`);
    await applyShowSets(client, watch, opts.report, opts.onlySeasons);
    const which = opts.onlySeasons
      ? `season${opts.onlySeasons.length === 1 ? "" : "s"} ${opts.onlySeasons.join(", ")}`
      : "artwork";
    return { changed: true, added: 0, result: `${which} re-applied` };
  }

  // Collection: keep membership complete, then the engine re-applies the set to
  // whatever it added. Falls back to a plain re-apply if the TMDb link is
  // unknown (so "Run now" still restyles the existing members).
  const item = await client.item(watch.ratingKey).catch(() => undefined);
  // A Jellyfin collection belongs to no library.
  const sectionId = item?.librarySectionId ?? (item && client.kind === "jellyfin" ? "" : undefined);

  if (watch.tmdbId && sectionId !== undefined) {
    const rule = watchRule(watch, sectionId);
    // evaluateRule reports RuleChanges; surface each added film in the same
    // job feed as MediUX results so "Run now" shows what it added.
    const ruleReport: ProgressReporter<RuleChange> | undefined = opts.report && {
      setCurrent: (l) => opts.report!.setCurrent(l),
      log: (l) => opts.report!.log(l),
      push: (rc) =>
        opts.report!.push({
          id: rc.ratingKey,
          kind: "item",
          title: rc.title,
          ratingKey: rc.ratingKey,
          thumb: rc.thumb,
          hasPoster: false,
          hasBackground: false,
          seasonCount: 0,
          episodeCount: 0,
          applied: true,
        }),
    };
    const evaluation = await evaluateRule(client, rule, { dryRun: false, report: ruleReport });
    const added = evaluation.toAdd.length;
    if (added > 0) return { changed: true, added, result: `added ${added}, artwork re-applied` };
    if (opts.force) {
      log("• re-applying the MediUX set to existing members");
      await applyMediux(client, watch.yaml, opts.report);
      return { changed: true, added: 0, result: "artwork re-applied" };
    }
    // Detect mode, nothing new joined the collection — no work, nothing to say.
    return { changed: false, added: 0, result: "no change" };
  }

  // No TMDb link: we can't tell what (if anything) is new, so only re-apply on
  // an explicit force (manual/scheduled) — never spam on unrelated library growth.
  if (opts.force) {
    await applyMediux(client, watch.yaml, opts.report);
    return { changed: true, added: 0, result: "artwork re-applied" };
  }
  return { changed: false, added: 0, result: "no change" };
}

/**
 * Scheduler entry point. A watch is synced when its fingerprint changed: right
 * away in `detect` mode, at most once per interval in a scheduled mode. Nothing
 * is re-applied on a timer, because a MediUX image never changes at its link.
 * Items that turn out not to have changed advance their signature silently — no
 * timeline entry, no Discord ping. Everything that did change is logged to the
 * timeline individually and reported to Discord as a single batched message.
 */
export async function runMediuxAutoSync(client: MediaServer, log: FastifyBaseLogger): Promise<void> {
  // The scheduler and the watcher both call this; overlapping sweeps would
  // download the same images twice. Whatever this one misses, the next tick gets.
  if (sweeping || !mediuxAutoSyncEnabled()) return;
  sweeping = true;
  try {
    await sweep(client, log);
  } finally {
    sweeping = false;
  }
}

let sweeping = false;

async function sweep(client: MediaServer, log: FastifyBaseLogger): Promise<void> {
  const mode = mediuxSyncMode();
  const now = Date.now();
  setAppSetting(serverKey("mediux_last_check"), String(now));

  const triggerLabel = mode === "detect" ? "detected a change" : `${mode} schedule`;
  const changes: MediuxSweepChange[] = [];

  const watches = listMediuxWatches().filter((w) => w.enabled);
  const signatures = await mapLimit(watches, 4, (w) =>
    computeSignature(client, w).catch((err: unknown) => ({ err })),
  );

  for (const [i, watch] of watches.entries()) {
    const current = signatures[i];
    if (typeof current !== "string") {
      // Say so once when it was removed. Anything else gets another try next tick.
      const { err } = current;
      const gone = "No longer in your library";
      if (err instanceof PlexError && err.status === 404 && watch.lastResult !== gone) {
        setMediuxWatchResult(watch.ratingKey, gone);
      }
      continue;
    }

    // Upgrading from the old season-only show fingerprint: adopt the new one
    // quietly instead of re-syncing every tracked show at once.
    if (watch.lastSignature?.startsWith("show:") && current.startsWith("show2:")) {
      setMediuxWatchSignature(watch.ratingKey, current);
      watch.lastSignature = current;
    }

    const changed = !watch.lastSignature || current !== watch.lastSignature;
    const due =
      mode === "detect" || !watch.lastSyncedAt || now - watch.lastSyncedAt >= SCHEDULE_INTERVALS[mode];
    if (!changed || !due) continue;

    try {
      const outcome = await syncWatch(client, watch, {
        // A schedule also restyles a collection that got new members some other way.
        force: mode !== "detect" && memberCount(current) > memberCount(watch.lastSignature),
        // A show: just the seasons that gained episodes.
        onlySeasons: watch.type === "show" ? changedSeasons(watch.lastSignature, current) : undefined,
      });
      const after = await computeSignature(client, watch).catch(() => current);
      recordMediuxWatchSync(watch.ratingKey, after, outcome.changed ? outcome.result : "no change");
      // Only surface items that actually changed — a collection that just saw an
      // unrelated library addition (its section total ticked up, but no new
      // franchise film joined it) advances its signature quietly.
      if (outcome.changed) {
        log.info({ ratingKey: watch.ratingKey, title: watch.title, mode }, "mediux auto-sync");
        recordActivity(
          {
            kind: "mediux-sync",
            title: watch.title,
            detail: outcome.result,
            status: "ok",
            trigger: triggerLabel,
          },
          { notify: false },
        );
        changes.push({ title: watch.title, detail: outcome.result, status: "ok" });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "sync failed";
      recordMediuxWatchSync(watch.ratingKey, watch.lastSignature, `Error: ${message}`);
      recordActivity(
        {
          kind: "mediux-sync",
          title: watch.title,
          detail: message,
          status: "error",
          trigger: triggerLabel,
        },
        { notify: false },
      );
      changes.push({ title: watch.title, detail: message, status: "error" });
      log.error({ err, ratingKey: watch.ratingKey }, "mediux auto-sync failed");
    }
  }

  await notifyMediuxSweep(changes, triggerLabel);
}
