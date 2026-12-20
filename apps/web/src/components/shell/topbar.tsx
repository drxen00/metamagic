import type * as React from "react";

/** Page title and the page's own actions. The app bar above holds navigation. */
export function Topbar({ title, actions }: { title: string; actions?: React.ReactNode }) {
  return (
    <header className="flex min-h-9 flex-wrap items-center justify-between gap-3 px-4 pt-6 md:px-8 md:pt-8">
      <h1
        key={title}
        className="animate-rise-in truncate text-2xl font-medium tracking-[-0.02em] md:text-[32px]"
      >
        {title}
      </h1>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </header>
  );
}
