import * as React from "react";
import { cn } from "@/lib/utils";

/** A round button that is on or off: filters, tabs and picks. */
export function Pill({
  on,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { on: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      className={cn(
        "inline-flex h-8 shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3.5 text-[13px]",
        "transition-[border-color,color,transform] duration-300 ease-[var(--spring)] active:scale-[0.96] active:duration-75 disabled:opacity-50",
        on
          ? "border-foreground/80 text-foreground"
          : "border-border text-muted-foreground hover:border-foreground/30 hover:text-foreground",
        className,
      )}
      {...props}
    />
  );
}
