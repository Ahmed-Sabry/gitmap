export type BranchStatus = "Trunk" | "Active" | "MergedAndDeleted" | "Stale";

export type MergeType =
  | "None"
  | "ForwardMerge"
  | "SyncBackMerge"
  | "SquashInferred";

export interface BranchContainer {
  id: string;
  display_name: string;
  status: BranchStatus;
  parent_branch_id: string | null;
  fork_commit_sha: string | null;
  tip_commit_sha: string;
  direct_merge_commit_sha: string | null;
  target_branch_id: string | null;
  commit_shas: string[];
  swimlane_row: number;
}

export interface CommitNode {
  sha: string;
  short_sha: string;
  author: string;
  timestamp: number;
  summary: string;
  parent_shas: string[];
  owning_branch_id: string;
  index_in_branch: number;
  merge_type: MergeType;
}

export interface RepositoryGraph {
  repo_path: string;
  repo_name: string;
  branches: BranchContainer[];
  commits: CommitNode[];
}

export type TimeWindow = "30d" | "3m" | "1y" | "all";
