"use client";

import * as React from "react";
import { Check, Menu, Palette } from "lucide-react";
import { cn } from "@/lib/utils";
import { useMobileNav } from "./mobile-nav";

// Swatches are fixed hex so each shows its own color whatever theme is active.
const THEMES = [
  { id: "amber", label: "Amber", hint: "Default", swatch: "#e9a23b" },
  { id: "blue", label: "Cobalt", hint: "Dark", swatch: "#5b93ea" },
  { id: "green", label: "Sage", hint: "Dark", swatch: "#6fb393" },
  { id: "rose", label: "Rose", hint: "Dark", swatch: "#ea8796" },
  { id: "light", label: "Daylight", hint: "Light", swatch: "#f3ede2" },
] as const;

const THEME_KEY = "metamagic-theme";
const KNOWN = new Set<string>(THEMES.map((t) => t.id));

export function Topbar({ title, actions }: { title: string; actions?: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  const nav = useMobileNav();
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
    <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-2 glass-bar border-b border-border/60 px-3 md:h-16 md:px-8">
      <div className="flex min-w-0 items-center gap-1">
        <button
          onClick={() => nav.setOpen(true)}
          aria-label="Open menu"
          className="-ml-1 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground md:hidden"
        >
          <Menu className="h-5 w-5" />
        </button>
        <h1 key={title} className="animate-rise-in truncate text-lg font-medium md:text-xl">
          {title}
        </h1>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {actions}
        <div className="relative">
          <button
            onClick={() => setOpen((v) => !v)}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
            aria-label="Appearance"
            aria-expanded={open}
            title="Appearance"
          >
            <Palette className="h-4.5 w-4.5" />
          </button>
          {open && (
            <>
              <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden />
              <div className="animate-zoom-in absolute right-0 top-11 z-50 w-56 origin-top-right rounded-xl border border-border bg-popover p-1.5 shadow-[0_8px_24px_rgba(0,0,0,0.25)]">
                <p className="px-2.5 pb-1.5 pt-1 text-xs text-muted-foreground">Theme</p>
                {THEMES.map((t) => (
                  <button
                    key={t.id}
                    onClick={() => applyTheme(t.id)}
                    className={cn(
                      "flex h-9 w-full items-center gap-2.5 rounded-lg px-2.5 text-sm transition-colors hover:bg-secondary",
                      theme === t.id && "bg-secondary",
                    )}
                  >
                    <span
                      className="h-3.5 w-3.5 shrink-0 rounded-full ring-1 ring-inset ring-black/20"
                      style={{ backgroundColor: t.swatch }}
                    />
                    <span className="flex-1 text-left">{t.label}</span>
                    {theme === t.id ? (
                      <Check className="h-4 w-4 text-muted-foreground" />
                    ) : (
                      <span className="font-mono text-xs text-muted-foreground">{t.hint}</span>
                    )}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  );
}
