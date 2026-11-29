use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub enum BranchStatus {
    Trunk,
    Active,
    Merged,
    MergedAndDeleted,
    Stale,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub enum BranchKind {
    Trunk,
    Live,
    Ghost,
    Detached,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub enum NameSource {
    Ref,
    MergeMessage,
    Fallback,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub enum MergeType {
    None,
    ForwardMerge,
    SyncBackMerge,
    SquashInferred,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct MergeEdge {
    pub id: String,
    pub from_branch_id: String,
    pub to_branch_id: String,
    pub source_tip_sha: String,
    pub merge_commit_sha: String,
    pub merge_type: MergeType,
    pub is_inferred: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct BranchContainer {
    pub id: String,
    pub display_name: String,
    pub kind: BranchKind,
    pub status: BranchStatus,
    pub name_source: NameSource,
    pub refs: Vec<String>,
    pub pr_number: Option<u64>,
    pub parent_branch_id: Option<String>,
    pub fork_commit_sha: Option<String>,
    pub tip_commit_sha: String,
    pub direct_merge_commit_sha: Option<String>,
    pub target_branch_id: Option<String>,
    pub commit_shas: Vec<String>,
    pub merge_edges: Vec<MergeEdge>,
    pub swimlane_row: usize,
    pub start_col: usize,
    pub end_col: usize,
    pub first_ts: i64,
    pub last_ts: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct CommitNode {
    pub sha: String,
    pub short_sha: String,
    pub author: String,
    pub author_initials: String,
    pub timestamp: i64,
    pub committer_timestamp: i64,
    pub summary: String,
    pub parent_shas: Vec<String>,
    pub owning_branch_id: String,
    pub index_in_branch: usize,
    pub merge_type: MergeType,
    pub column: usize,
    pub swimlane_row: usize,
    pub is_merge: bool,
    pub rebased_hint: bool,
    pub tags: Vec<String>,
    pub refs: Vec<String>,
    pub pr_number: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct RepoSummary {
    pub repo_id: String,
    pub repo_path: String,
    pub repo_name: String,
    pub head_branch: Option<String>,
    pub total_commits: usize,
    pub trunk_patterns: Vec<String>,
    pub branches_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct GraphPayload {
    pub repo_id: String,
    pub repo_path: String,
    pub repo_name: String,
    pub branches: Vec<BranchContainer>,
    pub commits: Vec<CommitNode>,
    pub edges: Vec<MergeEdge>,
    pub total_commits: usize,
    pub window_commits: usize,
    pub min_ts: i64,
    pub max_ts: i64,
    pub max_col: usize,
    pub max_row: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum TimeWindow {
    Days30,
    Months3,
    Year1,
    All,
    Custom { from: i64, to: i64 },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct LineageOrigin {
    pub branch_id: String,
    pub branch_name: String,
    pub base_commit_sha: String,
    pub base_commit_short_sha: String,
    pub base_commit_summary: String,
    pub base_commit_timestamp: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct LineageBranch {
    pub branch_id: String,
    pub branch_name: String,
    pub status: BranchStatus,
    pub kind: BranchKind,
    pub commit_index: usize,
    pub total_commits_in_branch: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct LineageReach {
    pub branch_id: String,
    pub branch_name: String,
    pub via_merge_sha: String,
    pub via_merge_short_sha: String,
    pub merge_timestamp: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct LineageDirectTarget {
    pub branch_id: String,
    pub branch_name: String,
    pub merge_commit_sha: String,
    pub merge_commit_short_sha: String,
    pub merge_timestamp: i64,
    pub merger: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct LineageDestination {
    pub is_merged: bool,
    pub direct_target: Option<LineageDirectTarget>,
    pub downstream_reach: Vec<LineageReach>,
    pub containing_tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct LineageInfo {
    pub commit_sha: String,
    pub taken_from: Option<LineageOrigin>,
    pub created_in: LineageBranch,
    pub merged_into: LineageDestination,
    pub highlight_shas: Vec<String>,
    pub highlight_branch_ids: Vec<String>,
    pub highlight_edge_ids: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct CommitDetails {
    pub sha: String,
    pub short_sha: String,
    pub author_name: String,
    pub author_email: String,
    pub author_time: i64,
    pub committer_name: String,
    pub committer_time: i64,
    pub summary: String,
    pub body: String,
    pub parent_shas: Vec<String>,
    pub refs: Vec<String>,
    pub tags: Vec<String>,
    pub rebased_hint: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub enum FileChangeStatus {
    Added,
    Modified,
    Deleted,
    Renamed,
    Copied,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct ChangedFile {
    pub path: String,
    pub old_path: Option<String>,
    pub status: FileChangeStatus,
    pub additions: usize,
    pub deletions: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub enum DiffLineKind {
    Context,
    Addition,
    Deletion,
    HunkHeader,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct DiffLine {
    pub kind: DiffLineKind,
    pub content: String,
    pub old_line: Option<u32>,
    pub new_line: Option<u32>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct FileDiff {
    pub path: String,
    pub is_binary: bool,
    pub truncated: bool,
    pub lines: Vec<DiffLine>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub enum SearchHitKind {
    Commit,
    Branch,
    Tag,
    Author,
    Pr,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct SearchHit {
    pub kind: SearchHitKind,
    pub id: String,
    pub title: String,
    pub subtitle: String,
    pub sha: Option<String>,
    pub branch_id: Option<String>,
    pub score: u32,
}
