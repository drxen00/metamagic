import type { FastifyInstance } from "fastify";
import {
  actorAutomationSchema,
  chartAutomationSchema,
  seasonalAutomationSchema,
  automationSettingsSchema,
  autoAddExistingSchema,
  createScannedSchema,
  discordSettingsInputSchema,
  franchiseAutoCreateSchema,
  studioAutomationSchema,
  mediuxSyncSettingsSchema,
  mediuxWatchUpdateSchema,
  ruleInputSchema,
  type ActivityEvent,
  type AutomationPresets,
  type CollectionSuggestions,
  type AutomationSettings,
  type CompanyOption,
  type PersonOption,
  type DiscordEvents,
  type DiscordSettings,
  type LibraryScanResult,
  type ListOption,
  type MediuxMatch,
  type MediuxSyncState,
  type MediuxTrackedSets,
  type MediuxWatch,
  type Rule,
  type RuleChange,
  type RuleEvaluation,
  type RuleRun,
  type UntrackedCollection,
} from "@metamagic/shared";
import { plexClient, requirePlex } from "./client-store.js";
import { getLibraryIndexCached, setUrlsIn, type LibraryIndex } from "./mediux.js";
import { findLists } from "./lists.js";
import { PlexError } from "./plex.js";
import {
  createRule,
  deleteRule,
  clearMediuxWatchSlot,
  deleteMediuxWatch,
  getMediuxWatch,
  getRule,
  getRun,
  listMediuxWatches,
  listRules,
  listRuns,
  resolveRun,
  serverKey,
  setAppSetting,
  setMediuxWatchEnabled,
  recordMediuxWatchSync,
  getAppSetting,
  updateRule,
} from "./db.js";
import { applyChanges, evaluateRule, runRule } from "./rules.js";
import {
  computeSignature,
  mediuxAutoSyncEnabled,
  mediuxLastCheckedAt,
  mediuxReplaceEnabled,
  mediuxSyncMode,
  resolveWatchTarget,
  syncWatch,
} from "./mediux-sync.js";
import { listActivity, recordActivity } from "./activity.js";
import {
  automationsLastRunAt,
  getAutoAddExisting,
  getFranchiseAutoCreate,
  getActorAutomation,
  inTurn,
  managedCollectionTitles,
  getChartAutomation,
  getSeasonalAutomation,
  getStudioAutomation,
  qualifyingCredits,
  runActorAutomation,
  runAutoAddExisting,
  runChartAutomation,
  runFranchiseAutoCreate,
  runSeasonalAutomation,
  runStudioAutomation,
  setActorAutomation,
  setAutoAddExisting,
  setChartAutomation,
  setFranchiseAutoCreate,
  setSeasonalAutomation,
  setStudioAutomation,
} from "./automations.js";
import { scanLibrary } from "./discover.js";
import { getSuggestions, normTitle, titlesByName } from "./actor-suggest.js";
import {
  companyMovieStats,
  personMovieCredits,
  searchCompanies,
  searchKeywords,
  searchPeople,
} from "./tmdb.js";
import { startJob, getJob } from "./jobs.js";
import { getDiscordEvents, getDiscordServers, notifyMediuxSweep, sendTestNotification, type MediuxSweepChange } from "./notify.js";
import { count } from "./count.js";
import { automationsPaused } from "./scheduler.js";

/** Public view of a watch — the stored YAML/fingerprint stay server-side. */
function toWatchSummary(w: ReturnType<typeof listMediuxWatches>[number]): MediuxWatch {
  return {
    ratingKey: w.ratingKey,
    type: w.type,
    title: w.title,
    thumb: w.thumb,
    tmdbId: w.tmdbId,
    setUrl: w.setUrl,
    episodeSetUrl: w.episodeSetUrl,
    hasMainSet: w.hasMainSet,
    hasEpisodeSet: w.hasEpisodeSet,
    enabled: w.enabled,
    lastSyncedAt: w.lastSyncedAt,
    lastResult: w.lastResult,
    createdAt: w.createdAt,
    updatedAt: w.updatedAt,
  };
}

export function registerRuleRoutes(app: FastifyInstance): void {
  // ---------- Rule CRUD ----------

  app.get("/api/rules", async (): Promise<Rule[]> => listRules());

  app.post("/api/rules", async (req): Promise<Rule> => {
    const input = ruleInputSchema.parse(req.body);
    return createRule(input);
  });

  app.put<{ Params: { id: string } }>("/api/rules/:id", async (req, reply) => {
    const input = ruleInputSchema.parse(req.body);
    const old = getRule(Number(req.params.id));
    if (!old) return reply.status(404).send({ error: "Rule not found" });
    // Pointed at another library or collection: let go of the one it used so far.
    const same = old.sectionId === input.sectionId && old.collectionTitle === input.collectionTitle;
    return updateRule(old.id, {
      ...input,
      collectionRatingKey: same ? old.collectionRatingKey : undefined,
    });
  });

  app.delete<{ Params: { id: string } }>("/api/rules/:id", async (req) => {
    deleteRule(Number(req.params.id));
    return { ok: true };
  });

  // ---------- Preview & run ----------

  app.post<{ Params: { id: string } }>(
    "/api/rules/:id/preview",
    async (req, reply): Promise<RuleEvaluation | undefined> => {
      const rule = getRule(Number(req.params.id));
      if (!rule) return reply.status(404).send({ error: "Rule not found" });
      const client = requirePlex();
      return evaluateRule(client, rule, { dryRun: true, index: await getLibraryIndexCached(client) });
    },
  );

  /** Preview an unsaved rule (the create/edit dialog uses this). */
  app.post("/api/rules/preview", async (req): Promise<RuleEvaluation> => {
    const input = ruleInputSchema.parse(req.body);
    const draft: Rule = { ...input, id: 0 };
    const client = requirePlex();
    return evaluateRule(client, draft, { dryRun: true, index: await getLibraryIndexCached(client) });
  });

  app.post<{ Params: { id: string } }>("/api/rules/:id/run", async (req, reply) => {
    const rule = getRule(Number(req.params.id));
    if (!rule) return reply.status(404).send({ error: "Rule not found" });
    const client = requirePlex();
    const job = startJob<RuleChange>("rule-run", async (report) => {
      await runRule(client, rule, "manual", report);
    });
    return { jobId: job.id };
  });

  // ---------- Run history & approvals ----------

  app.get("/api/runs", async (): Promise<RuleRun[]> => listRuns());

  const applying = new Set<number>();

  app.post<{ Params: { id: string } }>("/api/runs/:id/apply", async (req, reply) => {
    const run = getRun(Number(req.params.id));
    if (!run) return reply.status(404).send({ error: "Run not found" });
    if (run.status !== "pending" || !run.pending) {
      return reply.status(400).send({ error: "That run has nothing waiting to apply." });
    }
    const rule = getRule(run.ruleId);
    if (!rule) return reply.status(404).send({ error: "The rule no longer exists." });

    if (applying.has(run.id)) {
      return reply.status(409).send({ error: "Those changes are being applied right now." });
    }
    const client = requirePlex();
    const changes = run.pending;
    applying.add(run.id);
    const job = startJob<RuleChange>("rule-apply", async (report) => {
      try {
        await applyChanges(client, rule, changes, report);
        resolveRun(run.id, "applied", changes.toAdd.length, changes.toRemove.length);
      } finally {
        applying.delete(run.id);
      }
    });
    return { jobId: job.id };
  });

  app.post<{ Params: { id: string } }>("/api/runs/:id/dismiss", async (req, reply) => {
    const run = getRun(Number(req.params.id));
    if (!run) return reply.status(404).send({ error: "Run not found" });
    if (run.status !== "pending" || applying.has(run.id)) {
      return reply.status(400).send({ error: "That run isn't waiting for an answer." });
    }
    resolveRun(run.id, "dismissed");
    return { ok: true };
  });

  // ---------- Discovery ----------

  app.post("/api/discover/collections", async () => {
    const client = requirePlex();
    const job = startJob<LibraryScanResult>("discover", async (report) => {
      await scanLibrary(client, report);
    });
    return { jobId: job.id };
  });

  /** Create a collection straight from a discovery suggestion. */
  app.post("/api/discover/create", async (req, reply) => {
    const { kind, sectionId, title, itemRatingKeys: ratingKeys } = createScannedSchema.parse(req.body);
    const client = requirePlex();
    const sections = await client.sections();
    const section = sections.find((s) => s.id === sectionId);
    if (!section) throw new PlexError(`Library section ${sectionId} not found`, 404);

    // The scan can be a while ago. Plex would make a second one with the same name.
    const existing = await client.collections(sectionId);
    const same = existing.find((c) => normTitle(c.title) === normTitle(title));
    if (same) {
      return reply.status(409).send({ error: `You already have a “${same.title}” collection.` });
    }
    // A film series can have a collection by another name. An actor's or a studio's
    // films may well sit in one too, but that isn't theirs.
    if (kind === "franchise") {
      let shared: Set<string> | undefined;
      for (const it of await client.items(ratingKeys).then((i) => client.withCollections(i)).catch(() => [])) {
        const tags = new Set((it.collections ?? []).map((c) => normTitle(c.tag)));
        shared = shared ? new Set([...shared].filter((t) => tags.has(t))) : tags;
        if (shared.size === 0) break;
      }
      const others = managedCollectionTitles();
      const match = existing.find((c) => shared?.has(normTitle(c.title)) && !others.has(normTitle(c.title)));
      if (match) {
        return reply.status(409).send({
          error: `Those films are already in the “${match.title}” collection.`,
        });
      }
    }

    const created = await client.createCollection(sectionId, section.type, title, ratingKeys);
    recordActivity({
      kind: "collection-created",
      title: `Created collection “${title}”`,
      detail: `${count(ratingKeys.length, "film")}`,
      status: "ok",
      trigger: "manual",
    });
    return created;
  });

  // ---------- Keyword search (rule sources) ----------

  app.get<{ Querystring: { q?: string } }>("/api/tmdb/keywords", async (req) => {
    const q = req.query.q?.trim();
    if (!q) return [];
    return searchKeywords(q);
  });

  /** Lists a rule can follow: from a link, a search, or your own MDBList account. */
  app.get<{ Querystring: { q?: string } }>(
    "/api/lists",
    async (req): Promise<ListOption[]> => findLists(req.query.q?.trim() ?? ""),
  );

  // ---------- Automation settings ----------

  app.get("/api/settings/automations", async (): Promise<AutomationSettings> => ({
    paused: automationsPaused(),
  }));

  app.put("/api/settings/automations", async (req): Promise<AutomationSettings> => {
    const input = automationSettingsSchema.parse(req.body);
    setAppSetting(serverKey("automations_paused"), input.paused ? "true" : "");
    return { paused: automationsPaused() };
  });

  // ---------- Discord notifications ----------

  const discordState = (): DiscordSettings => ({
    configured: !!getAppSetting("discord_webhook_url"),
    events: getDiscordEvents(),
    servers: getDiscordServers(),
  });

  app.get("/api/settings/discord", async (): Promise<DiscordSettings> => discordState());

  app.put("/api/settings/discord", async (req): Promise<DiscordSettings> => {
    const input = discordSettingsInputSchema.parse(req.body);
    if (input.webhookUrl !== undefined) {
      setAppSetting("discord_webhook_url", input.webhookUrl.trim());
    }
    if (input.events) {
      const merged: DiscordEvents = { ...getDiscordEvents(), ...input.events };
      setAppSetting("discord_events", JSON.stringify(merged));
    }
    if (input.servers) {
      setAppSetting("discord_servers", JSON.stringify({ ...getDiscordServers(), ...input.servers }));
    }
    return discordState();
  });

  app.post("/api/settings/discord/test", async (_req, reply) => {
    const url = getAppSetting("discord_webhook_url");
    if (!url) return reply.status(428).send({ error: "Save a Discord webhook URL first." });
    try {
      await sendTestNotification(url);
      return { ok: true };
    } catch {
      return reply.status(502).send({ error: "Discord didn’t accept the message. Check the webhook URL." });
    }
  });

  // ---------- MediUX auto-sync ----------

  const syncState = (): MediuxSyncState => ({
    enabled: mediuxAutoSyncEnabled(),
    mode: mediuxSyncMode(),
    replace: mediuxReplaceEnabled(),
    lastCheckedAt: mediuxLastCheckedAt(),
    watches: listMediuxWatches().map(toWatchSummary),
  });

  app.get("/api/mediux/sync", async (): Promise<MediuxSyncState> => syncState());

  // Collections on the server that aren't tracked by auto-sync yet (no MediUX
  // set applied) — surfaced so the user can apply a set and start syncing them.
  app.get("/api/mediux/untracked", async (): Promise<UntrackedCollection[]> => {
    const client = requirePlex();
    const tracked = new Set(listMediuxWatches().map((w) => w.ratingKey));
    const collections = await client.collections();
    return collections
      .filter((c) => !tracked.has(c.ratingKey))
      .map((c) => ({
        ratingKey: c.ratingKey,
        title: c.title,
        thumb: c.thumb,
        sectionTitle: c.sectionTitle,
        childCount: c.childCount,
      }));
  });

  app.put("/api/mediux/sync", async (req): Promise<MediuxSyncState> => {
    const input = mediuxSyncSettingsSchema.parse(req.body);
    if (input.enabled !== undefined) setAppSetting(serverKey("mediux_autosync"), input.enabled ? "true" : "");
    if (input.mode !== undefined) setAppSetting(serverKey("mediux_sync_mode"), input.mode);
    if (input.replace !== undefined) setAppSetting(serverKey("mediux_replace"), input.replace ? "true" : "");
    return syncState();
  });

  app.put<{ Params: { ratingKey: string } }>(
    "/api/mediux/watches/:ratingKey",
    async (req, reply) => {
      const input = mediuxWatchUpdateSchema.parse(req.body);
      if (!getMediuxWatch(req.params.ratingKey)) {
        return reply.status(404).send({ error: "That MediUX watch no longer exists." });
      }
      setMediuxWatchEnabled(req.params.ratingKey, input.enabled);
      return { ok: true };
    },
  );

  app.delete<{ Params: { ratingKey: string } }>("/api/mediux/watches/:ratingKey", async (req) => {
    deleteMediuxWatch(req.params.ratingKey);
    return { ok: true };
  });

  // Forget just one of a show's sets (main or episode cards). Forgetting the
  // last remaining set removes the watch.
  app.delete<{ Params: { ratingKey: string; slot: string } }>(
    "/api/mediux/watches/:ratingKey/sets/:slot",
    async (req, reply) => {
      const slot = req.params.slot;
      if (slot !== "main" && slot !== "episodes") {
        return reply.status(400).send({ error: "Unknown set. Expected main or episodes." });
      }
      if (!clearMediuxWatchSlot(req.params.ratingKey, slot)) {
        return reply.status(404).send({ error: "That MediUX watch no longer exists." });
      }
      return { ok: true };
    },
  );

  // The sets tracked for whatever a poster picker is scoped to (a season
  // resolves to its show) — so the picker can show "currently tracking …".
  app.get<{ Params: { ratingKey: string }; Querystring: { type?: string } }>(
    "/api/mediux/tracked/:ratingKey",
    async (req): Promise<MediuxTrackedSets> => {
      const t = req.query.type;
      const scopeType =
        t === "collection" || t === "show" || t === "season" || t === "movie" ? t : undefined;
      const target = await resolveWatchTarget(requirePlex(), req.params.ratingKey, scopeType);
      if (!target) return {};
      const watch = getMediuxWatch(target.ratingKey);
      return {
        ratingKey: target.ratingKey,
        main: watch?.hasMainSet ? { setUrl: watch.setUrl } : undefined,
        episodes: watch?.hasEpisodeSet ? { setUrl: watch.episodeSetUrl } : undefined,
        setUrls: watch && [...setUrlsIn(watch.yaml), ...setUrlsIn(watch.episodesYaml ?? "")],
      };
    },
  );

  // Sync one watch right now (adds new members + re-applies its set).
  app.post<{ Params: { ratingKey: string } }>(
    "/api/mediux/watches/:ratingKey/run",
    async (req, reply) => {
      const watch = getMediuxWatch(req.params.ratingKey);
      if (!watch) return reply.status(404).send({ error: "That MediUX watch no longer exists." });
      const client = requirePlex();
      const job = startJob<MediuxMatch>("mediux-sync", async (report) => {
        try {
          const outcome = await syncWatch(client, watch, { force: true, report });
          const after = await computeSignature(client, watch).catch(() => watch.lastSignature);
          recordMediuxWatchSync(watch.ratingKey, after, outcome.result);
          recordActivity({
            kind: "mediux-sync",
            title: watch.title,
            detail: outcome.result,
            status: "ok",
            trigger: "manual",
          });
        } catch (err) {
          recordActivity({
            kind: "mediux-sync",
            title: watch.title,
            detail: err instanceof Error ? err.message : "sync failed",
            status: "error",
            trigger: "manual",
          });
          throw err;
        }
      });
      return { jobId: job.id };
    },
  );

  // Sync every enabled watch now, one job with a combined transcript.
  app.post("/api/mediux/sync/run-all", async (_req, reply) => {
    const watches = listMediuxWatches().filter((w) => w.enabled);
    if (watches.length === 0) {
      return reply.status(400).send({ error: "No enabled MediUX items to sync." });
    }
    const client = requirePlex();
    const job = startJob<MediuxMatch>("mediux-sync-all", async (report) => {
      const changes: MediuxSweepChange[] = [];
      // Collections or shows can share one set (a boxset). Applying it styles
      // everything in it, so don't download it all again for the next one.
      const applied = new Set<string>();
      for (const w of watches) {
        report.setCurrent(`Syncing ${w.title}…`);
        try {
          const sets = `${w.yaml}\n${w.episodesYaml ?? ""}`;
          const repeat = applied.has(sets);
          const outcome = await syncWatch(client, w, {
            force: !repeat,
            onlySeasons: repeat ? [] : undefined,
            report,
          });
          applied.add(sets);
          const after = await computeSignature(client, w).catch(() => w.lastSignature);
          recordMediuxWatchSync(w.ratingKey, after, outcome.result);
          recordActivity(
            {
              kind: "mediux-sync",
              title: w.title,
              detail: outcome.result,
              status: "ok",
              trigger: "manual (sync all)",
            },
            { notify: false },
          );
          changes.push({ title: w.title, detail: outcome.result, status: "ok" });
        } catch (err) {
          const msg = err instanceof Error ? err.message : "sync failed";
          recordMediuxWatchSync(w.ratingKey, w.lastSignature, `Error: ${msg}`);
          recordActivity(
            {
              kind: "mediux-sync",
              title: w.title,
              detail: msg,
              status: "error",
              trigger: "manual (sync all)",
            },
            { notify: false },
          );
          changes.push({ title: w.title, detail: msg, status: "error" });
          report.log(`✗ ${w.title} — ${msg}`);
        }
      }
      await notifyMediuxSweep(changes, "manual (sync all)");
    });
    return { jobId: job.id };
  });

  // ---------- Preset automations ----------

  const presets = (): AutomationPresets => ({
    franchise: getFranchiseAutoCreate(),
    autoAdd: getAutoAddExisting(),
    studio: getStudioAutomation(),
    actor: getActorAutomation(),
    charts: getChartAutomation(),
    seasonal: getSeasonalAutomation(),
    lastRunAt: automationsLastRunAt(),
  });

  app.get("/api/automations/presets", async (): Promise<AutomationPresets> => presets());

  app.put("/api/automations/franchise", async (req): Promise<AutomationPresets> => {
    setFranchiseAutoCreate(franchiseAutoCreateSchema.parse(req.body));
    return presets();
  });

  app.put("/api/automations/auto-add", async (req): Promise<AutomationPresets> => {
    setAutoAddExisting(autoAddExistingSchema.parse(req.body));
    return presets();
  });

  app.put("/api/automations/studio", async (req): Promise<AutomationPresets> => {
    setStudioAutomation(studioAutomationSchema.parse(req.body));
    return presets();
  });

  app.put("/api/automations/actor", async (req): Promise<AutomationPresets> => {
    setActorAutomation(actorAutomationSchema.parse(req.body));
    return presets();
  });

  app.put("/api/automations/charts", async (req): Promise<AutomationPresets> => {
    setChartAutomation(chartAutomationSchema.parse(req.body));
    return presets();
  });

  app.put("/api/automations/seasonal", async (req): Promise<AutomationPresets> => {
    setSeasonalAutomation(seasonalAutomationSchema.parse(req.body));
    return presets();
  });

  // Actor search for the actor-automation picker. Enriched with how many of
  // their films you own, and in how many of those they're top-3 billed (a lead)
  // — so you can see at a glance whether a collection would be worth it.
  app.get<{ Querystring: { q?: string } }>(
    "/api/tmdb/people",
    async (req): Promise<PersonOption[]> => {
      const q = req.query.q?.trim();
      if (!q) return [];
      const people: PersonOption[] = await searchPeople(q);
      const client = plexClient();
      if (!client) return people;

      let index: LibraryIndex;
      let titles: Map<string, string>;
      try {
        index = await getLibraryIndexCached(client);
        titles = titlesByName(await client.collections());
      } catch {
        return people;
      }
      const owns = (id: string) => index.has(`tmdb:movie-${id}`);

      const enriched = await Promise.all(
        people.slice(0, 8).map(async (p): Promise<PersonOption> => {
          try {
            const credits = await personMovieCredits(p.id);
            return {
              ...p,
              existingCollection: titles.get(normTitle(p.name)),
              ownedCount: credits.filter((c) => owns(c.tmdbId)).length,
              ownedLeadCount: qualifyingCredits(credits, 3).filter((c) => owns(c.tmdbId)).length,
            };
          } catch {
            return p;
          }
        }),
      );
      // Keep TMDb's relevance order, but float people you actually own films of.
      return enriched.sort((a, b) => Number((b.ownedCount ?? 0) > 0) - Number((a.ownedCount ?? 0) > 0));
    },
  );

  // Studio (production company) search for the studio-automation picker.
  // Enriches candidates with a logo, origin country, how many of their films you
  // already own, and TMDb's total — so it's obvious which "A24" is the real one.
  app.get<{ Querystring: { q?: string } }>(
    "/api/tmdb/companies",
    async (req): Promise<CompanyOption[]> => {
      const q = req.query.q?.trim();
      if (!q) return [];
      const companies = await searchCompanies(q);
      const client = plexClient();
      if (!client) return companies;

      let index: LibraryIndex;
      let titles: Map<string, string>;
      try {
        index = await getLibraryIndexCached(client);
        titles = titlesByName(await client.collections());
      } catch {
        return companies; // Plex hiccup — still return the basics.
      }

      // Enrich the most-relevant candidates in parallel; leave the rest as-is.
      const enriched = await Promise.all(
        companies.slice(0, 8).map(async (c): Promise<CompanyOption> => {
          try {
            const { ids, total } = await companyMovieStats(c.id);
            const ownedCount = ids.filter((id) => index.has(`tmdb:movie-${id}`)).length;
            return { ...c, ownedCount, movieCount: total, existingCollection: titles.get(normTitle(c.name)) };
          } catch {
            return c;
          }
        }),
      );

      // Surface what you own most of first, then the biggest catalogs.
      enriched.sort(
        (a, b) =>
          (b.ownedCount ?? 0) - (a.ownedCount ?? 0) || (b.movieCount ?? 0) - (a.movieCount ?? 0),
      );
      return enriched;
    },
  );

  // Run a preset automation right now (bypasses the daily gate + enabled toggle).
  app.post("/api/automations/franchise/run", async () => {
    const client = requirePlex();
    const job = startJob("franchise-run", (report) =>
      inTurn(() => runFranchiseAutoCreate(client, app.log, { report, manual: true })),
    );
    return { jobId: job.id };
  });

  app.post("/api/automations/auto-add/run", async () => {
    const client = requirePlex();
    const job = startJob("auto-add-run", (report) =>
      inTurn(() => runAutoAddExisting(client, app.log, { report, manual: true })),
    );
    return { jobId: job.id };
  });

  app.post("/api/automations/studio/run", async () => {
    const client = requirePlex();
    const job = startJob("studio-run", (report) =>
      inTurn(() => runStudioAutomation(client, app.log, { report, manual: true })),
    );
    return { jobId: job.id };
  });

  // Actors and studios with several films in your library (from the last scan).
  app.get(
    "/api/automations/suggestions",
    async (): Promise<CollectionSuggestions> => getSuggestions(requirePlex()),
  );

  app.post("/api/automations/actor/run", async () => {
    const client = requirePlex();
    const job = startJob("actor-run", (report) =>
      inTurn(() => runActorAutomation(client, app.log, { report, manual: true })),
    );
    return { jobId: job.id };
  });

  app.post("/api/automations/charts/run", async () => {
    const client = requirePlex();
    const job = startJob("charts-run", (report) =>
      inTurn(() => runChartAutomation(client, app.log, { report, manual: true })),
    );
    return { jobId: job.id };
  });

  app.post("/api/automations/seasonal/run", async () => {
    const client = requirePlex();
    const job = startJob("seasonal-run", (report) =>
      inTurn(() => runSeasonalAutomation(client, app.log, { report, manual: true })),
    );
    return { jobId: job.id };
  });

  // ---------- Activity feed ----------

  app.get("/api/activity", async (): Promise<ActivityEvent[]> => listActivity());

  // Job polling is shared with the rest of the app
  void getJob;
}
