import type { ActivityEvent, DiscordEvents, DiscordSettings, Rule, RuleRun, ServerKind } from "@metamagic/shared";
import { connectedServers, currentServer, getAppSetting } from "./db.js";

const DISCORD_KEY = "discord_webhook_url";
const EVENTS_KEY = "discord_events";
const SERVERS_KEY = "discord_servers";
const SERVER_NAMES: Record<ServerKind, string> = { plex: "Plex", jellyfin: "Jellyfin" };

const DEFAULT_EVENTS: DiscordEvents = {
  rules: true,
  mediuxSync: true,
  mediuxApply: false,
  overlays: false,
  collections: false,
  artwork: false,
  downloads: true,
};

export function getDiscordEvents(): DiscordEvents {
  const raw = getAppSetting(EVENTS_KEY);
  if (!raw) return DEFAULT_EVENTS;
  try {
    return { ...DEFAULT_EVENTS, ...(JSON.parse(raw) as Partial<DiscordEvents>) };
  } catch {
    return DEFAULT_EVENTS;
  }
}

export function getDiscordServers(): DiscordSettings["servers"] {
  const all = { plex: true, jellyfin: true };
  try {
    return { ...all, ...(JSON.parse(getAppSetting(SERVERS_KEY) || "{}") as Partial<typeof all>) };
  } catch {
    return all;
  }
}

/** Where to send news of this kind about the current server, or nothing when that's switched off. */
function webhookFor(category: keyof DiscordEvents): string | undefined {
  const server = currentServer();
  if (!getDiscordEvents()[category] || (server && !getDiscordServers()[server])) return undefined;
  return getAppSetting(DISCORD_KEY) || undefined;
}

/** Which notification category an activity event belongs to. */
function categoryFor(kind: ActivityEvent["kind"]): keyof DiscordEvents {
  switch (kind) {
    case "mediux-sync":
      return "mediuxSync";
    case "mediux-apply":
      return "mediuxApply";
    case "overlay-apply":
    case "overlay-restore":
      return "overlays";
    case "collection-created":
    case "collection-updated":
    case "collection-deleted":
      return "collections";
    case "download-request":
      return "downloads";
    default:
      return "artwork";
  }
}

interface DiscordEmbed {
  title: string;
  description?: string;
  color: number;
  footer?: { text: string };
  timestamp?: string;
}

const GOLD = 0xf5c032;
const GREEN = 0x22c55e;
const AMBER = 0xf59e0b;
const RED = 0xef4444;

/** Every message is headed by the one server it's about. The test message is about none. */
async function post(webhookUrl: string, embed: DiscordEmbed, about: ServerKind | null | undefined = currentServer()): Promise<void> {
  // Discord refuses a message with longer texts than these.
  const fitting = {
    ...embed,
    author: about ? { name: SERVER_NAMES[about] } : undefined,
    title: embed.title.slice(0, 256),
    description: embed.description?.slice(0, 4096),
  };
  const res = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: "MetaMagic", embeds: [fitting] }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`Discord returned ${res.status}`);
}

export async function sendTestNotification(webhookUrl: string): Promise<void> {
  const from = connectedServers().filter((kind) => getDiscordServers()[kind]).map((kind) => SERVER_NAMES[kind]);
  const embed = {
    title: "MetaMagic is connected",
    description:
      from.length > 1
        ? `This is a test. News from ${from.join(" and ")} will show up here, and each message says which of the two it’s about.`
        : `This is a test. News from ${from[0] ?? "MetaMagic"} will show up here.`,
    color: GOLD,
    timestamp: new Date().toISOString(),
  };
  await post(webhookUrl, embed, null);
}

/** Fired after any recorded activity event — pings Discord when its category is on. */
export async function notifyActivityEvent(event: ActivityEvent): Promise<void> {
  const webhookUrl = webhookFor(categoryFor(event.kind));
  if (!webhookUrl) return;

  try {
    await post(webhookUrl, {
      title: `${event.status === "error" ? "❌" : "✅"} ${event.title}`,
      description: [event.trigger && `_${event.trigger}_`, event.detail, event.url]
        .filter(Boolean)
        .join("\n"),
      color: event.status === "error" ? RED : GREEN,
      timestamp: new Date(event.ts).toISOString(),
    });
  } catch {
    // Never let a notification failure break the action it describes.
  }
}

/** One item that changed during a MediUX auto-sync sweep. */
export interface MediuxSweepChange {
  title: string;
  detail: string;
  status: "ok" | "error";
}

/**
 * One batched Discord message for a whole auto-sync sweep, instead of a ping per
 * tracked item. Keeps the "mediuxSync" category gate.
 */
export async function notifyMediuxSweep(
  changes: MediuxSweepChange[],
  trigger: string,
): Promise<void> {
  if (changes.length === 0) return;
  const webhookUrl = webhookFor("mediuxSync");
  if (!webhookUrl) return;

  const failed = changes.filter((c) => c.status === "error").length;
  const ok = changes.length - failed;
  const lines = changes
    .slice(0, 25)
    .map((c) => `${c.status === "error" ? "❌" : "•"} **${c.title}** — ${c.detail}`);
  if (changes.length > 25) lines.push(`…and ${changes.length - 25} more`);

  const title = failed
    ? `⚠️ MediUX auto-sync · ${ok} updated, ${failed} failed`
    : `✅ MediUX auto-sync · ${ok} updated`;

  try {
    await post(webhookUrl, {
      title,
      description: [`_${trigger}_`, ...lines].join("\n"),
      color: failed ? AMBER : GREEN,
      timestamp: new Date().toISOString(),
    });
  } catch {
    // Never let a notification failure break the sweep it describes.
  }
}

/** Fired after a rule run that did something worth reporting. */
export async function notifyRuleRun(run: RuleRun, rule: Rule): Promise<void> {
  const webhookUrl = webhookFor("rules");
  if (!webhookUrl) return;
  if (run.status === "no-changes") return;

  const parts: string[] = [];
  if (run.addedCount > 0) parts.push(`**${run.addedCount}** added`);
  if (run.removedCount > 0) parts.push(`**${run.removedCount}** removed`);

  const byStatus = {
    applied: {
      title: `✅ ${rule.name}`,
      description: `${parts.join(" · ")} in “${rule.collectionTitle}”.`,
      color: GREEN,
    },
    pending: {
      title: `⏳ ${rule.name} needs approval`,
      description: `${parts.join(" · ")} ready to apply to “${rule.collectionTitle}”. Open MetaMagic → Activity to review.`,
      color: AMBER,
    },
    error: {
      title: `❌ ${rule.name} failed`,
      description: run.error ?? "Unknown error",
      color: RED,
    },
  } as const;

  const spec = byStatus[run.status as keyof typeof byStatus];
  if (!spec) return;

  try {
    await post(webhookUrl, {
      ...spec,
      footer: { text: run.trigger === "schedule" ? "Scheduled run" : "Manual run" },
      timestamp: new Date(run.startedAt).toISOString(),
    });
  } catch {
    // Never let a notification failure break a rule run.
  }
}
