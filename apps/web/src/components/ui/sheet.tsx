"use client";

import * as React from "react";
import { X } from "lucide-react";
import { cn } from "@/lib/utils";
import { MODAL_SHELL, modal, onEscape } from "./dialog";
import { Portal } from "./portal";

interface SheetProps {
  open: boolean;
  onClose: () => void;
  /** What the panel is about, for screen readers. */
  label?: string;
  children: React.ReactNode;
  className?: string;
}

/** Right-side slide-over panel (item detail drawer). */
export function Sheet({ open, onClose, label, children, className }: SheetProps) {
  return (
    <Portal>
      {/* Stays mounted while closed, so it can slide out. */}
      <dialog
        ref={open ? modal : null}
        aria-label={label}
        onCancel={onEscape(onClose)}
        className={cn(
          MODAL_SHELL,
          // The panel scrolls by itself. While it slides in, the shell must not.
          "z-[1300] block overflow-hidden",
          // No transition on the way in: what is still hidden can't take the focus.
          open ? "visible" : "invisible transition-[visibility] delay-300 duration-0",
        )}
      >
        <div
          className={cn(
            "absolute inset-0 bg-black/60 transition-opacity duration-300",
            open ? "opacity-100" : "opacity-0",
          )}
          onClick={onClose}
          aria-hidden
        />
        <div
          className={cn(
            "absolute inset-y-0 right-0 w-full max-w-lg overflow-y-auto overscroll-contain border-l border-border bg-card shadow-[-8px_0_32px_rgba(0,0,0,0.3)]",
            "transition-transform duration-300 ease-[var(--ease)]",
            open ? "translate-x-0" : "translate-x-full",
            className,
          )}
        >
          {/* The button goes too: while it's still there, React keeps the focus on it after closing. */}
          {open && (
            <>
              <button
                onClick={onClose}
                className="absolute right-4 top-4 z-10 rounded-lg bg-background/80 p-1.5 text-muted-foreground transition-colors hover:text-foreground"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
              {children}
            </>
          )}
        </div>
      </dialog>
    </Portal>
  );
}
