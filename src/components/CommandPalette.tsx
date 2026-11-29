import {
  GitBranch,
  GitCommitHorizontal,
  GitPullRequest,
  Search,
  Tag,
  User,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { hasModKey } from "../platform";
import { useGitMapStore } from "../store/useGitMapStore";
import type { SearchHit, SearchHitKind } from "../types/gitmap";
import { Kbd } from "./ui/Kbd";
import { cx } from "./ui/styles";

/** Each hit kind keeps one icon and one signal so results scan by type at a glance. */
const KIND: Record<SearchHitKind, { icon: LucideIcon; label: string; ink: string; edge: string }> = {
  Commit: { icon: GitCommitHorizontal, label: "Commit", ink: "text-ink-secondary", edge: "border-hairline-strong" },
  Branch: { icon: GitBranch, label: "Branch", ink: "text-signal-merged", edge: "border-signal-merged/35" },
  Tag: { icon: Tag, label: "Tag", ink: "text-signal-active", edge: "border-signal-active/35" },
  Author: { icon: User, label: "Author", ink: "text-signal-squash", edge: "border-signal-squash/35" },
  Pr: { icon: GitPullRequest, label: "PR", ink: "text-signal-pulled", edge: "border-signal-pulled/35" },
};

export function CommandPalette() {
  const isOpen = useGitMapStore((s) => s.isPaletteOpen);
  const setOpen = useGitMapStore((s) => s.setPaletteOpen);
  const query = useGitMapStore((s) => s.searchQuery);
  const setSearchQuery = useGitMapStore((s) => s.setSearchQuery);
  const hits = useGitMapStore((s) => s.searchHits);
  const focusOnCommit = useGitMapStore((s) => s.focusOnCommit);
  const selectBranch = useGitMapStore((s) => s.selectBranch);

  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const listId = useId();
  const optionId = (i: number) => `${listId}-hit-${i}`;

  const visibleHits = query.trim() ? hits : [];

  // New results: highlight the best match again.
  useEffect(() => {
    setActiveIndex(0);
  }, [hits]);

  useEffect(() => {
    listRef.current
      ?.querySelector<HTMLElement>(`[data-hit-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex]);

  const chooseHit = (hit: SearchHit) => {
    setOpen(false);
    // A result is shown on the map, so a Branch Review in front of it steps aside.
    useGitMapStore.getState().closeBranchReview();
    if (hit.kind === "Branch" && hit.branch_id) {
      void selectBranch(hit.branch_id, { fit: true });
    } else if (hit.sha) {
      void focusOnCommit(hit.sha);
    }
  };

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (visibleHits.length === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActiveIndex((i) => (i + 1) % visibleHits.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActiveIndex((i) => (i - 1 + visibleHits.length) % visibleHits.length);
    } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
      e.preventDefault();
      chooseHit(visibleHits[Math.min(activeIndex, visibleHits.length - 1)]);
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (hasModKey(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(!isOpen);
      } else if (e.key === "Escape" && isOpen) {
        // Capture phase: close the palette without also deselecting the canvas commit.
        e.stopPropagation();
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [isOpen, setOpen]);

  // Focus the field on open; hand focus back to where it was on close.
  useEffect(() => {
    if (isOpen) {
      returnFocusRef.current = document.activeElement as HTMLElement | null;
      inputRef.current?.focus();
      inputRef.current?.select();
    } else {
      returnFocusRef.current?.focus?.();
      returnFocusRef.current = null;
    }
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-canvas/60 px-4 pt-[12vh] backdrop-blur-[2px]"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) setOpen(false);
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search the repository"
        className="flex max-h-[70vh] w-full max-w-xl flex-col overflow-hidden rounded-[8px] border border-hairline-strong bg-elevated shadow-[0_24px_64px_-24px_rgb(0_0_0/0.55)]"
      >
        <div className="flex h-11 shrink-0 items-center gap-2.5 border-b border-hairline px-3.5">
          <Search className="h-4 w-4 shrink-0 text-ink-muted" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded={visibleHits.length > 0}
            aria-controls={listId}
            aria-activedescendant={visibleHits.length > 0 ? optionId(activeIndex) : undefined}
            aria-autocomplete="list"
            value={query}
            onChange={(e) => void setSearchQuery(e.target.value)}
            onKeyDown={onInputKeyDown}
            placeholder="Search commits, branches, tags, authors, PR numbers…"
            spellCheck={false}
            autoComplete="off"
            className="flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-muted"
          />
        </div>

        <div ref={listRef} id={listId} role="listbox" aria-label="Results" className="min-h-0 flex-1 overflow-y-auto p-1">
          {!query.trim() ? (
            <p className="px-3 py-6 text-center text-[11.5px] text-ink-muted">
              Type a SHA, message, branch, tag, author or PR number.
            </p>
          ) : visibleHits.length === 0 ? (
            <p className="px-3 py-6 text-center text-[11.5px] text-ink-muted">
              Nothing matches “{query.trim()}”.
            </p>
          ) : (
            visibleHits.map((hit, index) => {
              const kind = KIND[hit.kind] ?? KIND.Commit;
              const Icon = kind.icon;
              const active = index === activeIndex;
              return (
                <div
                  key={hit.id}
                  id={optionId(index)}
                  role="option"
                  aria-selected={active}
                  data-hit-index={index}
                  onClick={() => chooseHit(hit)}
                  onMouseMove={() => setActiveIndex(index)}
                  className={cx(
                    "relative flex cursor-default items-center gap-3 rounded-[5px] py-1.5 pr-2.5 pl-3",
                    active && "bg-hover",
                  )}
                >
                  {active && (
                    <span aria-hidden className="absolute top-1.5 bottom-1.5 left-0 w-[2px] rounded-full bg-accent" />
                  )}
                  <Icon className={cx("h-3.5 w-3.5 shrink-0", kind.ink)} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12.5px] text-ink">{hit.title}</div>
                    <div className="truncate font-mono text-[10.5px] text-ink-muted">{hit.subtitle}</div>
                  </div>
                  <span
                    className={cx(
                      "shrink-0 rounded-[4px] border px-1.5 font-mono text-[9.5px] leading-4 tracking-wider uppercase",
                      kind.ink,
                      kind.edge,
                    )}
                  >
                    {kind.label}
                  </span>
                </div>
              );
            })
          )}
        </div>

        <footer className="flex h-8 shrink-0 items-center gap-3 border-t border-hairline bg-surface px-3 text-[10.5px] text-ink-muted">
          <span className="flex items-center gap-1.5">
            <Kbd keys={["↑", "↓"]} /> Navigate
          </span>
          <span className="flex items-center gap-1.5">
            <Kbd>↵</Kbd> Open
          </span>
          <span className="flex items-center gap-1.5">
            <Kbd>Esc</Kbd> Close
          </span>
          {visibleHits.length > 0 && (
            <span className="ml-auto font-mono tabular-nums">
              {visibleHits.length} result{visibleHits.length === 1 ? "" : "s"}
            </span>
          )}
        </footer>
      </div>
    </div>
  );
}
