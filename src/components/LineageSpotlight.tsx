import { ArrowRight, GitCommitHorizontal, GitMerge, GitPullRequest } from "lucide-react";
import type { BranchContainer, CommitNode } from "../types/gitmap";

interface LineageSpotlightProps {
  selectedCommit: CommitNode | null;
  owningBranch: BranchContainer | null;
  parentBranch: BranchContainer | null;
  targetBranch: BranchContainer | null;
}

export function LineageSpotlight({
  selectedCommit,
  owningBranch,
  parentBranch,
  targetBranch,
}: LineageSpotlightProps) {
  return (
    <aside className="flex w-80 shrink-0 flex-col border-l border-slate-800 bg-slate-900/50 p-4 overflow-y-auto">
      <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-widest text-slate-500">
        Lineage Spotlight
      </h2>

      {!selectedCommit ? (
        <div className="rounded-lg border border-dashed border-slate-800 p-4 text-xs text-slate-500">
          Click any commit on the canvas to inspect its origin, branch
          container, and merge destination.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
            <div className="flex items-center gap-2 font-mono text-xs text-sky-400">
              <GitCommitHorizontal className="h-3.5 w-3.5" />
              <span>{selectedCommit.short_sha}</span>
            </div>
            <p className="mt-1.5 text-sm font-medium text-slate-100">
              {selectedCommit.summary}
            </p>
            <p className="mt-1 text-[11px] text-slate-400">
              {selectedCommit.author}
            </p>
          </div>

          <div className="space-y-2.5 text-xs">
            <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                <ArrowRight className="h-3 w-3 text-indigo-400" />
                <span>1. Taken From (Origin)</span>
              </div>
              <p className="mt-1 font-medium text-slate-200">
                {parentBranch ? parentBranch.display_name : "Repository Root"}
              </p>
              {owningBranch?.fork_commit_sha && (
                <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                  Base: {owningBranch.fork_commit_sha.slice(0, 7)}
                </p>
              )}
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                <GitPullRequest className="h-3 w-3 text-emerald-400" />
                <span>2. Created In (Branch)</span>
              </div>
              <p className="mt-1 font-medium text-slate-200">
                {owningBranch?.display_name ?? "Unknown"}
              </p>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Commit {selectedCommit.index_in_branch + 1} of{" "}
                {owningBranch?.commit_shas.length ?? 1} ·{" "}
                {owningBranch?.status ?? "Active"}
              </p>
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-950/50 p-3">
              <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                <GitMerge className="h-3 w-3 text-amber-400" />
                <span>3. Merged Into (Destination)</span>
              </div>
              {targetBranch ? (
                <>
                  <p className="mt-1 font-medium text-slate-200">
                    {targetBranch.display_name}
                  </p>
                  {owningBranch?.direct_merge_commit_sha && (
                    <p className="mt-0.5 font-mono text-[11px] text-slate-400">
                      Via: {owningBranch.direct_merge_commit_sha.slice(0, 7)}
                    </p>
                  )}
                </>
              ) : (
                <p className="mt-1 font-medium text-amber-300">
                  Open / Unmerged
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
