//! Whether a live branch's work is already in a trunk, when no merge commit takes the branch's
//! tip in as a parent.
//!
//! Two ways a branch counts as merged here, both as Git tooling understands them:
//!
//! - **Contained** (`git branch --merged main`): the tip is in the trunk's history, e.g. it
//!   reached the trunk through another branch that was merged. The trunk commit that first
//!   contains it is where it was merged.
//! - **Landed as new commits** (squash merge, "rebase and merge", cherry-picks): the tip is not
//!   in the trunk, but its patch is. Like `git cherry` and branch-cleanup tools such as git-trim,
//!   this compares content, not messages: the branch's net change since its merge base (every
//!   path it touched, with the blob it left there) is looked up in the trunk's first-parent
//!   history after the branch's last commit, and the first trunk commit whose tree holds all of
//!   it is where the work landed. Rebases that resolved conflicts change content, so a branch is
//!   also counted when every commit of its own has a trunk counterpart with the same author,
//!   author date and summary (what a rebase or cherry-pick keeps).

use std::collections::{HashMap, HashSet};

use rayon::prelude::*;

use crate::engine::loader::CommitArena;
use crate::engine::reconstruct::{InternalEdge, ReconstructedGraph};
use crate::models::{BranchKind, BranchStatus, MergeType};

/// Trunk commits searched per branch for the commit its patch landed in, oldest first after
/// the branch's last commit. Work that lands usually lands within days.
const MAX_LANDING_SCAN: usize = 4000;
/// Trunk commits diffed per trunk while searching, across all branches (about a second of work
/// on one core in the worst case).
const MAX_SWEEP_DIFFS: usize = 12_000;
/// How long after a branch's newest authored commit its work is looked for in the trunk.
const MAX_LANDING_DELAY_SECS: i64 = 365 * 86_400;
/// Branches whose net change touches more paths than this are not searched (a vendored drop or
/// a mass reformat); they are still merged if a merge commit or containment says so.
const MAX_PATHS: usize = 2000;
/// Object cache per search thread, for the trees of neighbouring trunk commits.
const TREE_CACHE_BYTES: usize = 32 << 20;
/// Delta base cache per search thread (git's `core.deltaBaseCacheLimit` defaults to 96 MB).
const DELTA_CACHE_BYTES: usize = 64 << 20;

/// For each commit, the trunk (container index) and the trunk commit that first contains it.
struct TrunkReach {
    by: Vec<Option<(usize, u32)>>,
}

impl TrunkReach {
    /// Visits every trunk's spine commits in ancestry order (parents before children, across
    /// trunks) and marks everything each one brings in, so every commit maps to the trunk commit
    /// that first held it: a branch merged into `develop` maps to that merge, not to the later
    /// release merge into `main`.
    fn compute(arena: &CommitArena, graph: &ReconstructedGraph) -> Self {
        let mut spines: Vec<(u32, usize, u32)> = graph
            .containers
            .iter()
            .enumerate()
            .filter(|(_, c)| c.kind == BranchKind::Trunk)
            .flat_map(|(t_idx, c)| {
                c.commit_indices
                    .iter()
                    .map(move |&s| (arena.commits[s as usize].generation, t_idx, s))
            })
            .collect();
        spines.sort_unstable();

        let mut by: Vec<Option<(usize, u32)>> = vec![None; arena.commits.len()];
        let mut stack = Vec::new();
        for (_, t_idx, spine) in spines {
            if by[spine as usize].is_some() {
                continue;
            }
            by[spine as usize] = Some((t_idx, spine));
            stack.push(spine);
            while let Some(u) = stack.pop() {
                for &p in &arena.commits[u as usize].parents {
                    if by[p as usize].is_none() {
                        by[p as usize] = Some((t_idx, spine));
                        stack.push(p);
                    }
                }
            }
        }
        Self { by }
    }
}

/// What a branch would need to have landed: its tip, merge base with the trunks, own commits
/// (not in any trunk) and the trunk to search.
struct Candidate {
    c_idx: usize,
    tip: u32,
    base: u32,
    trunk: usize,
    own: Vec<u32>,
}

/// The newest commit both in the branch's history and in a trunk's, and the branch's commits
/// that no trunk has. `None` if the branch shares no history with a trunk.
fn split_at_trunk(arena: &CommitArena, reach: &TrunkReach, tip: u32) -> Option<(u32, Vec<u32>)> {
    let mut seen: HashSet<u32> = HashSet::from([tip]);
    let mut stack = vec![tip];
    let mut own = Vec::new();
    let mut base: Option<u32> = None;
    while let Some(u) = stack.pop() {
        if reach.by[u as usize].is_some() {
            let newer = base.is_none_or(|b| {
                arena.commits[u as usize].generation > arena.commits[b as usize].generation
            });
            if newer {
                base = Some(u);
            }
            continue;
        }
        own.push(u);
        for &p in &arena.commits[u as usize].parents {
            if seen.insert(p) {
                stack.push(p);
            }
        }
    }
    base.map(|b| (b, own))
}

/// Files changed between the trees of two commits, each with its new blob (`None` once it is
/// deleted). Plain tree diff: no rename tracking, no attributes or filters to set up.
fn tree_changes(
    repo: &gix::Repository,
    old: gix::ObjectId,
    new: gix::ObjectId,
) -> Option<Vec<(gix::bstr::BString, Option<gix::ObjectId>)>> {
    use gix::diff::tree::recorder::Change;
    let tree = |id: gix::ObjectId| repo.find_commit(id).ok()?.tree().ok();
    let (old, new) = (tree(old)?, tree(new)?);
    let mut recorder = gix::diff::tree::Recorder::default();
    gix::diff::tree(
        gix::objs::TreeRefIter::from_bytes(&old.data),
        gix::objs::TreeRefIter::from_bytes(&new.data),
        gix::diff::tree::State::default(),
        &repo.objects,
        &mut recorder,
    )
    .ok()?;
    Some(
        recorder
            .records
            .into_iter()
            .filter_map(|change| match change {
                // Directories are skipped: the files inside them are listed on their own.
                Change::Addition {
                    entry_mode,
                    oid,
                    path,
                    ..
                }
                | Change::Modification {
                    entry_mode,
                    oid,
                    path,
                    ..
                } => (!entry_mode.is_tree()).then_some((path, Some(oid))),
                Change::Deletion {
                    entry_mode, path, ..
                } => (!entry_mode.is_tree()).then_some((path, None)),
            })
            .collect(),
    )
}

/// The paths a branch changed between `base` and `tip`, each with the blob the tip has there
/// (`None` for a deletion).
fn net_change(
    repo: &gix::Repository,
    arena: &CommitArena,
    base: u32,
    tip: u32,
) -> Option<Vec<(String, Option<gix::ObjectId>)>> {
    let id = |idx: u32| arena.commits[idx as usize].id;
    Some(
        tree_changes(repo, id(base), id(tip))?
            .into_iter()
            .map(|(path, blob)| (String::from_utf8_lossy(&path).into_owned(), blob))
            .collect(),
    )
}

/// Files with the blob each should hold (`None`: absent).
type FileStates = Vec<(String, Option<gix::ObjectId>)>;

/// True if the commit's tree has exactly `blob` at `path` (absent for `None`).
fn tree_has(tree: &gix::Tree<'_>, path: &str, blob: Option<gix::ObjectId>) -> bool {
    let found = tree
        .lookup_entry(path.split('/').map(|c| c.as_bytes()))
        .ok()
        .flatten()
        .filter(|e| !e.mode().is_tree())
        .map(|e| e.object_id());
    found == blob
}

/// Maps `items` in parallel, in contiguous chunks with one repository handle (and object cache)
/// per chunk: neighbouring trunk commits share most of their trees, so a warm cache matters
/// more than fine-grained work stealing.
fn par_map_with_repo<T: Sync, R: Send>(
    shared: &gix::ThreadSafeRepository,
    items: &[T],
    f: impl Fn(&gix::Repository, &T) -> R + Sync,
) -> Vec<R> {
    if items.is_empty() {
        return Vec::new();
    }
    let chunk = items.len().div_ceil(rayon::current_num_threads().max(1));
    items
        .par_chunks(chunk)
        .flat_map_iter(|chunk| {
            let mut repo = shared.to_thread_local();
            repo.object_cache_size_if_unset(TREE_CACHE_BYTES);
            // Trees are stored as deltas against each other; like git's delta base cache, keep
            // the bases decoded so neighbouring commits don't re-inflate whole delta chains.
            repo.objects.set_pack_cache(|| {
                Box::new(gix::odb::pack::cache::lru::MemoryCappedHashmap::new(
                    DELTA_CACHE_BYTES,
                ))
            });
            chunk.iter().map(|item| f(&repo, item)).collect::<Vec<_>>()
        })
        .collect()
}

/// A branch being looked for in one trunk's history: what it changed, and the stretch of the
/// trunk's spine (positions in `commit_indices`) its work could have landed in.
struct Search {
    cand: usize,
    change: Vec<(String, Option<gix::ObjectId>)>,
    start: usize,
    end: usize,
}

/// The stretch of `trunk`'s spine `cand`'s work could have landed in: after the branch's newest
/// authored commit (work can't land before it was written) and above the merge base, for at most
/// [`MAX_LANDING_SCAN`] commits and [`MAX_LANDING_DELAY_SECS`].
fn search_window(arena: &CommitArena, spine: &[u32], cand: &Candidate) -> Option<(usize, usize)> {
    let written = cand
        .own
        .iter()
        .map(|&c| arena.commits[c as usize].author_time)
        .max()?;
    let base_gen = arena.commits[cand.base as usize].generation;
    // Generations strictly increase along a spine, and times nearly so.
    let after_base = spine.partition_point(|&c| arena.commits[c as usize].generation <= base_gen);
    let after_written =
        spine.partition_point(|&c| arena.commits[c as usize].committer_time < written);
    let start = after_base.max(after_written);
    let too_late = written.saturating_add(MAX_LANDING_DELAY_SECS);
    let end = spine
        .partition_point(|&c| arena.commits[c as usize].committer_time <= too_late)
        .min(start + MAX_LANDING_SCAN)
        .min(spine.len());
    (start < end).then_some((start, end))
}

/// The files changed between two commits that some branch is looking for, with their new blobs.
fn changed_paths(
    repo: &gix::Repository,
    old: gix::ObjectId,
    new: gix::ObjectId,
    wanted: &HashMap<&str, Vec<(usize, usize)>>,
) -> Vec<(String, Option<gix::ObjectId>)> {
    tree_changes(repo, old, new)
        .unwrap_or_default()
        .into_iter()
        .filter_map(|(path, blob)| {
            let path = String::from_utf8_lossy(&path);
            wanted
                .contains_key(path.as_ref())
                .then(|| (path.into_owned(), blob))
        })
        .collect()
}

/// For each candidate, the first commit on its trunk's spine whose tree holds the branch's
/// whole net change.
///
/// Rather than reading every path of every branch at every trunk commit, each trunk's spine is
/// swept once: every branch's paths are read at the start of its window, and from there on only
/// the paths each trunk commit changes (one tree diff per commit, shared by all branches and run
/// in parallel) move a branch's count of matching paths. The first commit where all of a
/// branch's paths match is where its work landed.
fn find_landings(
    shared: &gix::ThreadSafeRepository,
    arena: &CommitArena,
    graph: &ReconstructedGraph,
    cands: &[Candidate],
) -> Vec<Option<u32>> {
    let changes: Vec<Option<FileStates>> = par_map_with_repo(shared, cands, |repo, cand| {
        if cand.own.is_empty() {
            return None;
        }
        net_change(repo, arena, cand.base, cand.tip)
            .filter(|change| !change.is_empty() && change.len() <= MAX_PATHS)
    });

    let mut landed: Vec<Option<u32>> = vec![None; cands.len()];
    let mut by_trunk: HashMap<usize, Vec<Search>> = HashMap::new();
    for (i, (cand, change)) in cands.iter().zip(changes).enumerate() {
        let Some(change) = change else { continue };
        let spine = &graph.containers[cand.trunk].commit_indices;
        if let Some((start, end)) = search_window(arena, spine, cand) {
            by_trunk.entry(cand.trunk).or_default().push(Search {
                cand: i,
                change,
                start,
                end,
            });
        }
    }

    for (trunk, mut searches) in by_trunk {
        let spine = &graph.containers[trunk].commit_indices;
        let id = |pos: usize| arena.commits[spine[pos] as usize].id;

        // Bound the work: the most recent branches first, until the trunk commits their windows
        // cover reach the budget. Older stale branches beyond it are left as they are.
        searches.sort_by_key(|s| std::cmp::Reverse(s.start));
        let mut covered = vec![false; spine.len()];
        let mut budget = MAX_SWEEP_DIFFS;
        searches.retain(|search| {
            let new = (search.start..search.end).filter(|&p| !covered[p]).count();
            if new > budget {
                return false;
            }
            budget -= new;
            covered[search.start..search.end]
                .iter_mut()
                .for_each(|c| *c = true);
            true
        });
        searches.sort_by_key(|s| s.start);

        // Who is looking for each path: (search, index of the path in its change).
        let mut wanted: HashMap<&str, Vec<(usize, usize)>> = HashMap::new();
        for (si, search) in searches.iter().enumerate() {
            for (pi, (path, _)) in search.change.iter().enumerate() {
                wanted.entry(path.as_str()).or_default().push((si, pi));
            }
        }

        // Every spine position some window covers past its own start needs the diff from its
        // spine parent.
        let mut steps: Vec<usize> = Vec::new();
        let mut covered = 0usize;
        for search in &searches {
            for pos in (search.start + 1).max(covered)..search.end {
                steps.push(pos);
            }
            covered = covered.max(search.end);
        }
        let diffs: HashMap<usize, FileStates> = par_map_with_repo(shared, &steps, |repo, &pos| {
            (pos, changed_paths(repo, id(pos - 1), id(pos), &wanted))
        })
        .into_iter()
        .collect();

        // Each branch's paths at the start of its window.
        let initial: Vec<Vec<bool>> = par_map_with_repo(shared, &searches, |repo, search| {
            let tree = repo
                .find_commit(id(search.start))
                .ok()
                .and_then(|c| c.tree().ok());
            search
                .change
                .iter()
                .map(|(path, blob)| tree.as_ref().is_some_and(|t| tree_has(t, path, *blob)))
                .collect()
        });

        // Sweep.
        let mut matched: Vec<Vec<bool>> = initial;
        let mut missing: Vec<usize> = matched
            .iter()
            .map(|m| m.iter().filter(|&&ok| !ok).count())
            .collect();
        let mut active: Vec<bool> = vec![false; searches.len()];
        let mut next = 0usize;
        let first = searches.first().map_or(0, |s| s.start);
        let last = searches.iter().map(|s| s.end).max().unwrap_or(0);
        for (pos, &commit) in spine.iter().enumerate().take(last).skip(first) {
            if let Some(diff) = diffs.get(&pos) {
                for (path, blob) in diff {
                    for &(si, pi) in &wanted[path.as_str()] {
                        if !active[si] {
                            continue;
                        }
                        let ok = searches[si].change[pi].1 == *blob;
                        if ok != matched[si][pi] {
                            matched[si][pi] = ok;
                            if ok {
                                missing[si] -= 1;
                            } else {
                                missing[si] += 1;
                            }
                        }
                    }
                }
            }
            while next < searches.len() && searches[next].start == pos {
                active[next] = true;
                next += 1;
            }
            for (si, search) in searches.iter().enumerate() {
                if !active[si] {
                    continue;
                }
                if missing[si] == 0 {
                    landed[search.cand] = Some(commit);
                    active[si] = false;
                } else if pos + 1 >= search.end {
                    active[si] = false;
                }
            }
        }
    }
    landed
}

/// Identity a rebase or cherry-pick keeps: author, author date and summary.
type PatchKey<'a> = (&'a str, i64, &'a str);

fn patch_key(arena: &CommitArena, idx: u32) -> PatchKey<'_> {
    let c = &arena.commits[idx as usize];
    (c.author_email.as_str(), c.author_time, c.summary.as_str())
}

/// The newest trunk commit among the counterparts of the branch's own commits, if every
/// non-merge commit of its own has one in a trunk above the merge base.
fn find_replayed(
    arena: &CommitArena,
    reach: &TrunkReach,
    index: &HashMap<PatchKey<'_>, Vec<u32>>,
    cand: &Candidate,
) -> Option<u32> {
    let base_gen = arena.commits[cand.base as usize].generation;
    let own: Vec<u32> = cand
        .own
        .iter()
        .copied()
        .filter(|&c| arena.commits[c as usize].parents.len() < 2)
        .collect();
    if own.is_empty() {
        return None;
    }
    let mut newest: Option<u32> = None;
    for c in own {
        let landed = index
            .get(&patch_key(arena, c))?
            .iter()
            .copied()
            .filter(|&t| arena.commits[t as usize].generation > base_gen)
            .filter(|&t| reach.by[t as usize].is_some_and(|(trunk, _)| trunk == cand.trunk))
            .min_by_key(|&t| arena.commits[t as usize].generation)?;
        if newest.is_none_or(|n| {
            arena.commits[landed as usize].generation > arena.commits[n as usize].generation
        }) {
            newest = Some(landed);
        }
    }
    newest
}

/// Marks live branches merged when their work is already in a trunk without a merge commit
/// taking their tip in, and links each to where it landed with an inferred edge.
pub fn detect_integrations(
    repo: &gix::Repository,
    arena: &CommitArena,
    graph: &mut ReconstructedGraph,
    merge_types: &mut [MergeType],
) {
    if !graph.containers.iter().any(|c| c.kind == BranchKind::Trunk) {
        return;
    }
    let reach = TrunkReach::compute(arena, graph);

    let mut candidates: Vec<Candidate> = Vec::new();
    for c_idx in 0..graph.containers.len() {
        let c = &graph.containers[c_idx];
        if c.kind != BranchKind::Live || c.status == BranchStatus::Merged {
            continue;
        }
        let tip = c.tip_commit_idx;
        // Contained: the tip is in a trunk's history.
        if let Some((trunk, at)) = reach.by[tip as usize] {
            let id = format!(
                "contains:{}:{}",
                arena.commits[at as usize].sha, arena.commits[tip as usize].sha
            );
            link(graph, c_idx, trunk, tip, at, MergeType::ForwardMerge, id);
            continue;
        }
        if let Some((base, own)) = split_at_trunk(arena, &reach, tip) {
            let trunk = reach.by[base as usize]
                .map(|(t, _)| t)
                .expect("base is in a trunk");
            candidates.push(Candidate {
                c_idx,
                tip,
                base,
                trunk,
                own,
            });
        }
    }
    if candidates.is_empty() {
        return;
    }

    // Content search.
    let shared = repo.clone().into_sync();
    let landed = find_landings(&shared, arena, graph, &candidates);

    let mut index: Option<HashMap<PatchKey<'_>, Vec<u32>>> = None;
    for (cand, landed) in candidates.iter().zip(landed) {
        let landed = landed.or_else(|| {
            let index = index.get_or_insert_with(|| {
                let mut index: HashMap<PatchKey<'_>, Vec<u32>> = HashMap::new();
                for (idx, r) in reach.by.iter().enumerate() {
                    if r.is_some() && arena.commits[idx].parents.len() < 2 {
                        index
                            .entry(patch_key(arena, idx as u32))
                            .or_default()
                            .push(idx as u32);
                    }
                }
                index
            });
            find_replayed(arena, &reach, index, cand)
        });
        let Some(at) = landed else { continue };
        let id = format!(
            "squash:{}:{}",
            arena.commits[at as usize].sha, arena.commits[cand.tip as usize].sha
        );
        link(
            graph,
            cand.c_idx,
            cand.trunk,
            cand.tip,
            at,
            MergeType::SquashInferred,
            id,
        );
        if merge_types[at as usize] == MergeType::None
            && arena.commits[at as usize].parents.len() < 2
        {
            merge_types[at as usize] = MergeType::SquashInferred;
        }
    }
}

/// Marks `c_idx` merged into `trunk` at `at` and records the inferred edge.
fn link(
    graph: &mut ReconstructedGraph,
    c_idx: usize,
    trunk: usize,
    tip: u32,
    at: u32,
    merge_type: MergeType,
    id: String,
) {
    // What the trunk holds beats the name-based squash guess classification may have made.
    graph.edges.retain(|e| {
        !(e.from_container == c_idx && e.is_inferred && e.merge_type == MergeType::SquashInferred)
    });
    let c = &mut graph.containers[c_idx];
    c.status = BranchStatus::Merged;
    c.direct_merge_commit_idx = Some(at);
    c.target_container = Some(trunk);
    graph.edges.push(InternalEdge {
        id,
        from_container: c_idx,
        to_container: trunk,
        source_tip_idx: tip,
        merge_commit_idx: at,
        merge_type,
        is_inferred: true,
        same_branch: false,
    });
}
