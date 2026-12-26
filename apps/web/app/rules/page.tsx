"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ListVideo, Pause, Pencil, Play, Plus, RotateCw, Trash2 } from "lucide-react";
import type { AutomationSettings, Rule } from "@metamagic/shared";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Topbar } from "@/components/shell/topbar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/dialog";
import { ErrorNote } from "@/components/ui/error-note";
import { Skeleton } from "@/components/ui/skeleton";
import { RuleDialog, SourceIcon, sourceName } from "@/components/rules/rule-dialog";
import { JobDialog } from "@/components/rules/job-log";
import { MediuxSyncPanel } from "@/components/rules/mediux-sync-panel";
import { PresetAutomations } from "@/components/rules/preset-automations-panel";

const SCHEDULE_LABEL: Record<string, string> = {
  manual: "only when you run it",
  hourly: "every hour",
  daily: "every day",
  weekly: "every week",
};

export default function RulesPage() {
  const qc = useQueryClient();
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<Rule | undefined>();
  const [confirmDelete, setConfirmDelete] = React.useState<Rule | null>(null);
  const [runJobId, setRunJobId] = React.useState<string | null>(null);
  const [runningRule, setRunningRule] = React.useState<string | null>(null);

  const { data: rules, isLoading, error } = useQuery({
    queryKey: ["rules"],
    queryFn: () => api<Rule[]>("/api/rules"),
  });

  const { data: automations } = useQuery({
    queryKey: ["automations"],
    queryFn: () => api<AutomationSettings>("/api/settings/automations"),
  });

  const toggleEnabled = useMutation({
    mutationFn: (rule: Rule) =>
      api(`/api/rules/${rule.id}`, {
        method: "PUT",
        body: JSON.stringify({ ...rule, enabled: !rule.enabled }),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["rules"] }),
  });

  const remove = useMutation({
    mutationFn: (rule: Rule) => api(`/api/rules/${rule.id}`, { method: "DELETE" }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["rules"] });
      setConfirmDelete(null);
    },
  });

  const runNow = useMutation({
    mutationFn: (rule: Rule) =>
      api<{ jobId: string }>(`/api/rules/${rule.id}/run`, { method: "POST" }),
    onSuccess: (data, rule) => {
      setRunJobId(data.jobId);
      setRunningRule(rule.name);
    },
  });

  return (
    <main>
      <Topbar title="Automations" />
      <div className="space-y-4 p-4 md:p-8">
        {automations?.paused && (
          <Card className="border-warning/40">
            <CardContent className="flex items-center gap-3 p-4 text-sm">
              <Pause className="h-4 w-4 shrink-0 text-warning" />
              Automations are paused, so nothing runs by itself. You can resume them in Settings.
            </CardContent>
          </Card>
        )}

        <MediuxSyncPanel />

        <Card>
          <CardHeader className="flex-row flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="flex items-center gap-2">
                <ListVideo className="h-4 w-4 text-muted-foreground" /> Collections from lists
              </CardTitle>
              <CardDescription className="mt-1 max-w-2xl">
                Follow a list from MDBList or TMDb, a film series or a keyword. The collection
                changes along with it, and titles join when they arrive in Plex.
              </CardDescription>
            </div>
            <Button
              onClick={() => {
                setEditing(undefined);
                setDialogOpen(true);
              }}
            >
              <Plus className="h-4 w-4" /> Add a list
            </Button>
          </CardHeader>
          {(isLoading || error || !!rules?.length) && (
            <CardContent>
              {isLoading ? (
                <Skeleton className="h-16 rounded-xl" />
              ) : !rules ? (
                <ErrorNote error={error} />
              ) : (
                <ul className="divide-y divide-border">
                  {rules.map((rule) => (
                    <RuleRow
                      key={rule.id}
                      rule={rule}
                      running={runNow.isPending && runNow.variables?.id === rule.id}
                      onRun={() => runNow.mutate(rule)}
                      onToggle={() => toggleEnabled.mutate(rule)}
                      onEdit={() => {
                        setEditing(rule);
                        setDialogOpen(true);
                      }}
                      onDelete={() => {
                        remove.reset();
                        setConfirmDelete(rule);
                      }}
                    />
                  ))}
                </ul>
              )}
              <ErrorNote error={runNow.error ?? toggleEnabled.error} className="mt-3" />
            </CardContent>
          )}
        </Card>

        <PresetAutomations />
      </div>

      <RuleDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        rule={editing}
        onCreated={(rule) => runNow.mutate(rule)}
      />

      <JobDialog
        jobId={runJobId}
        title={runningRule ?? "Running"}
        onClose={() => setRunJobId(null)}
        onFinished={() => {
          qc.invalidateQueries({ queryKey: ["rules"] });
          qc.invalidateQueries({ queryKey: ["runs"] });
          qc.invalidateQueries({ queryKey: ["collections"] });
        }}
      />

      <ConfirmDialog
        open={!!confirmDelete}
        onClose={() => setConfirmDelete(null)}
        title={`Stop following “${confirmDelete ? sourceName(confirmDelete.source) : ""}”?`}
        action="Stop following"
        loading={remove.isPending}
        error={remove.error}
        onConfirm={() => confirmDelete && remove.mutate(confirmDelete)}
      >
        <p>
          The collection “{confirmDelete?.collectionTitle}” stays in Plex as it is now. It just
          won’t change with the list anymore.
        </p>
      </ConfirmDialog>
    </main>
  );
}

function RuleRow({
  rule,
  running,
  onRun,
  onToggle,
  onEdit,
  onDelete,
}: {
  rule: Rule;
  running: boolean;
  onRun: () => void;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const from = sourceName(rule.source);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 first:pt-0 last:pb-0">
      <div className={cn("min-w-0 flex-1 basis-60", !rule.enabled && "opacity-60")}>
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
          <SourceIcon kind={rule.source.kind} className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="min-w-0 truncate">{rule.collectionTitle}</span>
          {!rule.enabled && <Badge variant="outline">off</Badge>}
          {rule.requireApproval && <Badge variant="secondary">asks first</Badge>}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {from !== rule.collectionTitle && `From “${from}”, `}
          {from === rule.collectionTitle
            ? `Checked ${SCHEDULE_LABEL[rule.schedule]}`
            : `checked ${SCHEDULE_LABEL[rule.schedule]}`}
          {rule.lastResult && ` · Last time: ${rule.lastResult}`}
        </p>
      </div>
      <div className="flex items-center gap-1">
        <Button size="sm" variant="outline" loading={running} onClick={onRun}>
          <RotateCw className="h-3.5 w-3.5" /> Run now
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={onToggle}
          title={rule.enabled ? "Turn off" : "Turn on"}
          aria-label={rule.enabled ? "Turn off" : "Turn on"}
        >
          {rule.enabled ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
        </Button>
        <Button size="sm" variant="ghost" onClick={onEdit} title="Edit" aria-label="Edit">
          <Pencil className="h-3.5 w-3.5" />
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={onDelete}
          title="Stop following"
          aria-label="Stop following"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </Button>
      </div>
    </li>
  );
}
