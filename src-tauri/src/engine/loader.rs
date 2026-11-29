use std::collections::{HashMap, HashSet, VecDeque};
use std::path::Path;

use gix::ObjectId;
use rayon::prelude::*;
use smallvec::SmallVec;

use crate::error::GitMapError;

#[derive(Debug, Clone)]
pub struct RawCommit {
    pub id: ObjectId,
    pub sha: String,
    pub short_sha: String,
    pub parents: SmallVec<[u32; 2]>,
    pub children: SmallVec<[u32; 2]>,
    pub author: String,
    pub author_email: String,
    pub author_initials: String,
    pub author_time: i64,
    pub committer_name: String,
    pub committer_time: i64,
    pub summary: String,
    pub full_message: Option<String>,
    pub generation: u32,
}

impl RawCommit {
    /// The commit was re-applied (rebase, cherry-pick, amend) noticeably later than it was authored.
    pub fn rebased_hint(&self) -> bool {
        (self.author_time - self.committer_time).abs() > 60
    }
}

#[derive(Debug, Clone)]
pub struct RefInfo {
    pub head_branch: Option<String>,
    pub head_commit: Option<u32>,
    pub local_branches: Vec<(String, u32)>,
    pub remote_branches: Vec<(String, u32)>,
    /// Each remote's default branch (`origin/HEAD` -> `origin/main`), `origin` first.
    pub default_branches: Vec<String>,
    pub tags: Vec<(String, u32)>,
    pub commit_refs: HashMap<u32, Vec<String>>,
    pub commit_tags: HashMap<u32, Vec<String>>,
}

#[derive(Debug, Clone)]
pub struct CommitArena {
    pub repo_path: String,
    pub repo_name: String,
    pub commits: Vec<RawCommit>,
    pub id_to_idx: HashMap<ObjectId, u32>,
    pub sha_to_idx: HashMap<String, u32>,
    pub topo_order: Vec<u32>,
    pub refs: RefInfo,
    /// The refs as read at load time, used to skip reloads when nothing moved.
    pub ref_snapshot: RefSnapshot,
}

pub fn compute_initials(name: &str) -> String {
    let parts: Vec<&str> = name.split_whitespace().collect();
    match parts.as_slice() {
        [] => "?".to_string(),
        [single] => single.chars().take(2).collect::<String>().to_uppercase(),
        [first, .., last] => {
            let a = first.chars().next().unwrap_or('?');
            let b = last.chars().next().unwrap_or('?');
            format!("{a}{b}").to_uppercase()
        }
    }
}

/// Every ref the loader looks at, resolved to commit ids. Comparing two snapshots tells
/// whether a reload could change anything.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct RefSnapshot {
    pub head_branch: Option<String>,
    pub head_oid: Option<ObjectId>,
    pub local_branches: Vec<(String, ObjectId)>,
    pub remote_branches: Vec<(String, ObjectId)>,
    /// Each remote's default branch, from its `HEAD` symbolic ref (`origin/HEAD` ->
    /// `origin/main`), `origin` first.
    pub default_branches: Vec<String>,
    pub tags: Vec<(String, ObjectId)>,
}

impl RefSnapshot {
    /// Unique history tips: HEAD, then local branches, remote branches and tags.
    fn tips(&self) -> Vec<ObjectId> {
        let mut seen: HashSet<ObjectId> = HashSet::new();
        self.head_oid
            .iter()
            .chain(self.local_branches.iter().map(|(_, o)| o))
            .chain(self.remote_branches.iter().map(|(_, o)| o))
            .chain(self.tags.iter().map(|(_, o)| o))
            .copied()
            .filter(|o| seen.insert(*o))
            .collect()
    }
}

/// Reads HEAD, branches and commit-pointing tags (annotated tags peeled). Cheap: no history walk.
pub fn read_ref_snapshot(repo: &gix::Repository) -> RefSnapshot {
    let head_branch = repo
        .head_name()
        .ok()
        .flatten()
        .map(|name| name.shorten().to_string());
    let head_oid = repo.head_commit().ok().map(|c| c.id);

    let mut snapshot = RefSnapshot {
        head_branch,
        head_oid,
        ..RefSnapshot::default()
    };

    if let Ok(platform) = repo.references() {
        if let Ok(iter) = platform.local_branches() {
            for mut r in iter.flatten() {
                let name = r.name().shorten().to_string();
                if let Ok(id) = r.peel_to_id_in_place() {
                    snapshot.local_branches.push((name, id.detach()));
                }
            }
        }
        if let Ok(iter) = platform.remote_branches() {
            for mut r in iter.flatten() {
                let name = r.name().shorten().to_string();
                if name.ends_with("/HEAD") {
                    if let Some(target) = r.target().try_name() {
                        snapshot.default_branches.push(target.shorten().to_string());
                    }
                    continue;
                }
                if let Ok(id) = r.peel_to_id_in_place() {
                    snapshot.remote_branches.push((name, id.detach()));
                }
            }
        }
        if let Ok(iter) = platform.tags() {
            for mut r in iter.flatten() {
                let name = r.name().shorten().to_string();
                if let Ok(id) = r.peel_to_id_in_place()
                    && repo
                        .find_object(id)
                        .map(|o| o.kind == gix::object::Kind::Commit)
                        .unwrap_or(false)
                {
                    snapshot.tags.push((name, id.detach()));
                }
            }
        }
    }
    snapshot
        .default_branches
        .sort_by_key(|name| (!name.starts_with("origin/"), name.clone()));
    snapshot
}

/// Object cache for the history walk. Without a commit-graph file the walk decompresses every
/// commit to read its parents and time; caching them lets it reuse those reads. Sized to hold a
/// ~100k-commit history (git/git: 86k commits, 63 MB of commit data) and freed after loading.
const WALK_OBJECT_CACHE_BYTES: usize = 128 << 20;

/// Smallest batch of commits a decoding thread takes, so each worker reuses its repository
/// handle across many commits.
const DECODE_BATCH: usize = 256;

pub fn open_repo(path: &str) -> Result<gix::Repository, GitMapError> {
    gix::open(Path::new(path))
        .map_err(|err| GitMapError::RepositoryOpen(path.to_string(), err.to_string()))
}

pub fn load_repository(path: &str, max_commits: Option<usize>) -> Result<CommitArena, GitMapError> {
    load_from_repo(&open_repo(path)?, path, max_commits)
}

pub fn load_from_repo(
    repo: &gix::Repository,
    path: &str,
    max_commits: Option<usize>,
) -> Result<CommitArena, GitMapError> {
    let repo_path = Path::new(path);
    // Canonicalize so that "." or "../repo" still yield the directory's real name.
    let repo_name = std::fs::canonicalize(repo_path)
        .ok()
        .as_deref()
        .unwrap_or(repo_path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("repository")
        .to_string();

    let snapshot = read_ref_snapshot(repo);
    let tips = snapshot.tips();
    let mut commits: Vec<RawCommit> = Vec::new();
    let mut raw_parents: Vec<SmallVec<[ObjectId; 2]>> = Vec::new();

    if !tips.is_empty() {
        let mut walk_repo = repo.clone();
        walk_repo.object_cache_size(WALK_OBJECT_CACHE_BYTES);
        // Newest-first so that `max_commits` keeps the most recent history rather than an
        // arbitrary breadth-first slice of it.
        let walk = walk_repo
            .rev_walk(tips)
            .sorting(gix::revision::walk::Sorting::ByCommitTime(
                gix::traverse::commit::simple::CommitTimeOrder::NewestFirst,
            ))
            .all()
            .map_err(|err| GitMapError::GraphRead(err.to_string()))?;
        let ids = walk
            .take(max_commits.unwrap_or(usize::MAX))
            .map(|info| info.map(|info| info.id))
            .collect::<Result<Vec<ObjectId>, _>>()
            .map_err(|err| GitMapError::GraphRead(err.to_string()))?;
        drop(walk_repo);

        // Reading authors and messages is most of the remaining cost (all of it when a
        // commit-graph made the walk cheap), so decode in parallel. `gix::Repository` is not
        // `Sync`: each worker gets its own handle. Order is preserved.
        let shared = repo.clone().into_sync();
        let decoded = ids
            .par_iter()
            .with_min_len(DECODE_BATCH)
            .map_init(
                || shared.to_thread_local(),
                |repo, id| {
                    repo.find_commit(*id)
                        .map(|commit| decode_commit(&commit))
                        .map_err(|err| GitMapError::GraphRead(err.to_string()))
                },
            )
            .collect::<Result<Vec<_>, GitMapError>>()?;
        (commits, raw_parents) = decoded.into_iter().unzip();
    }

    Ok(build_arena(
        path.to_string(),
        repo_name,
        snapshot,
        commits,
        raw_parents,
    ))
}

fn decode_commit(commit: &gix::Commit<'_>) -> (RawCommit, SmallVec<[ObjectId; 2]>) {
    let id = commit.id;
    let sha = id.to_string();
    let short_sha: String = sha.chars().take(7).collect();

    let (author, author_email, author_time) = match commit.author() {
        Ok(sig) => (sig.name.to_string(), sig.email.to_string(), sig.time.seconds),
        Err(_) => ("Unknown".to_string(), String::new(), 0),
    };
    let author_initials = compute_initials(&author);

    let (committer_name, committer_time) = match commit.committer() {
        Ok(sig) => (sig.name.to_string(), sig.time.seconds),
        Err(_) => (author.clone(), author_time),
    };

    let parent_oids: SmallVec<[ObjectId; 2]> = commit.parent_ids().map(|p| p.detach()).collect();
    let is_merge = parent_oids.len() > 1;

    let raw_msg = String::from_utf8_lossy(commit.message_raw_sloppy()).to_string();
    // `summary()` folds a multi-line subject paragraph into one line, like `git log --oneline`.
    let summary = commit
        .message()
        .map(|m| m.summary().to_string())
        .unwrap_or_else(|_| raw_msg.lines().next().unwrap_or("").trim_end().to_string());

    // Keep the full message in memory only where naming / squash detection needs it
    let keep_full = is_merge || raw_msg.contains("Squashed commit of the following:");
    let full_message = if keep_full { Some(raw_msg) } else { None };

    let raw = RawCommit {
        id,
        sha,
        short_sha,
        parents: SmallVec::new(),
        children: SmallVec::new(),
        author,
        author_email,
        author_initials,
        author_time,
        committer_name,
        committer_time,
        summary,
        full_message,
        generation: 0,
    };
    (raw, parent_oids)
}

/// Builds the arena from decoded commits (newest first) and their parent ids: wires
/// parent/child indices (dropping parents outside the loaded set), computes topological
/// order and generation numbers, and resolves refs to commit indices.
pub fn build_arena(
    repo_path: String,
    repo_name: String,
    snapshot: RefSnapshot,
    mut commits: Vec<RawCommit>,
    raw_parents: Vec<SmallVec<[ObjectId; 2]>>,
) -> CommitArena {
    assert_eq!(commits.len(), raw_parents.len(), "one parent list per commit");
    let n = commits.len();
    let mut id_to_idx: HashMap<ObjectId, u32> = HashMap::with_capacity(n);
    let mut sha_to_idx: HashMap<String, u32> = HashMap::with_capacity(n);
    for (idx, c) in commits.iter().enumerate() {
        id_to_idx.insert(c.id, idx as u32);
        sha_to_idx.insert(c.sha.clone(), idx as u32);
    }

    // Wire parent/child indices
    for (idx, p_oids) in raw_parents.iter().enumerate() {
        let mut p_indices = SmallVec::<[u32; 2]>::new();
        for p_oid in p_oids {
            if let Some(&p_idx) = id_to_idx.get(p_oid) {
                p_indices.push(p_idx);
                commits[p_idx as usize].children.push(idx as u32);
            }
        }
        commits[idx].parents = p_indices;
    }

    // Topological sort (roots -> tips) & generation numbers
    let mut in_deg: Vec<u32> = commits.iter().map(|c| c.parents.len() as u32).collect();
    let mut queue: VecDeque<u32> = in_deg
        .iter()
        .enumerate()
        .filter(|&(_, &deg)| deg == 0)
        .map(|(idx, _)| idx as u32)
        .collect();
    let mut topo_order = Vec::with_capacity(n);
    while let Some(u) = queue.pop_front() {
        topo_order.push(u);
        let gen_u = commits[u as usize].generation;
        for c_i in 0..commits[u as usize].children.len() {
            let v = commits[u as usize].children[c_i];
            let child = &mut commits[v as usize];
            child.generation = child.generation.max(gen_u + 1);
            in_deg[v as usize] -= 1;
            if in_deg[v as usize] == 0 {
                queue.push_back(v);
            }
        }
    }

    // Resolve ref indices
    let resolve = |list: &[(String, ObjectId)]| -> Vec<(String, u32)> {
        list.iter()
            .filter_map(|(name, oid)| id_to_idx.get(oid).map(|&idx| (name.clone(), idx)))
            .collect()
    };
    let head_commit = snapshot.head_oid.and_then(|oid| id_to_idx.get(&oid).copied());
    let mut local_branches = resolve(&snapshot.local_branches);
    let mut remote_branches = resolve(&snapshot.remote_branches);
    let tags = resolve(&snapshot.tags);

    let mut commit_refs: HashMap<u32, Vec<String>> = HashMap::new();
    let mut commit_tags: HashMap<u32, Vec<String>> = HashMap::new();
    for (name, idx) in local_branches.iter().chain(remote_branches.iter()) {
        commit_refs.entry(*idx).or_default().push(name.clone());
    }
    for (name, idx) in &tags {
        commit_tags.entry(*idx).or_default().push(name.clone());
    }

    // Sort branches deterministically (newest commit first, then name)
    let by_recency = |a: &(String, u32), b: &(String, u32)| {
        commits[b.1 as usize]
            .committer_time
            .cmp(&commits[a.1 as usize].committer_time)
            .then_with(|| a.0.cmp(&b.0))
    };
    local_branches.sort_by(by_recency);
    remote_branches.sort_by(by_recency);

    CommitArena {
        repo_path,
        repo_name,
        refs: RefInfo {
            head_branch: snapshot.head_branch.clone(),
            head_commit,
            local_branches,
            remote_branches,
            default_branches: snapshot.default_branches.clone(),
            tags,
            commit_refs,
            commit_tags,
        },
        ref_snapshot: snapshot,
        commits,
        id_to_idx,
        sha_to_idx,
        topo_order,
    }
}
