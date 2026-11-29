import { Check } from "lucide-react";
import { useEffect } from "react";
import { useGitMapStore } from "../store/useGitMapStore";

/** A short-lived confirmation at the bottom of the window ("Copied SHA"). */
export function Toast() {
  const toast = useGitMapStore((s) => s.toast);
  const dismiss = useGitMapStore((s) => s.dismissToast);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => dismiss(toast.id), 1800);
    return () => clearTimeout(t);
  }, [toast, dismiss]);

  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed bottom-16 left-1/2 z-[70] -translate-x-1/2"
    >
      {toast && (
        <div
          key={toast.id}
          className="flex items-center gap-2 rounded-[6px] border border-hairline-strong bg-elevated px-3 py-1.5 text-[11.5px] text-ink shadow-[0_12px_32px_-12px_rgb(0_0_0/0.5)]"
        >
          <Check className="h-3.5 w-3.5 text-signal-merged" />
          {toast.text}
        </div>
      )}
    </div>
  );
}
