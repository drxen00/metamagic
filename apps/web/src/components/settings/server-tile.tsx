"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { useMutation } from "@tanstack/react-query";
import { CheckCircle2, Unplug } from "lucide-react";
import type { ConnectionStatus, LibrarySection, PlexServerInfo, ServerKind } from "@metamagic/shared";
import { api } from "@/lib/api";
import { SERVER_NAMES, useServer, useSwitchServer } from "@/lib/use-server";
import { AutomationTile } from "@/components/rules/automation-tile";
import { ServerLogo } from "@/components/shell/server-switch";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { ErrorNote } from "@/components/ui/error-note";
import { Input, Label } from "@/components/ui/input";
import { A, B, type Panel } from "./text";

const SERVERS: Record<ServerKind, { url: string; secret: string; help: React.ReactNode }> = {
  plex: {
    url: "http://192.168.1.10:32400",
    secret: "Plex token",
    help: (
      <A href="https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/">
        How to find your token
      </A>
    ),
  },
  jellyfin: {
    url: "http://192.168.1.10:8096",
    secret: "Jellyfin API key",
    help: (
      <>
        Make one in Jellyfin under <B>Dashboard, API Keys</B>.
      </>
    ),
  },
};

const ICONS: Record<ServerKind, React.ComponentType<{ className?: string }>> = {
  plex: ({ className }) => <ServerLogo kind="plex" className={className} />,
  jellyfin: ({ className }) => <ServerLogo kind="jellyfin" className={className} />,
};

interface TestResult {
  server: PlexServerInfo;
  sections: LibrarySection[];
}

export function ServerTile({ kind, open, onOpenChange }: Panel & { kind: ServerKind }) {
  const router = useRouter();
  const { connection } = useServer();
  const switchServer = useSwitchServer();
  const servers = connection?.servers ?? [];
  const saved = servers.find((s) => s.kind === kind);
  const active = connection?.server?.kind === kind;
  const other = servers.find((s) => s.kind !== kind);
  const server = SERVERS[kind];

  const [url, setUrl] = React.useState("");
  const [token, setToken] = React.useState("");
  const [disconnecting, setDisconnecting] = React.useState(false);
  React.useEffect(() => setUrl(saved?.url ?? ""), [saved?.url]);

  const body = JSON.stringify({ kind, url, token });
  const test = useMutation({
    mutationFn: () => api<TestResult>("/api/settings/connection/test", { method: "POST", body }),
  });
  const save = useMutation({
    mutationFn: () => api<ConnectionStatus>("/api/settings/connection", { method: "PUT", body }),
    onMutate: () => test.reset(),
    // Go on with the server that was just connected. The first one is what everything was waiting for.
    onSuccess: (status) => {
      onOpenChange(false);
      switchServer(kind, status);
      if (!servers.length) router.push("/");
    },
  });
  const disconnect = useMutation({
    mutationFn: () => api<ConnectionStatus>(`/api/settings/connection/${kind}`, { method: "DELETE" }),
    onSuccess: (status) => {
      setDisconnecting(false);
      onOpenChange(false);
      switchServer(status.server?.kind ?? kind, status);
    },
  });

  return (
    <>
      <AutomationTile
        open={open}
        onOpenChange={onOpenChange}
        icon={ICONS[kind]}
        title={saved ? `${saved.name} · ${SERVER_NAMES[kind]}` : SERVER_NAMES[kind]}
        short={saved ? saved.url : kind === "jellyfin" ? "In beta, with nearly everything Plex has" : "Everything MetaMagic does"}
        status={saved ? `${active ? "You’re on this one" : "Connected"} · v${saved.version}` : ""}
        todo={!connection ? "" : saved ? undefined : `Connect your ${SERVER_NAMES[kind]} server`}
        on={!!saved}
        className={
          active
            ? "ember-fill border-transparent text-white [--foreground:0_0%_100%] [--muted-foreground:0_0%_100%/0.8]"
            : undefined
        }
        about={
          <>
            Your {server.secret} is <B>stored encrypted and never sent to the browser</B>. {server.help}
          </>
        }
        actions={
          saved && (
            <>
              <p className="flex min-w-0 items-center gap-2 text-sm">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-success" /> Connected to {saved.name}
              </p>
              <Button variant="outline" size="sm" onClick={() => setDisconnecting(true)}>
                <Unplug className="h-3.5 w-3.5" /> Disconnect
              </Button>
            </>
          )
        }
      >
        <div className="space-y-4">
          {kind === "jellyfin" && (
            <p className="text-sm text-muted-foreground">
              <B>In beta:</B> everything works here too, apart from what Jellyfin has no place for, like
              collections as rows on Home. Smart collections stay filled while MetaMagic runs.
            </p>
          )}
          {other && !saved && (
            <p className="text-sm text-muted-foreground">
              <B>{SERVER_NAMES[other.kind]} stays connected.</B> You can switch between the two at the top
              of the page.
            </p>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="server-url">Server URL</Label>
            <Input
              id="server-url"
              data-autofocus={saved ? undefined : true}
              placeholder={server.url}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="server-token">{server.secret}</Label>
            <Input
              id="server-token"
              type="password"
              placeholder={saved ? "Saved. Enter it again to change it" : `Your ${server.secret}`}
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
          </div>

          <ErrorNote error={save.error ?? test.error} />
          {test.data && (
            <div className="space-y-2 rounded-md border border-success/30 bg-success/5 p-3">
              <p className="flex items-center gap-2 text-sm font-medium text-success">
                <CheckCircle2 className="h-4 w-4" /> Found “{test.data.server.name}” (v{test.data.server.version})
              </p>
              <div className="flex flex-wrap gap-1.5">
                {test.data.sections.map((s) => (
                  <Badge key={s.id} variant="secondary">
                    {s.title}
                  </Badge>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            <Button loading={save.isPending} disabled={!url || !token} onClick={() => save.mutate()}>
              Save &amp; connect
            </Button>
            <Button variant="outline" loading={test.isPending} disabled={!url || !token} onClick={() => test.mutate()}>
              Test connection
            </Button>
          </div>
        </div>
      </AutomationTile>
      <ConfirmDialog
        open={disconnecting}
        onClose={() => setDisconnecting(false)}
        title={`Disconnect from ${SERVER_NAMES[kind]}?`}
        action="Disconnect"
        loading={disconnect.isPending}
        error={disconnect.error}
        onConfirm={() => disconnect.mutate()}
      >
        <p>
          MetaMagic forgets the server’s address and key, and nothing runs on it until you connect it
          again. Your library, collections and settings stay as they are.
        </p>
      </ConfirmDialog>
    </>
  );
}
