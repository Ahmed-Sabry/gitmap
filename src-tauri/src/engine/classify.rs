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

        let is_sync = is_ancestor_container(edge.from_container, edge.to_container, &graph.containers)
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

    // 2. Detect SquashInferred commits on Trunk / Live branches
    let mut squash_candidates: Vec<(u32, usize, u64)> = Vec::new();
    for (idx, commit) in arena.commits.iter().enumerate() {
        if commit.parents.len() > 1 {
            continue;
        }
        if let Some(c_idx) = graph.commit_owner[idx] {
            let kind = graph.containers[c_idx].kind;
            if (kind == BranchKind::Trunk || kind == BranchKind::Live)
                && let Some(pr) = detect_squash_pr(&commit.summary, commit.full_message.as_deref())
            {
                commit_merge_types[idx] = MergeType::SquashInferred;
                if pr > 0 {
                    squash_candidates.push((idx as u32, c_idx, pr));
                }
            }
        }
    }

    // 3. Optional inferred dotted link from unmerged Live branch to SquashInferred commit
    for (squash_idx, to_c, pr) in squash_candidates {
        let pr_tag = format!("#{pr}");
        let pr_num = format!("{pr}");
        let summary_lower = arena.commits[squash_idx as usize].summary.to_lowercase();
        for (from_c, c) in graph.containers.iter().enumerate() {
            let short_name = c
                .display_name
                .split_once('/')
                .map(|(_, rest)| rest)
                .unwrap_or(&c.display_name);
            let name_matches_pr = c.display_name.contains(&pr_tag)
                || c.display_name
                    .split(|ch: char| !ch.is_ascii_alphanumeric())
                    .any(|tok| tok == pr_num);
            let summary_matches_name = summary_lower.contains(&c.display_name.to_lowercase())
                || (!short_name.is_empty() && summary_lower.contains(&short_name.to_lowercase()));

            if c.kind == BranchKind::Live
                && from_c != to_c
                && c.direct_merge_commit_idx.is_none()
                && (name_matches_pr || summary_matches_name)
            {
                graph.edges.push(InternalEdge {
                    id: format!("squash:{squash_idx}:{from_c}"),
                    from_container: from_c,
                    to_container: to_c,
                    source_tip_idx: c.tip_commit_idx,
                    merge_commit_idx: squash_idx,
                    merge_type: MergeType::SquashInferred,
                    is_inferred: true,
                });
                break;
            }
        }
    }

    // 4. Update BranchStatus for Live containers (Merged vs Active vs Stale)
    let merged_live: HashSet<usize> = graph
        .edges
        .iter()
        .filter(|e| e.merge_type == MergeType::ForwardMerge)
        .map(|e| e.from_container)
        .collect();

    for (c_idx, c) in graph.containers.iter_mut().enumerate() {
        if c.kind == BranchKind::Live {
            if merged_live.contains(&c_idx) || c.direct_merge_commit_idx.is_some() {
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
