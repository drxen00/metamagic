"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Layers, ListVideo, Minus, Plus, Search, Tag } from "lucide-react";
import type {
  IntegrationsStatus,
  KeywordOption,
  LibrarySection,
  LibraryType,
  ListOption,
  PlexCollection,
  Rule,
  RuleEvaluation,
  RuleInput,
  RuleSource,
  TmdbCollectionOption,
} from "@metamagic/shared";
import { api } from "@/lib/api";
import { useDebounced } from "@/lib/use-debounced";
import { useServer } from "@/lib/use-server";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ErrorNote } from "@/components/ui/error-note";
import { Check, Input, Label, NativeSelect } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";

interface RuleDialogProps {
  open: boolean;
  onClose: () => void;
  /** Existing rule to edit, or undefined to create */
  rule?: Rule;
  /** Pre-fill from a discovery suggestion */
  initial?: Partial<RuleInput>;
  /** A new rule was saved */
  onCreated?: (rule: Rule) => void;
}

type SourceKind = RuleSource["kind"];

const SOURCES: Record<SourceKind, { label: string; icon: typeof Tag; placeholder: string }> = {
  list: { label: "A list", icon: ListVideo, placeholder: "Search MDBList, or paste a link" },
  "tmdb-collection": {
    label: "A film series",
    icon: Layers,
    placeholder: "Search film series, e.g. The Lord of the Rings",
  },
  "tmdb-keyword": {
    label: "A keyword",
    icon: Tag,
    placeholder: "Search keywords, e.g. superhero",
  },
};

/** What a rule follows, by name. */
export function sourceName(s: RuleSource): string {
  if (s.kind === "list") return s.listName;
  return s.kind === "tmdb-collection" ? s.tmdbCollectionName : s.keywordName;
}

export function SourceIcon({ kind, className }: { kind: SourceKind; className?: string }) {
  const Icon = SOURCES[kind].icon;
  return <Icon className={className} />;
}

const titles = (n: number) => `${n.toLocaleString()} title${n === 1 ? "" : "s"}`;

export function RuleDialog({ open, onClose, rule, initial, onCreated }: RuleDialogProps) {
  const qc = useQueryClient();
  const { kind, name: server } = useServer();
  const [name, setName] = React.useState("");
  const [collectionTitle, setCollectionTitle] = React.useState("");
  const [sectionId, setSectionId] = React.useState("");
  const [source, setSource] = React.useState<RuleSource | null>(null);
  const [sourceTab, setSourceTab] = React.useState<SourceKind>("list");
  const [query, setQuery] = React.useState("");
  const debounced = useDebounced(query.trim());
  const [schedule, setSchedule] = React.useState<RuleInput["schedule"]>("daily");
  const [removeStrays, setRemoveStrays] = React.useState(false);
  const [keepOrder, setKeepOrder] = React.useState(false);
  const [requireApproval, setRequireApproval] = React.useState(false);
  const [mediuxYaml, setMediuxYaml] = React.useState("");
  const [preview, setPreview] = React.useState<RuleEvaluation | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  const { data: sections } = useQuery({
    queryKey: ["sections"],
    queryFn: () => api<LibrarySection[]>("/api/library/sections"),
    enabled: open,
  });

  const { data: integrations } = useQuery({
    queryKey: ["integrations"],
    queryFn: () => api<IntegrationsStatus>("/api/settings/integrations"),
    enabled: open,
  });

  // Seed the form when opened
  React.useEffect(() => {
    if (!open) return;
    const base = rule ?? initial;
    setName(base?.name ?? "");
    setCollectionTitle(base?.collectionTitle ?? "");
    setSectionId(base?.sectionId ?? "");
    setSource(base?.source ?? null);
    setSourceTab(base?.source?.kind ?? "list");
    setSchedule(base?.schedule ?? "daily");
    setRemoveStrays(base?.removeStrays ?? false);
    setKeepOrder(base?.keepOrder ?? false);
    setRequireApproval(base?.requireApproval ?? false);
    setMediuxYaml(base?.mediuxYaml ?? "");
    setPreview(null);
    setError(null);
    setQuery("");
  }, [open, rule, initial]);

  // Film series and keywords only cover movies.
  const libraries = sections?.filter((s) => source?.kind === "list" || !source || s.type === "movie");
  React.useEffect(() => {
    if (libraries?.length && !libraries.some((s) => s.id === sectionId)) setSectionId(libraries[0].id);
  });

  const picking = open && !source;
  const lists = useQuery({
    queryKey: ["lists", debounced],
    queryFn: () => api<ListOption[]>(`/api/lists?q=${encodeURIComponent(debounced)}`),
    enabled: picking && sourceTab === "list",
    // MDBList allows a set number of requests a day.
    staleTime: 10 * 60_000,
    retry: false,
  });
  const series = useQuery({
    queryKey: ["tmdb-collections", debounced],
    queryFn: () =>
      api<TmdbCollectionOption[]>(`/api/tmdb/collections?q=${encodeURIComponent(debounced)}`),
    enabled: picking && sourceTab === "tmdb-collection" && debounced.length > 1,
    retry: false,
  });
  const keywords = useQuery({
    queryKey: ["tmdb-keywords", debounced],
    queryFn: () => api<KeywordOption[]>(`/api/tmdb/keywords?q=${encodeURIComponent(debounced)}`),
    enabled: picking && sourceTab === "tmdb-keyword" && debounced.length > 1,
    retry: false,
  });
  const search = { list: lists, "tmdb-collection": series, "tmdb-keyword": keywords }[sourceTab];

  // A collection with this name is used as it is, so say what happens to it.
  const { data: collections } = useQuery({
    queryKey: ["collections", "all"],
    queryFn: () => api<PlexCollection[]>("/api/collections"),
    enabled: open,
  });
  const existing = collections?.find(
    (c) =>
      // Jellyfin's collections belong to no library.
      (kind === "jellyfin" || c.sectionId === sectionId) &&
      c.ratingKey !== rule?.collectionRatingKey &&
      c.title.trim().toLowerCase() === collectionTitle.trim().toLowerCase(),
  );

  const draft = (): RuleInput | null => {
    if (!source || !sectionId || !name.trim() || !collectionTitle.trim()) return null;
    return {
      name: name.trim(),
      enabled: rule?.enabled ?? true,
      requireApproval,
      sectionId,
      source,
      collectionTitle: collectionTitle.trim(),
      collectionRatingKey:
        rule?.sectionId === sectionId && rule.collectionTitle === collectionTitle.trim()
          ? rule.collectionRatingKey
          : undefined,
      addMatching: rule?.addMatching ?? true,
      removeStrays,
      keepOrder: keepOrder && source.kind === "list",
      mediuxYaml: mediuxYaml.trim() || undefined,
      schedule,
    };
  };

  const runPreview = useMutation({
    mutationFn: () =>
      api<RuleEvaluation>("/api/rules/preview", { method: "POST", body: JSON.stringify(draft()) }),
    onSuccess: setPreview,
    onError: (e) => setError((e as Error).message),
    onMutate: () => {
      setError(null);
      setPreview(null);
    },
  });

  const save = useMutation({
    mutationFn: () =>
      rule
        ? api<Rule>(`/api/rules/${rule.id}`, { method: "PUT", body: JSON.stringify(draft()) })
        : api<Rule>("/api/rules", { method: "POST", body: JSON.stringify(draft()) }),
    onSuccess: (saved) => {
      qc.invalidateQueries({ queryKey: ["rules"] });
      onClose();
      if (!rule) onCreated?.(saved);
    },
    onError: (e) => setError((e as Error).message),
    onMutate: () => setError(null),
  });

  const pickSource = (s: RuleSource, type?: LibraryType) => {
    setSource(s);
    setPreview(null);
    const title = s.kind === "tmdb-keyword" ? `${s.keywordName} collection` : sourceName(s);
    if (!name.trim()) setName(title);
    if (!collectionTitle.trim()) setCollectionTitle(title);
    if (!rule) {
      // A collection made from a list should look like the list.
      setRemoveStrays(s.kind === "list");
      setKeepOrder(s.kind === "list");
    }
    const fitting = sections?.filter((x) => !type || x.type === type) ?? [];
    if (fitting.length > 0 && !fitting.some((x) => x.id === sectionId)) setSectionId(fitting[0].id);
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={rule ? `Edit ${rule.name}` : "New collection"}
      className="max-w-2xl"
    >
      <div className="-mx-2 max-h-[66vh] space-y-5 overflow-y-auto px-2">
        {/* Source */}
        <div className="space-y-3">
          <Label>What should it follow?</Label>
          {source ? (
            <div className="flex items-center gap-3 rounded-lg border border-primary/40 bg-primary/10 px-3 py-2 text-sm">
              <SourceIcon kind={source.kind} className="h-4 w-4 shrink-0 text-primary" />
              <span className="min-w-0 flex-1 truncate">{sourceName(source)}</span>
              <Button size="sm" variant="ghost" className="-my-1" onClick={() => setSource(null)}>
                Change
              </Button>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                {(Object.keys(SOURCES) as SourceKind[]).map((kind) => (
                  <Pill
                    key={kind}
                    on={sourceTab === kind}
                    onClick={() => {
                      setSourceTab(kind);
                      setQuery("");
                    }}
                  >
                    <SourceIcon kind={kind} className="h-3.5 w-3.5" /> {SOURCES[kind].label}
                  </Pill>
                ))}
              </div>
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  aria-label={SOURCES[sourceTab].placeholder}
                  placeholder={
                    sourceTab === "list" && !integrations?.mdblistConfigured
                      ? "Paste a link from mdblist.com or themoviedb.org"
                      : SOURCES[sourceTab].placeholder
                  }
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  className="pl-9"
                />
              </div>

              <div className="max-h-56 overflow-y-auto">
                {sourceTab === "list" &&
                  lists.data?.map((l) => (
                    <Choice
                      key={l.id}
                      title={l.name}
                      detail={[
                        l.by,
                        l.items !== undefined && titles(l.items),
                        l.type === "movie" ? "movies" : l.type === "show" ? "shows" : undefined,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      onPick={() =>
                        pickSource({ kind: "list", listId: l.id, listName: l.name }, l.type)
                      }
                    />
                  ))}
                {sourceTab === "tmdb-collection" &&
                  series.data?.map((o) => (
                    <Choice
                      key={o.id}
                      title={o.name}
                      posterUrl={o.posterUrl ?? null}
                      onPick={() =>
                        pickSource(
                          {
                            kind: "tmdb-collection",
                            tmdbCollectionId: o.id,
                            tmdbCollectionName: o.name,
                          },
                          "movie",
                        )
                      }
                    />
                  ))}
                {sourceTab === "tmdb-keyword" &&
                  keywords.data?.map((k) => (
                    <Choice
                      key={k.id}
                      title={k.name}
                      onPick={() =>
                        pickSource(
                          { kind: "tmdb-keyword", keywordId: k.id, keywordName: k.name },
                          "movie",
                        )
                      }
                    />
                  ))}
              </div>

              {search.isFetching ? (
                <p className="text-sm text-muted-foreground">Looking…</p>
              ) : search.isError ? (
                <ErrorNote error={search.error} />
              ) : search.data?.length === 0 &&
                debounced &&
                (sourceTab !== "list" || integrations?.mdblistConfigured) ? (
                <p className="text-sm text-muted-foreground">Nothing found for “{debounced}”.</p>
              ) : null}
              {sourceTab === "list" && integrations && !integrations.mdblistConfigured && (
                <p className="text-sm text-muted-foreground">
                  Public lists only need their link. With your free MDBList key in{" "}
                  <Link href="/settings?open=mdblist" className="text-primary underline-offset-2 hover:underline">
                    Settings
                  </Link>{" "}
                  you can also search, and follow the lists in your account, like the ones you
                  added there from IMDb, Trakt or Letterboxd.
                </p>
              )}
            </>
          )}
        </div>

        {/* Target */}
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="rule-collection">Collection in {server}</Label>
            <Input
              id="rule-collection"
              value={collectionTitle}
              onChange={(e) => setCollectionTitle(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="rule-section">Library</Label>
            <NativeSelect
              id="rule-section"
              className="w-full"
              value={sectionId}
              onChange={(e) => setSectionId(e.target.value)}
            >
              {libraries?.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}
                </option>
              ))}
            </NativeSelect>
          </div>
          {existing && (
            <p
              className={cn(
                "text-sm sm:col-span-2",
                existing.smart ? "text-destructive" : "text-warning",
              )}
            >
              {existing.smart
                ? `“${existing.title}” is a smart collection, which fills itself. Use another name.`
                : `“${existing.title}” is already in ${server} with ${titles(existing.childCount)}. ${
                    removeStrays
                      ? "The ones that don’t match will be taken out of it."
                      : "New ones are added to it."
                  }`}
            </p>
          )}
          <div className="space-y-2">
            <Label htmlFor="rule-name">Name in MetaMagic</Label>
            <Input id="rule-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="rule-schedule">Check for changes</Label>
            <NativeSelect
              id="rule-schedule"
              className="w-full"
              value={schedule}
              onChange={(e) => setSchedule(e.target.value as RuleInput["schedule"])}
            >
              <option value="hourly">Every hour</option>
              <option value="daily">Every day</option>
              <option value="weekly">Every week</option>
              <option value="manual">Only when I run it</option>
            </NativeSelect>
          </div>
        </div>

        {/* Options */}
        <div className="space-y-3">
          <Check checked={removeStrays} onChange={setRemoveStrays}>
            {source?.kind === "list"
              ? "Take out titles that aren’t on the list"
              : "Take out titles that don’t match"}
          </Check>
          {source?.kind === "list" && (
            <Check checked={keepOrder} onChange={setKeepOrder}>
              Sort it in the list’s order
            </Check>
          )}
          <Check checked={requireApproval} onChange={setRequireApproval}>
            Ask me before changing anything
          </Check>
        </div>

        <div className="space-y-2">
          <Label htmlFor="rule-yaml">
            MediUX YAML <span className="text-muted-foreground">(optional)</span>
          </Label>
          <textarea
            id="rule-yaml"
            rows={2}
            value={mediuxYaml}
            onChange={(e) => setMediuxYaml(e.target.value)}
            placeholder="Paste a set's YAML to give new titles its artwork"
            className="w-full rounded-lg border border-input bg-background px-3 py-2 font-mono text-xs leading-relaxed placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>

        {/* Preview */}
        {preview && (
          <div className="space-y-2 rounded-lg border border-border bg-secondary/30 p-3">
            <p className="text-sm font-medium">
              {preview.toAdd.length} to add, {preview.toRemove.length} to take out,{" "}
              {preview.missingFromLibrary.length} not in your library
            </p>
            <div className="max-h-48 space-y-1 overflow-y-auto pr-1 text-sm">
              {preview.toRemove.map((c) => (
                <p key={`r-${c.ratingKey}`} className="flex items-center gap-2 text-destructive">
                  <Minus className="h-3.5 w-3.5 shrink-0" /> {c.title}
                  {c.year ? ` (${c.year})` : ""}
                </p>
              ))}
              {preview.toAdd.map((c) => (
                <p key={`a-${c.ratingKey}`} className="flex items-center gap-2 text-success">
                  <Plus className="h-3.5 w-3.5 shrink-0" /> {c.title}
                  {c.year ? ` (${c.year})` : ""}
                </p>
              ))}
              {preview.missingFromLibrary.slice(0, 20).map((m) => (
                <p key={`m-${m.tmdbId}`} className="pl-5.5 text-muted-foreground">
                  {m.title}
                  {m.year ? ` (${m.year})` : ""}, not in your library
                </p>
              ))}
              {preview.missingFromLibrary.length > 20 && (
                <p className="pl-5.5 text-muted-foreground">
                  and {preview.missingFromLibrary.length - 20} more
                </p>
              )}
            </div>
          </div>
        )}
      </div>

      <ErrorNote error={error} className="mt-4" />
      <div className="mt-5 flex gap-2">
        <Button loading={save.isPending} disabled={!draft()} onClick={() => save.mutate()}>
          {rule ? "Save changes" : "Create collection"}
        </Button>
        <Button
          variant="outline"
          loading={runPreview.isPending}
          disabled={!draft()}
          onClick={() => runPreview.mutate()}
        >
          Preview
        </Button>
      </div>
    </Dialog>
  );
}

/** One search result. */
function Choice({
  title,
  detail,
  posterUrl,
  onPick,
}: {
  title: string;
  detail?: string;
  /** null keeps the poster's space while there is no picture */
  posterUrl?: string | null;
  onPick: () => void;
}) {
  return (
    <button
      onClick={onPick}
      className="flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm transition-colors hover:bg-secondary/60"
    >
      {posterUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={posterUrl} alt="" className="h-12 w-8 shrink-0 rounded object-cover" />
      ) : posterUrl === null ? (
        <span className="h-12 w-8 shrink-0 rounded bg-secondary" />
      ) : null}
      <span className="min-w-0 flex-1">
        <span className="block truncate">{title}</span>
        {detail && <span className="block truncate text-xs text-muted-foreground">{detail}</span>}
      </span>
      <Plus className="h-4 w-4 shrink-0 text-primary" />
    </button>
  );
}
