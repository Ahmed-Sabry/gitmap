export type BranchStatus =
  | "Trunk"
  | "Active"
  | "Merged"
  | "MergedAndDeleted"
  | "Stale";

export type BranchKind = "Trunk" | "Live" | "Ghost" | "Detached";

export type NameSource = "Ref" | "MergeMessage" | "Fallback";

export type MergeType =
  | "None"
  | "ForwardMerge"
  | "SyncBackMerge"
  | "SquashInferred";

export interface MergeEdge {
  id: string;
  from_branch_id: string;
  to_branch_id: string;
  source_tip_sha: string;
  merge_commit_sha: string;
  merge_type: MergeType;
  is_inferred: boolean;
}

export interface BranchContainer {
  id: string;
  display_name: string;
  kind: BranchKind;
  status: BranchStatus;
  name_source: NameSource;
  refs: string[];
  pr_number: number | null;
  parent_branch_id: string | null;
  fork_commit_sha: string | null;
  tip_commit_sha: string;
  direct_merge_commit_sha: string | null;
  target_branch_id: string | null;
  commit_shas: string[];
  merge_edges: MergeEdge[];
  swimlane_row: number;
  start_col: number;
  end_col: number;
  first_ts: number;
  last_ts: number;
}

export interface CommitNode {
  sha: string;
  short_sha: string;
  author: string;
  author_initials: string;
  timestamp: number;
  committer_timestamp: number;
  summary: string;
  parent_shas: string[];
  owning_branch_id: string;
  index_in_branch: number;
  merge_type: MergeType;
  column: number;
  swimlane_row: number;
  is_merge: boolean;
  rebased_hint: boolean;
  tags: string[];
  refs: string[];
  pr_number: number | null;
}

export interface RepoSummary {
  repo_id: string;
  repo_path: string;
  repo_name: string;
  head_branch: string | null;
  total_commits: number;
  trunk_patterns: string[];
  branches_count: number;
}

export interface GraphPayload {
  repo_id: string;
  repo_path: string;
  repo_name: string;
  branches: BranchContainer[];
  commits: CommitNode[];
  edges: MergeEdge[];
  total_commits: number;
  window_commits: number;
  min_ts: number;
  max_ts: number;
  max_col: number;
  max_row: number;
}

export type TimeWindow =
  | { kind: "days30" }
  | { kind: "months3" }
  | { kind: "year1" }
  | { kind: "all" }
  | { kind: "custom"; from: number; to: number };

export interface LineageOrigin {
  branch_id: string;
  branch_name: string;
  base_commit_sha: string;
  base_commit_short_sha: string;
  base_commit_summary: string;
  base_commit_timestamp: number;
}

export interface LineageBranch {
  branch_id: string;
  branch_name: string;
  status: BranchStatus;
  kind: BranchKind;
  commit_index: number;
  total_commits_in_branch: number;
}

export interface LineageReach {
  branch_id: string;
  branch_name: string;
  via_merge_sha: string;
  via_merge_short_sha: string;
  merge_timestamp: number;
}

export interface LineageDirectTarget {
  branch_id: string;
  branch_name: string;
  merge_commit_sha: string;
  merge_commit_short_sha: string;
  merge_timestamp: number;
  merger: string;
}

export interface LineageDestination {
  is_merged: boolean;
  direct_target: LineageDirectTarget | null;
  downstream_reach: LineageReach[];
  containing_tags: string[];
}

export interface LineageInfo {
  commit_sha: string;
  taken_from: LineageOrigin | null;
  created_in: LineageBranch;
  merged_into: LineageDestination;
  highlight_shas: string[];
  highlight_branch_ids: string[];
  highlight_edge_ids: string[];
}

export interface CommitDetails {
  sha: string;
  short_sha: string;
  author_name: string;
  author_email: string;
  author_time: number;
  committer_name: string;
  committer_time: number;
  summary: string;
  body: string;
  parent_shas: string[];
  refs: string[];
  tags: string[];
  rebased_hint: boolean;
}

export type FileChangeStatus = "Added" | "Modified" | "Deleted" | "Renamed" | "Copied";

export interface ChangedFile {
  path: string;
  old_path: string | null;
  status: FileChangeStatus;
  additions: number;
  deletions: number;
}

export type DiffLineKind =
  | "Context"
  | "Addition"
  | "Deletion"
  | "HunkHeader";

export interface DiffLine {
  kind: DiffLineKind;
  content: string;
  old_line: number | null;
  new_line: number | null;
}

export interface FileDiff {
  path: string;
  is_binary: boolean;
  truncated: boolean;
  lines: DiffLine[];
}

export type SearchHitKind = "Commit" | "Branch" | "Tag" | "Author" | "Pr";

export interface SearchHit {
  kind: SearchHitKind;
  id: string;
  title: string;
  subtitle: string;
  sha: string | null;
  branch_id: string | null;
  score: number;
}

export interface RecentRepo {
  path: string;
  name: string;
  lastOpened: number;
}

export interface DeclutterFilters {
  groupLinear: boolean;
  hideSyncMerges: boolean;
  hideStale: boolean;
}
