"use client";

import * as React from "react";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { ArrowLeft, ImageIcon } from "lucide-react";
import type { MediuxKind, MediuxSetOption, MediuxSetPage, MediuxTrackedSets } from "@metamagic/shared";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadError } from "@/components/ui/error-note";
import { Pill } from "@/components/ui/pill";
import { Skeleton } from "@/components/ui/skeleton";
import { MediuxImportPanel } from "./mediux-import-panel";

export type MediuxScopeType = "movie" | "show" | "season" | "collection";

const languageNames = new Intl.DisplayNames(["en"], { type: "language" });
const count = (n: number, noun: string) => n > 0 && `${n} ${noun}${n === 1 ? "" : "s"}`;

function describe(set: MediuxSetOption): string {
  return [
    count(set.posterCount, "poster"),
    count(set.images.filter((i) => i.kind === "background").length, "background"),
    count(set.cardCount, "title card"),
    set.language === "xx" ? "Textless" : set.language && languageNames.of(set.language),
  ]
    .filter(Boolean)
    .join(" · ");
}

/** MediUX's 300px rendition over its tiny placeholder, which stays if the first can't load. */
function Preview({ id, className }: { id: string; className: string }) {
  return (
    <span className={cn("relative block overflow-hidden rounded-md bg-secondary", className)}>
      {["placeholder", "w300"].map((size) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={size}
          src={`https://img.mediux.io/assets/${size}/${id}.avif`}
          alt=""
          loading="lazy"
          onError={(e) => (e.currentTarget.style.visibility = "hidden")}
          className="absolute inset-0 h-full w-full object-cover"
        />
      ))}
    </span>
  );
}

const TALL = { grid: "grid-cols-3 sm:grid-cols-5 xl:grid-cols-8", aspect: "aspect-[2/3]" };
const WIDE = { grid: "grid-cols-2 sm:grid-cols-3 xl:grid-cols-5", aspect: "aspect-video" };
const ART: { kind: MediuxKind; heading: string; grid: string; aspect: string }[] = [
  { kind: "collection", heading: "Collection poster", ...TALL },
  { kind: "title", heading: "Poster", ...TALL },
  { kind: "season", heading: "Season posters", ...TALL },
  { kind: "background", heading: "Backgrounds", ...WIDE },
  { kind: "card", heading: "Title cards", ...WIDE },
];
const TITLE_HEADING = { movie: "Poster", show: "Show poster", season: "Show poster", collection: "Movie posters" };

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
  /** The kinds of artwork to take from the set. None picked means all of it. */
  const [parts, setParts] = React.useState<MediuxKind[]>([]);
  const isMovie = itemType === "movie";
  const columns = isMovie
    ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
    : "grid-cols-1 md:grid-cols-2 xl:grid-cols-3";

  const {
    data,
    error,
    isLoading,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
    refetch,
  } = useInfiniteQuery({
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
  const inUse = (set: MediuxSetOption) => !!tracked?.setUrls?.includes(set.url);

  if (picked) {
    const art = ART.map((a) => ({
      ...a,
      heading: a.kind === "title" ? TITLE_HEADING[itemType] : a.heading,
      images: picked.images.filter((i) => i.kind === a.kind),
    })).filter((a) => a.images.length > 0);
    const shown = art.filter((a) => parts.length === 0 || parts.includes(a.kind));
    const slot = shown.every((a) => a.kind === "card") ? "episodes" : "main";
    return (
      <div className="max-h-[74vh] space-y-4 overflow-y-auto px-1 py-2">
        <Button variant="ghost" size="sm" className="-ml-3" onClick={() => setPicked(null)}>
          <ArrowLeft className="h-4 w-4" /> All sets
        </Button>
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
        {art.length > 1 && (
          <div className="space-y-2">
            <div className="flex flex-wrap gap-2" role="group" aria-label="What to use from this set">
              <Pill on={parts.length === 0} onClick={() => setParts([])}>
                Everything
              </Pill>
              {art.map(({ kind, heading, images }) => (
                <Pill
                  key={kind}
                  on={parts.includes(kind)}
                  onClick={() =>
                    setParts((p) => (p.includes(kind) ? p.filter((k) => k !== kind) : [...p, kind]))
                  }
                >
                  {heading} <span className="tabular-nums text-muted-foreground">{images.length}</span>
                </Pill>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              {parts.length > 0
                ? "Only what you picked is replaced. Everything else keeps its artwork."
                : tracked?.episodes && picked.cardCount > 0
                  ? "This show already uses a separate set for its title cards, so the cards in this one are skipped. Pick Title cards to use them instead."
                  : "Pick one or more to use only part of the set."}
            </p>
          </div>
        )}
        <MediuxImportPanel
          key={`${picked.id}-${parts.join()}`}
          yaml={picked.yaml}
          parts={parts.length > 0 ? parts : undefined}
          slot={slot}
          scope={{ ratingKey, type: itemType }}
          onDone={onDone}
        />
        {shown.map(({ kind, heading, grid, aspect, images }) => (
          <section key={kind} className="space-y-2 pt-2">
            <h4 className="text-sm font-medium">
              {heading} <span className="font-normal text-muted-foreground">{images.length}</span>
            </h4>
            <div className={cn("grid gap-3", grid)}>
              {images.map((image, i) => (
                <figure key={`${image.id}-${i}`} className="min-w-0 space-y-1">
                  <Preview id={image.id} className={aspect} />
                  <figcaption className="truncate text-xs text-muted-foreground">{image.label}</figcaption>
                </figure>
              ))}
            </div>
          </section>
        ))}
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
      ) : error && !data ? (
        <LoadError error={error} onRetry={refetch} />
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
                setParts([]);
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
