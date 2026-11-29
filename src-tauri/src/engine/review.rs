//! Branch Review: everything about one lane over its whole history — what it holds, where it
//! was taken from, where it went, what was merged into it and what was taken from it — plus
//! the compare base its cumulative changes are shown against.

use std::collections::{HashMap, HashSet};

use crate::engine::lineage::compute_lineage;
use crate::engine::loader::CommitArena;
use crate::engine::reconstruct::{InternalEdge, ReconstructedGraph};
use crate::models::{
    BranchChild, BranchLink, BranchReview, CompareBase, MergeType, ReviewAuthor, ReviewCommit,
};

/// Commits listed per branch; a trunk can hold tens of thousands.
pub const MAX_REVIEW_COMMITS: usize = 1000;
/// Merges in and lanes taken from a branch, listed per branch (newest kept).
pub const MAX_REVIEW_LINKS: usize = 500;

/// The best common ancestor of `a` and `b`: of the commits both contain, the one with the
/// highest generation number (the newest). `None` for unrelated histories.
pub fn merge_base(arena: &CommitArena, a: u32, b: u32) -> Option<u32> {
    let n = arena.commits.len();
    let mut in_a = vec![false; n];
    let mut stack = vec![a];
    in_a[a as usize] = true;
    while let Some(u) = stack.pop() {
        for &p in &arena.commits[u as usize].parents {
            if !in_a[p as usize] {
                in_a[p as usize] = true;
                stack.push(p);
            }
        }
    }

    let mut seen = vec![false; n];
    let mut stack = vec![b];
    seen[b as usize] = true;
    let mut best: Option<u32> = None;
    while let Some(u) = stack.pop() {
        if in_a[u as usize] {
            // Common ancestor: everything behind it is older, so don't walk past it.
            let newer = best.is_none_or(|x| {
                arena.commits[u as usize].generation > arena.commits[x as usize].generation
            });
            if newer {
                best = Some(u);
            }
            continue;
        }
        for &p in &arena.commits[u as usize].parents {
            if !seen[p as usize] {
                seen[p as usize] = true;
                stack.push(p);
            }
        }
    }
    best
}

/// The commit a branch's own changes are shown against, like a pull request's merge base:
/// the merge base with the target just before the branch was merged, else with its parent
/// lane's tip (so syncs from the parent don't count as the branch's changes), else its fork
/// point. A trunk with no parent has none.
pub fn compare_base(
    arena: &CommitArena,
    graph: &ReconstructedGraph,
    c_idx: usize,
) -> Option<(u32, &'static str)> {
    let container = &graph.containers[c_idx];
    let tip = container.tip_commit_idx;
    let usable = |base: u32| base != tip;

    if let Some(m_idx) = container.direct_merge_commit_idx {
        let merge = &arena.commits[m_idx as usize];
        if merge.parents.len() >= 2
            && let Some(base) = merge_base(arena, merge.parents[0], tip).filter(|&b| usable(b))
        {
            return Some((base, "merge-base"));
        }
    }
    if let Some(p_idx) = container.parent_container.filter(|&p| p != c_idx) {
        let parent_tip = graph.containers[p_idx].tip_commit_idx;
        if let Some(base) = merge_base(arena, parent_tip, tip).filter(|&b| usable(b)) {
            return Some((base, "merge-base"));
        }
    }
    container
        .fork_commit_idx
        .filter(|&f| usable(f))
        .map(|f| (f, "fork-point"))
}

/// [`compare_base`] as sent to the UI.
pub fn describe_compare_base(
    arena: &CommitArena,
    graph: &ReconstructedGraph,
    c_idx: usize,
) -> Option<CompareBase> {
    compare_base(arena, graph, c_idx).map(|(idx, method)| {
        let c = &arena.commits[idx as usize];
        let owner = graph.commit_owner[idx as usize].map(|o| &graph.containers[o]);
        CompareBase {
            sha: c.sha.clone(),
            short_sha: c.short_sha.clone(),
            summary: c.summary.clone(),
            timestamp: c.committer_time,
            branch_id: owner.map(|o| o.id.clone()),
            branch_name: owner.map(|o| o.display_name.clone()),
            method: method.to_string(),
        }
    })
}

fn link(
    arena: &CommitArena,
    graph: &ReconstructedGraph,
    edge: &InternalEdge,
    other: usize,
) -> BranchLink {
    let mc = &arena.commits[edge.merge_commit_idx as usize];
    let tip = &arena.commits[edge.source_tip_idx as usize];
    let other = &graph.containers[other];
    BranchLink {
        edge_id: edge.id.clone(),
        branch_id: other.id.clone(),
        branch_name: other.display_name.clone(),
        branch_status: other.status,
        merge_type: edge.merge_type,
        is_inferred: edge.is_inferred,
        merge_commit_sha: mc.sha.clone(),
        merge_commit_short_sha: mc.short_sha.clone(),
        merge_timestamp: mc.committer_time,
        merger: mc.committer_name.clone(),
        source_tip_sha: tip.sha.clone(),
        source_tip_short_sha: tip.short_sha.clone(),
    }
}

/// Keeps the newest `max` of a list sorted oldest first.
fn keep_newest<T>(mut items: Vec<T>, max: usize) -> Vec<T> {
    if items.len() > max {
        items.drain(..items.len() - max);
    }
    items
}

pub fn compute_branch_review(
    arena: &CommitArena,
    graph: &ReconstructedGraph,
    merge_types: &[MergeType],
    c_idx: usize,
) -> BranchReview {
    let container = &graph.containers[c_idx];
    let tip = container.tip_commit_idx;
    // The tip's lineage already knows where the lane came from and where it went.
    let tip_lineage = compute_lineage(arena, graph, tip);

    let mut highlight_shas = tip_lineage.highlight_shas.clone();
    let mut highlight_branch_ids = tip_lineage.highlight_branch_ids.clone();
    let mut highlight_edge_ids = tip_lineage.highlight_edge_ids.clone();
    let mut seen_shas: HashSet<String> = highlight_shas.iter().cloned().collect();
    let mut seen_branches: HashSet<String> = highlight_branch_ids.iter().cloned().collect();
    let mut seen_edges: HashSet<String> = highlight_edge_ids.iter().cloned().collect();
    let mut hi_sha = |idx: u32| {
        let sha = &arena.commits[idx as usize].sha;
        if seen_shas.insert(sha.clone()) {
            highlight_shas.push(sha.clone());
        }
    };
    let mut hi_branch = |b: usize| {
        let id = &graph.containers[b].id;
        if seen_branches.insert(id.clone()) {
            highlight_branch_ids.push(id.clone());
        }
    };
    let mut hi_edge = |id: &str| {
        if seen_edges.insert(id.to_string()) {
            highlight_edge_ids.push(id.to_string());
        }
    };

    // Merges in both directions, oldest first. Pulls of the lane's own remote work are counted
    // separately: they are syncs, not other branches.
    let by_time = |e: &&InternalEdge| arena.commits[e.merge_commit_idx as usize].committer_time;
    let mut outgoing: Vec<&InternalEdge> = graph
        .edges
        .iter()
        .filter(|e| e.from_container == c_idx && e.to_container != c_idx && !e.same_branch)
        .collect();
    outgoing.sort_by_key(by_time);
    let mut incoming: Vec<&InternalEdge> = graph
        .edges
        .iter()
        .filter(|e| e.to_container == c_idx && e.from_container != c_idx && !e.same_branch)
        .collect();
    incoming.sort_by_key(by_time);
    let pulls = graph
        .edges
        .iter()
        .filter(|e| e.to_container == c_idx && e.same_branch)
        .count();

    // The lane each of this lane's merge commits brought in.
    let mut merged_at: HashMap<u32, usize> = HashMap::new();
    for e in &incoming {
        merged_at
            .entry(e.merge_commit_idx)
            .or_insert(e.from_container);
    }

    let merged_into: Vec<BranchLink> = keep_newest(
        outgoing
            .iter()
            .map(|e| link(arena, graph, e, e.to_container))
            .collect(),
        MAX_REVIEW_LINKS,
    );
    for e in &outgoing {
        hi_edge(&e.id);
        hi_sha(e.merge_commit_idx);
        hi_branch(e.to_container);
    }
    let merged_in_total = incoming.len();
    let incoming = keep_newest(incoming, MAX_REVIEW_LINKS);
    let merged_in: Vec<BranchLink> = incoming
        .iter()
        .map(|e| link(arena, graph, e, e.from_container))
        .collect();
    for e in &incoming {
        hi_edge(&e.id);
        hi_sha(e.source_tip_idx);
        hi_branch(e.from_container);
    }

    // Lanes taken from this one.
    let mut children: Vec<(usize, u32)> = graph
        .containers
        .iter()
        .enumerate()
        .filter(|(i, c)| *i != c_idx && c.parent_container == Some(c_idx))
        .filter_map(|(i, c)| c.fork_commit_idx.map(|f| (i, f)))
        .collect();
    children.sort_by_key(|&(_, f)| arena.commits[f as usize].committer_time);
    let children_total = children.len();
    let children = keep_newest(children, MAX_REVIEW_LINKS);
    let children: Vec<BranchChild> = children
        .into_iter()
        .map(|(i, f)| {
            hi_branch(i);
            hi_sha(f);
            let child = &graph.containers[i];
            let fork = &arena.commits[f as usize];
            let merged_back = child.target_container == Some(c_idx)
                || graph
                    .edges
                    .iter()
                    .any(|e| e.from_container == i && e.to_container == c_idx);
            BranchChild {
                branch_id: child.id.clone(),
                branch_name: child.display_name.clone(),
                status: child.status,
                kind: child.kind,
                fork_commit_sha: fork.sha.clone(),
                fork_commit_short_sha: fork.short_sha.clone(),
                fork_timestamp: fork.committer_time,
                commit_count: child.commit_indices.len(),
                merged_back,
            }
        })
        .collect();

    // Commits and who wrote them.
    let mut author_counts: HashMap<&str, usize> = HashMap::new();
    for &idx in &container.commit_indices {
        *author_counts
            .entry(arena.commits[idx as usize].author.as_str())
            .or_default() += 1;
    }
    let mut authors: Vec<ReviewAuthor> = author_counts
        .into_iter()
        .map(|(name, commits)| ReviewAuthor {
            name: name.to_string(),
            commits,
        })
        .collect();
    authors.sort_by(|a, b| b.commits.cmp(&a.commits).then_with(|| a.name.cmp(&b.name)));

    let shown = &container.commit_indices[container
        .commit_indices
        .len()
        .saturating_sub(MAX_REVIEW_COMMITS)..];
    let commits: Vec<ReviewCommit> = shown
        .iter()
        .map(|&idx| {
            let c = &arena.commits[idx as usize];
            let merged = merged_at.get(&idx).map(|&b| &graph.containers[b]);
            ReviewCommit {
                sha: c.sha.clone(),
                short_sha: c.short_sha.clone(),
                summary: c.summary.clone(),
                author: c.author.clone(),
                timestamp: c.author_time,
                parent_count: c.parents.len(),
                merge_type: merge_types.get(idx as usize).copied().unwrap_or_default(),
                merged_branch_id: merged.map(|b| b.id.clone()),
                merged_branch_name: merged.map(|b| b.display_name.clone()),
            }
        })
        .collect();

    let times = container
        .commit_indices
        .iter()
        .map(|&i| arena.commits[i as usize].committer_time);
    let first_ts = times.clone().min().unwrap_or(0);
    let last_ts = times.max().unwrap_or(0);

    let compare_base = describe_compare_base(arena, graph, c_idx);

    BranchReview {
        branch_id: container.id.clone(),
        branch_name: container.display_name.clone(),
        kind: container.kind,
        status: container.status,
        name_source: container.name_source,
        refs: container.refs.clone(),
        pr_number: container.pr_number,
        tip_sha: arena.commits[tip as usize].sha.clone(),
        total_commits: container.commit_indices.len(),
        commits,
        authors,
        first_ts,
        last_ts,
        taken_from: tip_lineage.taken_from,
        merged_into,
        merged_in,
        merged_in_total,
        pulls,
        children,
        children_total,
        destination: tip_lineage.merged_into,
        compare_base,
        highlight_shas,
        highlight_branch_ids,
        highlight_edge_ids,
    }
}
