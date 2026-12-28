"use client";

import * as React from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "./button";
import { ErrorNote } from "./error-note";
import { Portal } from "./portal";

interface DialogProps {
  open: boolean;
  onClose: () => void;
  title: string;
  /** A picture whose colors fill the panel, see PosterGlow. */
  glow?: string;
  children: React.ReactNode;
  className?: string;
}

/** The panel's background: a poster blurred until only its colors are left. The panel needs `poster-glow`. */
export function PosterGlow({ src }: { src: string }) {
  return (
    <div key={src} aria-hidden className="animate-fade-in pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt="" className="poster-glow-image h-full w-full scale-125 object-cover" />
    </div>
  );
}

/**
 * Ref for a <dialog>. As a real modal the browser keeps focus inside it, puts
 * focus back afterwards, and lets Escape reach only the topmost one.
 */
export function modal(el: HTMLDialogElement) {
  el.showModal();
  el.querySelector<HTMLElement>("[data-autofocus]")?.focus();
  return () => el.close();
}

/** Escape. The target check skips the "cancel" a file input sends when no file was chosen. */
export const onEscape = (onClose: () => void) => (e: React.SyntheticEvent) => {
  if (e.target !== e.currentTarget) return;
  e.preventDefault();
  onClose();
};

/** The browser's own <dialog> look, undone: it only holds our backdrop and panel. */
export const MODAL_SHELL =
  "fixed inset-0 m-0 h-dvh max-h-none w-full max-w-none bg-transparent text-foreground backdrop:bg-transparent";

export function Dialog({ open, onClose, title, glow, children, className }: DialogProps) {
  if (!open) return null;
  return (
    <Portal>
      <dialog
        ref={modal}
        aria-label={title}
        onCancel={onEscape(onClose)}
        className={cn(MODAL_SHELL, "flex p-4")}
      >
        <div className="animate-fade-in fixed inset-0 bg-black/60" onClick={onClose} aria-hidden />
        <div
          className={cn(
            "animate-zoom-in relative m-auto w-full [animation-timing-function:var(--spring)] [animation-duration:0.4s] max-w-md rounded-2xl border border-border bg-popover p-6 shadow-[0_24px_64px_rgba(0,0,0,0.4)] max-sm:p-5",
            glow && "poster-glow",
            className,
          )}
        >
          {glow && (
            <div className="absolute inset-0 -z-10 rounded-[inherit]">
              <PosterGlow src={glow} />
            </div>
          )}
          <div className="mb-4 flex items-start justify-between gap-4">
            <h2 className="min-w-0 break-words text-lg font-medium">{title}</h2>
            <button
              onClick={onClose}
              className="-mr-1 rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              aria-label="Close"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          {children}
        </div>
      </dialog>
    </Portal>
  );
}

/** Asks first, and stays open with the reason when it didn't work. */
export function ConfirmDialog({
  action,
  destructive = true,
  loading,
  error,
  onConfirm,
  children,
  ...dialog
}: Omit<DialogProps, "className"> & {
  action: string;
  destructive?: boolean;
  loading?: boolean;
  error?: Error | null;
  onConfirm: () => void;
}) {
  return (
    <Dialog {...dialog}>
      <div className="space-y-3 text-sm text-muted-foreground">{children}</div>
      <ErrorNote error={error} className="mt-4" />
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="outline" onClick={dialog.onClose}>
          Cancel
        </Button>
        <Button
          variant={destructive ? "destructive" : "default"}
          loading={loading}
          onClick={onConfirm}
        >
          {action}
        </Button>
      </div>
    </Dialog>
  );
}
