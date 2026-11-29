// IPC types. Everything the Rust side sends is generated from `src-tauri/src/models.rs` by
// ts-rs into `./generated` (run `cargo test` in `src-tauri` after changing a model).

export type { BranchStatus } from "./generated/BranchStatus";
export type { BranchKind } from "./generated/BranchKind";
export type { NameSource } from "./generated/NameSource";
export type { MergeType } from "./generated/MergeType";
export type { MergeEdge } from "./generated/MergeEdge";
export type { BranchContainer } from "./generated/BranchContainer";
export type { CommitNode } from "./generated/CommitNode";
export type { RepoSummary } from "./generated/RepoSummary";
export type { GraphPayload } from "./generated/GraphPayload";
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
