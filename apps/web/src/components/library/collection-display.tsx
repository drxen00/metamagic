"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { XCircle } from "lucide-react";
import type { CollectionDisplay } from "@metamagic/shared";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { NativeSelect } from "@/components/ui/input";

const ROWS: { key: "home" | "shared" | "recommended"; label: string }[] = [
  { key: "home", label: "Home" },
  { key: "shared", label: "Friends' Home" },
  { key: "recommended", label: "Recommended" },
];

const SORTS: { value: CollectionDisplay["sort"]; label: string }[] = [
  { value: "release", label: "Release date" },
  { value: "alpha", label: "A–Z" },
  { value: "custom", label: "Custom" },
];

const MODES: { value: CollectionDisplay["mode"]; label: string }[] = [
  { value: "default", label: "Library default" },
  { value: "showItems", label: "The collection and its titles" },
  { value: "hideItems", label: "Only the collection" },
  { value: "hide", label: "Only its titles" },
];

const pill = (on: boolean) =>
  cn(
    "h-8 rounded-full border px-3.5 text-xs transition-[border-color,color,transform] duration-300 ease-[var(--spring)] active:scale-[0.96] active:duration-75 disabled:opacity-50",
    on
      ? "border-foreground/80 text-foreground"
      : "border-border text-muted-foreground hover:border-foreground/30 hover:text-foreground",
  );

/** Where a collection shows in Plex (Home rows), its order, and how it sits in the library. */
export function CollectionDisplayPanel({ ratingKey }: { ratingKey: string }) {
  const qc = useQueryClient();
  const queryKey = ["collection-display", ratingKey];
  const { data, error: loadError } = useQuery({
    queryKey,
    queryFn: () => api<CollectionDisplay>(`/api/collections/${ratingKey}/display`),
  });

  const save = useMutation({
    mutationFn: (patch: Partial<CollectionDisplay>) =>
      api<CollectionDisplay>(`/api/collections/${ratingKey}/display`, {
        method: "PUT",
        body: JSON.stringify(patch),
      }),
    onSuccess: (next) => qc.setQueryData(queryKey, next),
  });

  const error = (save.error ?? loadError) as Error | null;

  return (
    <div className="space-y-3 rounded-2xl border border-border/60 bg-secondary/20 p-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="w-20 shrink-0 text-xs text-muted-foreground">Show on</span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show on">
          {ROWS.map((r) => (
            <button
              key={r.key}
              type="button"
              aria-pressed={data?.[r.key] ?? false}
              disabled={!data || save.isPending}
              onClick={() => data && save.mutate({ [r.key]: !data[r.key] })}
              className={pill(data?.[r.key] ?? false)}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="w-20 shrink-0 text-xs text-muted-foreground">Order</span>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Order">
          {SORTS.map((s) => (
            <button
              key={s.value}
              type="button"
              aria-pressed={data?.sort === s.value}
              disabled={!data || save.isPending}
              onClick={() => save.mutate({ sort: s.value })}
              className={pill(data?.sort === s.value)}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <label htmlFor={`mode-${ratingKey}`} className="w-20 shrink-0 text-xs text-muted-foreground">
          In library
        </label>
        <NativeSelect
          id={`mode-${ratingKey}`}
          value={data?.mode ?? "default"}
          disabled={!data || save.isPending}
          onChange={(e) => save.mutate({ mode: e.target.value as CollectionDisplay["mode"] })}
          className="h-8 min-w-0 flex-1 text-xs"
        >
          {MODES.map((m) => (
            <option key={m.value} value={m.value}>
              {m.label}
            </option>
          ))}
        </NativeSelect>
      </div>
      {error && (
        <p className="flex items-start gap-2 text-xs text-destructive">
          <XCircle className="mt-px h-3.5 w-3.5 shrink-0" /> {error.message}
        </p>
      )}
    </div>
  );
}
