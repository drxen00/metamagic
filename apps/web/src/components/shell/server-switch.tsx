"use client";

import * as React from "react";
import { usePathname, useRouter } from "next/navigation";
import { SERVER_KINDS, type ConnectionStatus, type ServerKind } from "@metamagic/shared";
import { ConfirmDialog, Dialog } from "@/components/ui/dialog";
import { SERVER_NAMES, useSwitchServer } from "@/lib/use-server";
import { cn } from "@/lib/utils";

const LOGOS: Record<ServerKind, string> = {
  plex: "M11.643 0H4.68l7.679 12L4.68 24h6.963l7.677-12z",
  jellyfin:
    "M12 .002C8.826.002-1.398 18.537.16 21.666c1.56 3.129 22.14 3.094 23.682 0C25.384 18.573 15.177 0 12 0zm7.76 18.949c-1.008 2.028-14.493 2.05-15.514 0C3.224 16.9 9.92 4.755 12.003 4.755c2.081 0 8.77 12.166 7.759 14.196zM12 9.198c-1.054 0-4.446 6.15-3.93 7.189.518 1.04 7.348 1.027 7.86 0 .511-1.027-2.874-7.19-3.93-7.19z",
};

/** Each in its own colors, whatever the theme. */
const FILLS: Record<ServerKind, string> = { plex: "#e5a00d", jellyfin: "url(#jellyfin-colors)" };

export function ServerLogo({ kind, className }: { kind: ServerKind; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={cn("shrink-0", className)}>
      <linearGradient id="jellyfin-colors" x1="3" y1="9" x2="21" y2="19" gradientUnits="userSpaceOnUse">
        <stop stopColor="#aa5cc3" />
        <stop offset="1" stopColor="#00a4dc" />
      </linearGradient>
      <path d={LOGOS[kind]} fill={FILLS[kind]} />
    </svg>
  );
}

/** First time here: nothing works without a server, so ask which one to connect. */
export function FirstServer() {
  const router = useRouter();
  const pathname = usePathname();
  const [later, setLater] = React.useState(false);
  // Settings is where they connect it.
  if (later || pathname === "/settings") return null;
  return (
    <Dialog open onClose={() => setLater(true)} title="Connect your media server">
      <p className="text-sm text-muted-foreground">
        MetaMagic needs a server to work on. Which one do you have? You can add the other one later.
      </p>
      <div className="mt-5 grid grid-cols-2 gap-3">
        {SERVER_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            onClick={() => router.push(`/settings?connect=${kind}`)}
            className="flex flex-col items-center gap-3 rounded-2xl border border-border bg-card px-4 py-6 text-sm font-medium transition-colors hover:border-foreground/40 hover:bg-secondary"
          >
            <ServerLogo kind={kind} className="h-9 w-9" />
            <span>
              {SERVER_NAMES[kind]}
              {kind === "jellyfin" && <span className="font-normal text-muted-foreground"> (beta)</span>}
            </span>
          </button>
        ))}
      </div>
    </Dialog>
  );
}

/** Which server you're working on. Picking one that isn't set up offers to do that, and stays put. */
export function ServerSwitch({ connection }: { connection: ConnectionStatus }) {
  const router = useRouter();
  const switchServer = useSwitchServer();
  const [missing, setMissing] = React.useState<ServerKind | null>(null);
  const current = connection.server?.kind;

  return (
    <>
      <div
        role="group"
        aria-label="Media server"
        className="relative flex h-9 shrink-0 items-center rounded-full border border-border bg-card/70 p-[3px]"
      >
        {current && (
          <span
            aria-hidden
            className={cn(
              "absolute inset-y-[3px] left-[3px] w-[calc(50%-3px)] rounded-full bg-secondary shadow-[0_4px_14px_-4px_rgba(0,0,0,0.6)]",
              "transition-transform duration-500 ease-[var(--spring)]",
              current === SERVER_KINDS[1] && "translate-x-full",
            )}
          />
        )}
        {SERVER_KINDS.map((kind) => {
          const on = kind === current;
          const server = connection.servers.find((s) => s.kind === kind);
          return (
            <button
              key={kind}
              type="button"
              aria-pressed={on}
              aria-label={SERVER_NAMES[kind]}
              title={server ? `${server.name} (${SERVER_NAMES[kind]})` : `Set up ${SERVER_NAMES[kind]}`}
              onClick={() => (!server ? setMissing(kind) : !on && switchServer(kind))}
              className={cn(
                "relative z-10 flex h-full w-10 items-center justify-center gap-2 rounded-full text-[13px] transition-colors duration-300 xl:w-24",
                on ? "text-foreground" : "text-muted-foreground hover:text-foreground",
              )}
            >
              <ServerLogo
                kind={kind}
                className={cn(
                  "h-4 w-4 transition-[transform,filter,opacity] duration-500 ease-[var(--spring)]",
                  !on && "scale-85 opacity-75 grayscale",
                )}
              />
              <span className="max-xl:hidden">{SERVER_NAMES[kind]}</span>
            </button>
          );
        })}
      </div>
      {missing && (
        <ConfirmDialog
          open
          onClose={() => setMissing(null)}
          title={`Set up ${SERVER_NAMES[missing]} first`}
          action={`Set up ${SERVER_NAMES[missing]}`}
          destructive={false}
          onConfirm={() => {
            setMissing(null);
            router.push(`/settings?connect=${missing}`);
          }}
        >
          <p>
            {SERVER_NAMES[missing]} isn’t connected to MetaMagic yet. Once it is, you can switch
            to it here.
            {current && ` ${SERVER_NAMES[current]} stays connected.`}
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}
