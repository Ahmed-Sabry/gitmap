use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub enum BranchStatus {
    Trunk,
    Active,
    Merged,
    MergedAndDeleted,
    /// The upstream side of a non-rebase `git pull` merge: the same branch's remote commits,
    /// not a separate branch that was deleted.
    Pulled,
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

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub enum MergeType {
    #[default]
    None,
    ForwardMerge,
    SyncBackMerge,
    SquashInferred,
}

// ---------------------------------------------------------------------------------------
// Graph payload (wire format)
//
// The graph is the one large IPC message, so it is index-based: commits, branches and
// edges refer to each other by position in `GraphPayload::{commits, branches, authors}`
// instead of repeating 40-char SHAs and branch ids. Empty / default fields are omitted.
// The frontend expands this into its SHA-keyed view in `src/types/decodeGraph.ts`.
// ---------------------------------------------------------------------------------------

fn is_false(b: &bool) -> bool {
    !*b
}

fn is_no_merge(m: &MergeType) -> bool {
    *m == MergeType::None
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct MergeEdge {
    pub id: String,
    /// Index into `GraphPayload::branches`
    pub from_branch: u32,
    /// Index into `GraphPayload::branches`
    pub to_branch: u32,
    /// Index into `GraphPayload::commits`
    pub source_tip: u32,
    /// Index into `GraphPayload::commits`
    pub merge_commit: u32,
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
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub refs: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub pr_number: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub parent_branch_id: Option<String>,
    /// May lie outside the time window, so it is a SHA rather than an index.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub fork_commit_sha: Option<String>,
    pub tip_commit_sha: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub direct_merge_commit_sha: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub target_branch_id: Option<String>,
    /// Visible commits, oldest -> newest, as indices into `GraphPayload::commits`
    pub commits: Vec<u32>,
    pub swimlane_row: usize,
    pub start_col: usize,
    pub end_col: usize,
    pub first_ts: i64,
    pub last_ts: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct Author {
    pub name: String,
    pub initials: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct CommitNode {
    pub sha: String,
    /// Index into `GraphPayload::authors`
    pub author: u32,
    pub timestamp: i64,
    pub committer_timestamp: i64,
    pub summary: String,
    /// Parents inside the window, as indices into `GraphPayload::commits`
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub parents: Vec<u32>,
    /// Index into `GraphPayload::branches`
    pub branch: u32,
    pub index_in_branch: usize,
    #[serde(default, skip_serializing_if = "is_no_merge")]
    pub merge_type: MergeType,
    pub column: usize,
    /// True for any merge, even if some parents are outside the window
    #[serde(default, skip_serializing_if = "is_false")]
    pub is_merge: bool,
    #[serde(default, skip_serializing_if = "is_false")]
    pub rebased_hint: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub refs: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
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
    pub authors: Vec<Author>,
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

// ---------------------------------------------------------------------------------------
// Branch review: everything about one lane, over its whole history (not the time window).

/// One commit of a reviewed branch.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct ReviewCommit {
    pub sha: String,
    pub short_sha: String,
    pub summary: String,
    pub author: String,
    pub timestamp: i64,
    pub parent_count: usize,
    pub merge_type: MergeType,
    /// For a merge commit: the lane it brought in, when that lane is known.
    pub merged_branch_id: Option<String>,
    pub merged_branch_name: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct ReviewAuthor {
    pub name: String,
    pub commits: usize,
}

/// A merge between the reviewed branch and another lane, in either direction.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct BranchLink {
    pub edge_id: String,
    /// The lane on the other side of the merge.
    pub branch_id: String,
    pub branch_name: String,
    pub branch_status: BranchStatus,
    pub merge_type: MergeType,
    pub is_inferred: bool,
    pub merge_commit_sha: String,
    pub merge_commit_short_sha: String,
    pub merge_timestamp: i64,
    pub merger: String,
    /// The last commit of the source lane that the merge brought in.
    pub source_tip_sha: String,
    pub source_tip_short_sha: String,
}

/// A lane taken from (forked off) the reviewed branch.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct BranchChild {
    pub branch_id: String,
    pub branch_name: String,
    pub status: BranchStatus,
    pub kind: BranchKind,
    pub fork_commit_sha: String,
    pub fork_commit_short_sha: String,
    pub fork_timestamp: i64,
    pub commit_count: usize,
    /// The child was merged back into the reviewed branch.
    pub merged_back: bool,
}

/// The commit a branch's cumulative changes are shown against.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct CompareBase {
    pub sha: String,
    pub short_sha: String,
    pub summary: String,
    pub timestamp: i64,
    /// The lane the base commit lives on.
    pub branch_id: Option<String>,
    pub branch_name: Option<String>,
    /// How the base was chosen: "merge-base" or "fork-point".
    pub method: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct BranchReview {
    pub branch_id: String,
    pub branch_name: String,
    pub kind: BranchKind,
    pub status: BranchStatus,
    pub name_source: NameSource,
    pub refs: Vec<String>,
    pub pr_number: Option<u64>,
    pub tip_sha: String,
    pub total_commits: usize,
    /// Oldest -> newest; only the newest `MAX_REVIEW_COMMITS` when the lane is longer.
    pub commits: Vec<ReviewCommit>,
    pub authors: Vec<ReviewAuthor>,
    pub first_ts: i64,
    pub last_ts: i64,
    pub taken_from: Option<LineageOrigin>,
    /// Merges of this lane into other lanes, oldest first.
    pub merged_into: Vec<BranchLink>,
    /// Merges of other lanes into this one (forward merges and syncs from its parent), oldest first.
    pub merged_in: Vec<BranchLink>,
    pub merged_in_total: usize,
    /// Pulls of the lane's own remote work (`git pull` merges).
    pub pulls: usize,
    /// Lanes taken from this one, oldest fork first.
    pub children: Vec<BranchChild>,
    pub children_total: usize,
    /// Where the lane's tip ended up: direct target, lanes reached later, containing tags.
    pub destination: LineageDestination,
    pub compare_base: Option<CompareBase>,
    pub highlight_shas: Vec<String>,
    pub highlight_branch_ids: Vec<String>,
    pub highlight_edge_ids: Vec<String>,
}

/// A branch's cumulative changes, compare base -> tip.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS), ts(export))]
pub struct BranchChanges {
    pub branch_id: String,
    pub base: Option<CompareBase>,
    pub tip_sha: String,
    pub files: Vec<ChangedFile>,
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

/// Convenience lookups over the index-based payload (used by tests and Rust callers).
impl GraphPayload {
    pub fn sha(&self, commit: u32) -> &str {
        &self.commits[commit as usize].sha
    }

    pub fn branch_commit_shas(&self, branch: &BranchContainer) -> Vec<String> {
        branch.commits.iter().map(|&c| self.sha(c).to_string()).collect()
    }

    pub fn commit_by_sha(&self, sha: &str) -> Option<&CommitNode> {
        self.commits.iter().find(|c| c.sha == sha)
    }

    pub fn edge_merge_sha(&self, edge: &MergeEdge) -> &str {
        self.sha(edge.merge_commit)
    }
}
