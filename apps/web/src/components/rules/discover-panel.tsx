"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Plus,
  ScanSearch,
  UserRound,
  Wand2,
} from "lucide-react";
import type {
  ActorSuggestion,
  AutomationPresets,
  DiscoveredCollection,
  JobStatus,
  LibraryScanResult,
  RuleInput,
  ScanFilm,
  StudioSuggestion,
} from "@metamagic/shared";
import { api } from "@/lib/api";
import { imageUrl } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { RuleDialog } from "./rule-dialog";

type Franchise = DiscoveredCollection & { kind: "franchise" };
type Actor = ActorSuggestion & { kind: "actor" };
type Studio = StudioSuggestion & { kind: "studio" };

/** The library most of these films are in — a collection holds one library's items. */
function majoritySection(films: ScanFilm[], fallback?: string): string | undefined {
  const counts = new Map<string, number>();
  for (const f of films) if (f.sectionId) counts.set(f.sectionId, (counts.get(f.sectionId) ?? 0) + 1);
  let best = fallback;
  let bestCount = 0;
  for (const [id, n] of counts) {
    if (n > bestCount) {
      best = id;
      bestCount = n;
    }
  }
  return best;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Server-side caps on each automation's list (see the shared schemas). */
const MAX_ACTORS = 100;
const MAX_STUDIOS = 50;

/**
 * Append an actor or studio to its automation. Reads the latest config first so
 * a change made elsewhere (e.g. the Automations page) is never overwritten.
 */
async function addToAutomation(item: Actor | Studio): Promise<AutomationPresets> {
  const current = await api<AutomationPresets>("/api/automations/presets");
  if (item.kind === "actor") {
    const actors = current.actor.actors;
    if (actors.some((x) => x.personId === item.personId)) return current;
    if (actors.length >= MAX_ACTORS) {
      throw new Error(`The actor automation is full (${MAX_ACTORS} max) — remove one in Automations first.`);
    }
    return api<AutomationPresets>("/api/automations/actor", {
      method: "PUT",
      body: JSON.stringify({
        ...current.actor,
        actors: [
          ...actors,
          {
            personId: item.personId,
            name: item.name,
            // Never require more films than they actually lead, or it'd never build.
            minMovies: Math.min(3, item.leadCount),
            maxBilling: 3,
            profilePath: item.profilePath,
          },
        ],
      }),
    });
  }
  const studios = current.studio.studios;
  if (studios.some((x) => x.companyId === item.companyId)) return current;
  if (studios.length >= MAX_STUDIOS) {
    throw new Error(`The studio automation is full (${MAX_STUDIOS} max) — remove one in Automations first.`);
  }
  return api<AutomationPresets>("/api/automations/studio", {
    method: "PUT",
    body: JSON.stringify({
      ...current.studio,
      studios: [
        ...studios,
        { companyId: item.companyId, name: item.name, minMovies: Math.min(3, item.films.length) },
      ],
    }),
  });
}

/**
 * "Collections you could create" — one library scan that finds every kind of
 * collection MetaMagic can build: franchises, actors & actresses, and studios.
 * It's the starting point; the Automations page keeps chosen ones up to date.
 */
export function DiscoverPanel() {
  const qc = useQueryClient();
  const [jobId, setJobId] = React.useState<string | null>(null);
  const [ruleInitial, setRuleInitial] = React.useState<Partial<RuleInput> | undefined>();
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [created, setCreated] = React.useState<Set<string>>(new Set());

  const scan = useMutation({
    mutationFn: () => api<{ jobId: string }>("/api/discover/collections", { method: "POST" }),
    onSuccess: (data) => setJobId(data.jobId),
  });

  const { data: job } = useQuery({
    queryKey: ["job", jobId],
    queryFn: () => api<JobStatus<LibraryScanResult>>(`/api/jobs/${jobId}`),
    enabled: !!jobId,
    refetchInterval: (query) => (query.state.data?.status === "running" ? 1000 : false),
  });

  // Keep the last finished scan on screen (and the sections' open/filter state)
  // while a rescan runs; swap in the new results when it's done.
  const [results, setResults] = React.useState<LibraryScanResult[] | null>(null);
  React.useEffect(() => {
    if (job?.status !== "done") return;
    setResults(job.results ?? []);
    // Fresh results already reflect what was created ("In …" / "exists").
    setCreated(new Set());
    // The scan also refreshes the Automations card's actor suggestions.
    qc.invalidateQueries({ queryKey: ["actor-suggestions"] });
  }, [job, qc]);

  const { data: presets } = useQuery({
    queryKey: ["automation-presets"],
    queryFn: () => api<AutomationPresets>("/api/automations/presets"),
  });
  const automatedActors = new Set(presets?.actor.actors.map((a) => a.personId) ?? []);
  const automatedStudios = new Set(presets?.studio.studios.map((s) => s.companyId) ?? []);

  const create = useMutation({
    mutationFn: (v: { key: string; sectionId: string; title: string; ratingKeys: string[] }) =>
      api("/api/discover/create", {
        method: "POST",
        body: JSON.stringify({ sectionId: v.sectionId, title: v.title, ratingKeys: v.ratingKeys }),
      }),
    onSuccess: (_data, v) => {
      setCreated((s) => new Set(s).add(v.key));
      qc.invalidateQueries({ queryKey: ["collections"] });
      qc.invalidateQueries({ queryKey: ["dashboard"] });
    },
  });

  /** Create a collection now from the films in one library. */
  const createFrom = (key: string, title: string, films: ScanFilm[], fallbackSection?: string) => {
    const sectionId = majoritySection(films, fallbackSection);
    if (!sectionId) return;
    const ratingKeys = films
      .filter((f) => !f.sectionId || f.sectionId === sectionId)
      .map((f) => f.ratingKey);
    create.mutate({ key, sectionId, title, ratingKeys });
  };

  /**
   * Add an actor or studio to its automation so the collection stays up to date.
   * Saves are queued: each reads the latest config and appends, so quick clicks
   * on several rows can't overwrite each other's additions.
   */
  const saveQueue = React.useRef<Promise<unknown>>(Promise.resolve());
  const automate = useMutation({
    mutationFn: (v: { key: string; item: Actor | Studio }) => {
      const run = saveQueue.current.then(() => addToAutomation(v.item));
      saveQueue.current = run.catch(() => undefined);
      return run;
    },
    onSuccess: (data) => {
      qc.setQueryData(["automation-presets"], data);
      qc.invalidateQueries({ queryKey: ["automation-presets"] });
      qc.invalidateQueries({ queryKey: ["actor-suggestions"] });
    },
  });

  const running = job?.status === "running";
  const all = results ?? [];
  const franchises = all.filter((r): r is Franchise => r.kind === "franchise");
  const actors = all.filter((r): r is Actor => r.kind === "actor");
  const studios = all.filter((r): r is Studio => r.kind === "studio");

  const openRule = (name: string, title: string, d: Franchise) => {
    setRuleInitial({
      name,
      collectionTitle: title,
      sectionId: d.sectionId,
      source: { kind: "tmdb-collection", tmdbCollectionId: d.tmdbCollectionId, tmdbCollectionName: d.name },
      schedule: "daily",
    });
    setDialogOpen(true);
  };

  const rowError = (key: string) => {
    if (create.isError && create.variables?.key === key) return (create.error as Error).message;
    if (automate.isError && automate.variables?.key === key) return (automate.error as Error).message;
    return undefined;
  };

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ScanSearch className="h-4 w-4 text-muted-foreground" /> Collections you could create
          </CardTitle>
          <CardDescription>
            Scans your movie libraries for franchises, actors &amp; actresses, and studios you own
            several films from. Create any of them now, or automate them so they stay up to date as
            new films arrive — automated ones are managed on the Automations page.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Button loading={scan.isPending || running} onClick={() => scan.mutate()}>
              {running ? "Scanning…" : "Scan my library"}
            </Button>
            {running && job?.current && (
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Loader2 className="h-3 w-3 animate-spin" /> {job.current}
              </span>
            )}
            {job?.status === "error" && <span className="text-sm text-destructive">{job.error}</span>}
            {scan.isError && <span className="text-sm text-destructive">{(scan.error as Error).message}</span>}
            {/* Partial results: some movies couldn't be looked up on TMDb. */}
            {job?.status === "done" &&
              job.log
                ?.filter((l) => l.startsWith("·"))
                .map((l) => (
                  <span key={l} className="text-xs text-warning">
                    {l.replace(/^·\s*/, "")} — scan again later to fill them in.
                  </span>
                ))}
          </div>

          {all.length > 0 && (
            <div className="space-y-5">
              {/* ---- Franchises ---- */}
              <ScanSection
                items={franchises}
                countLabel={(n) => plural(n, "franchise", "franchises")}
                defaultOpen
                defaultMin={2}
                ownedCount={(d) => d.owned.length}
                isExisting={(d) => !!d.existing}
                emptyText="No franchises match these filters."
                renderRow={(d) => {
                  const key = `franchise:${d.tmdbCollectionId}`;
                  return (
                    <ScanRow
                      key={key}
                      films={d.owned}
                      name={d.name}
                      subtitle={`${d.owned.length} in your library`}
                      error={rowError(key)}
                      actions={
                        created.has(key) ? (
                          <Badge variant="success">created</Badge>
                        ) : d.existing ? (
                          <>
                            <span
                              className="flex items-center gap-1.5 text-sm text-success"
                              title={`${d.existing.ownedCount} of ${d.owned.length} of these films are already in “${d.existing.title}”`}
                            >
                              <CheckCircle2 className="h-4 w-4" /> In “{d.existing.title}”
                            </span>
                            <Button
                              size="sm"
                              variant="ghost"
                              title="Create a rule that keeps this collection in sync"
                              onClick={() => openRule(d.existing!.title, d.existing!.title, d)}
                            >
                              <Wand2 className="h-3.5 w-3.5" /> Automate
                            </Button>
                          </>
                        ) : (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              loading={create.isPending && create.variables?.key === key}
                              onClick={() => createFrom(key, d.name, d.owned, d.sectionId)}
                            >
                              <Plus className="h-3.5 w-3.5" /> Create
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              title="Create a rule that keeps it in sync"
                              onClick={() => openRule(d.name, d.name, d)}
                            >
                              <Wand2 className="h-3.5 w-3.5" /> Automate
                            </Button>
                          </>
                        )
                      }
                    />
                  );
                }}
              />

              {/* ---- Actors & actresses ---- */}
              <ScanSection
                items={actors}
                countLabel={(n) => plural(n, "actor or actress", "actors & actresses")}
                defaultMin={3}
                ownedCount={(a) => a.leadCount}
                isExisting={(a) => !!a.existingCollection || automatedActors.has(a.personId)}
                emptyText="No actors or actresses match these filters."
                note={
                  <AutomationNote
                    label="Actor collections"
                    enabled={presets?.actor.enabled}
                    anyAutomated={actors.some((a) => automatedActors.has(a.personId))}
                  />
                }
                renderRow={(a) => {
                  const key = `actor:${a.personId}`;
                  return (
                    <ScanRow
                      key={key}
                      lead={
                        a.profileUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={a.profileUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
                        ) : (
                          <UserRound className="h-4 w-4 text-muted-foreground" />
                        )
                      }
                      films={a.films}
                      name={a.name}
                      subtitle={`Lead in ${a.leadCount} of your films`}
                      error={rowError(key)}
                      actions={
                        <PersonStudioActions
                          automated={automatedActors.has(a.personId)}
                          created={created.has(key)}
                          existing={a.existingCollection}
                          creating={create.isPending && create.variables?.key === key}
                          automating={automate.isPending && automate.variables?.key === key}
                          automateTitle="Add to the Actor collections automation so this collection stays up to date"
                          onCreate={() => createFrom(key, a.name, a.films)}
                          onAutomate={() => automate.mutate({ key, item: a })}
                        />
                      }
                    />
                  );
                }}
              />

              {/* ---- Studios ---- */}
              <ScanSection
                items={studios}
                countLabel={(n) => plural(n, "studio", "studios")}
                defaultMin={3}
                ownedCount={(s) => s.films.length}
                isExisting={(s) => !!s.existingCollection || automatedStudios.has(s.companyId)}
                emptyText="No studios match these filters."
                note={
                  <AutomationNote
                    label="Studio collections"
                    enabled={presets?.studio.enabled}
                    anyAutomated={studios.some((s) => automatedStudios.has(s.companyId))}
                  />
                }
                renderRow={(s) => {
                  const key = `studio:${s.companyId}`;
                  return (
                    <ScanRow
                      key={key}
                      lead={
                        s.logoUrl ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={s.logoUrl} alt="" loading="lazy" className="max-h-6 max-w-[1.9rem] object-contain" />
                        ) : (
                          <Building2 className="h-4 w-4 text-muted-foreground" />
                        )
                      }
                      // Studio logos are mostly dark-on-transparent: give real ones a light backing.
                      leadClassName={s.logoUrl ? "bg-white/90" : undefined}
                      films={s.films}
                      name={s.name}
                      subtitle={`${s.films.length} in your library`}
                      error={rowError(key)}
                      actions={
                        <PersonStudioActions
                          automated={automatedStudios.has(s.companyId)}
                          created={created.has(key)}
                          existing={s.existingCollection}
                          creating={create.isPending && create.variables?.key === key}
                          automating={automate.isPending && automate.variables?.key === key}
                          automateTitle="Add to the Studio collections automation so this collection stays up to date"
                          onCreate={() => createFrom(key, s.name, s.films)}
                          onAutomate={() => automate.mutate({ key, item: s })}
                        />
                      }
                    />
                  );
                }}
              />
            </div>
          )}

          {results !== null && all.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Nothing to suggest yet — no franchise, actor or studio has 2+ films in your movie libraries.
            </p>
          )}
        </CardContent>
      </Card>

      <RuleDialog open={dialogOpen} onClose={() => setDialogOpen(false)} initial={ruleInitial} />
    </>
  );
}

/** One collapsible result group with its own filters. */
function ScanSection<T>({
  items,
  countLabel,
  defaultOpen = false,
  defaultMin,
  ownedCount,
  isExisting,
  emptyText,
  note,
  renderRow,
}: {
  items: T[];
  countLabel: (n: number) => string;
  defaultOpen?: boolean;
  defaultMin: number;
  ownedCount: (item: T) => number;
  isExisting: (item: T) => boolean;
  emptyText: string;
  note?: React.ReactNode;
  renderRow: (item: T) => React.ReactNode;
}) {
  const [open, setOpen] = React.useState(defaultOpen);
  const [minOwned, setMinOwned] = React.useState(defaultMin);
  const [minText, setMinText] = React.useState(String(defaultMin));
  const [hideExisting, setHideExisting] = React.useState(false);
  const visible = items.filter((d) => ownedCount(d) >= minOwned && (!hideExisting || !isExisting(d)));

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <button
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          className="flex items-center gap-1.5 text-sm font-medium"
        >
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
          {countLabel(visible.length)}
        </button>
        <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
          Min films owned
          <Input
            type="number"
            min={1}
            value={minText}
            onChange={(e) => {
              // Let the field be emptied while typing; filter on the last valid number.
              setMinText(e.target.value);
              const n = Math.floor(Number(e.target.value));
              if (Number.isFinite(n) && n >= 1) setMinOwned(n);
            }}
            onBlur={() => setMinText(String(minOwned))}
            className="h-7 w-16"
          />
        </label>
        <Button
          size="sm"
          variant={hideExisting ? "default" : "outline"}
          onClick={() => setHideExisting((v) => !v)}
        >
          {hideExisting ? "Showing new only" : "Hide ones I already have"}
        </Button>
        {note}
      </div>
      {open &&
        (visible.length === 0 ? (
          <p className="text-sm text-muted-foreground">{emptyText}</p>
        ) : (
          <div className="space-y-2">{visible.map(renderRow)}</div>
        ))}
    </div>
  );
}

/** A result row: optional portrait/logo, up to four owned posters, name, actions. */
function ScanRow({
  lead,
  leadClassName,
  films,
  name,
  subtitle,
  actions,
  error,
}: {
  lead?: React.ReactNode;
  leadClassName?: string;
  films: ScanFilm[];
  name: string;
  subtitle: string;
  actions: React.ReactNode;
  error?: string;
}) {
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border/60 bg-secondary/20 p-2.5">
        {lead && (
          <span
            className={`flex h-14 w-10 shrink-0 items-center justify-center overflow-hidden rounded ${leadClassName ?? "bg-secondary/60"}`}
          >
            {lead}
          </span>
        )}
        {/* On phones a portrait/logo is enough — the poster stack would squeeze out the name. */}
        <div className={`-space-x-3 ${lead ? "hidden sm:flex" : "flex"}`}>
          {films.slice(0, 4).map((o) =>
            o.thumb ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                key={o.ratingKey}
                src={imageUrl(o.thumb, 60, 90)}
                alt=""
                loading="lazy"
                className="h-14 w-9 rounded border border-background object-cover"
              />
            ) : (
              <span key={o.ratingKey} className="h-14 w-9 rounded border border-background bg-secondary" />
            ),
          )}
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{name}</p>
          <p className="text-xs text-muted-foreground">{subtitle}</p>
        </div>
        {/* Phones: actions get their own line so the name isn't squeezed. */}
        <div className="flex w-full flex-wrap items-center gap-1.5 sm:w-auto">{actions}</div>
      </div>
      {error && <p className="px-1 text-xs text-destructive">{error}</p>}
    </div>
  );
}

/** Create / Automate controls for an actor or studio suggestion. */
function PersonStudioActions({
  automated,
  created,
  existing,
  creating,
  automating,
  automateTitle,
  onCreate,
  onAutomate,
}: {
  automated: boolean;
  created: boolean;
  existing?: string;
  creating: boolean;
  automating: boolean;
  automateTitle: string;
  onCreate: () => void;
  onAutomate: () => void;
}) {
  return (
    <>
      {created ? (
        <Badge variant="success">created</Badge>
      ) : existing ? (
        <span className="flex items-center gap-1.5 text-sm text-success" title={`You already have a “${existing}” collection`}>
          <CheckCircle2 className="h-4 w-4" /> “{existing}” exists
        </span>
      ) : (
        !automated && (
          <Button size="sm" variant="outline" loading={creating} onClick={onCreate}>
            <Plus className="h-3.5 w-3.5" /> Create
          </Button>
        )
      )}
      {automated ? (
        <Link href="/rules" title="Managed on the Automations page">
          <Badge variant="success">
            <Wand2 className="mr-1 h-3 w-3" /> Automated
          </Badge>
        </Link>
      ) : (
        <Button size="sm" variant="ghost" loading={automating} title={automateTitle} onClick={onAutomate}>
          <Wand2 className="h-3.5 w-3.5" /> Automate
        </Button>
      )}
    </>
  );
}

/** Points at the Automations page once something here is automated. */
function AutomationNote({
  label,
  enabled,
  anyAutomated,
}: {
  label: string;
  enabled?: boolean;
  anyAutomated: boolean;
}) {
  if (!anyAutomated) return null;
  return enabled === false ? (
    <span className="text-xs text-warning">
      The “{label}” automation is off —{" "}
      <Link href="/rules" className="underline underline-offset-2">
        turn it on in Automations
      </Link>{" "}
      to keep these up to date.
    </span>
  ) : (
    <Link href="/rules" className="text-xs text-muted-foreground underline underline-offset-2">
      Manage automated ones in Automations →
    </Link>
  );
}
