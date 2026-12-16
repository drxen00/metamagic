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

  React.useEffect(() => {
    setCollapsedPref(document.documentElement.dataset.sidebar === "collapsed");
  }, []);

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
          "fixed inset-0 z-40 bg-black/60 backdrop-blur-sm transition-opacity duration-300 md:hidden",
          open ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      />
      <aside
        aria-label="Main navigation"
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-[17rem] max-w-[85vw] flex-col overflow-hidden bg-sidebar text-sidebar-foreground shadow-[1px_0_24px_rgba(0,0,0,0.35)] transition-[width,transform] duration-300 ease-out md:z-40 md:w-[var(--sidebar-w)] md:max-w-none md:translate-x-0",
          open ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div
          className={cn(
            "flex h-16 shrink-0 items-center gap-2.5",
            collapsed ? "justify-center px-0" : "px-5",
          )}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/logo.svg" alt="" className="h-9 w-auto shrink-0" />
          {!collapsed && (
            <span className="gradient-text flex-1 truncate text-lg font-bold tracking-tight">
              MetaMagic
            </span>
          )}
          <button
            onClick={() => setOpen(false)}
            aria-label="Close menu"
            className="-mr-2 flex h-10 w-10 items-center justify-center rounded-md text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-foreground md:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav
          className={cn(
            "flex-1 space-y-1 overflow-y-auto overflow-x-hidden",
            collapsed ? "px-2.5 py-3" : "p-3",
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
                  "flex items-center gap-3 rounded-md font-medium transition-all duration-200",
                  // Bigger tap targets in the phone drawer.
                  collapsed ? "justify-center px-0 py-2.5 text-sm" : "px-3 py-2.5 text-base md:py-2 md:text-sm",
                  active
                    ? "bg-sidebar-primary/15 text-sidebar-primary"
                    : "text-sidebar-foreground/70 hover:bg-sidebar-accent hover:text-sidebar-foreground",
                )}
              >
                <Icon className="h-5 w-5 shrink-0 md:h-4 md:w-4" />
                {!collapsed && <span className="truncate">{label}</span>}
              </Link>
            );
          })}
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
            className="flex min-w-0 items-center gap-2.5 text-xs"
          >
            <span
              className={cn(
                "h-2 w-2 shrink-0 rounded-full transition-colors",
                connection?.connected ? "bg-success" : "bg-muted-foreground/40",
              )}
            />
            {!collapsed && (
              <span className="truncate text-sidebar-foreground/70">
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
              className="shrink-0 rounded-md p-2 transition-colors hover:bg-[#d4a017]/15 md:p-1.5"
            >
              <GoldDollar className="h-5 w-5 md:h-4.5 md:w-4.5" />
            </a>
            <button
              onClick={() => logout.mutate()}
              aria-label="Sign out"
              title="Sign out"
              className="shrink-0 rounded-md p-2 text-sidebar-foreground/50 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground md:p-1.5"
            >
              <LogOut className="h-5 w-5 md:h-4 md:w-4" />
            </button>
            <button
              onClick={toggle}
              aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
              className="hidden shrink-0 rounded-md p-1.5 text-sidebar-foreground/50 transition-colors hover:bg-sidebar-accent hover:text-sidebar-foreground md:inline-flex"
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
