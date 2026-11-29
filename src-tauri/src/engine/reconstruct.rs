use std::collections::{HashSet, VecDeque};

use crate::engine::loader::CommitArena;
use crate::engine::naming::{
    recover_branch_name, recover_branch_name_for_parent, RecoveredBranchName,
};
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
    /// The merge brought a branch's own remote work back into it (`git pull` without rebase),
    /// so it is a sync, not an integration of another branch.
    pub same_branch: bool,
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
    /// Ordered oldest -> newest along the container's spine (see [`spine_parent`])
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

/// True if `name` (from a merge message) is `branch` or its remote-tracking twin
/// (`main` for `origin/main`).
fn names_branch(name: &str, branch: &str) -> bool {
    branch == name || branch.strip_suffix(name).is_some_and(|prefix| prefix.ends_with('/'))
}

/// A "foxtrot" merge on `branch`: `branch` was merged *into* another branch ("Merge branch
/// 'main' into feature") and then fast-forwarded onto that merge. Its first parent is the other
/// branch; `branch`'s own history continues through the second.
pub fn is_foxtrot_merge(arena: &CommitArena, idx: u32, branch: &str) -> bool {
    let commit = &arena.commits[idx as usize];
    if commit.parents.len() != 2 {
        return false;
    }
    // Cheap filter before the regexes: a foxtrot message names this branch as the source and
    // some target, e.g. "Merge branch 'next' into …" for `origin/next`.
    let short = branch.rsplit('/').next().unwrap_or(branch);
    if !commit.summary.contains(" into ") || !commit.summary.contains(short) {
        return false;
    }
    let message = commit.full_message.as_deref().unwrap_or(&commit.summary);
    let merged = recover_branch_name_for_parent(message, &commit.sha, 1);
    merged.source == NameSource::MergeMessage
        && names_branch(&merged.name, branch)
        && merged
            .target_hint
            .as_deref()
            .is_some_and(|target| !names_branch(target, branch))
}

/// The parent a lane continues through from `idx`: the first parent, except at a foxtrot
/// merge on a lane named after a real ref (`branch`), where it is the second.
pub fn spine_parent(arena: &CommitArena, idx: u32, branch: Option<&str>) -> Option<u32> {
    let parents = &arena.commits[idx as usize].parents;
    match branch {
        Some(branch) if is_foxtrot_merge(arena, idx, branch) => parents.get(1).copied(),
        _ => parents.first().copied(),
    }
}

/// The ref name a container's spine follows, for foxtrot detection. Only trunk and live lanes
/// know their real branch name.
pub fn spine_branch(container: &InternalContainer) -> Option<&str> {
    match container.kind {
        BranchKind::Trunk | BranchKind::Live => Some(&container.display_name),
        BranchKind::Ghost | BranchKind::Detached => None,
    }
}

fn walk_first_parent_unclaimed(
    arena: &CommitArena,
    start_idx: u32,
    owner: &[Option<usize>],
) -> (Vec<u32>, Option<u32>) {
    walk_spine_unclaimed(arena, start_idx, owner, None)
}

/// Walks from `start_idx` towards the root along the spine (first parents, or second parents
/// at `branch`'s foxtrot merges) until reaching a commit another lane owns.
fn walk_spine_unclaimed(
    arena: &CommitArena,
    start_idx: u32,
    owner: &[Option<usize>],
    branch: Option<&str>,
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
        curr = spine_parent(arena, idx, branch);
    }

    chain.reverse(); // oldest -> newest
    (chain, stopped_at)
}

/// Worklist that scans each container's merge commits (oldest -> newest) and turns
/// unclaimed P2..Pn chains into ghost branches, extending an existing ghost when the
/// chain continues a ghost of the same recovered name.
struct GhostBuilder {
    worklist: VecDeque<usize>,
    in_worklist: Vec<bool>,
    processed_up_to: Vec<usize>,
    remote_refs: HashSet<String>,
}

/// True if `name` (recovered from a merge message) names `container` itself, either directly
/// or as the remote-tracking twin of one of its refs (`origin/main` for `main`).
fn names_container(name: &str, container: &InternalContainer, remote_refs: &HashSet<String>) -> bool {
    container.display_name == name
        // A pull made inside an already-pulled clone (teammate pulled, then pushed; we pulled)
        // still syncs the same branch.
        || (container.status == BranchStatus::Pulled
            && container.display_name.strip_suffix(" (pulled)") == Some(name))
        || container.refs.iter().any(|r| {
            r == name
                || (remote_refs.contains(r)
                    && r.split_once('/').is_some_and(|(_, short)| short == name))
        })
}

impl GhostBuilder {
    fn new(initial_containers: usize, arena: &CommitArena) -> Self {
        Self {
            worklist: (0..initial_containers).collect(),
            in_worklist: vec![true; initial_containers],
            processed_up_to: vec![0; initial_containers],
            remote_refs: arena
                .refs
                .remote_branches
                .iter()
                .map(|(name, _)| name.clone())
                .collect(),
        }
    }

    /// Registers a container created outside the builder and queues it.
    fn enqueue_new(&mut self, c_idx: usize) {
        debug_assert_eq!(c_idx, self.in_worklist.len());
        self.worklist.push_back(c_idx);
        self.in_worklist.push(true);
        self.processed_up_to.push(0);
    }

    fn requeue(&mut self, c_idx: usize) {
        if !self.in_worklist[c_idx] {
            self.worklist.push_back(c_idx);
            self.in_worklist[c_idx] = true;
        }
    }

    fn drain(
        &mut self,
        arena: &CommitArena,
        owner: &mut [Option<usize>],
        containers: &mut Vec<InternalContainer>,
        edges: &mut Vec<InternalEdge>,
    ) {
        while let Some(c_idx) = self.worklist.pop_front() {
            self.in_worklist[c_idx] = false;
            let start = self.processed_up_to[c_idx];
            let commits_snapshot: Vec<u32> = containers[c_idx].commit_indices[start..].to_vec();
            self.processed_up_to[c_idx] = containers[c_idx].commit_indices.len();

            let branch = spine_branch(&containers[c_idx]).map(str::to_owned);
            for m_idx in commits_snapshot {
                let parents = &arena.commits[m_idx as usize].parents;
                if parents.len() < 2 {
                    continue;
                }
                // At a foxtrot merge the lane continued through P2, so P1 is the merged side.
                let merged: &[u32] = if branch
                    .as_deref()
                    .is_some_and(|b| is_foxtrot_merge(arena, m_idx, b))
                {
                    &parents[..1]
                } else {
                    &parents[1..]
                };
                for &pk_idx in merged {
                    self.process_merge_parent(arena, owner, containers, edges, c_idx, m_idx, pk_idx);
                }
            }
        }
    }

    #[allow(clippy::too_many_arguments)]
    fn process_merge_parent(
        &mut self,
        arena: &CommitArena,
        owner: &mut [Option<usize>],
        containers: &mut Vec<InternalContainer>,
        edges: &mut Vec<InternalEdge>,
        c_idx: usize,
        m_idx: u32,
        pk_idx: u32,
    ) {
        // Ids are built from commit SHAs so they stay the same across reloads.
        let edge = |from_container: usize, same_branch: bool| InternalEdge {
            id: format!(
                "edge:{}:{}",
                arena.commits[m_idx as usize].sha, arena.commits[pk_idx as usize].sha
            ),
            from_container,
            to_container: c_idx,
            source_tip_idx: pk_idx,
            merge_commit_idx: m_idx,
            merge_type: MergeType::ForwardMerge,
            is_inferred: false,
            same_branch,
        };

        if let Some(pk_owner) = owner[pk_idx as usize] {
            if pk_owner != c_idx {
                edges.push(edge(pk_owner, false));
                if containers[pk_owner].direct_merge_commit_idx.is_none()
                    && containers[pk_owner].kind != BranchKind::Trunk
                {
                    containers[pk_owner].direct_merge_commit_idx = Some(m_idx);
                    containers[pk_owner].target_container = Some(c_idx);
                }
            }
            return;
        }

        // Unclaimed P2..Pn -> Ghost branch
        let (chain, fork_idx) = walk_first_parent_unclaimed(arena, pk_idx, owner);
        if chain.is_empty() {
            return;
        }

        let merge_commit = &arena.commits[m_idx as usize];
        let merge_msg = merge_commit
            .full_message
            .as_deref()
            .unwrap_or(&merge_commit.summary);
        let parent_pos = merge_commit
            .parents
            .iter()
            .position(|&p| p == pk_idx)
            .unwrap_or(1);
        let pk_sha = &arena.commits[pk_idx as usize].sha;
        let recovered = match parent_pos {
            // Foxtrot: the merged first parent is the branch the merge was made on ("into X").
            0 => {
                let message = recover_branch_name_for_parent(merge_msg, pk_sha, 1);
                match message.target_hint {
                    Some(target) => RecoveredBranchName {
                        name: target,
                        pr_number: None,
                        target_hint: None,
                        source: NameSource::MergeMessage,
                        from_remote: false,
                    },
                    // Not reached: `is_foxtrot_merge` requires an "into" target.
                    None => recover_branch_name("", pk_sha),
                }
            }
            _ => recover_branch_name_for_parent(merge_msg, pk_sha, parent_pos),
        };

        // "Merge branch 'main' of github.com:org/repo" into main: the P2 side is the same
        // branch's remote work, not a separate (deleted) branch.
        // "Merge remote-tracking branch 'origin/dev' into dev" names the same branch on both
        // sides, so it is a pull even when the lane it landed on carries another name (e.g. a
        // contributor's `dev` that later became PR #219).
        let same_branch = recovered.source == NameSource::MergeMessage
            && (names_container(&recovered.name, &containers[c_idx], &self.remote_refs)
                || (recovered.from_remote
                    && recovered.target_hint.as_deref() == Some(recovered.name.as_str())));
        let display_name = if same_branch {
            format!("{} (pulled)", recovered.name)
        } else {
            recovered.name
        };

        // Continue an existing ghost branch with the same name (branch merged repeatedly)
        if let Some(f_idx) = fork_idx
            && let Some(f_owner) = owner[f_idx as usize]
            && containers[f_owner].kind == BranchKind::Ghost
            && containers[f_owner].tip_commit_idx == f_idx
            && containers[f_owner].display_name == display_name
        {
            for &idx in &chain {
                owner[idx as usize] = Some(f_owner);
            }
            let ghost = &mut containers[f_owner];
            ghost.commit_indices.extend(chain);
            ghost.tip_commit_idx = pk_idx;
            ghost.direct_merge_commit_idx = Some(m_idx);
            ghost.target_container = Some(c_idx);
            edges.push(edge(f_owner, same_branch));
            self.requeue(f_owner);
            return;
        }

        let g_idx = containers.len();
        for &idx in &chain {
            owner[idx as usize] = Some(g_idx);
        }
        let parent_container = fork_idx.and_then(|f| owner[f as usize]);
        containers.push(InternalContainer {
            // The first merged tip uniquely identifies the ghost (each commit has one owner)
            id: format!("ghost:{}", arena.commits[pk_idx as usize].sha),
            display_name,
            kind: BranchKind::Ghost,
            status: if same_branch {
                BranchStatus::Pulled
            } else {
                BranchStatus::MergedAndDeleted
            },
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
        edges.push(edge(g_idx, same_branch));
        self.enqueue_new(g_idx);
    }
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
        let (chain, fork_idx) = walk_spine_unclaimed(arena, tip_idx, &owner, Some(&name));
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
        let (chain, fork_idx) = walk_spine_unclaimed(arena, tip_idx, &owner, Some(&name));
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

    // 3. Ghost branch reconstruction: follow P2..Pn of every merge on every container
    let mut ghosts = GhostBuilder::new(containers.len(), arena);
    ghosts.drain(arena, &mut owner, &mut containers, &mut edges);

    // 4. Detached / leftover unclaimed commits (e.g. reachable only from tags or a detached
    // HEAD). Visit children before parents so each chain starts at its newest commit, and
    // run the merge worklist on every new chain so its merges also get edges and ghosts.
    for &idx in arena.topo_order.iter().rev() {
        if owner[idx as usize].is_some() {
            continue;
        }
        let (chain, fork_idx) = walk_first_parent_unclaimed(arena, idx, &owner);
        if chain.is_empty() {
            continue;
        }
        let d_idx = containers.len();
        for &c in &chain {
            owner[c as usize] = Some(d_idx);
        }
        let parent_container = fork_idx.and_then(|f| owner[f as usize]);
        containers.push(InternalContainer {
            id: format!("detached:{}", arena.commits[idx as usize].sha),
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
        ghosts.enqueue_new(d_idx);
        ghosts.drain(arena, &mut owner, &mut containers, &mut edges);
    }

    // Compute per-commit position within its owning branch
    let mut commit_pos_in_branch = vec![0usize; n];
    for c in &containers {
        for (pos, &commit_idx) in c.commit_indices.iter().enumerate() {
            commit_pos_in_branch[commit_idx as usize] = pos;
        }
    }

    // Deduplicate edges by id
    let mut seen_edges: HashSet<String> = HashSet::new();
    let mut deduped_edges = Vec::with_capacity(edges.len());
    for e in edges {
        if seen_edges.insert(e.id.clone()) {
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
