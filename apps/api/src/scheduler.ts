import type { FastifyBaseLogger } from "fastify";
import type { Rule } from "@metamagic/shared";
import type { MediaServer } from "./media-server.js";
import { getAppSetting, listRules, serverKey } from "./db.js";
import { eachServer } from "./client-store.js";
import { indexByIds } from "./mediux.js";
import { runRule } from "./rules.js";
import { runMediuxAutoSync } from "./mediux-sync.js";
import { checkMediuxFeed, finishMediuxImages } from "./mediux-feed.js";
import { runAutoRequest, runPresetAutomations } from "./automations.js";
import { runAutoOverlays } from "./overlays.js";
import { refillSmartCollections } from "./smart.js";
import { runWatcherTick } from "./watcher.js";
import { restoreStampedCollectionLogos } from "./collection-logo.js";

const TICK_MS = 15 * 60 * 1000;
/** Fast change-watcher tick — reacts to new content within ~a minute. */
const WATCH_TICK_MS = 60 * 1000;

const INTERVALS: Record<string, number> = {
  hourly: 60 * 60 * 1000,
  daily: 24 * 60 * 60 * 1000,
  weekly: 7 * 24 * 60 * 60 * 1000,
};

/** On the current server: each has its own pause. */
export function automationsPaused(): boolean {
  return getAppSetting(serverKey("automations_paused")) === "true";
}

function isDue(rule: Rule, now: number): boolean {
  if (!rule.enabled || rule.schedule === "manual") return false;
  const interval = INTERVALS[rule.schedule];
  if (!interval) return false;
  // Half a tick early, or an hourly rule would run every 75 minutes.
  return !rule.lastRunAt || now - rule.lastRunAt >= interval - TICK_MS / 2;
}

/** Ticks every 15 minutes and runs whatever is due. */
export function startScheduler(log: FastifyBaseLogger): void {
  const tick = async (client: MediaServer) => {
    if (automationsPaused()) return;
    const now = Date.now();
    // One library scan serves every rule that's due.
    const due = listRules().filter((rule) => isDue(rule, now));
    const index = due.length > 1 ? await indexByIds(client).catch(() => undefined) : undefined;
    for (const rule of due) {
      log.info({ ruleId: rule.id, rule: rule.name }, "running scheduled rule");
      try {
        const run = await runRule(client, rule, "schedule", undefined, index);
        log.info(
          { ruleId: rule.id, status: run.status, added: run.addedCount, removed: run.removedCount },
          "scheduled rule finished",
        );
      } catch (err) {
        log.error({ err, ruleId: rule.id }, "scheduled rule threw");
      }
    }

    // Retry the one-time collection-logo cleanup if Plex was down at startup.
    await restoreStampedCollectionLogos(client, log).catch(() => undefined);

    await refillSmartCollections(client, log);

    // MediUX auto-sync: re-style collections/shows whose content changed.
    try {
      await runMediuxAutoSync(client, log);
    } catch (err) {
      log.error({ err }, "mediux auto-sync threw");
    }
    try {
      await finishMediuxImages(client);
      await checkMediuxFeed(client, log);
    } catch (err) {
      log.error({ err }, "mediux feed check threw");
    }

    // Preset automations: franchise auto-create, auto-add to existing (daily).
    try {
      await runPresetAutomations(client, log);
    } catch (err) {
      log.error({ err }, "preset automations threw");
    }

    // Overlays that keep themselves up to date (hourly).
    await runAutoOverlays(client, log);

    // Auto-request missing collection movies from Radarr (daily, opt-in).
    try {
      await runAutoRequest(client, log);
    } catch (err) {
      log.error({ err }, "auto-request threw");
    }
  };

  // Only one loop works at a time. Both can create collections, so together they
  // could make the same one twice, and full-library scans would pile up.
  let working: Promise<void> | undefined;
  const work = (name: string, run: () => Promise<void>) =>
    (working = run()
      .catch((err: unknown) => log.error({ err }, `${name} threw`))
      .finally(() => (working = undefined)));

  let ticking = false;
  const runTick = async () => {
    if (ticking) {
      log.warn("previous scheduler tick still running, skipping this one");
      return;
    }
    ticking = true;
    while (working) await working;
    await work("scheduler tick", () => eachServer(log, tick));
    ticking = false;
  };

  // Fast change-watcher: reacts to new content within ~a minute so automations
  // feel instant, instead of waiting for the 15-min/daily tick. If the other
  // loop is busy, the change is still there to see a minute later.
  const watchTick = async () => {
    if (working) return;
    await work("watcher tick", () =>
      eachServer(log, async (client) => {
        if (!automationsPaused()) await runWatcherTick(client, log);
      }),
    );
  };

  // A short delay so the first tick doesn't race container startup, plus up to
  // 5 random minutes: containers updated on the hour shouldn't all sync at once.
  setTimeout(() => {
    void runTick();
    setInterval(() => void runTick(), TICK_MS);
  }, 30_000 + Math.random() * 5 * 60_000).unref?.();

  setTimeout(() => {
    void watchTick();
    setInterval(() => void watchTick(), WATCH_TICK_MS);
  }, 20_000).unref?.();

  // One-time cleanup: restore collection posters that still carry a streaming
  // logo from the retired per-collection logo feature (no-op once done).
  setTimeout(() => {
    void eachServer(log, (client) => restoreStampedCollectionLogos(client, log));
  }, 25_000).unref?.();

  log.info("automation scheduler started (15 min tick + 60s change-watcher)");
}
