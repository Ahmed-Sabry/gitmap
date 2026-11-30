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
//!   this compares content, never messages or authorship (an amended commit keeps both, so they
//!   can't tell a landed commit from an abandoned version of it). The branch's net change since
//!   its merge base is followed through the trunk's first-parent history after the branch's last
//!   commit: it landed at the first trunk commit whose tree holds every file the branch changed
//!   exactly as the branch left it, or whose own patch is the branch's patch (`git patch-id`
//!   style: the same files, the same removed and added lines), which also finds a squash the
//!   trunk applied on top of other changes to the same files. A rebase that changed the content
//!   while resolving conflicts is not claimed as merged, as with `git cherry`.

use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;
use std::sync::atomic::{AtomicUsize, Ordering};

use rayon::prelude::*;

use crate::engine::loader::CommitArena;
use crate::engine::reconstruct::{InternalEdge, ReconstructedGraph};
use crate::models::{BranchKind, BranchStatus, MergeType};

/// Trunk commits searched per branch for the commit its patch landed in, oldest first after
/// the branch's last commit. Work that lands usually lands within days.
const MAX_LANDING_SCAN: usize = 3000;
/// Tree objects read while searching, across all trunks and branches: the work bound. A commit's
/// diff reads its root trees and the directories on watched paths that changed: a handful on
/// synapse, more on nodejs/node's large trees.
const MAX_SWEEP_READS: usize = 120_000;
/// Trunk commits diffed per parallel batch before the budget is checked again.
const SWEEP_BATCH: usize = 2_000;
/// How long after a branch's newest authored commit its work is looked for in the trunk.
const MAX_LANDING_DELAY_SECS: i64 = 365 * 86_400;
/// Branches whose net change touches more paths than this are not searched (a vendored drop or
/// a mass reformat); they are still merged if a merge commit or containment says so.
const MAX_PATHS: usize = 2000;
/// Paths of each branch's change followed through the trunk's history; see [`sentinels`].
const SENTINELS: usize = 2;
/// Full checks of a branch's change at trunk commits where its watched paths match but the
/// rest may not (the trunk made the same edit to those files for other reasons).
const MAX_FULL_CHECKS: usize = 64;
/// Branches with more commits of their own than this are not searched for a squash: long-lived
/// lines, not pull requests.
const MAX_OWN_COMMITS: usize = 500;
/// Branches searched for a squash or rebase landing, the most recently active first.
const MAX_CANDIDATES: usize = 1000;
/// Branches changing more files than this are matched by content only, not by patch.
const MAX_PATCH_FILES: usize = 200;
/// Larger files are identified by their blobs in a patch id, like binary files.
const MAX_PATCH_BLOB_BYTES: usize = 1 << 20;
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

/// A file changed between two trees: its path and the blob before and after (`None` where it
/// is absent).
#[derive(Clone)]
struct FileChange {
    path: String,
    old: Option<gix::ObjectId>,
    new: Option<gix::ObjectId>,
}

/// Records tree changes, giving up once more than `limit` files changed.
struct LimitedRecorder {
    inner: gix::diff::tree::Recorder,
    files: usize,
    limit: usize,
}

impl gix::diff::tree::Visit for LimitedRecorder {
    fn pop_front_tracked_path_and_set_current(&mut self) {
        self.inner.pop_front_tracked_path_and_set_current();
    }
    fn push_back_tracked_path_component(&mut self, component: &gix::bstr::BStr) {
        self.inner.push_back_tracked_path_component(component);
    }
    fn push_path_component(&mut self, component: &gix::bstr::BStr) {
        self.inner.push_path_component(component);
    }
    fn pop_path_component(&mut self) {
        self.inner.pop_path_component();
    }
    fn visit(&mut self, change: gix::diff::tree::visit::Change) -> gix::diff::tree::visit::Action {
        use gix::diff::tree::visit::{Action, Change};
        let is_file = match &change {
            Change::Addition { entry_mode, .. } | Change::Deletion { entry_mode, .. } => {
                !entry_mode.is_tree()
            }
            Change::Modification {
                previous_entry_mode,
                entry_mode,
                ..
            } => !previous_entry_mode.is_tree() || !entry_mode.is_tree(),
        };
        self.files += usize::from(is_file);
        if self.files > self.limit {
            return Action::Cancel;
        }
        self.inner.visit(change)
    }
}

/// Files changed between the trees of two commits, or `None` as soon as more than `limit` files
/// changed, without reading the rest of the trees (a vendored dependency update can touch
/// thousands). Plain tree diff: no rename tracking, no attributes or filters to set up.
/// Directories are skipped: their files are listed on their own.
fn tree_changes_up_to(
    repo: &gix::Repository,
    old: gix::ObjectId,
    new: gix::ObjectId,
    limit: usize,
) -> Option<Vec<FileChange>> {
    use gix::diff::tree::recorder::Change;
    let tree = |id: gix::ObjectId| repo.find_commit(id).ok()?.tree().ok();
    let (old, new) = (tree(old)?, tree(new)?);
    let mut limited = LimitedRecorder {
        inner: gix::diff::tree::Recorder::default(),
        files: 0,
        limit,
    };
    gix::diff::tree(
        gix::objs::TreeRefIter::from_bytes(&old.data),
        gix::objs::TreeRefIter::from_bytes(&new.data),
        gix::diff::tree::State::default(),
        &repo.objects,
        &mut limited,
    )
    .ok()?;
    let recorder = limited.inner;
    let blob =
        |mode: gix::objs::tree::EntryMode, id: gix::ObjectId| (!mode.is_tree()).then_some(id);
    Some(
        recorder
            .records
            .into_iter()
            .filter_map(|change| {
                let (path, old, new) = match change {
                    Change::Addition {
                        entry_mode,
                        oid,
                        path,
                        ..
                    } => (path, None, blob(entry_mode, oid)),
                    Change::Deletion {
                        entry_mode,
                        oid,
                        path,
                        ..
                    } => (path, blob(entry_mode, oid), None),
                    Change::Modification {
                        previous_entry_mode,
                        previous_oid,
                        entry_mode,
                        oid,
                        path,
                    } => (
                        path,
                        blob(previous_entry_mode, previous_oid),
                        blob(entry_mode, oid),
                    ),
                };
                (old.is_some() || new.is_some()).then(|| FileChange {
                    path: String::from_utf8_lossy(&path).into_owned(),
                    old,
                    new,
                })
            })
            .collect(),
    )
}

/// The files a branch changed between `base` and `tip`.
fn net_change(
    repo: &gix::Repository,
    arena: &CommitArena,
    base: u32,
    tip: u32,
) -> Option<Vec<FileChange>> {
    let id = |idx: u32| arena.commits[idx as usize].id;
    tree_changes_up_to(repo, id(base), id(tip), MAX_PATHS)
}

/// A patch's identity, like `git patch-id`: the files it touches and, per file, the lines it
/// removes and adds with all whitespace dropped, without line numbers or context. Two patches
/// with the same id make the same change even if the files around them differ, so a squash
/// lands even when the trunk had changed the same files elsewhere first.
#[derive(Debug, Clone, PartialEq, Eq)]
struct PatchId {
    paths: Vec<String>,
    hash: u64,
}

fn patch_id(repo: &gix::Repository, files: &[FileChange]) -> Option<PatchId> {
    use std::hash::{Hash, Hasher};
    let mut files: Vec<&FileChange> = files.iter().collect();
    files.sort_by(|a, b| a.path.cmp(&b.path));
    let mut hasher = std::collections::hash_map::DefaultHasher::new();
    let read = |id: Option<gix::ObjectId>| -> Option<Vec<u8>> {
        match id {
            Some(id) => repo.find_object(id).ok().map(|o| o.detach().data),
            None => Some(Vec::new()),
        }
    };
    for file in &files {
        file.path.hash(&mut hasher);
        let (old, new) = (read(file.old)?, read(file.new)?);
        let binary =
            |b: &[u8]| b.len() > MAX_PATCH_BLOB_BYTES || b.iter().take(8192).any(|&c| c == 0);
        if binary(&old) || binary(&new) {
            // Like git: a binary change is identified by its blobs.
            (file.old, file.new).hash(&mut hasher);
            continue;
        }
        let (old, new) = (String::from_utf8_lossy(&old), String::from_utf8_lossy(&new));
        let input = gix::diff::blob::intern::InternedInput::new(old.as_ref(), new.as_ref());
        let stripped = |token: &gix::diff::blob::intern::Token| -> String {
            input.interner[*token]
                .chars()
                .filter(|c| !c.is_whitespace())
                .collect()
        };
        gix::diff::blob::diff(
            gix::diff::blob::Algorithm::Histogram,
            &input,
            |before: std::ops::Range<u32>, after: std::ops::Range<u32>| {
                for t in &input.before[before.start as usize..before.end as usize] {
                    ('-', stripped(t)).hash(&mut hasher);
                }
                for t in &input.after[after.start as usize..after.end as usize] {
                    ('+', stripped(t)).hash(&mut hasher);
                }
            },
        );
    }
    Some(PatchId {
        paths: files.iter().map(|f| f.path.clone()).collect(),
        hash: hasher.finish(),
    })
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
    /// What the branch changed, with the blobs before and after (for its patch id).
    files: Vec<FileChange>,
    /// The same as (path, blob the branch left), the state a landing must hold.
    change: FileStates,
    /// The paths of `change` the sweep watches (see [`sentinels`]).
    sentinels: Vec<usize>,
    /// The branch's patch, computed when a trunk commit touching the same files turns up, to
    /// recognise a squash the trunk applied on top of other changes to those files.
    patch: OnceLock<Option<PatchId>>,
    /// The branch's files as a path tree, for [`changes_within`].
    trie: OnceLock<PathTrie>,
    /// The trunk searched, and the stretch of its spine (positions in `commit_indices`).
    trunk: usize,
    start: usize,
    end: usize,
}

/// The files of a branch's change the sweep watches: files the branch added first (nothing
/// else touches them, like a changelog entry named after the pull request), then the deepest
/// ones it leaves content in, whose directories change least often, so following them along the
/// trunk opens few trees. Only where all of them match is the whole change checked.
fn sentinels(files: &[FileChange]) -> Vec<usize> {
    let mut order: Vec<usize> = (0..files.len()).collect();
    order.sort_by_key(|&i| {
        let f = &files[i];
        (
            std::cmp::Reverse(f.old.is_none() && f.new.is_some()),
            std::cmp::Reverse(f.new.is_some()),
            std::cmp::Reverse(f.path.matches('/').count()),
            f.path.clone(),
        )
    });
    order.truncate(SENTINELS);
    order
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
    // Generations strictly increase along a spine; commit times don't have to (rebased or
    // clock-skewed commits), so they are scanned, not bisected.
    let after_base = spine.partition_point(|&c| arena.commits[c as usize].generation <= base_gen);
    let time = |pos: usize| arena.commits[spine[pos] as usize].committer_time;
    let start = (after_base..spine.len()).find(|&pos| time(pos) >= written)?;
    let too_late = written.saturating_add(MAX_LANDING_DELAY_SECS);
    let limit = (start + MAX_LANDING_SCAN).min(spine.len());
    let end = (start..limit)
        .find(|&pos| time(pos) > too_late)
        .unwrap_or(limit);
    (start < end).then_some((start, end))
}

/// The paths some branch is looking for, as a tree of path components, so a diff only has to
/// open the directories that hold one.
#[derive(Default)]
struct PathTrie {
    /// A file at exactly this path is wanted.
    file: bool,
    children: HashMap<Vec<u8>, PathTrie>,
}

impl PathTrie {
    fn build<'a>(paths: impl IntoIterator<Item = &'a str>) -> Self {
        let mut root = PathTrie::default();
        for path in paths {
            let mut node = &mut root;
            for part in path.split('/') {
                node = node.children.entry(part.as_bytes().to_vec()).or_default();
            }
            node.file = true;
        }
        root
    }
}

/// The entries of a tree that `trie` wants, by name: (is a directory, object id). Entries
/// nobody wants are skipped without being copied.
fn wanted_entries<'t>(
    repo: &gix::Repository,
    id: Option<gix::ObjectId>,
    trie: &'t PathTrie,
) -> HashMap<&'t [u8], (bool, gix::ObjectId)> {
    let mut out = HashMap::new();
    let Some(obj) = id.and_then(|id| repo.find_object(id).ok()) else {
        return out;
    };
    for entry in gix::objs::TreeRefIter::from_bytes(&obj.data).filter_map(Result::ok) {
        let name: &[u8] = entry.filename.as_ref();
        if let Some((key, _)) = trie.children.get_key_value(name) {
            out.insert(key.as_slice(), (entry.mode.is_tree(), entry.oid.to_owned()));
        }
    }
    out
}

/// The wanted files that differ between two trees, with their new blobs. Only directories that
/// hold a wanted path and whose ids differ are opened, so changes elsewhere in a large tree
/// (vendored dependencies, generated code) cost nothing.
fn wanted_changes(
    repo: &gix::Repository,
    old: Option<gix::ObjectId>,
    new: Option<gix::ObjectId>,
    trie: &PathTrie,
    prefix: &mut Vec<u8>,
    out: &mut FileStates,
    reads: &AtomicUsize,
) {
    if old == new {
        return;
    }
    reads.fetch_add(
        usize::from(old.is_some()) + usize::from(new.is_some()),
        Ordering::Relaxed,
    );
    let (old_entries, new_entries) = (
        wanted_entries(repo, old, trie),
        wanted_entries(repo, new, trie),
    );
    type Entry<'a> = Option<&'a (bool, gix::ObjectId)>;
    let blob = |e: Entry| e.filter(|(dir, _)| !dir).map(|(_, id)| *id);
    let dir = |e: Entry| e.filter(|(dir, _)| *dir).map(|(_, id)| *id);
    // Only names present on either side can have changed.
    let mut names: Vec<&[u8]> = old_entries
        .keys()
        .chain(new_entries.keys())
        .copied()
        .collect();
    names.sort_unstable();
    names.dedup();
    for name in names {
        let (o, n) = (old_entries.get(name), new_entries.get(name));
        if o == n {
            continue;
        }
        let child = &trie.children[name];
        let len = prefix.len();
        if !prefix.is_empty() {
            prefix.push(b'/');
        }
        prefix.extend_from_slice(name);
        if child.file && blob(o) != blob(n) {
            out.push((String::from_utf8_lossy(prefix).into_owned(), blob(n)));
        }
        if !child.children.is_empty() {
            wanted_changes(repo, dir(o), dir(n), child, prefix, out, reads);
        }
        prefix.truncate(len);
    }
}

/// The files changed between two commits, sorted, if every change lies on a path of `trie`;
/// `None` at the first change anywhere else. Only trees on the trie's paths that differ are
/// read, so ruling out an unrelated commit costs a few tree reads, however large the tree.
fn changes_within(
    repo: &gix::Repository,
    old: gix::ObjectId,
    new: gix::ObjectId,
    trie: &PathTrie,
) -> Option<Vec<FileChange>> {
    fn walk(
        repo: &gix::Repository,
        old: Option<gix::ObjectId>,
        new: Option<gix::ObjectId>,
        trie: &PathTrie,
        prefix: &mut Vec<u8>,
        out: &mut Vec<FileChange>,
    ) -> Option<()> {
        if old == new {
            return Some(());
        }
        let entries = |id: Option<gix::ObjectId>| -> Option<Vec<(Vec<u8>, bool, gix::ObjectId)>> {
            let Some(id) = id else {
                return Some(Vec::new());
            };
            let obj = repo.find_object(id).ok()?;
            Some(
                gix::objs::TreeRefIter::from_bytes(&obj.data)
                    .filter_map(Result::ok)
                    .map(|e| (e.filename.to_vec(), e.mode.is_tree(), e.oid.to_owned()))
                    .collect(),
            )
        };
        let (o, n) = (entries(old)?, entries(new)?);
        let mut names: Vec<&[u8]> = o
            .iter()
            .chain(n.iter())
            .map(|(name, ..)| name.as_slice())
            .collect();
        names.sort_unstable();
        names.dedup();
        let find = |list: &[(Vec<u8>, bool, gix::ObjectId)], name: &[u8]| {
            list.iter()
                .find(|(n, ..)| n.as_slice() == name)
                .map(|(_, dir, id)| (*dir, *id))
        };
        for name in names {
            let (a, b) = (find(&o, name), find(&n, name));
            if a == b {
                continue;
            }
            // A change outside the wanted paths: not a commit of exactly these files.
            let child = trie.children.get(name)?;
            let len = prefix.len();
            if !prefix.is_empty() {
                prefix.push(b'/');
            }
            prefix.extend_from_slice(name);
            let blob =
                |e: Option<(bool, gix::ObjectId)>| e.filter(|(dir, _)| !dir).map(|(_, id)| id);
            let dir =
                |e: Option<(bool, gix::ObjectId)>| e.filter(|(dir, _)| *dir).map(|(_, id)| id);
            if blob(a) != blob(b) {
                if !child.file {
                    return None;
                }
                out.push(FileChange {
                    path: String::from_utf8_lossy(prefix).into_owned(),
                    old: blob(a),
                    new: blob(b),
                });
            }
            if dir(a) != dir(b) {
                if child.children.is_empty() {
                    return None;
                }
                walk(repo, dir(a), dir(b), child, prefix, out)?;
            }
            prefix.truncate(len);
        }
        Some(())
    }
    let tree = |id: gix::ObjectId| {
        repo.find_commit(id)
            .ok()?
            .tree_id()
            .ok()
            .map(|t| t.detach())
    };
    let mut out = Vec::new();
    walk(repo, tree(old), tree(new), trie, &mut Vec::new(), &mut out)?;
    out.sort_by(|a, b| a.path.cmp(&b.path));
    Some(out)
}

/// The wanted files changed between two commits, with their new blobs.
fn changed_paths(
    repo: &gix::Repository,
    old: gix::ObjectId,
    new: gix::ObjectId,
    trie: &PathTrie,
    reads: &AtomicUsize,
) -> FileStates {
    let tree = |id: gix::ObjectId| {
        repo.find_commit(id)
            .ok()
            .and_then(|c| c.tree_id().ok())
            .map(|t| t.detach())
    };
    let mut out = Vec::new();
    reads.fetch_add(2, Ordering::Relaxed);
    wanted_changes(
        repo,
        tree(old),
        tree(new),
        trie,
        &mut Vec::new(),
        &mut out,
        reads,
    );
    out
}

/// For each candidate, the first commit on its trunk's spine whose tree holds the branch's
/// whole net change, or whose patch is the branch's patch.
///
/// Rather than reading every path of every branch at every trunk commit, each trunk's spine is
/// swept once: a branch's watched paths are read at the start of its window, and from there on
/// only the watched paths each trunk commit changes (one pruned tree diff per commit, shared by
/// all branches and run in parallel) move its count of matching paths. Where all of them match,
/// the whole change is checked; where a commit touches exactly the branch's files, patches are
/// compared. The work is bounded by the trees read, most recent branches first.
fn find_landings(
    shared: &gix::ThreadSafeRepository,
    arena: &CommitArena,
    graph: &ReconstructedGraph,
    cands: &[Candidate],
) -> Vec<Option<(u32, usize)>> {
    let changes: Vec<Option<Vec<FileChange>>> = par_map_with_repo(shared, cands, |repo, cand| {
        net_change(repo, arena, cand.base, cand.tip)
            .filter(|change| !change.is_empty() && change.len() <= MAX_PATHS)
            .map(|mut files| {
                files.sort_by(|a, b| a.path.cmp(&b.path));
                files
            })
    });

    let mut landed: Vec<Option<(u32, usize)>> = vec![None; cands.len()];
    let mut by_trunk: HashMap<usize, Vec<Search>> = HashMap::new();
    // Work lands on the trunk its merge base is on, or on the default trunk: a hotfix taken from
    // a release line is often squashed into the development branch.
    let primary = graph
        .containers
        .iter()
        .position(|c| c.kind == BranchKind::Trunk);
    for (i, (cand, files)) in cands.iter().zip(changes).enumerate() {
        let Some(files) = files else { continue };
        let mut trunks = vec![cand.trunk];
        trunks.extend(primary.filter(|&p| p != cand.trunk));
        let change: FileStates = files.iter().map(|f| (f.path.clone(), f.new)).collect();
        for trunk in trunks {
            let spine = &graph.containers[trunk].commit_indices;
            if let Some((start, end)) = search_window(arena, spine, cand) {
                by_trunk.entry(trunk).or_default().push(Search {
                    cand: i,
                    sentinels: sentinels(&files),
                    change: change.clone(),
                    files: files.clone(),
                    patch: OnceLock::new(),
                    trie: OnceLock::new(),
                    trunk,
                    start,
                    end,
                });
            }
        }
    }

    // One budget for all trunks, the default trunk first, then the trunks most branches look in.
    let reads = AtomicUsize::new(0);
    let mut by_trunk: Vec<(usize, Vec<Search>)> = by_trunk.into_iter().collect();
    by_trunk.sort_by_key(|(trunk, searches)| {
        (
            Some(*trunk) != primary,
            std::cmp::Reverse(searches.len()),
            *trunk,
        )
    });
    for (trunk, mut searches) in by_trunk {
        if reads.load(Ordering::Relaxed) >= MAX_SWEEP_READS {
            break;
        }
        let spine = &graph.containers[trunk].commit_indices;
        let id = |pos: usize| arena.commits[spine[pos] as usize].id;
        let trie = PathTrie::build(
            searches
                .iter()
                .flat_map(|s| s.sentinels.iter().map(|&pi| s.change[pi].0.as_str())),
        );

        // Diff the trunk commits the windows cover, the most recent branches first, in batches,
        // until the trees read reach the budget; older branches beyond it are left as they are.
        searches.sort_by_key(|s| std::cmp::Reverse(s.start));
        let mut covered = vec![false; spine.len()];
        let mut diffs: HashMap<usize, FileStates> = HashMap::new();
        let mut kept = 0usize;
        while kept < searches.len() && reads.load(Ordering::Relaxed) < MAX_SWEEP_READS {
            let mut batch: Vec<usize> = Vec::new();
            while kept < searches.len() && batch.len() < SWEEP_BATCH {
                let search = &searches[kept];
                for (pos, seen) in covered
                    .iter_mut()
                    .enumerate()
                    .take(search.end)
                    .skip(search.start + 1)
                {
                    if !std::mem::replace(seen, true) {
                        batch.push(pos);
                    }
                }
                kept += 1;
            }
            diffs.extend(par_map_with_repo(shared, &batch, |repo, &pos| {
                (
                    pos,
                    changed_paths(repo, id(pos - 1), id(pos), &trie, &reads),
                )
            }));
        }
        searches.truncate(kept);
        searches.sort_by_key(|s| s.start);

        // Who watches each path: (search, index into its sentinels).
        let mut wanted: HashMap<&str, Vec<(usize, usize)>> = HashMap::new();
        for (si, search) in searches.iter().enumerate() {
            for (k, &pi) in search.sentinels.iter().enumerate() {
                wanted
                    .entry(search.change[pi].0.as_str())
                    .or_default()
                    .push((si, k));
            }
        }

        // Each branch's watched paths at the start of its window.
        let initial: Vec<Vec<bool>> = par_map_with_repo(shared, &searches, |repo, search| {
            let tree = repo
                .find_commit(id(search.start))
                .ok()
                .and_then(|c| c.tree().ok());
            search
                .sentinels
                .iter()
                .map(|&pi| {
                    let (path, blob) = &search.change[pi];
                    tree.as_ref().is_some_and(|t| tree_has(t, path, *blob))
                })
                .collect()
        });

        sweep(
            shared,
            arena,
            spine,
            &searches,
            &wanted,
            &diffs,
            initial,
            &mut landed,
        );
    }
    landed
}

/// Keeps the earliest landing when a branch is found on more than one trunk.
fn record_landing(arena: &CommitArena, slot: &mut Option<(u32, usize)>, commit: u32, trunk: usize) {
    let generation = |c: u32| arena.commits[c as usize].generation;
    if slot.is_none_or(|(c, _)| generation(commit) < generation(c)) {
        *slot = Some((commit, trunk));
    }
}

/// Walks one trunk's spine through every kept branch's window; see [`find_landings`].
#[allow(clippy::too_many_arguments)]
fn sweep(
    shared: &gix::ThreadSafeRepository,
    arena: &CommitArena,
    spine: &[u32],
    searches: &[Search],
    wanted: &HashMap<&str, Vec<(usize, usize)>>,
    diffs: &HashMap<usize, FileStates>,
    initial: Vec<Vec<bool>>,
    landed: &mut [Option<(u32, usize)>],
) {
    let id = |pos: usize| arena.commits[spine[pos] as usize].id;
    let mut matched = initial;
    let mut missing: Vec<usize> = matched
        .iter()
        .map(|m| m.iter().filter(|&&ok| !ok).count())
        .collect();
    let mut active: Vec<bool> = vec![false; searches.len()];
    let mut checks: Vec<usize> = vec![0; searches.len()];
    // Watched files each branch saw change at this commit.
    let mut touched: Vec<usize> = vec![0; searches.len()];
    // Each trunk commit's own files and patch, read only where a branch may have landed.
    let mut commit_patch: HashMap<usize, Option<PatchId>> = HashMap::new();
    let mut repo = shared.to_thread_local();
    repo.object_cache_size_if_unset(TREE_CACHE_BYTES);
    let mut next = 0usize;
    let mut running: Vec<usize> = Vec::new();
    let first = searches.first().map_or(0, |s| s.start);
    let last = searches.iter().map(|s| s.end).max().unwrap_or(0);
    for (pos, &commit) in spine.iter().enumerate().take(last).skip(first) {
        if let Some(diff) = diffs.get(&pos) {
            for (path, blob) in diff {
                for &(si, k) in wanted.get(path.as_str()).into_iter().flatten() {
                    if !active[si] {
                        continue;
                    }
                    touched[si] += 1;
                    let search = &searches[si];
                    let ok = search.change[search.sentinels[k]].1 == *blob;
                    if ok != matched[si][k] {
                        matched[si][k] = ok;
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
            running.push(next);
            next += 1;
        }
        // Only branches whose window is open are visited.
        let mut i = 0;
        while i < running.len() {
            let si = running[i];
            if !active[si] {
                running.swap_remove(i);
                continue;
            }
            i += 1;
            let search = &searches[si];
            // The watched paths match: check the whole change at this commit. A landing changes the
            // watched files then, so the check runs where they changed or a window starts.
            let touched_now = touched[si] > 0 || search.start == pos;
            if missing[si] == 0 && touched_now && checks[si] < MAX_FULL_CHECKS {
                checks[si] += 1;
                let tree = repo.find_commit(id(pos)).ok().and_then(|c| c.tree().ok());
                let all = tree.as_ref().is_some_and(|t| {
                    search
                        .change
                        .iter()
                        .all(|(path, blob)| tree_has(t, path, *blob))
                });
                if all {
                    record_landing(arena, &mut landed[search.cand], commit, search.trunk);
                    active[si] = false;
                    continue;
                }
            }
            // A trunk commit touching all of the branch's watched files, and exactly the branch's
            // files, may carry its patch on top of other changes to them: compare patches.
            let all_touched = std::mem::take(&mut touched[si]) == search.sentinels.len();
            if all_touched && search.files.len() <= MAX_PATCH_FILES && pos > 0 {
                // Walk the commit's trees along the branch's paths only, giving up at the first
                // change anywhere else.
                let trie = search
                    .trie
                    .get_or_init(|| PathTrie::build(search.files.iter().map(|f| f.path.as_str())));
                let files = changes_within(&repo, id(pos - 1), id(pos), trie);
                let same_files = files.as_ref().is_some_and(|files| {
                    files.len() == search.files.len()
                        && files
                            .iter()
                            .zip(&search.files)
                            .all(|(a, b)| a.path == b.path)
                });
                if same_files {
                    let theirs = commit_patch
                        .entry(pos)
                        .or_insert_with(|| files.as_ref().and_then(|f| patch_id(&repo, f)));
                    let ours = search.patch.get_or_init(|| patch_id(&repo, &search.files));
                    if ours.is_some() && ours == theirs {
                        record_landing(arena, &mut landed[search.cand], commit, search.trunk);
                        active[si] = false;
                        continue;
                    }
                }
            }
            if pos + 1 >= search.end {
                active[si] = false;
            }
        }
    }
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
    // The content search, for the most recently active branches: a long-lived line (a release or
    // backport branch) is not a pull request waiting to be squashed, and on repositories with
    // thousands of old branches (vscode) the newest are the ones still in question.
    candidates.retain(|c| !c.own.is_empty() && c.own.len() <= MAX_OWN_COMMITS);
    candidates.sort_by_key(|c| std::cmp::Reverse(arena.commits[c.tip as usize].committer_time));
    candidates.truncate(MAX_CANDIDATES);
    if candidates.is_empty() {
        return;
    }

    // Content search.
    let shared = repo.clone().into_sync();
    let landed = find_landings(&shared, arena, graph, &candidates);

    for (cand, landed) in candidates.iter().zip(landed) {
        let Some((at, trunk)) = landed else { continue };
        let id = format!(
            "squash:{}:{}",
            arena.commits[at as usize].sha, arena.commits[cand.tip as usize].sha
        );
        link(
            graph,
            cand.c_idx,
            trunk,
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
