"use client";

import * as React from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import type { MediuxKind, MediuxMatch } from "@metamagic/shared";
import { api } from "@/lib/api";
import { useJob } from "@/lib/use-job";
import { imageUrl } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorNote } from "@/components/ui/error-note";
import { Transcript } from "@/components/rules/job-log";

/** Paste YAML (or take a picked set's) → preview → apply, with a live job transcript. */
export function MediuxImportPanel({
  rows = 6,
  onDone,
  scope,
  slot = "main",
  yaml,
  parts,
}: {
  rows?: number;
  /** When set, a "Done" button appears once an apply finishes (e.g. to close the poster picker). */
  onDone?: () => void;
  /** The collection/show this picker is scoped to — lets MetaMagic remember the set for auto-sync. */
  scope?: { ratingKey: string; type: "collection" | "show" | "season" | "movie" };
  /**
   * Shows/seasons: which tracked set this box feeds. "episodes" applies only the
   * episode title cards from the pasted set and remembers it separately.
   */
  slot?: "main" | "episodes";
  /** A set picked in the app: used as is, with no paste box. */
  yaml?: string;
  /** Use only these kinds of artwork from it. Everything when unset. */
  parts?: MediuxKind[];
}) {
  const qc = useQueryClient();
  const [yamlText, setYamlText] = React.useState(yaml ?? "");
  const [previewResults, setPreviewResults] = React.useState<MediuxMatch[] | null>(null);
  const [mode, setMode] = React.useState<"preview" | "apply" | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [jobId, setJobId] = React.useState<string | null>(null);

  const preview = useMutation({
    mutationFn: () =>
      api<MediuxMatch[]>("/api/mediux/preview", {
        method: "POST",
        body: JSON.stringify({
          yaml: yamlText,
          slot,
          parts,
          ...(scope ? { scopeRatingKey: scope.ratingKey, scopeType: scope.type } : {}),
        }),
      }),
    onSuccess: (data) => {
      setPreviewResults(data);
      setMode("preview");
      setError(null);
    },
    onError: (e) => setError((e as Error).message),
  });

  const applyStart = useMutation({
    mutationFn: () =>
      api<{ jobId: string }>("/api/mediux/apply", {
        method: "POST",
        body: JSON.stringify({
          yaml: yamlText,
          slot,
          parts,
          ...(scope ? { scopeRatingKey: scope.ratingKey, scopeType: scope.type } : {}),
        }),
      }),
    onSuccess: (data) => {
      setJobId(data.jobId);
      setMode("apply");
      setError(null);
    },
    onError: (e) => setError((e as Error).message),
  });

  const job = useJob<MediuxMatch>(jobId);

  const jobRunning = job?.status === "running";
  const jobFinished = job?.status === "done" || job?.status === "error";
  React.useEffect(() => {
    if (jobFinished) {
      qc.invalidateQueries({ queryKey: ["items"] });
      qc.invalidateQueries({ queryKey: ["item"] });
      qc.invalidateQueries({ queryKey: ["collections"] });
      qc.invalidateQueries({ queryKey: ["collection-children"] });
      qc.invalidateQueries({ queryKey: ["provenance"] });
      qc.invalidateQueries({ queryKey: ["children"] });
      qc.invalidateQueries({ queryKey: ["artwork"] });
      qc.invalidateQueries({ queryKey: ["mediux-tracked"] });
      qc.invalidateQueries({ queryKey: ["mediux-sync"] });
      qc.invalidateQueries({ queryKey: ["mediux-untracked"] });
    }
  }, [jobFinished, qc]);

  const results = mode === "apply" ? (job?.results ?? []) : previewResults;
  const matched = results?.filter((r) => r.ratingKey).length ?? 0;
  const applied = results?.filter((r) => r.applied).length ?? 0;
  const isShowScope = scope?.type === "show" || scope?.type === "season";
  // A cards-only set pasted into a show's posters box still works, but tracking
  // it as the episode-card set leaves room for a separate posters set.
  const cardsOnlyInPostersBox =
    slot === "main" &&
    isShowScope &&
    mode === "preview" &&
    !!previewResults?.length &&
    previewResults.every(
      (r) => r.kind === "item" && !r.hasPoster && !r.hasBackground && r.seasonCount === 0,
    ) &&
    previewResults.some((r) => r.episodeCount > 0);

  return (
    <div className="space-y-4">
      {yaml === undefined && (
        <textarea
          value={yamlText}
          onChange={(e) => {
            setYamlText(e.target.value);
            setPreviewResults(null);
            setMode(null);
            setJobId(null);
          }}
          rows={rows}
          placeholder={
            slot === "episodes"
              ? "Paste a MediUX set whose episode title cards you want. Only the cards are used"
              : "metadata:\n  \"603692\":\n    url_poster: https://img.mediux.io/assets/…"
          }
          className="w-full rounded-md border border-input bg-background/50 px-3 py-2 font-mono text-xs leading-relaxed placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      )}
      {cardsOnlyInPostersBox && (
        <p className="text-sm text-warning">
          This set only has episode title cards. Paste it into the Episode title cards box instead,
          so you can still track another set for the show and season posters.
        </p>
      )}
      <ErrorNote error={error} />
      {results && (mode === "preview" || job) && (
        <div className="space-y-2 rounded-md border border-border bg-secondary/30 p-3">
          <p className="flex items-center gap-2 text-sm font-medium">
            {mode === "apply" ? (
              jobRunning ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin text-primary" />
                  {job?.current ?? "Working…"}
                </>
              ) : job?.status === "error" ? (
                <>
                  <XCircle className="h-4 w-4 text-destructive" /> {job.error}
                </>
              ) : (
                `Applied ${applied} of ${results.length} entries`
              )
            ) : (
              `${matched} of ${results.length} entries match your libraries`
            )}
          </p>

          {mode === "apply" && job && <Transcript log={job.log} live className="max-h-44" />}

          <div className="max-h-56 space-y-1 overflow-y-auto pr-1">
            {results.map((r) => (
              <div key={r.id} className="flex items-center gap-2.5 text-sm">
                {r.thumb ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={/^https?:\/\//.test(r.thumb) ? r.thumb : imageUrl(r.thumb, 40, 60)}
                    alt=""
                    className="h-9 w-6 rounded object-cover"
                  />
                ) : (
                  <span className="h-9 w-6 rounded bg-secondary" />
                )}
                <span className="flex-1 truncate">
                  {r.title ?? `id ${r.id}`}
                  {!r.ratingKey && r.kind === "item" && r.title && (
                    <span className="ml-1.5 text-xs text-muted-foreground">(not downloaded)</span>
                  )}
                  {r.kind === "collection" && (
                    <Badge variant="outline" className="ml-1.5">
                      collection
                    </Badge>
                  )}
                  <span className="ml-1.5 text-xs text-muted-foreground">
                    {[
                      r.hasPoster && "poster",
                      r.hasBackground && "background",
                      r.seasonCount > 0 &&
                        `${mode === "apply" ? `${r.appliedSeasons ?? 0}/` : ""}${r.seasonCount} season${r.seasonCount === 1 ? "" : "s"}`,
                      r.episodeCount > 0 &&
                        `${mode === "apply" ? `${r.appliedEpisodes ?? 0}/` : ""}${r.episodeCount} card${r.episodeCount === 1 ? "" : "s"}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                {mode === "apply" ? (
                  <span className="flex shrink-0 items-center gap-1.5">
                    {r.applied && <CheckCircle2 className="h-4 w-4 text-success" />}
                    {r.error && (
                      <span className="max-w-48 truncate text-xs text-destructive" title={r.error}>
                        {r.error}
                      </span>
                    )}
                  </span>
                ) : r.ratingKey ? (
                  <Badge variant="success">match</Badge>
                ) : (
                  <Badge variant="outline">
                    {r.kind === "collection" ? "no matching collection" : "not in library"}
                  </Badge>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
      {yaml === undefined && !isShowScope && (
        <p className="text-xs text-muted-foreground">
          A set’s YAML almost never has the collection’s own poster, only the movies’. To get that
          too, open the collection, choose Change poster and pick the set from the MediUX tab.
        </p>
      )}
      <div className="flex gap-2">
        <Button
          variant="outline"
          loading={preview.isPending}
          disabled={!yamlText.trim() || preview.isPending || jobRunning}
          onClick={() => preview.mutate()}
        >
          Preview matches
        </Button>
        <Button
          loading={applyStart.isPending || jobRunning}
          disabled={
            !yamlText.trim() ||
            applyStart.isPending ||
            jobRunning ||
            (mode === "preview" && matched === 0)
          }
          onClick={() => applyStart.mutate()}
        >
          Apply to library
        </Button>
        {onDone && mode === "apply" && jobFinished && (
          <Button variant="secondary" className="ml-auto" onClick={onDone}>
            Done
          </Button>
        )}
      </div>
    </div>
  );
}
