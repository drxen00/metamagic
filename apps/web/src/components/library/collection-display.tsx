"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { CollectionDisplay } from "@metamagic/shared";
import { api } from "@/lib/api";
import { useServer } from "@/lib/use-server";
import { ErrorNote } from "@/components/ui/error-note";
import { NativeSelect } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";

const ROWS: { key: "home" | "shared" | "recommended"; label: string }[] = [
  { key: "home", label: "Home" },
  { key: "shared", label: "Friends’ Home" },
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

/** A collection's order and, on Plex, where it shows (Home rows) and how it sits in the library. */
export function CollectionDisplayPanel({
  ratingKey,
  smart,
}: {
  ratingKey: string;
  /** Its rules set the order, not this panel */
  smart?: boolean;
}) {
  const qc = useQueryClient();
  const onPlex = useServer().kind === "plex";
  const queryKey = ["collection-display", ratingKey];
  const { data, error } = useQuery({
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

  return (
    <div className="space-y-3 rounded-2xl border border-border/60 bg-secondary/20 p-3">
      {onPlex && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="w-20 shrink-0 text-xs text-muted-foreground">Show on</span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Show on">
            {ROWS.map((r) => (
              <Pill
                key={r.key}
                on={data?.[r.key] ?? false}
                disabled={!data || save.isPending}
                onClick={() => data && save.mutate({ [r.key]: !data[r.key] })}
                className="text-xs"
              >
                {r.label}
              </Pill>
            ))}
          </div>
        </div>
      )}
      {!smart && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <span className="w-20 shrink-0 text-xs text-muted-foreground">Order</span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Order">
            {SORTS.map((s) => (
              <Pill
                key={s.value}
                on={data?.sort === s.value}
                disabled={!data || save.isPending}
                onClick={() => save.mutate({ sort: s.value })}
                className="text-xs"
              >
                {s.label}
              </Pill>
            ))}
          </div>
        </div>
      )}
      {onPlex && (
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
      )}
      {!onPlex && (
        <p className="text-xs text-muted-foreground">
          Jellyfin can’t show a collection as a row on Home, and some of its apps use their own order.
        </p>
      )}
      <ErrorNote error={save.error ?? error} />
    </div>
  );
}
