"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Check,
  CheckCircle2,
  ExternalLink,
  ImageIcon,
  Link2,
  Loader2,
  Upload,
  XCircle,
} from "lucide-react";
import type {
  ArtworkKind,
  ArtworkLinks,
  ArtworkOption,
  EpisodeCard,
  IntegrationsStatus,
  JobStatus,
  MediuxTrackedSets,
  TpdbSetResult,
} from "@metamagic/shared";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { EpisodeCards } from "./episode-cards";
import { MediuxImportPanel } from "./mediux-import-panel";
import { MediuxSets, type MediuxScopeType } from "./mediux-sets";

interface PosterPickerProps {
  open: boolean;
  onClose: () => void;
  ratingKey: string;
  itemTitle: string;
  kind: ArtworkKind;
  /** Plex item type ("movie" | "show" | "season" | "episode" | "collection"…) */
  itemType?: string;
  initialTab?: PosterPickerTab;
}

/** "cards" lists a season's episodes; the rest are places to get artwork from. */
export type PosterPickerTab = "plex" | "tmdb" | "mediux" | "url" | "yaml" | "cards";

const hasMediuxSets = (type?: string): type is MediuxScopeType =>
  type === "movie" || type === "show" || type === "season" || type === "collection";

const TPDB_SET_RE = /^https?:\/\/(?:www\.)?theposterdb\.com\/set\/\d+/i;

export function PosterPicker({
  open,
  onClose,
  ratingKey,
  itemTitle,
  kind,
  itemType,
  initialTab = "plex",
}: PosterPickerProps) {
  const qc = useQueryClient();
  const [tab, setTab] = React.useState<PosterPickerTab>(initialTab);
  const [episode, setEpisode] = React.useState<EpisodeCard | null>(null);
  const [url, setUrl] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [setJobId, setSetJobId] = React.useState<string | null>(null);
  const fileRef = React.useRef<HTMLInputElement>(null);

  const isCollection = itemType === "collection";
  const isEpisode = itemType === "episode";
  const portrait = kind === "poster" && !isEpisode;
  // One grid of images to choose from. For everything but an episode, MediUX lists whole sets instead.
  const isGrid = tab === "plex" || tab === "tmdb" || (tab === "mediux" && isEpisode);
  const cleanUrl = url.trim();
  const isSetUrl = TPDB_SET_RE.test(cleanUrl);
  const isValidUrl = /^https?:\/\//i.test(cleanUrl);

  const { data: integrations } = useQuery({
    queryKey: ["integrations"],
    queryFn: () => api<IntegrationsStatus>("/api/settings/integrations"),
    enabled: open,
  });

  const { data: links } = useQuery({
    queryKey: ["artwork-links", ratingKey],
    queryFn: () => api<ArtworkLinks>(`/api/items/${ratingKey}/links`),
    enabled: open,
  });

  const { data: options, isLoading, error: listError } = useQuery({
    queryKey: ["artwork", ratingKey, kind, tab],
    queryFn: () =>
      api<ArtworkOption[]>(`/api/items/${ratingKey}/artwork?kind=${kind}&source=${tab}`),
    enabled: open && isGrid,
    retry: false,
  });

  const { data: setJob } = useQuery({
    queryKey: ["job", setJobId],
    queryFn: () => api<JobStatus<TpdbSetResult>>(`/api/jobs/${setJobId}`),
    enabled: !!setJobId,
    refetchInterval: (query) => (query.state.data?.status === "running" ? 1200 : false),
  });

  const invalidate = React.useCallback(() => {
    qc.invalidateQueries({ queryKey: ["provenance"] });
    qc.invalidateQueries({ queryKey: ["artwork", ratingKey] });
    qc.invalidateQueries({ queryKey: ["children"] });
    qc.invalidateQueries({ queryKey: ["item", ratingKey] });
    qc.invalidateQueries({ queryKey: ["items"] });
    qc.invalidateQueries({ queryKey: ["collections"] });
    qc.invalidateQueries({ queryKey: ["collection-children"] });
  }, [qc, ratingKey]);

  const jobFinished = setJob?.status === "done" || setJob?.status === "error";
  React.useEffect(() => {
    if (jobFinished) invalidate();
  }, [jobFinished, invalidate]);

  const apply = useMutation({
    mutationFn: (art: Pick<ArtworkOption, "applyUrl" | "sourceUrl">) =>
      api(`/api/items/${ratingKey}/artwork`, {
        method: "POST",
        body: JSON.stringify({ kind, url: art.applyUrl, sourceUrl: art.sourceUrl }),
      }),
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError((e as Error).message),
    onMutate: () => setError(null),
  });

  const applySet = useMutation({
    mutationFn: () =>
      api<{ jobId: string }>(`/api/collections/${ratingKey}/tpdb-set`, {
        method: "POST",
        body: JSON.stringify({ url: cleanUrl }),
      }),
    onSuccess: (data) => setSetJobId(data.jobId),
    onError: (e) => setError((e as Error).message),
    onMutate: () => setError(null),
  });

  const upload = useMutation({
    mutationFn: async (file: File) => {
      const res = await fetch(`/api/items/${ratingKey}/artwork/upload?kind=${kind}`, {
        method: "POST",
        headers: { "Content-Type": file.type || "image/jpeg" },
        body: file,
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Upload failed (${res.status})`);
      }
    },
    onSuccess: () => {
      invalidate();
      onClose();
    },
    onError: (e) => setError((e as Error).message),
    onMutate: () => setError(null),
  });

  const label = isEpisode ? "title card" : portrait ? "poster" : "background";
  const tpdbSearch =
    links?.tpdbUrl ?? `https://theposterdb.com/search?term=${encodeURIComponent(itemTitle)}`;

  // Closing or applying comes back here, to the season's list of cards.
  if (episode) {
    return (
      <PosterPicker
        open
        onClose={() => setEpisode(null)}
        ratingKey={episode.ratingKey}
        itemTitle={`${itemTitle} · ${episode.index}. ${episode.title}`}
        kind="poster"
        itemType="episode"
        initialTab="mediux"
      />
    );
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={tab === "cards" ? `Title cards — ${itemTitle}` : `Change ${label} — ${itemTitle}`}
      className="w-[96vw] max-w-[1500px]"
    >
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: "plex", label: "Plex" },
              { id: "tmdb", label: "TMDb" },
              ...(hasMediuxSets(itemType) || isEpisode ? [{ id: "mediux", label: "MediUX" }] : []),
              { id: "url", label: "URL / Upload" },
              ...(isEpisode ? [] : [{ id: "yaml", label: "MediUX YAML" }]),
              ...(itemType === "season" ? [{ id: "cards", label: "Title cards" }] : []),
            ] as { id: PosterPickerTab; label: string }[]
          ).map((t) => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={cn(
                "rounded-full border px-3.5 py-1.5 text-sm transition-colors",
                tab === t.id
                  ? "border-foreground/80 text-foreground"
                  : "border-border text-muted-foreground hover:border-foreground/30 hover:text-foreground",
              )}
            >
              {t.label}
            </button>
          ))}
          {/* These search by title, which finds nothing for a single episode. */}
          <span className={cn("ml-auto flex items-center gap-3", isEpisode && "hidden")}>
            {links?.mediuxUrl && (
              <a
                href={links.mediuxUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1.5 text-sm text-primary underline-offset-2 hover:underline"
              >
                MediUX <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
            <a
              href={tpdbSearch}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 text-sm text-primary underline-offset-2 hover:underline"
            >
              ThePosterDB <ExternalLink className="h-3.5 w-3.5" />
            </a>
          </span>
        </div>

        {tab === "cards" ? (
          <div className="max-h-[74vh] min-h-[40vh] overflow-y-auto pr-1">
            <EpisodeCards seasonKey={ratingKey} onPick={setEpisode} />
          </div>
        ) : tab === "mediux" && hasMediuxSets(itemType) ? (
          <MediuxSets ratingKey={ratingKey} itemType={itemType} onDone={onClose} />
        ) : tab === "yaml" ? (
          <div className="mx-auto max-h-[74vh] w-full max-w-3xl overflow-y-auto px-1 py-2">
            <p className="mb-3 text-sm text-muted-foreground">
              Paste the “Copy YAML” block from a MediUX set page — it applies to everything it
              matches in your libraries (shows, seasons, episode cards, movies), not just this
              item.
            </p>
            {itemType === "show" || itemType === "season" ? (
              <ShowMediuxSets
                ratingKey={ratingKey}
                itemType={itemType}
                onDone={onClose}
              />
            ) : (
              <MediuxImportPanel
                rows={8}
                onDone={onClose}
                scope={
                  itemType === "collection" || itemType === "movie"
                    ? { ratingKey, type: itemType }
                    : undefined
                }
              />
            )}
          </div>
        ) : tab !== "url" ? (
          <div className="max-h-[74vh] min-h-[40vh] overflow-y-auto pr-1">
            {isLoading ? (
              <div
                className={cn(
                  "grid gap-4",
                  portrait
                    ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
                    : "grid-cols-1 md:grid-cols-2 xl:grid-cols-3",
                )}
              >
                {Array.from({ length: 10 }).map((_, i) => (
                  <Skeleton
                    key={i}
                    className={portrait ? "aspect-[2/3]" : "aspect-video"}
                  />
                ))}
              </div>
            ) : listError ? (
              <div className="py-10 text-center text-sm text-muted-foreground">
                {(listError as Error).message}
                {tab === "tmdb" && !integrations?.tmdbConfigured && (
                  <p className="mt-2">
                    Add a free TMDb API key in{" "}
                    <a href="/settings" className="text-primary hover:underline">
                      Settings → Integrations
                    </a>
                    .
                  </p>
                )}
              </div>
            ) : options && options.length > 0 ? (
              <div
                className={cn(
                  "grid gap-4",
                  portrait
                    ? "grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5"
                    : "grid-cols-1 md:grid-cols-2 xl:grid-cols-3",
                )}
              >
                {options.map((o, i) => (
                  <button
                    key={`${o.applyUrl}-${i}`}
                    disabled={apply.isPending}
                    onClick={() => apply.mutate(o)}
                    className={cn(
                      "group relative overflow-hidden rounded-md border transition-colors",
                      portrait ? "aspect-[2/3]" : "aspect-video",
                      o.selected
                        ? "border-primary ring-2 ring-primary"
                        : "border-border/60 hover:border-foreground/25",
                      apply.isPending && "opacity-50",
                    )}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={o.previewUrl}
                      alt=""
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                    <span className="absolute bottom-0 left-0 right-0 bg-black/70 px-1.5 py-0.5 text-[11px] text-white/85">
                      {o.provider}
                    </span>
                    {o.selected && (
                      <span className="absolute right-1.5 top-1.5 rounded-full bg-primary p-1 text-primary-foreground">
                        <Check className="h-3 w-3" />
                      </span>
                    )}
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2 py-10 text-sm text-muted-foreground">
                <ImageIcon className="h-8 w-8" />
                No {label}s found here.
              </div>
            )}
          </div>
        ) : (
          <div className="mx-auto max-w-2xl space-y-4 py-2">
            <p className="text-sm text-muted-foreground">
              {isCollection
                ? "Paste an image link — or a whole ThePosterDB set link (theposterdb.com/set/…) to apply matching posters to every movie in this collection plus the collection poster."
                : "Paste an image link — ThePosterDB poster pages are converted automatically; MediUX asset links and any direct image URL work too."}
            </p>
            <div className="flex gap-2">
              <Input
                placeholder={isCollection ? "https://theposterdb.com/set/… or image link" : "https://…"}
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || !isValidUrl) return;
                  if (isCollection && isSetUrl) applySet.mutate();
                  else apply.mutate({ applyUrl: cleanUrl });
                }}
              />
              <Button
                onClick={() =>
                  isCollection && isSetUrl ? applySet.mutate() : apply.mutate({ applyUrl: cleanUrl })
                }
                disabled={
                  !isValidUrl || apply.isPending || applySet.isPending || setJob?.status === "running"
                }
                loading={apply.isPending || applySet.isPending}
              >
                <Link2 className="h-4 w-4" /> {isCollection && isSetUrl ? "Import set" : "Apply"}
              </Button>
            </div>

            {setJob && (
              <div className="space-y-2 rounded-2xl border border-border/60 bg-secondary/30 p-3">
                <p className="flex items-center gap-2 text-sm font-medium">
                  {setJob.status === "running" ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin text-primary" />
                      {setJob.current ?? "Working…"}
                    </>
                  ) : setJob.status === "error" ? (
                    <>
                      <XCircle className="h-4 w-4 text-destructive" /> {setJob.error}
                    </>
                  ) : (
                    <>
                      <CheckCircle2 className="h-4 w-4 text-success" /> Applied{" "}
                      {setJob.results.filter((r) => r.status === "applied").length} of{" "}
                      {setJob.results.length} posters
                    </>
                  )}
                </p>
                <div className="max-h-52 space-y-1 overflow-y-auto pr-1">
                  {setJob.results.map((r, i) => (
                    <div key={`${r.title}-${i}`} className="flex items-center gap-2 text-sm">
                      <span className="flex-1 truncate">{r.title}</span>
                      {r.status === "applied" ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-success" />
                      ) : r.status === "no-match" ? (
                        <span className="text-xs text-muted-foreground">not in collection</span>
                      ) : (
                        <span className="max-w-48 truncate text-xs text-destructive" title={r.error}>
                          {r.error ?? "failed"}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
                {setJob.status !== "running" && (
                  <Button size="sm" variant="outline" onClick={() => setSetJobId(null)}>
                    Import another
                  </Button>
                )}
              </div>
            )}

            <div className="flex items-center gap-3">
              <div className="h-px flex-1 bg-border" />
              <span className="text-xs text-muted-foreground">or</span>
              <div className="h-px flex-1 bg-border" />
            </div>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) upload.mutate(file);
                e.target.value = "";
              }}
            />
            <Button
              variant="outline"
              className="w-full"
              loading={upload.isPending}
              onClick={() => fileRef.current?.click()}
            >
              <Upload className="h-4 w-4" /> Upload an image file
            </Button>
          </div>
        )}

        {error && <p className="text-sm text-destructive">{error}</p>}
      </div>
    </Dialog>
  );
}

/**
 * A show's two tracked MediUX sets, side by side: one for the show & season
 * posters and one just for episode title cards. MediUX uploaders often publish
 * these separately; both are remembered and re-applied by auto-sync, so new
 * seasons pick up posters *and* cards without juggling YAMLs by hand.
 */
function ShowMediuxSets({
  ratingKey,
  itemType,
  onDone,
}: {
  ratingKey: string;
  itemType: "show" | "season";
  onDone: () => void;
}) {
  const { data: tracked } = useQuery({
    queryKey: ["mediux-tracked", ratingKey],
    queryFn: () => api<MediuxTrackedSets>(`/api/mediux/tracked/${ratingKey}?type=${itemType}`),
  });
  const scope = { ratingKey, type: itemType };

  const trackedLine = (set: { setUrl?: string } | undefined) =>
    set ? (
      <span className="text-xs text-muted-foreground">
        Tracking{" "}
        {set.setUrl ? (
          <a
            href={set.setUrl}
            target="_blank"
            rel="noreferrer"
            className="text-primary underline-offset-2 hover:underline"
          >
            {set.setUrl.replace(/^https?:\/\/(www\.)?mediux\.io\/sets\//, "MediUX set ")}
          </a>
        ) : (
          "a pasted set"
        )}{" "}
        — pasting a new one replaces it
      </span>
    ) : (
      <span className="text-xs text-muted-foreground">Nothing tracked yet</span>
    );

  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-medium">Show &amp; season posters</h3>
          {trackedLine(tracked?.main)}
        </div>
        <p className="text-xs text-muted-foreground">
          The show poster, background and season posters.
          {tracked?.episodes
            ? " Its episode cards are skipped, since a separate card set is tracked below."
            : " If the set also has episode cards, they’re applied too — unless you add a separate card set below."}
        </p>
        <MediuxImportPanel rows={6} onDone={onDone} scope={scope} slot="main" />
      </section>

      <section className="space-y-2 border-t border-border/60 pt-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="text-sm font-medium">Episode title cards</h3>
          {trackedLine(tracked?.episodes)}
        </div>
        <p className="text-xs text-muted-foreground">
          Only the episode title cards from this set are used — so you can take cards from a
          different set than the posters. Auto-sync re-applies both when new seasons arrive.
        </p>
        <MediuxImportPanel rows={6} onDone={onDone} scope={scope} slot="episodes" />
      </section>
    </div>
  );
}
