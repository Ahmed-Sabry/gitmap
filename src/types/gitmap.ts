// IPC types. Everything the Rust side sends is generated from `src-tauri/src/models.rs` by
// ts-rs into `./generated` (run `cargo test` in `src-tauri` after changing a model).
//
// The graph is the exception: it arrives in a compact, index-based wire format
// (`WireGraphPayload`) and is expanded by `decodeGraph()` into the SHA-keyed view below,
// which is what the canvas, store and components work with.

export type { BranchStatus } from "./generated/BranchStatus";
export type { BranchKind } from "./generated/BranchKind";
export type { NameSource } from "./generated/NameSource";
export type { MergeType } from "./generated/MergeType";
export type { RepoSummary } from "./generated/RepoSummary";
export type { TimeWindow } from "./generated/TimeWindow";
export type { LineageOrigin } from "./generated/LineageOrigin";
export type { LineageBranch } from "./generated/LineageBranch";
export type { LineageReach } from "./generated/LineageReach";
export type { LineageDirectTarget } from "./generated/LineageDirectTarget";
export type { LineageDestination } from "./generated/LineageDestination";
export type { LineageInfo } from "./generated/LineageInfo";
export type { CommitDetails } from "./generated/CommitDetails";
export type { FileChangeStatus } from "./generated/FileChangeStatus";
export type { ChangedFile } from "./generated/ChangedFile";
export type { DiffLineKind } from "./generated/DiffLineKind";
export type { DiffLine } from "./generated/DiffLine";
export type { FileDiff } from "./generated/FileDiff";
export type { SearchHitKind } from "./generated/SearchHitKind";
export type { SearchHit } from "./generated/SearchHit";
export type { ReviewCommit } from "./generated/ReviewCommit";
export type { ReviewAuthor } from "./generated/ReviewAuthor";
export type { BranchLink } from "./generated/BranchLink";
export type { BranchChild } from "./generated/BranchChild";
export type { CompareBase } from "./generated/CompareBase";
export type { BranchReview } from "./generated/BranchReview";
export type { BranchChanges } from "./generated/BranchChanges";

export type { GraphPayload as WireGraphPayload } from "./generated/GraphPayload";
export type { BranchContainer as WireBranch } from "./generated/BranchContainer";
export type { CommitNode as WireCommit } from "./generated/CommitNode";
export type { MergeEdge as WireEdge } from "./generated/MergeEdge";
export type { Author as WireAuthor } from "./generated/Author";

import type { BranchKind } from "./generated/BranchKind";
import type { BranchStatus } from "./generated/BranchStatus";
import type { MergeType } from "./generated/MergeType";
import type { NameSource } from "./generated/NameSource";

// ---- Decoded graph view (produced by decodeGraph) -------------------------------------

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
  /** Commits inside the current time window, oldest -> newest */
  commit_shas: string[];
  /** Edges leaving this branch */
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
  /** Author time (unix seconds) */
  timestamp: number;
  committer_timestamp: number;
  summary: string;
  /** Parents inside the current time window only */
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

/** What the map's spotlight highlights: a commit's lineage or a selected branch's relatives. */
export interface Highlight {
  highlight_shas: string[];
  highlight_branch_ids: string[];
  highlight_edge_ids: string[];
}

// ---- Frontend-only state ---------------------------------------------------------------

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
