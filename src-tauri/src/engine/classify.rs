use std::collections::HashSet;

use crate::engine::loader::CommitArena;
use crate::engine::naming::detect_squash_pr;
use crate::engine::reconstruct::{InternalContainer, InternalEdge, ReconstructedGraph};
use crate::models::{BranchKind, BranchStatus, MergeType};

const STALE_DAYS_SECONDS: i64 = 90 * 86_400;

fn is_ancestor_container(
    candidate_ancestor: usize,
    node: usize,
    containers: &[InternalContainer],
) -> bool {
    let mut curr = containers[node].parent_container;
    let mut visited = HashSet::new();
    while let Some(p) = curr {
        if p == candidate_ancestor {
            return true;
        }
        if !visited.insert(p) {
            break;
        }
        curr = containers[p].parent_container;
    }
    false
}

/// Shortest branch-name fragment considered meaningful when matching it inside a commit
/// summary; shorter fragments ("a", "fix", "ui") would match almost any message.
const MIN_NAME_MATCH_LEN: usize = 4;

/// True if `name` contains the PR number as a standalone token (e.g. `pr-318`, `318-sso`, `#318`).
fn branch_name_mentions_pr(name: &str, pr: u64) -> bool {
    let pr_num = pr.to_string();
    name.split(|ch: char| !ch.is_ascii_alphanumeric())
        .any(|tok| tok == pr_num)
}

/// True if `needle` occurs in `haystack` delimited by non-alphanumeric characters (or the ends).
fn contains_word(haystack: &str, needle: &str) -> bool {
    if needle.is_empty() {
        return false;
    }
    haystack.match_indices(needle).any(|(pos, _)| {
        let before_ok = haystack[..pos]
            .chars()
            .next_back()
            .is_none_or(|ch| !ch.is_alphanumeric());
        let after_ok = haystack[pos + needle.len()..]
            .chars()
            .next()
            .is_none_or(|ch| !ch.is_alphanumeric());
        before_ok && after_ok
    })
}

/// True if a (lowercased) squash summary names the branch: its full name, its name without the
/// leading remote/category segment, or its last path segment, matched as whole words.
fn summary_mentions_branch(summary_lower: &str, branch_name: &str) -> bool {
    let name = branch_name.to_lowercase();
    let without_prefix = name.split_once('/').map(|(_, rest)| rest);
    let last_segment = name.rsplit('/').next();
    [Some(name.as_str()), without_prefix, last_segment]
        .into_iter()
        .flatten()
        .filter(|cand| cand.len() >= MIN_NAME_MATCH_LEN)
        .any(|cand| contains_word(summary_lower, cand))
}

pub fn classify_graph(arena: &CommitArena, graph: &mut ReconstructedGraph, now_ts: i64) -> Vec<MergeType> {
    let n = arena.commits.len();
    let mut commit_merge_types = vec![MergeType::None; n];

    // 1. Classify merge edges: SyncBackMerge vs ForwardMerge
    for edge in &mut graph.edges {
        if edge.is_inferred {
            continue;
        }
        let from_c = &graph.containers[edge.from_container];
        let to_c = &graph.containers[edge.to_container];

        let is_sync = edge.same_branch
            || is_ancestor_container(edge.from_container, edge.to_container, &graph.containers)
            || (from_c.kind == BranchKind::Trunk && to_c.kind != BranchKind::Trunk);

        if is_sync {
            edge.merge_type = MergeType::SyncBackMerge;
            if commit_merge_types[edge.merge_commit_idx as usize] == MergeType::None {
                commit_merge_types[edge.merge_commit_idx as usize] = MergeType::SyncBackMerge;
            }
        } else {
            edge.merge_type = MergeType::ForwardMerge;
            commit_merge_types[edge.merge_commit_idx as usize] = MergeType::ForwardMerge;
        }
    }

    // Recompute direct_merge_commit_idx & target_container using ONLY ForwardMerge edges,
    // so SyncBackMerge edges never mark an unmerged parent branch as merged.
    for c in &mut graph.containers {
        if c.kind != BranchKind::Trunk {
            c.direct_merge_commit_idx = None;
            c.target_container = None;
        }
    }
    for edge in &graph.edges {
        if edge.merge_type == MergeType::ForwardMerge
            && !edge.is_inferred
            && graph.containers[edge.from_container].kind != BranchKind::Trunk
            && graph.containers[edge.from_container]
                .direct_merge_commit_idx
                .is_none()
        {
            graph.containers[edge.from_container].direct_merge_commit_idx =
                Some(edge.merge_commit_idx);
            graph.containers[edge.from_container].target_container = Some(edge.to_container);
        }
    }

    // 2. Detect SquashInferred commits on Trunk / Live branches, and on Pulled lanes: those hold
    // a branch's upstream commits (e.g. PRs squash-merged on the host before a local `git pull`).
    let mut squash_candidates: Vec<(u32, usize, u64)> = Vec::new();
    for (idx, commit) in arena.commits.iter().enumerate() {
        if commit.parents.len() > 1 {
            continue;
        }
        if let Some(c_idx) = graph.commit_owner[idx] {
            let c = &graph.containers[c_idx];
            if (c.kind == BranchKind::Trunk
                || c.kind == BranchKind::Live
                || c.status == BranchStatus::Pulled)
                && let Some(pr) = detect_squash_pr(&commit.summary, commit.full_message.as_deref())
            {
                commit_merge_types[idx] = MergeType::SquashInferred;
                if pr > 0 {
                    squash_candidates.push((idx as u32, c_idx, pr));
                }
            }
        }
    }

    // 3. Optional inferred dotted link from unmerged Live branch to SquashInferred commit.
    // Oldest squash first, so a branch links to the earliest squash after its tip.
    squash_candidates.sort_by_key(|&(idx, _, _)| arena.commits[idx as usize].committer_time);
    let mut linked: HashSet<usize> = HashSet::new();
    for (squash_idx, to_c, pr) in squash_candidates {
        let squash_commit = &arena.commits[squash_idx as usize];
        let summary_lower = squash_commit.summary.to_lowercase();
        let found = graph.containers.iter().enumerate().find(|&(from_c, c)| {
            c.kind == BranchKind::Live
                && from_c != to_c
                && c.direct_merge_commit_idx.is_none()
                && !linked.contains(&from_c)
                && arena.commits[c.tip_commit_idx as usize].committer_time
                    <= squash_commit.committer_time
                && (branch_name_mentions_pr(&c.display_name, pr)
                    || summary_mentions_branch(&summary_lower, &c.display_name))
        });
        if let Some((from_c, c)) = found {
            linked.insert(from_c);
            graph.edges.push(InternalEdge {
                id: format!("squash:{}:{}", squash_commit.sha, arena.commits[c.tip_commit_idx as usize].sha),
                from_container: from_c,
                to_container: to_c,
                source_tip_idx: c.tip_commit_idx,
                merge_commit_idx: squash_idx,
                merge_type: MergeType::SquashInferred,
                is_inferred: true,
                same_branch: false,
            });
        }
    }

    // 4. Update BranchStatus for Live containers (Merged vs Active vs Stale). A branch is merged
    // when its tip was: one merged earlier and worked on since has unmerged work (its earlier
    // merges are still edges, and its commits' lineage still shows them merged).
    let merged_live: HashSet<usize> = graph
        .edges
        .iter()
        .filter(|e| {
            e.merge_type == MergeType::ForwardMerge
                && e.source_tip_idx == graph.containers[e.from_container].tip_commit_idx
        })
        .map(|e| e.from_container)
        .collect();

    for (c_idx, c) in graph.containers.iter_mut().enumerate() {
        if c.kind == BranchKind::Live {
            if merged_live.contains(&c_idx) {
                c.status = BranchStatus::Merged;
            } else {
                let last_ts = arena.commits[c.tip_commit_idx as usize].committer_time;
                if now_ts - last_ts > STALE_DAYS_SECONDS {
                    c.status = BranchStatus::Stale;
                } else {
                    c.status = BranchStatus::Active;
                }
            }
        }
    }

    commit_merge_types
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn summary_match_requires_whole_meaningful_words() {
        // Short fragments never match
        assert!(!summary_mentions_branch("add a new parser", "feature/a"));
        assert!(!summary_mentions_branch("fix the ui", "fix/ui"));
        // Substrings inside other words don't match
        assert!(!summary_mentions_branch("relogin flow (#5)", "feature/login"));
        // Whole-word matches do
        assert!(summary_mentions_branch("feat: login page (#5)", "feature/login"));
        assert!(summary_mentions_branch("merge feature/login-page (#5)", "origin/feature/login-page"));
    }

    #[test]
    fn pr_number_must_be_a_standalone_token() {
        assert!(branch_name_mentions_pr("pr-318", 318));
        assert!(branch_name_mentions_pr("feature/318-sso", 318));
        assert!(!branch_name_mentions_pr("feature/3180-sso", 318));
    }
}
