use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum BranchStatus {
    Trunk,
    Active,
    MergedAndDeleted,
    Stale,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub enum MergeType {
    None,
    ForwardMerge,
    SyncBackMerge,
    SquashInferred,
}

#[derive(Debug, Clone, Serialize)]
pub struct BranchContainer {
    pub id: String,
    pub display_name: String,
    pub status: BranchStatus,
    pub parent_branch_id: Option<String>,
    pub fork_commit_sha: Option<String>,
    pub tip_commit_sha: String,
    pub direct_merge_commit_sha: Option<String>,
    pub target_branch_id: Option<String>,
    pub commit_shas: Vec<String>,
    pub swimlane_row: usize,
}

#[derive(Debug, Clone, Serialize)]
pub struct CommitNode {
    pub sha: String,
    pub short_sha: String,
    pub author: String,
    pub timestamp: i64,
    pub summary: String,
    pub parent_shas: Vec<String>,
    pub owning_branch_id: String,
    pub index_in_branch: usize,
    pub merge_type: MergeType,
}

#[derive(Debug, Clone, Serialize)]
pub struct RepositoryGraph {
    pub repo_path: String,
    pub repo_name: String,
    pub branches: Vec<BranchContainer>,
    pub commits: Vec<CommitNode>,
}
