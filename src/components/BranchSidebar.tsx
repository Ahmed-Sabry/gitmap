import { ChevronRight, GitBranch } from "lucide-react";
import { useState } from "react";
import { useGitMapStore } from "../store/useGitMapStore";
import type { BranchContainer } from "../types/gitmap";
import {
  groupLanesByName,
  pageWithSelection,
  SIDEBAR_PAGE,
  SIDEBAR_PAGE_STEP,
} from "./laneGroups";

export function BranchSidebar() {
  const graph = useGitMapStore((s) => s.graph);
  const selectedBranchId = useGitMapStore((s) => s.selectedBranchId);
  const selectBranch = useGitMapStore((s) => s.selectBranch);
  const filters = useGitMapStore((s) => s.filters);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  // Rows shown per list (a section or an expanded group), keyed like `expanded`.
  const [limits, setLimits] = useState<Record<string, number>>({});
  const limitOf = (key: string) => limits[key] ?? SIDEBAR_PAGE;
  const showMore = (key: string) =>
    setLimits((prev) => ({ ...prev, [key]: (prev[key] ?? SIDEBAR_PAGE) + SIDEBAR_PAGE_STEP }));

  const renderShowMore = (key: string, hidden: number, indent: boolean) =>
    hidden > 0 && (
      <button
        type="button"
        onClick={() => showMore(key)}
        className={`w-full rounded-md py-1.5 pr-2 text-left text-[11px] text-slate-500 transition hover:bg-slate-800/70 hover:text-slate-300 ${
          indent ? "pl-6" : "pl-2"
        }`}
      >
        Show {Math.min(hidden, SIDEBAR_PAGE_STEP)} more of {hidden}
      </button>
    );

  const branches = (graph?.branches ?? []).filter(
    (b) => !(filters.hideStale && b.status === "Stale"),
  );

  const trunks = branches.filter((b) => b.status === "Trunk");
  const reconstructed = branches.filter(
    (b) => b.status === "MergedAndDeleted" || b.status === "Merged",
  );
  const pulled = branches.filter((b) => b.status === "Pulled");
  const active = branches.filter(
    (b) => b.status === "Active" || b.status === "Stale",
  );

  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const renderLane = (b: BranchContainer, dotColor: string, indent: boolean) => {
    const isSelected = b.id === selectedBranchId;
    return (
      <button
        key={b.id}
        type="button"
        onClick={() => void selectBranch(b.id)}
        className={`flex w-full items-center gap-2 rounded-md py-1.5 pr-2 text-left text-xs transition ${
          indent ? "pl-6" : "pl-2"
        } ${
          isSelected
            ? "bg-sky-500/15 font-medium text-sky-300"
            : "text-slate-300 hover:bg-slate-800/70"
        }`}
      >
        <span className={`h-2 w-2 shrink-0 rounded-full ${dotColor}`} />
        <span className="flex-1 truncate">{b.display_name}</span>
        <span className="shrink-0 text-[10px] text-slate-500">{b.commit_shas.length}</span>
      </button>
    );
  };

  const renderGroup = (title: string, items: BranchContainer[], dotColor: string) => {
    if (items.length === 0) return null;
    const page = pageWithSelection(groupLanesByName(items), limitOf(title), (group) =>
      group.lanes.some((b) => b.id === selectedBranchId),
    );
    return (
      <div className="mb-4">
        <div className="mb-1.5 flex items-center justify-between px-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
          <span>{title}</span>
          <span>{items.length}</span>
        </div>
        <div className="space-y-0.5">
          {page.shown.map((group) => {
            if (group.lanes.length === 1) return renderLane(group.lanes[0], dotColor, false);
            const key = `${title}/${group.key}`;
            const hasSelected = group.lanes.some((b) => b.id === selectedBranchId);
            // Keep the selected lane visible, e.g. after picking it on the canvas or in search.
            const isOpen = expanded.has(key) || hasSelected;
            return (
              <div key={key}>
                <button
                  type="button"
                  onClick={() => toggle(key)}
                  aria-expanded={isOpen}
                  className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition hover:bg-slate-800/70 ${
                    hasSelected ? "text-sky-300" : "text-slate-300"
                  }`}
                >
                  <ChevronRight
                    className={`h-3 w-3 shrink-0 text-slate-500 transition ${isOpen ? "rotate-90" : ""}`}
                  />
                  <span className="flex-1 truncate">{group.label}</span>
                  <span className="shrink-0 rounded bg-slate-800 px-1.5 text-[10px] text-slate-400">
                    ×{group.lanes.length}
                  </span>
                </button>
                {isOpen &&
                  (() => {
                    const lanes = pageWithSelection(
                      group.lanes,
                      limitOf(key),
                      (b) => b.id === selectedBranchId,
                    );
                    return (
                      <div className="space-y-0.5">
                        {lanes.shown.map((b) => renderLane(b, dotColor, true))}
                        {renderShowMore(key, lanes.hidden, true)}
                      </div>
                    );
                  })()}
              </div>
            );
          })}
          {renderShowMore(title, page.hidden, false)}
        </div>
      </div>
    );
  };

  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-slate-800 bg-slate-900/60 p-3">
      <div className="mb-3 flex items-center gap-2 px-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
        <GitBranch className="h-3.5 w-3.5" />
        Branches
      </div>
      <div className="flex-1 overflow-y-auto">
        {branches.length === 0 ? (
          <div className="px-2 text-xs text-slate-500">
            Open a repository to inspect its branches.
          </div>
        ) : (
          <>
            {renderGroup("Trunk", trunks, "bg-indigo-400")}
            {renderGroup("Reconstructed / Merged", reconstructed, "bg-emerald-400")}
            {renderGroup("Active / Open", active, "bg-amber-400")}
            {renderGroup("Pulled from upstream", pulled, "bg-sky-400")}
          </>
        )}
      </div>
    </aside>
  );
}
