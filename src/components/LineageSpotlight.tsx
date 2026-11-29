import {
  ChevronDown,
  ChevronRight,
  Crosshair,
  FileCode2,
  GitBranch,
  GitCommitHorizontal,
  GitMerge,
  Tag,
} from "lucide-react";
import { useState } from "react";
import { useGitMapStore } from "../store/useGitMapStore";
import type { BranchStatus, FileChangeStatus } from "../types/gitmap";

function formatDate(unixSec: number): string {
  if (!unixSec) return "—";
  return new Date(unixSec * 1000).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

function statusBadge(status: BranchStatus): { label: string; cls: string } {
  switch (status) {
    case "Trunk":
      return { label: "Trunk", cls: "bg-indigo-500/15 text-indigo-300 border-indigo-500/30" };
    case "Active":
      return { label: "Active", cls: "bg-amber-500/15 text-amber-300 border-amber-500/30" };
    case "Merged":
      return { label: "Merged", cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30" };
    case "MergedAndDeleted":
      return {
        label: "Deleted / Reconstructed",
        cls: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
      };
    case "Pulled":
      return {
        label: "Pulled from upstream",
        cls: "bg-sky-500/15 text-sky-300 border-sky-500/30",
      };
    case "Stale":
      return { label: "Stale", cls: "bg-slate-500/15 text-slate-400 border-slate-600/40" };
  }
}

function fileBadge(status: FileChangeStatus): { letter: string; cls: string } {
  switch (status) {
    case "Added":
      return { letter: "A", cls: "text-emerald-400" };
    case "Modified":
      return { letter: "M", cls: "text-amber-400" };
    case "Deleted":
      return { letter: "D", cls: "text-rose-400" };
    case "Renamed":
      return { letter: "R", cls: "text-sky-400" };
    case "Copied":
      return { letter: "C", cls: "text-sky-400" };
  }
}

export function LineageSpotlight() {
  const selectedCommitSha = useGitMapStore((s) => s.selectedCommitSha);
  const lineage = useGitMapStore((s) => s.lineage);
  const commitDetails = useGitMapStore((s) => s.commitDetails);
  const changedFiles = useGitMapStore((s) => s.changedFiles);
  const fileDiffs = useGitMapStore((s) => s.fileDiffs);
  const focusOnCommit = useGitMapStore((s) => s.focusOnCommit);
  const loadFileDiff = useGitMapStore((s) => s.loadFileDiff);

  const [expandedFiles, setExpandedFiles] = useState<Record<string, boolean>>({});

  if (!selectedCommitSha || !lineage) {
    return (
      <aside className="flex w-88 shrink-0 flex-col border-l border-slate-800 bg-slate-900/60 p-4 text-xs text-slate-400">
        <div className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Lineage Spotlight
        </div>
        <p className="leading-relaxed">
          Click any commit on the canvas to highlight its origin branch,
          reconstructed container, and downstream merge targets.
        </p>
      </aside>
    );
  }

  const badge = statusBadge(lineage.created_in.status);

  const toggleFile = (path: string) => {
    const next = !expandedFiles[path];
    setExpandedFiles((prev) => ({ ...prev, [path]: next }));
    if (next) {
      void loadFileDiff(selectedCommitSha, path);
    }
  };

  return (
    <aside className="flex w-88 shrink-0 flex-col overflow-y-auto border-l border-slate-800 bg-slate-900/75 p-4 text-xs">
      <div className="mb-3 flex items-center justify-between">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          Lineage Spotlight
        </span>
        <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-mono text-[11px] text-sky-300">
          {commitDetails?.short_sha ?? selectedCommitSha.slice(0, 7)}
        </span>
      </div>

      <h2 className="text-sm font-semibold leading-snug text-slate-100">
        {commitDetails?.summary ?? "Loading commit..."}
      </h2>
      {commitDetails && (
        <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-400">
          <span>{commitDetails.author_name}</span>
          <span>·</span>
          <span>{formatDate(commitDetails.author_time)}</span>
          {commitDetails.rebased_hint && (
            <span className="rounded border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[10px] text-amber-300">
              Rebased / Cherry-picked
            </span>
          )}
        </div>
      )}

      {/* 3-Step Lineage Story Card */}
      <div className="mt-4 space-y-2.5">
        {/* 1. TAKEN FROM */}
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
          <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <GitBranch className="h-3.5 w-3.5 text-sky-400" />
            1. Taken From (Origin)
          </div>
          {lineage.taken_from ? (
            <div className="space-y-1">
              <div className="font-medium text-slate-200">
                {lineage.taken_from.branch_name}
              </div>
              <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                <span className="truncate">
                  <span className="font-mono text-slate-300">
                    {lineage.taken_from.base_commit_short_sha}
                  </span>{" "}
                  · {lineage.taken_from.base_commit_summary}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    void focusOnCommit(lineage.taken_from!.base_commit_sha)
                  }
                  className="inline-flex shrink-0 items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-sky-300 hover:bg-slate-700"
                >
                  <Crosshair className="h-2.5 w-2.5" />
                  Locate
                </button>
              </div>
              <div className="text-[10px] text-slate-500">
                Forked {formatDate(lineage.taken_from.base_commit_timestamp)}
              </div>
            </div>
          ) : (
            <div className="text-[11px] text-slate-500">
              Root / Mainline spine
            </div>
          )}
        </div>

        {/* 2. CREATED IN */}
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
          <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <GitCommitHorizontal className="h-3.5 w-3.5 text-emerald-400" />
            2. Created In (Branch)
          </div>
          <div className="font-medium text-slate-100">
            {lineage.created_in.branch_name}
          </div>
          <div className="mt-1.5 flex flex-wrap items-center gap-2">
            <span
              className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${badge.cls}`}
            >
              {badge.label}
            </span>
            <span className="text-[11px] text-slate-400">
              Commit {lineage.created_in.commit_index} of{" "}
              {lineage.created_in.total_commits_in_branch}
            </span>
          </div>
        </div>

        {/* 3. MERGED INTO */}
        <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
          <div className="mb-1.5 flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
            <GitMerge className="h-3.5 w-3.5 text-amber-400" />
            3. Merged Into (Destination)
          </div>

          {!lineage.merged_into.is_merged && lineage.created_in.status === "Trunk" ? (
            <span className="inline-block rounded border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[11px] font-medium text-indigo-300">
              On trunk
            </span>
          ) : !lineage.merged_into.is_merged ? (
            <span className="inline-block rounded border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-medium text-amber-300">
              Open / Unmerged
            </span>
          ) : (
            <div className="space-y-2">
              {lineage.merged_into.direct_target && (
                <div className="space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-emerald-300">
                      {lineage.merged_into.direct_target.branch_name}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        void focusOnCommit(
                          lineage.merged_into.direct_target!.merge_commit_sha,
                        )
                      }
                      className="inline-flex shrink-0 items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-sky-300 hover:bg-slate-700"
                    >
                      <Crosshair className="h-2.5 w-2.5" />
                      Locate
                    </button>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Via{" "}
                    <span className="font-mono text-slate-300">
                      {lineage.merged_into.direct_target.merge_commit_short_sha}
                    </span>{" "}
                    · {formatDate(lineage.merged_into.direct_target.merge_timestamp)}
                  </div>
                </div>
              )}

              {lineage.merged_into.downstream_reach.length > 0 && (
                <div className="border-t border-slate-800/80 pt-1.5">
                  <div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                    Also Reached
                  </div>
                  <div className="space-y-1">
                    {lineage.merged_into.downstream_reach.map((reach) => (
                      <div
                        key={reach.branch_id}
                        className="flex items-center justify-between text-[11px] text-slate-300"
                      >
                        <span>{reach.branch_name}</span>
                        <button
                          type="button"
                          onClick={() => void focusOnCommit(reach.via_merge_sha)}
                          className="font-mono text-[10px] text-sky-400 hover:underline"
                        >
                          {reach.via_merge_short_sha}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {lineage.merged_into.containing_tags.length > 0 && (
                <div className="flex flex-wrap gap-1 border-t border-slate-800/80 pt-1.5">
                  {lineage.merged_into.containing_tags.map((tag) => (
                    <span
                      key={tag}
                      className="inline-flex items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-200"
                    >
                      <Tag className="h-2.5 w-2.5 text-sky-400" />
                      {tag}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Commit Body */}
      {commitDetails?.body && (
        <div className="mt-4 rounded-lg border border-slate-800 bg-slate-950/40 p-2.5">
          <pre className="whitespace-pre-wrap font-sans text-[11px] leading-relaxed text-slate-300">
            {commitDetails.body}
          </pre>
        </div>
      )}

      {/* Changed Files & Inline Diff */}
      <div className="mt-4 border-t border-slate-800 pt-3">
        <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
          <FileCode2 className="h-3.5 w-3.5" />
          Changed Files ({changedFiles.length})
        </div>
        <div className="space-y-1">
          {changedFiles.map((file) => {
            const fb = fileBadge(file.status);
            const isOpen = !!expandedFiles[file.path];
            const diff = fileDiffs[`${selectedCommitSha}:${file.path}`];

            return (
              <div
                key={file.path}
                className="overflow-hidden rounded border border-slate-800/80 bg-slate-950/50"
              >
                <button
                  type="button"
                  onClick={() => toggleFile(file.path)}
                  className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-[11px] hover:bg-slate-800/60"
                >
                  {isOpen ? (
                    <ChevronDown className="h-3 w-3 shrink-0 text-slate-500" />
                  ) : (
                    <ChevronRight className="h-3 w-3 shrink-0 text-slate-500" />
                  )}
                  <span className={`w-3 shrink-0 font-mono font-bold ${fb.cls}`}>
                    {fb.letter}
                  </span>
                  <span className="flex-1 truncate font-mono text-slate-200">
                    {file.path}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-emerald-400">
                    +{file.additions}
                  </span>
                  <span className="shrink-0 font-mono text-[10px] text-rose-400">
                    -{file.deletions}
                  </span>
                </button>

                {isOpen && (
                  <div className="max-h-64 overflow-auto border-t border-slate-800 bg-slate-950 font-mono text-[10.5px] leading-relaxed">
                    {!diff ? (
                      <div className="p-2 text-slate-500">Loading diff...</div>
                    ) : diff.is_binary ? (
                      <div className="p-2 text-slate-500">Binary file</div>
                    ) : diff.lines.length === 0 ? (
                      <div className="p-2 text-slate-500">No text changes</div>
                    ) : (
                      <div>
                        {diff.lines.map((line, i) => (
                          <div
                            key={i}
                            className={`flex px-2 ${
                              line.kind === "Addition"
                                ? "bg-emerald-500/10 text-emerald-200"
                                : line.kind === "Deletion"
                                  ? "bg-rose-500/10 text-rose-200"
                                  : line.kind === "HunkHeader"
                                    ? "bg-sky-500/10 text-sky-300"
                                    : "text-slate-400"
                            }`}
                          >
                            <span className="w-4 shrink-0 select-none opacity-60">
                              {line.kind === "Addition"
                                ? "+"
                                : line.kind === "Deletion"
                                  ? "-"
                                  : " "}
                            </span>
                            <span className="whitespace-pre">{line.content}</span>
                          </div>
                        ))}
                        {diff.truncated && (
                          <div className="p-2 text-amber-400">
                            Diff truncated at 2,000 lines
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </aside>
  );
}
