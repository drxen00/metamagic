"use client";

import * as React from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ListVideo, Pause, Pencil, Play, Plus, RotateCw, Trash2 } from "lucide-react";
import type { Rule } from "@metamagic/shared";
import { api } from "@/lib/api";
import { useServer } from "@/lib/use-server";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { LoadError } from "@/components/ui/error-note";
import { Skeleton } from "@/components/ui/skeleton";
import { AutomationTile, listed } from "./automation-tile";
import { JobDialog } from "./job-log";
import { RuleDialog, SourceIcon, sourceName } from "./rule-dialog";

const SCHEDULE_LABEL: Record<string, string> = {
  manual: "only when you run it",
  hourly: "every hour",
  daily: "every day",
  weekly: "every week",
};

/** Collections that follow a list. Each list has its own switch, in the panel. */
export function ListsTile() {
  const qc = useQueryClient();
  const { name: server } = useServer();
  const [open, setOpen] = React.useState(false);
  const [dialogOpen, setDialogOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<Rule | undefined>();
  const [confirmDelete, setConfirmDelete] = React.useState<Rule | null>(null);
  const [runJobId, setRunJobId] = React.useState<string | null>(null);
  const [runningRule, setRunningRule] = React.useState<string | null>(null);

  const { data: rules, error, refetch } = useQuery({
    queryKey: ["rules"],
    queryFn: () => api<Rule[]>("/api/rules"),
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

  if (!rules) {
    return error ? (
      <LoadError error={error} onRetry={refetch} />
    ) : (
      <Skeleton data-tile className="h-32 rounded-3xl" />
    );
  }
  const following = rules.filter((r) => r.enabled && r.schedule !== "manual");

  return (
    <>
      <AutomationTile
        icon={ListVideo}
        title="Collections from lists"
        short="Follow an MDBList or TMDb list, a film series or a keyword"
        status={following.length ? listed(following.map((r) => r.collectionTitle)) : "None checked by itself"}
        todo={rules.length ? undefined : "Add a list to start"}
        on={following.length > 0}
        failed={following.filter((r) => r.lastResult?.startsWith("Error")).length}
        words={["IMDb", "Trakt", "Letterboxd", ...rules.flatMap((r) => [r.collectionTitle, sourceName(r.source)])]}
        about={`Follow a list from MDBList or TMDb, a film series or a keyword. The collection changes along with it, and titles join when they arrive in ${server}.`}
        error={runNow.error ?? toggleEnabled.error}
        open={open}
        onOpenChange={setOpen}
        actions={
          <Button
            onClick={() => {
              setEditing(undefined);
              setDialogOpen(true);
            }}
          >
            <Plus className="h-4 w-4" /> Add a list
          </Button>
        }
      >
        {rules.length > 0 && (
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
      </AutomationTile>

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
          The collection “{confirmDelete?.collectionTitle}” stays in {server} as it is now. It just
          won’t change with the list anymore.
        </p>
      </ConfirmDialog>
    </>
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
