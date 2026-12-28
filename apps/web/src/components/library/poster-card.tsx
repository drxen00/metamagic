"use client";

import { Check } from "lucide-react";
import type { MediaItem } from "@metamagic/shared";
import { cn, imageUrl } from "@/lib/utils";

interface PosterCardProps {
  item: MediaItem;
  selected?: boolean;
  selectionMode?: boolean;
  onClick: () => void;
  /** Left out where there is nothing to do with a selection. */
  onToggleSelect?: () => void;
}

export function PosterCard({ item, selected, selectionMode, onClick, onToggleSelect }: PosterCardProps) {
  const src = imageUrl(item.thumb, 300, 450);
  return (
    <div className="group relative">
      <button
        onClick={() => (selectionMode && onToggleSelect ? onToggleSelect() : onClick())}
        className={cn(
          "block w-full overflow-hidden rounded-lg border bg-secondary/40 shadow-[0_8px_20px_-10px_rgba(0,0,0,0.55)] transition-[border-color,box-shadow] duration-300 hover:shadow-[0_16px_32px_-12px_rgba(0,0,0,0.7)]",
          "aspect-[2/3]",
          selected
            ? "border-primary ring-2 ring-primary"
            : "border-border/60 hover:border-foreground/25",
        )}
      >
        {src ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={src}
            alt={item.title}
            loading="lazy"
            className={cn(
              "h-full w-full object-cover transition-opacity",
              selected && "opacity-80",
            )}
          />
        ) : (
          <div className="flex h-full items-center justify-center p-2 text-center text-xs text-muted-foreground">
            {item.title}
          </div>
        )}
      </button>

      {onToggleSelect && (
        <button
          onClick={(e) => {
            e.stopPropagation();
            onToggleSelect();
          }}
          aria-label={`${selected ? "Deselect" : "Select"} ${item.title}`}
          className={cn(
            "absolute left-2 top-2 flex h-6 w-6 items-center justify-center rounded-full border transition-[background-color,border-color,opacity,transform] duration-300 ease-[var(--spring)]",
            selected
              ? "scale-110 border-primary bg-primary text-primary-foreground"
              : "border-white/50 bg-black/50 text-transparent opacity-0 group-hover:opacity-100 focus-visible:text-white focus-visible:opacity-100 [@media(hover:none)]:opacity-100",
            selectionMode && "opacity-100",
          )}
        >
          <Check className="h-3.5 w-3.5" />
        </button>
      )}

      <div className="mt-2 px-0.5">
        <p className="truncate text-sm leading-tight">{item.title}</p>
        <p className="mt-0.5 font-mono text-xs tabular-nums text-muted-foreground">{item.year ?? " "}</p>
      </div>
    </div>
  );
}
