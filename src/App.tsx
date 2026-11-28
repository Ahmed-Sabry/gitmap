import { useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { BranchCanvas } from "./components/BranchCanvas";
import { BranchSidebar } from "./components/BranchSidebar";
import { LineageSpotlight } from "./components/LineageSpotlight";
import { Toolbar } from "./components/Toolbar";
import type { CommitNode, RepositoryGraph, TimeWindow } from "./types/gitmap";

export function App() {
  const [graph, setGraph] = useState<RepositoryGraph | null>(null);
  const [selectedBranchId, setSelectedBranchId] = useState<string | null>(null);
  const [selectedCommit, setSelectedCommit] = useState<CommitNode | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [timeWindow, setTimeWindow] = useState<TimeWindow>("3m");
  const [zoomPercent, setZoomPercent] = useState(100);
  const [error, setError] = useState<string | null>(null);

  const handleOpenRepo = async () => {
    setError(null);
    try {
      const selectedPath = await open({
        directory: true,
        multiple: false,
        title: "Open Local Git Repository",
      });

      if (!selectedPath || typeof selectedPath !== "string") {
        return;
      }

      const result = await invoke<RepositoryGraph>("open_repository", {
        path: selectedPath,
      });
      setGraph(result);
      setSelectedCommit(result.commits[0] ?? null);
      setSelectedBranchId(result.branches[0]?.id ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const owningBranch = useMemo(() => {
    if (!graph || !selectedCommit) return null;
    return (
      graph.branches.find((b) => b.id === selectedCommit.owning_branch_id) ??
      null
    );
  }, [graph, selectedCommit]);

  const parentBranch = useMemo(() => {
    if (!graph || !owningBranch?.parent_branch_id) return null;
    return (
      graph.branches.find((b) => b.id === owningBranch.parent_branch_id) ?? null
    );
  }, [graph, owningBranch]);

  const targetBranch = useMemo(() => {
    if (!graph || !owningBranch?.target_branch_id) return null;
    return (
      graph.branches.find((b) => b.id === owningBranch.target_branch_id) ?? null
    );
  }, [graph, owningBranch]);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      <Toolbar
        repoName={graph?.repo_name ?? null}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        timeWindow={timeWindow}
        onTimeWindowChange={setTimeWindow}
        zoomPercent={zoomPercent}
        onZoomChange={setZoomPercent}
        onOpenRepo={handleOpenRepo}
      />

      {error && (
        <div className="border-b border-rose-500/40 bg-rose-950/60 px-4 py-2 text-xs text-rose-200">
          {error}
        </div>
      )}

      <div className="flex min-h-0 flex-1">
        <BranchSidebar
          branches={graph?.branches ?? []}
          selectedBranchId={selectedBranchId}
          onSelectBranch={(branchId) => {
            setSelectedBranchId(branchId);
            const firstCommit = graph?.commits.find(
              (c) => c.owning_branch_id === branchId,
            );
            if (firstCommit) setSelectedCommit(firstCommit);
          }}
        />
        <BranchCanvas
          graph={graph}
          selectedCommitSha={selectedCommit?.sha ?? null}
          zoomPercent={zoomPercent}
          onSelectCommit={(commit) => {
            setSelectedCommit(commit);
            setSelectedBranchId(commit.owning_branch_id);
          }}
          onOpenRepo={handleOpenRepo}
        />
        <LineageSpotlight
          selectedCommit={selectedCommit}
          owningBranch={owningBranch}
          parentBranch={parentBranch}
          targetBranch={targetBranch}
        />
      </div>
    </div>
  );
}

export default App;
