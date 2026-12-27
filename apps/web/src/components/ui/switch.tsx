import { cn } from "@/lib/utils";

/** On or off, applied right away. */
export function Switch({
  on,
  onChange,
  label,
  disabled,
  className,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
  label: string;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!on)}
      className={cn(
        "relative h-6 w-11 shrink-0 rounded-full border transition-colors duration-300 disabled:opacity-50",
        // A bigger target for fingers than the switch looks.
        "after:absolute after:-inset-2.5",
        on ? "border-primary bg-primary" : "border-border bg-secondary",
        className,
      )}
    >
      <span
        className={cn(
          "absolute left-0.5 top-0.5 h-[18px] w-[18px] rounded-full transition-transform duration-300 ease-[var(--spring)]",
          on ? "translate-x-5 bg-primary-foreground" : "bg-muted-foreground",
        )}
      />
    </button>
  );
}
