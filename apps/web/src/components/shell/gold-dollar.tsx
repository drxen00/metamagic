import * as React from "react";
import { cn } from "@/lib/utils";

/**
 * A metallic gold "$" for the donation link. The colors are fixed hex values
 * (not theme variables) so it stays gold under every theme.
 */
export function GoldDollar({ className }: { className?: string }) {
  const id = React.useId().replace(/:/g, "");
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={cn("drop-shadow-[0_0_3px_rgba(212,160,23,0.45)]", className)}
    >
      <defs>
        {/* Bright highlight → deep gold → highlight again reads as polished metal. */}
        <linearGradient id={`gold-${id}`} x1="4" y1="2" x2="20" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#FFF6C8" />
          <stop offset="0.28" stopColor="#F5C842" />
          <stop offset="0.5" stopColor="#B8860B" />
          <stop offset="0.72" stopColor="#F7D774" />
          <stop offset="1" stopColor="#9A6B05" />
        </linearGradient>
      </defs>
      {/* Dark bronze edge underneath, polished gold on top: a struck-coin bevel. */}
      <g stroke="#6B4A00" strokeWidth={3.6}>
        <line x1="12" x2="12" y1="2" y2="22" />
        <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
      </g>
      <g stroke={`url(#gold-${id})`} strokeWidth={2.2}>
        <line x1="12" x2="12" y1="2" y2="22" />
        <path d="M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
      </g>
    </svg>
  );
}
