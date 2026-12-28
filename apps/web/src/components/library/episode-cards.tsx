"use client";

import { useQuery } from "@tanstack/react-query";
import { CheckCircle2, ImageIcon } from "lucide-react";
import type { EpisodeCard } from "@metamagic/shared";
import { api } from "@/lib/api";
import { cn, imageUrl } from "@/lib/utils";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadError } from "@/components/ui/error-note";
import { Skeleton } from "@/components/ui/skeleton";

const GRID = "grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-4";

/** A season's episodes as they look in Plex now, marking the ones with no title card. */
export function EpisodeCards({
  seasonKey,
  onPick,
}: {
  seasonKey: string;
  onPick: (episode: EpisodeCard) => void;
}) {
  const { data: episodes, error, refetch } = useQuery({
    // Under "children" so that applying any artwork refreshes it.
    queryKey: ["children", seasonKey, "title-cards"],
    queryFn: () => api<EpisodeCard[]>(`/api/items/${seasonKey}/title-cards`),
    retry: false,
  });

  if (!episodes) {
    return error ? (
      <LoadError error={error} onRetry={refetch} />
    ) : (
      <div className={GRID}>
        {Array.from({ length: 8 }).map((_, i) => (
          <Skeleton key={i} className="aspect-video" />
        ))}
      </div>
    );
  }
  if (episodes.length === 0) {
    return <EmptyState icon={ImageIcon} title="No episodes" description="Your server has none for this season." />;
  }

  const missing = episodes.filter((e) => !e.hasCard).length;
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {missing === 0
          ? `All ${episodes.length} episodes have a title card.`
          : `${episodes.length - missing} of ${episodes.length} episodes have a title card. The rest still show your server’s own image.`}{" "}
        Select an episode to change its card.
      </p>
      <div className={GRID}>
        {episodes.map((e) => (
          <button
            key={e.ratingKey}
            onClick={() => onPick(e)}
            className="group space-y-2 text-left"
          >
            <span
              className={cn(
                "block aspect-video overflow-hidden rounded-md border bg-secondary transition-colors",
                e.hasCard
                  ? "border-border/60 group-hover:border-foreground/25"
                  : "border-dashed border-warning/70 group-hover:border-warning",
              )}
            >
              {e.thumb && (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={imageUrl(e.thumb, 480, 270)}
                  alt=""
                  loading="lazy"
                  className="h-full w-full object-cover"
                />
              )}
            </span>
            <span className="block min-w-0">
              <span className="block truncate text-sm font-medium">
                {e.index}. {e.title}
              </span>
              {e.hasCard ? (
                <span className="flex items-center gap-1 text-xs text-muted-foreground">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
                  <span className="truncate">{e.source?.label ?? "Title card set"}</span>
                </span>
              ) : (
                <span className="block text-xs text-warning">No title card</span>
              )}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
