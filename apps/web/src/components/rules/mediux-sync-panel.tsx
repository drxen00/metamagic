"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronDown,
  ChevronRight,
  Layers,
  Play,
  Pause,
  Plus,
  RotateCw,
  Settings,
  Trash2,
  Tv,
  X,
} from "lucide-react";
import type {
  MediuxSort,
  MediuxWatch,
  MediuxSyncMode,
  MediuxSyncState,
  UntrackedCollection,
} from "@metamagic/shared";
import { api } from "@/lib/api";
import { cn, imageUrl } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ErrorNote, LoadError } from "@/components/ui/error-note";
import { Label, NativeSelect } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { PosterPicker } from "@/components/library/poster-picker";
import { JobDialog } from "./job-log";

function relTime(ts?: number): string {
  if (!ts) return "never";
  const mins = Math.round((Date.now() - ts) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  return hours < 24 ? `${hours}h ago` : new Date(ts).toLocaleDateString();
}

const MODE_LABEL: Record<MediuxSyncMode, string> = {
  detect: "Soon after something new arrives (recommended)",
  hourly: "At most once an hour",
  daily: "At most once a day",
  weekly: "At most once a week",
};

const SORTS: Record<MediuxSort, (a: MediuxWatch, b: MediuxWatch) => number> = {
  title: (a, b) => a.title.localeCompare(b.title),
  "first-tracked": (a, b) => a.createdAt - b.createdAt,
  "recently-synced": (a, b) => (b.lastSyncedAt ?? 0) - (a.lastSyncedAt ?? 0),
};

interface Change {
  /** After /api/mediux/ */
  path: string;
  method: "POST" | "PUT" | "DELETE";
  body?: Partial<MediuxSyncState> | { enabled: boolean };
  /** What the progress window calls it, for the ones that start a job */
  title?: string;
}

/**
 * Keeps every collection and show you've styled with a MediUX set up to date.
 * One switch for all of it, and each title can be left out by itself.
 */
export function MediuxSyncPanel() {
  const qc = useQueryClient();
  const [job, setJob] = React.useState<{ id: string; title: string } | null>(null);
  const [showSettings, setShowSettings] = React.useState(false);
  const [trackedOpen, setTrackedOpen] = React.useState(false);
  const [untrackedOpen, setUntrackedOpen] = React.useState(false);
  const [sort, setSort] = React.useState<MediuxSort>("title");
  // Applying a set from a collection's poster picker also starts tracking it.
  const [addTo, setAddTo] = React.useState<UntrackedCollection | null>(null);

  const { data, error, refetch } = useQuery({
    queryKey: ["mediux-sync"],
    queryFn: () => api<MediuxSyncState>("/api/mediux/sync"),
  });
  const { data: untracked } = useQuery({
    queryKey: ["mediux-untracked"],
    queryFn: () => api<UntrackedCollection[]>("/api/mediux/untracked"),
  });

  const act = useMutation({
    mutationFn: ({ path, method, body }: Change) =>
      api<{ jobId?: string }>(`/api/mediux/${path}`, {
        method,
        body: body && JSON.stringify(body),
      }),
    onSuccess: (res, { title }) => {
      if (res.jobId) setJob({ id: res.jobId, title: title ?? "" });
      qc.invalidateQueries({ queryKey: ["mediux-sync"] });
      qc.invalidateQueries({ queryKey: ["mediux-tracked"] });
      qc.invalidateQueries({ queryKey: ["mediux-untracked"] });
    },
  });
  const busy = (path: string, method: Change["method"]) =>
    act.isPending && act.variables.path === path && act.variables.method === method;

  if (!data) {
    return error ? (
      <LoadError error={error} onRetry={refetch} />
    ) : (
      <Skeleton className="h-48 rounded-2xl" />
    );
  }

  const { enabled, watches } = data;
  const mode = data.mode ?? "detect";
  const statusLine = !enabled
    ? "Off, so the sets you applied don’t change by themselves"
    : mode === "detect"
      ? `Looks for changes about every 15 minutes. Last look: ${relTime(data.lastCheckedAt)}`
      : `Applies new artwork ${MODE_LABEL[mode].toLowerCase()}. Last look: ${relTime(data.lastCheckedAt)}`;

  return (
    <>
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1 basis-80">
              <CardTitle className="flex items-center gap-2">
                <RotateCw className="h-4 w-4 shrink-0 text-muted-foreground" /> MediUX auto-sync
              </CardTitle>
              <CardDescription className="mt-1 max-w-2xl">
                MetaMagic remembers every MediUX set you apply. With this on, new movies of a
                series join the collection and get their poster, and new seasons and episodes get
                their artwork.
              </CardDescription>
            </div>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant={enabled ? "default" : "outline"}
                aria-pressed={enabled}
                aria-label="MediUX auto-sync"
                loading={busy("sync", "PUT")}
                onClick={() =>
                  act.mutate({ path: "sync", method: "PUT", body: { enabled: !enabled } })
                }
              >
                {enabled ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                {enabled ? "On" : "Off"}
              </Button>
              <Button
                variant="ghost"
                size="icon"
                title="Settings"
                aria-label="MediUX auto-sync: settings"
                aria-expanded={showSettings}
                onClick={() => setShowSettings((s) => !s)}
              >
                <Settings className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <span
              aria-hidden
              className={cn(
                "h-2 w-2 shrink-0 rounded-full",
                enabled ? "bg-success" : "bg-muted-foreground/40",
              )}
            />
            {statusLine}
          </p>

          {showSettings && (
            <div className="space-y-2">
              <Label htmlFor="sync-mode">When it applies new artwork</Label>
              <NativeSelect
                id="sync-mode"
                className="max-w-full"
                value={mode}
                onChange={(e) =>
                  act.mutate({
                    path: "sync",
                    method: "PUT",
                    body: { mode: e.target.value as MediuxSyncMode },
                  })
                }
              >
                {(Object.keys(MODE_LABEL) as MediuxSyncMode[]).map((m) => (
                  <option key={m} value={m}>
                    {MODE_LABEL[m]}
                  </option>
                ))}
              </NativeSelect>
            </div>
          )}

          <ErrorNote error={act.error} />

          {watches.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nothing here yet. Open a collection or show, choose Change poster and apply a set
              from the MediUX tab.
            </p>
          ) : (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Disclosure open={trackedOpen} onToggle={() => setTrackedOpen((o) => !o)}>
                  {watches.length} tracked · {watches.filter((w) => w.enabled).length} active
                </Disclosure>
                <div className="flex items-center gap-2">
                  {trackedOpen && (
                    <NativeSelect
                      value={sort}
                      onChange={(e) => setSort(e.target.value as MediuxSort)}
                      className="h-8 text-xs"
                      aria-label="Sort"
                    >
                      <option value="title">Title (A–Z)</option>
                      <option value="first-tracked">First tracked</option>
                      <option value="recently-synced">Recently synced</option>
                    </NativeSelect>
                  )}
                  <Button
                    size="sm"
                    variant="outline"
                    loading={busy("sync/run-all", "POST")}
                    disabled={watches.every((w) => !w.enabled)}
                    onClick={() =>
                      act.mutate({
                        path: "sync/run-all",
                        method: "POST",
                        title: "Syncing everything",
                      })
                    }
                  >
                    <RotateCw className="h-3.5 w-3.5" /> Sync all now
                  </Button>
                </div>
              </div>
              {trackedOpen && (
                <ul className="divide-y divide-border">
                  {[...watches].sort(SORTS[sort]).map((w) => (
                    <WatchRow
                      key={w.ratingKey}
                      watch={w}
                      dimmed={!w.enabled || !enabled}
                      running={busy(`watches/${w.ratingKey}/run`, "POST")}
                      onAct={act.mutate}
                    />
                  ))}
                </ul>
              )}
            </div>
          )}

          {!!untracked?.length && (
            <div className="space-y-2 border-t border-border pt-4">
              <Disclosure open={untrackedOpen} onToggle={() => setUntrackedOpen((o) => !o)}>
                {untracked.length} collection{untracked.length === 1 ? "" : "s"} without a MediUX set
              </Disclosure>
              {untrackedOpen && (
                <ul className="divide-y divide-border">
                  {untracked.map((c) => (
                    <li key={c.ratingKey} className="flex flex-wrap items-center gap-3 py-2.5">
                      <Cover thumb={c.thumb} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{c.title}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {c.childCount} item{c.childCount === 1 ? "" : "s"}
                          {c.sectionTitle ? ` · ${c.sectionTitle}` : ""}
                        </p>
                      </div>
                      <Button size="sm" variant="outline" onClick={() => setAddTo(c)}>
                        <Plus className="h-3.5 w-3.5" /> Pick a set
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <JobDialog
        jobId={job?.id ?? null}
        title={job?.title ?? ""}
        onClose={() => setJob(null)}
        doneLabel="Sync finished"
        onFinished={() => {
          qc.invalidateQueries({ queryKey: ["mediux-sync"] });
          qc.invalidateQueries({ queryKey: ["mediux-untracked"] });
          qc.invalidateQueries({ queryKey: ["collections"] });
          qc.invalidateQueries({ queryKey: ["items"] });
        }}
      />

      {addTo && (
        <PosterPicker
          open
          onClose={() => setAddTo(null)}
          ratingKey={addTo.ratingKey}
          itemTitle={addTo.title}
          kind="poster"
          itemType="collection"
          initialTab="mediux"
        />
      )}
    </>
  );
}

function Disclosure({
  open,
  onToggle,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  const Icon = open ? ChevronDown : ChevronRight;
  return (
    <button
      onClick={onToggle}
      aria-expanded={open}
      className="flex items-center gap-1.5 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
    >
      <Icon className="h-3.5 w-3.5" />
      <span>{children}</span>
    </button>
  );
}

function Cover({ thumb, show }: { thumb?: string; show?: boolean }) {
  const Icon = show ? Tv : Layers;
  return (
    <div className="flex h-14 w-9 shrink-0 items-center justify-center overflow-hidden rounded border border-border bg-secondary/40">
      {thumb ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={imageUrl(thumb, 60, 90)} alt="" loading="lazy" className="h-full w-full object-cover" />
      ) : (
        <Icon className="h-4 w-4 text-muted-foreground" />
      )}
    </div>
  );
}

/** One title and the set(s) it is kept in sync with. */
function WatchRow({
  watch: w,
  dimmed,
  running,
  onAct,
}: {
  watch: MediuxWatch;
  dimmed: boolean;
  running: boolean;
  onAct: (change: Change) => void;
}) {
  const path = `watches/${w.ratingKey}`;
  const skip = w.enabled ? `Leave out ${w.title}` : `Include ${w.title}`;
  return (
    <li className={cn("flex flex-wrap items-center gap-3 py-2.5", dimmed && "opacity-60")}>
      <Cover thumb={w.thumb} show={w.type === "show"} />
      <div className="min-w-0 flex-1 basis-48">
        <p className="flex items-center gap-2 text-sm font-medium">
          <span className="truncate">{w.title}</span>
          <Badge variant="outline">{w.type}</Badge>
          {!w.enabled && <Badge variant="secondary">left out</Badge>}
        </p>
        <p className="mt-0.5 text-xs text-muted-foreground">
          {w.lastSyncedAt ? `Synced ${relTime(w.lastSyncedAt)}` : "Not synced yet"}
          {w.lastResult ? ` · ${w.lastResult}` : ""}
        </p>
        <TrackedSets
          watch={w}
          onRemove={(slot) => onAct({ path: `${path}/sets/${slot}`, method: "DELETE" })}
        />
      </div>
      <div className="flex items-center gap-1">
        <Button
          size="sm"
          variant="outline"
          loading={running}
          onClick={() =>
            onAct({ path: `${path}/run`, method: "POST", title: `Syncing ${w.title}` })
          }
        >
          <RotateCw className="h-3.5 w-3.5" /> Run now
        </Button>
        <Button
          size="sm"
          variant="ghost"
          title={skip}
          aria-label={skip}
          onClick={() => onAct({ path, method: "PUT", body: { enabled: !w.enabled } })}
        >
          {w.enabled ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          title="Forget this set. The artwork stays"
          aria-label={`Forget the set of ${w.title}`}
          onClick={() => onAct({ path, method: "DELETE" })}
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
    </li>
  );
}

/** The set(s) a watch tracks, linked to MediUX. Shows can have a posters set and
 *  a separate episode-card set; when both exist each can be dropped on its own. */
function TrackedSets({
  watch,
  onRemove,
}: {
  watch: MediuxWatch;
  onRemove: (slot: "main" | "episodes") => void;
}) {
  const both = watch.hasMainSet && watch.hasEpisodeSet;
  const part = (label: string, url: string | undefined, slot: "main" | "episodes") => (
    <span className="inline-flex items-center gap-1">
      {label}:{" "}
      {url ? (
        <a
          href={url}
          target="_blank"
          rel="noreferrer"
          className="text-primary underline-offset-2 hover:underline"
        >
          {url.replace(/^https?:\/\/(www\.)?mediux\.io\/sets\//, "set ")}
        </a>
      ) : (
        "pasted YAML"
      )}
      {both && (
        <button
          type="button"
          title={`Forget the ${label.toLowerCase()} set`}
          aria-label={`Forget the ${label.toLowerCase()} set of ${watch.title}`}
          onClick={() => onRemove(slot)}
          className="rounded p-0.5 hover:bg-secondary hover:text-foreground"
        >
          <X className="h-3 w-3" />
        </button>
      )}
    </span>
  );

  if (watch.type !== "show" && !watch.setUrl) return null;
  return (
    <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
      {watch.type !== "show" && part("Set", watch.setUrl, "main")}
      {watch.type === "show" && watch.hasMainSet && part("Posters", watch.setUrl, "main")}
      {watch.type === "show" &&
        watch.hasEpisodeSet &&
        part("Episode cards", watch.episodeSetUrl, "episodes")}
    </p>
  );
}
