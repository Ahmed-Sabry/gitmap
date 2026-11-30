import { X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { useGitMapStore } from "../store/useGitMapStore";
import { IconButton } from "./ui/IconButton";
import { buttonClass, cx, FIELD } from "./ui/styles";

export function parsePatterns(value: string): string[] {
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function TrunkSettingsModal() {
  const isOpen = useGitMapStore((s) => s.isTrunkSettingsOpen);
  const setOpen = useGitMapStore((s) => s.setTrunkSettingsOpen);
  const summary = useGitMapStore((s) => s.summary);
  const setTrunkPatterns = useGitMapStore((s) => s.setTrunkPatterns);
  const loading = useGitMapStore((s) => s.loading);

  const [value, setValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const descId = useId();

  useEffect(() => {
    if (isOpen && summary) {
      setValue(summary.trunk_patterns.join(", "));
      requestAnimationFrame(() => inputRef.current?.select());
    }
  }, [isOpen, summary]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Capture phase: close the dialog without also deselecting the canvas commit.
      e.stopPropagation();
      setOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [isOpen, setOpen]);

  if (!isOpen || !summary) return null;

  const patterns = parsePatterns(value);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-canvas/60 px-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <form
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={descId}
        onSubmit={(e) => {
          e.preventDefault();
          if (patterns.length > 0) void setTrunkPatterns(patterns);
        }}
        className="w-full max-w-md overflow-hidden rounded-[8px] border border-hairline-strong bg-elevated shadow-[0_24px_64px_-24px_rgb(0_0_0/0.55)]"
      >
        <header className="flex items-center justify-between gap-3 border-b border-hairline py-2.5 pr-2.5 pl-4">
          <h2 id={titleId} className="text-[13px] font-semibold text-ink">
            Trunk branch patterns
          </h2>
          <IconButton label="Close" size="sm" onClick={() => setOpen(false)}>
            <X />
          </IconButton>
        </header>

        <div className="space-y-3 px-4 py-4">
          <p id={descId} className="text-[11.5px] leading-relaxed text-ink-secondary">
            Branches matching these patterns are anchored as continuous horizontal spines.
            Separate patterns with commas; <code className="text-ink">*</code> matches any run
            of characters.
          </p>
          <input
            ref={inputRef}
            type="text"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            aria-label="Trunk branch patterns"
            spellCheck={false}
            autoComplete="off"
            placeholder="main, master, develop, trunk, release/*, *.x"
            className={cx(FIELD, "h-8 w-full font-mono text-[12px]")}
          />
          <ul aria-label="Parsed patterns" className="flex min-h-5 flex-wrap gap-1">
            {patterns.length === 0 ? (
              <li className="text-[11px] text-diff-del-ink">Add at least one pattern.</li>
            ) : (
              patterns.map((p, i) => (
                <li
                  key={`${p}-${i}`}
                  className="inline-flex h-5 items-center rounded-[4px] border border-signal-trunk/35 bg-signal-trunk/10 px-1.5 font-mono text-[10.5px] text-signal-trunk"
                >
                  {p}
                </li>
              ))
            )}
          </ul>
        </div>

        <footer className="flex justify-end gap-1.5 border-t border-hairline bg-surface px-4 py-2.5">
          <button type="button" onClick={() => setOpen(false)} className={buttonClass("ghost")}>
            Cancel
          </button>
          <button
            type="submit"
            disabled={patterns.length === 0 || loading}
            className={buttonClass("primary")}
          >
            {loading ? "Reconstructing…" : "Reconstruct graph"}
          </button>
        </footer>
      </form>
    </div>
  );
}
