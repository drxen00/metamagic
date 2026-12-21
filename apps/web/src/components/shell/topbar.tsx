import type * as React from "react";

/**
 * Page title and the page's own actions. The app bar above holds navigation.
 * The same signal light as the dashboard gauge glows behind the title, and the
 * three-accent rule underneath ties every page to it.
 */
export function Topbar({ title, actions }: { title: string; actions?: React.ReactNode }) {
  return (
    <header className="relative isolate px-4 pt-6 md:px-8 md:pt-8">
      <div aria-hidden className="pointer-events-none absolute inset-x-0 -top-16 -z-10 h-64 overflow-hidden">
        <div className="signal-glow animate-signal-on absolute -left-10 top-6 h-48 w-[min(520px,90%)] rounded-full opacity-60" />
      </div>
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
        <h1
          key={title}
          className="animate-rise-in truncate text-2xl font-medium tracking-[-0.02em] md:text-[32px]"
        >
          {title}
        </h1>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      <div aria-hidden className="accent-rule animate-grow-x mt-5 h-0.5 rounded-full" />
    </header>
  );
}
