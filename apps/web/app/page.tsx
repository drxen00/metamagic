"use client";

import Link from "next/link";
import * as React from "react";
import { useQuery } from "@tanstack/react-query";
import { ArrowUpRight, Plug } from "lucide-react";
import type { DashboardData, LibrarySection, MediaItem, PagedResult } from "@metamagic/shared";
import { api } from "@/lib/api";
import { SERVER_NAMES, useServer } from "@/lib/use-server";
import { cn, imageUrl } from "@/lib/utils";
import { useCountUp } from "@/lib/use-count-up";
import { buttonClass } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { LoadError } from "@/components/ui/error-note";
import { Skeleton } from "@/components/ui/skeleton";

const RECENT_DAYS = 30;

export default function DashboardPage() {
  const { data, error, refetch } = useQuery({
    queryKey: ["dashboard"],
    queryFn: () => api<DashboardData>("/api/dashboard"),
  });

  return (
    <main>
      <h1 className="sr-only">Dashboard</h1>
      <div className="p-4 md:p-8">
        {error && !data ? (
          <LoadError error={error} onRetry={refetch} />
        ) : !data ? (
          <Skeleton className="h-[640px] rounded-[28px]" />
        ) : !data.connected ? (
          <EmptyState
            icon={Plug}
            title="Connect your Plex or Jellyfin server"
            description="Add its address in Settings, and MetaMagic can start managing your posters and collections."
            action={
              <Link href="/settings" className={buttonClass({ className: "mt-2" })}>
                Open Settings
              </Link>
            }
          />
        ) : (
          <Overview data={data} />
        )}
      </div>
    </main>
  );
}

function Overview({ data }: { data: DashboardData }) {
  const movies = data.sections.find((s) => s.type === "movie") ?? data.sections[0];
  const titles = data.sections.reduce((n, s) => n + (s.count ?? 0), 0);

  return (
    <div className="overflow-hidden rounded-[28px] border border-border">
      <section className="relative grid grid-cols-1 gap-3 bg-card p-3 sm:grid-cols-2 md:p-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.45fr)_minmax(0,1fr)] lg:grid-rows-2">
        <Gauge data={data} titles={titles} section={movies} />
        <NewCard section={movies} />
        <LibraryCard data={data} titles={titles} />
        <CollectionsCard data={data} />
        <AutomationsCard data={data} />
      </section>
      <GrowthChart weeks={data.addedByWeek} />
    </div>
  );
}

// ---------- Gauge ----------

const SWEEP = 120; // degrees each side of straight up
const TICKS = 61;

/** The one bright element: how much of the library has artwork chosen through MetaMagic. */
function Gauge({ data, titles, section }: { data: DashboardData; titles: number; section?: LibrarySection }) {
  const latest = useLatest(section);
  const curated = data.curatedCount ?? 0;
  const pct = titles ? Math.min(100, Math.round((curated / titles) * 100)) : 0;
  const shown = useCountUp(pct, 1300);
  const added = (data.addedByWeek ?? []).reduce((a, b) => a + b, 0);
  const angle = -SWEEP + (pct / 100) * SWEEP * 2;

  return (
    <div className="relative isolate flex flex-col items-center px-4 pb-6 pt-8 sm:col-span-2 lg:col-span-1 lg:col-start-2 lg:row-span-2 lg:row-start-1">
      <div
        aria-hidden
        className="signal-glow animate-signal-on absolute left-1/2 top-[38%] -z-10 aspect-square w-[min(560px,120%)] -translate-x-1/2 -translate-y-1/2 rounded-full"
      />
      <div className="stagger text-center">
        <h2 className="text-[28px] font-medium leading-tight tracking-[-0.02em] md:text-[42px]">
          <PosterWord posters={latest}>Artwork</PosterWord> curated.
        </h2>
        <p className="mt-1 text-xs text-muted-foreground">
          {data.server?.name ?? "Your server"} · {titles.toLocaleString()} titles ·{" "}
          <span className="text-foreground">live</span>
        </p>
      </div>

      <div className="relative mt-4 w-full max-w-[340px]">
        <svg viewBox="0 0 320 230" className="w-full" aria-hidden>
          {Array.from({ length: TICKS }, (_, i) => {
            const t = i / (TICKS - 1);
            const a = ((-SWEEP + t * SWEEP * 2) * Math.PI) / 180;
            const major = i % 6 === 0;
            const r1 = major ? 124 : 128;
            const r2 = 142;
            const on = t * 100 <= pct;
            return (
              <line
                key={i}
                x1={160 + r1 * Math.sin(a)}
                y1={160 - r1 * Math.cos(a)}
                x2={160 + r2 * Math.sin(a)}
                y2={160 - r2 * Math.cos(a)}
                strokeWidth={major ? 1.6 : 1.1}
                strokeLinecap="round"
                className={cn(
                  "animate-fade-in",
                  on ? "stroke-foreground/80" : "stroke-foreground/15",
                )}
                style={{ animationDelay: `${200 + i * 12}ms` }}
              />
            );
          })}
          {[0, 20, 40, 60, 80, 100].map((v) => {
            const a = ((-SWEEP + (v / 100) * SWEEP * 2) * Math.PI) / 180;
            return (
              <text
                key={v}
                x={160 + 108 * Math.sin(a)}
                y={160 - 108 * Math.cos(a) + 3}
                textAnchor="middle"
                className="fill-muted-foreground font-mono text-[9px]"
              >
                {v}
              </text>
            );
          })}
          <g
            className="animate-sweep"
            style={
              {
                transformOrigin: "160px 160px",
                transform: `rotate(${angle}deg)`,
                "--from": `${-SWEEP}deg`,
              } as React.CSSProperties
            }
          >
            <line x1="160" y1="46" x2="160" y2="8" strokeWidth="2" strokeLinecap="round" className="stroke-foreground" />
            <circle cx="160" cy="8" r="4.5" className="fill-primary" />
          </g>
        </svg>
        <div className="absolute inset-x-0 top-[38%] text-center">
          <p className="text-xs text-muted-foreground">of titles</p>
          <p className="text-[64px] font-medium leading-none tracking-[-0.05em] tabular-nums md:text-[76px]">
            {shown ?? 0}
            <span className="text-[0.4em] tracking-normal text-muted-foreground">%</span>
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            <span className="text-foreground">{curated.toLocaleString()}</span> posters set by MetaMagic
          </p>
        </div>
      </div>

      <dl className="animate-rise-in mt-2 grid w-full max-w-[420px] grid-cols-3 divide-x divide-border text-center [animation-delay:400ms]">
        <Stat label="Titles" value={titles.toLocaleString()} />
        <Stat label="Past year" value={data.addedByWeek ? added.toLocaleString() : "–"} />
        <Stat label={SERVER_NAMES[data.server?.kind ?? "plex"]} value={data.server?.version?.split("-")[0] ?? "–"} />
      </dl>
    </div>
  );
}

/** The newest titles with a poster. */
function useLatest(section?: LibrarySection): MediaItem[] {
  const { data } = useQuery({
    queryKey: ["dashboard-latest", section?.id],
    enabled: !!section,
    queryFn: () => api<PagedResult<MediaItem>>(`/api/library/sections/${section!.id}/items?limit=6&sort=addedAt:desc`),
  });
  return (data?.items ?? []).filter((i) => i.thumb);
}

/** A word filled with posters, each fading into the next. Plain text until there are any. */
function PosterWord({ posters, children }: { posters: MediaItem[]; children: string }) {
  const shown = posters.slice(0, 5);
  const n = shown.length;
  if (!n) return <span className="font-bold">{children}</span>;
  // The word is stacked once per poster. Each copy starts further right and covers the rest of the one below.
  const copy = (i: number): React.CSSProperties => ({
    backgroundImage: `url("${imageUrl(shown[i].thumb, 120, 180)}")`,
    backgroundSize: `${150 / n}% auto`,
    backgroundPosition: `${(100 * i) / (n - 1.5)}% 30%`,
    maskImage: i ? `linear-gradient(to right, transparent ${(100 * i) / n}%, black ${(100 * (i + 0.5)) / n}%)` : undefined,
  });
  return (
    <span className="poster-text relative inline-block font-bold">
      <span style={copy(0)}>{children}</span>
      {shown.slice(1).map((p, i) => (
        <span key={p.ratingKey} aria-hidden className="absolute inset-0 select-none" style={copy(i + 1)}>
          {children}
        </span>
      ))}
      <span aria-hidden className="poster-text-floor absolute inset-0 select-none">
        {children}
      </span>
    </span>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="px-2">
      <dt className="text-[11px] text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 truncate text-base font-medium tabular-nums">{value}</dd>
    </div>
  );
}

// ---------- Cards ----------

function StatCard({
  href,
  label,
  value,
  of,
  viz,
  footLeft,
  footRight,
  featured,
  className,
  delay = 0,
}: {
  href: string;
  label: string;
  value?: number;
  of?: number;
  viz: React.ReactNode;
  footLeft: React.ReactNode;
  footRight?: React.ReactNode;
  featured?: boolean;
  className?: string;
  delay?: number;
}) {
  const shown = useCountUp(value);
  return (
    <Link
      href={href}
      className={cn(
        "animate-rise-in group relative flex min-h-[208px] flex-col overflow-hidden rounded-3xl border p-5",
        "transition-[transform,border-color,box-shadow] duration-500 ease-[var(--spring)] hover:-translate-y-0.5 active:scale-[0.99] active:duration-75",
        featured
          ? "ember-fill border-transparent text-white"
          : "border-border bg-background/60 hover:border-foreground/20",
        className,
      )}
      style={{ animationDelay: `${delay}ms` }}
    >
      <div className="flex items-start justify-between gap-3">
        <p className={cn("text-sm", featured ? "text-white/85" : "text-muted-foreground")}>{label}</p>
        <span
          className={cn(
            "flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-transform duration-500 ease-[var(--spring)] group-hover:rotate-45",
            featured ? "bg-white text-black" : "bg-foreground text-background",
          )}
        >
          <ArrowUpRight className="h-4 w-4" />
        </span>
      </div>
      <p className="mt-1 text-[44px] font-medium leading-none tracking-[-0.045em] tabular-nums">
        {shown === undefined ? "–" : shown.toLocaleString()}
        {of !== undefined && (
          <span className={cn("ml-0.5 text-base tracking-normal", featured ? "text-white/70" : "text-muted-foreground")}>
            /{of.toLocaleString()}
          </span>
        )}
      </p>
      <div className="mt-auto pt-5">{viz}</div>
      <div
        className={cn(
          "mt-3 flex items-baseline justify-between gap-3 text-[11px]",
          featured ? "text-white/75" : "text-muted-foreground",
        )}
      >
        <span className="truncate">{footLeft}</span>
        {footRight && <span className="shrink-0 truncate">{footRight}</span>}
      </div>
    </Link>
  );
}

function NewCard({ section }: { section?: LibrarySection }) {
  const base = section ? `/api/library/sections/${section.id}/items` : "";
  const { data: recent } = useQuery({
    queryKey: ["dashboard-recent-count", section?.id],
    enabled: !!section,
    queryFn: () => api<PagedResult<MediaItem>>(`${base}?limit=1&addedWithinDays=${RECENT_DAYS}`),
  });
  const posters = useLatest(section);

  return (
    <StatCard
      featured
      href={section ? `/library?section=${section.id}&new=1` : "/library"}
      label={`New in the last ${RECENT_DAYS} days`}
      value={recent?.totalSize}
      of={section?.count}
      className="lg:col-start-1 lg:row-start-1"
      viz={
        <div className="flex h-[60px] items-end">
          {posters.map((it, i) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              key={it.ratingKey}
              src={imageUrl(it.thumb, 120, 180)}
              alt={it.title}
              className="animate-rise-in -ml-2 aspect-[2/3] h-full rounded-md object-cover shadow-[0_8px_16px_-6px_rgba(0,0,0,0.6)] ring-1 ring-black/25 first:ml-0"
              style={{ animationDelay: `${250 + i * 60}ms`, zIndex: 10 - i }}
            />
          ))}
        </div>
      }
      footLeft={section?.title ?? "No movie library"}
      footRight={posters[0] ? `Latest: ${posters[0].title}` : undefined}
    />
  );
}

function LibraryCard({ data, titles }: { data: DashboardData; titles: number }) {
  const weeks = (data.addedByWeek ?? []).slice(-26);
  const max = Math.max(1, ...weeks);
  return (
    <StatCard
      href="/library"
      label="Library"
      value={titles}
      delay={80}
      className="lg:col-start-1 lg:row-start-2"
      viz={
        <div className="flex h-10 items-end gap-[3px]" aria-label="Titles added per week, last 26 weeks">
          {weeks.map((v, i) => {
            const last = i === weeks.length - 1;
            return (
              <span
                key={i}
                className={cn(
                  "animate-grow-y relative w-full rounded-full",
                  last ? "bg-primary" : "bg-foreground/45",
                )}
                style={{ height: `${12 + (v / max) * 88}%`, animationDelay: `${300 + i * 18}ms` }}
              />
            );
          })}
        </div>
      }
      footLeft={`${data.sections.length} ${data.sections.length === 1 ? "library" : "libraries"}`}
      footRight="Added per week"
    />
  );
}

const WAFFLE = 48;

function CollectionsCard({ data }: { data: DashboardData }) {
  const n = data.collectionCount;
  const { collections } = useServer();
  return (
    <StatCard
      href="/collections"
      label="Collections"
      value={n}
      delay={120}
      className="lg:col-start-3 lg:row-start-1"
      viz={
        <div className="grid grid-cols-[repeat(16,minmax(0,1fr))] gap-[5px]" aria-hidden>
          {Array.from({ length: WAFFLE }, (_, i) => (
            <span
              key={i}
              className={cn(
                "animate-fade-in aspect-square rounded-full",
                i < n ? "bg-steel" : "bg-foreground/10",
              )}
              style={{ animationDelay: `${300 + i * 10}ms` }}
            />
          ))}
        </div>
      }
      footLeft={n > WAFFLE ? `Each dot is one, ${WAFFLE} shown` : "Each dot is one collection"}
      footRight={collections ? "Scan for more" : "In Jellyfin"}
    />
  );
}

const RUN_COLOR: Record<string, string> = {
  applied: "bg-steel",
  pending: "bg-primary",
  error: "bg-warning",
  "no-changes": "bg-foreground/30",
  dismissed: "bg-foreground/15",
};

function AutomationsCard({ data }: { data: DashboardData }) {
  const runs = [...(data.recentRuns ?? [])].reverse();
  const errors = runs.filter((r) => r.status === "error").length;
  const last = data.recentRuns?.[0];
  return (
    <StatCard
      href="/rules"
      label="Automations on"
      value={data.rules?.enabled}
      of={data.rules?.total}
      delay={160}
      className="lg:col-start-3 lg:row-start-2"
      viz={
        <div className="flex h-10 items-center gap-[3px]" aria-label="Most recent automation runs">
          {Array.from({ length: 24 }, (_, i) => {
            const run = runs[i - (24 - runs.length)];
            return (
              <span
                key={i}
                title={run?.status}
                className={cn(
                  "animate-grow-y h-full w-full rounded-full",
                  run ? RUN_COLOR[run.status] : "bg-foreground/[0.06]",
                )}
                style={{ animationDelay: `${300 + i * 18}ms` }}
              />
            );
          })}
        </div>
      }
      footLeft={last ? `Last run ${relativeTime(last.startedAt)}` : "No runs yet"}
      footRight={
        errors ? (
          <span className="text-warning">
            {errors} failed
          </span>
        ) : (
          "No failures"
        )
      }
    />
  );
}

function relativeTime(ts: number): string {
  const mins = Math.round((Date.now() - ts) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

// ---------- Growth chart ----------

const RANGES = [
  { label: "3 months", weeks: 13 },
  { label: "6 months", weeks: 26 },
  { label: "1 year", weeks: 52 },
];

/** Black band under the panel: titles added each week. */
function GrowthChart({ weeks: all }: { weeks?: number[] }) {
  const [range, setRange] = React.useState(52);
  const weeks = (all ?? []).slice(-range);
  const max = Math.max(1, ...weeks);
  const peak = weeks.indexOf(Math.max(...weeks));
  const now = Date.now();
  const dateOf = (i: number) => new Date(now - (weeks.length - 1 - i) * 7 * 86400_000);

  return (
    <section className="bg-black px-4 pb-4 pt-6 text-white md:px-8 md:pt-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1">
          <h2 className="text-[22px] font-medium tracking-[-0.02em]">Library growth</h2>
          <span className="flex items-center gap-1.5 text-[11px] text-white/55">
            <span className="h-1.5 w-1.5 rounded-full bg-white/80" /> Titles added per week
          </span>
          <span className="flex items-center gap-1.5 text-[11px] text-white/55">
            <span className="h-1.5 w-1.5 rounded-full bg-primary" /> This week
          </span>
        </div>
        <div className="flex gap-1.5" role="group" aria-label="Range">
          {RANGES.map((r) => (
            <button
              key={r.weeks}
              onClick={() => setRange(r.weeks)}
              aria-pressed={range === r.weeks}
              className={cn(
                "h-8 rounded-full border px-3.5 text-xs transition-[border-color,color,transform] duration-300 ease-[var(--spring)] active:scale-[0.96] active:duration-75",
                range === r.weeks
                  ? "border-white/80 text-white"
                  : "border-white/10 text-white/50 hover:border-white/30 hover:text-white/80",
              )}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      {!all ? (
        <p className="py-16 text-center text-sm text-white/50">
          Couldn&apos;t read the library history from your server.
        </p>
      ) : (
        <>
          <div key={range} className="relative mt-8 flex h-[168px] items-stretch gap-[2px]">
            {weeks.map((v, i) => {
              const last = i === weeks.length - 1;
              const y = 6 + (v / max) * 80;
              return (
                <div key={i} className="relative flex-1" title={`${v} added, week of ${dateOf(i).toLocaleDateString()}`}>
                  <span className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-white/[0.05]" />
                  <span
                    className="animate-grow-y absolute bottom-0 left-1/2 w-px -translate-x-1/2 bg-white/35"
                    style={{ height: `${y}%`, animationDelay: `${i * (600 / weeks.length)}ms` }}
                  />
                  <span
                    className={cn(
                      "animate-fade-in absolute left-1/2 -translate-x-1/2 translate-y-1/2 rounded-full",
                      last
                        ? "h-2.5 w-2.5 bg-primary shadow-[0_0_0_4px_hsl(var(--primary)/0.2)]"
                        : "h-[5px] w-[5px] bg-white/85 md:h-1.5 md:w-1.5",
                    )}
                    style={{ bottom: `${y}%`, animationDelay: `${150 + i * (600 / weeks.length)}ms` }}
                  />
                  {(last || (i === peak && v > 0 && peak !== weeks.length - 1)) && (
                    <span
                      className={cn(
                        "animate-rise-in absolute z-10 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-medium tabular-nums",
                        last ? "right-0 bg-primary text-primary-foreground" : "left-1/2 -translate-x-1/2 bg-white/90 text-black",
                      )}
                      style={{ bottom: `calc(${y}% + 12px)`, animationDelay: "700ms" }}
                    >
                      {last ? `${v} this week` : `${v} peak`}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          <div className="mt-3 flex gap-[2px] font-mono text-[10px] text-white/40">
            {weeks.map((_, i) => {
              const d = dateOf(i);
              const show = i > 0 && d.getMonth() !== dateOf(i - 1).getMonth();
              return (
                <span key={i} className="relative flex-1">
                  {show && (
                    <span className="absolute left-0 whitespace-nowrap">
                      {d.toLocaleDateString(undefined, { month: "short" })}
                    </span>
                  )}
                </span>
              );
            })}
          </div>
          <div className="h-3" />
        </>
      )}
    </section>
  );
}
