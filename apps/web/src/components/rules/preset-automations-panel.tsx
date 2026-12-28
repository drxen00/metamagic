"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Building2,
  CalendarHeart,
  CheckCircle2,
  CopyPlus,
  FolderPlus,
  Plus,
  RotateCw,
  Search,
  Trash2,
  TrendingUp,
  UserRound,
} from "lucide-react";
import {
  MAX_ACTORS,
  MAX_STUDIOS,
  type ActorAutomation,
  type AutoAddExisting,
  type AutomationPresets,
  type ChartAutomation,
  type ChartId,
  type CollectionSuggestions,
  type CompanyOption,
  type FranchiseAutoCreate,
  type LibraryScanResult,
  type PersonOption,
  type PlexCollection,
  type SeasonalAutomation,
  type SeasonId,
  type StudioAutomation,
} from "@metamagic/shared";
import { api } from "@/lib/api";
import { useDebounced } from "@/lib/use-debounced";
import { useJob } from "@/lib/use-job";
import { useServer } from "@/lib/use-server";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { ErrorNote } from "@/components/ui/error-note";
import { Check, Input, NativeSelect, NumberInput } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { Skeleton } from "@/components/ui/skeleton";
import { AutomationTile, listed } from "./automation-tile";
import { JobDialog } from "./job-log";

const PRESETS = ["automation-presets"];

/** The automations that come ready made. Each saves its whole list, so it only shows once that's here. */
export const usePresets = () =>
  useQuery({
    queryKey: PRESETS,
    queryFn: () => api<AutomationPresets>("/api/automations/presets"),
  });

/** The actors and studios the last scan found. Always asked anew: a collection can be made or deleted anywhere. */
export const useSuggestions = () =>
  useQuery({
    queryKey: ["collection-suggestions"],
    queryFn: () => api<CollectionSuggestions>("/api/automations/suggestions"),
    staleTime: 0,
  });

interface PresetProps<T> {
  value: T;
  /** When all of them last ran */
  lastRunAt?: number;
}

/**
 * Saves one preset. The change shows at once and the next one builds on it, so
 * quick clicks can't undo each other; the saves themselves go out in turn.
 */
function useSavePreset<K extends Exclude<keyof AutomationPresets, "lastRunAt">>(name: K) {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: PRESETS,
    scope: { id: PRESETS[0] },
    mutationFn: (body: AutomationPresets[K]) =>
      api(`/api/automations/${name === "autoAdd" ? "auto-add" : name}`, {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    onMutate: async (body) => {
      await qc.cancelQueries({ queryKey: PRESETS });
      qc.setQueryData<AutomationPresets>(PRESETS, (all) => all && { ...all, [name]: body });
    },
    onSettled: () => {
      // Only after the last one: this also takes back what failed to save.
      if (qc.isMutating({ mutationKey: PRESETS }) === 1) qc.invalidateQueries({ queryKey: PRESETS });
    },
  });
}

/** One preset's tile, with a way to run it now in its panel. */
function PresetCard({
  path,
  running,
  enabled,
  error,
  status,
  todo,
  lastRunAt,
  children,
  ...tile
}: Omit<React.ComponentProps<typeof AutomationTile>, "on" | "actions" | "href"> & {
  /** Its name in the API */
  path: string;
  /** What the window says while it runs */
  running: string;
  enabled: boolean;
  lastRunAt?: number;
}) {
  const qc = useQueryClient();
  const [jobId, setJobId] = React.useState<string | null>(null);
  const run = useMutation({
    mutationFn: () => api<{ jobId: string }>(`/api/automations/${path}/run`, { method: "POST" }),
    onSuccess: (r) => setJobId(r.jobId),
  });

  return (
    <>
      <AutomationTile
        {...tile}
        enabled={enabled}
        on={enabled && !todo}
        status={enabled ? status : "Off"}
        todo={todo}
        error={error ?? run.error}
        actions={
          <Button
            size="sm"
            variant="outline"
            disabled={!!todo}
            loading={run.isPending}
            onClick={() => run.mutate()}
          >
            <RotateCw className="h-3.5 w-3.5" /> Run now
          </Button>
        }
      >
        {children}
        <p className="border-t border-border pt-4 text-xs text-muted-foreground">
          {enabled ? "Runs once a day by itself." : "Turn it on to run it once a day, or run it just this once."}
          {lastRunAt ? ` Last daily check: ${new Date(lastRunAt).toLocaleString()}.` : ""}
        </p>
      </AutomationTile>
      <JobDialog
        jobId={jobId}
        title={running}
        onClose={() => setJobId(null)}
        onFinished={() => {
          qc.invalidateQueries({ queryKey: PRESETS });
          qc.invalidateQueries({ queryKey: ["collection-suggestions"] });
          qc.invalidateQueries({ queryKey: ["collections"] });
          qc.invalidateQueries({ queryKey: ["dashboard"] });
        }}
      />
    </>
  );
}

export function FranchiseCard({
  value,
  lastRunAt,
  isFirst,
}: PresetProps<FranchiseAutoCreate> & {
  /** Nothing is on yet, so point at this one */
  isFirst: boolean;
}) {
  const save = useSavePreset("franchise");
  const [open, setOpen] = React.useState(false);
  return (
    <PresetCard
      icon={FolderPlus}
      title="Franchise collections"
      short="A collection for every film series you own"
      status={`When you own ${value.minMovies} or more films of a series`}
      tag={isFirst ? "Good first one" : undefined}
      about="Makes a collection for every film series you own films from, as new movies arrive. Change the poster and the order later on the Collections page."
      path="franchise"
      running="Making franchise collections"
      enabled={value.enabled}
      onToggle={() => save.mutate({ ...value, enabled: !value.enabled })}
      error={save.error}
      lastRunAt={lastRunAt}
      open={open}
      onOpenChange={setOpen}
    >
      <label className="flex flex-wrap items-center gap-3 text-sm">
        Films you need to own before it makes one
        <NumberInput
          min={1}
          max={20}
          value={value.minMovies}
          onChange={(minMovies) => save.mutate({ ...value, minMovies })}
          className="h-8 w-20"
        />
      </label>
    </PresetCard>
  );
}

export function AutoAddCard({ value, lastRunAt }: PresetProps<AutoAddExisting>) {
  const save = useSavePreset("autoAdd");
  const [open, setOpen] = React.useState(false);
  const { data: collections, error } = useQuery({
    queryKey: ["collections", "all"],
    queryFn: () => api<PlexCollection[]>("/api/collections"),
    enabled: open,
  });
  const excluded = value.excludeRatingKeys;
  const exclude = (key: string, on: boolean) =>
    save.mutate({
      ...value,
      excludeRatingKeys: on ? [...excluded, key] : excluded.filter((k) => k !== key),
    });
  // Smart collections fill themselves, so there is nothing to leave out.
  const own = collections?.filter((c) => !c.smart);

  return (
    <PresetCard
      icon={CopyPlus}
      title="New movies in existing collections"
      short="New arrivals join the collections they belong to"
      status={excluded.length ? `For all collections but ${excluded.length}` : "For all collections"}
      about="When a movie arrives that belongs to a collection you already have, it’s added to it. Leave out the collections you keep by hand."
      path="auto-add"
      running="Adding to existing collections"
      enabled={value.enabled}
      onToggle={() => save.mutate({ ...value, enabled: !value.enabled })}
      error={save.error}
      lastRunAt={lastRunAt}
      open={open}
      onOpenChange={setOpen}
    >
      <div className="space-y-2">
        <p className="text-sm">
          Leave these alone
          {excluded.length > 0 && (
            <span className="text-muted-foreground"> · {excluded.length} picked</span>
          )}
        </p>
        <ErrorNote error={error} />
        {own?.length === 0 && <p className="text-sm text-muted-foreground">No collections yet.</p>}
        {own ? (
          <div className="max-h-56 overflow-y-auto pr-1">
            {own.map((c) => (
              <Check
                key={c.ratingKey}
                checked={excluded.includes(c.ratingKey)}
                onChange={(on) => exclude(c.ratingKey, on)}
                className="w-full rounded-lg px-2 py-1.5 hover:bg-secondary/60"
              >
                <span className="min-w-0 flex-1 truncate">{c.title}</span>
                <span className="shrink-0 text-xs leading-5 text-muted-foreground">
                  {c.sectionTitle}
                </span>
              </Check>
            ))}
          </div>
        ) : (
          !error && <Skeleton className="h-24 rounded-lg" />
        )}
      </div>
    </PresetCard>
  );
}

/** Search TMDb and add what you pick. */
function AddBox<T extends { id: number; name: string; existingCollection?: string }>({
  what,
  example,
  path,
  has,
  full,
  onAdd,
  children,
}: {
  what: string;
  example: string;
  path: "companies" | "people";
  has: (id: number) => boolean;
  /** It can't hold any more */
  full: boolean;
  onAdd: (item: T) => void;
  /** What a result looks like */
  children: (item: T) => React.ReactNode;
}) {
  const [query, setQuery] = React.useState("");
  const q = useDebounced(query.trim());
  const { data, error } = useQuery({
    queryKey: [`tmdb-${path}`, q],
    queryFn: () => api<T[]>(`/api/tmdb/${path}?q=${encodeURIComponent(q)}`),
    enabled: q.length > 1,
  });

  if (full) {
    return <p className="text-sm text-warning">This is as many as it can hold. Remove one to add {what}.</p>;
  }
  return (
    <div className="relative">
      <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
      <Input
        aria-label={`Add ${what}`}
        placeholder={`Add ${what}, e.g. ${example}`}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && setQuery("")}
        className="pl-9"
      />
      {q.length > 1 && (
        <div className="absolute z-20 mt-1 max-h-80 w-full space-y-0.5 overflow-y-auto rounded-lg border border-border bg-popover p-1 shadow-lg">
          {error ? (
            <ErrorNote error={error} className="p-2" />
          ) : !data || data.length === 0 ? (
            <p className="p-2 text-sm text-muted-foreground">
              {data ? `Nothing found for “${q}”.` : "Searching…"}
            </p>
          ) : (
            data.map((item) => (
              <button
                key={item.id}
                disabled={has(item.id)}
                onClick={() => {
                  onAdd(item);
                  setQuery("");
                }}
                className="flex w-full items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm hover:bg-secondary/60 disabled:opacity-40"
              >
                {children(item)}
                {has(item.id) ? (
                  <span className="shrink-0 text-xs text-muted-foreground">added</span>
                ) : item.existingCollection ? (
                  <Have title={item.existingCollection} />
                ) : (
                  <Plus className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                )}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

/** You already have a collection of this one. */
function Have({ title }: { title: string }) {
  return (
    <span className="flex shrink-0 items-center gap-1 text-xs text-success" title={`Your “${title}” collection`}>
      <CheckCircle2 className="h-3.5 w-3.5" /> You have it
    </span>
  );
}

interface Suggested {
  id: number;
  name: string;
  /** How many of your films count */
  n: number;
  films: { title: string }[];
  existingCollection?: string;
  picture: React.ReactNode;
}

/** What the library scan found that isn't in this automation yet. Collections you already have come first. */
function Suggestions({
  found,
  scannedAt,
  room,
  about,
  counts,
  minLabel,
  onAdd,
  footer,
}: {
  /** Undefined until a scan has looked for them */
  found?: Suggested[];
  scannedAt?: number;
  /** How many more the automation can hold */
  room: number;
  about: string;
  /** What `n` counts, e.g. "lead roles" */
  counts: string;
  minLabel: string;
  onAdd: (ids: number[]) => void;
  footer: string;
}) {
  const qc = useQueryClient();
  const [jobId, setJobId] = React.useState<string | null>(null);
  const [min, setMin] = React.useState(3);
  const scan = useMutation({
    mutationFn: () => api<{ jobId: string }>("/api/discover/collections", { method: "POST" }),
    onSuccess: (r) => setJobId(r.jobId),
  });
  const job = useJob<LibraryScanResult>(jobId);
  const scanning = scan.isPending || job?.status === "running";
  const scanned = !!job && job.status !== "running";
  React.useEffect(() => {
    if (scanned) qc.invalidateQueries({ queryKey: ["collection-suggestions"] });
  }, [scanned, qc]);

  const have = found?.filter((s) => s.existingCollection) ?? [];
  const list = [...have, ...(found?.filter((s) => !s.existingCollection && s.n >= min) ?? [])];
  const all = list.slice(0, room);

  return (
    <div className="space-y-3 border-t border-border pt-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <p className="text-sm font-medium">Suggested from your library</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {scanning
              ? (job?.current ?? "Starting the scan…")
              : found && scannedAt
                ? `${about}. Last scan: ${new Date(scannedAt).toLocaleDateString()}`
                : `Scan your movies to find ${about[0].toLowerCase()}${about.slice(1)}`}
          </p>
        </div>
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          {minLabel}
          <NumberInput min={2} max={20} value={min} onChange={setMin} className="h-8 w-16" />
        </label>
        <Button size="sm" variant="outline" loading={scanning} onClick={() => scan.mutate()}>
          <Search className="h-3.5 w-3.5" /> {found && scannedAt ? "Scan again" : "Scan library"}
        </Button>
      </div>
      <ErrorNote error={scan.error ?? (job?.status === "error" ? job.error : undefined)} />

      {found && scannedAt && !scanning && list.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Nobody new with {min} or more {counts}.
        </p>
      )}
      {list.length > 0 && (
        <ul className="max-h-96 divide-y divide-border overflow-y-auto pr-1">
          {list.map((s) => (
            <li key={s.id} className="flex items-center gap-3 py-2 text-sm">
              {s.picture}
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{s.name}</span>
                <span
                  className="block truncate text-xs text-muted-foreground"
                  title={s.films.map((f) => f.title).join(", ")}
                >
                  {s.n} {counts} · {s.films.map((f) => f.title).join(", ")}
                </span>
                {s.existingCollection && <Have title={s.existingCollection} />}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={room < 1}
                title={s.existingCollection && "New arrivals join your collection by themselves"}
                onClick={() => onAdd([s.id])}
              >
                {s.existingCollection ? <RotateCw className="h-3.5 w-3.5" /> : <Plus className="h-3.5 w-3.5" />}
                {s.existingCollection ? "Keep up to date" : "Add"}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {all.length > 1 && (
        <Button size="sm" variant="ghost" onClick={() => onAdd(all.map((s) => s.id))}>
          <Plus className="h-3.5 w-3.5" /> Add {all.length < list.length ? "the first" : "all"} {all.length}
        </Button>
      )}
      <p className="text-xs text-muted-foreground">{footer}</p>
    </div>
  );
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** What the tile says while nothing has been added: collections you have first, then the finds. */
function pickOne(who: string, found: Suggested[] | undefined): string {
  const have = found?.filter((s) => s.existingCollection).length ?? 0;
  if (have) return `You have ${plural(have, `${who} collection`)}, open to keep ${have === 1 ? "it" : "them"} up to date`;
  const pick = `Pick ${who === "actor" ? "an actor" : "a studio"} to start`;
  const good = found?.filter((s) => s.n >= 3).length;
  return good ? `${pick}, ${good} suggested` : pick;
}

const built = (enabled: boolean, who: string) =>
  `${
    enabled
      ? `Added ${who}s are built at the next daily check, or when you run it now.`
      : "Nothing is built until you turn this on or run it."
  } Removing ${who === "actor" ? "an actor" : "a studio"} keeps the collection and stops changing it.`;

/** One studio or actor that has been added. */
function AddedRow({
  name,
  minMovies,
  onMin,
  onRemove,
  children,
}: {
  name: string;
  minMovies: number;
  onMin: (n: number) => void;
  onRemove: () => void;
  children?: React.ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center gap-3 py-2 text-sm">
      <span className="min-w-0 flex-1 truncate font-medium">{name}</span>
      {children}
      <label className="flex items-center gap-2 text-xs text-muted-foreground">
        Min films
        <NumberInput min={1} max={50} value={minMovies} onChange={onMin} className="h-8 w-16" />
      </label>
      <Button
        size="sm"
        variant="ghost"
        title={`Remove ${name}`}
        aria-label={`Remove ${name}`}
        onClick={onRemove}
      >
        <Trash2 className="h-3.5 w-3.5" />
      </Button>
    </li>
  );
}

/** How many of them the library has, brighter when there are any. */
function Owned({ n, label, more }: { n: number; label: string; more?: string }) {
  return (
    <span className="block text-xs">
      <span className={cn("font-medium", n > 0 ? "text-primary" : "text-muted-foreground")}>
        {n} {label}
      </span>
      {more && <span className="text-muted-foreground"> · {more}</span>}
    </span>
  );
}

function Portrait({ src }: { src?: string }) {
  return (
    <span className="flex h-11 w-8 shrink-0 items-center justify-center overflow-hidden rounded bg-secondary/60">
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" loading="lazy" className="h-full w-full object-cover" />
      ) : (
        <UserRound className="h-4 w-4 text-muted-foreground" />
      )}
    </span>
  );
}

function StudioLogo({ src }: { src?: string }) {
  return (
    <span className="flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded bg-white/90">
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt="" loading="lazy" className="max-h-6 max-w-[1.9rem] object-contain" />
      ) : (
        <Building2 className="h-4 w-4 text-black/40" />
      )}
    </span>
  );
}

/** Collections of everything you own from a studio (a TMDb company). */
export function StudioCard({ value, lastRunAt }: PresetProps<StudioAutomation>) {
  const save = useSavePreset("studio");
  const [open, setOpen] = React.useState(false);
  const { studios } = value;
  const update = (next: StudioAutomation["studios"]) => save.mutate({ ...value, studios: next });
  const has = (id: number) => studios.some((s) => s.companyId === id);
  const { data: scan } = useSuggestions();
  const found = scan?.studios
    ?.filter((s) => !has(s.companyId))
    .map((s): Suggested => ({
      ...s,
      id: s.companyId,
      n: s.films.length,
      picture: <StudioLogo src={s.logoUrl} />,
    }));

  return (
    <PresetCard
      icon={Building2}
      title="Studio collections"
      short="Everything you own from A24, Pixar and others"
      status={listed(studios.map((s) => s.name))}
      todo={studios.length ? undefined : pickOne("studio", found)}
      words={studios.map((s) => s.name)}
      about="Keeps a collection of everything you own from a studio, like DreamWorks, A24 or Pixar. New arrivals join by themselves."
      path="studio"
      running="Building studio collections"
      enabled={value.enabled}
      onToggle={() => save.mutate({ ...value, enabled: !value.enabled })}
      error={save.error}
      lastRunAt={lastRunAt}
      open={open}
      onOpenChange={setOpen}
    >
      <AddBox<CompanyOption>
        what="a studio"
        example="DreamWorks"
        path="companies"
        has={has}
        full={studios.length >= MAX_STUDIOS}
        onAdd={(c) => update([...studios, { companyId: c.id, name: c.name, minMovies: 3 }])}
      >
        {(c) => (
          <>
            <StudioLogo src={c.logoUrl} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">
                {c.name}
                {c.originCountry && (
                  <span className="font-normal text-muted-foreground"> · {c.originCountry}</span>
                )}
              </span>
              <Owned
                n={c.ownedCount ?? 0}
                label="in your library"
                more={c.movieCount === undefined ? undefined : `${c.movieCount} on TMDb`}
              />
            </span>
          </>
        )}
      </AddBox>
      {studios.length > 0 && (
        <ul className="divide-y divide-border">
          {studios.map((s) => (
            <AddedRow
              key={s.companyId}
              name={s.name}
              minMovies={s.minMovies}
              onMin={(minMovies) =>
                update(studios.map((x) => (x.companyId === s.companyId ? { ...x, minMovies } : x)))
              }
              onRemove={() => update(studios.filter((x) => x.companyId !== s.companyId))}
            />
          ))}
        </ul>
      )}
      <Suggestions
        found={found}
        scannedAt={scan?.scannedAt}
        room={MAX_STUDIOS - studios.length}
        about="Studios you own several movies from"
        counts="movies"
        minLabel="Min movies"
        onAdd={(ids) =>
          update([
            ...studios,
            ...found!
              .filter((s) => ids.includes(s.id))
              // Never ask for more films than you own, or it would never be built.
              .map((s) => ({ companyId: s.id, name: s.name, minMovies: Math.min(3, s.n) })),
          ])
        }
        footer={built(value.enabled, "studio")}
      />
    </PresetCard>
  );
}

/** What counts as a main character, by TMDb billing position. */
const BILLING_OPTIONS: { value: number; label: string }[] = [
  { value: 1, label: "Top-billed only" },
  { value: 3, label: "Lead roles (top 3)" },
  { value: 5, label: "Main cast (top 5)" },
  { value: 0, label: "Any role" },
];

/** Collections of the movies an actor plays a main character in. */
export function ActorCard({ value, lastRunAt }: PresetProps<ActorAutomation>) {
  const save = useSavePreset("actor");
  const [open, setOpen] = React.useState(false);
  const { actors } = value;
  const update = (next: ActorAutomation["actors"]) => save.mutate({ ...value, actors: next });
  const change = (personId: number, patch: { minMovies?: number; maxBilling?: number }) =>
    update(actors.map((a) => (a.personId === personId ? { ...a, ...patch } : a)));
  const has = (personId: number) => actors.some((a) => a.personId === personId);

  const { data: scan } = useSuggestions();
  const suggested = scan?.actors.filter((a) => !has(a.personId)) ?? [];
  const found = scan?.scannedAt
    ? suggested.map((a): Suggested => ({
        ...a,
        id: a.personId,
        n: a.leadCount,
        picture: <Portrait src={a.profileUrl} />,
      }))
    : undefined;

  return (
    <PresetCard
      icon={UserRound}
      title="Actor collections"
      short="The movies an actor plays a main character in"
      status={listed(actors.map((a) => a.name))}
      todo={actors.length ? undefined : pickOne("actor", found)}
      words={actors.map((a) => a.name)}
      about="Keeps a collection of the movies where an actor plays a main character. Cameos and small parts are left out, and new collections get the actor’s portrait as their poster."
      path="actor"
      running="Building actor collections"
      enabled={value.enabled}
      onToggle={() => save.mutate({ ...value, enabled: !value.enabled })}
      error={save.error}
      lastRunAt={lastRunAt}
      open={open}
      onOpenChange={setOpen}
    >
      <AddBox<PersonOption>
        what="an actor"
        example="Ryan Gosling"
        path="people"
        has={has}
        full={actors.length >= MAX_ACTORS}
        onAdd={(p) =>
          update([
            ...actors,
            {
              personId: p.id,
              name: p.name,
              minMovies: 3,
              maxBilling: 3,
              profilePath: p.profilePath,
            },
          ])
        }
      >
        {(p) => (
          <>
            <Portrait src={p.profileUrl} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{p.name}</span>
              {!!p.knownFor?.length && (
                <span className="block truncate text-xs text-muted-foreground">
                  {p.knownFor.join(" · ")}
                </span>
              )}
              {p.ownedCount !== undefined && (
                <Owned
                  n={p.ownedLeadCount ?? 0}
                  label={`lead role${p.ownedLeadCount === 1 ? "" : "s"} in your library`}
                  more={`${p.ownedCount} film${p.ownedCount === 1 ? "" : "s"} in all`}
                />
              )}
            </span>
          </>
        )}
      </AddBox>

      {actors.length > 0 && (
        <ul className="divide-y divide-border">
          {actors.map((a) => (
            <AddedRow
              key={a.personId}
              name={a.name}
              minMovies={a.minMovies}
              onMin={(minMovies) => change(a.personId, { minMovies })}
              onRemove={() => update(actors.filter((x) => x.personId !== a.personId))}
            >
              <NativeSelect
                aria-label={`Which roles of ${a.name} count`}
                value={a.maxBilling}
                onChange={(e) => change(a.personId, { maxBilling: Number(e.target.value) })}
                className="h-8 text-xs"
              >
                {BILLING_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </NativeSelect>
            </AddedRow>
          ))}
        </ul>
      )}

      <Suggestions
        found={found}
        scannedAt={scan?.scannedAt}
        room={MAX_ACTORS - actors.length}
        about="Actors who lead several of your movies"
        counts="lead roles"
        minLabel="Min lead roles"
        onAdd={(ids) =>
          update([
            ...actors,
            ...suggested
              .filter((a) => ids.includes(a.personId))
              .map((a) => ({
                personId: a.personId,
                name: a.name,
                // Never ask for more films than they lead, or it would never be built.
                minMovies: Math.min(3, a.leadCount),
                maxBilling: 3,
                profilePath: a.profilePath,
              })),
          ])
        }
        footer={built(value.enabled, "actor")}
      />
    </PresetCard>
  );
}

const CHART_OPTIONS: { id: ChartId; label: string }[] = [
  { id: "trending-movie", label: "Trending movies" },
  { id: "popular-movie", label: "Popular movies" },
  { id: "top_rated-movie", label: "Top rated movies" },
  { id: "trending-tv", label: "Trending shows" },
  { id: "popular-tv", label: "Popular shows" },
  { id: "top_rated-tv", label: "Top rated shows" },
];

const SEASON_OPTIONS: { id: SeasonId; label: string; when: string }[] = [
  { id: "valentines", label: "Valentine’s Day", when: "Feb 1–14" },
  { id: "halloween", label: "Halloween", when: "October" },
  { id: "thanksgiving", label: "Thanksgiving", when: "November" },
  { id: "christmas", label: "Christmas", when: "December" },
];

const toggled = <T,>(list: T[], item: T): T[] =>
  list.includes(item) ? list.filter((x) => x !== item) : [...list, item];

/** Collections of owned titles on TMDb's trending / popular / top rated lists. */
export function ChartsCard({ value, lastRunAt }: PresetProps<ChartAutomation>) {
  const save = useSavePreset("charts");
  const onPlex = useServer().kind === "plex";
  const [open, setOpen] = React.useState(false);
  const charts = CHART_OPTIONS.filter((o) => value.charts.includes(o.id)).map((o) => o.label);
  return (
    <PresetCard
      icon={TrendingUp}
      title="Trending and top rated"
      short="What’s popular right now, from what you own"
      status={listed(charts)}
      todo={charts.length ? undefined : "Pick a chart to start"}
      open={open}
      onOpenChange={setOpen}
      words={CHART_OPTIONS.map((o) => o.label)}
      about="Collects what you own from TMDb’s trending, popular and top rated lists, in chart order and up to 20 each. They refresh every day, and titles that drop off the chart leave."
      path="charts"
      running="Updating chart collections"
      enabled={value.enabled}
      onToggle={() => save.mutate({ ...value, enabled: !value.enabled })}
      error={save.error}
      lastRunAt={lastRunAt}
    >
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Charts">
        {CHART_OPTIONS.map((o) => (
          <Pill
            key={o.id}
            on={value.charts.includes(o.id)}
            onClick={() => save.mutate({ ...value, charts: toggled(value.charts, o.id) })}
          >
            {o.label}
          </Pill>
        ))}
      </div>
      {onPlex && (
        <Check
          checked={value.showOnHome}
          onChange={(showOnHome) => save.mutate({ ...value, showOnHome })}
        >
          Show new chart collections as rows on Home (needs Plex Pass)
        </Check>
      )}
    </PresetCard>
  );
}

/** Holiday collections that, on Plex, show on Home only during their dates. */
export function SeasonalCard({ value, lastRunAt }: PresetProps<SeasonalAutomation>) {
  const save = useSavePreset("seasonal");
  const onPlex = useServer().kind === "plex";
  const [open, setOpen] = React.useState(false);
  const seasons = SEASON_OPTIONS.filter((o) => value.seasons.includes(o.id)).map((o) => o.label);
  return (
    <PresetCard
      icon={CalendarHeart}
      title="Seasonal collections"
      short={onPlex ? "Holiday films, shown on Home when it’s time" : "Holiday films, gathered for you"}
      status={listed(seasons)}
      todo={seasons.length ? undefined : "Pick a holiday to start"}
      open={open}
      onOpenChange={setOpen}
      words={SEASON_OPTIONS.map((o) => o.label)}
      about={`Collects your holiday films by their TMDb keywords. ${
        onPlex
          ? "Each collection is a row on Home and Recommended during its dates, and leaves Home afterwards. Needs Plex Pass."
          : "Jellyfin can’t show a collection on Home, so these stay with your other collections all year."
      }`}
      path="seasonal"
      running="Updating seasonal collections"
      enabled={value.enabled}
      onToggle={() => save.mutate({ ...value, enabled: !value.enabled })}
      error={save.error}
      lastRunAt={lastRunAt}
    >
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Holidays">
        {SEASON_OPTIONS.map((o) => (
          <Pill
            key={o.id}
            on={value.seasons.includes(o.id)}
            onClick={() => save.mutate({ ...value, seasons: toggled(value.seasons, o.id) })}
          >
            {o.label} {onPlex && <span className="text-muted-foreground">{o.when}</span>}
          </Pill>
        ))}
      </div>
    </PresetCard>
  );
}
