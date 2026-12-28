"use client";

import * as React from "react";
import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { Library as LibraryIcon, Loader2, Search, SquarePlus, X } from "lucide-react";
import type { FilterOption, LibrarySection, MediaItem, PagedResult } from "@metamagic/shared";
import { api } from "@/lib/api";
import { useServer } from "@/lib/use-server";
import { cn } from "@/lib/utils";
import { Topbar } from "@/components/shell/topbar";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorNote, LoadError } from "@/components/ui/error-note";
import { Input, NativeSelect } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { Skeleton } from "@/components/ui/skeleton";
import { PosterCard } from "@/components/library/poster-card";
import { ItemDrawer } from "@/components/library/item-drawer";
import { AddToCollectionDialog } from "@/components/library/add-to-collection-dialog";

const PAGE_SIZE = 60;
/** Window for the "New" quick filter. */
const RECENT_DAYS = 30;

const SORTS = [
  { id: "titleSort:asc", label: "Title A→Z" },
  { id: "titleSort:desc", label: "Title Z→A" },
  { id: "addedAt:desc", label: "Recently added" },
  { id: "year:desc", label: "Newest first" },
  { id: "year:asc", label: "Oldest first" },
  { id: "audienceRating:desc", label: "Top rated" },
];

export default function LibraryPage() {
  return (
    <Suspense>
      <LibraryPageInner />
    </Suspense>
  );
}

function LibraryPageInner() {
  const router = useRouter();
  const params = useSearchParams();

  const {
    data: sections,
    error: sectionsError,
    refetch: loadSections,
  } = useQuery({
    queryKey: ["sections"],
    queryFn: () => api<LibrarySection[]>("/api/library/sections"),
    retry: false,
  });

  // The address can still name a library of the other server.
  const asked = params.get("section");
  const sectionId = (sections?.find((s) => s.id === asked) ?? sections?.[0])?.id;

  const [search, setSearch] = React.useState("");
  const [debouncedSearch, setDebouncedSearch] = React.useState("");
  const { collections } = useServer();
  const [sort, setSort] = React.useState(SORTS[0].id);
  const [genrePick, setGenrePick] = React.useState({ sectionId, id: "" });
  // Every library numbers its genres itself, so a pick only counts where it was made.
  const genre = genrePick.sectionId === sectionId ? genrePick.id : "";
  const [unwatched, setUnwatched] = React.useState(false);
  const [recent, setRecent] = React.useState(() => params.get("new") === "1");
  const [openItem, setOpenItem] = React.useState<string | null>(null);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [bulkOpen, setBulkOpen] = React.useState(false);

  React.useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 300);
    return () => clearTimeout(t);
  }, [search]);

  React.useEffect(() => setSelected(new Set()), [sectionId]);

  const { data: genres } = useQuery({
    queryKey: ["genres", sectionId],
    queryFn: () => api<FilterOption[]>(`/api/library/sections/${sectionId}/choices/genre`),
    enabled: !!sectionId,
  });

  const query = useInfiniteQuery({
    queryKey: ["items", sectionId, debouncedSearch, sort, genre, unwatched, recent],
    enabled: !!sectionId,
    initialPageParam: 0,
    queryFn: ({ pageParam }) => {
      const qs = new URLSearchParams({
        offset: String(pageParam),
        limit: String(PAGE_SIZE),
        sort,
      });
      if (debouncedSearch) qs.set("search", debouncedSearch);
      if (genre) qs.set("genre", genre);
      if (unwatched) qs.set("unwatched", "true");
      if (recent) qs.set("addedWithinDays", String(RECENT_DAYS));
      return api<PagedResult<MediaItem>>(`/api/library/sections/${sectionId}/items?${qs}`);
    },
    getNextPageParam: (last) => {
      const next = last.offset + PAGE_SIZE;
      return next < last.totalSize ? next : undefined;
    },
  });

  const items = query.data?.pages.flatMap((p) => p.items) ?? [];
  const totalSize = query.data?.pages[0]?.totalSize;

  const sentinelRef = React.useRef<HTMLDivElement>(null);
  // After a failed page it waits for "Try again", or it would ask again without end.
  const wantsMore = query.hasNextPage && !query.isFetchingNextPage && !query.isFetchNextPageError;
  const { fetchNextPage } = query;
  React.useEffect(() => {
    const el = sentinelRef.current;
    if (!el || !wantsMore) return;
    const observer = new IntersectionObserver(
      (entries) => entries[0].isIntersecting && fetchNextPage(),
      { rootMargin: "600px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [wantsMore, fetchNextPage]);

  const toggleSelect = (ratingKey: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(ratingKey)) next.delete(ratingKey);
      else next.add(ratingKey);
      return next;
    });
  };

  return (
    <main>
      <Topbar
        title="Library"
        actions={
          totalSize !== undefined ? (
            <span className="mr-2 text-sm text-muted-foreground">
              {totalSize.toLocaleString()} {totalSize === 1 ? "item" : "items"}
            </span>
          ) : undefined
        }
      />

      <div className="space-y-4 p-4 pb-24 md:p-8 md:pb-24">
        {sectionsError && !sections ? (
          <LoadError error={sectionsError} onRetry={loadSections} />
        ) : sections?.length === 0 ? (
          <EmptyState
            icon={LibraryIcon}
            title="No libraries found"
            description="This server has no movie or TV library yet."
          />
        ) : (
          <>
            {/* Section pills */}
            <div className="inline-flex flex-wrap gap-1 rounded-xl border border-border bg-card p-1">
              {sections?.map((s) => (
                <button
                  key={s.id}
                  onClick={() => router.replace(`/library?section=${s.id}`)}
                  className={cn(
                    "h-8 rounded-lg px-3.5 text-sm transition-[background-color,color,transform] duration-300 ease-[var(--spring)] active:scale-[0.97] active:duration-75",
                    s.id === sectionId
                      ? "bg-secondary text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {s.title}
                </button>
              ))}
            </div>

            {/* Filter bar */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative w-full sm:w-auto">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  placeholder="Search"
                  aria-label="Search this library"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="w-full pl-9 sm:w-64"
                />
              </div>
              <NativeSelect
                aria-label="Sort by"
                value={sort}
                onChange={(e) => setSort(e.target.value)}
              >
                {SORTS.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.label}
                  </option>
                ))}
              </NativeSelect>
              <NativeSelect
                aria-label="Genre"
                value={genre}
                onChange={(e) => setGenrePick({ sectionId, id: e.target.value })}
              >
                <option value="">All genres</option>
                {genres?.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.title}
                  </option>
                ))}
              </NativeSelect>
              <Pill
                on={unwatched}
                onClick={() => setUnwatched((v) => !v)}
                className="h-9 px-4 text-sm"
              >
                Unwatched
              </Pill>
              <Pill
                on={recent}
                onClick={() => setRecent((v) => !v)}
                title={`Added in the last ${RECENT_DAYS} days. Handy for spotting titles that may still need a custom poster`}
                className="h-9 px-4 text-sm"
              >
                New ({RECENT_DAYS}d)
              </Pill>
            </div>

            {/* Grid */}
            {query.error && items.length === 0 ? (
              <LoadError error={query.error} onRetry={query.refetch} />
            ) : !query.data ? (
              <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-[repeat(auto-fill,minmax(140px,1fr))] sm:gap-4">
                {Array.from({ length: 18 }).map((_, i) => (
                  <Skeleton key={i} className="aspect-[2/3] rounded-lg" />
                ))}
              </div>
            ) : items.length === 0 ? (
              <EmptyState
                icon={Search}
                title="No matches"
                description="Try a different search or clear the filters."
              />
            ) : (
              <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-[repeat(auto-fill,minmax(140px,1fr))] sm:gap-4">
                {items.map((item) => (
                  <PosterCard
                    key={item.ratingKey}
                    item={item}
                    selected={selected.has(item.ratingKey)}
                    selectionMode={selected.size > 0}
                    onClick={() => setOpenItem(item.ratingKey)}
                    onToggleSelect={collections ? () => toggleSelect(item.ratingKey) : undefined}
                  />
                ))}
              </div>
            )}

            <div ref={sentinelRef} className="flex flex-col items-center gap-3 py-4">
              {query.isFetchingNextPage && (
                <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
              )}
              {query.isFetchNextPageError && !query.isFetchingNextPage && (
                <>
                  <ErrorNote error={query.error} />
                  <Button variant="outline" size="sm" onClick={() => fetchNextPage()}>
                    Try again
                  </Button>
                </>
              )}
            </div>
          </>
        )}
      </div>

      {/* Bulk action bar */}
      {selected.size > 0 && sectionId && (
        <div className="animate-rise-in fixed bottom-[max(1.5rem,env(safe-area-inset-bottom))] left-1/2 z-50 flex max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center gap-2 whitespace-nowrap glass-bar rounded-full sm:gap-3 border border-border py-2 pl-5 pr-2 shadow-[0_12px_32px_rgba(0,0,0,0.35)]">
          <span className="text-sm font-medium">
            {selected.size} selected
          </span>
          <Button size="sm" onClick={() => setBulkOpen(true)}>
            <SquarePlus className="h-4 w-4" /> Add to collection
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setSelected(new Set())}
            aria-label="Clear selection"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      )}

      {sectionId && (
        <>
          <ItemDrawer
            ratingKey={openItem}
            sectionId={sectionId}
            onClose={() => setOpenItem(null)}
          />
          <AddToCollectionDialog
            open={bulkOpen}
            onClose={() => setBulkOpen(false)}
            sectionId={sectionId}
            itemRatingKeys={[...selected]}
            onDone={() => setSelected(new Set())}
          />
        </>
      )}
    </main>
  );
}
