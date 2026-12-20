export default function Template({ children }: { children: React.ReactNode }) {
  // The wrapper only fades: a transform here would become the containing block
  // for fixed-position overlays. The page body (not the sticky top bar) rises.
  return <div className="animate-fade-in [&_main>*:not(header)]:animate-fade-in-up">{children}</div>;
}
