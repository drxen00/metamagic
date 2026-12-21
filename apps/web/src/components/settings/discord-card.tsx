"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CheckCircle2, ChevronDown, MessageSquare, XCircle } from "lucide-react";
import type { DiscordEvents, DiscordSettings } from "@metamagic/shared";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";

const EVENT_ROWS: { key: keyof DiscordEvents; label: string; hint: string }[] = [
  { key: "rules", label: "Rule runs", hint: "Scheduled or manual rules that changed something" },
  { key: "mediuxSync", label: "MediUX auto-sync", hint: "Tracked collections and shows syncing, and why" },
  { key: "mediuxApply", label: "MediUX set applied", hint: "A MediUX set applied from a picker" },
  { key: "collections", label: "Collection changes", hint: "Collections created, updated or deleted" },
  { key: "overlays", label: "Overlays", hint: "Overlay apply and restore" },
  { key: "artwork", label: "Poster and metadata changes", hint: "Poster, background and metadata edits" },
  { key: "downloads", label: "Download requests", hint: "Radarr and Sonarr add and search requests" },
];

/** Discord webhook plus a dropdown of which notification types ping it. Lives in Settings. */
export function DiscordCard() {
  const qc = useQueryClient();
  const [webhook, setWebhook] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  const { data } = useQuery({
    queryKey: ["discord"],
    queryFn: () => api<DiscordSettings>("/api/settings/discord"),
  });

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<DiscordSettings>("/api/settings/discord", { method: "PUT", body: JSON.stringify(body) }),
    onSuccess: () => {
      setWebhook("");
      setError(null);
      qc.invalidateQueries({ queryKey: ["discord"] });
    },
    onError: (e) => setError((e as Error).message),
  });

  const test = useMutation({
    mutationFn: () => api("/api/settings/discord/test", { method: "POST" }),
    onError: (e) => setError((e as Error).message),
    onMutate: () => setError(null),
  });

  const configured = data?.configured ?? false;
  const events = data?.events;

  return (
    <Card id="discord" className="scroll-mt-24">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-muted-foreground" /> Discord
          {configured && <Badge variant="success">configured</Badge>}
        </CardTitle>
        <CardDescription>
          Paste a channel webhook URL (Server Settings → Integrations → Webhooks) and MetaMagic posts
          updates there. Everything also appears on the Activity page.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="discord-webhook">Webhook URL</Label>
          <Input
            id="discord-webhook"
            type="password"
            placeholder={configured ? "•••••••• (saved)" : "https://discord.com/api/webhooks/…"}
            value={webhook}
            onChange={(e) => setWebhook(e.target.value)}
          />
        </div>

        <div className="space-y-1.5">
          <Label>Notify on</Label>
          <EventsDropdown
            events={events}
            disabled={!configured}
            busy={save.isPending}
            onToggle={(key, on) => save.mutate({ events: { [key]: on } })}
          />
          {!configured && (
            <p className="text-xs text-muted-foreground">Save a webhook first to pick notifications.</p>
          )}
        </div>

        {error && (
          <p className="flex items-center gap-2 text-sm text-destructive">
            <XCircle className="h-4 w-4 shrink-0" /> {error}
          </p>
        )}
        {test.isSuccess && !error && (
          <p className="flex items-center gap-2 text-sm text-success">
            <CheckCircle2 className="h-4 w-4" /> Test message sent.
          </p>
        )}

        <div className="flex flex-wrap gap-2">
          <Button
            loading={save.isPending && save.variables?.webhookUrl !== undefined}
            disabled={!webhook.trim()}
            onClick={() => save.mutate({ webhookUrl: webhook.trim() })}
          >
            Save webhook
          </Button>
          <Button variant="outline" loading={test.isPending} disabled={!configured} onClick={() => test.mutate()}>
            Send test
          </Button>
          {configured && (
            <Button variant="ghost" onClick={() => save.mutate({ webhookUrl: "" })}>
              Remove
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

function EventsDropdown({
  events,
  disabled,
  busy,
  onToggle,
}: {
  events: DiscordEvents | undefined;
  disabled: boolean;
  busy: boolean;
  onToggle: (key: keyof DiscordEvents, on: boolean) => void;
}) {
  const [open, setOpen] = React.useState(false);
  const chosen = EVENT_ROWS.filter((r) => events?.[r.key]);

  React.useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);
  React.useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  const summary =
    chosen.length === 0
      ? "Nothing yet"
      : chosen.length === EVENT_ROWS.length
        ? "All notification types"
        : chosen.length <= 2
          ? chosen.map((r) => r.label).join(", ")
          : `${chosen.length} of ${EVENT_ROWS.length} types`;

  return (
    <div className="relative">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex h-9 w-full items-center justify-between gap-2 rounded-lg border border-input bg-background px-3 text-sm transition-colors hover:border-foreground/30 disabled:opacity-50"
      >
        <span className={cn("truncate", chosen.length === 0 && "text-muted-foreground")}>{summary}</span>
        <ChevronDown className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} aria-hidden />
          <div
            role="menu"
            className="animate-zoom-in absolute inset-x-0 top-11 z-50 origin-top rounded-2xl border border-border bg-popover p-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.5)]"
          >
            {EVENT_ROWS.map((row) => {
              const on = events?.[row.key] ?? false;
              return (
                <button
                  key={row.key}
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={on}
                  disabled={busy}
                  onClick={() => onToggle(row.key, !on)}
                  className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors hover:bg-secondary disabled:opacity-60"
                >
                  <span
                    className={cn(
                      "flex h-4.5 w-4.5 shrink-0 items-center justify-center rounded-md border transition-colors",
                      on ? "signal-fill border-transparent text-primary-foreground" : "border-foreground/30",
                    )}
                  >
                    {on && <Check className="h-3 w-3" strokeWidth={3} />}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm">{row.label}</span>
                    <span className="block text-xs text-muted-foreground">{row.hint}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </>
      )}
      {chosen.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {chosen.map((r) => (
            <Badge key={r.key} variant="secondary">
              {r.label}
            </Badge>
          ))}
        </div>
      )}
    </div>
  );
}
