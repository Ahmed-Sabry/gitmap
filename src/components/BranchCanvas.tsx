import { FolderGit2 } from "lucide-react";
import type { CommitNode, RepositoryGraph } from "../types/gitmap";

interface BranchCanvasProps {
  graph: RepositoryGraph | null;
  selectedCommitSha: string | null;
  zoomPercent: number;
  onSelectCommit: (commit: CommitNode) => void;
  onOpenRepo: () => void;
}

export function BranchCanvas({
  graph,
  selectedCommitSha,
  zoomPercent,
  onSelectCommit,
  onOpenRepo,
}: BranchCanvasProps) {
  if (!graph) {
    return (
      <main className="flex flex-1 flex-col items-center justify-center bg-slate-950 p-8 text-center">
        <div className="max-w-md rounded-xl border border-slate-800 bg-slate-900/60 p-8">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-lg bg-sky-500/10 text-sky-400">
            <FolderGit2 className="h-6 w-6" />
          </div>
          <h1 className="text-base font-semibold text-slate-100">
            GitMap — Branch &amp; Lineage Explorer
          </h1>
          <p className="mt-2 text-xs leading-relaxed text-slate-400">
            Open any local Git repository to reconstruct deleted branch
            containers into horizontal swimlanes and inspect commit lineage
            without modifying <code className="text-slate-300">.git</code>.
          </p>
          <button
            type="button"
            onClick={onOpenRepo}
            className="mt-5 inline-flex items-center gap-2 rounded-md bg-sky-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-sky-400"
          >
            Open Local Repository
          </button>
        </div>
      </main>
    );
  }

  return (
    <main className="relative flex flex-1 flex-col overflow-hidden bg-slate-950">
      <div className="flex items-center justify-between border-b border-slate-900 px-4 py-2 text-[11px] text-slate-500">
        <span>
          2D Horizontal Branch Explorer Canvas · {graph.branches.length}{" "}
          branches · {graph.commits.length} commits
        </span>
        <span className="font-mono">Scale {zoomPercent}%</span>
      </div>

      <div className="flex-1 overflow-auto p-6">
        <div className="space-y-4">
          {graph.branches.map((branch) => {
            const branchCommits = graph.commits.filter(
              (c) => c.owning_branch_id === branch.id,
            );
            const containerStyle =
              branch.status === "Trunk"
                ? "border-indigo-500/40 bg-indigo-950/20"
                : branch.status === "MergedAndDeleted"
                  ? "border-emerald-500/40 bg-emerald-950/20"
                  : "border-amber-500/40 bg-amber-950/20";

            return (
              <div
                key={branch.id}
                className={`rounded-lg border p-3 ${containerStyle}`}
              >
                <div className="mb-2 flex items-center gap-2 text-xs">
                  <span className="font-semibold text-slate-200">
                    {branch.display_name}
                  </span>
                  <span className="rounded bg-slate-800/80 px-1.5 py-0.5 text-[10px] text-slate-400">
                    {branch.status}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {branchCommits.map((commit) => {
                    const isSelected = commit.sha === selectedCommitSha;
                    return (
                      <button
                        key={commit.sha}
                        type="button"
                        onClick={() => onSelectCommit(commit)}
                        title={commit.summary}
                        className={`rounded-md border px-2.5 py-1 text-left font-mono text-[11px] transition ${
                          isSelected
                            ? "border-sky-400 bg-sky-500/20 text-sky-200"
                            : "border-slate-700/80 bg-slate-900/80 text-slate-300 hover:border-slate-500"
                        }`}
                      >
                        {commit.short_sha}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </main>
  );
}
