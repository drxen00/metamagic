"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, ExternalLink, ImageIcon, Pencil, Plus, Star, Tag, X } from "lucide-react";
import type {
  ArtworkKind,
  EditItemInput,
  MediaItem,
  PlexCollection,
  ShowCompleteness,
} from "@metamagic/shared";
import { api } from "@/lib/api";
import { useServer } from "@/lib/use-server";
import { cn, formatDuration, imageUrl } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClass } from "@/components/ui/button";
import { ErrorNote, LoadError } from "@/components/ui/error-note";
import { Input, Label } from "@/components/ui/input";
import { Sheet } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { AddToCollectionDialog } from "./add-to-collection-dialog";
import { ArrRequestDialog } from "./arr-request-dialog";
import { PosterPicker, type PosterPickerTab } from "./poster-picker";
import { ProvenanceNote } from "./provenance-note";

interface ItemDrawerProps {
  ratingKey: string | null;
  sectionId: string;
  onClose: () => void;
}

export function ItemDrawer({ ratingKey, sectionId, onClose }: ItemDrawerProps) {
  const qc = useQueryClient();
  const { connection, kind, name: serverName, collections: hasCollections } = useServer();
  const [addOpen, setAddOpen] = React.useState(false);
  const [editing, setEditing] = React.useState(false);
  const [pickerKind, setPickerKind] = React.useState<ArtworkKind | null>(null);
  const [seasonPicker, setSeasonPicker] = React.useState<{ season: MediaItem; tab?: PosterPickerTab } | null>(null);
  const [requestOpen, setRequestOpen] = React.useState(false);
  const [title, setTitle] = React.useState("");
  const [summary, setSummary] = React.useState("");

  const {
    data: item,
    error,
    refetch,
  } = useQuery({
    queryKey: ["item", ratingKey],
    queryFn: () => api<MediaItem>(`/api/library/items/${ratingKey}`),
    enabled: !!ratingKey,
  });

  // Item metadata only carries collection titles; resolve titles -> ratingKeys
  // via the section's collection list so we can remove memberships.
  const { data: collections } = useQuery({
    queryKey: ["collections", sectionId],
    queryFn: () => api<PlexCollection[]>(`/api/collections?sectionId=${sectionId}`),
    enabled: !!ratingKey && hasCollections,
  });

  const { data: seasons } = useQuery({
    queryKey: ["children", ratingKey],
    queryFn: () => api<MediaItem[]>(`/api/items/${ratingKey}/children`),
    enabled: !!ratingKey && item?.type === "show",
  });

  // Which aired seasons this show is missing vs TMDb, for the Sonarr request UI.
  const { data: completeness } = useQuery({
    queryKey: ["show-missing", ratingKey],
    queryFn: () => api<ShowCompleteness>(`/api/shows/${ratingKey}/missing`),
    enabled: !!ratingKey && item?.type === "show",
  });

  const requestShow = useMutation({
    mutationFn: () =>
      api("/api/arr/request", {
        method: "POST",
        body: JSON.stringify({ kind: "sonarr", id: completeness?.tvdbId, title: item?.title }),
      }),
    onSuccess: () => {
      setRequestOpen(false);
      qc.invalidateQueries({ queryKey: ["show-missing", ratingKey] });
    },
  });

  const invalidateItem = () => {
    qc.invalidateQueries({ queryKey: ["item", ratingKey] });
    qc.invalidateQueries({ queryKey: ["items"] });
  };

  const edit = useMutation({
    mutationFn: (input: EditItemInput) =>
      api(`/api/items/${ratingKey}/edit`, { method: "PUT", body: JSON.stringify(input) }),
    onSuccess: invalidateItem,
  });

  // Only what changed: the server locks every field it is sent.
  const saveFields = () => {
    const name = title.trim();
    edit.mutate(
      {
        title: name && name !== item?.title ? name : undefined,
        summary: summary !== (item?.summary ?? "") ? summary : undefined,
      },
      { onSuccess: () => setEditing(false) },
    );
  };

  const removeFromCollection = useMutation({
    mutationFn: (collectionRatingKey: string) =>
      api(`/api/collections/${collectionRatingKey}/items/${ratingKey}`, { method: "DELETE" }),
    onSuccess: () => {
      invalidateItem();
      qc.invalidateQueries({ queryKey: ["collections"] });
    },
  });

  // Another title: nothing of the last one stays behind.
  React.useEffect(() => {
    setEditing(false);
    setSeasonPicker(null);
    setRequestOpen(false);
    edit.reset();
    requestShow.reset();
    removeFromCollection.reset();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ratingKey]);

  const collectionByTitle = new Map(collections?.map((c) => [c.title, c]) ?? []);

  const serverUrl =
    kind === "jellyfin"
      ? connection?.server && ratingKey
        ? `${connection.server.url}/web/#/details?id=${ratingKey}`
        : undefined
      : connection?.server?.machineIdentifier && ratingKey
        ? `https://app.plex.tv/desktop/#!/server/${connection.server.machineIdentifier}/details?key=${encodeURIComponent(`/library/metadata/${ratingKey}`)}`
        : undefined;

  return (
    <Sheet open={!!ratingKey} onClose={onClose} label={item?.title} glow={imageUrl(item?.thumb, 200, 300)} className="max-w-2xl">
      {error && !item ? (
        <LoadError error={error} onRetry={refetch} className="m-6 mt-16" />
      ) : !item ? (
        <div className="space-y-4 p-6">
          <Skeleton className="h-72 w-48" />
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : (
        <div>
          <div className="group/art relative h-40">
            <div
              className="absolute inset-0 bg-cover bg-center [mask-image:linear-gradient(to_top,transparent,rgb(0_0_0/0.4),black)]"
              style={{
                backgroundImage: item.art ? `url(${imageUrl(item.art, 800, 450)})` : undefined,
              }}
            />
            <button
              onClick={() => setPickerKind("art")}
              className="absolute right-12 top-4 inline-flex items-center gap-1.5 rounded-2xl border border-border/60 bg-background/85 px-2.5 py-1.5 text-xs text-muted-foreground transition-colors hover:border-primary/60 hover:text-foreground"
            >
              <ImageIcon className="h-3.5 w-3.5" /> Change background
            </button>
          </div>

          <div className="relative -mt-20 space-y-5 p-4 sm:p-6">
            <div className="flex gap-4">
              <div className="relative shrink-0">
                <button
                  onClick={() => setPickerKind("poster")}
                  className="group/poster relative block h-44 w-[7.3rem] overflow-hidden rounded-lg border border-border shadow-lg"
                  title="Change poster"
                >
                  {item.thumb ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={imageUrl(item.thumb, 200, 300)}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="flex h-full items-center justify-center bg-secondary/60">
                      <ImageIcon className="h-6 w-6 text-muted-foreground" />
                    </span>
                  )}
                  <span className="absolute inset-0 flex items-center justify-center bg-black/60 text-xs font-medium text-white opacity-0 transition-opacity group-hover/poster:opacity-100">
                    Change poster
                  </span>
                </button>
                <button
                  onClick={() => setPickerKind("poster")}
                  aria-label="Change poster"
                  title="Change poster"
                  className="absolute -bottom-2 -right-2 rounded-full border border-border bg-secondary p-2 text-muted-foreground shadow-md transition-colors hover:border-primary hover:text-primary"
                >
                  <ImageIcon className="h-4 w-4" />
                </button>
              </div>

              <div className="min-w-0 flex-1 self-end">
                {editing ? (
                  <Input
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    className="text-lg font-medium"
                  />
                ) : (
                  <h2 className="text-xl font-medium leading-tight">{item.title}</h2>
                )}
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  {item.year && <Badge variant="secondary">{item.year}</Badge>}
                  {item.contentRating && <Badge variant="outline">{item.contentRating}</Badge>}
                  {item.videoResolution && (
                    <Badge variant="outline">
                      {item.videoResolution}
                    </Badge>
                  )}
                  {formatDuration(item.duration) && (
                    <Badge variant="outline">{formatDuration(item.duration)}</Badge>
                  )}
                  {!!item.audienceRating && (
                    <Badge variant="secondary">
                      <Star className="h-3 w-3 fill-warning text-warning" />
                      {item.audienceRating.toFixed(1)}
                    </Badge>
                  )}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {editing ? (
                <>
                  <Button size="sm" loading={edit.isPending} onClick={saveFields}>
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
                      setTitle(item.title);
                      setSummary(item.summary ?? "");
                      setEditing(true);
                    }}
                  >
                    <Pencil className="h-3.5 w-3.5" /> Edit metadata
                  </Button>
                  {serverUrl && (
                    <a
                      href={serverUrl}
                      target="_blank"
                      rel="noreferrer"
                      className={buttonClass({ size: "sm", variant: "outline" })}
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> Open in {serverName}
                    </a>
                  )}
                </>
              )}
              <ErrorNote error={edit.error} />
            </div>

            {ratingKey && <ProvenanceNote ratingKey={ratingKey} />}

            {editing ? (
              <div className="space-y-1.5">
                <Label htmlFor="summary">Summary</Label>
                <textarea
                  id="summary"
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  rows={5}
                  className="w-full rounded-md border border-input bg-background/50 px-3 py-2 text-sm leading-relaxed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
            ) : (
              item.summary && (
                <p className="text-sm leading-relaxed text-muted-foreground">{item.summary}</p>
              )
            )}

            <TagEditor
              icon={<Tag className="h-3.5 w-3.5" />}
              heading="Labels"
              tags={item.labels ?? []}
              placeholder="Add label…"
              onAdd={(tag) => edit.mutate({ addLabels: [tag] })}
              onRemove={(tag) => edit.mutate({ removeLabels: [tag] })}
              busy={edit.isPending}
            />

            <TagEditor
              heading="Genres"
              tags={item.genres ?? []}
              placeholder="Add genre…"
              onAdd={(tag) => edit.mutate({ addGenres: [tag] })}
              onRemove={(tag) => edit.mutate({ removeGenres: [tag] })}
              busy={edit.isPending}
            />

            {item.type === "show" && seasons && seasons.length > 0 && (
              <div className="space-y-2 pt-2">
                <h3 className="text-sm font-medium text-muted-foreground">
                  Seasons
                </h3>
                <div className="flex gap-3 overflow-x-auto pb-2">
                  {seasons.map((season) => (
                    <div key={season.ratingKey} className="w-20 shrink-0">
                      <button
                        onClick={() => setSeasonPicker({ season })}
                        className="group/season block w-full text-left"
                        title={`Change poster: ${season.title}`}
                      >
                        <div className="relative aspect-[2/3] overflow-hidden rounded-2xl border border-border/60 bg-secondary/40 transition-colors group-hover/season:border-foreground/25">
                          {season.thumb ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={imageUrl(season.thumb, 120, 180)}
                              alt=""
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <span className="flex h-full items-center justify-center">
                              <ImageIcon className="h-5 w-5 text-muted-foreground" />
                            </span>
                          )}
                          <span className="absolute inset-0 flex items-center justify-center bg-black/60 text-[10px] font-medium text-white opacity-0 transition-opacity group-hover/season:opacity-100">
                            Change
                          </span>
                        </div>
                        <p className="mt-1 truncate text-xs text-muted-foreground">{season.title}</p>
                      </button>
                      <button
                        onClick={() => setSeasonPicker({ season, tab: "cards" })}
                        className="py-1 text-xs text-primary underline-offset-2 hover:underline"
                        aria-label={`Title cards: ${season.title}`}
                      >
                        Title cards
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {item.type === "show" && completeness && completeness.missing.length > 0 && (
              <div className="space-y-2 rounded-lg border border-warning/40 bg-warning/5 p-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-medium text-warning">
                    Missing {completeness.missing.length === 1 ? "season" : "seasons"}
                  </h3>
                  {completeness.sonarrConfigured && completeness.tvdbId && (
                    <Button size="sm" variant="outline" onClick={() => setRequestOpen(true)}>
                      Request in Sonarr
                    </Button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {completeness.missing.map((s) => (
                    <Badge key={s.season} variant="outline" title={s.airDate}>
                      {s.name ?? `Season ${s.season}`}
                    </Badge>
                  ))}
                </div>
                {!completeness.sonarrConfigured && (
                  <p className="text-xs text-muted-foreground">
                    Configure Sonarr in Settings to request missing seasons.
                  </p>
                )}
              </div>
            )}

            {hasCollections && (
              <div className="space-y-2 pt-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-medium text-muted-foreground">
                    Collections
                  </h3>
                  <Button variant="outline" size="sm" onClick={() => setAddOpen(true)}>
                    <Plus className="h-3.5 w-3.5" /> Add
                  </Button>
                </div>
                {item.collections && item.collections.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {item.collections.map((c) => {
                      const collection = collectionByTitle.get(c.tag);
                      return (
                        <Badge key={c.tag} className="pr-1">
                          {c.tag}
                          {/* Plex fills smart collections itself, so there is nothing to remove from. */}
                          {collection && !collection.smart && (
                            <button
                              aria-label={`Remove from ${c.tag}`}
                              disabled={removeFromCollection.isPending}
                              onClick={() => removeFromCollection.mutate(collection.ratingKey)}
                              className={cn(
                                "ml-0.5 rounded-full p-0.5 hover:bg-primary/25",
                                removeFromCollection.isPending && "opacity-50",
                              )}
                            >
                              <X className="h-3 w-3" />
                            </button>
                          )}
                        </Badge>
                      );
                    })}
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">Not in any collection yet.</p>
                )}
                <ErrorNote error={removeFromCollection.error} />
              </div>
            )}
          </div>

          {ratingKey && (
            <>
              <AddToCollectionDialog
                open={addOpen}
                onClose={() => setAddOpen(false)}
                sectionId={item.librarySectionId ?? sectionId}
                itemRatingKeys={[ratingKey]}
              />
              {pickerKind && (
                <PosterPicker
                  open
                  onClose={() => setPickerKind(null)}
                  ratingKey={ratingKey}
                  itemTitle={item.title}
                  thumb={item.thumb}
                  kind={pickerKind}
                  itemType={item.type}
                />
              )}
              {seasonPicker && (
                <PosterPicker
                  open
                  onClose={() => setSeasonPicker(null)}
                  ratingKey={seasonPicker.season.ratingKey}
                  itemTitle={`${item.title}, ${seasonPicker.season.title}`}
                  thumb={seasonPicker.season.thumb ?? item.thumb}
                  kind="poster"
                  itemType="season"
                  initialTab={seasonPicker.tab}
                />
              )}
              <ArrRequestDialog
                open={requestOpen}
                title={item.title}
                target="Sonarr"
                loading={requestShow.isPending}
                error={requestShow.error ? (requestShow.error as Error).message : null}
                onClose={() => setRequestOpen(false)}
                onConfirm={() => requestShow.mutate()}
              />
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}

function TagEditor({
  icon,
  heading,
  tags,
  placeholder,
  onAdd,
  onRemove,
  busy,
}: {
  icon?: React.ReactNode;
  heading: string;
  tags: string[];
  placeholder: string;
  onAdd: (tag: string) => void;
  onRemove: (tag: string) => void;
  busy?: boolean;
}) {
  const [value, setValue] = React.useState("");

  const submit = () => {
    const tag = value.trim();
    if (!tag) return;
    onAdd(tag);
    setValue("");
  };

  return (
    <div className="space-y-2">
      <h3 className="flex items-center gap-1.5 text-sm font-medium text-muted-foreground">
        {icon}
        {heading}
      </h3>
      <div className="flex flex-wrap items-center gap-1.5">
        {tags.map((tag) => (
          <Badge key={tag} variant="outline" className="pr-1">
            {tag}
            <button
              aria-label={`Remove ${tag}`}
              disabled={busy}
              onClick={() => onRemove(tag)}
              className={cn("ml-0.5 rounded-full p-0.5 hover:bg-secondary", busy && "opacity-50")}
            >
              <X className="h-3 w-3" />
            </button>
          </Badge>
        ))}
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              submit();
            }
          }}
          onBlur={() => value.trim() && submit()}
          placeholder={placeholder}
          disabled={busy}
          className="h-7 w-28 rounded-full border border-dashed border-border bg-transparent px-3 text-xs placeholder:text-muted-foreground focus-visible:border-solid focus-visible:border-primary focus-visible:outline-none"
        />
      </div>
    </div>
  );
}
