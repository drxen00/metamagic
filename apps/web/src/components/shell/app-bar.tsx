"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import {
  Activity,
  Check,
  Layers,
  LayoutDashboard,
  Library,
  LogOut,
  Menu,
  Palette,
  Settings,
  SquareStack,
  Wand2,
  X,
} from "lucide-react";
import * as React from "react";
import { api } from "@/lib/api";
import { useServer, useSwitchServer } from "@/lib/use-server";
import { cn } from "@/lib/utils";
import { GoldDollar } from "./gold-dollar";
import { useIsDesktop, useMobileNav } from "./mobile-nav";
import { FirstServer, ServerSwitch } from "./server-switch";

const NAV = [
  { href: "/", label: "Dashboard", icon: LayoutDashboard },
  { href: "/library", label: "Library", icon: Library },
  { href: "/collections", label: "Collections", icon: SquareStack },
  { href: "/rules", label: "Automations", icon: Wand2 },
  { href: "/overlays", label: "Overlays", icon: Layers },
  { href: "/activity", label: "Activity", icon: Activity },
  { href: "/settings", label: "Settings", icon: Settings },
];

export const DONATE_URL = "https://buymeacoffee.com/drxen00";

const isActive = (href: string, pathname: string) =>
  href === "/" ? pathname === "/" : pathname.startsWith(href);

const roundBtn =
  "flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground transition-[background-color,color,transform] duration-300 ease-[var(--spring)] hover:bg-secondary hover:text-foreground active:scale-[0.94] active:duration-75";

/**
 * The app's one bar: logo, the sections as pills, and the round controls.
 * Below laptop width the pills move into a slide-in drawer.
 */
export function AppBar() {
  const pathname = usePathname();
  const desktop = useIsDesktop();
  const { open, setOpen } = useMobileNav();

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

  const { connection, name, collections } = useServer({
    refetchInterval: 60_000,
    enabled: pathname !== "/login",
  });
  // The one this tab was on is disconnected: go on with the one that's left.
  const switchServer = useSwitchServer();
  const left = connection && !connection.server ? connection.servers[0]?.kind : undefined;
  React.useEffect(() => {
    if (left) switchServer(left);
  }, [left, switchServer]);

  // Colors the background, see globals.css.
  const kind = connection?.server?.kind;
  React.useEffect(() => {
    if (!connection) return; // still loading: the layout script set last time's
    if (kind) document.documentElement.dataset.server = kind;
    else delete document.documentElement.dataset.server;
  }, [connection, kind]);

  const nav = NAV.filter((n) => collections || n.href !== "/collections");

  const logout = useMutation({
    mutationFn: () => api("/api/auth/logout", { method: "POST" }),
    onSuccess: () => {
      window.location.href = "/login";
    },
  });

  if (pathname === "/login") return null;

  const serverName = connection?.connected
    ? (connection.server?.name ?? `Connected to ${name}`)
    : "Not connected";

  return (
    <>
      {connection?.servers.length === 0 && <FirstServer />}
      <header className="glass-bar sticky top-0 z-40 border-b border-border/60">
        <div className="mx-auto flex h-16 max-w-[1600px] items-center gap-3 px-4 md:px-8">
          <button
            onClick={() => setOpen(true)}
            aria-label="Open menu"
            className={cn(roundBtn, "lg:hidden")}
          >
            <Menu className="h-4.5 w-4.5" />
          </button>
          <Link href="/" className="flex shrink-0 items-center gap-2.5" aria-label="MetaMagic">
            <span aria-hidden className="logo-mark h-6 w-7" />
            <span className="text-base font-medium max-sm:hidden lg:max-xl:hidden">MetaMagic</span>
          </Link>

          <div className="flex flex-1 justify-center">
            <PillNav nav={nav} pathname={pathname} />
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {connection && <ServerSwitch connection={connection} />}
            <a
              href={DONATE_URL}
              target="_blank"
              rel="noreferrer"
              aria-label="Support MetaMagic"
              title="Support MetaMagic"
              className={cn(roundBtn, "hover:bg-[#d4a017]/15")}
            >
              <GoldDollar className="h-4.5 w-4.5" />
            </a>
            <ThemeMenu className={roundBtn} />
            <button
              onClick={() => logout.mutate()}
              aria-label="Sign out"
              title="Sign out"
              className={cn(roundBtn, "max-sm:hidden")}
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Drawer below laptop width */}
      <div
        aria-hidden
        onClick={() => setOpen(false)}
        className={cn(
          "fixed inset-0 z-50 bg-black/60 transition-opacity duration-300 lg:hidden",
          open ? "opacity-100" : "pointer-events-none opacity-0",
        )}
      />
      <aside
        aria-label="Main navigation"
        inert={!open}
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-[17rem] max-w-[85vw] flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-transform duration-300 ease-[var(--ease)] lg:hidden",
          open ? "translate-x-0" : "-translate-x-full",
        )}
      >
        <div className="flex h-16 shrink-0 items-center gap-2.5 px-5">
          <span aria-hidden className="logo-mark h-6 w-7 shrink-0" />
          <span className="flex-1 truncate text-base font-medium">MetaMagic</span>
          <button onClick={() => setOpen(false)} aria-label="Close menu" className={roundBtn}>
            <X className="h-4.5 w-4.5" />
          </button>
        </div>
        <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 pt-2">
          {nav.map(({ href, label, icon: Icon }) => {
            const active = isActive(href, pathname);
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={cn(
                  "flex h-11 items-center gap-3 rounded-full px-4 text-[15px] transition-colors",
                  active
                    ? "bg-foreground text-background"
                    : "text-muted-foreground hover:bg-sidebar-accent hover:text-sidebar-foreground",
                )}
              >
                <Icon className="h-[18px] w-[18px] shrink-0" />
                <span className="truncate">{label}</span>
              </Link>
            );
          })}
        </nav>
        <div className="flex shrink-0 items-center justify-between gap-2 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Link href="/settings" className="flex min-w-0 items-center gap-2 text-xs">
            <span
              className={cn(
                "h-2 w-2 shrink-0 rounded-full",
                connection?.connected ? "bg-success" : "bg-muted-foreground/50",
              )}
            />
            <span className="truncate font-mono text-muted-foreground">{serverName}</span>
          </Link>
          <button onClick={() => logout.mutate()} aria-label="Sign out" className={roundBtn}>
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </aside>
    </>
  );
}

/** Section pills; one light pill slides to whichever is active. */
function PillNav({ nav: items, pathname }: { nav: typeof NAV; pathname: string }) {
  const navRef = React.useRef<HTMLElement>(null);
  const [pill, setPill] = React.useState<{ x: number; w: number } | null>(null);
  // Only slide once the first position is painted, so a load doesn't show it travelling.
  const [slide, setSlide] = React.useState(false);
  const activeIndex = items.findIndex(({ href }) => isActive(href, pathname));

  React.useLayoutEffect(() => {
    const nav = navRef.current;
    if (!nav) return;
    const measure = () => {
      const el = nav.querySelectorAll<HTMLElement>("a")[activeIndex];
      setPill(el ? { x: el.offsetLeft, w: el.offsetWidth } : null);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(nav);
    return () => ro.disconnect();
  }, [activeIndex]);

  React.useEffect(() => {
    const id = requestAnimationFrame(() => setSlide(true));
    return () => cancelAnimationFrame(id);
  }, []);

  return (
    <nav
      ref={navRef}
      aria-label="Sections"
      className="relative hidden items-center rounded-full border border-border bg-card/70 p-1 lg:flex"
    >
      {pill && (
        <span
          aria-hidden
          className={cn(
            "absolute left-0 top-1 bottom-1 rounded-full bg-foreground shadow-[0_4px_14px_-4px_rgba(0,0,0,0.6)]",
            slide && "transition-[transform,width] duration-500 ease-[var(--spring)]",
          )}
          style={{ width: pill.w, transform: `translateX(${pill.x}px)` }}
        />
      )}
      {items.map(({ href, label }, i) => (
        <Link
          key={href}
          href={href}
          aria-current={i === activeIndex ? "page" : undefined}
          className={cn(
            "relative z-10 flex h-8 items-center whitespace-nowrap rounded-full px-3 text-[13px] transition-colors duration-300 xl:px-4 xl:text-sm",
            i === activeIndex ? "text-background" : "text-muted-foreground hover:text-foreground",
          )}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

// Neutral tones: the accent colors come from the server you're on. Ids are from when these were
// accents, so a saved pick still works.
const THEMES = [
  { id: "amber", label: "Gotham", hint: "Default" },
  { id: "blue", label: "Midnight", hint: "Dark blue" },
  { id: "green", label: "Graphite", hint: "Dark gray" },
  { id: "rose", label: "Espresso", hint: "Dark brown" },
  { id: "light", label: "Daylight", hint: "Light" },
] as const;

/** A tiny page in a theme's own colors, whatever theme is on. */
function ThemePreview({ id }: { id: string }) {
  return (
    // The dark themes only change what differs from the default, so that one goes underneath.
    <span data-theme="amber" className="shrink-0">
      <span
        data-theme={id}
        className="flex h-11 w-[72px] flex-col gap-1 rounded-lg border border-foreground/25 bg-background p-1.5"
      >
        <span className="h-1 w-5 rounded-full bg-foreground/80" />
        {/* Lifted a little: this small, the dark tones all read as black. */}
        <span className={cn("flex-1 rounded-[3px] bg-secondary", id !== "light" && "brightness-[1.7] saturate-[1.8]")} />
      </span>
    </span>
  );
}

const THEME_KEY = "metamagic-theme";
const KNOWN = new Set<string>(THEMES.map((t) => t.id));

function ThemeMenu({ className }: { className: string }) {
  const [open, setOpen] = React.useState(false);
  const [theme, setTheme] = React.useState("amber");

  React.useEffect(() => {
    const saved = localStorage.getItem(THEME_KEY) ?? "amber";
    // Themes removed in 0.38 fall back to the default.
    setTheme(KNOWN.has(saved) ? saved : "amber");
  }, []);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  const applyTheme = (id: string) => {
    const set = () => {
      document.documentElement.dataset.theme = id;
      localStorage.setItem(THEME_KEY, id);
      setTheme(id);
    };
    // Crossfade the whole app where the browser supports it; snap otherwise.
    const doc = document as Document & { startViewTransition?: (cb: () => void) => unknown };
    if (doc.startViewTransition && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      doc.startViewTransition(set);
    } else {
      set();
    }
  };

  return (
    <div className="relative">
      <button
        onClick={() => setOpen((v) => !v)}
        className={className}
        aria-label="Appearance"
        aria-expanded={open}
        title="Appearance"
      >
        <Palette className="h-4 w-4" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden />
          <div className="animate-zoom-in absolute right-0 top-11 z-50 w-56 origin-top-right rounded-2xl border border-border bg-popover p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.4)]">
            <p className="px-2.5 pb-1.5 pt-1 text-xs text-muted-foreground">Theme</p>
            {THEMES.map((t) => (
              <button
                key={t.id}
                onClick={() => applyTheme(t.id)}
                className={cn(
                  "flex w-full items-center gap-3 rounded-xl p-1.5 pr-3 text-sm transition-colors hover:bg-secondary",
                  theme === t.id && "bg-secondary",
                )}
              >
                <ThemePreview id={t.id} />
                <span className="flex-1 text-left">
                  <span className="block">{t.label}</span>
                  <span className="block text-xs text-muted-foreground">{t.hint}</span>
                </span>
                {theme === t.id && <Check className="h-4 w-4 text-muted-foreground" />}
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
