import { GitBranch } from "lucide-react";
import { useGitMapStore } from "../store/useGitMapStore";
import type { BranchContainer } from "../types/gitmap";

export function BranchSidebar() {
  const graph = useGitMapStore((s) => s.graph);
  const selectedBranchId = useGitMapStore((s) => s.selectedBranchId);
  const selectBranch = useGitMapStore((s) => s.selectBranch);
  const filters = useGitMapStore((s) => s.filters);

  const branches = (graph?.branches ?? []).filter(
    (b) => !(filters.hideStale && b.status === "Stale"),
  );

  const trunks = branches.filter((b) => b.status === "Trunk");
  const reconstructed = branches.filter(
    (b) => b.status === "MergedAndDeleted" || b.status === "Merged",
  );
  const active = branches.filter(
    (b) => b.status === "Active" || b.status === "Stale",
  );

  const renderGroup = (title: string, items: BranchContainer[], dotColor: string) => {
    if (items.length === 0) return null;
    return (
      <div className="mb-4">
        <div className="mb-1.5 flex items-center justify-between px-2 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
          <span>{title}</span>
          <span>{items.length}</span>
        </div>
        <div className="space-y-0.5">
          {items.map((b) => {
            const isSelected = b.id === selectedBranchId;
            return (
              <button
                key={b.id}
                type="button"
                onClick={() => void selectBranch(b.id)}
                className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition ${
                  isSelected
                    ? "bg-sky-500/15 font-medium text-sky-300"
                    : "text-slate-300 hover:bg-slate-800/70"
                }`}
              >
                <span className={`h-2 w-2 shrink-0 rounded-full ${dotColor}`} />
                <span className="flex-1 truncate">{b.display_name}</span>
                <span className="shrink-0 text-[10px] text-slate-500">
                  {b.commit_shas.length}
                </span>
              </button>
            );
          })}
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
          </>
        )}
      </div>
    </aside>
  );
}
