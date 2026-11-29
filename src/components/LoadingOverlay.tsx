import { useEffect, useState } from "react";
import type { LoadStage } from "../store/useGitMapStore";

/**
 * What a slow load is doing: the step, its detail, an indeterminate bar and the time so far.
 * Appears only after a short delay so quick loads don't flash it.
 */
export function LoadProgress({ stage, delayMs = 200 }: { stage: LoadStage; delayMs?: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  const elapsed = now - stage.startedAt;
  if (elapsed < delayMs) return null;
  const seconds = Math.floor(elapsed / 1000);

  return (
    <div role="status" aria-live="polite" className="w-72 text-left">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-[12.5px] font-medium text-ink">{stage.label}…</span>
        <span className="font-mono text-[10.5px] text-ink-muted tabular-nums">
          {stage.steps > 1 && `${stage.step}/${stage.steps}`}
          {seconds >= 1 && ` · ${seconds} s`}
        </span>
      </div>
      {stage.detail && (
        <div className="mt-0.5 truncate font-mono text-[10.5px] text-ink-muted" title={stage.detail}>
          {stage.detail}
        </div>
      )}
      <div
        aria-hidden
        className="relative mt-2 h-[3px] overflow-hidden rounded-full bg-hairline-strong"
      >
        {/* Completed steps fill; the current one sweeps. */}
        <div
          className="absolute inset-y-0 left-0 bg-accent/40"
          style={{ width: `${((stage.step - 1) / stage.steps) * 100}%` }}
        />
        <div
          className="gm-indeterminate absolute inset-y-0 w-1/4 rounded-full bg-accent motion-reduce:hidden"
          style={{
            left: `${((stage.step - 1) / stage.steps) * 100}%`,
            maxWidth: `${(1 / stage.steps) * 100}%`,
          }}
        />
      </div>
    </div>
  );
}

/** Over an already-open map while it reloads (another repository, window or trunk). */
export function LoadingOverlay({ stage }: { stage: LoadStage }) {
  return (
    <div className="absolute inset-0 z-20 flex items-center justify-center bg-canvas/55 backdrop-blur-[1px]">
      <div className="rounded-[8px] border border-hairline-strong bg-elevated px-4 py-3 shadow-[0_24px_64px_-24px_rgb(0_0_0/0.55)]">
        <LoadProgress stage={stage} />
      </div>
    </div>
  );
}
