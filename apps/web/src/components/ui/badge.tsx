import * as React from "react";
import { cn } from "@/lib/utils";

type Variant = "default" | "secondary" | "outline" | "success" | "destructive";

const variants: Record<Variant, string> = {
  default: "bg-primary/12 text-primary border-transparent",
  secondary: "bg-secondary text-secondary-foreground border-transparent",
  outline: "text-muted-foreground border-border",
  success: "bg-success/12 text-success border-transparent",
  destructive: "bg-destructive/12 text-destructive border-transparent",
};

export function Badge({
  className,
  variant = "default",
  ...props
}: React.HTMLAttributes<HTMLSpanElement> & { variant?: Variant }) {
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center gap-1 whitespace-nowrap rounded-md border px-1.5 text-xs font-medium",
        variants[variant],
        className,
      )}
      {...props}
    />
  );
}
