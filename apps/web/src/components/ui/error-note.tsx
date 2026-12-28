import Link from "next/link";
import { TriangleAlert, Unplug, XCircle } from "lucide-react";
import { ApiRequestError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { Button, buttonClass } from "./button";
import { EmptyState } from "./empty-state";

/** What went wrong, next to the control that caused it. Nothing without an error. */
export function ErrorNote({ error, className }: { error?: Error | string | null; className?: string }) {
  if (!error) return null;
  return (
    <p role="alert" className={cn("flex items-start gap-2 text-sm text-destructive", className)}>
      <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
      <span className="min-w-0 break-words">{typeof error === "string" ? error : error.message}</span>
    </p>
  );
}

/** Stands in for content that couldn't be loaded, so an error never reads as "you have none". */
export function LoadError({
  error,
  onRetry,
  className,
}: {
  error: Error;
  onRetry: () => void;
  className?: string;
}) {
  // 428 is how the API says that no server has been connected yet.
  if (error instanceof ApiRequestError && error.status === 428) {
    return (
      <EmptyState
        icon={Unplug}
        title="No media server is connected yet"
        description="Add your Plex or Jellyfin server in Settings to get started."
        action={
          <Link href="/settings" className={buttonClass({ className: "mt-1" })}>
            Open Settings
          </Link>
        }
        className={className}
      />
    );
  }
  return (
    <EmptyState
      icon={TriangleAlert}
      title="This didn’t load"
      description={error.message}
      action={
        <Button variant="outline" className="mt-1" onClick={onRetry}>
          Try again
        </Button>
      }
      className={className}
    />
  );
}
