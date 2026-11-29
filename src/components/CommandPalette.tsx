import { GitBranch, GitCommitHorizontal, Search, Tag, User } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useGitMapStore } from "../store/useGitMapStore";
import type { SearchHit, SearchHitKind } from "../types/gitmap";

function hitIcon(kind: SearchHitKind) {
  switch (kind) {
    case "Branch":
      return <GitBranch className="h-3.5 w-3.5 text-emerald-400" />;
    case "Tag":
      return <Tag className="h-3.5 w-3.5 text-amber-400" />;
    case "Author":
      return <User className="h-3.5 w-3.5 text-purple-400" />;
    default:
      return <GitCommitHorizontal className="h-3.5 w-3.5 text-sky-400" />;
  }
}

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
  const [activeIndex, setActiveIndex] = useState(0);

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
    if (hit.kind === "Branch" && hit.branch_id) {
      void selectBranch(hit.branch_id);
    } else if (hit.sha) {
      void focusOnCommit(hit.sha);
    }
  };

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const visibleHits = query.trim() ? hits : [];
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
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen(!isOpen);
      } else if (e.key === "Escape" && isOpen) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, setOpen]);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 10);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-slate-950/70 pt-20 backdrop-blur-xs"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-xl overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-slate-800 px-3.5 py-2.5">
          <Search className="h-4 w-4 text-slate-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => void setSearchQuery(e.target.value)}
            onKeyDown={onInputKeyDown}
            placeholder="Search commit SHA, message, branch, tag, or author..."
            className="flex-1 bg-transparent text-sm text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          <kbd className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
            ESC
          </kbd>
        </div>

        <div ref={listRef} className="max-h-80 overflow-y-auto p-1.5">
          {!query.trim() ? (
            <div className="p-4 text-center text-xs text-slate-500">
              Type to fuzzy-search commits, reconstructed branches, tags, and authors.
            </div>
          ) : hits.length === 0 ? (
            <div className="p-4 text-center text-xs text-slate-500">
              No matching commits or branches found.
            </div>
          ) : (
            hits.map((hit, index) => (
              <button
                key={hit.id}
                type="button"
                data-hit-index={index}
                onClick={() => chooseHit(hit)}
                onMouseMove={() => setActiveIndex(index)}
                className={`flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left transition ${
                  index === activeIndex ? "bg-slate-800" : "hover:bg-slate-800"
                }`}
              >
                {hitIcon(hit.kind)}
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-medium text-slate-100">
                    {hit.title}
                  </div>
                  <div className="truncate text-[11px] text-slate-400">
                    {hit.subtitle}
                  </div>
                </div>
                <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-400">
                  {hit.kind}
                </span>
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
