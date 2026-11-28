import { GitBranch, Ghost, Layers } from "lucide-react";
import type { BranchContainer } from "../types/gitmap";

interface BranchSidebarProps {
  branches: BranchContainer[];
  selectedBranchId: string | null;
  onSelectBranch: (branchId: string) => void;
}

export function BranchSidebar({
  branches,
  selectedBranchId,
  onSelectBranch,
}: BranchSidebarProps) {
  const trunk = branches.filter((b) => b.status === "Trunk");
  const reconstructed = branches.filter((b) => b.status === "MergedAndDeleted");
  const active = branches.filter(
    (b) => b.status === "Active" || b.status === "Stale",
  );

  const renderGroup = (
    title: string,
    items: BranchContainer[],
    icon: React.ReactNode,
    dotClass: string,
  ) => (
    <div className="mb-4">
      <div className="mb-1.5 flex items-center gap-1.5 px-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
        {icon}
        <span>{title}</span>
        <span className="ml-auto text-[10px] text-slate-500">
          {items.length}
        </span>
      </div>
      {items.length === 0 ? (
        <p className="px-2 text-xs text-slate-600">None</p>
      ) : (
        <ul className="space-y-0.5">
          {items.map((branch) => {
            const isSelected = branch.id === selectedBranchId;
            return (
              <li key={branch.id}>
                <button
                  type="button"
                  onClick={() => onSelectBranch(branch.id)}
                  className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-xs transition ${
                    isSelected
                      ? "bg-sky-500/15 text-sky-300"
                      : "text-slate-300 hover:bg-slate-800/70"
                  }`}
                >
                  <span className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
                  <span className="truncate font-medium">
                    {branch.display_name}
                  </span>
                  <span className="ml-auto shrink-0 font-mono text-[10px] text-slate-500">
                    {branch.commit_shas.length}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );

  return (
    <aside className="flex w-60 shrink-0 flex-col border-r border-slate-800 bg-slate-900/50 p-3 overflow-y-auto">
      <h2 className="mb-3 px-2 text-[11px] font-semibold uppercase tracking-widest text-slate-500">
        Branches
      </h2>
      {renderGroup(
        "Trunk",
        trunk,
        <Layers className="h-3.5 w-3.5 text-indigo-400" />,
        "bg-indigo-400",
      )}
      {renderGroup(
        "Reconstructed",
        reconstructed,
        <Ghost className="h-3.5 w-3.5 text-emerald-400" />,
        "bg-emerald-400",
      )}
      {renderGroup(
        "Active",
        active,
        <GitBranch className="h-3.5 w-3.5 text-amber-400" />,
        "bg-amber-400",
      )}
    </aside>
  );
}
