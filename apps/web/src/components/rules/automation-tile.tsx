"use client";

import * as React from "react";
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { ErrorNote } from "@/components/ui/error-note";
import { Sheet } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";

const SearchText = React.createContext("");

/** Holds the groups. Only tiles that match the search are shown, and groups with one. */
export function AutomationBoard({ search, children }: { search: string; children: React.ReactNode }) {
  return (
    <SearchText value={search.trim().toLowerCase()}>
      <div className="group/board space-y-10">
        {children}
        <p className="hidden text-sm text-muted-foreground group-not-has-[[data-tile]]/board:block">
          Nothing matches “{search.trim()}”.
        </p>
      </div>
    </SearchText>
  );
}

export function AutomationGroup({
  title,
  about,
  children,
}: {
  title: string;
  about: string;
  children: React.ReactNode;
}) {
  return (
    <section className="grid grid-cols-1 gap-x-8 gap-y-4 not-has-[[data-tile]]:hidden lg:grid-cols-[220px_minmax(0,1fr)]">
      <div>
        <h2 className="text-lg font-medium">{title}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{about}</p>
      </div>
      <div className="grid grid-cols-1 content-start gap-3 md:grid-cols-2">{children}</div>
    </section>
  );
}

interface TileProps {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  /** One line that says what you get */
  short: string;
  /** What it's set to now, e.g. "A24, Pixar" */
  status: string;
  /** Whether it does something at the moment */
  on: boolean;
  /** How many of its parts failed last time. Said instead of the status. */
  failed?: number;
  /** What still has to be done before it does anything, shown instead of the status */
  todo?: string;
  /** More words the search finds it by */
  words?: string[];
  tag?: string;
  /** For the tile itself */
  className?: string;
  error?: Error | null;
}

/** One automation at a glance. Clicking it opens its panel, or the page it lives on. */
export function AutomationTile({
  icon: Icon,
  title,
  short,
  status,
  on,
  failed = 0,
  todo,
  words = [],
  tag,
  className,
  error,
  about,
  href,
  enabled,
  onToggle,
  open = false,
  onOpenChange,
  actions,
  children,
}: TileProps & {
  /** The whole explanation, at the top of the panel */
  about?: React.ReactNode;
  /** Goes to another page instead of opening a panel */
  href?: string;
  enabled?: boolean;
  /** Without it there is no switch */
  onToggle?: () => void;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Buttons at the top of the panel */
  actions?: React.ReactNode;
  children?: React.ReactNode;
}) {
  const search = React.useContext(SearchText);
  const found = [title, short, typeof about === "string" ? about : "", ...words].join(" ").toLowerCase().includes(search);
  const toggle = () => {
    onToggle?.();
    // Turned on with nothing picked yet: show where to pick.
    if (!enabled && todo) onOpenChange?.(true);
  };
  // The tile itself shows the focus.
  const cover = "text-left focus-visible:outline-none after:absolute after:inset-0 after:rounded-3xl";

  return (
    <>
      {found && (
        <Card
          data-tile
          className={cn(
            "relative flex items-start gap-4 p-5 transition-colors max-sm:p-4",
            "hover:border-foreground/25 has-[[data-cover]:focus-visible]:border-ring",
            className,
          )}
        >
          <span
            aria-hidden
            className={cn(
              "flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border transition-colors",
              on ? "border-primary/40 bg-primary/10 text-primary" : "border-border text-muted-foreground",
            )}
          >
            <Icon className="h-[18px] w-[18px]" />
          </span>
          <div className="min-w-0 flex-1">
            <h3 className="text-[15px] font-medium leading-snug">
              {href ? (
                <Link href={href} data-cover className={cover}>
                  {title}
                </Link>
              ) : (
                <button
                  type="button"
                  data-cover
                  aria-haspopup="dialog"
                  onClick={() => onOpenChange?.(true)}
                  className={cover}
                >
                  {title}
                </button>
              )}
            </h3>
            <p className="mt-1 text-sm text-muted-foreground">{short}</p>
            <p className="mt-2.5 flex items-center gap-2 text-xs">
              <span
                aria-hidden
                className={cn(
                  "h-1.5 w-1.5 shrink-0 rounded-full",
                  !on ? "bg-muted-foreground/40" : failed ? "bg-warning" : "bg-success",
                )}
              />
              <span className={cn("min-w-0 truncate", on ? "text-foreground/85" : "text-muted-foreground")}>
                {todo ?? (on && failed ? `${failed} failed last time, open to see why` : status)}
              </span>
              {tag && (
                <span className="shrink-0 rounded-full border border-primary/40 px-2 py-0.5 text-primary">{tag}</span>
              )}
            </p>
            {!open && <ErrorNote error={error} className="mt-2" />}
          </div>
          {onToggle ? (
            <Switch on={!!enabled} onChange={toggle} label={title} className="z-10" />
          ) : (
            <ChevronRight aria-hidden className="mt-1 h-4 w-4 shrink-0 text-muted-foreground" />
          )}
        </Card>
      )}

      {!href && (
        <Sheet open={open} onClose={() => onOpenChange?.(false)} label={title} className="max-w-xl">
          <div className="space-y-6 p-6 max-sm:p-4">
            <div className="pr-10">
              <h2 className="text-xl font-medium">{title}</h2>
              <p className="mt-2 text-sm text-muted-foreground">{about}</p>
            </div>
            {(onToggle || actions) && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border px-4 py-3">
                {onToggle && (
                  <div className="flex items-center gap-3 text-sm font-medium">
                    <Switch on={!!enabled} onChange={onToggle} label={title} />
                    {enabled ? "On" : "Off"}
                  </div>
                )}
                {actions}
              </div>
            )}
            <ErrorNote error={error} />
            {children}
          </div>
        </Sheet>
      )}
    </>
  );
}

/** "A24, Pixar and 3 more" */
export const listed = (names: string[], show = 2) =>
  names.length <= show + 1
    ? names.join(", ")
    : `${names.slice(0, show).join(", ")} and ${names.length - show} more`;
