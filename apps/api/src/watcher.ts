import type { FastifyBaseLogger } from "fastify";
import type { MediaServer } from "./media-server.js";
import { getAppSetting, listSmartQueries, serverKey, setAppSetting } from "./db.js";
import { mediuxAutoSyncEnabled, runMediuxAutoSync } from "./mediux-sync.js";
import { presetAutomationsAnyEnabled, runPresetAutomations } from "./automations.js";
import { refillSmartCollections } from "./smart.js";
import { autoOverlays, overlaysNeedALook, runAutoOverlays } from "./overlays.js";

// "_2": it counts episodes since 0.44. The old one counted shows, so a new episode went unnoticed.
const SIG_KEY = "watcher_signature_2";

/**
 * A cheap fingerprint of the libraries: per section, how many movies or
 * episodes it has and when the newest arrived. One light query per section, so
 * it's fine to run every minute.
 */
export async function librarySignature(client: MediaServer): Promise<string> {
  const sections = await client.sections();
  const markers = await Promise.all(sections.map((s) => client.contentMarker(s)));
  return sections.map((s, i) => `${s.id}:${markers[i]}`).join("|");
}

/**
 * The "make it feel instant" loop: when the library fingerprint changes, react
 * right away — re-sync tracked MediUX items and run the enabled preset
 * automations — rather than waiting for the daily/scheduled tick.
 */
export async function runWatcherTick(client: MediaServer, log: FastifyBaseLogger): Promise<void> {
  // Nothing to react with — skip the Plex calls entirely.
  const smart = client.kind === "jellyfin" && listSmartQueries().size > 0;
  if (!mediuxAutoSyncEnabled() && !presetAutomationsAnyEnabled() && !autoOverlays().length && !smart) return;

  let sig: string;
  try {
    sig = await librarySignature(client);
  } catch {
    return; // Plex unreachable — try next tick.
  }

  const key = serverKey(SIG_KEY);
  const stored = getAppSetting(key);
  // First run (or right after enabling): record the baseline, don't reprocess
  // the whole existing library.
  if (!stored) {
    setAppSetting(key, sig);
    return;
  }
  if (sig === stored) {
    if (overlaysNeedALook(client.kind)) await runAutoOverlays(client, log, { now: true });
    return;
  }

  setAppSetting(key, sig);
  log.info("library change detected — running automations");
  await refillSmartCollections(client, log, true);
  try {
    await runMediuxAutoSync(client, log);
  } catch (err) {
    log.error({ err }, "watcher: mediux sync threw");
  }
  try {
    await runPresetAutomations(client, log, { ignoreGate: true });
  } catch (err) {
    log.error({ err }, "watcher: preset automations threw");
  }
  // Last, so badges go on top of whatever posters the sync just set.
  await runAutoOverlays(client, log, { now: true });
}
