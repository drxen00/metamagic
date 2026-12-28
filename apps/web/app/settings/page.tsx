"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Server, Unplug } from "lucide-react";
import { GoldDollar } from "@/components/shell/gold-dollar";
import { DONATE_URL } from "@/components/shell/app-bar";
import { SERVER_KINDS } from "@metamagic/shared";
import type {
  ConnectionStatus,
  IntegrationsStatus,
  LibrarySection,
  PlexServerInfo,
  ServerKind,
} from "@metamagic/shared";
import { api } from "@/lib/api";
import { SERVER_NAMES, useServer, useSwitchServer } from "@/lib/use-server";
import { cn } from "@/lib/utils";
import { Topbar } from "@/components/shell/topbar";
import { MediuxImportPanel } from "@/components/library/mediux-import-panel";
import { ArrSettingsCards } from "@/components/settings/arr-settings";
import { Badge } from "@/components/ui/badge";
import { Button, buttonClass } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { ErrorNote } from "@/components/ui/error-note";
import { Check, Input, Label } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";

const SERVERS: Record<ServerKind, { url: string; secret: string; help: string; helpUrl?: string }> = {
  plex: {
    url: "http://192.168.1.10:32400",
    secret: "Plex token",
    help: "How to find your token",
    helpUrl: "https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/",
  },
  jellyfin: {
    url: "http://192.168.1.10:8096",
    secret: "Jellyfin API key",
    help: "Make one in Jellyfin under Dashboard, API Keys.",
  },
};

interface TestResult {
  server: PlexServerInfo;
  sections: LibrarySection[];
}

export default function SettingsPage() {
  return (
    <React.Suspense>
      <SettingsPageInner />
    </React.Suspense>
  );
}

function SettingsPageInner() {
  const router = useRouter();
  const asked = useSearchParams().get("connect");
  const { connection } = useServer();
  const switchServer = useSwitchServer();
  const current = connection?.server;
  const servers = connection?.servers ?? [];

  const [kind, setKind] = React.useState<ServerKind>("plex");
  const [url, setUrl] = React.useState("");
  const [token, setToken] = React.useState("");
  const [testResult, setTestResult] = React.useState<TestResult | null>(null);
  const [disconnecting, setDisconnecting] = React.useState<ServerKind | null>(null);

  React.useEffect(() => {
    if (current) pickKind(current.kind);
  }, [current?.url, current?.kind]);
  // Sent here by the switch in the top bar, to set this one up.
  React.useEffect(() => {
    const kind = SERVER_KINDS.find((k) => k === asked);
    if (!kind) return;
    pickKind(kind);
    document.getElementById("server-url")?.focus();
    router.replace("/settings");
  }, [asked]);

  const server = SERVERS[kind];
  const pickKind = (next: ServerKind) => {
    setKind(next);
    setUrl(servers.find((s) => s.kind === next)?.url ?? "");
    setToken("");
    setTestResult(null);
    test.reset();
    save.reset();
  };

  const test = useMutation({
    mutationFn: () =>
      api<TestResult>("/api/settings/connection/test", {
        method: "POST",
        body: JSON.stringify({ kind, url, token }),
      }),
    onSuccess: setTestResult,
    onMutate: () => setTestResult(null),
  });

  const save = useMutation({
    mutationFn: () =>
      api<ConnectionStatus>("/api/settings/connection", {
        method: "PUT",
        body: JSON.stringify({ kind, url, token }),
      }),
    // Go on with the server that was just connected. The first one is what everything was waiting for.
    onSuccess: (status) => {
      switchServer(kind, status);
      if (!servers.length) router.push("/");
    },
  });

  const disconnect = useMutation({
    mutationFn: (gone: ServerKind) =>
      api<ConnectionStatus>(`/api/settings/connection/${gone}`, { method: "DELETE" }),
    onSuccess: (status, gone) => {
      switchServer(status.server?.kind ?? gone, status);
    },
  });

  return (
    <main>
      <Topbar title="Settings" />
      <div className="max-w-2xl space-y-6 p-4 md:p-8 xl:max-w-none">
        {servers.map((s) => (
          <Card
            key={s.kind}
            className={cn(s.kind === current?.kind && "ember-fill border-transparent text-white")}
          >
            <CardContent className="flex items-center justify-between gap-4 p-5">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-current/15">
                  <Server className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <p className="font-medium">
                    {s.name} <span className="font-normal opacity-75">· {SERVER_NAMES[s.kind]}</span>
                  </p>
                  <p className="break-words text-xs opacity-75">
                    {s.url} · v{s.version}
                  </p>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                className={cn(
                  "shrink-0",
                  s.kind === current?.kind && "border-white/30 text-white hover:bg-white/15",
                )}
                onClick={() => setDisconnecting(s.kind)}
              >
                <Unplug className="h-3.5 w-3.5" /> Disconnect
              </Button>
            </CardContent>
          </Card>
        ))}
        <ConfirmDialog
          open={!!disconnecting}
          onClose={() => setDisconnecting(null)}
          title={`Disconnect from ${SERVER_NAMES[disconnecting ?? "plex"]}?`}
          action="Disconnect"
          loading={disconnect.isPending}
          error={disconnect.error}
          onConfirm={() => disconnecting && disconnect.mutate(disconnecting)}
        >
          <p>
            MetaMagic forgets the server’s address and key, and nothing runs on it until you connect
            it again. Your library, collections and settings stay as they are.
          </p>
        </ConfirmDialog>

        <div className="grid items-start gap-6 xl:grid-cols-2">
          <div className="space-y-6">
            <Card>
              <CardHeader>
                <CardTitle>Media server</CardTitle>
                <CardDescription>
                  Your {server.secret} is encrypted at rest with AES-256-GCM and never sent to the
                  browser.{" "}
                  {server.helpUrl ? (
                    <a
                      className="text-primary underline-offset-2 hover:underline"
                      href={server.helpUrl}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {server.help}
                    </a>
                  ) : (
                    server.help
                  )}
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="flex gap-2" role="group" aria-label="Media server">
                  {(Object.keys(SERVERS) as ServerKind[]).map((k) => (
                    <Pill key={k} on={kind === k} onClick={() => pickKind(k)}>
                      {SERVER_NAMES[k]}
                      {k === "jellyfin" && " (beta)"}
                    </Pill>
                  ))}
                </div>
                {kind === "jellyfin" && (
                  <p className="text-sm text-muted-foreground">
                    In beta: posters, title cards, badges and details work. Collections, and the
                    automations that make them, are Plex only for now.
                  </p>
                )}
                {current && !servers.some((s) => s.kind === kind) && (
                  <p className="text-sm text-muted-foreground">
                    {SERVER_NAMES[current.kind]} stays connected. You can switch between the two at the
                    top of the page.
                  </p>
                )}
                <div className="space-y-1.5">
                  <Label htmlFor="server-url">Server URL</Label>
                  <Input
                    id="server-url"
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
                    placeholder={
                      servers.some((s) => s.kind === kind) ? "Saved. Enter it again to change it" : `Your ${server.secret}`
                    }
                    value={token}
                    onChange={(e) => setToken(e.target.value)}
                  />
                </div>

                <ErrorNote error={save.error ?? test.error} />
                {testResult && (
                  <div className="space-y-2 rounded-md border border-success/30 bg-success/5 p-3">
                    <p className="flex items-center gap-2 text-sm font-medium text-success">
                      <CheckCircle2 className="h-4 w-4" /> Found “{testResult.server.name}” (v
                      {testResult.server.version})
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {testResult.sections.map((s) => (
                        <Badge key={s.id} variant="secondary">
                          {s.title}
                        </Badge>
                      ))}
                    </div>
                  </div>
                )}

                <div className="flex gap-2 pt-1">
                  <Button
                    variant="outline"
                    loading={test.isPending}
                    disabled={!url || !token}
                    onClick={() => test.mutate()}
                  >
                    Test connection
                  </Button>
                  <Button
                    loading={save.isPending}
                    disabled={!url || !token}
                    onClick={() => save.mutate()}
                  >
                    Save &amp; connect
                  </Button>
                </div>
              </CardContent>
            </Card>

            <IntegrationsCard />
            <MediuxImportCard />
          </div>
          <div className="space-y-6">
            <ArrSettingsCards />
            <AccountCard />
            <SupportCard />
          </div>
        </div>
      </div>
    </main>
  );
}

function SupportCard() {
  return (
    <Card className="border-[#d4a017]/35 bg-[#d4a017]/5">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <GoldDollar className="h-5 w-5" /> Support MetaMagic
        </CardTitle>
        <CardDescription>
          MetaMagic is built and maintained by one person, and it’s free. If it’s made your
          library nicer to live with, you can chip in to keep it going.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <a
          href={DONATE_URL}
          target="_blank"
          rel="noreferrer"
          className={buttonClass({ variant: "outline" })}
        >
          <GoldDollar className="h-4 w-4" /> Buy me a coffee
        </a>
      </CardContent>
    </Card>
  );
}

function IntegrationsCard() {
  const qc = useQueryClient();
  const [tmdbKey, setTmdbKey] = React.useState("");
  const [mdblistKey, setMdblistKey] = React.useState("");
  const [mediuxToken, setMediuxToken] = React.useState("");

  const { data: status } = useQuery({
    queryKey: ["integrations"],
    queryFn: () => api<IntegrationsStatus>("/api/settings/integrations"),
  });

  const save = useMutation({
    mutationFn: () => {
      const body: Record<string, string> = {};
      if (tmdbKey) body.tmdbApiKey = tmdbKey;
      if (mdblistKey) body.mdblistApiKey = mdblistKey;
      if (mediuxToken) body.mediuxToken = mediuxToken;
      return api<IntegrationsStatus>("/api/settings/integrations", {
        method: "PUT",
        body: JSON.stringify(body),
      });
    },
    onSuccess: () => {
      setTmdbKey("");
      setMdblistKey("");
      setMediuxToken("");
      qc.invalidateQueries({ queryKey: ["integrations"] });
      qc.invalidateQueries({ queryKey: ["lists"] });
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Integrations</CardTitle>
        <CardDescription>
          A free TMDb API key turns on the TMDb posters, franchise matching, charts and studio and
          actor collections.{" "}
          <a
            href="https://www.themoviedb.org/settings/api"
            target="_blank"
            rel="noreferrer"
            className="text-primary underline-offset-2 hover:underline"
          >
            Get one on TMDb
          </a>
          . Keys are stored encrypted.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <Label htmlFor="tmdb-key">TMDb API key (v3)</Label>
            {status?.tmdbConfigured && <Badge variant="success">configured</Badge>}
          </div>
          <Input
            id="tmdb-key"
            type="password"
            placeholder={status?.tmdbConfigured ? "•••••••• (saved)" : "TMDb API key"}
            value={tmdbKey}
            onChange={(e) => setTmdbKey(e.target.value)}
          />
        </div>
        {status && <PosterLanguages status={status} />}
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <Label htmlFor="mdblist-key">MDBList API key</Label>
            {status?.mdblistConfigured && <Badge variant="success">configured</Badge>}
          </div>
          <Input
            id="mdblist-key"
            type="password"
            placeholder={status?.mdblistConfigured ? "•••••••• (saved)" : "MDBList API key"}
            value={mdblistKey}
            onChange={(e) => setMdblistKey(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Optional, and free. Lets you search MDBList and follow the lists in your account,
            including the ones you added there from IMDb, Trakt or Letterboxd. On Jellyfin it also
            brings IMDb and Rotten Tomatoes audience scores to your badges. Find it at the bottom of{" "}
            <a
              href="https://mdblist.com/preferences/"
              target="_blank"
              rel="noreferrer"
              className="text-primary underline-offset-2 hover:underline"
            >
              your MDBList preferences
            </a>
            .
          </p>
        </div>
        <div className="space-y-1.5">
          <div className="flex items-center gap-2">
            <Label htmlFor="mediux-token">MediUX API token</Label>
            {status?.mediuxTokenConfigured && <Badge variant="success">configured</Badge>}
          </div>
          <Input
            id="mediux-token"
            type="password"
            placeholder={status?.mediuxTokenConfigured ? "•••••••• (saved)" : "MediUX token"}
            value={mediuxToken}
            onChange={(e) => setMediuxToken(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Optional. Browsing and applying sets works without one.
          </p>
        </div>
        <ErrorNote error={save.error} />
        {save.isSuccess && (
          <p className="flex items-center gap-2 text-sm text-success">
            <CheckCircle2 className="h-4 w-4" /> Saved
          </p>
        )}
        <Button
          loading={save.isPending}
          disabled={!tmdbKey && !mdblistKey && !mediuxToken}
          onClick={() => save.mutate()}
        >
          Save keys
        </Button>
      </CardContent>
    </Card>
  );
}

/**
 * Which languages the TMDb poster tab offers. The first language and textless
 * posters are listed first; the rest follow in order as fallbacks.
 */
function PosterLanguages({ status }: { status: IntegrationsStatus }) {
  const qc = useQueryClient();
  const saved = status.posterLanguages.join(", ");
  const [text, setText] = React.useState(saved);
  const [textless, setTextless] = React.useState(status.posterIncludeTextless);
  React.useEffect(() => setText(saved), [saved]);
  React.useEffect(() => setTextless(status.posterIncludeTextless), [status.posterIncludeTextless]);

  const languages = text
    .split(/[\s,]+/)
    .map((l) => l.trim().toLowerCase())
    .filter(Boolean);
  const invalid = languages.filter((l) => !/^[a-z]{2}$/.test(l));
  const dirty =
    languages.join(",") !== status.posterLanguages.join(",") ||
    textless !== status.posterIncludeTextless;

  const save = useMutation({
    mutationFn: () =>
      api<IntegrationsStatus>("/api/settings/integrations", {
        method: "PUT",
        body: JSON.stringify({ posterLanguages: languages, posterIncludeTextless: textless }),
      }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["integrations"] });
      qc.invalidateQueries({ queryKey: ["artwork"] });
    },
  });

  return (
    <div className="space-y-1.5 rounded-2xl border border-border/60 bg-secondary/20 p-3">
      <Label htmlFor="poster-langs">TMDb poster languages</Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id="poster-langs"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="en"
          className="max-w-[14rem]"
        />
        <Check checked={textless} onChange={setTextless}>
          Include textless posters
        </Check>
        <Button
          size="sm"
          variant="outline"
          loading={save.isPending}
          disabled={!dirty || languages.length === 0 || invalid.length > 0}
          onClick={() => save.mutate()}
        >
          Save
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Two-letter language codes, the one you like best first, like <code>fr, en</code>. The TMDb
        tab starts with your first language and textless posters, then the others in order.
      </p>
      <ErrorNote
        error={invalid.length > 0 ? `Not a two-letter code: ${invalid.join(", ")}` : save.error}
      />
      {save.isSuccess && !dirty && <p className="text-xs text-success">Saved</p>}
    </div>
  );
}

function MediuxImportCard() {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Import a MediUX set</CardTitle>
        <CardDescription>
          On any{" "}
          <a
            href="https://mediux.io"
            target="_blank"
            rel="noreferrer"
            className="text-primary underline-offset-2 hover:underline"
          >
            mediux.io
          </a>{" "}
          set page, choose “Copy YAML” and paste it here. To browse and apply sets without copying
          anything, use the MediUX tab when you change a poster.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <MediuxImportPanel />
      </CardContent>
    </Card>
  );
}

function AccountCard() {
  const [current, setCurrent] = React.useState("");
  const [next, setNext] = React.useState("");
  const [confirm, setConfirm] = React.useState("");

  const change = useMutation({
    mutationFn: () => {
      if (next !== confirm) throw new Error("The new passwords don’t match.");
      return api("/api/auth/password", {
        method: "POST",
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
    },
    onSuccess: () => {
      setCurrent("");
      setNext("");
      setConfirm("");
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Account</CardTitle>
        <CardDescription>Change the password you use to sign in to MetaMagic.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="pw-current">Current password</Label>
          <Input
            id="pw-current"
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
          />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="pw-next">New password</Label>
            <Input
              id="pw-next"
              type="password"
              autoComplete="new-password"
              value={next}
              onChange={(e) => setNext(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pw-confirm">Confirm new password</Label>
            <Input
              id="pw-confirm"
              type="password"
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
            />
          </div>
        </div>
        <ErrorNote error={change.error} />
        {change.isSuccess && (
          <p className="flex items-center gap-2 text-sm text-success">
            <CheckCircle2 className="h-4 w-4" /> Password changed
          </p>
        )}
        <Button
          loading={change.isPending}
          disabled={!current || !next || !confirm}
          onClick={() => change.mutate()}
        >
          Change password
        </Button>
      </CardContent>
    </Card>
  );
}
