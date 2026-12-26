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
  children: React.ReactNode;
  className?: string;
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

export function Dialog({ open, onClose, title, children, className }: DialogProps) {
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
            className,
          )}
        >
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
