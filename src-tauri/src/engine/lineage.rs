use std::collections::{HashSet, VecDeque};

use crate::engine::loader::CommitArena;
use crate::engine::reconstruct::ReconstructedGraph;
use crate::models::{
    BranchKind, BranchStatus, LineageBranch, LineageDestination, LineageDirectTarget, LineageInfo, LineageOrigin,
    LineageReach, MergeType,
};

/// Checks if `ancestor_idx` is an ancestor of `descendant_idx` using BFS pruned by generation numbers.
pub fn is_ancestor(arena: &CommitArena, ancestor_idx: u32, descendant_idx: u32) -> bool {
    if ancestor_idx == descendant_idx {
        return true;
    }
    let target_gen = arena.commits[ancestor_idx as usize].generation;
    if arena.commits[descendant_idx as usize].generation < target_gen {
        return false;
    }

    let mut visited = HashSet::new();
    let mut queue = VecDeque::new();
    visited.insert(descendant_idx);
    queue.push_back(descendant_idx);

    while let Some(u) = queue.pop_front() {
        for &p in &arena.commits[u as usize].parents {
            if p == ancestor_idx {
                return true;
            }
            if arena.commits[p as usize].generation >= target_gen && visited.insert(p) {
                queue.push_back(p);
            }
        }
    }
    false
}

/// Marks every commit that contains `commit_idx` (the commit itself and all its descendants),
/// so "is `commit_idx` an ancestor of X?" becomes a single lookup.
fn descendant_set(arena: &CommitArena, commit_idx: u32) -> Vec<bool> {
    let mut contains = vec![false; arena.commits.len()];
    let mut stack = vec![commit_idx];
    contains[commit_idx as usize] = true;
    while let Some(u) = stack.pop() {
        for &child in &arena.commits[u as usize].children {
            if !contains[child as usize] {
                contains[child as usize] = true;
                stack.push(child);
            }
        }
    }
    contains
}

/// Computes the 3-step Lineage Spotlight info for a commit.
pub fn compute_lineage(
    arena: &CommitArena,
    graph: &ReconstructedGraph,
    commit_idx: u32,
) -> LineageInfo {
    let commit = &arena.commits[commit_idx as usize];
    let c_idx = graph.commit_owner[commit_idx as usize].unwrap_or(0);
    let container = &graph.containers[c_idx];
    let contains = descendant_set(arena, commit_idx);
    let reaches = |idx: u32| contains[idx as usize];

    let mut highlight_shas = Vec::new();
    let mut highlight_branch_ids = Vec::new();
    let mut highlight_edge_ids = Vec::new();
    let mut seen_shas = HashSet::new();
    let mut seen_branches = HashSet::new();

    let mut push_sha = |idx: u32| {
        if seen_shas.insert(idx) {
            highlight_shas.push(arena.commits[idx as usize].sha.clone());
        }
    };
    let mut push_branch = |b_idx: usize| {
        if seen_branches.insert(b_idx) {
            highlight_branch_ids.push(graph.containers[b_idx].id.clone());
        }
    };

    push_branch(c_idx);
    for &idx in &container.commit_indices {
        push_sha(idx);
    }

    // 1. TAKEN FROM (Origin)
    let taken_from = container.fork_commit_idx.map(|fork_idx| {
        push_sha(fork_idx);
        let parent_c_idx = container
            .parent_container
            .or_else(|| graph.commit_owner[fork_idx as usize])
            .unwrap_or(c_idx);
        push_branch(parent_c_idx);
        let fork_commit = &arena.commits[fork_idx as usize];
        LineageOrigin {
            branch_id: graph.containers[parent_c_idx].id.clone(),
            branch_name: graph.containers[parent_c_idx].display_name.clone(),
            base_commit_sha: fork_commit.sha.clone(),
            base_commit_short_sha: fork_commit.short_sha.clone(),
            base_commit_summary: fork_commit.summary.clone(),
            base_commit_timestamp: fork_commit.committer_time,
        }
    });

    // 2. CREATED IN (Branch)
    let pos = graph.commit_pos_in_branch[commit_idx as usize];
    let created_in = LineageBranch {
        branch_id: container.id.clone(),
        branch_name: container.display_name.clone(),
        status: container.status,
        kind: container.kind,
        commit_index: pos + 1,
        total_commits_in_branch: container.commit_indices.len(),
    };

    // 3. MERGED INTO (Destination + Downstream Reach)
    let direct_edge = graph
        .edges
        .iter()
        .filter(|e| {
            e.from_container == c_idx
                && match e.merge_type {
                    MergeType::ForwardMerge => reaches(e.merge_commit_idx),
                    // The branch's patch landed as a new commit (squash, rebase): the commit is
                    // merged if it is part of what landed. Name-based squash guesses don't count.
                    MergeType::SquashInferred => {
                        e.is_inferred
                            && container.status == BranchStatus::Merged
                            && reaches(e.source_tip_idx)
                    }
                    _ => false,
                }
        })
        .min_by_key(|e| arena.commits[e.merge_commit_idx as usize].committer_time);

    let direct_target = if let Some(edge) = direct_edge {
        highlight_edge_ids.push(edge.id.clone());
        push_sha(edge.merge_commit_idx);
        push_branch(edge.to_container);
        let mc = &arena.commits[edge.merge_commit_idx as usize];
        Some(LineageDirectTarget {
            branch_id: graph.containers[edge.to_container].id.clone(),
            branch_name: graph.containers[edge.to_container].display_name.clone(),
            merge_commit_sha: mc.sha.clone(),
            merge_commit_short_sha: mc.short_sha.clone(),
            merge_timestamp: mc.committer_time,
            merger: mc.committer_name.clone(),
        })
    } else if let Some(m_idx) = container.direct_merge_commit_idx
        && reaches(m_idx)
    {
        let target_c_idx = container.target_container.unwrap_or(c_idx);
        push_sha(m_idx);
        push_branch(target_c_idx);
        let mc = &arena.commits[m_idx as usize];
        Some(LineageDirectTarget {
            branch_id: graph.containers[target_c_idx].id.clone(),
            branch_name: graph.containers[target_c_idx].display_name.clone(),
            merge_commit_sha: mc.sha.clone(),
            merge_commit_short_sha: mc.short_sha.clone(),
            merge_timestamp: mc.committer_time,
            merger: mc.committer_name.clone(),
        })
    } else {
        None
    };

    // Downstream reach across trunks (and multi-stage targets) via binary search on first-parent chains
    let mut downstream_reach = Vec::new();
    let direct_target_id = direct_target.as_ref().map(|t| t.branch_id.as_str());

    for (t_idx, trunk) in graph.containers.iter().enumerate() {
        if trunk.kind != BranchKind::Trunk {
            continue;
        }
        if t_idx == c_idx || Some(trunk.id.as_str()) == direct_target_id {
            continue;
        }
        if !reaches(trunk.tip_commit_idx) {
            continue;
        }
        // If the trunk forked from a commit that already contains this one, it arrived
        // with the fork base, not through a merge on the trunk's own spine.
        let via_idx = match trunk.fork_commit_idx {
            Some(fork_idx) if reaches(fork_idx) => fork_idx,
            _ => {
                // First commit on the trunk spine (oldest -> newest) that contains the commit.
                // Containment is monotonic along a first-parent chain, so binary search works.
                let chain = &trunk.commit_indices;
                let first = chain.partition_point(|&idx| !reaches(idx));
                match chain.get(first) {
                    Some(&idx) => idx,
                    None => continue,
                }
            }
        };
        push_sha(via_idx);
        push_branch(t_idx);
        let mc = &arena.commits[via_idx as usize];
        downstream_reach.push(LineageReach {
            branch_id: trunk.id.clone(),
            branch_name: trunk.display_name.clone(),
            via_merge_sha: mc.sha.clone(),
            via_merge_short_sha: mc.short_sha.clone(),
            merge_timestamp: mc.committer_time,
        });
    }

    // Containing tags
    let mut containing_tags = Vec::new();
    for (tag_name, tag_idx) in &arena.refs.tags {
        if reaches(*tag_idx) {
            containing_tags.push(tag_name.clone());
        }
    }
    containing_tags.sort();

    let is_merged = direct_target.is_some() || !downstream_reach.is_empty();

    LineageInfo {
        commit_sha: commit.sha.clone(),
        taken_from,
        created_in,
        merged_into: LineageDestination {
            is_merged,
            direct_target,
            downstream_reach,
            containing_tags,
        },
        highlight_shas,
        highlight_branch_ids,
        highlight_edge_ids,
    }
}
