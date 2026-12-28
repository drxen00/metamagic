"use client";

import * as React from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Check, Shuffle } from "lucide-react";
import {
  POSTER_STYLES,
  POSTER_THEMES,
  type PosterGenerateInput,
  type PosterSources,
  type PosterStyle,
  type PosterTheme,
} from "@metamagic/shared";
import { useDebounced } from "@/lib/use-debounced";
import { cn, imageUrl } from "@/lib/utils";
import { api, apiFetch } from "@/lib/api";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ErrorNote } from "@/components/ui/error-note";
import { Input, Label } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { Skeleton } from "@/components/ui/skeleton";

interface Shown {
  /** The request it was drawn from. */
  body: string;
  url: string;
  theme?: PosterTheme;
}

const themeLabel = (id?: PosterTheme) => POSTER_THEMES.find((t) => t.id === id)?.label;

/** Designs a poster for a collection. Mount it only while it's open. */
export function GeneratePosterDialog({
  onClose,
  ratingKey,
  defaultTitle,
  onApplied,
}: {
  onClose: () => void;
  ratingKey: string;
  defaultTitle: string;
  onApplied: () => void;
}) {
  const [title, setTitle] = React.useState(defaultTitle);
  const [subtitle, setSubtitle] = React.useState("Collection");
  const [style, setStyle] = React.useState<PosterStyle>("wall");
  const [theme, setTheme] = React.useState<PosterTheme>();
  const [source, setSource] = React.useState("auto");
  const [seed, setSeed] = React.useState(0);
  const [shown, setShown] = React.useState<Shown | null>(null);
  const [failed, setFailed] = React.useState<{ body: string; message: string } | null>(null);

  const { data: sources } = useQuery({
    queryKey: ["poster-sources", ratingKey],
    queryFn: () => api<PosterSources>(`/api/collections/${ratingKey}/poster/sources`),
  });

  const onePicture = style === "backdrop" || style === "tinted";
  const body = JSON.stringify({
    title,
    subtitle,
    style,
    theme,
    source,
    seed,
  } satisfies PosterGenerateInput);
  const settled = useDebounced(body);
  const error = failed?.body === body ? failed.message : null;
  const drawing = shown?.body !== body && !error;

  React.useEffect(() => {
    const stop = new AbortController();
    apiFetch(`/api/collections/${ratingKey}/poster/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: settled,
      signal: AbortSignal.any([stop.signal, AbortSignal.timeout(40_000)]),
    })
      .then(async (res) => {
        if (!res.ok) {
          const b = (await res.json().catch(() => ({}))) as { error?: string };
          throw new Error(b.error ?? `Failed to generate (${res.status})`);
        }
        const url = URL.createObjectURL(await res.blob());
        if (stop.signal.aborted) return URL.revokeObjectURL(url);
        setShown({ body: settled, url, theme: res.headers.get("X-Poster-Theme") as PosterTheme });
      })
      .catch((e: Error) => {
        if (stop.signal.aborted) return;
        setFailed({
          body: settled,
          message:
            e.name === "TimeoutError" ? "The poster took too long to draw. The server may be busy." : e.message,
        });
      });
    return () => stop.abort();
  }, [ratingKey, settled]);

  const url = shown?.url;
  React.useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url]);

  const apply = useMutation({
    mutationFn: () => api(`/api/collections/${ratingKey}/poster/apply`, { method: "POST", body }),
    onSuccess: onApplied,
  });

  const members = sources?.members ?? [];
  const shuffle = () => {
    if (!onePicture) return setSeed((s) => s + 1);
    const others = members.filter((m) => m.ratingKey !== source);
    if (others.length) setSource(others[Math.floor(Math.random() * others.length)].ratingKey);
  };

  return (
    <Dialog open onClose={onClose} title="Generate a collection poster" className="max-w-4xl">
      <div className="grid gap-6 sm:grid-cols-[minmax(0,1fr)_240px] lg:grid-cols-[minmax(0,1fr)_300px]">
        <div className="order-2 min-w-0 space-y-5 sm:order-1">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="gen-title">Title</Label>
              <Input id="gen-title" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="gen-subtitle">Small line</Label>
              <Input
                id="gen-subtitle"
                maxLength={60}
                value={subtitle}
                placeholder="None"
                onChange={(e) => setSubtitle(e.target.value)}
              />
            </div>
          </div>

          <div className="space-y-2" role="group" aria-label="Style">
            <p className="text-sm font-medium leading-none">Style</p>
            <div className="flex flex-wrap gap-1.5">
              {POSTER_STYLES.map((s) => (
                <Pill key={s.id} on={style === s.id} onClick={() => setStyle(s.id)}>
                  {s.label}
                </Pill>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              {POSTER_STYLES.find((s) => s.id === style)!.hint}
            </p>
          </div>

          <div className="space-y-2" role="group" aria-label="Theme">
            <p className="text-sm font-medium leading-none">Theme</p>
            <div className="flex flex-wrap gap-1.5">
              <Pill on={!theme} onClick={() => setTheme(undefined)}>
                Auto{!theme && shown?.theme ? ` · ${themeLabel(shown.theme)}` : ""}
              </Pill>
              {POSTER_THEMES.map((t) => (
                <Pill key={t.id} on={theme === t.id} className="pl-2" onClick={() => setTheme(t.id)}>
                  <span
                    aria-hidden
                    className="h-4 w-4 rounded-full"
                    style={{ background: `linear-gradient(135deg, ${t.colors.join(", ")})` }}
                  />
                  {t.label}
                </Pill>
              ))}
            </div>
          </div>

          {onePicture && (
            <div className="space-y-2" role="group" aria-label="Picture">
              <p className="text-sm font-medium leading-none">Picture</p>
              <div className="flex flex-wrap gap-1.5">
                <Pill on={source === "auto"} onClick={() => setSource("auto")}>
                  Auto
                </Pill>
                {sources?.collectionArt && (
                  <Pill on={source === "collection"} onClick={() => setSource("collection")}>
                    Collection art
                  </Pill>
                )}
                {sources?.tmdbBackdrop && (
                  <Pill on={source === "tmdb"} onClick={() => setSource("tmdb")}>
                    TMDb backdrop
                  </Pill>
                )}
              </div>
              {members.length > 0 && (
                <div className="grid max-h-44 grid-cols-[repeat(auto-fill,minmax(3.25rem,1fr))] gap-1.5 overflow-y-auto p-0.5">
                  {members.map((m) => (
                    <button
                      key={m.ratingKey}
                      type="button"
                      onClick={() => setSource(m.ratingKey)}
                      title={m.title}
                      aria-label={`Use the artwork of ${m.title}`}
                      aria-pressed={source === m.ratingKey}
                      className={cn(
                        "aspect-[2/3] overflow-hidden rounded border transition-colors",
                        source === m.ratingKey
                          ? "border-primary ring-2 ring-primary"
                          : "border-border/60 hover:border-primary/60",
                      )}
                    >
                      {m.thumb ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={imageUrl(m.thumb, 120, 180)}
                          alt=""
                          loading="lazy"
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span className="flex h-full items-center justify-center bg-secondary/50 p-1 text-[10px] text-muted-foreground">
                          {m.title}
                        </span>
                      )}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

          <ErrorNote error={apply.error ?? error} />

          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="outline" disabled={onePicture && members.length < 2} onClick={shuffle}>
              <Shuffle className="h-4 w-4" /> Shuffle
            </Button>
            <Button loading={apply.isPending} disabled={drawing || !!error} onClick={() => apply.mutate()}>
              <Check className="h-4 w-4" /> Apply to collection
            </Button>
          </div>
        </div>

        <div className="order-1 mx-auto w-48 sm:order-2 sm:w-full" aria-busy={drawing}>
          {shown ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={shown.url}
              alt="Generated poster preview"
              className={cn(
                "aspect-[2/3] w-full rounded-lg border border-border/60 transition-opacity",
                drawing && "opacity-50",
              )}
            />
          ) : (
            <Skeleton className="aspect-[2/3] w-full rounded-lg" />
          )}
        </div>
      </div>
    </Dialog>
  );
}
