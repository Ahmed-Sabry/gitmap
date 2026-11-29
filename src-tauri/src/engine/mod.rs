pub mod classify;
pub mod diff;
pub mod integration;
pub mod layout;
pub mod lineage;
pub mod loader;
pub mod naming;
pub mod reconstruct;
pub mod review;
pub mod search;
pub mod trunk;

use std::collections::HashMap;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::engine::classify::classify_graph;
use crate::engine::integration::detect_integrations;
use crate::engine::layout::compute_layout;
use crate::engine::lineage::compute_lineage;
use crate::engine::loader::{load_from_repo, open_repo, read_ref_snapshot, CommitArena};
use crate::engine::reconstruct::{
    reconstruct_branches, spine_branch, spine_parent, ReconstructedGraph,
};
use crate::engine::review::{compare_base, compute_branch_review, describe_compare_base};
use crate::engine::search::search_graph;
use crate::engine::trunk::default_trunk_patterns;
use crate::error::GitMapError;
use crate::models::{
    Author, BranchChanges, BranchContainer, BranchReview, ChangedFile, CommitDetails, CommitNode, FileDiff, GraphPayload,
    LineageInfo, MergeEdge, MergeType, RepoSummary, SearchHit, TimeWindow,
};

pub struct RepoEngine {
    pub repo_id: String,
    /// Kept open for the session so commit details and diffs don't reopen the repository.
    pub repo: gix::ThreadSafeRepository,
    pub arena: CommitArena,
    pub trunk_patterns: Vec<String>,
    pub max_commits: Option<usize>,
    /// Fixed "now" used for staleness instead of the wall clock (tests, reproducible runs).
    pub reference_ts: Option<i64>,
    pub reconstructed: ReconstructedGraph,
    pub commit_merge_types: Vec<MergeType>,
}

fn current_unix_ts() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// Reconstructs branches, classifies merges and finds branches whose work reached a trunk
/// without a merge commit (contained, squashed, rebased). A branch is stale when its tip is
/// older than the threshold relative to `now_ts` (the wall clock unless a reference time is
/// pinned).
fn analyze(
    repo: &gix::Repository,
    arena: &CommitArena,
    patterns: &[String],
    now_ts: i64,
) -> (ReconstructedGraph, Vec<MergeType>) {
    let mut reconstructed = reconstruct_branches(arena, patterns);
    let mut commit_merge_types = classify_graph(arena, &mut reconstructed, now_ts);
    detect_integrations(repo, arena, &mut reconstructed, &mut commit_merge_types);
    (reconstructed, commit_merge_types)
}

impl RepoEngine {
    pub fn open(
        repo_id: String,
        path: &str,
        trunk_patterns: Option<Vec<String>>,
        max_commits: Option<usize>,
    ) -> Result<Self, GitMapError> {
        Self::open_at(repo_id, path, trunk_patterns, max_commits, None)
    }

    /// Like [`RepoEngine::open`], but measures staleness against `reference_ts` when given.
    pub fn open_at(
        repo_id: String,
        path: &str,
        trunk_patterns: Option<Vec<String>>,
        max_commits: Option<usize>,
        reference_ts: Option<i64>,
    ) -> Result<Self, GitMapError> {
        let repo = open_repo(path)?;
        let arena = load_from_repo(&repo, path, max_commits)?;
        let patterns = trunk_patterns.unwrap_or_else(default_trunk_patterns);
        let now_ts = reference_ts.unwrap_or_else(current_unix_ts);
        let (reconstructed, commit_merge_types) = analyze(&repo, &arena, &patterns, now_ts);

        Ok(Self {
            repo_id,
            repo: repo.into_sync(),
            arena,
            trunk_patterns: patterns,
            max_commits,
            reference_ts,
            reconstructed,
            commit_merge_types,
        })
    }

    fn now_ts(&self) -> i64 {
        self.reference_ts.unwrap_or_else(current_unix_ts)
    }

    pub fn set_trunk_patterns(&mut self, patterns: Vec<String>) {
        self.trunk_patterns = patterns;
        let (reconstructed, commit_merge_types) = analyze(
            &self.repo.to_thread_local(),
            &self.arena,
            &self.trunk_patterns,
            self.now_ts(),
        );
        self.reconstructed = reconstructed;
        self.commit_merge_types = commit_merge_types;
    }

    /// True if any branch, tag or HEAD now points somewhere other than at load time.
    pub fn refs_changed(&self) -> bool {
        read_ref_snapshot(&self.repo.to_thread_local()) != self.arena.ref_snapshot
    }

    /// Reloads the repository in place, keeping the session's trunk patterns and commit limit.
    pub fn reload(&mut self) -> Result<(), GitMapError> {
        *self = self.reopen()?;
        Ok(())
    }

    /// Loads a fresh engine for the same repository and settings without touching `self`, so
    /// callers can do the expensive work outside any lock and swap the result in afterwards.
    pub fn reopen(&self) -> Result<Self, GitMapError> {
        Self::open_at(
            self.repo_id.clone(),
            &self.arena.repo_path,
            Some(self.trunk_patterns.clone()),
            self.max_commits,
            self.reference_ts,
        )
    }

    pub fn summary(&self) -> RepoSummary {
        RepoSummary {
            repo_id: self.repo_id.clone(),
            repo_path: self.arena.repo_path.clone(),
            repo_name: self.arena.repo_name.clone(),
            head_branch: self.arena.refs.head_branch.clone(),
            total_commits: self.arena.commits.len(),
            trunk_patterns: self.trunk_patterns.clone(),
            branches_count: self.reconstructed.containers.len(),
        }
    }

    pub fn build_graph_payload(&self, window: &TimeWindow) -> GraphPayload {
        graph_payload(
            &self.repo_id,
            &self.arena,
            &self.reconstructed,
            &self.commit_merge_types,
            window,
        )
    }

    pub fn get_lineage(&self, sha: &str) -> Result<LineageInfo, GitMapError> {
        let idx = self
            .arena
            .sha_to_idx
            .get(sha)
            .copied()
            .ok_or_else(|| GitMapError::CommitNotFound(sha.to_string()))?;
        Ok(compute_lineage(&self.arena, &self.reconstructed, idx))
    }

    pub fn get_commit_details(&self, sha: &str) -> Result<CommitDetails, GitMapError> {
        let idx = self
            .arena
            .sha_to_idx
            .get(sha)
            .copied()
            .ok_or_else(|| GitMapError::CommitNotFound(sha.to_string()))?;
        diff::get_commit_details(&self.repo.to_thread_local(), &self.arena, idx)
    }

    pub fn get_changed_files(&self, sha: &str) -> Result<Vec<ChangedFile>, GitMapError> {
        let idx = self
            .arena
            .sha_to_idx
            .get(sha)
            .copied()
            .ok_or_else(|| GitMapError::CommitNotFound(sha.to_string()))?;
        diff::get_changed_files(&self.repo.to_thread_local(), &self.arena, idx, self.diff_base(idx))
    }

    pub fn get_file_diff(&self, sha: &str, path: &str) -> Result<FileDiff, GitMapError> {
        let idx = self
            .arena
            .sha_to_idx
            .get(sha)
            .copied()
            .ok_or_else(|| GitMapError::CommitNotFound(sha.to_string()))?;
        diff::get_file_diff(
            &self.repo.to_thread_local(),
            &self.arena,
            idx,
            self.diff_base(idx),
            path,
        )
    }

    fn container_idx(&self, branch_id: &str) -> Result<usize, GitMapError> {
        self.reconstructed
            .containers
            .iter()
            .position(|c| c.id == branch_id)
            .ok_or_else(|| GitMapError::BranchNotFound(branch_id.to_string()))
    }

    pub fn get_branch_review(&self, branch_id: &str) -> Result<BranchReview, GitMapError> {
        let c_idx = self.container_idx(branch_id)?;
        Ok(compute_branch_review(
            &self.arena,
            &self.reconstructed,
            &self.commit_merge_types,
            c_idx,
        ))
    }

    /// The branch's cumulative changes, compare base -> tip. Empty for a trunk with no base.
    pub fn get_branch_changes(&self, branch_id: &str) -> Result<BranchChanges, GitMapError> {
        let c_idx = self.container_idx(branch_id)?;
        let tip = self.reconstructed.containers[c_idx].tip_commit_idx;
        let files = match compare_base(&self.arena, &self.reconstructed, c_idx) {
            Some((base, _)) => {
                diff::get_changed_files(&self.repo.to_thread_local(), &self.arena, tip, Some(base))?
            }
            None => Vec::new(),
        };
        Ok(BranchChanges {
            branch_id: branch_id.to_string(),
            base: describe_compare_base(&self.arena, &self.reconstructed, c_idx),
            tip_sha: self.arena.commits[tip as usize].sha.clone(),
            files,
        })
    }

    pub fn get_branch_file_diff(&self, branch_id: &str, path: &str) -> Result<FileDiff, GitMapError> {
        let c_idx = self.container_idx(branch_id)?;
        let tip = self.reconstructed.containers[c_idx].tip_commit_idx;
        let base = compare_base(&self.arena, &self.reconstructed, c_idx).map(|(b, _)| b);
        diff::get_file_diff(&self.repo.to_thread_local(), &self.arena, tip, base, path)
    }

    /// The parent a commit's changes are shown against: the one its lane continues through.
    /// That is the first parent, except at a foxtrot merge, where the lane's own history is the
    /// second parent and the first is the branch being brought in.
    fn diff_base(&self, idx: u32) -> Option<u32> {
        let branch = self.reconstructed.commit_owner[idx as usize]
            .and_then(|c| spine_branch(&self.reconstructed.containers[c]));
        spine_parent(&self.arena, idx, branch)
    }

    pub fn search(&self, query: &str, limit: usize) -> Vec<SearchHit> {
        search_graph(&self.arena, &self.reconstructed, query, limit)
    }
}

/// Builds the index-based graph payload for the commits inside `window`.
pub fn graph_payload(
repo_id: &str,
arena: &CommitArena,
reconstructed: &ReconstructedGraph,
commit_merge_types: &[MergeType],
window: &TimeWindow,
) -> GraphPayload {
    let n = arena.commits.len();
    let commits_src = &arena.commits;
    let containers = &reconstructed.containers;
    let max_repo_ts = commits_src.iter().map(|c| c.committer_time).max().unwrap_or(0);
    let min_repo_ts = commits_src.iter().map(|c| c.committer_time).min().unwrap_or(0);

    let (from_ts, to_ts) = match window {
        TimeWindow::Days30 => (max_repo_ts - 30 * 86_400, i64::MAX),
        TimeWindow::Months3 => (max_repo_ts - 90 * 86_400, i64::MAX),
        TimeWindow::Year1 => (max_repo_ts - 365 * 86_400, i64::MAX),
        TimeWindow::All => (i64::MIN, i64::MAX),
        TimeWindow::Custom { from, to } => (*from, *to),
    };
    let visible: Vec<bool> = commits_src
        .iter()
        .map(|c| c.committer_time >= from_ts && c.committer_time <= to_ts)
        .collect();

    // A fork commit outside the window is not sent; the frontend draws a stub fork curve.
    let layout = compute_layout(arena, reconstructed, &visible);

    // Payload positions: arena commit idx -> commits[i], container idx -> branches[j]
    let mut commit_pos: Vec<Option<u32>> = vec![None; n];
    let mut next = 0u32;
    for (idx, &vis) in visible.iter().enumerate() {
        if vis {
            commit_pos[idx] = Some(next);
            next += 1;
        }
    }
    let mut branch_pos: Vec<Option<u32>> = vec![None; containers.len()];
    let mut next = 0u32;
    for (c_idx, c) in containers.iter().enumerate() {
        if c.commit_indices.iter().any(|&i| visible[i as usize]) {
            branch_pos[c_idx] = Some(next);
            next += 1;
        }
    }

    let mut branches = Vec::new();
    for (c_idx, c) in containers.iter().enumerate() {
        if branch_pos[c_idx].is_none() {
            continue;
        }
        let vis_commits: Vec<u32> = c
            .commit_indices
            .iter()
            .filter_map(|&idx| commit_pos[idx as usize])
            .collect();
        let first_vis = c.commit_indices.iter().find(|&&i| visible[i as usize]);
        let last_vis = c.commit_indices.iter().rev().find(|&&i| visible[i as usize]);
        let ts = |idx: Option<&u32>| idx.map_or(0, |&i| commits_src[i as usize].committer_time);
        branches.push(BranchContainer {
            id: c.id.clone(),
            display_name: c.display_name.clone(),
            kind: c.kind,
            status: c.status,
            name_source: c.name_source,
            refs: c.refs.clone(),
            pr_number: c.pr_number,
            parent_branch_id: c.parent_container.map(|p| containers[p].id.clone()),
            fork_commit_sha: c.fork_commit_idx.map(|f| commits_src[f as usize].sha.clone()),
            tip_commit_sha: commits_src[c.tip_commit_idx as usize].sha.clone(),
            direct_merge_commit_sha: c
                .direct_merge_commit_idx
                .map(|m| commits_src[m as usize].sha.clone()),
            target_branch_id: c.target_container.map(|t| containers[t].id.clone()),
            commits: vis_commits,
            swimlane_row: layout.container_row[c_idx],
            start_col: layout.container_start_col[c_idx],
            end_col: layout.container_end_col[c_idx],
            first_ts: ts(first_vis),
            last_ts: ts(last_vis),
        });
    }

    // An edge is shown only if both of its commits (hence both branches) are visible
    let edges: Vec<MergeEdge> = reconstructed
        .edges
        .iter()
        .filter_map(|edge| {
            Some(MergeEdge {
                id: edge.id.clone(),
                from_branch: branch_pos[edge.from_container]?,
                to_branch: branch_pos[edge.to_container]?,
                source_tip: commit_pos[edge.source_tip_idx as usize]?,
                merge_commit: commit_pos[edge.merge_commit_idx as usize]?,
                merge_type: edge.merge_type,
                is_inferred: edge.is_inferred,
            })
        })
        .collect();

    let mut authors: Vec<Author> = Vec::new();
    let mut author_pos: HashMap<&str, u32> = HashMap::new();
    let mut commits = Vec::with_capacity(next as usize);
    for (idx, raw) in commits_src.iter().enumerate() {
        if !visible[idx] {
            continue;
        }
        // Every commit is owned, and its owner has this visible commit, so it is sent.
        let branch = reconstructed.commit_owner[idx]
            .and_then(|o| branch_pos[o])
            .expect("visible commit's owning branch is in the payload");
        let author = *author_pos.entry(raw.author.as_str()).or_insert_with(|| {
            authors.push(Author {
                name: raw.author.clone(),
                initials: raw.author_initials.clone(),
            });
            (authors.len() - 1) as u32
        });
        let pr_number = if commit_merge_types[idx] == MergeType::SquashInferred {
            crate::engine::naming::detect_squash_pr(&raw.summary, raw.full_message.as_deref())
                .filter(|&p| p > 0)
        } else {
            None
        };
        let lookup = |map: &HashMap<u32, Vec<String>>| {
            map.get(&(idx as u32)).cloned().unwrap_or_default()
        };
        commits.push(CommitNode {
            sha: raw.sha.clone(),
            author,
            timestamp: raw.author_time,
            committer_timestamp: raw.committer_time,
            summary: raw.summary.clone(),
            parents: raw
                .parents
                .iter()
                .filter_map(|&p| commit_pos[p as usize])
                .collect(),
            branch,
            index_in_branch: reconstructed.commit_pos_in_branch[idx],
            merge_type: commit_merge_types[idx],
            column: layout.commit_col[idx],
            is_merge: raw.parents.len() > 1,
            rebased_hint: raw.rebased_hint(),
            tags: lookup(&arena.refs.commit_tags),
            refs: lookup(&arena.refs.commit_refs),
            pr_number,
        });
    }

    let window_commits = commits.len();

    GraphPayload {
        repo_id: repo_id.to_string(),
        repo_path: arena.repo_path.clone(),
        repo_name: arena.repo_name.clone(),
        branches,
        commits,
        edges,
        authors,
        total_commits: n,
        window_commits,
        min_ts: min_repo_ts,
        max_ts: max_repo_ts,
        max_col: layout.max_col,
        max_row: layout.max_row,
    }
}
