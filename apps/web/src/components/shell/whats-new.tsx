"use client";

import * as React from "react";
import { usePathname } from "next/navigation";
import { Check, Plus, Wrench } from "lucide-react";
import { CHANGELOG, CURRENT_VERSION, type ChangelogEntry } from "@metamagic/shared/changelog";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useServer } from "@/lib/use-server";

const STORAGE_KEY = "metamagic-seen-version";

/**
 * A polished "What's new" dialog that appears once after an update. It compares
 * the last version this browser acknowledged against the current changelog and
 * shows everything in between. Purely client-side (localStorage).
 */
export function WhatsNew() {
  const pathname = usePathname();
  const [entries, setEntries] = React.useState<ChangelogEntry[] | null>(null);
  const { connection } = useServer({ enabled: pathname !== "/login" });
  const servers = connection?.servers.length;

  React.useEffect(() => {
    if (pathname === "/login" || servers === undefined) return;
    let seen: string | null = null;
    try {
      seen = localStorage.getItem(STORAGE_KEY);
    } catch {
      return; // storage blocked — skip silently
    }
    if (seen === CURRENT_VERSION) return;
    if (!seen && servers === 0) {
      dismiss(); // just installed: nothing is new
      return;
    }

    const idx = CHANGELOG.findIndex((c) => c.version === seen);
    // Unknown/first-run → just the latest; otherwise everything newer than seen.
    setEntries(idx === -1 ? [CHANGELOG[0]] : CHANGELOG.slice(0, idx));
  }, [pathname, servers]);

  const dismiss = () => {
    try {
      localStorage.setItem(STORAGE_KEY, CURRENT_VERSION);
    } catch {
      /* ignore */
    }
    setEntries(null);
  };

  if (!entries || entries.length === 0) return null;

  return (
    <Dialog open onClose={dismiss} title="What’s new" className="max-w-lg">
      <div className="space-y-5">
        <p className="-mt-3 text-xs text-muted-foreground">
          MetaMagic <span className="font-mono">{CURRENT_VERSION}</span> · thanks for updating
        </p>

        <div className="max-h-[60vh] space-y-6 overflow-y-auto pr-1">
          {entries.map((entry) => (
            <div key={entry.version} className="space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <h3 className="font-medium">{entry.title}</h3>
                <span className="shrink-0 text-xs text-muted-foreground">v{entry.version}</span>
              </div>
              {entry.added && entry.added.length > 0 && (
                <ul className="space-y-1.5">
                  {entry.added.map((line, i) => (
                    <li key={i} className="flex gap-2 text-sm">
                      <Plus className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
                      <span>{line}</span>
                    </li>
                  ))}
                </ul>
              )}
              {entry.fixed && entry.fixed.length > 0 && (
                <ul className="space-y-1.5">
                  {entry.fixed.map((line, i) => (
                    <li key={i} className="flex gap-2 text-sm">
                      <Wrench className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                      <span className="text-muted-foreground">{line}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>

        <div className="flex justify-end">
          <Button onClick={dismiss}>
            <Check className="h-4 w-4" /> Got it
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
