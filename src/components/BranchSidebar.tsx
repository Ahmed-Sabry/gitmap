import { ChevronRight, Search } from "lucide-react";
import { useState } from "react";
import { useGitMapStore } from "../store/useGitMapStore";
import type { BranchContainer, BranchStatus } from "../types/gitmap";
import {
  filterLanes,
  groupLanesByName,
  pageWithSelection,
  SIDEBAR_PAGE,
  SIDEBAR_PAGE_STEP,
} from "./laneGroups";
import { branchStatusLabel } from "./ui/StatusBadge";
import { cx, FIELD, FOCUS_RING } from "./ui/styles";

/** Each lane's 2px index bar, in its status signal. Ghost lanes get the archival dashed bar. */
const STATUS_BAR: Record<BranchStatus, string> = {
  Trunk: "bg-signal-trunk",
  Active: "bg-signal-active",
  Merged: "bg-signal-merged",
  MergedAndDeleted:
    "bg-[repeating-linear-gradient(to_bottom,var(--signal-merged)_0_3px,transparent_3px_5px)]",
  Pulled: "bg-signal-pulled",
  Stale: "bg-signal-stale",
};

const SECTIONS: { title: string; statuses: readonly BranchStatus[] }[] = [
  { title: "Trunk", statuses: ["Trunk"] },
  { title: "Merged · reconstructed", statuses: ["Merged", "MergedAndDeleted"] },
  { title: "Active · open", statuses: ["Active", "Stale"] },
  { title: "Pulled from upstream", statuses: ["Pulled"] },
];

const ROW = cx(
  "relative flex h-[26px] w-full items-center gap-2 rounded-[4px] pr-2 text-left text-[12px] transition-colors",
  FOCUS_RING,
);

/**
 * The branch index: a collapsible rail (⌘B) listing every lane by section, each marked with a
 * 2px status bar, filterable by name. Lanes sharing a name fold into one group row.
 */
export function BranchSidebar() {
  const graph = useGitMapStore((s) => s.graph);
  const isSidebarOpen = useGitMapStore((s) => s.isSidebarOpen);
  const selectedBranchId = useGitMapStore((s) => s.selectedBranchId);
  const selectBranch = useGitMapStore((s) => s.selectBranch);
  const filters = useGitMapStore((s) => s.filters);

  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  // Rows shown per list (a section or an expanded group), keyed like `expanded`.
  const [limits, setLimits] = useState<Record<string, number>>({});
  const limitOf = (key: string) => limits[key] ?? SIDEBAR_PAGE;
  const showMore = (key: string) =>
    setLimits((prev) => ({ ...prev, [key]: (prev[key] ?? SIDEBAR_PAGE) + SIDEBAR_PAGE_STEP }));

  // Nothing to index before a repository is open: the empty state takes the whole window.
  const open = isSidebarOpen && graph !== null;

  const lanes = (graph?.branches ?? []).filter(
    (b) => !(filters.hideStale && b.status === "Stale"),
  );
  const matched = filterLanes(lanes, query);
  const filtering = query.trim() !== "";

  const toggle = (key: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const renderShowMore = (key: string, hidden: number, indent: boolean) =>
    hidden > 0 && (
      <button
        type="button"
        onClick={() => showMore(key)}
        className={cx(ROW, "text-[11px] text-ink-muted hover:bg-hover hover:text-ink", indent ? "pl-6" : "pl-3")}
      >
        Show {Math.min(hidden, SIDEBAR_PAGE_STEP).toLocaleString()} more of{" "}
        {hidden.toLocaleString()}
      </button>
    );

  const renderLane = (b: BranchContainer, indent: boolean) => {
    const selected = b.id === selectedBranchId;
    const commits = b.commit_shas.length;
    return (
      <button
        key={b.id}
        type="button"
        onClick={() => void selectBranch(b.id, { fit: true })}
        aria-current={selected || undefined}
        title={`${b.display_name} · ${branchStatusLabel(b.status)} · ${commits} commit${commits === 1 ? "" : "s"}`}
        className={cx(
          ROW,
          indent ? "pl-6" : "pl-3",
          selected
            ? "bg-accent/10 font-medium text-ink"
            : b.status === "MergedAndDeleted"
              ? "text-ink-muted hover:bg-hover hover:text-ink"
              : "text-ink-secondary hover:bg-hover hover:text-ink",
        )}
      >
        <span
          aria-hidden
          className={cx(
            "absolute top-[6px] bottom-[6px] w-[2px] rounded-full",
            indent ? "left-[15px]" : "left-[4px]",
            STATUS_BAR[b.status],
          )}
        />
        <span className="min-w-0 flex-1 truncate">{b.display_name}</span>
        {b.pr_number != null && (
          <span className="shrink-0 font-mono text-[10px] text-ink-muted">#{b.pr_number}</span>
        )}
        <span
          className={cx(
            "shrink-0 font-mono text-[10px] tabular-nums",
            selected ? "text-accent" : "text-ink-muted",
          )}
        >
          {commits}
        </span>
      </button>
    );
  };

  const renderSection = (title: string, items: BranchContainer[]) => {
    if (items.length === 0) return null;
    const page = pageWithSelection(groupLanesByName(items), limitOf(title), (group) =>
      group.lanes.some((b) => b.id === selectedBranchId),
    );
    return (
      <section key={title} aria-label={title} className="not-first:mt-3">
        <h3 className="flex h-6 items-center justify-between px-3 font-mono text-[9.5px] font-medium tracking-[0.12em] text-ink-muted uppercase">
          <span>{title}</span>
          <span className="tabular-nums">{items.length.toLocaleString()}</span>
        </h3>
        <div className="space-y-px">
          {page.shown.map((group) => {
            if (group.lanes.length === 1) return renderLane(group.lanes[0], false);
            const key = `${title}/${group.key}`;
            const hasSelected = group.lanes.some((b) => b.id === selectedBranchId);
            // Keep the selected lane visible, e.g. after picking it on the canvas or in search.
            const isOpen = expanded.has(key) || hasSelected;
            const lanesPage = isOpen
              ? pageWithSelection(group.lanes, limitOf(key), (b) => b.id === selectedBranchId)
              : null;
            return (
              <div key={key}>
                <button
                  type="button"
                  onClick={() => toggle(key)}
                  aria-expanded={isOpen}
                  className={cx(
                    ROW,
                    "gap-1.5 pl-1 hover:bg-hover hover:text-ink",
                    hasSelected ? "font-medium text-ink" : "text-ink-secondary",
                  )}
                >
                  <ChevronRight
                    className={cx(
                      "h-3 w-3 shrink-0 text-ink-muted transition-transform duration-150",
                      isOpen && "rotate-90",
                    )}
                  />
                  <span className="min-w-0 flex-1 truncate">{group.label}</span>
                  <span className="shrink-0 rounded-[3px] border border-hairline px-1 font-mono text-[10px] leading-[14px] text-ink-muted tabular-nums">
                    ×{group.lanes.length.toLocaleString()}
                  </span>
                </button>
                {lanesPage && (
                  <div className="space-y-px">
                    {lanesPage.shown.map((b) => renderLane(b, true))}
                    {renderShowMore(key, lanesPage.hidden, true)}
                  </div>
                )}
              </div>
            );
          })}
          {renderShowMore(title, page.hidden, false)}
        </div>
      </section>
    );
  };

  return (
    <aside
      aria-label="Branch index"
      aria-hidden={!open}
      inert={!open}
      className={cx(
        "shrink-0 overflow-hidden bg-surface transition-[width] duration-200 ease-out motion-reduce:transition-none",
        open ? "w-60 border-r border-hairline" : "w-0",
      )}
    >
      {/* Fixed inner width so rows don't reflow while the rail animates. */}
      <div className="flex h-full w-60 flex-col">
        <div className="shrink-0 px-2.5 pt-2.5 pb-2">
          <div className="mb-2 flex h-5 items-center justify-between px-0.5">
            <h2 className="text-[11px] font-semibold tracking-wide text-ink">Branches</h2>
            <span className="font-mono text-[10px] text-ink-muted tabular-nums">
              {lanes.length.toLocaleString()}
            </span>
          </div>
          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute top-1/2 left-2 h-3 w-3 -translate-y-1/2 text-ink-muted"
            />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Escape") return;
                // Clear first, leave on the second press; never let it deselect the commit.
                e.stopPropagation();
                if (query) setQuery("");
                else e.currentTarget.blur();
              }}
              placeholder="Filter branches"
              aria-label="Filter branches"
              spellCheck={false}
              autoComplete="off"
              className={cx(FIELD, "w-full pl-6", filtering && "pr-14")}
            />
            {filtering && (
              <span
                aria-live="polite"
                className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 font-mono text-[10px] text-ink-muted tabular-nums"
              >
                {matched.length}/{lanes.length}
              </span>
            )}
          </div>
        </div>

        <nav aria-label="Branches" className="min-h-0 flex-1 overflow-y-auto px-1.5 pb-3">
          {matched.length === 0 ? (
            <p className="px-3 py-2 text-[11px] text-ink-muted">
              {filtering ? `No branches match “${query.trim()}”.` : "No branches in this window."}
            </p>
          ) : (
            SECTIONS.map(({ title, statuses }) =>
              renderSection(
                title,
                matched.filter((b) => statuses.includes(b.status)),
              ),
            )
          )}
        </nav>
      </div>
    </aside>
  );
}
