"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  GripVertical,
  History,
  Layers,
  Plus,
  RefreshCw,
  Save,
  Search,
  Trash2,
  Wand2,
  X,
} from "lucide-react";
import {
  RATING_SOURCES,
  type Badge as BadgeSpec,
  type BadgeBox,
  type BadgePosition,
  type BadgeType,
  type BarSide,
  type LibrarySection,
  type MediaItem,
  type OverlayPreset,
  type OverlayStatus,
  type OverlayStyle,
} from "@metamagic/shared";
import { api } from "@/lib/api";
import { useDebounced } from "@/lib/use-debounced";
import { cn, imageUrl } from "@/lib/utils";
import { Topbar } from "@/components/shell/topbar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { ErrorNote, LoadError } from "@/components/ui/error-note";
import { Check, Input, Label, NativeSelect, NumberInput } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { Skeleton } from "@/components/ui/skeleton";
import { ColorPicker } from "@/components/ui/color-picker";
import { JobDialog } from "@/components/rules/job-log";

const BADGE_TYPES: { id: BadgeType; label: string; hint: string }[] = [
  { id: "resolution", label: "Resolution", hint: "4K / 1080p / 720p" },
  { id: "hdr", label: "HDR", hint: "Dolby Vision / HDR10+ / HDR" },
  { id: "audio", label: "Audio", hint: "Atmos / TrueHD / DTS:X" },
  { id: "rating", label: "Rating", hint: "IMDb, Rotten Tomatoes or TMDb score" },
  { id: "ageRating", label: "Age rating", hint: "PG-13 / TV-MA / 15" },
  { id: "runtime", label: "Runtime", hint: "2h 35m" },
  { id: "edition", label: "Edition", hint: "Director’s Cut / Extended / IMAX" },
  { id: "network", label: "Network", hint: "HBO / Netflix / BBC, for shows" },
  { id: "streaming", label: "Streaming service", hint: "the service it streams on" },
  { id: "new", label: "New", hint: "recently added" },
  { id: "text", label: "Custom text", hint: "your own label" },
];

/** Each has a sample picture in public/overlay-styles, drawn by the API's check-art script. */
const STYLES: { id: OverlayStyle; label: string; hint: string }[] = [
  { id: "onyx", label: "Onyx & gold", hint: "Black plates with a gold edge" },
  { id: "glass", label: "Glass", hint: "Frosted, so the poster shows through" },
  { id: "marquee", label: "Marquee", hint: "Everything in one bar, on the side you pick" },
  { id: "gauge", label: "Gauge", hint: "Scores as dials, the rest as pills" },
  { id: "classic", label: "Classic", hint: "Plain text on a color you pick" },
];

const POSITIONS: { id: BadgePosition; label: string }[] = [
  { id: "top-left", label: "Top left" },
  { id: "top-center", label: "Top center" },
  { id: "top-right", label: "Top right" },
  { id: "bottom-left", label: "Bottom left" },
  { id: "bottom-center", label: "Bottom center" },
  { id: "bottom-right", label: "Bottom right" },
];

const BAR_SIDES: { id: BarSide; label: string }[] = [
  { id: "bottom", label: "Bottom" },
  { id: "top", label: "Top" },
  { id: "left", label: "Left side" },
  { id: "right", label: "Right side" },
];

const PRESET_COLORS = ["#111827", "#1d4ed8", "#7c3aed", "#b45309", "#16a34a", "#be123c"];

const typeName = (type: BadgeType) => BADGE_TYPES.find((t) => t.id === type)?.label ?? type;

const START_AT: Partial<Record<BadgeType, BadgePosition>> = {
  rating: "bottom-center",
  ageRating: "top-right",
  runtime: "bottom-right",
  edition: "top-right",
  network: "top-right",
  streaming: "top-right",
};

/** The scores no rating badge shows yet. "" is the one Plex shows. */
function freeScores(badges: BadgeSpec[]): string[] {
  const used = badges.filter((b) => b.type === "rating").map((b) => b.value ?? "");
  // Plex never shows the critics' score by default, so that makes the best second badge.
  const scores = ["rt-critics", "imdb", "tmdb", "rt-audience"];
  return (used.length ? [...scores, ""] : ["", ...scores]).filter((s) => !used.includes(s));
}

/** One of each is enough, except your own text, and a rating for each score. */
function canAdd(type: BadgeType, badges: BadgeSpec[]): boolean {
  if (type === "text") return true;
  return type === "rating" ? freeScores(badges).length > 0 : !badges.some((b) => b.type === type);
}

function newBadge(type: BadgeType, existing: BadgeSpec[] = []): BadgeSpec {
  return {
    type,
    position: START_AT[type] ?? "top-left",
    scale: 1,
    color: "#111827",
    value: { text: "REMUX", new: "30", rating: freeScores(existing)[0] || undefined }[type as string],
  };
}

/** Moves its row through a list: by dragging it, or with the arrow keys. */
function RowHandle({
  index,
  label,
  onMove,
  onDragging,
}: {
  index: number;
  label: string;
  onMove: (from: number, to: number) => void;
  onDragging: (index: number | null) => void;
}) {
  /** Where the row is now, while it's dragged. */
  const at = React.useRef<number | null>(null);
  const rowsOf = (handle: HTMLElement) => [...handle.closest("[data-rows]")!.children] as HTMLElement[];
  const go = (to: number) => {
    onMove(at.current!, to);
    onDragging(to);
    at.current = to;
  };
  const stop = () => {
    at.current = null;
    onDragging(null);
  };
  return (
    <button
      type="button"
      data-handle
      aria-label={`Move ${label}, number ${index + 1}. Drag it, or use the arrow keys.`}
      title="Drag to change the order"
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        at.current = index;
        onDragging(index);
      }}
      onPointerMove={(e) => {
        if (at.current === null) return;
        // Past the middle of another row, it takes that row's place.
        const now = at.current;
        const past = rowsOf(e.currentTarget).map((row) => {
          const r = row.getBoundingClientRect();
          return e.clientY > r.top + r.height / 2;
        });
        const above = past.findIndex((is, i) => i < now && !is);
        const below = past.findLastIndex((is, i) => i > now && is);
        if (above >= 0) go(above);
        else if (below >= 0) go(below);
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      onKeyDown={(e) => {
        const to = index + ({ ArrowUp: -1, ArrowDown: 1 }[e.key] ?? 0);
        const row = rowsOf(e.currentTarget)[to];
        if (to === index || !row) return;
        e.preventDefault();
        onMove(index, to);
        row.querySelector<HTMLElement>("[data-handle]")?.focus();
      }}
      className="-ml-1 cursor-grab touch-none rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground active:cursor-grabbing"
    >
      <GripVertical className="h-4 w-4" />
    </button>
  );
}

/**
 * A layer of invisible handles over the preview, one on each badge drawn there.
 * Dragging one carries the badge along, and writes where it landed (0–1) onto
 * the badge, which the server uses for the next drawing. In a marquee's bar a
 * badge only moves `along` it.
 */
function DraggableBadges({
  boxes,
  along,
  onMove,
}: {
  boxes: BadgeBox[];
  along?: "x" | "y";
  onMove: (box: BadgeBox, x: number, y: number) => void;
}) {
  const layerRef = React.useRef<HTMLDivElement>(null);
  // Local while dragging: the server only hears about it once, on release.
  const [live, setLive] = React.useState<{ index: number; x: number; y: number } | null>(null);
  const grab = React.useRef<{ x: number; y: number } | null>(null);

  // Fresh boxes come with a fresh drawing, which has the badge in its new place.
  React.useEffect(() => setLive(null), [boxes]);

  const clamp = (v: number, max: number) => Math.min(Math.max(v, 0), Math.max(0, max));

  const onPointerDown = (e: React.PointerEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const r = e.currentTarget.getBoundingClientRect();
    grab.current = { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onPointerMove = (e: React.PointerEvent<HTMLButtonElement>, box: BadgeBox) => {
    if (!grab.current || !layerRef.current) return;
    const rect = layerRef.current.getBoundingClientRect();
    setLive({
      index: box.index,
      x: along === "y" ? box.x : clamp((e.clientX - grab.current.x - rect.left) / rect.width, 1 - box.w),
      y: along === "x" ? box.y : clamp((e.clientY - grab.current.y - rect.top) / rect.height, 1 - box.h),
    });
  };

  const endDrag = (box: BadgeBox) => {
    if (grab.current && live) onMove(box, live.x, live.y);
    grab.current = null;
  };

  return (
    <div ref={layerRef} className="pointer-events-none absolute inset-0">
      {boxes.map((box) => {
        const moved = live?.index === box.index ? live : null;
        const pos = moved ?? box;
        return (
          <button
            key={box.index}
            type="button"
            onPointerDown={onPointerDown}
            onPointerMove={(e) => onPointerMove(e, box)}
            onPointerUp={() => endDrag(box)}
            onPointerCancel={() => endDrag(box)}
            aria-label={`Move the ${box.label} badge`}
            title={along ? "Drag to change the order" : "Drag to position this badge"}
            style={{
              left: `${pos.x * 100}%`,
              top: `${pos.y * 100}%`,
              width: `${box.w * 100}%`,
              height: `${box.h * 100}%`,
            }}
            className={cn(
              "pointer-events-auto absolute cursor-grab touch-none select-none rounded-md ring-white/70 hover:ring-2 focus-visible:ring-2 active:cursor-grabbing",
              moved && "z-10",
            )}
          >
            {moved && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={box.imageUrl} alt="" draggable={false} className="pointer-events-none h-full w-full" />
            )}
          </button>
        );
      })}
    </div>
  );
}

export default function OverlaysPage() {
  const qc = useQueryClient();
  const [name, setName] = React.useState("My overlay");
  const [style, setStyle] = React.useState<OverlayStyle>("onyx");
  const [bar, setBar] = React.useState<BarSide>("bottom");
  const [dragging, setDragging] = React.useState<number | null>(null);
  const [badges, setBadges] = React.useState<BadgeSpec[]>(() =>
    (["resolution", "hdr", "rating"] as const).map((type) => newBadge(type)),
  );
  const [editingId, setEditingId] = React.useState<number | null>(null);
  const [sectionId, setSectionId] = React.useState("");
  const [previewSrc, setPreviewSrc] = React.useState<string | null>(null);
  const [boxes, setBoxes] = React.useState<BadgeBox[]>([]);
  const [applyJobId, setApplyJobId] = React.useState<string | null>(null);
  const [confirmApply, setConfirmApply] = React.useState(false);
  const [keepUpdated, setKeepUpdated] = React.useState(true);
  const [confirmRestore, setConfirmRestore] = React.useState(false);
  const [confirmDelete, setConfirmDelete] = React.useState<OverlayPreset | null>(null);
  const [previewError, setPreviewError] = React.useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = React.useState(false);
  const [pickedItem, setPickedItem] = React.useState<MediaItem | null>(null);
  const [previewSearch, setPreviewSearch] = React.useState("");
  const debouncedSearch = useDebounced(previewSearch.trim());

  const {
    data: sections,
    error: sectionsError,
    refetch: loadSections,
  } = useQuery({
    queryKey: ["sections"],
    queryFn: () => api<LibrarySection[]>("/api/library/sections"),
  });

  const { data: presets, error: presetsError } = useQuery({
    queryKey: ["overlay-presets"],
    queryFn: () => api<OverlayPreset[]>("/api/overlays/presets"),
  });

  const { data: status, error: statusError } = useQuery({
    queryKey: ["overlay-status"],
    queryFn: () => api<OverlayStatus>("/api/overlays/status"),
  });

  React.useEffect(() => {
    if (!sectionId && sections?.length) setSectionId(sections[0].id);
  }, [sections, sectionId]);

  const { data: sample, error: noSample } = useQuery({
    queryKey: ["overlay-sample", sectionId],
    queryFn: () => api<MediaItem>(`/api/overlays/sample?sectionId=${sectionId}`),
    enabled: !!sectionId,
    retry: false,
  });

  // The item shown in the preview: whatever the user picked, else the sample.
  const previewItem = pickedItem ?? sample ?? null;

  const shuffle = useMutation({
    mutationFn: () =>
      api<MediaItem>(`/api/overlays/sample?sectionId=${sectionId}&not=${previewItem?.ratingKey ?? ""}`),
    onSuccess: setPickedItem,
    onError: (e) => setPreviewError(e.message),
  });

  const { data: searchResults } = useQuery({
    queryKey: ["overlay-preview-search", sectionId, debouncedSearch],
    queryFn: () =>
      api<{ items: MediaItem[] }>(
        `/api/library/sections/${sectionId}/items?search=${encodeURIComponent(debouncedSearch)}&limit=8&excludeCollections=1`,
      ),
    enabled: !!sectionId && debouncedSearch.length > 1,
  });

  // Collections carry no per-item quality attributes, so overlays never apply to
  // them — keep them out of the preview picker.
  const previewMatches = searchResults?.items.filter((it) => it.type !== "collection") ?? [];

  // Re-render the preview whenever the design or chosen item changes. A slow
  // render that finishes after a newer one started is ignored.
  const latestRender = React.useRef(0);
  const renderPreview = React.useCallback(async () => {
    const render = ++latestRender.current;
    if (!previewItem?.ratingKey) {
      if (noSample) setPreviewError(noSample.message);
      return;
    }
    setPreviewError(null);
    setPreviewLoading(true);
    try {
      const body = JSON.stringify({ style, bar, badges });
      const [res, layout] = await Promise.all([
        fetch(`/api/overlays/preview?ratingKey=${previewItem.ratingKey}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body,
          signal: AbortSignal.timeout(30_000),
        }),
        // Where each badge landed, for the draggable handles. Non-fatal.
        api<{ boxes: BadgeBox[] }>(`/api/overlays/preview-layout?ratingKey=${previewItem.ratingKey}`, {
          method: "POST",
          body,
        }).catch(() => ({ boxes: [] as BadgeBox[] })),
      ]);
      if (render !== latestRender.current) return;
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(body.error ?? `Preview failed (${res.status})`);
      }
      const blob = await res.blob();
      if (render !== latestRender.current) return;
      setPreviewSrc((old) => {
        if (old) URL.revokeObjectURL(old);
        return URL.createObjectURL(blob);
      });
      setBoxes(layout.boxes);
    } catch (e) {
      if (render !== latestRender.current) return;
      const timedOut = e instanceof DOMException && e.name === "TimeoutError";
      setPreviewError(
        timedOut ? "The preview took too long. The server may be busy." : (e as Error).message,
      );
    } finally {
      if (render === latestRender.current) setPreviewLoading(false);
    }
  }, [previewItem?.ratingKey, noSample, style, bar, badges]);

  React.useEffect(() => {
    const t = setTimeout(renderPreview, 400);
    return () => clearTimeout(t);
  }, [renderPreview]);

  const savePreset = useMutation({
    mutationFn: () =>
      editingId
        ? api<OverlayPreset>(`/api/overlays/presets/${editingId}`, {
            method: "PUT",
            body: JSON.stringify({ name, style, bar, badges }),
          })
        : api<OverlayPreset>("/api/overlays/presets", {
            method: "POST",
            body: JSON.stringify({ name, style, bar, badges }),
          }),
    onSuccess: (preset) => {
      setEditingId(preset.id);
      qc.invalidateQueries({ queryKey: ["overlay-presets"] });
    },
  });

  const deletePreset = useMutation({
    mutationFn: (id: number) => api(`/api/overlays/presets/${id}`, { method: "DELETE" }),
    onSuccess: (_, id) => {
      qc.invalidateQueries({ queryKey: ["overlay-presets"] });
      qc.invalidateQueries({ queryKey: ["overlay-status"] });
      if (id === editingId) setEditingId(null);
      setConfirmDelete(null);
    },
  });

  const stopUpdating = useMutation({
    mutationFn: (id: string) => api(`/api/overlays/auto/${id}`, { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["overlay-status"] }),
  });

  const applyOverlay = useMutation({
    mutationFn: async () => {
      // The server applies the saved preset, so save what's on screen first.
      const preset = await savePreset.mutateAsync();
      return api<{ jobId: string }>("/api/overlays/apply", {
        method: "POST",
        body: JSON.stringify({ presetId: preset.id, sectionId, keepUpdated }),
      });
    },
    onSuccess: (data) => {
      setApplyJobId(data.jobId);
      setConfirmApply(false);
      qc.invalidateQueries({ queryKey: ["overlay-status"] });
    },
  });

  const restore = useMutation({
    mutationFn: () => api<{ jobId: string }>("/api/overlays/restore", { method: "POST" }),
    onSuccess: (data) => {
      setApplyJobId(data.jobId);
      setConfirmRestore(false);
      qc.invalidateQueries({ queryKey: ["overlay-status"] });
    },
  });

  const updateBadge = (index: number, patch: Partial<BadgeSpec>) =>
    setBadges((prev) => prev.map((b, i) => (i === index ? { ...b, ...patch } : b)));

  const moveBadge = (from: number, to: number) =>
    setBadges((prev) => {
      const next = [...prev];
      next.splice(to, 0, ...next.splice(from, 1));
      return next;
    });
  /** The direction badges run in a marquee's bar. */
  const along = style !== "marquee" ? undefined : bar === "left" || bar === "right" ? "y" : "x";

  const nameOf = (id: string) => sections?.find((s) => s.id === id)?.title ?? "a removed library";
  const sectionName = sectionId ? nameOf(sectionId) : "this library";
  const presetName = (id: number) => presets?.find((p) => p.id === id)?.name ?? "a removed preset";
  const usedBy = (id: number) =>
    (status?.auto ?? []).filter((a) => a.presetId === id).map((a) => nameOf(a.sectionId));

  if (sectionsError && !sections) {
    return (
      <main>
        <Topbar title="Overlays" />
        <div className="p-4 md:p-8">
          <LoadError error={sectionsError} onRetry={loadSections} />
        </div>
      </main>
    );
  }
  return (
    <main>
      <Topbar
        title="Overlays"
        actions={
          <div className="flex items-center gap-2">
            {status && status.overlaidCount > 0 && (
              <Button size="sm" variant="outline" onClick={() => setConfirmRestore(true)}>
                <History className="h-4 w-4" /> Restore originals ({status.overlaidCount})
              </Button>
            )}
            <Button
              size="sm"
              loading={savePreset.isPending}
              disabled={badges.length === 0 || !name.trim()}
              onClick={() => savePreset.mutate()}
            >
              <Save className="h-4 w-4" /> {editingId ? "Save preset" : "Save as preset"}
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-6 p-4 md:p-8 lg:grid-cols-[minmax(0,1fr)_420px]">
        {/* Designer */}
        <div className="space-y-4">
          <Card>
            <CardHeader>
              <CardTitle>Badges</CardTitle>
              <CardDescription>
                Badges are drawn onto the poster. MetaMagic keeps each original first, so you can
                always put it back, and applying again never stacks badges on badges.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="preset-name">Preset name</Label>
                <Input
                  id="preset-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="max-w-sm"
                />
                {!confirmApply && <ErrorNote error={savePreset.error} />}
              </div>

              <div className="space-y-2" role="group" aria-label="Style">
                <p className="text-sm font-medium leading-none">Style</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5">
                  {STYLES.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setStyle(s.id)}
                      aria-pressed={style === s.id}
                      className={cn(
                        "flex flex-col overflow-hidden rounded-lg border text-left transition-colors",
                        style === s.id
                          ? "border-primary ring-1 ring-primary"
                          : "border-border/60 hover:border-foreground/30",
                      )}
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img src={`/overlay-styles/${s.id}.webp`} alt="" className="aspect-[16/9] w-full object-cover" />
                      <span className="block p-2.5">
                        <span className="block text-sm font-medium">{s.label}</span>
                        <span className="mt-0.5 block text-xs text-muted-foreground">{s.hint}</span>
                      </span>
                    </button>
                  ))}
                </div>
                {style === "marquee" && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-1" role="group" aria-label="Where the bar goes">
                    <span className="mr-1.5 text-sm">Where the bar goes</span>
                    {BAR_SIDES.map((s) => (
                      <Pill key={s.id} on={bar === s.id} onClick={() => setBar(s.id)}>
                        {s.label}
                      </Pill>
                    ))}
                  </div>
                )}
              </div>

              {style === "marquee" && badges.length > 1 && (
                <p className="text-xs text-muted-foreground">
                  The bar shows your badges in this order, {along === "y" ? "top to bottom" : "left to right"}.
                  Drag them here or in the preview.
                </p>
              )}
              <div className="space-y-3" data-rows>
                {badges.map((badge, i) => (
                  <div
                    key={i}
                    className={cn(
                      "space-y-3 rounded-lg border bg-secondary/20 p-3",
                      dragging === i ? "border-primary bg-secondary/60" : "border-border/60",
                    )}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <RowHandle
                          index={i}
                          label={typeName(badge.type)}
                          onMove={moveBadge}
                          onDragging={setDragging}
                        />
                        <Badge variant="secondary" className="shrink-0">
                          {typeName(badge.type)}
                        </Badge>
                        {badge.type === "rating" ? (
                          <NativeSelect
                            aria-label="Score"
                            className="h-8 min-w-0 text-xs"
                            value={badge.value ?? ""}
                            onChange={(e) => updateBadge(i, { value: e.target.value || undefined })}
                          >
                            {[{ id: "", label: "The score Plex shows" }, ...RATING_SOURCES]
                              .filter((s) => s.id === (badge.value ?? "") || freeScores(badges).includes(s.id))
                              .map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.label}
                                </option>
                              ))}
                          </NativeSelect>
                        ) : badge.type === "text" ? (
                          <Input
                            aria-label="Text"
                            value={badge.value ?? ""}
                            onChange={(e) => updateBadge(i, { value: e.target.value })}
                            className="h-8 w-full max-w-52 text-xs"
                          />
                        ) : badge.type === "new" ? (
                          <label className="flex items-center gap-2 text-xs text-muted-foreground">
                            for
                            <NumberInput
                              min={1}
                              max={365}
                              value={Number(badge.value) || 30}
                              onChange={(days) => updateBadge(i, { value: String(days) })}
                              className="h-8 w-16 text-xs"
                            />
                            days
                          </label>
                        ) : (
                          <span className="text-xs text-muted-foreground">
                            {BADGE_TYPES.find((t) => t.id === badge.type)?.hint}
                          </span>
                        )}
                      </div>
                      <button
                        onClick={() => setBadges((prev) => prev.filter((_, idx) => idx !== i))}
                        className="rounded-md p-1 text-muted-foreground hover:bg-secondary hover:text-foreground"
                        aria-label={`Remove the ${typeName(badge.type)} badge`}
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>

                    {style !== "marquee" && (
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1.5">
                          <Label htmlFor={`position-${i}`} className="text-xs">
                            Position
                          </Label>
                          <NativeSelect
                            id={`position-${i}`}
                            className="w-full"
                            value={badge.position}
                            onChange={(e) =>
                              // Picking a corner clears any dragged coords so it snaps back.
                              updateBadge(i, {
                                position: e.target.value as BadgePosition,
                                x: undefined,
                                y: undefined,
                              })
                            }
                          >
                            {POSITIONS.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.label}
                              </option>
                            ))}
                          </NativeSelect>
                        </div>
                        <div className="space-y-1.5">
                          <Label htmlFor={`size-${i}`} className="flex justify-between text-xs">
                            Size
                            <span className="font-normal tabular-nums text-muted-foreground">
                              {Math.round(badge.scale * 100)}%
                            </span>
                          </Label>
                          <input
                            id={`size-${i}`}
                            type="range"
                            min={0.5}
                            max={2}
                            step={0.05}
                            value={badge.scale}
                            onChange={(e) => updateBadge(i, { scale: Number(e.target.value) })}
                            className="h-9 w-full accent-[hsl(var(--primary))]"
                          />
                        </div>
                      </div>
                    )}

                    {badge.type === "streaming" && (
                      <p className="text-xs text-muted-foreground">
                        Each title gets the logo of the service it streams on in the US, from TMDb.
                        Titles on no subscription service get none. Needs a TMDb API key in Settings.
                      </p>
                    )}

                    {style === "classic" && badge.type !== "streaming" && (
                      <div className="space-y-1.5" role="group" aria-label="Color">
                        <p className="text-xs font-medium leading-none">Color</p>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {PRESET_COLORS.map((c) => (
                            <button
                              key={c}
                              onClick={() => updateBadge(i, { color: c })}
                              style={{ backgroundColor: c }}
                              className={cn(
                                "h-6 w-6 rounded-full border transition-transform",
                                badge.color.toLowerCase() === c
                                  ? "scale-110 border-primary ring-2 ring-primary"
                                  : "border-border",
                              )}
                              aria-label={`Color ${c}`}
                              aria-pressed={badge.color.toLowerCase() === c}
                            />
                          ))}
                          <ColorPicker
                            value={badge.color}
                            onChange={(color) => updateBadge(i, { color })}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {badges.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  No badges yet. Add the first one below.
                </p>
              )}

              <div className="flex flex-wrap gap-1.5">
                {BADGE_TYPES.filter((t) => canAdd(t.id, badges)).map((t) => (
                  <Button
                    key={t.id}
                    size="sm"
                    variant="outline"
                    onClick={() => setBadges((prev) => [...prev, newBadge(t.id, prev)])}
                  >
                    <Plus className="h-3.5 w-3.5" />{" "}
                    {t.id === "rating" && badges.some((b) => b.type === "rating") ? "Another rating" : t.label}
                  </Button>
                ))}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Apply</CardTitle>
              <CardDescription>
                Draws this design on every poster in the library that has at least one matching
                badge.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-end gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="overlay-section">Library</Label>
                <NativeSelect
                  id="overlay-section"
                  value={sectionId}
                  onChange={(e) => {
                    setSectionId(e.target.value);
                    setPickedItem(null);
                  }}
                >
                  {sections?.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title}
                    </option>
                  ))}
                </NativeSelect>
              </div>
              <Button
                disabled={badges.length === 0 || !name.trim() || !sectionId}
                onClick={() => {
                  savePreset.reset();
                  applyOverlay.reset();
                  setConfirmApply(true);
                }}
              >
                <Wand2 className="h-4 w-4" /> Apply to {sectionName}
              </Button>
              {status?.auto.map((a) => (
                <div
                  key={a.sectionId}
                  className="flex w-full items-center gap-3 rounded-lg border border-border/60 bg-secondary/20 px-3 py-2 text-sm"
                >
                  <span className="h-2 w-2 shrink-0 rounded-full bg-success" aria-hidden />
                  <span className="min-w-0 flex-1">
                    {nameOf(a.sectionId)} stays up to date with “{presetName(a.presetId)}”
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={`Stop keeping ${nameOf(a.sectionId)} up to date`}
                    loading={stopUpdating.isPending && stopUpdating.variables === a.sectionId}
                    onClick={() => stopUpdating.mutate(a.sectionId)}
                  >
                    Stop
                  </Button>
                </div>
              ))}
              <ErrorNote
                error={stopUpdating.error ?? statusError ?? presetsError}
                className="w-full"
              />
            </CardContent>
          </Card>

          {presets && presets.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Saved presets</CardTitle>
              </CardHeader>
              <CardContent className="space-y-1.5">
                {presets.map((p) => (
                  <div
                    key={p.id}
                    className={cn(
                      "flex items-center gap-3 rounded-md px-2 py-1.5 text-sm",
                      editingId === p.id && "bg-secondary/60",
                    )}
                  >
                    <Layers className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <span className="flex-1 truncate">{p.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {p.badges.length} badge{p.badges.length === 1 ? "" : "s"}
                    </span>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        savePreset.reset();
                        setEditingId(p.id);
                        setName(p.name);
                        setStyle(p.style);
                        setBar(p.bar);
                        setBadges(p.badges);
                      }}
                    >
                      Load
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={`Delete ${p.name}`}
                      onClick={() => {
                        deletePreset.reset();
                        setConfirmDelete(p);
                      }}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>

        {/* Live preview */}
        <div className="space-y-3">
          <Card className="sticky top-20">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center justify-between gap-2 text-base">
                Live preview
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!sectionId || previewLoading || shuffle.isPending}
                  onClick={() => shuffle.mutate()}
                  title="Preview on another title"
                  aria-label="Preview on another title"
                >
                  <RefreshCw
                    className={cn("h-3.5 w-3.5", (previewLoading || shuffle.isPending) && "animate-spin")}
                  />
                </Button>
              </CardTitle>
              <CardDescription>
                Previewing on{" "}
                <span className="text-foreground/80">{previewItem?.title ?? "…"}</span>
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {/* Pick which item to preview on */}
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  aria-label="Preview another title"
                  placeholder="Preview another title"
                  value={previewSearch}
                  onChange={(e) => setPreviewSearch(e.target.value)}
                  className="pl-9"
                />
                {debouncedSearch.length > 1 && searchResults && (
                  <div className="absolute z-20 mt-1 max-h-56 w-full space-y-0.5 overflow-y-auto rounded-md border border-border bg-popover p-1 shadow-lg">
                    {previewMatches.length === 0 ? (
                      <p className="px-2 py-1.5 text-sm text-muted-foreground">No matches.</p>
                    ) : (
                      previewMatches.map((it) => (
                        <button
                          key={it.ratingKey}
                          onClick={() => {
                            setPickedItem(it);
                            setPreviewSearch("");
                          }}
                          className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm hover:bg-secondary/60"
                        >
                          {it.thumb && (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img
                              src={imageUrl(it.thumb, 40, 60)}
                              alt=""
                              className="h-9 w-6 rounded object-cover"
                            />
                          )}
                          <span className="flex-1 truncate">
                            {it.title}
                            {it.year ? <span className="text-muted-foreground"> ({it.year})</span> : null}
                          </span>
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>

              {previewError ? (
                <div className="space-y-2">
                  <ErrorNote error={previewError} />
                  <Button size="sm" variant="outline" onClick={() => void renderPreview()}>
                    <RefreshCw className="h-3.5 w-3.5" /> Try again
                  </Button>
                </div>
              ) : previewSrc ? (
                <>
                  <div className="relative">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={previewSrc}
                      alt="Overlay preview"
                      className={cn(
                        "w-full rounded-lg border border-border/60 transition-opacity",
                        previewLoading && "opacity-50",
                      )}
                    />
                    <DraggableBadges
                      boxes={boxes}
                      along={along}
                      onMove={(box, x, y) => {
                        if (!along) {
                          setBadges((prev) =>
                            prev.map((b, i) => (i === box.index || i === box.joined ? { ...b, x, y } : b)),
                          );
                          return;
                        }
                        // It goes after every badge whose middle it was dropped past.
                        const middle = (b: BadgeBox) => (along === "x" ? b.x + b.w / 2 : b.y + b.h / 2);
                        const dropped = middle({ ...box, x, y });
                        moveBadge(box.index, boxes.filter((b) => b !== box && middle(b) < dropped).length);
                      }}
                    />
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {style !== "marquee" &&
                      "Drag a badge to put it exactly where you want it. Choosing a position snaps it back to the edge. "}
                    {style !== "classic" &&
                      style !== "marquee" &&
                      "Resolution and HDR share one badge while they have the same position. "}
                    A badge this title doesn’t have, like 4K, shows here as an
                    example. In your library only titles that have it get it.
                  </p>
                </>
              ) : (
                <Skeleton className="aspect-[2/3] w-full rounded-lg" />
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <ConfirmDialog
        open={confirmApply}
        onClose={() => setConfirmApply(false)}
        title={`Apply overlays to ${sectionName}?`}
        action="Apply overlays"
        destructive={false}
        loading={applyOverlay.isPending}
        error={applyOverlay.error}
        onConfirm={() => applyOverlay.mutate()}
      >
        <p>
          Every poster in {sectionName} that has a matching badge is replaced by a version with your
          badges. MetaMagic keeps each original, so Restore originals can undo this at any time.
        </p>
        <Check
          checked={keepUpdated}
          onChange={setKeepUpdated}
          className="w-full rounded-lg border border-border/60 bg-secondary/20 p-3"
        >
          <span>
            <span className="block text-foreground">Keep {sectionName} up to date</span>
            New titles get these badges within minutes of arriving, and a poster is redrawn when its
            badges change, like a better file or the end of NEW.
          </span>
        </Check>
      </ConfirmDialog>

      <ConfirmDialog
        open={confirmRestore}
        onClose={() => setConfirmRestore(false)}
        title="Restore original posters?"
        action="Restore all"
        loading={restore.isPending}
        error={restore.error}
        onConfirm={() => restore.mutate()}
      >
        <p>
          The {status?.overlaidCount === 1 ? "poster" : `${status?.overlaidCount ?? 0} posters`}{" "}
          with badges will be put back exactly as before, and the saved copies removed. Posters you
          changed since are left alone.
          {status?.auto.length ? " Libraries stop being kept up to date." : ""}
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        title={`Delete “${confirmDelete?.name ?? ""}”?`}
        action="Delete preset"
        loading={deletePreset.isPending}
        error={deletePreset.error}
        onConfirm={() => confirmDelete && deletePreset.mutate(confirmDelete.id)}
      >
        <p>
          Posters that already have these badges keep them.
          {confirmDelete && usedBy(confirmDelete.id).length > 0
            ? ` ${usedBy(confirmDelete.id).join(" and ")} will no longer be kept up to date.`
            : ""}
        </p>
      </ConfirmDialog>

      <JobDialog
        jobId={applyJobId}
        title="Updating posters"
        onClose={() => setApplyJobId(null)}
        onFinished={() => {
          qc.invalidateQueries({ queryKey: ["overlay-status"] });
          qc.invalidateQueries({ queryKey: ["items"] });
          void renderPreview();
        }}
      />
    </main>
  );
}
