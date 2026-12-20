"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight, Plug } from "lucide-react";
import type { DashboardData, LibrarySection, MediaItem, PagedResult } from "@metamagic/shared";
import { api } from "@/lib/api";
import { imageUrl } from "@/lib/utils";
import { useCountUp } from "@/lib/use-count-up";
import { Topbar } from "@/components/shell/topbar";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Skeleton } from "@/components/ui/skeleton";

const RECENT_DAYS = 30;

export default function DashboardPage() {
  const { data, isLoading } = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => api<DashboardData>("/api/dashboard"),
  });

  return (
    <main>
      <Topbar title="Dashboard" />
      <div className="mx-auto max-w-[1440px] p-4 md:p-8">
        {isLoading ? (
          <div className="grid gap-4 lg:grid-cols-3">
            <Skeleton className="h-[320px] rounded-2xl lg:col-span-2" />
            <Skeleton className="h-[320px] rounded-2xl" />
          </div>
        ) : !data?.connected ? (
          <EmptyState
            icon={Plug}
            title="Connect your Plex server"
            description="Add your server URL and token in Settings, and MetaMagic can start managing your posters and collections."
            action={
              <Link href="/settings">
                <Button className="mt-2">Open Settings</Button>
              </Link>
            }
          />
        ) : (
          <div className="grid gap-4 lg:grid-cols-3">
            <RecentlyAdded
              section={data.sections.find((s) => s.type === "movie") ?? data.sections[0]}
            />
            <ServerCard data={data} />
          </div>
        )}
      </div>
    </main>
  );
}

/** The dashboard's one bright element: what's new, shown as the posters themselves. */
function RecentlyAdded({ section }: { section?: LibrarySection }) {
  const base = section ? `/api/library/sections/${section.id}/items` : "";
  const { data: latest } = useQuery({
    queryKey: ["dashboard-latest", section?.id],
    enabled: !!section,
    queryFn: () => api<PagedResult<MediaItem>>(`${base}?limit=5&sort=addedAt:desc`),
  });
  const { data: recent } = useQuery({
    queryKey: ["dashboard-recent-count", section?.id],
    enabled: !!section,
    queryFn: () =>
      api<PagedResult<MediaItem>>(`${base}?limit=1&addedWithinDays=${RECENT_DAYS}`),
  });

  const posters = (latest?.items ?? []).filter((i) => i.thumb);
  const count = useCountUp(recent?.totalSize);

  return (
    <Card className="overflow-hidden lg:col-span-2">
      <div className="grid h-full gap-8 p-6 md:grid-cols-[minmax(0,1fr)_auto] md:p-8">
        <div className="flex min-w-0 flex-col justify-between gap-8">
          <div className="stagger">
            <p className="text-sm text-muted-foreground">
              Added in the last {RECENT_DAYS} days
            </p>
            <p className="mt-4 text-[88px] font-normal leading-[0.9] tracking-[-0.04em] tabular-nums md:text-[112px]">
              {count ?? "–"}
            </p>
            <p className="mt-4 font-mono text-xs text-muted-foreground">
              {section ? `${section.title} · ${section.count ?? 0} total` : "No movie library"}
            </p>
          </div>
          <div className="animate-rise-in flex flex-wrap gap-2 [animation-delay:200ms]">
            {section && (
              <Link href={`/library?section=${section.id}&new=1`}>
                <Button>
                  Review new titles <ArrowRight className="h-4 w-4" />
                </Button>
              </Link>
            )}
            <Link href="/collections">
              <Button variant="secondary">Scan for collections</Button>
            </Link>
          </div>
        </div>

        {posters.length > 0 && (
          <div className="flex flex-col items-center justify-end gap-4">
            <PosterFan items={posters} />
            <p className="max-w-[300px] truncate text-center font-mono text-xs text-muted-foreground">
              Latest: {posters[0].title}
              {posters[0].year ? ` (${posters[0].year})` : ""}
            </p>
          </div>
        )}
      </div>
    </Card>
  );
}

// Latest poster in the middle and in front; older ones alternate out to each side.
const FAN_SLOTS = [0, -1, 1, -2, 2];

function PosterFan({ items }: { items: MediaItem[] }) {
  return (
    <div className="relative h-[180px] w-full max-w-[340px] [--spread:34px] md:h-[230px] md:w-[340px] md:[--spread:52px]">
      {items.map((it, i) => {
        const off = FAN_SLOTS[i] ?? 0;
        const to = `translateX(calc(-50% + ${off} * var(--spread))) rotate(${off * 6}deg) translateY(${Math.abs(off) * 6}px)`;
        return (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={it.ratingKey}
            src={imageUrl(it.thumb, 240, 360)}
            alt={it.title}
            className="animate-fan-out absolute bottom-2 left-1/2 aspect-[2/3] w-[92px] origin-bottom rounded-lg border border-white/10 object-cover shadow-[0_18px_36px_-14px_rgba(0,0,0,0.75)] md:w-[120px]"
            style={{
              ["--to" as string]: to,
              transform: to,
              zIndex: 10 - Math.abs(off),
              // Front card lands first, the rest deal out behind it.
              animationDelay: `${150 + i * 70}ms`,
            }}
          />
        );
      })}
    </div>
  );
}

function ServerCard({ data }: { data: DashboardData }) {
  const max = Math.max(1, ...data.sections.map((s) => s.count ?? 0));
  return (
    <Card className="flex flex-col p-6 md:p-8">
      <div className="flex items-center gap-2">
        <span className="h-2 w-2 rounded-full bg-success" aria-hidden />
        <p className="truncate font-medium">{data.server?.name ?? "Plex"}</p>
      </div>
      {data.server?.version && (
        <p className="mt-1 font-mono text-xs text-muted-foreground">
          Plex {data.server.version.split("-")[0]}
        </p>
      )}

      <ul className="mt-8 space-y-4">
        {data.sections.map((s) => (
          <li key={s.id}>
            <Link href={`/library?section=${s.id}`} className="group block">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="truncate transition-colors group-hover:text-foreground">
                  {s.title}
                </span>
                <span className="font-mono text-xs tabular-nums text-muted-foreground">
                  <CountUp value={s.count ?? 0} />
                </span>
              </div>
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-secondary">
                <div
                  className="animate-grow-x h-full rounded-full bg-foreground/35 transition-colors group-hover:bg-foreground/60"
                  style={{ width: `${((s.count ?? 0) / max) * 100}%` }}
                />
              </div>
            </Link>
          </li>
        ))}
      </ul>

      <div className="min-h-8 flex-1" />
      <Link
        href="/collections"
        className="flex items-baseline justify-between gap-3 border-t border-border pt-4 text-sm"
      >
        <span>Collections</span>
        <span className="font-mono text-xs tabular-nums text-muted-foreground">
          <CountUp value={data.collectionCount} />
        </span>
      </Link>
    </Card>
  );
}

function CountUp({ value }: { value: number }) {
  return <>{(useCountUp(value) ?? 0).toLocaleString()}</>;
}
