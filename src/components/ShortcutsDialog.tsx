import { X } from "lucide-react";
import { useEffect, useId, useRef } from "react";
import { IS_MAC, MOD_KEY } from "../platform";
import { useGitMapStore } from "../store/useGitMapStore";
import { IconButton } from "./ui/IconButton";
import { Kbd } from "./ui/Kbd";

type Row = [keys: string[][], action: string];

const ALT = IS_MAC ? "⌥" : "Alt";

const GROUPS: [string, Row[]][] = [
  [
    "Anywhere",
    [
      [[[MOD_KEY, "K"]], "Search commits, branches and authors"],
      [[[MOD_KEY, "B"]], "Show or hide the branch index"],
      [IS_MAC ? [["⌘", "["], [ALT, "←"]] : [[ALT, "←"]], "Back to the previous selection"],
      [IS_MAC ? [["⌘", "]"], [ALT, "→"]] : [[ALT, "→"]], "Forward again"],
      [[["?"]], "Show these shortcuts"],
    ],
  ],
  [
    "Map",
    [
      [[["←"], ["→"]], "Previous / next commit on the lane"],
      [[["↑"]], "Where the lane was forked from"],
      [[["↓"]], "Where the lane was merged"],
      [[["Home"], ["End"]], "First / last commit on the lane"],
      [[["↵"]], "Step into the selected branch (its newest commit)"],
      [[["R"]], "Review the selected branch"],
      [[["F"]], "Fit the whole map"],
      [[["Esc"]], "Clear the selection"],
      [[["⇧", "F10"]], "Actions for the selected commit or branch"],
      [[[MOD_KEY, "scroll"]], "Zoom (or pinch)"],
    ],
  ],
  [
    "Branch Review",
    [
      [[["←"], ["→"]], "Previous / next tab"],
      [[["↑"], ["↓"]], "Previous / next commit in the list"],
      [[["Esc"]], "Back to the map"],
    ],
  ],
  [
    "Search",
    [
      [[["↑"], ["↓"]], "Move through results"],
      [[["↵"]], "Open the result"],
      [[["Esc"]], "Close"],
    ],
  ],
];

/** Every keyboard shortcut, opened with `?` or the map controls' keyboard button. */
export function ShortcutsDialog() {
  const isOpen = useGitMapStore((s) => s.isShortcutsOpen);
  const setOpen = useGitMapStore((s) => s.setShortcutsOpen);
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      returnFocusRef.current = document.activeElement as HTMLElement | null;
      closeRef.current?.focus();
    } else {
      returnFocusRef.current?.focus?.();
      returnFocusRef.current = null;
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" && e.key !== "?") return;
      // Capture phase: close without also clearing the map's selection.
      e.stopPropagation();
      e.preventDefault();
      setOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [isOpen, setOpen]);

  if (!isOpen) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-canvas/60 px-4 backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-[8px] border border-hairline-strong bg-elevated shadow-[0_24px_64px_-24px_rgb(0_0_0/0.55)]"
      >
        <header className="flex items-center justify-between gap-3 border-b border-hairline py-2.5 pr-2.5 pl-4">
          <h2 id={titleId} className="text-[13px] font-semibold text-ink">
            Keyboard shortcuts
          </h2>
          <IconButton ref={closeRef} label="Close" size="sm" onClick={() => setOpen(false)}>
            <X />
          </IconButton>
        </header>
        <div className="space-y-4 px-4 py-3">
          {GROUPS.map(([title, rows]) => (
            <section key={title} aria-label={title}>
              <h3 className="mb-1 font-mono text-[9.5px] font-medium tracking-[0.12em] text-ink-muted uppercase">
                {title}
              </h3>
              <dl className="divide-y divide-hairline">
                {rows.map(([keys, action]) => (
                  <div key={action} className="flex items-center justify-between gap-4 py-1.5">
                    <dt className="text-[12px] text-ink-secondary">{action}</dt>
                    <dd className="flex shrink-0 items-center gap-1.5">
                      {keys.map((k, i) => (
                        <Kbd key={i} keys={k} />
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
