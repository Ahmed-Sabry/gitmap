pub mod classify;
pub mod diff;
pub mod layout;
pub mod lineage;
pub mod loader;
pub mod naming;
pub mod reconstruct;
pub mod search;
pub mod trunk;

use std::collections::HashMap;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::engine::classify::classify_graph;
use crate::engine::layout::compute_layout;
use crate::engine::lineage::compute_lineage;
use crate::engine::loader::{load_from_repo, open_repo, read_ref_snapshot, CommitArena};
use crate::engine::reconstruct::{reconstruct_branches, ReconstructedGraph};
use crate::engine::search::search_graph;
use crate::engine::trunk::default_trunk_patterns;
use crate::error::GitMapError;
use crate::models::{
    BranchContainer, ChangedFile, CommitDetails, CommitNode, FileDiff, GraphPayload, LineageInfo,
    MergeEdge, MergeType, RepoSummary, SearchHit, TimeWindow,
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

/// Reconstructs branches and classifies merges. A branch is stale when its tip is older than
/// the threshold relative to `now_ts` (the wall clock unless a reference time is pinned).
fn analyze(
    arena: &CommitArena,
    patterns: &[String],
    now_ts: i64,
) -> (ReconstructedGraph, Vec<MergeType>) {
    let mut reconstructed = reconstruct_branches(arena, patterns);
    let commit_merge_types = classify_graph(arena, &mut reconstructed, now_ts);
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
        let (reconstructed, commit_merge_types) = analyze(&arena, &patterns, now_ts);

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
        let (reconstructed, commit_merge_types) =
            analyze(&self.arena, &self.trunk_patterns, self.now_ts());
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
        let n = self.arena.commits.len();
        let max_repo_ts = self
            .arena
            .commits
            .iter()
            .map(|c| c.committer_time)
            .max()
            .unwrap_or(0);
        let min_repo_ts = self
            .arena
            .commits
            .iter()
            .map(|c| c.committer_time)
            .min()
            .unwrap_or(0);

        let (from_ts, to_ts) = match window {
            TimeWindow::Days30 => (max_repo_ts - 30 * 86_400, i64::MAX),
            TimeWindow::Months3 => (max_repo_ts - 90 * 86_400, i64::MAX),
            TimeWindow::Year1 => (max_repo_ts - 365 * 86_400, i64::MAX),
            TimeWindow::All => (i64::MIN, i64::MAX),
            TimeWindow::Custom { from, to } => (*from, *to),
        };

        let mut visible = vec![false; n];
        for (idx, c) in self.arena.commits.iter().enumerate() {
            if c.committer_time >= from_ts && c.committer_time <= to_ts {
                visible[idx] = true;
            }
        }

        // If a container has at least one visible commit, also keep its fork commit visible
        // if it's not too far? Keeping fork commits only if in window keeps layout compact;
        // if a fork commit is outside the window, the frontend draws a stub fork curve.
        let layout = compute_layout(&self.arena, &self.reconstructed, &visible);

        // Build per-container merge edges
        let mut container_edges: HashMap<usize, Vec<MergeEdge>> = HashMap::new();
        let mut all_edges: Vec<MergeEdge> = Vec::new();
        for edge in &self.reconstructed.edges {
            if !visible[edge.source_tip_idx as usize] || !visible[edge.merge_commit_idx as usize] {
                continue;
            }
            let me = MergeEdge {
                id: edge.id.clone(),
                from_branch_id: self.reconstructed.containers[edge.from_container].id.clone(),
                to_branch_id: self.reconstructed.containers[edge.to_container].id.clone(),
                source_tip_sha: self.arena.commits[edge.source_tip_idx as usize].sha.clone(),
                merge_commit_sha: self.arena.commits[edge.merge_commit_idx as usize].sha.clone(),
                merge_type: edge.merge_type,
                is_inferred: edge.is_inferred,
            };
            container_edges
                .entry(edge.from_container)
                .or_default()
                .push(me.clone());
            all_edges.push(me);
        }

        let mut branches = Vec::new();
        for (c_idx, c) in self.reconstructed.containers.iter().enumerate() {
            let vis_commits: Vec<u32> = c
                .commit_indices
                .iter()
                .copied()
                .filter(|&idx| visible[idx as usize])
                .collect();
            if vis_commits.is_empty() {
                continue;
            }
            let first_ts = self.arena.commits[vis_commits[0] as usize].committer_time;
            let last_ts = self.arena.commits[*vis_commits.last().unwrap() as usize].committer_time;
            branches.push(BranchContainer {
                id: c.id.clone(),
                display_name: c.display_name.clone(),
                kind: c.kind,
                status: c.status,
                name_source: c.name_source,
                refs: c.refs.clone(),
                pr_number: c.pr_number,
                parent_branch_id: c
                    .parent_container
                    .map(|p| self.reconstructed.containers[p].id.clone()),
                fork_commit_sha: c
                    .fork_commit_idx
                    .map(|f| self.arena.commits[f as usize].sha.clone()),
                tip_commit_sha: self.arena.commits[c.tip_commit_idx as usize].sha.clone(),
                direct_merge_commit_sha: c
                    .direct_merge_commit_idx
                    .map(|m| self.arena.commits[m as usize].sha.clone()),
                target_branch_id: c
                    .target_container
                    .map(|t| self.reconstructed.containers[t].id.clone()),
                commit_shas: vis_commits
                    .iter()
                    .map(|&idx| self.arena.commits[idx as usize].sha.clone())
                    .collect(),
                merge_edges: container_edges.remove(&c_idx).unwrap_or_default(),
                swimlane_row: layout.container_row[c_idx],
                start_col: layout.container_start_col[c_idx],
                end_col: layout.container_end_col[c_idx],
                first_ts,
                last_ts,
            });
        }

        let mut commits = Vec::new();
        for (idx, raw) in self.arena.commits.iter().enumerate() {
            if !visible[idx] {
                continue;
            }
            let owner_idx = self.reconstructed.commit_owner[idx].unwrap_or(0);
            let owning_branch_id = self
                .reconstructed
                .containers
                .get(owner_idx)
                .map(|c| c.id.clone())
                .unwrap_or_else(|| "detached".to_string());
            let pr_number = if self.commit_merge_types[idx] == MergeType::SquashInferred {
                crate::engine::naming::detect_squash_pr(
                    &raw.summary,
                    raw.full_message.as_deref(),
                )
                .filter(|&p| p > 0)
            } else {
                None
            };
            commits.push(CommitNode {
                sha: raw.sha.clone(),
                short_sha: raw.short_sha.clone(),
                author: raw.author.clone(),
                author_initials: raw.author_initials.clone(),
                timestamp: raw.author_time,
                committer_timestamp: raw.committer_time,
                summary: raw.summary.clone(),
                parent_shas: raw
                    .parents
                    .iter()
                    .map(|&p| self.arena.commits[p as usize].sha.clone())
                    .collect(),
                owning_branch_id,
                index_in_branch: self.reconstructed.commit_pos_in_branch[idx],
                merge_type: self.commit_merge_types[idx],
                column: layout.commit_col[idx],
                swimlane_row: layout.commit_row[idx],
                is_merge: raw.parents.len() > 1,
                rebased_hint: raw.rebased_hint(),
                tags: self
                    .arena
                    .refs
                    .commit_tags
                    .get(&(idx as u32))
                    .cloned()
                    .unwrap_or_default(),
                refs: self
                    .arena
                    .refs
                    .commit_refs
                    .get(&(idx as u32))
                    .cloned()
                    .unwrap_or_default(),
                pr_number,
            });
        }

        let window_commits = commits.len();

        GraphPayload {
            repo_id: self.repo_id.clone(),
            repo_path: self.arena.repo_path.clone(),
            repo_name: self.arena.repo_name.clone(),
            branches,
            commits,
            edges: all_edges,
            total_commits: n,
            window_commits,
            min_ts: min_repo_ts,
            max_ts: max_repo_ts,
            max_col: layout.max_col,
            max_row: layout.max_row,
        }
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
        diff::get_changed_files(&self.repo.to_thread_local(), &self.arena, idx)
    }

    pub fn get_file_diff(&self, sha: &str, path: &str) -> Result<FileDiff, GitMapError> {
        let idx = self
            .arena
            .sha_to_idx
            .get(sha)
            .copied()
            .ok_or_else(|| GitMapError::CommitNotFound(sha.to_string()))?;
        diff::get_file_diff(&self.repo.to_thread_local(), &self.arena, idx, path)
    }

    pub fn search(&self, query: &str, limit: usize) -> Vec<SearchHit> {
        search_graph(&self.arena, &self.reconstructed, query, limit)
    }
}
