import type {
  LibraryType,
  Rule,
  RuleChange,
  RuleDiff,
  RuleEvaluation,
  RuleRun,
  RuleSource,
} from "@metamagic/shared";
import type { MediaServer } from "./media-server.js";
import { PlexError } from "./plex.js";
import {
  applyMediux,
  copyIn,
  indexByIds,
  type LibraryIndex,
  type ProgressReporter,
} from "./mediux.js";
import { readList, type ListTitle } from "./lists.js";
import { discoverByKeyword, getTmdbCollectionParts } from "./tmdb.js";
import {
  deleteRun,
  listPendingRuns,
  recordRuleOutcome,
  recordRun,
  setRuleCollectionKey,
} from "./db.js";
import { count } from "./count.js";
import { notifyRuleRun } from "./notify.js";

/** The titles a rule's source says belong in the collection. */
async function resolveSource(source: RuleSource, type: LibraryType): Promise<ListTitle[]> {
  if (source.kind === "list") return readList(source.listId, type);
  // Franchises and keywords only cover movies.
  if (type !== "movie") return [];
  if (source.kind === "tmdb-keyword") {
    return (await discoverByKeyword(source.keywordId)).map((r) => ({ ...r, type }));
  }
  const collection = await getTmdbCollectionParts(source.tmdbCollectionId);
  if (!collection) {
    throw new PlexError(`TMDb collection ${source.tmdbCollectionId} could not be loaded.`, 502);
  }
  return collection.parts.map((p) => ({ ...p, type }));
}

export function describeSource(source: RuleSource): string {
  if (source.kind === "list") return `list “${source.listName}”`;
  return source.kind === "tmdb-collection"
    ? `TMDb collection “${source.tmdbCollectionName}”`
    : `TMDb keyword “${source.keywordName}”`;
}

export interface EvaluateOptions {
  dryRun: boolean;
  report?: ProgressReporter<RuleChange>;
  /** A library scan to use instead of a fresh one. */
  index?: LibraryIndex;
}

const sameTitle = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The collection a rule fills: the one it used before, or else one that already
 * has the rule's title. Undefined when it has yet to be made.
 */
async function ruleCollection(
  client: MediaServer,
  rule: Rule,
): Promise<{ ratingKey: string; children: RuleChange[] } | undefined> {
  const known = rule.collectionRatingKey;
  if (known) {
    try {
      const children = await client.collectionChildren(known);
      // An empty answer can also mean that it's gone; item() tells the two apart.
      if (children.length === 0) await client.item(known);
      return { ratingKey: known, children };
    } catch (err) {
      // Only "not found" means it was deleted. A timeout must not make a second one.
      if (!(err instanceof PlexError && err.status === 404)) throw err;
    }
  }
  const match = (await client.collections(rule.sectionId)).find((c) =>
    sameTitle(c.title, rule.collectionTitle),
  );
  if (!match) return undefined;
  if (match.smart) {
    throw new PlexError(
      `“${match.title}” is a smart collection, which fills itself. Use another name.`,
      400,
    );
  }
  setRuleCollectionKey(rule.id, match.ratingKey);
  return { ratingKey: match.ratingKey, children: await client.collectionChildren(match.ratingKey) };
}

/**
 * Core of the rules engine. Resolves the rule's source to a set of titles,
 * intersects that with the library, diffs it against the target collection and
 * (unless dryRun) applies the difference.
 *
 * Preview and real runs share this single code path so they can't drift.
 */
export async function evaluateRule(
  client: MediaServer,
  rule: Rule,
  { dryRun, report, index }: EvaluateOptions,
): Promise<RuleEvaluation & RuleDiff> {
  const log = (line: string) => report?.log(line);
  // A tracked Jellyfin collection has no library of its own: it looks in all of them.
  const section = rule.sectionId
    ? (await client.sections()).find((s) => s.id === rule.sectionId)
    : ({ title: "your libraries", type: "movie" } as const);
  if (!section) throw new PlexError("The rule's library is no longer there. Pick another one.", 404);

  report?.setCurrent(`Reading the ${describeSource(rule.source)}…`);
  const sourceTitles = await resolveSource(rule.source, section.type);
  log(`• ${describeSource(rule.source)} has ${count(sourceTitles.length, section.type)}`);

  report?.setCurrent(`Scanning ${section.title}…`);
  const library = index ?? (await indexByIds(client, rule.sectionId || undefined));

  // Which of the source's titles do we actually own?
  const owned = new Map<string, RuleChange>();
  const missingFromLibrary: ListTitle[] = [];
  for (const t of sourceTitles) {
    const hit = copyIn(library, rule.sectionId, section.type, t.tmdbId, t.tvdbId);
    if (!hit) {
      missingFromLibrary.push(t);
    } else if (!owned.has(hit.ratingKey)) {
      owned.set(hit.ratingKey, {
        ratingKey: hit.ratingKey,
        title: hit.title,
        year: t.year,
        thumb: hit.thumb,
      });
    }
  }
  log(`• ${owned.size} in ${section.title}, ${missingFromLibrary.length} not in it`);

  // Current collection membership (may not exist yet)
  const collection = await ruleCollection(client, rule);
  const existing: RuleChange[] = (collection?.children ?? []).map((c) => ({
    ratingKey: c.ratingKey,
    title: c.title,
    year: c.year,
    thumb: c.thumb,
  }));
  const existingKeys = new Set(existing.map((e) => e.ratingKey));

  const toAdd = rule.addMatching
    ? [...owned.values()].filter((o) => !existingKeys.has(o.ratingKey))
    : [];
  // A Jellyfin collection can also hold titles from libraries this rule doesn't look at.
  const here =
    client.kind === "jellyfin" && rule.sectionId
      ? new Set([...library.values()].flatMap((i) => (i.sectionId === rule.sectionId ? i.ratingKey : [])))
      : undefined;
  // A source that comes back empty is far likelier broken than truly empty.
  const toRemove =
    rule.removeStrays && sourceTitles.length > 0
      ? existing.filter((e) => !owned.has(e.ratingKey) && (!here || here.has(e.ratingKey)))
      : [];
  const order = rule.keepOrder ? [...owned.keys()] : undefined;

  if (sourceTitles.length === 0) log("• nothing is taken out while the source is empty");
  log(`• ${toAdd.length} to add, ${toRemove.length} to remove`);

  const evaluation: RuleEvaluation & RuleDiff = {
    ruleId: rule.id,
    ruleName: rule.name,
    collectionTitle: rule.collectionTitle,
    toAdd,
    toRemove,
    order,
    missingFromLibrary: missingFromLibrary.map((m) => ({
      tmdbId: m.tmdbId,
      title: m.title,
      year: m.year,
      posterUrl: m.posterUrl,
    })),
    applied: false,
  };

  if (dryRun) {
    log("• nothing changed yet");
    return evaluation;
  }
  if (toAdd.length === 0 && toRemove.length === 0) {
    // The same titles can still have swapped places on the list.
    if (order && collection) await client.setCollectionOrder(collection.ratingKey, order);
    return evaluation;
  }

  await applyChanges(client, rule, { toAdd, toRemove, order }, report);
  evaluation.applied = true;
  return evaluation;
}

/** Apply a previously computed diff (used by real runs and by approvals). */
export async function applyChanges(
  client: MediaServer,
  rule: Rule,
  { toAdd, toRemove, order }: RuleDiff,
  report?: ProgressReporter<RuleChange>,
): Promise<void> {
  const log = (line: string) => report?.log(line);
  let key = (await ruleCollection(client, rule))?.ratingKey;

  if (!key) {
    if (toAdd.length === 0) return;
    report?.setCurrent(`Creating collection “${rule.collectionTitle}”…`);
    const sections = await client.sections();
    const section = sections.find((s) => s.id === rule.sectionId);
    if (!section) throw new PlexError(`Library section ${rule.sectionId} not found`, 404);
    const created = await client.createCollection(
      rule.sectionId,
      section.type,
      rule.collectionTitle,
      toAdd.map((a) => a.ratingKey),
    );
    key = created.ratingKey;
    setRuleCollectionKey(rule.id, key);
    log(`✓ created collection “${rule.collectionTitle}” with ${count(toAdd.length, "item")}`);
    for (const a of toAdd) report?.push(a);
  } else if (toAdd.length > 0) {
    report?.setCurrent(`Adding ${count(toAdd.length, "item")} to “${rule.collectionTitle}”…`);
    await client.addToCollection(
      key,
      toAdd.map((a) => a.ratingKey),
    );
    for (const a of toAdd) {
      log(`✓ added ${a.title}${a.year ? ` (${a.year})` : ""}`);
      report?.push(a);
    }
  }

  for (const r of toRemove) {
    report?.setCurrent(`Removing ${r.title}…`);
    try {
      await client.removeFromCollection(key, r.ratingKey);
      log(`✓ removed ${r.title}${r.year ? ` (${r.year})` : ""}`);
    } catch (err) {
      log(`✗ could not remove ${r.title} — ${err instanceof Error ? err.message : "failed"}`);
    }
  }

  if (order) {
    report?.setCurrent("Putting them in the list's order…");
    await client.setCollectionOrder(key, order);
  }

  // Re-apply the rule's MediUX set so new arrivals get their artwork too.
  if (rule.mediuxYaml && toAdd.length > 0) {
    report?.setCurrent("Re-applying MediUX artwork…");
    log("• re-applying the rule's MediUX set");
    try {
      await applyMediux(client, rule.mediuxYaml, {
        setCurrent: (l) => report?.setCurrent(l),
        push: () => {},
        log,
      });
    } catch (err) {
      log(`✗ MediUX re-apply failed — ${err instanceof Error ? err.message : "failed"}`);
    }
  }
}

/** Runs in progress. A second click joins the first run instead of doubling its work. */
const running = new Map<number, Promise<RuleRun>>();

/** Run a rule end to end, recording history and notifying. */
export function runRule(...args: Parameters<typeof runRuleOnce>): Promise<RuleRun> {
  const { id } = args[1];
  const run = running.get(id) ?? runRuleOnce(...args).finally(() => running.delete(id));
  running.set(id, run);
  return run;
}

async function runRuleOnce(
  client: MediaServer,
  rule: Rule,
  trigger: "manual" | "schedule",
  report?: ProgressReporter<RuleChange>,
  index?: LibraryIndex,
): Promise<RuleRun> {
  const startedAt = Date.now();
  const lines: string[] = [];
  const capture: ProgressReporter<RuleChange> = {
    setCurrent: (l) => report?.setCurrent(l),
    push: (r) => report?.push(r),
    log: (l) => {
      lines.push(l);
      report?.log(l);
    },
  };

  try {
    // Rules that need approval always evaluate dry first.
    const evaluation = await evaluateRule(client, rule, {
      dryRun: rule.requireApproval,
      report: capture,
      index,
    });

    const { toAdd, toRemove, order } = evaluation;
    // Whatever was waiting for an answer is out of date once the rule runs again.
    const waiting = listPendingRuns(rule.id);
    const [latest] = waiting;
    const keys = (d: RuleDiff) => [d.toAdd, d.toRemove].map((l) => l.map((c) => c.ratingKey));
    const sameAsk =
      rule.requireApproval &&
      latest?.pending &&
      JSON.stringify(keys(latest.pending)) === JSON.stringify(keys(evaluation));
    for (const old of waiting) if (!(sameAsk && old === latest)) deleteRun(old.id);

    const changed = toAdd.length > 0 || toRemove.length > 0;
    if (!changed) {
      recordRuleOutcome(rule.id, "No changes");
      return recordRun({
        ruleId: rule.id,
        ruleName: rule.name,
        startedAt,
        status: "no-changes",
        trigger,
        addedCount: 0,
        removedCount: 0,
        log: lines,
      });
    }

    if (rule.requireApproval) {
      capture.log("• waiting for your approval in Activity");
      recordRuleOutcome(rule.id, `${count(toAdd.length + toRemove.length, "change")} awaiting approval`);
      // Asking the same thing again every day would only be noise.
      if (sameAsk) return latest;
      const run = recordRun({
        ruleId: rule.id,
        ruleName: rule.name,
        startedAt,
        status: "pending",
        trigger,
        addedCount: toAdd.length,
        removedCount: toRemove.length,
        log: lines,
        pending: { toAdd, toRemove, order },
      });
      await notifyRuleRun(run, rule);
      return run;
    }

    recordRuleOutcome(rule.id, `Added ${toAdd.length}, removed ${toRemove.length}`);
    const run = recordRun({
      ruleId: rule.id,
      ruleName: rule.name,
      startedAt,
      status: "applied",
      trigger,
      addedCount: toAdd.length,
      removedCount: toRemove.length,
      log: lines,
    });
    await notifyRuleRun(run, rule);
    return run;
  } catch (err) {
    const message = err instanceof Error ? err.message : "Rule failed";
    lines.push(`✗ ${message}`);
    recordRuleOutcome(rule.id, `Error: ${message}`);
    const run = recordRun({
      ruleId: rule.id,
      ruleName: rule.name,
      startedAt,
      status: "error",
      trigger,
      addedCount: 0,
      removedCount: 0,
      error: message,
      log: lines,
    });
    await notifyRuleRun(run, rule);
    return run;
  }
}
