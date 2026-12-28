"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Clapperboard, DownloadCloud, Tv } from "lucide-react";
import type { ArrOptions, ArrSettings } from "@metamagic/shared";
import { api } from "@/lib/api";
import { useServer } from "@/lib/use-server";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ErrorNote } from "@/components/ui/error-note";
import { Check, Input, Label, NativeSelect } from "@/components/ui/input";
import { AutomationTile } from "@/components/rules/automation-tile";
import { B, type Panel } from "./text";

type Kind = "radarr" | "sonarr";

const KINDS = {
  radarr: { label: "Radarr", icon: Clapperboard, short: "Requests the movies a collection is missing", what: "movies a collection" },
  sonarr: { label: "Sonarr", icon: Tv, short: "Requests the seasons a show is missing", what: "seasons a show" },
} as const;

export function ArrTile({ kind, ...panel }: Panel & { kind: Kind }) {
  const { label, icon, short, what } = KINDS[kind];
  const qc = useQueryClient();
  const [url, setUrl] = React.useState("");
  const [apiKey, setApiKey] = React.useState("");

  const { data: settings, error: settingsError } = useQuery({
    queryKey: ["arr-settings"],
    queryFn: () => api<ArrSettings>("/api/settings/arr"),
  });
  const cfg = settings?.[kind];
  const configured = cfg?.configured ?? false;

  React.useEffect(() => {
    if (cfg?.url) setUrl((u) => u || cfg.url!);
  }, [cfg?.url]);

  const { data: options, error: optionsError } = useQuery({
    queryKey: ["arr-options", kind],
    queryFn: () => api<ArrOptions>(`/api/settings/arr/options?kind=${kind}`),
    enabled: configured && panel.open,
    retry: false,
  });

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api("/api/settings/arr", { method: "PUT", body: JSON.stringify({ kind, ...body }) }),
    onMutate: () => {
      test.reset();
    },
    onSuccess: () => {
      setApiKey("");
      qc.invalidateQueries({ queryKey: ["arr-settings"] });
      qc.invalidateQueries({ queryKey: ["arr-options", kind] });
    },
  });

  const test = useMutation({
    mutationFn: () =>
      api<{ version: string }>("/api/settings/arr/test", {
        method: "POST",
        body: JSON.stringify({ kind, url: url.trim() || undefined, apiKey: apiKey.trim() || undefined }),
      }),
    onMutate: () => {
      save.reset();
    },
  });

  const ready = !!cfg?.rootFolder && !!cfg?.qualityProfileId;
  return (
    <AutomationTile
      {...panel}
      icon={icon}
      title={label}
      short={short}
      status={configured ? `Connected, saves to ${cfg?.rootFolder}` : ""}
      todo={!settings ? "" : !configured ? "Not connected" : ready ? undefined : "Pick a folder and a quality profile"}
      on={configured && ready}
      error={settingsError}
      about={
        <>
          <B>Request the {what} is missing</B>, straight from MetaMagic. You find the API key in {label}{" "}
          under <B>Settings, General</B>.
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor={`${kind}-url`}>Server URL</Label>
            <Input
              id={`${kind}-url`}
              placeholder={`http://localhost:${kind === "radarr" ? "7878" : "8989"}`}
              value={url}
              onChange={(e) => setUrl(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor={`${kind}-key`}>API key</Label>
            <Input
              id={`${kind}-key`}
              type="password"
              placeholder={configured ? "•••••••• (saved)" : `In ${label}: Settings, General`}
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
            />
          </div>
        </div>

        {configured && options && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`${kind}-root`}>Root folder</Label>
              <NativeSelect
                id={`${kind}-root`}
                className="w-full"
                value={cfg?.rootFolder ?? ""}
                onChange={(e) => save.mutate({ rootFolder: e.target.value })}
              >
                <option value="" disabled>
                  Choose…
                </option>
                {options.rootFolders.map((r) => (
                  <option key={r.path} value={r.path}>
                    {r.path}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor={`${kind}-profile`}>Quality profile</Label>
              <NativeSelect
                id={`${kind}-profile`}
                className="w-full"
                value={cfg?.qualityProfileId ?? ""}
                onChange={(e) => save.mutate({ qualityProfileId: Number(e.target.value) })}
              >
                <option value="" disabled>
                  Choose…
                </option>
                {options.qualityProfiles.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </NativeSelect>
            </div>
          </div>
        )}

        {options && (!cfg?.rootFolder || !cfg?.qualityProfileId) && (
          <p className="text-xs text-warning">
            Pick a root folder and a quality profile, so requests know where downloads go.
          </p>
        )}
        <ErrorNote error={save.error ?? test.error ?? optionsError} />
        {test.data && (
          <p className="flex items-center gap-2 text-sm text-success">
            <CheckCircle2 className="h-4 w-4 shrink-0" /> Connected to {label} v{test.data.version}
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <Button
            loading={save.isPending && save.variables?.url !== undefined}
            disabled={!url.trim() || (!apiKey.trim() && !configured)}
            onClick={() => save.mutate({ url: url.trim(), ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}) })}
          >
            Save
          </Button>
          <Button
            variant="outline"
            loading={test.isPending}
            disabled={!url.trim() || (!apiKey.trim() && !configured)}
            onClick={() => test.mutate()}
          >
            Test connection
          </Button>
          {configured && (
            <Button
              variant="ghost"
              onClick={() => save.mutate({ url: "", apiKey: "" })}
            >
              Remove
            </Button>
          )}
        </div>
      </div>
    </AutomationTile>
  );
}

export function AutoRequestTile(panel: Panel) {
  const qc = useQueryClient();
  const { name: server } = useServer();
  const [ackOpen, setAckOpen] = React.useState(false);
  const [ack, setAck] = React.useState(false);

  const { data, error } = useQuery({
    queryKey: ["arr-settings"],
    queryFn: () => api<ArrSettings>("/api/settings/arr"),
  });
  const auto = data?.autoRequest ?? { enabled: false, acknowledged: false };
  const radarrReady =
    !!data?.radarr.configured && !!data?.radarr.rootFolder && !!data?.radarr.qualityProfileId;

  const save = useMutation({
    mutationFn: (body: { enabled: boolean; acknowledged?: boolean }) =>
      api("/api/settings/arr/auto-request", { method: "PUT", body: JSON.stringify(body) }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["arr-settings"] });
      setAckOpen(false);
      setAck(false);
    },
  });

  return (
    <>
      <AutomationTile
        {...panel}
        icon={DownloadCloud}
        title="Request missing movies by itself"
        short="New gaps in your collections go to Radarr on their own"
        status={auto.enabled ? "A few dozen a day at most" : "Off"}
        todo={data && !radarrReady ? "Connect Radarr first, with a folder and a quality profile" : undefined}
        on={auto.enabled && radarrReady}
        enabled={auto.enabled}
        onToggle={() =>
          auto.enabled ? save.mutate({ enabled: false }) : radarrReady ? setAckOpen(true) : undefined
        }
        error={(ackOpen ? null : save.error) ?? error}
        about={
          <>
            MetaMagic asks Radarr for the <B>released movies your {server} collections are missing</B>, each one once
            and a few dozen a day at most. Requesting one yourself always works.
          </>
        }
      >
        {data && !radarrReady && (
          <p className="text-sm text-warning">
            Connect Radarr first, and pick its root folder and quality profile.
          </p>
        )}
      </AutomationTile>

      <Dialog open={ackOpen} onClose={() => setAckOpen(false)} title="Request missing movies by itself?">
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">
            MetaMagic will add every released movie your {server} collections are missing to Radarr and search
            for it. Depending on your Radarr settings that can be a lot of downloads.
          </p>
          <Check checked={ack} onChange={setAck}>
            I understand this starts downloads in Radarr by itself
          </Check>
          <ErrorNote error={save.error} />
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setAckOpen(false)}>
              Cancel
            </Button>
            <Button
              disabled={!ack}
              loading={save.isPending}
              onClick={() => save.mutate({ enabled: true, acknowledged: true })}
            >
              Turn on
            </Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
