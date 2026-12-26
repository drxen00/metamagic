"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Server, Unplug, XCircle } from "lucide-react";
import { GoldDollar } from "@/components/shell/gold-dollar";
import { DONATE_URL } from "@/components/shell/app-bar";
import type {
  AutomationSettings,
  ConnectionStatus,
  IntegrationsStatus,
  LibrarySection,
  PlexServerInfo,
} from "@metamagic/shared";
import { api } from "@/lib/api";
import { Topbar } from "@/components/shell/topbar";
import { MediuxImportPanel } from "@/components/library/mediux-import-panel";
import { ArrSettingsCards } from "@/components/settings/arr-settings";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

interface TestResult {
  server: PlexServerInfo;
  sections: LibrarySection[];
}

export default function SettingsPage() {
  const qc = useQueryClient();
  const { data: connection } = useQuery({
    queryKey: ["connection"],
    queryFn: () => api<ConnectionStatus>("/api/settings/connection"),
  });

  const [url, setUrl] = React.useState("");
  const [token, setToken] = React.useState("");
  const [testResult, setTestResult] = React.useState<TestResult | null>(null);

  React.useEffect(() => {
    if (connection?.url) setUrl(connection.url);
  }, [connection?.url]);

  const test = useMutation({
    mutationFn: () =>
      api<TestResult>("/api/settings/connection/test", {
        method: "POST",
        body: JSON.stringify({ url, token }),
      }),
    onSuccess: setTestResult,
    onMutate: () => setTestResult(null),
  });

  const save = useMutation({
    mutationFn: () =>
      api<ConnectionStatus>("/api/settings/connection", {
        method: "PUT",
        body: JSON.stringify({ url, token }),
      }),
    onSuccess: () => {
      setToken("");
      setTestResult(null);
      qc.invalidateQueries();
    },
  });

  const disconnect = useMutation({
    mutationFn: () => api<ConnectionStatus>("/api/settings/connection", { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries(),
  });

  return (
    <main>
      <Topbar title="Settings" />
      <div className="max-w-2xl space-y-6 p-4 md:p-8">
        {connection?.connected && (
          <Card className="ember-fill border-transparent text-white">
            <CardContent className="flex items-center justify-between gap-4 p-5">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15">
                  <Server className="h-5 w-5 text-white" />
                </div>
                <div>
                  <p className="font-medium">{connection.server?.name ?? "Plex Server"}</p>
                  <p className="text-xs text-white/75">
                    {connection.url} · v{connection.server?.version}
                  </p>
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                className="border-white/30 text-white hover:bg-white/15"
                loading={disconnect.isPending}
                onClick={() => disconnect.mutate()}
              >
                <Unplug className="h-3.5 w-3.5" /> Disconnect
              </Button>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Plex connection</CardTitle>
            <CardDescription>
              Your token is encrypted at rest with AES-256-GCM and never sent to the browser.{" "}
              <a
                className="text-primary underline-offset-2 hover:underline"
                href="https://support.plex.tv/articles/204059436-finding-an-authentication-token-x-plex-token/"
                target="_blank"
                rel="noreferrer"
              >
                How to find your token
              </a>
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="plex-url">Server URL</Label>
              <Input
                id="plex-url"
                placeholder="http://192.168.1.10:32400"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="plex-token">Plex Token</Label>
              <Input
                id="plex-token"
                type="password"
                placeholder={connection?.connected ? "•••••••• (saved)" : "Your Plex token"}
                value={token}
                onChange={(e) => setToken(e.target.value)}
              />
            </div>

            {test.isError && (
              <p className="flex items-center gap-2 text-sm text-destructive">
                <XCircle className="h-4 w-4 shrink-0" /> {(test.error as Error).message}
              </p>
            )}
            {save.isError && (
              <p className="flex items-center gap-2 text-sm text-destructive">
                <XCircle className="h-4 w-4 shrink-0" /> {(save.error as Error).message}
              </p>
            )}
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
            {save.isSuccess && !testResult && (
              <p className="flex items-center gap-2 text-sm text-success">
                <CheckCircle2 className="h-4 w-4" /> Connection saved.
              </p>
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
        <ArrSettingsCards />
        <AutomationsCard />
        <MediuxImportCard />
        <AccountCard />
        <SupportCard />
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
          MetaMagic is built and maintained by one person, and it&apos;s free. If it&apos;s made
          your Plex library nicer to live with, you can chip in to keep it going.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <a href={DONATE_URL} target="_blank" rel="noreferrer">
          <Button variant="outline">
            <GoldDollar className="h-4 w-4" /> Buy me a coffee
          </Button>
        </a>
      </CardContent>
    </Card>
  );
}

function IntegrationsCard() {
  const qc = useQueryClient();
  const [tmdbKey, setTmdbKey] = React.useState("");
  const [mediuxToken, setMediuxToken] = React.useState("");

  const { data: status } = useQuery({
    queryKey: ["integrations"],
    queryFn: () => api<IntegrationsStatus>("/api/settings/integrations"),
  });

  const save = useMutation({
    mutationFn: () => {
      const body: Record<string, string> = {};
      if (tmdbKey) body.tmdbApiKey = tmdbKey;
      if (mediuxToken) body.mediuxToken = mediuxToken;
      return api<IntegrationsStatus>("/api/settings/integrations", {
        method: "PUT",
        body: JSON.stringify(body),
      });
    },
    onSuccess: () => {
      setTmdbKey("");
      setMediuxToken("");
      qc.invalidateQueries({ queryKey: ["integrations"] });
    },
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Integrations</CardTitle>
        <CardDescription>
          Keys are encrypted at rest. A free TMDb API key turns on the TMDb tab in the poster
          picker —{" "}
          <a
            href="https://www.themoviedb.org/settings/api"
            target="_blank"
            rel="noreferrer"
            className="text-primary underline-offset-2 hover:underline"
          >
            get one here
          </a>
          .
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
            <Label htmlFor="mediux-token">MediUX API token</Label>
            {status?.mediuxTokenConfigured && <Badge variant="success">configured</Badge>}
            <span className="text-xs text-muted-foreground">
              optional — their API is invite-only beta; set import below works without it
            </span>
          </div>
          <Input
            id="mediux-token"
            type="password"
            placeholder={status?.mediuxTokenConfigured ? "•••••••• (saved)" : "MediUX token"}
            value={mediuxToken}
            onChange={(e) => setMediuxToken(e.target.value)}
          />
        </div>
        {save.isError && (
          <p className="flex items-center gap-2 text-sm text-destructive">
            <XCircle className="h-4 w-4 shrink-0" /> {(save.error as Error).message}
          </p>
        )}
        {save.isSuccess && (
          <p className="flex items-center gap-2 text-sm text-success">
            <CheckCircle2 className="h-4 w-4" /> Saved.
          </p>
        )}
        <Button
          loading={save.isPending}
          disabled={!tmdbKey && !mediuxToken}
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
        <label className="flex items-center gap-1.5 text-sm">
          <input
            type="checkbox"
            checked={textless}
            onChange={(e) => setTextless(e.target.checked)}
            className="accent-[hsl(var(--primary))]"
          />
          Include textless posters
        </label>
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
        Two-letter language codes, most preferred first — e.g. <code>fr, en</code>. The TMDb tab
        lists your first language and textless posters first, then each fallback language.
      </p>
      {invalid.length > 0 && (
        <p className="text-xs text-destructive">
          Not a two-letter code: {invalid.join(", ")}
        </p>
      )}
      {save.isError && (
        <p className="text-xs text-destructive">{(save.error as Error).message}</p>
      )}
      {save.isSuccess && !dirty && <p className="text-xs text-success">Saved.</p>}
    </div>
  );
}

function AutomationsCard() {
  const qc = useQueryClient();

  const { data: settings } = useQuery({
    queryKey: ["automations"],
    queryFn: () => api<AutomationSettings>("/api/settings/automations"),
  });

  const update = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<AutomationSettings>("/api/settings/automations", {
        method: "PUT",
        body: JSON.stringify(body),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["automations"] }),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Automations</CardTitle>
        <CardDescription>
          Rules and preset automations run on a schedule in the background. Pause everything here.
          Discord notifications are set in the Discord card above.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex items-center justify-between gap-4 rounded-2xl border border-border/60 bg-secondary/20 px-3 py-2.5">
          <div>
            <p className="text-sm font-medium">
              {settings?.paused ? "Automations paused" : "Automations running"}
            </p>
            <p className="text-xs text-muted-foreground">
              {settings?.paused
                ? "Scheduled rules won't fire until you resume."
                : "Scheduled rules run automatically."}
            </p>
          </div>
          <Button
            variant={settings?.paused ? "default" : "outline"}
            size="sm"
            loading={update.isPending}
            onClick={() => update.mutate({ paused: !settings?.paused })}
          >
            {settings?.paused ? "Resume" : "Pause all"}
          </Button>
        </div>
      </CardContent>
    </Card>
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
          set page, hit “Copy YAML” and paste it here. To browse and apply sets without copying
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
  const [error, setError] = React.useState<string | null>(null);

  const change = useMutation({
    mutationFn: () => {
      if (next !== confirm) throw new Error("New passwords don't match.");
      return api("/api/auth/password", {
        method: "POST",
        body: JSON.stringify({ currentPassword: current, newPassword: next }),
      });
    },
    onSuccess: () => {
      setCurrent("");
      setNext("");
      setConfirm("");
      setError(null);
    },
    onError: (e) => setError((e as Error).message),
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
        {error && (
          <p className="flex items-center gap-2 text-sm text-destructive">
            <XCircle className="h-4 w-4 shrink-0" /> {error}
          </p>
        )}
        {change.isSuccess && !error && (
          <p className="flex items-center gap-2 text-sm text-success">
            <CheckCircle2 className="h-4 w-4" /> Password changed.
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
