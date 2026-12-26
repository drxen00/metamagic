"use client";

import * as React from "react";
import { CheckCircle2, Loader2, XCircle } from "lucide-react";
import { useJob } from "@/lib/use-job";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";

/** The lines a job wrote. A live one keeps the newest in view, unless you scrolled up to read. */
export function Transcript({
  log,
  live,
  className,
}: {
  log: string[];
  live?: boolean;
  className?: string;
}) {
  const ref = React.useRef<HTMLDivElement>(null);
  const following = React.useRef(true);
  React.useEffect(() => {
    if (live && following.current) ref.current?.scrollTo(0, ref.current.scrollHeight);
  }, [live, log.length]);

  if (log.length === 0) return null;
  return (
    <div
      ref={ref}
      onScroll={(e) => {
        const el = e.currentTarget;
        following.current = el.scrollHeight - el.scrollTop - el.clientHeight < 16;
      }}
      className={cn(
        "max-h-56 overflow-y-auto rounded-md bg-background/60 p-2 font-mono text-xs leading-relaxed",
        className,
      )}
    >
      {log.map((line, i) => (
        <p
          key={i}
          className={
            line.startsWith("✗")
              ? "text-destructive"
              : line.startsWith("✓")
                ? "text-success"
                : "text-muted-foreground"
          }
        >
          {line}
        </p>
      ))}
    </div>
  );
}

/** Follows a background job: what it is doing now, and everything it did so far. */
export function JobLog({
  jobId,
  onFinished,
  doneLabel = "Finished",
}: {
  jobId: string;
  onFinished?: () => void;
  doneLabel?: string;
}) {
  const job = useJob(jobId);
  const finished = !!job && job.status !== "running";
  // Always the newest callback, called once. (Next's own React has no useEffectEvent.)
  const announce = React.useRef(onFinished);
  React.useEffect(() => {
    announce.current = onFinished;
  });
  React.useEffect(() => {
    if (finished) announce.current?.();
  }, [finished]);

  return (
    <div className="space-y-2 rounded-2xl border border-border/60 bg-secondary/30 p-3">
      <p className="flex items-center gap-2 text-sm font-medium" role="status">
        {!finished ? (
          <>
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary" />
            {job?.current ?? "Working…"}
          </>
        ) : job.status === "error" ? (
          <>
            <XCircle className="h-4 w-4 shrink-0 text-destructive" /> {job.error}
          </>
        ) : (
          <>
            <CheckCircle2 className="h-4 w-4 shrink-0 text-success" /> {doneLabel}
          </>
        )}
      </p>
      <Transcript log={job?.log ?? []} live />
    </div>
  );
}

/** A job in a window of its own. It keeps running when the window is closed. */
export function JobDialog({
  jobId,
  title,
  onClose,
  ...log
}: {
  jobId: string | null;
  title: string;
  onClose: () => void;
  onFinished?: () => void;
  doneLabel?: string;
}) {
  return (
    <Dialog open={!!jobId} onClose={onClose} title={title} className="max-w-2xl">
      {jobId && <JobLog jobId={jobId} {...log} />}
      <div className="mt-4 flex justify-end">
        <Button variant="outline" onClick={onClose}>
          Close
        </Button>
      </div>
    </Dialog>
  );
}
