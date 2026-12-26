import type { MediaItem } from "@metamagic/shared";
import { getCollectionLink } from "./db.js";
import { managedCollectionTitles } from "./automations.js";
import { normTitle } from "./actor-suggest.js";
import { movieCollection, searchTmdbCollections } from "./tmdb.js";

/** "Fast & Furious Collection" → "Fast & Furious" for external searches. */
export function cleanCollectionTitle(title: string): string {
  return title.replace(/\s+collection\s*$/i, "").trim() || title;
}

/**
 * Decide which TMDb collection a Plex collection should be measured against.
 * Films get added, and even downloaded, because of the answer, so it takes
 * evidence: ask TMDb which collection the Plex collection's own movies belong
 * to. Either most of them agree, or the title matches and at least one movie
 * backs it up. An actor, studio, chart or holiday collection matches nothing,
 * even with a few films of one franchise in it. A user-pinned link always wins.
 */
export async function resolveTmdbCollection(
  ratingKey: string,
  title: string,
  children: MediaItem[],
): Promise<{ id: number; source: "manual" | "contents" | "title" } | undefined> {
  const pinned = getCollectionLink(ratingKey);
  if (pinned) return { id: pinned.tmdbCollectionId, source: "manual" };
  // TMDb's collections hold movies only.
  if (children.length > 0 && !children.some((c) => c.type === "movie")) return undefined;
  if (managedCollectionTitles().has(normTitle(title))) return undefined;

  const sample = children.filter((c) => c.tmdbId && c.type === "movie").slice(0, 12);
  const answers = await Promise.all(
    sample.map((c) => movieCollection(c.tmdbId!).catch(() => undefined)),
  );
  const votes = new Map<number, number>();
  for (const a of answers) if (a) votes.set(a.id, (votes.get(a.id) ?? 0) + 1);
  const winner = [...votes].sort((a, b) => b[1] - a[1])[0];
  if (winner && winner[1] >= 2 && winner[1] * 2 >= sample.length) {
    return { id: winner[0], source: "contents" };
  }

  const found = await searchTmdbCollections(cleanCollectionTitle(title)).catch(() => []);
  // With no ids to check against, the best title match has to do.
  const match = sample.length > 0 ? found.find((f) => votes.has(f.id)) : found[0];
  return match && { id: match.id, source: "title" };
}
