"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, CheckCircle2, ChevronDown, MessageSquare } from "lucide-react";
import { SERVER_KINDS, type DiscordEvents, type DiscordSettings } from "@metamagic/shared";
import { api } from "@/lib/api";
import { SERVER_NAMES, useServer } from "@/lib/use-server";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ErrorNote } from "@/components/ui/error-note";
import { Input, Label } from "@/components/ui/input";
import { Pill } from "@/components/ui/pill";
import { AutomationTile } from "@/components/rules/automation-tile";
import { B, type Panel } from "./text";

const EVENT_ROWS: { key: keyof DiscordEvents; label: string; hint: string }[] = [
  { key: "rules", label: "List changes", hint: "A list you follow that changed its collection, or needs your approval" },
  { key: "mediuxSync", label: "MediUX auto-sync", hint: "Tracked collections and shows syncing, and why" },
  { key: "mediuxApply", label: "MediUX set applied", hint: "A MediUX set applied from a picker" },
  { key: "collections", label: "Collection changes", hint: "Collections created, updated or deleted" },
  { key: "overlays", label: "Overlays", hint: "Overlay apply and restore" },
  { key: "artwork", label: "Poster and metadata changes", hint: "Poster, background and metadata edits" },
  { key: "downloads", label: "Download requests", hint: "Radarr and Sonarr add and search requests" },
];

/** Discord webhook plus a dropdown of which notification types ping it. Lives in Settings. */
export function DiscordTile(panel: Panel) {
  const qc = useQueryClient();
  const [webhook, setWebhook] = React.useState("");

  const { data, error } = useQuery({
    queryKey: ["discord"],
    queryFn: () => api<DiscordSettings>("/api/settings/discord"),
  });

  const save = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api<DiscordSettings>("/api/settings/discord", { method: "PUT", body: JSON.stringify(body) }),
    onMutate: () => {
      test.reset();
    },
    onSuccess: (next, body) => {
      if (body.webhookUrl !== undefined) setWebhook("");
      qc.setQueryData(["discord"], next);
    },
  });

  const test = useMutation({
    mutationFn: () => api("/api/settings/discord/test", { method: "POST" }),
    onMutate: () => {
      save.reset();
    },
  });

  const configured = data?.configured ?? false;
  const events = data?.events;
  const both = (useServer().connection?.servers.length ?? 0) > 1;

  const chosen = EVENT_ROWS.filter((r) => events?.[r.key]).length;
  const from = both ? SERVER_KINDS.filter((k) => data?.servers[k]).map((k) => SERVER_NAMES[k]) : [];

  return (
    <AutomationTile
      {...panel}
      icon={MessageSquare}
      title="Discord"
      short="Posts to your channel when something changes"
      status={configured ? `${chosen} of ${EVENT_ROWS.length} kinds of message${from.length ? `, from ${from.join(" and ")}` : ""}` : ""}
      todo={
        !data
          ? ""
          : !configured
            ? "Paste a webhook to start"
            : !chosen
              ? "Pick what to hear about"
              : both && !from.length
                ? "Pick a server to hear from"
                : undefined
      }
      on={configured && chosen > 0 && (!both || from.length > 0)}
      error={error}
      about={
        <>
          Paste a channel’s webhook URL and MetaMagic posts updates there. In Discord it’s under{" "}
          <B>Server settings, Integrations, Webhooks</B>. Everything also appears on the Activity page.
        </>
      }
    >
      <div className="space-y-4">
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
          <p className="text-sm font-medium leading-none">Notify on</p>
          <EventsDropdown
            events={events}
            disabled={!configured}
            busy={save.isPending}
            onToggle={(key, on) => save.mutate({ events: { [key]: on } })}
          />
          {!configured && (
            <p className="text-xs text-muted-foreground">Save a webhook first to pick notifications</p>
          )}
        </div>
        {both && (
          <div className="space-y-1.5">
            <p className="text-sm font-medium leading-none">From</p>
            <div className="flex gap-2" role="group" aria-label="Servers to notify about">
              {SERVER_KINDS.map((kind) => (
                <Pill
                  key={kind}
                  on={data?.servers[kind] ?? false}
                  disabled={!configured || save.isPending}
                  onClick={() => save.mutate({ servers: { [kind]: !data?.servers[kind] } })}
                >
                  {data?.servers[kind] && <Check className="h-3.5 w-3.5" />}
                  {SERVER_NAMES[kind]}
                </Pill>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">Every message says which server it’s about</p>
          </div>
        )}

        <ErrorNote error={save.error ?? test.error} />
        {test.isSuccess && (
          <p className="flex items-center gap-2 text-sm text-success">
            <CheckCircle2 className="h-4 w-4" /> Test message sent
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
      </div>
    </AutomationTile>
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
        aria-label={`Notify on: ${summary}`}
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
