"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Download, ExternalLink, Images, ImagePlus, Pencil, Plus, Search, Shuffle, SlidersHorizontal, SquareStack, Trash2, X } from "lucide-react";
import type {
  IntegrationsStatus,
  ArrSettings,
  CollectionCompleteness,
  EditCollectionInput,
  LibrarySection,
  MediaItem,
  MissingCollectionItem,
  PagedResult,
  PlexCollection,
  PosterSources,
  SmartFilter,
  TmdbCollectionOption,
} from "@metamagic/shared";
import { api } from "@/lib/api";
import { useDebounced } from "@/lib/use-debounced";
import { cn, imageUrl } from "@/lib/utils";
import { Topbar } from "@/components/shell/topbar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { EmptyState } from "@/components/ui/empty-state";
import { ErrorNote, LoadError } from "@/components/ui/error-note";
import { Input, Label } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { Sheet } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { ItemDrawer } from "@/components/library/item-drawer";
import { PosterPicker } from "@/components/library/poster-picker";
import { ProvenanceNote } from "@/components/library/provenance-note";
import { CollectionDisplayPanel } from "@/components/library/collection-display";
import { ArrRequestDialog } from "@/components/library/arr-request-dialog";
import {
  EMPTY_FILTER,
  SmartFilters,
  SmartFiltersDialog,
  SmartMatches,
  filterReady,
} from "@/components/library/smart-filters";
import { DiscoverPanel } from "@/components/rules/discover-panel";

/** Titles a collection shows before "Show all": a smart one can hold thousands. */
const FIRST_TITLES = 60;

export default function CollectionsPage() {
  const qc = useQueryClient();
  const [openKey, setOpenKey] = React.useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [summary, setSummary] = React.useState("");
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [openItem, setOpenItem] = React.useState<string | null>(null);
  const [addSearch, setAddSearch] = React.useState("");
  const debouncedAddSearch = useDebounced(addSearch.trim());
  const [showAll, setShowAll] = React.useState(false);
  const [createOpen, setCreateOpen] = React.useState(false);
  const [selected, setSelected] = React.useState<Set<string>>(new Set());
  const [confirmMassDelete, setConfirmMassDelete] = React.useState(false);
  const [filtersOpen, setFiltersOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");

  const {
    data: collections,
    error: loadError,
    refetch,
  } = useQuery({
    queryKey: ["collections", "all"],
    queryFn: () => api<PlexCollection[]>("/api/collections"),
    retry: false,
  });

  const open = collections?.find((c) => c.ratingKey === openKey) ?? null;
  const shown = collections?.filter((c) =>
    c.title.toLowerCase().includes(search.trim().toLowerCase()),
  );

  const {
    data: children,
    error: childrenError,
    refetch: loadChildren,
  } = useQuery({
    queryKey: ["collection-children", openKey],
    queryFn: () => api<MediaItem[]>(`/api/collections/${openKey}/items`),
    enabled: !!openKey,
  });

  const { data: integrations } = useQuery({
    queryKey: ["integrations"],
    queryFn: () => api<IntegrationsStatus>("/api/settings/integrations"),
    enabled: !!open,
  });

  const { data: completeness } = useQuery({
    queryKey: ["collection-missing", openKey],
    queryFn: () => api<CollectionCompleteness>(`/api/collections/${openKey}/missing`),
    enabled: !!open && !open.smart,
    retry: false,
    staleTime: 5 * 60_000,
  });
  const [hideNotInLibrary, setHideNotInLibrary] = React.useState(false);
  const [hideUnreleased, setHideUnreleased] = React.useState(true);
  const [linkOpen, setLinkOpen] = React.useState(false);
  const [genOpen, setGenOpen] = React.useState(false);

  // Radarr/Sonarr: request missing movies for download.
  const { data: arr } = useQuery({
    queryKey: ["arr-settings"],
    queryFn: () => api<ArrSettings>("/api/settings/arr"),
  });
  const radarrOn = arr?.radarr.configured ?? false;
  const { data: arrQueue } = useQuery({
    queryKey: ["arr-queue"],
    queryFn: () => api<{ tmdbIds: string[] }>("/api/arr/queue"),
    enabled: radarrOn && !!openKey,
    refetchInterval: 30_000,
  });
  const downloading = new Set(arrQueue?.tmdbIds ?? []);
  const [requestItem, setRequestItem] = React.useState<MissingCollectionItem | null>(null);
  const requestDownload = useMutation({
    mutationFn: (m: MissingCollectionItem) =>
      api("/api/arr/request", {
        method: "POST",
        body: JSON.stringify({ kind: "radarr", id: m.tmdbId, title: m.title }),
      }),
    onSuccess: () => {
      setRequestItem(null);
      qc.invalidateQueries({ queryKey: ["arr-queue"] });
    },
  });
  const visibleMissing =
    completeness?.missing.filter(
      (m) => !(hideNotInLibrary && !m.ratingKey) && !(hideUnreleased && m.unreleased),
    ) ?? [];
  const hiddenCount = (completeness?.missing.length ?? 0) - visibleMissing.length;

  React.useEffect(() => {
    setEditing(false);
    setAddSearch("");
    setShowAll(false);
    setOpenItem(null);
    editCollection.reset();
    addItem.reset();
    removeItem.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openKey]);

  const { data: addCandidates } = useQuery({
    queryKey: ["collection-add-search", open?.sectionId, debouncedAddSearch],
    queryFn: () =>
      api<PagedResult<MediaItem>>(
        `/api/library/sections/${open!.sectionId}/items?search=${encodeURIComponent(debouncedAddSearch)}&limit=10`,
      ),
    enabled: !!open?.sectionId && debouncedAddSearch.length > 1,
  });

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["collections"] });
    qc.invalidateQueries({ queryKey: ["collection-children"] });
    qc.invalidateQueries({ queryKey: ["collection-missing"] });
    qc.invalidateQueries({ queryKey: ["items"] });
    qc.invalidateQueries({ queryKey: ["item"] });
    qc.invalidateQueries({ queryKey: ["dashboard"] });
  };

  const editCollection = useMutation({
    mutationFn: (input: EditCollectionInput) =>
      api(`/api/collections/${openKey}/edit`, { method: "PUT", body: JSON.stringify(input) }),
    onSuccess: () => {
      invalidate();
      setEditing(false);
    },
  });

  const addItem = useMutation({
    mutationFn: (itemRatingKey: string) =>
      api(`/api/collections/${openKey}/items`, {
        method: "POST",
        body: JSON.stringify({ itemRatingKeys: [itemRatingKey] }),
      }),
    onSuccess: invalidate,
  });

  const removeItem = useMutation({
    mutationFn: (itemRatingKey: string) =>
      api(`/api/collections/${openKey}/items/${itemRatingKey}`, { method: "DELETE" }),
    onSuccess: invalidate,
  });

  const deleteCollection = useMutation({
    mutationFn: () => api(`/api/collections/${openKey}`, { method: "DELETE" }),
    onSuccess: () => {
      invalidate();
      setConfirmDelete(false);
      setOpenKey(null);
    },
  });

  const massDelete = useMutation({
    mutationFn: async () => {
      for (const key of selected) {
        await api(`/api/collections/${key}`, { method: "DELETE" });
        toggleSelect(key);
      }
    },
    onSuccess: () => setConfirmMassDelete(false),
    onSettled: invalidate,
  });

  const toggleSelect = (ratingKey: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(ratingKey)) next.delete(ratingKey);
      else next.add(ratingKey);
      return next;
    });
  };

  const childKeys = new Set(children?.map((c) => c.ratingKey) ?? []);
  const candidates =
    addCandidates?.items.filter(
      (i) => !childKeys.has(i.ratingKey) && i.type !== "collection" && i.ratingKey !== openKey,
    ) ?? [];

  return (
    <main>
      <Topbar
        title="Collections"
        actions={
          <Button size="sm" onClick={() => setCreateOpen(true)}>
            <Plus className="h-4 w-4" /> New collection
          </Button>
        }
      />
      <div className="space-y-6 p-4 pb-24 md:p-8 md:pb-24">
        <DiscoverPanel />

        {loadError && !collections ? (
          <LoadError error={loadError} onRetry={refetch} />
        ) : !collections ? (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(180px,1fr))] sm:gap-4">
            {Array.from({ length: 8 }).map((_, i) => (
              <Skeleton key={i} className="aspect-[2/3] rounded-lg" />
            ))}
          </div>
        ) : collections.length === 0 ? (
          <EmptyState
            icon={SquareStack}
            title="No collections yet"
            description="Pick the titles yourself, or set rules like a genre and a decade and let Plex keep it filled."
            action={
              <Button variant="outline" className="mt-2" onClick={() => setCreateOpen(true)}>
                <Plus className="h-4 w-4" /> New collection
              </Button>
            }
          />
        ) : (
          <>
            {collections.length > 12 && (
              <div className="relative max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  aria-label="Search your collections"
                  placeholder={`Search ${collections.length} collections`}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-9"
                />
              </div>
            )}
            {shown?.length === 0 && (
              <p className="text-sm text-muted-foreground">No collection is called “{search.trim()}”.</p>
            )}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-[repeat(auto-fill,minmax(180px,1fr))] sm:gap-4">
              {shown?.map((c) => {
                const isSelected = selected.has(c.ratingKey);
                const selectionMode = selected.size > 0;
                return (
                  <div key={c.ratingKey} className="group relative">
                    <button
                      onClick={() =>
                        selectionMode ? toggleSelect(c.ratingKey) : setOpenKey(c.ratingKey)
                      }
                      className="block w-full text-left"
                    >
                      <div
                        className={cn(
                          "aspect-[2/3] overflow-hidden rounded-lg border bg-secondary/40 shadow-[0_8px_20px_-10px_rgba(0,0,0,0.55)] transition-[border-color,box-shadow] duration-300 hover:shadow-[0_16px_32px_-12px_rgba(0,0,0,0.7)]",
                          isSelected
                            ? "border-primary ring-2 ring-primary"
                            : "border-border/60 group-hover:border-foreground/25",
                        )}
                      >
                        {c.thumb ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={imageUrl(c.thumb, 360, 540)}
                            alt=""
                            loading="lazy"
                            className={cn(
                              "h-full w-full object-cover transition-opacity",
                              isSelected && "opacity-80",
                            )}
                          />
                        ) : (
                          <div className="flex h-full items-center justify-center">
                            <SquareStack className="h-10 w-10 text-muted-foreground/50" />
                          </div>
                        )}
                      </div>
                      <div className="mt-2 px-0.5">
                        <p className="truncate leading-tight">{c.title}</p>
                        <p className="mt-0.5 font-mono text-xs tabular-nums text-muted-foreground">
                          {c.childCount} item{c.childCount === 1 ? "" : "s"}
                          {c.sectionTitle ? ` · ${c.sectionTitle}` : ""}
                          {c.smart ? " · smart" : ""}
                        </p>
                      </div>
                    </button>
                    <button
                      onClick={() => toggleSelect(c.ratingKey)}
                      aria-label={`${isSelected ? "Deselect" : "Select"} ${c.title}`}
                      className={cn(
                        "absolute left-2 top-2 flex h-6 w-6 items-center justify-center rounded-full border transition-[background-color,border-color,opacity,transform] duration-300 ease-[var(--spring)]",
                        isSelected
                          ? "scale-110 border-primary bg-primary text-primary-foreground"
                          : "border-white/50 bg-black/50 text-transparent opacity-0 group-hover:opacity-100 focus-visible:text-white focus-visible:opacity-100 [@media(hover:none)]:opacity-100",
                        selectionMode && "opacity-100",
                      )}
                    >
                      <Check className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </div>

      {selected.size > 0 && (
        <div className="animate-rise-in fixed bottom-[max(1.5rem,env(safe-area-inset-bottom))] left-1/2 z-50 flex max-w-[calc(100vw-1.5rem)] -translate-x-1/2 items-center gap-2 whitespace-nowrap glass-bar rounded-full sm:gap-3 border border-border py-2 pl-5 pr-2 shadow-[0_12px_32px_rgba(0,0,0,0.35)]">
          <span className="text-sm font-medium">{selected.size} selected</span>
          <Button size="sm" variant="destructive" onClick={() => setConfirmMassDelete(true)}>
            <Trash2 className="h-4 w-4" /> Delete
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

      <Sheet open={!!open} onClose={() => setOpenKey(null)} label={open?.title}>
        {open && (
          <div className="space-y-5 p-4 sm:p-6">
            <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3 sm:grid-rows-[auto_1fr]">
              <button
                onClick={() => setPickerOpen(true)}
                className="group/cposter relative h-36 w-24 sm:row-span-2 overflow-hidden rounded-lg border border-border shadow-lg"
                title="Change collection poster"
              >
                {open.thumb ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={imageUrl(open.thumb, 200, 300)}
                    alt=""
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <span className="flex h-full items-center justify-center bg-secondary/60">
                    <SquareStack className="h-6 w-6 text-muted-foreground" />
                  </span>
                )}
                <span className="absolute inset-0 flex items-center justify-center bg-black/60 text-center text-xs font-medium text-white opacity-0 transition-opacity group-hover/cposter:opacity-100">
                  Change poster
                </span>
              </button>

              <div className="min-w-0 pr-8">
                {editing ? (
                  <Input
                    aria-label="Collection name"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                  />
                ) : (
                  <h2 className="text-xl font-medium">{open.title}</h2>
                )}
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <Badge variant="secondary">
                    {open.childCount} item{open.childCount === 1 ? "" : "s"}
                  </Badge>
                  {open.sectionTitle && <Badge variant="outline">{open.sectionTitle}</Badge>}
                  {open.smart && <Badge>Smart</Badge>}
                </div>
              </div>

              <div className="col-span-2 flex flex-wrap items-center gap-2 self-start sm:col-span-1 sm:col-start-2">
                {editing ? (
                  <>
                    <Button
                      size="sm"
                      loading={editCollection.isPending}
                      onClick={() =>
                        editCollection.mutate({
                          title:
                            title.trim() && title.trim() !== open.title ? title.trim() : undefined,
                          summary: summary !== (open.summary ?? "") ? summary : undefined,
                        })
                      }
                    >
                      <Check className="h-3.5 w-3.5" /> Save
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                      Cancel
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        setTitle(open.title);
                        setSummary(open.summary ?? "");
                        setEditing(true);
                      }}
                    >
                      <Pencil className="h-3.5 w-3.5" /> Edit
                    </Button>
                    {open.smart && (
                      <Button size="sm" variant="outline" onClick={() => setFiltersOpen(true)}>
                        <SlidersHorizontal className="h-3.5 w-3.5" /> Change rules
                      </Button>
                    )}
                    <Button size="sm" variant="outline" onClick={() => setGenOpen(true)}>
                      <ImagePlus className="h-3.5 w-3.5" /> Generate poster
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => setConfirmDelete(true)}
                    >
                      <Trash2 className="h-3.5 w-3.5" /> Delete
                    </Button>
                  </>
                )}
              </div>
            </div>

            <ErrorNote error={editCollection.error ?? addItem.error ?? removeItem.error} />

            <ProvenanceNote ratingKey={open.ratingKey} />

            <CollectionDisplayPanel ratingKey={open.ratingKey} smart={open.smart} />

            {editing ? (
              <div className="space-y-1.5">
                <Label htmlFor="csummary">Summary</Label>
                <textarea
                  id="csummary"
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  rows={3}
                  className="w-full rounded-md border border-input bg-background/50 px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
            ) : (
              open.summary && <p className="text-sm text-muted-foreground">{open.summary}</p>
            )}

            {open.smart && (
              <p className="text-sm text-muted-foreground">
                Plex keeps this one filled by its rules, so titles come and go by themselves.
              </p>
            )}

            {/* Add items */}
            {!open.smart && (
              <div className="space-y-2 pt-2">
                <h3 className="text-sm font-medium text-muted-foreground">
                  Add items
                </h3>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                  <Input
                    aria-label="Search this library for titles to add"
                    placeholder="Search this library"
                    value={addSearch}
                    onChange={(e) => setAddSearch(e.target.value)}
                    className="pl-9"
                  />
                </div>
                {debouncedAddSearch.length > 1 && (
                  <div className="space-y-1">
                    {candidates.length === 0 ? (
                      <p className="px-1 py-2 text-sm text-muted-foreground">
                        No matches outside this collection.
                      </p>
                    ) : (
                      candidates.map((i) => (
                        <button
                          key={i.ratingKey}
                          disabled={addItem.isPending}
                          onClick={() => addItem.mutate(i.ratingKey)}
                          className="flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-secondary/60 disabled:opacity-50"
                        >
                          {i.thumb && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={imageUrl(i.thumb, 60, 90)}
                              alt=""
                              className="h-12 w-8 rounded object-cover"
                            />
                          )}
                          <span className="flex-1 truncate">
                            {i.title}
                            {i.year ? (
                              <span className="text-muted-foreground"> ({i.year})</span>
                            ) : null}
                          </span>
                          <Plus className="h-4 w-4 text-primary" />
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Missing from this collection (matched via TMDb) */}
            {completeness && (
              <div className="space-y-2 pt-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-medium text-muted-foreground">
                    Missing from this collection
                  </h3>
                  <button
                    onClick={() => setLinkOpen(true)}
                    className="inline-flex items-center gap-1 text-xs text-primary underline-offset-2 hover:underline"
                  >
                    {completeness.tmdbCollectionName ? "Change match" : "Pick a TMDb collection"}
                  </button>
                </div>

                <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                  {completeness.tmdbCollectionName ? (
                    <>
                      Comparing against
                      <a
                        href={completeness.tmdbCollectionUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-primary underline-offset-2 hover:underline"
                      >
                        {completeness.tmdbCollectionName} <ExternalLink className="h-3 w-3" />
                      </a>
                      <Badge variant={completeness.matchSource === "title" ? "outline" : "secondary"}>
                        {completeness.matchSource === "manual"
                          ? "pinned by you"
                          : completeness.matchSource === "contents"
                            ? "matched from contents"
                            : "guessed from title"}
                      </Badge>
                    </>
                  ) : integrations?.tmdbConfigured === false ? (
                    "Add a TMDb API key in Settings to see what’s missing."
                  ) : (
                    "No TMDb collection matched. Pick one to see what’s missing."
                  )}
                </p>
                {completeness.missing.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    <Pill
                      on={hideUnreleased}
                      onClick={() => setHideUnreleased((v) => !v)}
                      className="h-7 px-3 text-xs"
                    >
                      Hide unreleased
                    </Pill>
                    <Pill
                      on={hideNotInLibrary}
                      onClick={() => setHideNotInLibrary((v) => !v)}
                      className="h-7 px-3 text-xs"
                    >
                      Hide what I don’t have
                    </Pill>
                  </div>
                )}
                {!completeness.tmdbCollectionName ? null : visibleMissing.length === 0 ? (
                  <p className="flex items-center gap-1.5 text-sm text-success">
                    <Check className="h-4 w-4" />
                    {completeness.missing.length === 0
                      ? "Complete, every film TMDb lists is here"
                      : `Complete, apart from ${hiddenCount} hidden here`}
                  </p>
                ) : (
                  <div className="space-y-1">
                    {visibleMissing.map((m) => (
                      <div
                        key={m.tmdbId}
                        className="flex items-center gap-3 rounded-md px-2 py-1.5 text-sm"
                      >
                        {m.posterUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={m.posterUrl}
                            alt=""
                            loading="lazy"
                            className="h-12 w-8 rounded object-cover"
                          />
                        ) : (
                          <span className="flex h-12 w-8 items-center justify-center rounded bg-secondary text-muted-foreground">
                            ?
                          </span>
                        )}
                        <span className="flex-1 truncate">
                          {m.title}
                          {m.year ? (
                            <span className="text-muted-foreground"> ({m.year})</span>
                          ) : null}
                          {m.unreleased && (
                            <Badge variant="outline" className="ml-1.5">
                              unreleased
                            </Badge>
                          )}
                        </span>
                        {m.ratingKey ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={addItem.isPending}
                            onClick={() => addItem.mutate(m.ratingKey!)}
                          >
                            <Plus className="h-3.5 w-3.5" /> Add
                          </Button>
                        ) : downloading.has(m.tmdbId) ? (
                          <Badge variant="secondary" className="gap-1">
                            <Download className="h-3 w-3" /> downloading
                          </Badge>
                        ) : radarrOn && !m.unreleased ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              requestDownload.reset();
                              setRequestItem(m);
                            }}
                          >
                            <Download className="h-3.5 w-3.5" /> Request
                          </Button>
                        ) : (
                          <Badge variant="outline">not in library</Badge>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Children */}
            {childrenError && !children ? (
              <LoadError error={childrenError} onRetry={loadChildren} className="py-10" />
            ) : !children ? (
              <div className="grid grid-cols-3 gap-3">
                {Array.from({ length: 6 }).map((_, i) => (
                  <Skeleton key={i} className="aspect-[2/3] rounded-md" />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-3">
                {(showAll ? children : children.slice(0, FIRST_TITLES)).map((item) => (
                  <div key={item.ratingKey} className="group relative">
                    <button
                      onClick={() => setOpenItem(item.ratingKey)}
                      className="block w-full overflow-hidden rounded-lg border border-border/60 bg-secondary/40 transition-colors hover:border-foreground/25"
                    >
                      <div className="aspect-[2/3]">
                        {item.thumb && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={imageUrl(item.thumb, 200, 300)}
                            alt={item.title}
                            loading="lazy"
                            className="h-full w-full object-cover"
                          />
                        )}
                      </div>
                    </button>
                    {!open.smart && (
                      <button
                        aria-label={`Remove ${item.title}`}
                        disabled={removeItem.isPending}
                        onClick={() => removeItem.mutate(item.ratingKey)}
                        className="absolute right-1.5 top-1.5 rounded-full bg-black/70 p-1 text-white/80 opacity-0 transition-opacity hover:bg-destructive hover:text-white focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                    <p className="mt-1 truncate text-xs">{item.title}</p>
                  </div>
                ))}
                {!showAll && children.length > FIRST_TITLES && (
                  <Button
                    variant="outline"
                    className="col-span-3"
                    onClick={() => setShowAll(true)}
                  >
                    Show all {children.length.toLocaleString()}
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </Sheet>

      {open && (
        <ItemDrawer
          ratingKey={openItem}
          sectionId={open.sectionId ?? ""}
          onClose={() => setOpenItem(null)}
        />
      )}

      {open && (
        <LinkCollectionDialog
          open={linkOpen}
          onClose={() => setLinkOpen(false)}
          ratingKey={open.ratingKey}
          collectionTitle={open.title}
          currentId={completeness?.tmdbCollectionId}
          isPinned={completeness?.matchSource === "manual"}
        />
      )}

      {open && (
        <GeneratePosterDialog
          open={genOpen}
          onClose={() => setGenOpen(false)}
          ratingKey={open.ratingKey}
          defaultTitle={open.title}
          onApplied={() => {
            invalidate();
            setGenOpen(false);
          }}
        />
      )}

      {open && pickerOpen && (
        <PosterPicker
          open
          onClose={() => setPickerOpen(false)}
          ratingKey={open.ratingKey}
          itemTitle={open.title}
          kind="poster"
          itemType="collection"
        />
      )}

      {open?.smart && filtersOpen && (
        <SmartFiltersDialog
          collection={open}
          onClose={() => setFiltersOpen(false)}
          onSaved={() => {
            invalidate();
            setFiltersOpen(false);
          }}
        />
      )}

      <NewCollectionDialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(ratingKey) => {
          invalidate();
          setCreateOpen(false);
          setOpenKey(ratingKey);
        }}
      />

      <ConfirmDialog
        open={confirmMassDelete}
        onClose={() => setConfirmMassDelete(false)}
        title={`Delete ${selected.size} collection${selected.size === 1 ? "" : "s"}?`}
        action={`Delete ${selected.size}`}
        loading={massDelete.isPending}
        error={massDelete.error}
        onConfirm={() => massDelete.mutate()}
      >
        <p>
          The selected collections will be deleted from Plex. The movies and shows inside them are
          not touched.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        title="Delete collection?"
        action="Delete"
        loading={deleteCollection.isPending}
        error={deleteCollection.error}
        onConfirm={() => deleteCollection.mutate()}
      >
        <p>
          “{open?.title}” will be deleted from Plex. The movies and shows inside it are not touched.
        </p>
      </ConfirmDialog>

      <ArrRequestDialog
        open={!!requestItem}
        target="Radarr"
        title={requestItem ? `${requestItem.title}${requestItem.year ? ` (${requestItem.year})` : ""}` : ""}
        loading={requestDownload.isPending}
        error={requestDownload.error?.message}
        onClose={() => setRequestItem(null)}
        onConfirm={() => requestItem && requestDownload.mutate(requestItem)}
      />
    </main>
  );
}

function LinkCollectionDialog({
  open,
  onClose,
  ratingKey,
  collectionTitle,
  currentId,
  isPinned,
}: {
  open: boolean;
  onClose: () => void;
  ratingKey: string;
  collectionTitle: string;
  currentId?: number;
  isPinned?: boolean;
}) {
  const qc = useQueryClient();
  const [query, setQuery] = React.useState("");
  const debounced = useDebounced(query.trim());

  React.useEffect(() => {
    if (open) setQuery(collectionTitle.replace(/\s+collection\s*$/i, "").trim());
  }, [open, collectionTitle]);

  const { data: options, isFetching, error } = useQuery({
    queryKey: ["tmdb-collections", debounced],
    queryFn: () =>
      api<TmdbCollectionOption[]>(`/api/tmdb/collections?q=${encodeURIComponent(debounced)}`),
    enabled: open && debounced.length > 1,
  });

  const finish = () => {
    qc.invalidateQueries({ queryKey: ["collection-missing"] });
    onClose();
  };

  const link = useMutation({
    mutationFn: (option: TmdbCollectionOption) =>
      api(`/api/collections/${ratingKey}/link`, {
        method: "PUT",
        body: JSON.stringify({ tmdbCollectionId: option.id, tmdbCollectionName: option.name }),
      }),
    onSuccess: finish,
  });

  const unlink = useMutation({
    mutationFn: () => api(`/api/collections/${ratingKey}/link`, { method: "DELETE" }),
    onSuccess: finish,
  });

  return (
    <Dialog open={open} onClose={onClose} title="Which TMDb collection is this?" className="max-w-lg">
      <div className="space-y-4">
        <p className="text-sm text-muted-foreground">
          MetaMagic uses this to work out what’s missing. Search for the film series, like “The Lord
          of the Rings”, and pick the collection that holds the movies.
        </p>
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            data-autofocus
            aria-label="Search TMDb"
            placeholder="Search TMDb"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className="pl-9"
          />
        </div>

        <div className="max-h-72 space-y-1 overflow-y-auto pr-1">
          {isFetching && !options ? (
            <p className="px-1 py-2 text-sm text-muted-foreground">Searching…</p>
          ) : options && options.length > 0 ? (
            options.map((o) => (
              <button
                key={o.id}
                disabled={link.isPending}
                onClick={() => link.mutate(o)}
                className={cn(
                  "flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-secondary/60 disabled:opacity-50",
                  o.id === currentId && "bg-secondary/60",
                )}
              >
                {o.posterUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={o.posterUrl} alt="" className="h-12 w-8 rounded object-cover" />
                ) : (
                  <span className="h-12 w-8 rounded bg-secondary" />
                )}
                <span className="flex-1 truncate">{o.name}</span>
                {o.id === currentId ? (
                  <Badge variant="success">current</Badge>
                ) : (
                  <Plus className="h-4 w-4 text-primary" />
                )}
              </button>
            ))
          ) : options ? (
            <p className="px-1 py-2 text-sm text-muted-foreground">
              No TMDb collections matched that search.
            </p>
          ) : null}
        </div>
        <ErrorNote error={error ?? link.error ?? unlink.error} />

        {isPinned && (
          <Button variant="outline" size="sm" loading={unlink.isPending} onClick={() => unlink.mutate()}>
            Clear pin (back to automatic)
          </Button>
        )}
      </div>
    </Dialog>
  );
}

function GeneratePosterDialog({
  open,
  onClose,
  ratingKey,
  defaultTitle,
  onApplied,
}: {
  open: boolean;
  onClose: () => void;
  ratingKey: string;
  defaultTitle: string;
  onApplied: () => void;
}) {
  type Style = "backdrop" | "collage";
  const [title, setTitle] = React.useState(defaultTitle);
  const [style, setStyle] = React.useState<Style>("backdrop");
  const [source, setSource] = React.useState<string>("auto");
  const [src, setSrc] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [applying, setApplying] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const { data: sources } = useQuery({
    queryKey: ["poster-sources", ratingKey],
    queryFn: () => api<PosterSources>(`/api/collections/${ratingKey}/poster/sources`),
    enabled: open,
  });

  // Pictures can take different times to draw, so only the last one asked for counts.
  const latest = React.useRef(0);
  const generate = React.useCallback(
    async (p: { title: string; style: Style; source: string }) => {
      const mine = ++latest.current;
      setLoading(true);
      setError(null);
      try {
        const res = await fetch(`/api/collections/${ratingKey}/poster/generate`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(p),
          signal: AbortSignal.timeout(40_000),
        });
        if (!res.ok) {
          const b = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(b.error ?? `Failed to generate (${res.status})`);
        }
        const blob = await res.blob();
        if (mine !== latest.current) return;
        setSrc((old) => {
          if (old) URL.revokeObjectURL(old);
          return URL.createObjectURL(blob);
        });
      } catch (e) {
        if (mine === latest.current) setError((e as Error).message);
      } finally {
        if (mine === latest.current) setLoading(false);
      }
    },
    [ratingKey],
  );

  React.useEffect(() => {
    if (open) {
      setTitle(defaultTitle);
      setStyle("backdrop");
      setSource("auto");
      void generate({ title: defaultTitle, style: "backdrop", source: "auto" });
    } else {
      latest.current++;
      setSrc((old) => {
        if (old) URL.revokeObjectURL(old);
        return null;
      });
    }
  }, [open, defaultTitle, generate]);

  const pickStyle = (s: Style) => {
    setStyle(s);
    void generate({ title, style: s, source });
  };
  const pickSource = (s: string) => {
    setSource(s);
    setStyle("backdrop");
    void generate({ title, style: "backdrop", source: s });
  };
  const shuffle = () => {
    const members = sources?.members ?? [];
    if (members.length === 0) return;
    pickSource(members[Math.floor(Math.random() * members.length)].ratingKey);
  };

  const apply = async () => {
    setApplying(true);
    setError(null);
    try {
      const res = await fetch(`/api/collections/${ratingKey}/poster/apply`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, style, source }),
      });
      if (!res.ok) {
        const b = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(b.error ?? `Failed to apply (${res.status})`);
      }
      onApplied();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setApplying(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="Generate a collection poster" className="max-w-3xl">
      <div className="grid gap-4 sm:grid-cols-[1fr_240px]">
        <div className="order-2 space-y-3 sm:order-1">
          <div className="space-y-1.5">
            <Label htmlFor="gen-title">Title</Label>
            <Input id="gen-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>

          <div className="space-y-1.5">
            <Label className="text-xs">Style</Label>
            <div className="flex gap-1.5">
              <Pill on={style === "backdrop"} onClick={() => pickStyle("backdrop")}>
                Backdrop
              </Pill>
              <Pill on={style === "collage"} onClick={() => pickStyle("collage")}>
                <Images className="h-3.5 w-3.5" /> Collage
              </Pill>
            </div>
          </div>

          {style === "backdrop" && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs">Background</Label>
                <button
                  className="inline-flex items-center gap-1 text-xs text-primary hover:underline disabled:opacity-40"
                  disabled={!sources?.members.length}
                  onClick={shuffle}
                >
                  <Shuffle className="h-3 w-3" /> Shuffle
                </button>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Pill on={source === "auto"} onClick={() => pickSource("auto")}>
                  Auto
                </Pill>
                {sources?.collectionArt && (
                  <Pill on={source === "collection"} onClick={() => pickSource("collection")}>
                    Collection art
                  </Pill>
                )}
                {sources?.tmdbBackdrop && (
                  <Pill on={source === "tmdb"} onClick={() => pickSource("tmdb")}>
                    TMDb backdrop
                  </Pill>
                )}
              </div>
              {sources && sources.members.length > 0 && (
                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  {sources.members.map((m) => (
                    <button
                      key={m.ratingKey}
                      onClick={() => pickSource(m.ratingKey)}
                      title={`Use ${m.title}'s artwork`}
                      className={cn(
                        "relative h-20 w-[3.4rem] shrink-0 overflow-hidden rounded border transition-colors",
                        source === m.ratingKey
                          ? "border-primary ring-2 ring-primary"
                          : "border-border/60 hover:border-primary/60",
                      )}
                    >
                      {m.thumb ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={imageUrl(m.thumb, 80, 120)}
                          alt=""
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span className="flex h-full items-center justify-center bg-secondary/50 text-muted-foreground">
                          ?
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <ErrorNote error={error} />

          <div className="flex justify-end gap-2 pt-1">
            <Button
              variant="outline"
              loading={loading}
              onClick={() => void generate({ title, style, source })}
            >
              Regenerate
            </Button>
            <Button loading={applying} disabled={!src || loading} onClick={apply}>
              <Check className="h-4 w-4" /> Apply to collection
            </Button>
          </div>
        </div>

        <div className="order-1 flex justify-center sm:order-2">
          {src ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={src}
              alt="Generated poster preview"
              className={cn(
                "h-80 rounded-lg border border-border/60 transition-opacity",
                loading && "opacity-50",
              )}
            />
          ) : (
            <Skeleton className="h-80 w-[213px] rounded-lg" />
          )}
        </div>
      </div>
    </Dialog>
  );
}

function NewCollectionDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (ratingKey: string) => void;
}) {
  const [name, setName] = React.useState("");
  const [sectionId, setSectionId] = React.useState<string>("");
  const [search, setSearch] = React.useState("");
  const debounced = useDebounced(search.trim());
  const [picked, setPicked] = React.useState<Map<string, MediaItem>>(new Map());
  const [smart, setSmart] = React.useState(false);
  const [filter, setFilter] = React.useState<SmartFilter>(EMPTY_FILTER);

  const { data: sections, error: sectionsError } = useQuery({
    queryKey: ["sections"],
    queryFn: () => api<LibrarySection[]>("/api/library/sections"),
    enabled: open,
  });
  const section = sections?.find((s) => s.id === sectionId);

  React.useEffect(() => {
    if (!sectionId && sections?.length) setSectionId(sections[0].id);
  }, [sections, sectionId]);

  React.useEffect(() => {
    setPicked(new Map());
    setSearch("");
    setFilter(EMPTY_FILTER);
  }, [sectionId]);

  const { data: found, error: searchError } = useQuery({
    queryKey: ["create-collection-search", sectionId, debounced],
    queryFn: () =>
      api<PagedResult<MediaItem>>(
        `/api/library/sections/${sectionId}/items?search=${encodeURIComponent(debounced)}&limit=8`,
      ),
    enabled: open && !!sectionId && debounced.length > 1,
  });

  const create = useMutation({
    mutationFn: () =>
      api<PlexCollection>(smart ? "/api/smart-collections" : "/api/collections", {
        method: "POST",
        body: JSON.stringify({
          sectionId,
          title: name.trim(),
          ...(smart ? { filter } : { itemRatingKeys: [...picked.keys()] }),
        }),
      }),
    onSuccess: (created) => {
      setName("");
      setPicked(new Map());
      setFilter(EMPTY_FILTER);
      onCreated(created.ratingKey);
    },
  });

  return (
    <Dialog open={open} onClose={onClose} title="New collection" className="max-w-xl">
      <div className="-mx-2 max-h-[60vh] space-y-5 overflow-y-auto px-2 pb-1">
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5">
            <Pill on={!smart} onClick={() => setSmart(false)}>
              I pick the titles
            </Pill>
            <Pill on={smart} onClick={() => setSmart(true)}>
              Plex fills it by rules
            </Pill>
          </div>
          {smart && (
            <p className="text-sm text-muted-foreground">
              Plex adds titles that fit, and takes out the ones that stop fitting, by itself.
            </p>
          )}
        </div>

        <div className="space-y-2">
          <Label htmlFor="nc-name">Name</Label>
          <Input
            id="nc-name"
            placeholder={smart ? "e.g. Best of the 80s" : "e.g. Fast & Furious"}
            value={name}
            onChange={(e) => setName(e.target.value)}
            data-autofocus
          />
        </div>

        {sections && sections.length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            {sections.map((s) => (
              <Pill key={s.id} on={s.id === sectionId} onClick={() => setSectionId(s.id)}>
                {s.title}
              </Pill>
            ))}
          </div>
        )}

        {smart ? (
          section && (
            <SmartFilters
              key={section.id}
              section={section}
              filter={filter}
              onChange={setFilter}
            />
          )
        ) : (
          <>
            <div className="space-y-2">
              <Label htmlFor="nc-search">Add at least one item</Label>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  id="nc-search"
                  placeholder="Search this library"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="pl-9"
                />
              </div>
            </div>

            {picked.size > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {[...picked.values()].map((i) => (
                  <Badge key={i.ratingKey} variant="secondary" className="pr-1">
                    {i.title}
                    <button
                      aria-label={`Remove ${i.title}`}
                      onClick={() =>
                        setPicked((prev) => {
                          const next = new Map(prev);
                          next.delete(i.ratingKey);
                          return next;
                        })
                      }
                      className="ml-0.5 rounded-full p-0.5 hover:bg-secondary-foreground/20"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </Badge>
                ))}
              </div>
            )}

            {debounced.length > 1 && (
              <div className="max-h-48 space-y-1 overflow-y-auto pr-1">
                {found?.items
                  .filter((i) => !picked.has(i.ratingKey) && i.type !== "collection")
                  .map((i) => (
                    <button
                      key={i.ratingKey}
                      onClick={() => setPicked((prev) => new Map(prev).set(i.ratingKey, i))}
                      className="flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-secondary/60"
                    >
                      {i.thumb && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={imageUrl(i.thumb, 60, 90)}
                          alt=""
                          className="h-12 w-8 rounded object-cover"
                        />
                      )}
                      <span className="flex-1 truncate">
                        {i.title}
                        {i.year ? <span className="text-muted-foreground"> ({i.year})</span> : null}
                      </span>
                      <Plus className="h-4 w-4 text-primary" />
                    </button>
                  ))}
              </div>
            )}
          </>
        )}
      </div>

      <div className="mt-4 space-y-4 border-t border-border pt-4">
        {smart && section && <SmartMatches section={section} filter={filter} />}
        <ErrorNote error={create.error ?? sectionsError ?? searchError} />
        <Button
          className="w-full"
          loading={create.isPending}
          disabled={!name.trim() || !section || (smart ? !filterReady(filter) : picked.size === 0)}
          onClick={() => create.mutate()}
        >
          {smart
            ? "Create smart collection"
            : picked.size === 0
              ? "Create collection"
              : `Create collection with ${picked.size} item${picked.size === 1 ? "" : "s"}`}
        </Button>
      </div>
    </Dialog>
  );
}
