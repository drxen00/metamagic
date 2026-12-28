/** Whether a tile's panel is open. */
export interface Panel {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/** The part of an explanation to read first. */
export const B = ({ children }: { children: React.ReactNode }) => (
  <strong className="font-medium text-foreground">{children}</strong>
);

/** A link to another site. */
export const A = ({ href, children }: { href: string; children: React.ReactNode }) => (
  <a href={href} target="_blank" rel="noreferrer" className="text-primary underline-offset-2 hover:underline">
    {children}
  </a>
);
