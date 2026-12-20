"use client";

import * as React from "react";

/** Tweens a number from its previous value to `target` (ease-out, ~0.8s). */
export function useCountUp(target: number | undefined, duration = 800): number | undefined {
  const [value, setValue] = React.useState<number | undefined>(undefined);
  const from = React.useRef(0);

  React.useEffect(() => {
    if (target === undefined) return;
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setValue(target);
      from.current = target;
      return;
    }
    const start = performance.now();
    const a = from.current;
    let raf = 0;
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - t, 4);
      setValue(Math.round(a + (target - a) * eased));
      if (t < 1) raf = requestAnimationFrame(tick);
      else from.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);

  return value;
}
