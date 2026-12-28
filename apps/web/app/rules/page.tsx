"use client";

import * as React from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { History, Layers, Pause, Search } from "lucide-react";
import type { AutomationSettings, LibrarySection, OverlayStatus } from "@metamagic/shared";
import { api } from "@/lib/api";
import { useServer } from "@/lib/use-server";
import { Topbar } from "@/components/shell/topbar";
import { Button, buttonClass } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { ErrorNote, LoadError } from "@/components/ui/error-note";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AutomationBoard,
  AutomationGroup,
  AutomationTile,
  listed,
} from "@/components/rules/automation-tile";
import { ListsTile } from "@/components/rules/lists-tile";
import { MediuxSyncPanel } from "@/components/rules/mediux-sync-panel";
import {
  ActorCard,
  AutoAddCard,
  ChartsCard,
  FranchiseCard,
  SeasonalCard,
  StudioCard,
  usePresets,
} from "@/components/rules/preset-automations-panel";

export default function AutomationsPage() {
  const [search, setSearch] = React.useState("");
  const { paused, change } = usePause();
  const { collections, name } = useServer();
  const { data: presets, error, refetch } = usePresets();
  const lastRunAt = presets?.lastRunAt;
  const anyPreset =
    !!presets &&
    [presets.franchise, presets.autoAdd, presets.studio, presets.actor, presets.charts, presets.seasonal].some(
      (p) => p.enabled,
    );
  const waiting = (tiles: number) =>
    error ? (
      <LoadError error={error} onRetry={refetch} />
    ) : (
      Array.from({ length: tiles }, (_, i) => <Skeleton key={i} data-tile className="h-32 rounded-3xl" />)
    );

  return (
    <main>
      <Topbar
        title="Automations"
        actions={
          <>
            <Link href="/activity" className={buttonClass({ variant: "ghost", size: "sm" })}>
              <History className="h-4 w-4" /> What they changed
            </Link>
            {paused === false && (
              <Button size="sm" variant="outline" loading={change.isPending} onClick={() => change.mutate(true)}>
                <Pause className="h-4 w-4" /> Pause all
              </Button>
            )}
          </>
        }
      />
      <div className="space-y-8 p-4 md:p-8">
        {paused && (
          <Card className="border-warning/40">
            <CardContent className="flex flex-wrap items-center gap-3 p-4 text-sm max-sm:p-4">
              <Pause className="h-4 w-4 shrink-0 text-warning" />
              <span className="min-w-0 flex-1 basis-52">
                Automations on {name} are paused, so nothing runs there by itself. Your switches stay as they are.
              </span>
              <Button size="sm" loading={change.isPending} onClick={() => change.mutate(false)}>
                Resume
              </Button>
            </CardContent>
          </Card>
        )}
        <ErrorNote error={change.error} />
        <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-4">
          <p className="max-w-xl text-sm text-muted-foreground">
            Switch on what you want done for you. Click one for its settings.
          </p>
          <div className="relative w-full sm:w-72">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              type="search"
              aria-label="Find an automation"
              placeholder="Find an automation, studio, list…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
          </div>
        </div>

        <AutomationBoard search={search}>
          <AutomationGroup title="Artwork" about="Keeps posters looking right as your library grows.">
            <MediuxSyncPanel />
            <OverlaysTile />
          </AutomationGroup>

          {collections && (
            <>
              <AutomationGroup title="From your library" about="Collections made from what you already own.">
                {presets ? (
                  <>
                    <FranchiseCard value={presets.franchise} lastRunAt={lastRunAt} isFirst={!anyPreset} />
                    <AutoAddCard value={presets.autoAdd} lastRunAt={lastRunAt} />
                    <StudioCard value={presets.studio} lastRunAt={lastRunAt} />
                    <ActorCard value={presets.actor} lastRunAt={lastRunAt} />
                  </>
                ) : (
                  waiting(4)
                )}
              </AutomationGroup>

              <AutomationGroup
                title="Charts, seasons and lists"
                about="Collections that change by themselves, limited to what you own."
              >
                {presets ? (
                  <>
                    <ChartsCard value={presets.charts} lastRunAt={lastRunAt} />
                    <SeasonalCard value={presets.seasonal} lastRunAt={lastRunAt} />
                  </>
                ) : (
                  !error && waiting(2)
                )}
                <ListsTile />
              </AutomationGroup>
            </>
          )}
        </AutomationBoard>
        {!collections && (
          <p className="text-sm text-muted-foreground">
            The automations that make collections only work with Plex for now.
          </p>
        )}
      </div>
    </main>
  );
}

/** Pauses or resumes everything on this page at once. */
function usePause() {
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ["automations"],
    queryFn: () => api<AutomationSettings>("/api/settings/automations"),
  });
  const change = useMutation({
    mutationFn: (paused: boolean) =>
      api("/api/settings/automations", { method: "PUT", body: JSON.stringify({ paused }) }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["automations"] }),
  });
  return { paused: data?.paused, change };
}

/** Overlays are set up on their own page. This says which libraries stay up to date, and leads there. */
function OverlaysTile() {
  const { data: status, error } = useQuery({
    queryKey: ["overlay-status"],
    queryFn: () => api<OverlayStatus>("/api/overlays/status"),
  });
  const { data: sections } = useQuery({
    queryKey: ["sections"],
    queryFn: () => api<LibrarySection[]>("/api/library/sections"),
  });
  const kept = status?.auto ?? [];
  const names = kept.map((a) => sections?.find((s) => s.id === a.sectionId)?.title ?? "a library");
  return (
    <AutomationTile
      icon={Layers}
      title="Badges on new titles"
      short="New arrivals get your overlay badges, like 4K or IMDb"
      status={`For ${listed(names)}`}
      todo={kept.length ? undefined : "Apply an overlay to start"}
      on={kept.length > 0}
      words={["overlays", "rating", "resolution", "HDR"]}
      href="/overlays"
      error={error}
    />
  );
}
