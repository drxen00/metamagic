"use client";

import * as React from "react";
import {
  keepPreviousData,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Plus, Search, X } from "lucide-react";
import type {
  FilterOption,
  LibrarySection,
  PlexCollection,
  SmartCollection,
  SmartFilter,
  SmartPreview,
  SmartSort,
  SmartTag,
} from "@metamagic/shared";
import { api } from "@/lib/api";
import { useDebounced } from "@/lib/use-debounced";
import { cn, imageUrl } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ErrorNote } from "@/components/ui/error-note";
import { Check, Input, Label, NativeSelect } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { Skeleton } from "@/components/ui/skeleton";

export const EMPTY_FILTER: SmartFilter = { sort: "title" };

const SORTS: Record<SmartSort, string> = {
  title: "A–Z",
  rating: "Highest rated",
  released: "Newest release",
  added: "Newest in your library",
  random: "Random",
};

const ADDED = [7, 30, 90, 365];

/** The tags with too many choices to show them all. */
type SearchTag = "director" | "actor" | "country";

const inRange = (n: number | undefined, min: number, max: number) =>
  n === undefined || (n >= min && n <= max);

/** Every number is complete: "19" is a year somebody is still typing. */
export function filterReady(f: SmartFilter): boolean {
  return (
    inRange(f.yearFrom, 1870, 2100) &&
    inRange(f.yearTo, 1870, 2100) &&
    inRange(f.minRating, 0.1, 10) &&
    inRange(f.limit, 1, 5000)
  );
}

/** The rules a smart collection fills itself by. */
export function SmartFilters({
  section,
  filter,
  onChange,
  names,
}: {
  section: LibrarySection;
  filter: SmartFilter;
  onChange: (filter: SmartFilter) => void;
  /** What the picked people and countries are called, by "tag/id" */
  names?: Record<string, string>;
}) {
  const set = (patch: Partial<SmartFilter>) => onChange({ ...filter, ...patch });
  const pick = (tag: SmartTag, id: string) => {
    const now = filter[tag] ?? [];
    const next = now.includes(id) ? now.filter((x) => x !== id) : [...now, id];
    set({
      [tag]: next.length > 0 ? next : undefined,
      ...(tag === "genre" && next.length < 2 && { allGenres: undefined }),
    });
  };
  const added = filter.addedDays;

  return (
    <div className="space-y-5">
      <TagPills section={section} tag="genre" label="Genre" picked={filter.genre} onPick={pick}>
        {(filter.genre?.length ?? 0) > 1 && (
          <span className="flex basis-full gap-1.5 pt-1.5">
            <Pill on={!filter.allGenres} onClick={() => set({ allGenres: undefined })}>
              Any of these
            </Pill>
            <Pill on={!!filter.allGenres} onClick={() => set({ allGenres: true })}>
              All of these
            </Pill>
          </span>
        )}
      </TagPills>

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <NumberField
          label="From year"
          placeholder="Any"
          value={filter.yearFrom}
          range={[1870, 2100]}
          onChange={(yearFrom) => set({ yearFrom })}
        />
        <NumberField
          label="To year"
          placeholder="Any"
          value={filter.yearTo}
          range={[1870, 2100]}
          onChange={(yearTo) => set({ yearTo })}
        />
        <NumberField
          label="Rated at least"
          placeholder="0 to 10"
          step={0.5}
          value={filter.minRating}
          range={[0.1, 10]}
          onChange={(n) => set({ minRating: n && Math.round(n * 10) / 10 })}
        />
        <div className="space-y-2">
          <Label htmlFor="smart-added">Added</Label>
          <NativeSelect
            id="smart-added"
            className="w-full"
            value={added ?? ""}
            onChange={(e) => set({ addedDays: Number(e.target.value) || undefined })}
          >
            <option value="">Any time</option>
            {(added && !ADDED.includes(added) ? [...ADDED, added] : ADDED).map((d) => (
              <option key={d} value={d}>
                {d === 365 ? "In the last year" : `In the last ${d} day${d === 1 ? "" : "s"}`}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="space-y-2">
          <Label htmlFor="smart-sort">Order</Label>
          <NativeSelect
            id="smart-sort"
            className="w-full"
            value={filter.sort}
            onChange={(e) => set({ sort: e.target.value as SmartSort })}
          >
            {Object.entries(SORTS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </NativeSelect>
        </div>
        <NumberField
          label="At most"
          placeholder="No limit"
          value={filter.limit}
          range={[1, 5000]}
          onChange={(n) => set({ limit: n && Math.round(n) })}
        />
      </div>

      <TagSearch section={section} filter={filter} onPick={pick} names={names} />

      <TagPills
        section={section}
        tag="contentRating"
        label="Age rating"
        picked={filter.contentRating}
        onPick={pick}
      />
      <TagPills
        section={section}
        tag="resolution"
        label="Quality"
        picked={filter.resolution}
        onPick={pick}
      >
        <Pill on={!!filter.hdr} onClick={() => set({ hdr: filter.hdr ? undefined : true })}>
          HDR
        </Pill>
      </TagPills>

      <Check
        checked={!!filter.unwatched}
        onChange={(on) => set({ unwatched: on ? true : undefined })}
      >
        {section.type === "show"
          ? "Only shows with episodes you haven’t watched"
          : "Only movies you haven’t watched"}
      </Check>
    </div>
  );
}

function NumberField({
  label,
  placeholder,
  value,
  range: [min, max],
  step,
  onChange,
}: {
  label: string;
  placeholder: string;
  value?: number;
  range: [number, number];
  step?: number;
  onChange: (value: number | undefined) => void;
}) {
  const id = React.useId();
  const wrong = !inRange(value, min, max);
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="number"
        inputMode="decimal"
        min={min}
        max={max}
        step={step}
        placeholder={placeholder}
        value={value ?? ""}
        aria-invalid={wrong}
        onChange={(e) => onChange(e.target.value === "" ? undefined : Number(e.target.value))}
        className={cn("tabular-nums", wrong && "border-destructive")}
      />
    </div>
  );
}

const MANY = 24;

/** Everything a library has for one filter, as buttons. */
function TagPills({
  section,
  tag,
  label,
  picked = [],
  onPick,
  children,
}: {
  section: LibrarySection;
  tag: SmartTag;
  label: string;
  picked?: string[];
  onPick: (tag: SmartTag, id: string) => void;
  children?: React.ReactNode;
}) {
  const [all, setAll] = React.useState(false);
  const { data, error } = useQuery({
    queryKey: ["choices", section.id, tag],
    queryFn: () => api<FilterOption[]>(`/api/library/sections/${section.id}/choices/${tag}`),
    staleTime: 5 * 60_000,
  });
  const more = !all && data && data.length > MANY + 4;
  const shown = more ? data.filter((c, i) => i < MANY || picked.includes(c.id)) : data;

  return (
    <div className="space-y-2">
      <p className="text-sm font-medium leading-none">{label}</p>
      <ErrorNote error={error} />
      <div role="group" aria-label={label} className="flex min-h-8 flex-wrap gap-1.5">
        {!data && !error && [64, 88, 72, 96].map((w) => (
          <Skeleton key={w} className="h-8 rounded-full" style={{ width: w }} />
        ))}
        {shown?.map((c) => (
          <Pill key={c.id} on={picked.includes(c.id)} onClick={() => onPick(tag, c.id)}>
            {c.title}
          </Pill>
        ))}
        {more && (
          <button
            type="button"
            onClick={() => setAll(true)}
            className="h-8 px-2 text-[13px] text-primary underline-offset-2 hover:underline"
          >
            Show all {data.length}
          </button>
        )}
        {children}
      </div>
    </div>
  );
}

/** Directors, actors and countries: found by typing. */
function TagSearch({
  section,
  filter,
  onPick,
  names,
}: {
  section: LibrarySection;
  filter: SmartFilter;
  onPick: (tag: SmartTag, id: string) => void;
  names?: Record<string, string>;
}) {
  // Plex knows a show's cast, but not who directed it.
  const tags: SearchTag[] =
    section.type === "movie" ? ["director", "actor", "country"] : ["actor", "country"];
  const [query, setQuery] = React.useState("");
  const [known, setKnown] = React.useState(names ?? {});
  const q = useDebounced(query.trim());

  const results = useQueries({
    queries: tags.map((tag) => ({
      queryKey: ["choices", section.id, tag, q],
      queryFn: () =>
        api<FilterOption[]>(
          `/api/library/sections/${section.id}/choices/${tag}?q=${encodeURIComponent(q)}`,
        ),
      enabled: q.length > 1,
      staleTime: 5 * 60_000,
    })),
  });
  const found = tags.flatMap((tag, i) =>
    (results[i].data ?? [])
      .filter((c) => !filter[tag]?.includes(c.id))
      .map((c) => ({ ...c, tag })),
  );
  const picked = tags.flatMap((tag) => (filter[tag] ?? []).map((id) => ({ tag, id })));
  const failed = results.find((r) => r.error)?.error as Error | undefined;

  return (
    <div className="space-y-2">
      <Label htmlFor="smart-people">
        {section.type === "movie" ? "Director, actor or country" : "Actor or country"}
      </Label>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          id="smart-people"
          placeholder="Type a name"
          autoComplete="off"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          className="pl-9"
        />
      </div>
      {picked.length > 0 && (
        <div className="flex flex-wrap gap-1.5 pt-1">
          {picked.map(({ tag, id }) => (
            <Badge key={`${tag}/${id}`} variant="secondary" className="h-7 pr-1">
              {known[`${tag}/${id}`] ?? id}
              <span className="font-normal opacity-70">{tag}</span>
              <button
                type="button"
                aria-label={`Remove ${known[`${tag}/${id}`] ?? id}`}
                onClick={() => onPick(tag, id)}
                className="rounded-full p-0.5 hover:bg-secondary-foreground/20"
              >
                <X className="h-3 w-3" />
              </button>
            </Badge>
          ))}
        </div>
      )}
      {q.length > 1 && (
        <div className="max-h-52 overflow-y-auto">
          {found.map((c) => (
            <button
              key={`${c.tag}/${c.id}`}
              type="button"
              onClick={() => {
                setKnown({ ...known, [`${c.tag}/${c.id}`]: c.title });
                onPick(c.tag, c.id);
                setQuery("");
              }}
              className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm transition-colors hover:bg-secondary/60"
            >
              <span className="min-w-0 truncate">{c.title}</span>
              <span className="text-xs text-muted-foreground">{c.tag}</span>
              <Plus className="ml-auto h-4 w-4 shrink-0 text-primary" />
            </button>
          ))}
          {failed ? (
            <ErrorNote error={failed} />
          ) : (
            found.length === 0 && (
              <p className="text-sm text-muted-foreground">
                {results.some((r) => r.isFetching)
                  ? "Looking…"
                  : `Nobody called “${q}” in ${section.title}.`}
              </p>
            )
          )}
        </div>
      )}
    </div>
  );
}

/** How many titles the rules match right now, with the first few. */
export function SmartMatches({
  section,
  filter,
}: {
  section: LibrarySection;
  filter: SmartFilter;
}) {
  const settled = useDebounced(filter, 350);
  const ready = filterReady(settled);
  const { data, error, isFetching } = useQuery({
    queryKey: ["smart-preview", section.id, settled],
    queryFn: ({ signal }) =>
      api<SmartPreview>(`/api/library/sections/${section.id}/smart-preview`, {
        method: "POST",
        body: JSON.stringify(settled),
        signal,
      }),
    enabled: ready,
    placeholderData: keepPreviousData,
    retry: false,
  });
  const noun = section.type === "show" ? "show" : "movie";

  return (
    <div className="flex min-h-12 items-center gap-4" aria-live="polite">
      {error ? (
        <ErrorNote error={error} />
      ) : !data ? (
        <Skeleton className="h-5 w-40" />
      ) : (
        <>
          {data.items.length > 0 && (
            <div
              className={cn(
                "flex shrink-0 -space-x-3 transition-opacity duration-300",
                isFetching && "opacity-50",
              )}
            >
              {data.items.slice(0, 6).map((i, n) => (
                <span
                  key={i.ratingKey}
                  className={cn(
                    "h-12 w-8 overflow-hidden rounded border-2 border-popover bg-secondary",
                    n > 3 && "max-sm:hidden",
                  )}
                >
                  {i.thumb && (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={imageUrl(i.thumb, 100, 150)}
                      alt=""
                      className="h-full w-full object-cover"
                    />
                  )}
                </span>
              ))}
            </div>
          )}
          <p className="min-w-0 text-sm">
            <span className="font-medium tabular-nums">
              {data.total === 0 ? "No" : data.total.toLocaleString()}
            </span>{" "}
            <span className="text-muted-foreground">
              {data.total === 1 ? `${noun} fits` : `${noun}s fit`} right now
            </span>
          </p>
        </>
      )}
    </div>
  );
}

/** Change what a smart collection holds. */
export function SmartFiltersDialog({
  collection,
  onClose,
  onSaved,
}: {
  collection: PlexCollection;
  onClose: () => void;
  onSaved: () => void;
}) {
  const qc = useQueryClient();
  const [edited, setEdited] = React.useState<SmartFilter | null>(null);
  const { data: sections } = useQuery({
    queryKey: ["sections"],
    queryFn: () => api<LibrarySection[]>("/api/library/sections"),
  });
  const section = sections?.find((s) => s.id === collection.sectionId);
  const { data, error } = useQuery({
    queryKey: ["smart-collection", collection.ratingKey],
    queryFn: () => api<SmartCollection>(`/api/smart-collections/${collection.ratingKey}`),
    retry: false,
    staleTime: 0,
  });
  const filter = edited ?? data?.filter;

  const save = useMutation({
    mutationFn: () =>
      api(`/api/smart-collections/${collection.ratingKey}`, {
        method: "PUT",
        body: JSON.stringify(filter),
      }),
    onSuccess: () => {
      qc.removeQueries({ queryKey: ["smart-collection", collection.ratingKey] });
      onSaved();
    },
  });
  const problem = save.error ?? error;

  return (
    <Dialog open onClose={onClose} title={`What goes in ${collection.title}`} className="max-w-xl">
      {data && !data.filter ? (
        <p className="text-sm text-muted-foreground">
          This one was made in Plex with rules MetaMagic can’t show, so change them in Plex: open the
          collection there and choose Edit.
        </p>
      ) : (
        <>
          <div className="-mx-2 max-h-[60vh] overflow-y-auto px-2 pb-1">
            {section && filter && data ? (
              <SmartFilters
                section={section}
                filter={filter}
                onChange={setEdited}
                names={data.names}
              />
            ) : (
              !problem && <Skeleton className="h-40 w-full" />
            )}
          </div>
          <div className="mt-4 space-y-4 border-t border-border pt-4">
            {section && filter && <SmartMatches section={section} filter={filter} />}
            <ErrorNote error={problem} />
            <Button
              className="w-full"
              loading={save.isPending}
              disabled={!edited || !filterReady(edited)}
              onClick={() => save.mutate()}
            >
              Save rules
            </Button>
          </div>
        </>
      )}
    </Dialog>
  );
}
