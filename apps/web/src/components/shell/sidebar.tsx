"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  Activity,
  Layers,
  LayoutDashboard,
  Library,
  LogOut,
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  SquareStack,
  Wand2,
  X,
} from "lucide-react";
import * as React from "react";
import type { ConnectionStatus } from "@metamagic/shared";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { GoldDollar } from "./gold-dollar";
import { useIsDesktop, useMobileNav } from "./mobile-nav";

const NAV = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/library", label: "Library", icon: Library },
  { href: "/collections", label: "Collections", icon: SquareStack },
  { href: "/rules", label: "Automations", icon: Wand2 },
  { href: "/overlays", label: "Overlays", icon: Layers },
  { href: "/activity", label: "Activity", icon: Activity },
  { href: "/discord", label: "Discord", icon: MessageSquare },
  { href: "/settings", label: "Settings", icon: Settings },
];

export const DONATE_URL = "https://buymeacoffee.com/drxen00";

/**
 * Docked on tablets and up (collapsible to icons); on phones a slide-in drawer
 * opened from the menu button in the top bar.
 */
export function Sidebar() {
  const pathname = usePathname();
  const onLogin = pathname === "/login";
  const [collapsedPref, setCollapsedPref] = React.useState(false);
  const desktop = useIsDesktop();
  const { open, setOpen } = useMobileNav();
  // The icon-only layout only makes sense docked; the phone drawer is always full.
  const collapsed = collapsedPref && desktop;

  // The active highlight only slides once the first position is painted,
  // so a page load doesn't show it travelling from the top.
  const [slide, setSlide] = React.useState(false);
  React.useEffect(() => {
    setCollapsedPref(document.documentElement.dataset.sidebar === "collapsed");
    const id = requestAnimationFrame(() => setSlide(true));
    return () => cancelAnimationFrame(id);
  }, []);
  const activeIndex = NAV.findIndex(({ href }) =>
    href === "/" ? pathname === "/" : pathname.startsWith(href),
  );

  // Close the drawer after navigating, and if the screen grows past phone size.
  React.useEffect(() => setOpen(false), [pathname, setOpen]);
  React.useEffect(() => {
    if (desktop) setOpen(false);
  }, [desktop, setOpen]);

  // While the drawer is open: Escape closes it and the page behind doesn't scroll.
  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [open, setOpen]);

  const toggle = () => {
    const next = !collapsedPref;
    setCollapsedPref(next);
    if (next) {
      document.documentElement.dataset.sidebar = "collapsed";
      localStorage.setItem("metamagic-sidebar", "collapsed");
    } else {
      delete document.documentElement.dataset.sidebar;
      localStorage.setItem("metamagic-sidebar", "open");
    }
  };

  const { data: connection } = useQuery({
    queryKey: ["connection"],
    queryFn: () => api<ConnectionStatus>("/api/settings/connection"),
    refetchInterval: 60_000,
    enabled: !onLogin,
  });

  const logout = useMutation({
    mutationFn: () => api("/api/auth/logout", { method: "POST" }),
    onSuccess: () => {
      window.location.href = "/login";
    },
  });

  if (onLogin) return null;

  return (
    <>
      {/* Phone drawer backdrop */}
      <div
        aria-hidden
        onClick={() => setOpen(false)}
        className={cn(
          "fixed inset-0 z-40 bg-black/60 transition-opacity duration-300 md:hidden",
          open ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      />
      <aside
        aria-label="Main navigation"
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-[17rem] max-w-[85vw] flex-col overflow-hidden border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width,transform] duration-300 ease-[var(--ease)] md:z-40 md:w-[var(--sidebar-w)] md:max-w-none md:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div
          className={cn(
            "flex h-14 shrink-0 items-center gap-2.5 md:h-16",
            collapsed ? "justify-center px-0" : "px-5",
          )}
        >
          <span aria-hidden className="logo-mark h-6 w-7 shrink-0" />
          {!collapsed && (
            <span className="flex-1 truncate text-base font-medium">MetaMagic</span>
          )}
          <button
            onClick={() => setOpen(false)}
            aria-label="Close menu"
            className="-mr-2 flex h-10 w-10 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground md:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav
          className={cn(
            "relative flex-1 space-y-0.5 overflow-y-auto overflow-x-hidden px-3 pt-2",
            // Row height, shared by the links and the sliding highlight.
            collapsed ? "[--row:36px]" : "[--row:44px] md:[--row:36px]",
          )}
        >
          {NAV.map(({ href, label, icon: Icon }) => {
            const active = href === "/" ? pathname === "/" : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                title={collapsed ? label : undefined}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "group relative z-10 flex items-center gap-2.5 rounded-lg transition-colors",
                  // Bigger tap targets in the phone drawer.
                  collapsed ? "h-9 justify-center px-0 text-sm" : "h-11 px-3 text-[15px] md:h-9 md:px-2.5 md:text-sm",
                  active
                    ? "text-sidebar-foreground"
                    : "text-muted-foreground hover:bg-sidebar-accent/50 hover:text-sidebar-foreground",
                )}
              >
                <Icon
                  className={cn(
                    "h-[18px] w-[18px] shrink-0 transition-colors duration-300 md:h-4 md:w-4",
                    active && "text-sidebar-primary",
                  )}
                />
                {!collapsed && <span className="truncate">{label}</span>}
              </Link>
            );
          })}
          <span
            aria-hidden
            className={cn(
              "absolute inset-x-3 top-2 h-[var(--row)] rounded-lg bg-sidebar-accent shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]",
              slide && "transition-[transform,opacity] duration-500 ease-[var(--spring)]",
              activeIndex < 0 && "opacity-0",
            )}
            style={{ transform: `translateY(calc(${Math.max(activeIndex, 0)} * (var(--row) + 2px)))` }}
          />
        </nav>

        <div
          className={cn(
            "flex shrink-0 items-center gap-2 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]",
            collapsed ? "flex-col" : "justify-between px-4",
          )}
        >
          <Link
            href="/settings"
            title={
              connection?.connected
                ? (connection.server?.name ?? "Connected to Plex")
                : "Not connected"
            }
            className="flex min-w-0 items-center gap-2 rounded-md text-xs"
          >
            <span
              className={cn(
                "h-2 w-2 shrink-0 rounded-full transition-colors",
                connection?.connected ? "bg-success" : "bg-muted-foreground/50",
              )}
            />
            {!collapsed && (
              <span className="truncate font-mono text-muted-foreground">
                {connection?.connected
                  ? (connection.server?.name ?? "Connected to Plex")
                  : "Not connected"}
              </span>
            )}
          </Link>
          <div className={cn("flex items-center", collapsed ? "flex-col gap-1" : "gap-1")}>
            <a
              href={DONATE_URL}
              target="_blank"
              rel="noreferrer"
              aria-label="Support MetaMagic"
              title="Support MetaMagic"
              className="shrink-0 rounded-lg p-2 transition-colors hover:bg-[#d4a017]/15 md:p-1.5"
            >
              <GoldDollar className="h-5 w-5 md:h-4.5 md:w-4.5" />
            </a>
            <button
              onClick={() => logout.mutate()}
              aria-label="Sign out"
              title="Sign out"
              className="shrink-0 rounded-lg p-2 text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground md:p-1.5"
            >
              <LogOut className="h-5 w-5 md:h-4 md:w-4" />
            </button>
            <button
              onClick={toggle}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="hidden shrink-0 rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground md:inline-flex"
            >
              {collapsed ? (
                <PanelLeftOpen className="h-4 w-4" />
              ) : (
                <PanelLeftClose className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
