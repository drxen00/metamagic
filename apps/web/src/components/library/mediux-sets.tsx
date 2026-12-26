"use client";

import * as React from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ArrowLeft, ImageIcon } from "lucide-react";
import type { MediuxSetOption, MediuxSetPage, MediuxTrackedSets } from "@metamagic/shared";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";
import { MediuxImportPanel } from "./mediux-import-panel";

export type MediuxScopeType = "movie" | "show" | "season" | "collection";

const languageNames = new Intl.DisplayNames(["en"], { type: "language" });
const count = (n: number, noun: string) => n > 0 && `${n} ${noun}${n === 1 ? "" : "s"}`;

function describe(set: MediuxSetOption): string {
  return [
    count(set.posterCount, "poster"),
    count(set.cardCount, "title card"),
    set.language === "xx" ? "Textless" : set.language && languageNames.of(set.language),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** MediUX's 300px rendition over its tiny placeholder, which stays if the first can't load. */
function Preview({ id, className }: { id: string; className: string }) {
  return (
    <span
      className={cn("block overflow-hidden rounded-md bg-secondary bg-cover bg-center", className)}
      style={{ backgroundImage: `url(https://img.mediux.io/assets/placeholder/${id}.avif)` }}
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={`https://img.mediux.io/assets/w300/${id}.avif`}
        alt=""
        loading="lazy"
        onError={(e) => (e.currentTarget.style.visibility = "hidden")}
        className="h-full w-full object-cover"
      />
    </span>
  );
}

/** Browse the sets MediUX has for an item, then preview and apply one. */
export function MediuxSets({
  ratingKey,
  itemType,
  onDone,
}: {
  ratingKey: string;
  itemType: MediuxScopeType;
  onDone: () => void;
}) {
  const [picked, setPicked] = React.useState<MediuxSetOption | null>(null);
  const [cardsOnly, setCardsOnly] = React.useState(false);
  const isMovie = itemType === "movie";
  const columns = isMovie
    ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
    : "grid-cols-1 md:grid-cols-2 xl:grid-cols-3";

  const { data, error, isLoading, hasNextPage, fetchNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: ["mediux-sets", ratingKey],
    queryFn: ({ pageParam }) =>
      api<MediuxSetPage>(`/api/items/${ratingKey}/mediux-sets?offset=${pageParam}`),
    initialPageParam: 0,
    getNextPageParam: (page) => page.nextOffset,
    retry: false,
    staleTime: 5 * 60_000,
  });
  const { data: tracked } = useQuery({
    queryKey: ["mediux-tracked", ratingKey],
    queryFn: () => api<MediuxTrackedSets>(`/api/mediux/tracked/${ratingKey}?type=${itemType}`),
    enabled: !isMovie,
  });
  const inUse = (set: MediuxSetOption) =>
    set.url === tracked?.main?.setUrl || set.url === tracked?.episodes?.setUrl;

  if (picked) {
    const hasBoth = picked.posterCount > 0 && picked.cardCount > 0;
    const slot = picked.cardCount > 0 && (cardsOnly || picked.posterCount === 0) ? "episodes" : "main";
    return (
      <div className="mx-auto max-h-[74vh] w-full max-w-3xl space-y-4 overflow-y-auto px-1 py-2">
        <Button variant="ghost" size="sm" className="-ml-3" onClick={() => setPicked(null)}>
          <ArrowLeft className="h-4 w-4" /> All sets
        </Button>
        <div
          className={cn(
            "grid max-w-lg gap-2",
            picked.posterCount > 0 ? "grid-cols-4" : "grid-cols-2",
          )}
        >
          {picked.previews.map((id) => (
            <Preview
              key={id}
              id={id}
              className={picked.posterCount > 0 ? "aspect-[2/3]" : "aspect-video"}
            />
          ))}
        </div>
        <div>
          <h3 className="text-base font-medium">{picked.title}</h3>
          <p className="text-sm text-muted-foreground">
            By {picked.creator} · {describe(picked)} ·{" "}
            <a
              href={picked.url}
              target="_blank"
              rel="noreferrer"
              className="text-primary underline-offset-2 hover:underline"
            >
              View on MediUX
            </a>
          </p>
        </div>
        {hasBoth && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="What to use from this set">
            {[false, true].map((only) => (
              <button
                key={String(only)}
                aria-pressed={cardsOnly === only}
                onClick={() => setCardsOnly(only)}
                className={cn(
                  "rounded-full border px-3.5 py-1.5 text-sm transition-colors",
                  cardsOnly === only
                    ? "border-foreground/80 text-foreground"
                    : "border-border text-muted-foreground hover:border-foreground/30 hover:text-foreground",
                )}
              >
                {only ? "Title cards only" : "Whole set"}
              </button>
            ))}
          </div>
        )}
        {hasBoth && !cardsOnly && tracked?.episodes && (
          <p className="text-xs text-muted-foreground">
            This show already uses a separate set for its title cards, so the cards in this one are
            skipped.
          </p>
        )}
        <MediuxImportPanel
          key={`${picked.id}-${slot}`}
          yaml={picked.yaml}
          slot={slot}
          scope={{ ratingKey, type: itemType }}
          onDone={onDone}
        />
      </div>
    );
  }

  const sets = data?.pages.flatMap((p) => p.sets) ?? [];
  return (
    <div className="max-h-[74vh] min-h-[40vh] space-y-4 overflow-y-auto pr-1">
      {isLoading ? (
        <div className={cn("grid gap-4", columns)}>
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className={isMovie ? "aspect-[2/3]" : "h-48"} />
          ))}
        </div>
      ) : error ? (
        <p className="py-10 text-center text-sm text-muted-foreground">{(error as Error).message}</p>
      ) : sets.length === 0 && !hasNextPage ? (
        <EmptyState
          icon={ImageIcon}
          title="No sets on MediUX yet"
          description="Nobody has published artwork for this one."
        />
      ) : (
        <div className={cn("grid gap-4", columns)}>
          {sets.map((set) => (
            <button
              key={set.id}
              onClick={() => {
                setPicked(set);
                setCardsOnly(false);
              }}
              className={cn(
                "flex flex-col gap-3 rounded-2xl border bg-card p-3 text-left transition-colors",
                inUse(set) ? "border-primary" : "border-border/60 hover:border-foreground/25",
              )}
            >
              <span
                className={cn(
                  "grid w-full gap-1.5",
                  isMovie ? "grid-cols-1" : set.posterCount > 0 ? "grid-cols-4" : "grid-cols-2",
                )}
              >
                {set.previews.map((id) => (
                  <Preview
                    key={id}
                    id={id}
                    className={set.posterCount > 0 ? "aspect-[2/3]" : "aspect-video"}
                  />
                ))}
              </span>
              <span className="mt-auto block w-full min-w-0">
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-medium">{set.creator}</span>
                  {inUse(set) && <Badge>In use</Badge>}
                </span>
                <span className="block truncate text-xs text-muted-foreground">{describe(set)}</span>
              </span>
            </button>
          ))}
        </div>
      )}
      {hasNextPage && (
        <div className="flex justify-center pb-2">
          <Button variant="outline" loading={isFetchingNextPage} onClick={() => fetchNextPage()}>
            Show more sets
          </Button>
        </div>
      )}
    </div>
  );
}
