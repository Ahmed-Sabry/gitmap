use std::collections::{HashMap, VecDeque};

use crate::engine::loader::CommitArena;
use crate::engine::naming::recover_branch_name;
use crate::engine::trunk::select_trunks;
use crate::models::{BranchKind, BranchStatus, MergeType, NameSource};

#[derive(Debug, Clone)]
pub struct InternalEdge {
    pub id: String,
    pub from_container: usize,
    pub to_container: usize,
    pub source_tip_idx: u32,
    pub merge_commit_idx: u32,
    pub merge_type: MergeType,
    pub is_inferred: bool,
}

#[derive(Debug, Clone)]
pub struct InternalContainer {
    pub id: String,
    pub display_name: String,
    pub kind: BranchKind,
    pub status: BranchStatus,
    pub name_source: NameSource,
    pub refs: Vec<String>,
    pub pr_number: Option<u64>,
    pub parent_container: Option<usize>,
    pub fork_commit_idx: Option<u32>,
    pub tip_commit_idx: u32,
    pub direct_merge_commit_idx: Option<u32>,
    pub target_container: Option<usize>,
    /// Ordered oldest -> newest along the container's first-parent spine
    pub commit_indices: Vec<u32>,
    pub target_hint: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ReconstructedGraph {
    pub containers: Vec<InternalContainer>,
    pub edges: Vec<InternalEdge>,
    /// Maps commit_idx -> (container_idx, index_in_container)
    pub commit_owner: Vec<Option<usize>>,
    pub commit_pos_in_branch: Vec<usize>,
}

fn walk_first_parent_unclaimed(
    arena: &CommitArena,
    start_idx: u32,
    owner: &[Option<usize>],
) -> (Vec<u32>, Option<u32>) {
    let mut chain = Vec::new();
    let mut curr = Some(start_idx);
    let mut stopped_at = None;

    while let Some(idx) = curr {
        if owner[idx as usize].is_some() {
            stopped_at = Some(idx);
            break;
        }
        chain.push(idx);
        curr = arena.commits[idx as usize].parents.first().copied();
    }

    chain.reverse(); // oldest -> newest
    (chain, stopped_at)
}

pub fn reconstruct_branches(arena: &CommitArena, trunk_patterns: &[String]) -> ReconstructedGraph {
    let n = arena.commits.len();
    let mut owner: Vec<Option<usize>> = vec![None; n];
    let mut containers: Vec<InternalContainer> = Vec::new();
    let mut edges: Vec<InternalEdge> = Vec::new();

    if n == 0 {
        return ReconstructedGraph {
            containers,
            edges,
            commit_owner: owner,
            commit_pos_in_branch: Vec::new(),
        };
    }

    // 1. Trunk spines
    let trunks = select_trunks(arena, trunk_patterns);
    for (name, tip_idx, refs) in trunks {
        if owner[tip_idx as usize].is_some() {
            continue;
        }
        let (chain, fork_idx) = walk_first_parent_unclaimed(arena, tip_idx, &owner);
        if chain.is_empty() {
            continue;
        }
        let c_idx = containers.len();
        for &idx in &chain {
            owner[idx as usize] = Some(c_idx);
        }
        let parent_container = fork_idx.and_then(|f| owner[f as usize]);
        containers.push(InternalContainer {
            id: format!("trunk:{name}"),
            display_name: name,
            kind: BranchKind::Trunk,
            status: BranchStatus::Trunk,
            name_source: NameSource::Ref,
            refs,
            pr_number: None,
            parent_container,
            fork_commit_idx: fork_idx,
            tip_commit_idx: tip_idx,
            direct_merge_commit_idx: None,
            target_container: None,
            commit_indices: chain,
            target_hint: None,
        });
    }

    // 2. Live non-trunk branches (local first, then remote)
    let mut live_refs: Vec<(String, u32)> = Vec::new();
    live_refs.extend(arena.refs.local_branches.iter().cloned());
    live_refs.extend(arena.refs.remote_branches.iter().cloned());

    for (name, tip_idx) in live_refs {
        if let Some(existing_c) = owner[tip_idx as usize] {
            if !containers[existing_c].refs.contains(&name) {
                containers[existing_c].refs.push(name);
            }
            continue;
        }
        let (chain, fork_idx) = walk_first_parent_unclaimed(arena, tip_idx, &owner);
        if chain.is_empty() {
            continue;
        }
        let c_idx = containers.len();
        for &idx in &chain {
            owner[idx as usize] = Some(c_idx);
        }
        let parent_container = fork_idx.and_then(|f| owner[f as usize]);
        containers.push(InternalContainer {
            id: format!("live:{name}"),
            display_name: name.clone(),
            kind: BranchKind::Live,
            status: BranchStatus::Active,
            name_source: NameSource::Ref,
            refs: vec![name],
            pr_number: None,
            parent_container,
            fork_commit_idx: fork_idx,
            tip_commit_idx: tip_idx,
            direct_merge_commit_idx: None,
            target_container: None,
            commit_indices: chain,
            target_hint: None,
        });
    }

    // 3. Ghost branch reconstruction worklist
    let mut worklist: VecDeque<usize> = (0..containers.len()).collect();
    let mut in_worklist: Vec<bool> = vec![true; containers.len()];
    let mut processed_up_to: Vec<usize> = vec![0; containers.len()];
    let mut ghost_seq = 0usize;

    while let Some(c_idx) = worklist.pop_front() {
        in_worklist[c_idx] = false;
        let start = processed_up_to[c_idx];
        let commits_snapshot: Vec<u32> = containers[c_idx].commit_indices[start..].to_vec();
        processed_up_to[c_idx] = containers[c_idx].commit_indices.len();

        for m_idx in commits_snapshot {
            let parents = &arena.commits[m_idx as usize].parents;
            if parents.len() < 2 {
                continue;
            }
            for &pk_idx in &parents[1..] {
                if let Some(pk_owner) = owner[pk_idx as usize] {
                    if pk_owner != c_idx {
                        let edge_id = format!("edge:{m_idx}:{pk_idx}");
                        edges.push(InternalEdge {
                            id: edge_id,
                            from_container: pk_owner,
                            to_container: c_idx,
                            source_tip_idx: pk_idx,
                            merge_commit_idx: m_idx,
                            merge_type: MergeType::ForwardMerge,
                            is_inferred: false,
                        });
                        if containers[pk_owner].direct_merge_commit_idx.is_none()
                            && containers[pk_owner].kind != BranchKind::Trunk
                        {
                            containers[pk_owner].direct_merge_commit_idx = Some(m_idx);
                            containers[pk_owner].target_container = Some(c_idx);
                        }
                    }
                    continue;
                }

                // Unclaimed P2..Pn -> Ghost branch
                let (chain, fork_idx) = walk_first_parent_unclaimed(arena, pk_idx, &owner);
                if chain.is_empty() {
                    continue;
                }

                let merge_msg = arena.commits[m_idx as usize]
                    .full_message
                    .as_deref()
                    .unwrap_or(&arena.commits[m_idx as usize].summary);
                let recovered = recover_branch_name(merge_msg, &arena.commits[pk_idx as usize].sha);

                // Check if this continues an existing ghost branch with the same name
                if let Some(f_idx) = fork_idx
                    && let Some(f_owner) = owner[f_idx as usize]
                    && containers[f_owner].kind == BranchKind::Ghost
                    && containers[f_owner].tip_commit_idx == f_idx
                    && containers[f_owner].display_name == recovered.name
                {
                    for &idx in &chain {
                        owner[idx as usize] = Some(f_owner);
                    }
                    containers[f_owner].commit_indices.extend(chain);
                    containers[f_owner].tip_commit_idx = pk_idx;
                    containers[f_owner].direct_merge_commit_idx = Some(m_idx);
                    containers[f_owner].target_container = Some(c_idx);
                    edges.push(InternalEdge {
                        id: format!("edge:{m_idx}:{pk_idx}"),
                        from_container: f_owner,
                        to_container: c_idx,
                        source_tip_idx: pk_idx,
                        merge_commit_idx: m_idx,
                        merge_type: MergeType::ForwardMerge,
                        is_inferred: false,
                    });
                    if !in_worklist[f_owner] {
                        worklist.push_back(f_owner);
                        in_worklist[f_owner] = true;
                    }
                    continue;
                }

                ghost_seq += 1;
                let g_idx = containers.len();
                for &idx in &chain {
                    owner[idx as usize] = Some(g_idx);
                }
                let parent_container = fork_idx.and_then(|f| owner[f as usize]);
                containers.push(InternalContainer {
                    id: format!("ghost:{ghost_seq}:{}", arena.commits[pk_idx as usize].short_sha),
                    display_name: recovered.name,
                    kind: BranchKind::Ghost,
                    status: BranchStatus::MergedAndDeleted,
                    name_source: recovered.source,
                    refs: Vec::new(),
                    pr_number: recovered.pr_number,
                    parent_container,
                    fork_commit_idx: fork_idx,
                    tip_commit_idx: pk_idx,
                    direct_merge_commit_idx: Some(m_idx),
                    target_container: Some(c_idx),
                    commit_indices: chain,
                    target_hint: recovered.target_hint,
                });
                edges.push(InternalEdge {
                    id: format!("edge:{m_idx}:{pk_idx}"),
                    from_container: g_idx,
                    to_container: c_idx,
                    source_tip_idx: pk_idx,
                    merge_commit_idx: m_idx,
                    merge_type: MergeType::ForwardMerge,
                    is_inferred: false,
                });
                worklist.push_back(g_idx);
                in_worklist.push(true);
                processed_up_to.push(0);
            }
        }
    }

    // 4. Detached / leftover unclaimed commits (newest -> oldest so tips come first)
    let mut detached_seq = 0usize;
    for idx in (0..n as u32).rev() {
        if owner[idx as usize].is_some() {
            continue;
        }
        let (chain, fork_idx) = walk_first_parent_unclaimed(arena, idx, &owner);
        if chain.is_empty() {
            continue;
        }
        detached_seq += 1;
        let d_idx = containers.len();
        for &c in &chain {
            owner[c as usize] = Some(d_idx);
        }
        let parent_container = fork_idx.and_then(|f| owner[f as usize]);
        containers.push(InternalContainer {
            id: format!("detached:{detached_seq}"),
            display_name: format!("Detached [{}]", arena.commits[idx as usize].short_sha),
            kind: BranchKind::Detached,
            status: BranchStatus::Stale,
            name_source: NameSource::Fallback,
            refs: Vec::new(),
            pr_number: None,
            parent_container,
            fork_commit_idx: fork_idx,
            tip_commit_idx: idx,
            direct_merge_commit_idx: None,
            target_container: None,
            commit_indices: chain,
            target_hint: None,
        });
    }

    // Compute per-commit position within its owning branch
    let mut commit_pos_in_branch = vec![0usize; n];
    for c in &containers {
        for (pos, &commit_idx) in c.commit_indices.iter().enumerate() {
            commit_pos_in_branch[commit_idx as usize] = pos;
        }
    }

    // Deduplicate edges by id
    let mut seen_edges: HashMap<String, usize> = HashMap::new();
    let mut deduped_edges = Vec::with_capacity(edges.len());
    for e in edges {
        if !seen_edges.contains_key(&e.id) {
            seen_edges.insert(e.id.clone(), deduped_edges.len());
            deduped_edges.push(e);
        }
    }

    ReconstructedGraph {
        containers,
        edges: deduped_edges,
        commit_owner: owner,
        commit_pos_in_branch,
    }
}
