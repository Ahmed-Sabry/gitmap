import { useEffect, useRef, useState } from "react";
import type { LineageInfo } from "../types/gitmap";

export const SPOTLIGHT_MS = 150;

export function easeOutCubic(t: number): number {
  const u = 1 - Math.max(0, Math.min(1, t));
  return 1 - u * u * u;
}

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Eases the lineage spotlight in and out. While fading out it keeps returning the outgoing
 * lineage so the renderer still knows what was highlighted; switching straight from one lineage
 * to another swaps immediately at full strength.
 */
export function useSpotlightTransition(
  lineage: LineageInfo | null,
  durationMs = SPOTLIGHT_MS,
): { lineage: LineageInfo | null; progress: number } {
  const [shown, setShown] = useState<LineageInfo | null>(lineage);
  const [progress, setProgress] = useState(lineage ? 1 : 0);
  const progressRef = useRef(progress);

  useEffect(() => {
    if (lineage) setShown(lineage);
    const target = lineage ? 1 : 0;
    const start = progressRef.current;

    const finish = () => {
      progressRef.current = target;
      setProgress(target);
      if (target === 0) setShown(null);
    };
    if (start === target || durationMs <= 0 || prefersReducedMotion()) {
      finish();
      return;
    }

    const span = durationMs * Math.abs(target - start);
    const t0 = performance.now();
    let raf = requestAnimationFrame(function step(now) {
      const t = Math.min(1, (now - t0) / span);
      if (t >= 1) {
        finish();
        return;
      }
      const p = start + (target - start) * easeOutCubic(t);
      progressRef.current = p;
      setProgress(p);
      raf = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(raf);
  }, [lineage, durationMs]);

  return { lineage: shown, progress };
}
