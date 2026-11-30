use std::cell::OnceCell;
use std::collections::{BinaryHeap, HashMap, HashSet, VecDeque};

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

/// Who a spine walk is claiming commits for. Besides stopping at commits another lane owns, a
/// walk stops where a merge recorded that the history below belongs to a different branch.
#[derive(Debug, Clone, Copy)]
enum Walker<'a> {
    /// A trunk takes its whole history.
    Trunk,
    /// A live branch, known by these ref names (a local branch and its remote-tracking twins).
    Refs(&'a [String]),
    /// A lane recovered from a merge, by the branch name the merge recorded, if it named one.
    Merged(Option<&'a str>),
}

/// The branch names merges recorded for commits they brought in as a merged (non-first)
/// parent, read from the merge messages on first use.
pub struct MergedTipNames {
    names: Vec<OnceCell<Vec<String>>>,
}

impl MergedTipNames {
    pub fn new(arena: &CommitArena) -> Self {
        Self {
            names: (0..arena.commits.len()).map(|_| OnceCell::new()).collect(),
        }
    }

    /// Branch names recorded for `idx` by the merges that took it in as a merged parent: the
    /// tip of "feature/x" for "Merge branch 'feature/x'". Empty if no merge names it.
    pub fn get(&self, arena: &CommitArena, idx: u32) -> &[String] {
        self.names[idx as usize].get_or_init(|| {
            let mut out: Vec<String> = Vec::new();
            for &child in &arena.commits[idx as usize].children {
                let merge = &arena.commits[child as usize];
                let Some(pos) = merge.parents.iter().skip(1).position(|&p| p == idx) else {
                    continue;
                };
                let message = merge.full_message.as_deref().unwrap_or(&merge.summary);
                let recovered = recover_branch_name_for_parent(message, &merge.sha, pos + 1);
                if let Some(branch) = recovered.branch
                    && !out.contains(&branch)
                {
                    out.push(branch);
                }
            }
            out
        })
    }

    /// What merges recorded `idx` as: the tip of the walker's own branch, of another branch, or
    /// nothing the walker can use.
    ///
    /// `aliases` are names merges recorded for the walk's own start (its tip): a branch merged
    /// under another name (CMake's `release` is "release-4.5" in master's merges) is still itself.
    fn recorded_as(&self, arena: &CommitArena, idx: u32, walker: Walker, aliases: &[String]) -> Recorded {
        // Merges record the branch they brought in; only commits that some merge took in as a
        // merged parent can carry a name.
        let merged_parent = arena.commits[idx as usize].children.iter().any(|&c| {
            arena.commits[c as usize].parents.iter().skip(1).any(|&p| p == idx)
        });
        if !merged_parent || matches!(walker, Walker::Trunk) {
            return Recorded::Unknown;
        }
        let names = self.get(arena, idx);
        if names.is_empty() {
            return Recorded::Unknown;
        }
        let same = |recorded: &str, ours: &str| {
            names_branch(recorded, ours) || names_branch(ours, recorded)
        };
        let own = names.iter().any(|n| aliases.iter().any(|a| same(n, a)))
            || match walker {
            Walker::Trunk => return Recorded::Unknown,
            Walker::Refs(refs) => names.iter().any(|n| refs.iter().any(|r| same(n, r))),
            Walker::Merged(Some(ours)) => names.iter().any(|n| same(n, ours)),
            Walker::Merged(None) => false,
        };
        if own { Recorded::Own } else { Recorded::Elsewhere }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Recorded {
    Unknown,
    Own,
    Elsewhere,
}

/// Walks from `start_idx` towards the root along the spine (first parents, or second parents
/// at `branch`'s foxtrot merges) until reaching a commit another lane owns. Returns the chain
/// oldest -> newest and where it stopped.
///
/// The walk is also cut at a commit merges recorded as another branch's tip, so a branch taken
/// from a branch that was later merged and deleted doesn't swallow it, unless merges recorded
/// commits further down as the walker's own: then the history below is the walker's and the
/// other branch's tip was only fast-forwarded into it (Cassandra prepares fixes on ticket
/// branches and fast-forwards its release branches onto them).
fn walk_spine_unclaimed(
    arena: &CommitArena,
    start_idx: u32,
    owner: &[Option<usize>],
    branch: Option<&str>,
    walker: Walker,
    tips: &MergedTipNames,
) -> (Vec<u32>, Option<u32>) {
    let mut chain = Vec::new();
    let mut curr = Some(start_idx);
    let mut stopped_at = None;
    // The first commit recorded as another branch's tip below every commit recorded as ours.
    let mut cut: Option<usize> = None;
    let aliases: &[String] = if matches!(walker, Walker::Trunk) { &[] } else { tips.get(arena, start_idx) };

    while let Some(idx) = curr {
        if owner[idx as usize].is_some() {
            stopped_at = Some(idx);
            break;
        }
        match tips.recorded_as(arena, idx, walker, aliases) {
            Recorded::Own => cut = None,
            Recorded::Elsewhere if idx != start_idx && cut.is_none() => cut = Some(chain.len()),
            _ => {}
        }
        chain.push(idx);
        curr = spine_parent(arena, idx, branch);
    }
    if let Some(at) = cut {
        stopped_at = Some(chain[at]);
        chain.truncate(at);
    }

    chain.reverse(); // oldest -> newest
    (chain, stopped_at)
}

/// Worklist that scans each container's merge commits (oldest -> newest) and turns
/// unclaimed P2..Pn chains into ghost branches, extending an existing ghost when the
/// chain continues a ghost of the same recovered name.
struct GhostBuilder<'t> {
    worklist: VecDeque<usize>,
    in_worklist: Vec<bool>,
    processed_up_to: Vec<usize>,
    remote_refs: HashSet<String>,
    tips: &'t MergedTipNames,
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

impl<'t> GhostBuilder<'t> {
    fn new(initial_containers: usize, arena: &CommitArena, tips: &'t MergedTipNames) -> Self {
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
            tips,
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
                        branch: Some(target.clone()),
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

        let (chain, fork_idx) = walk_spine_unclaimed(
            arena,
            pk_idx,
            owner,
            None,
            Walker::Merged(recovered.branch.as_deref()),
            self.tips,
        );
        if chain.is_empty() {
            return;
        }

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

/// The live branches still to be laid out, grouped by tip. `names` lists local branches first.
struct LiveTip {
    tip: u32,
    names: Vec<String>,
    /// The first-parent run the branch would claim if it went first.
    path: Vec<u32>,
    /// Set when this tip is a local branch behind its own remote-tracking twin (or the other
    /// way round): the twin's lane carries it.
    absorbed_into: Option<usize>,
}

/// `main` for `origin/main`; local names are returned as they are.
fn short_ref_name<'a>(name: &'a str, remote_refs: &HashSet<String>) -> &'a str {
    if remote_refs.contains(name) {
        name.split_once('/').map_or(name, |(_, short)| short)
    } else {
        name
    }
}

/// Orders the live branches so greedy first-parent claiming gives every lane the right start:
///
/// 1. A branch whose tip lies on another branch's first-parent run goes first, so a branch
///    taken from another one starts at that branch's tip instead of swallowing it.
/// 2. Otherwise the branch with the longer run goes first, so where two branches share commits
///    that no trunk owns (one was taken from the other mid-way), the longer-lived one keeps them
///    and the other forks from it. A long-lived integration branch keeps its history even
///    though the feature branches taken from it are claimed alongside it.
///
/// A local branch and its remote-tracking twin, one behind the other, become one lane.
fn order_live_tips(
    arena: &CommitArena,
    tips: &mut [LiveTip],
    remote_refs: &HashSet<String>,
) -> Vec<usize> {
    let tip_of: HashMap<u32, usize> = tips.iter().enumerate().map(|(i, t)| (t.tip, i)).collect();

    // Which tips lie on which runs (excluding each run's own tip).
    let mut on_path: Vec<(usize, usize)> = Vec::new(); // (tip lying on the run, run's branch)
    for (b, t) in tips.iter().enumerate() {
        for &c in &t.path[..t.path.len().saturating_sub(1)] {
            if let Some(&a) = tip_of.get(&c) {
                on_path.push((a, b));
            }
        }
    }

    // Twins: a branch on its twin's run (local behind remote, or remote behind local).
    let shares_name = |a: &LiveTip, b: &LiveTip| {
        a.names.iter().any(|x| {
            let x = short_ref_name(x, remote_refs);
            b.names.iter().any(|y| short_ref_name(y, remote_refs) == x)
        })
    };
    for &(a, b) in &on_path {
        if shares_name(&tips[a], &tips[b]) {
            let better = tips[a]
                .absorbed_into
                .is_none_or(|cur| tips[b].path.len() > tips[cur].path.len());
            if better {
                tips[a].absorbed_into = Some(b);
            }
        }
    }
    let root_of: Vec<usize> = (0..tips.len())
        .map(|mut i| {
            while let Some(next) = tips[i].absorbed_into {
                i = next;
            }
            i
        })
        .collect();
    let root = |i: usize| root_of[i];
    for i in 0..tips.len() {
        let r = root(i);
        if r != i {
            let names = std::mem::take(&mut tips[i].names);
            for n in names {
                if !tips[r].names.contains(&n) {
                    tips[r].names.push(n);
                }
            }
        }
    }
    for t in tips.iter_mut() {
        // Local names first, so the lane is named after the local branch.
        t.names.sort_by_key(|n| remote_refs.contains(n));
    }

    // Kahn's algorithm over "tip lies on run" constraints, longest run first among the ready.
    let n = tips.len();
    let mut blocked_by = vec![0usize; n];
    let mut unblocks: Vec<Vec<usize>> = vec![Vec::new(); n];
    let mut seen: HashSet<(usize, usize)> = HashSet::new();
    for &(a, b) in &on_path {
        let (a, b) = (root(a), root(b));
        if a != b && seen.insert((a, b)) {
            blocked_by[b] += 1;
            unblocks[a].push(b);
        }
    }
    // The run that reaches deepest first: runs that share commits only end at different depths
    // when merges recorded the history below one of them as another branch's, and the shared
    // stretch belongs with the history that continues below it (Cassandra's `cassandra-5.0`,
    // not a downstream fork taken from it). Then the longest run; on a tie, the one with more
    // commits of its own (a branch that syncs from another has merges where the other has
    // work), then the one that kept going longer.
    let key = |i: usize| {
        let t = &tips[i];
        let bottom = t.path.first().map_or(0, |&c| arena.commits[c as usize].generation);
        let own = t
            .path
            .iter()
            .filter(|&&c| arena.commits[c as usize].parents.len() < 2)
            .count();
        (
            std::cmp::Reverse(bottom),
            t.path.len(),
            own,
            arena.commits[t.tip as usize].committer_time,
            std::cmp::Reverse(t.names[0].clone()),
            std::cmp::Reverse(i),
        )
    };
    let roots: Vec<usize> = (0..n).filter(|&i| tips[i].absorbed_into.is_none()).collect();
    let mut ready: BinaryHeap<_> = roots
        .iter()
        .filter(|&&i| blocked_by[i] == 0)
        .map(|&i| key(i))
        .collect();
    let mut order = Vec::with_capacity(roots.len());
    let mut done = vec![false; n];
    while let Some((.., std::cmp::Reverse(i))) = ready.pop() {
        if std::mem::replace(&mut done[i], true) {
            continue;
        }
        order.push(i);
        for &b in &unblocks[i] {
            blocked_by[b] -= 1;
            if blocked_by[b] == 0 {
                ready.push(key(b));
            }
        }
    }
    // Constraints can't form a cycle (a tip is never above its own descendants), but never
    // drop a branch if they somehow did.
    order.extend(roots.into_iter().filter(|&i| !done[i]));
    order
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

    let tips = MergedTipNames::new(arena);
    let remote_refs: HashSet<String> = arena
        .refs
        .remote_branches
        .iter()
        .map(|(name, _)| name.clone())
        .collect();

    // 1. Trunk spines
    let trunks = select_trunks(arena, trunk_patterns);
    for (name, local_tip, mut refs) in trunks {
        if owner[local_tip as usize].is_some() {
            continue;
        }
        // A remote-tracking twin ahead of a local trunk (fetched, not yet pulled) extends the
        // trunk's lane instead of becoming a lane of its own.
        let mut tip_idx = local_tip;
        if !remote_refs.contains(&name) {
            for (remote, r_tip) in &arena.refs.remote_branches {
                if short_ref_name(remote, &remote_refs) != name || *r_tip == tip_idx {
                    continue;
                }
                let mut curr = Some(*r_tip);
                while let Some(idx) = curr {
                    if idx == tip_idx || owner[idx as usize].is_some() {
                        break;
                    }
                    curr = spine_parent(arena, idx, Some(&name));
                }
                if curr == Some(tip_idx) {
                    tip_idx = *r_tip;
                    if !refs.contains(remote) {
                        refs.push(remote.clone());
                    }
                }
            }
        }
        let (chain, fork_idx) =
            walk_spine_unclaimed(arena, tip_idx, &owner, Some(&name), Walker::Trunk, &tips);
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

    // 2. Live non-trunk branches (local first, then remote), one entry per tip.
    let mut live: Vec<LiveTip> = Vec::new();
    let mut live_at: HashMap<u32, usize> = HashMap::new();
    let refs_iter = arena
        .refs
        .local_branches
        .iter()
        .chain(arena.refs.remote_branches.iter());
    for (name, tip_idx) in refs_iter {
        if let Some(existing_c) = owner[*tip_idx as usize] {
            if !containers[existing_c].refs.contains(name) {
                containers[existing_c].refs.push(name.clone());
            }
            continue;
        }
        match live_at.get(tip_idx) {
            Some(&i) => {
                if !live[i].names.contains(name) {
                    live[i].names.push(name.clone());
                }
            }
            None => {
                live_at.insert(*tip_idx, live.len());
                live.push(LiveTip {
                    tip: *tip_idx,
                    names: vec![name.clone()],
                    path: Vec::new(),
                    absorbed_into: None,
                });
            }
        }
    }
    for t in &mut live {
        t.path = walk_spine_unclaimed(
            arena,
            t.tip,
            &owner,
            Some(&t.names[0]),
            Walker::Refs(&t.names),
            &tips,
        )
        .0;
    }
    let order = order_live_tips(arena, &mut live, &remote_refs);

    for i in order {
        let LiveTip { tip: tip_idx, names, .. } = &live[i];
        let name = names[0].clone();
        let (chain, fork_idx) = walk_spine_unclaimed(
            arena,
            *tip_idx,
            &owner,
            Some(&name),
            Walker::Refs(names),
            &tips,
        );
        if chain.is_empty() {
            if let Some(existing_c) = owner[*tip_idx as usize] {
                for r in names {
                    if !containers[existing_c].refs.contains(r) {
                        containers[existing_c].refs.push(r.clone());
                    }
                }
            }
            continue;
        }
        let c_idx = containers.len();
        for &idx in &chain {
            owner[idx as usize] = Some(c_idx);
        }
        let parent_container = fork_idx.and_then(|f| owner[f as usize]);
        containers.push(InternalContainer {
            id: format!("live:{name}"),
            display_name: name,
            kind: BranchKind::Live,
            status: BranchStatus::Active,
            name_source: NameSource::Ref,
            refs: names.clone(),
            pr_number: None,
            parent_container,
            fork_commit_idx: fork_idx,
            tip_commit_idx: *tip_idx,
            direct_merge_commit_idx: None,
            target_container: None,
            commit_indices: chain,
            target_hint: None,
        });
    }

    // 3. Ghost branch reconstruction: follow P2..Pn of every merge on every container
    let mut ghosts = GhostBuilder::new(containers.len(), arena, &tips);
    ghosts.drain(arena, &mut owner, &mut containers, &mut edges);

    // 4. Detached / leftover unclaimed commits (e.g. reachable only from tags or a detached
    // HEAD). Visit children before parents so each chain starts at its newest commit, and
    // run the merge worklist on every new chain so its merges also get edges and ghosts.
    for &idx in arena.topo_order.iter().rev() {
        if owner[idx as usize].is_some() {
            continue;
        }
        let (chain, fork_idx) =
            walk_spine_unclaimed(arena, idx, &owner, None, Walker::Merged(None), &tips);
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

    // A lane can stop at a commit a merge recorded as another branch's tip before that branch's
    // lane exists; now that every commit has an owner, point each lane at the lane it forks from.
    for (c_idx, c) in containers.iter_mut().enumerate() {
        c.parent_container = c
            .fork_commit_idx
            .and_then(|f| owner[f as usize])
            .filter(|&p| p != c_idx);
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
