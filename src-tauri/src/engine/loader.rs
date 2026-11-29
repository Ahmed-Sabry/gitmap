use std::collections::{HashMap, HashSet, VecDeque};
use std::path::Path;

use gix::ObjectId;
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

pub fn load_repository(path: &str, max_commits: Option<usize>) -> Result<CommitArena, GitMapError> {
    let repo_path = Path::new(path);
    let repo = gix::open(repo_path)
        .map_err(|err| GitMapError::RepositoryOpen(path.to_string(), err.to_string()))?;

    // Canonicalize so that "." or "../repo" still yield the directory's real name.
    let repo_name = std::fs::canonicalize(repo_path)
        .ok()
        .as_deref()
        .unwrap_or(repo_path)
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("repository")
        .to_string();

    let head_branch = repo
        .head_name()
        .ok()
        .flatten()
        .map(|name| name.shorten().to_string());

    let head_oid = repo.head_commit().ok().map(|c| c.id);

    let mut local_branch_oids: Vec<(String, ObjectId)> = Vec::new();
    let mut remote_branch_oids: Vec<(String, ObjectId)> = Vec::new();
    let mut tag_oids: Vec<(String, ObjectId)> = Vec::new();

    if let Ok(platform) = repo.references() {
        if let Ok(iter) = platform.local_branches() {
            for mut r in iter.flatten() {
                let name = r.name().shorten().to_string();
                if let Ok(id) = r.peel_to_id_in_place() {
                    local_branch_oids.push((name, id.detach()));
                }
            }
        }
        if let Ok(iter) = platform.remote_branches() {
            for mut r in iter.flatten() {
                let name = r.name().shorten().to_string();
                if name.ends_with("/HEAD") {
                    continue;
                }
                if let Ok(id) = r.peel_to_id_in_place() {
                    remote_branch_oids.push((name, id.detach()));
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
                    tag_oids.push((name, id.detach()));
                }
            }
        }
    }

    let mut tips: Vec<ObjectId> = Vec::new();
    let mut seen_tips: HashSet<ObjectId> = HashSet::new();
    if let Some(hid) = head_oid
        && seen_tips.insert(hid)
    {
        tips.push(hid);
    }
    for (_, oid) in &local_branch_oids {
        if seen_tips.insert(*oid) {
            tips.push(*oid);
        }
    }
    for (_, oid) in &remote_branch_oids {
        if seen_tips.insert(*oid) {
            tips.push(*oid);
        }
    }
    for (_, oid) in &tag_oids {
        if seen_tips.insert(*oid) {
            tips.push(*oid);
        }
    }

    if tips.is_empty() {
        return Ok(CommitArena {
            repo_path: path.to_string(),
            repo_name,
            commits: Vec::new(),
            id_to_idx: HashMap::new(),
            sha_to_idx: HashMap::new(),
            topo_order: Vec::new(),
            refs: RefInfo {
                head_branch,
                head_commit: None,
                local_branches: Vec::new(),
                remote_branches: Vec::new(),
                tags: Vec::new(),
                commit_refs: HashMap::new(),
                commit_tags: HashMap::new(),
            },
        });
    }

    // Newest-first so that `max_commits` keeps the most recent history rather than an
    // arbitrary breadth-first slice of it.
    let walk = repo
        .rev_walk(tips)
        .sorting(gix::revision::walk::Sorting::ByCommitTime(
            gix::traverse::commit::simple::CommitTimeOrder::NewestFirst,
        ))
        .all()
        .map_err(|err| GitMapError::GraphRead(err.to_string()))?;

    let limit = max_commits.unwrap_or(usize::MAX);
    let mut commits: Vec<RawCommit> = Vec::new();
    let mut raw_parents: Vec<SmallVec<[ObjectId; 2]>> = Vec::new();
    let mut id_to_idx: HashMap<ObjectId, u32> = HashMap::new();
    let mut sha_to_idx: HashMap<String, u32> = HashMap::new();

    for info_res in walk.take(limit) {
        let info = info_res.map_err(|err| GitMapError::GraphRead(err.to_string()))?;
        let commit = info
            .object()
            .map_err(|err| GitMapError::GraphRead(err.to_string()))?;

        let idx = commits.len() as u32;
        let id = commit.id;
        let sha = id.to_string();
        let short_sha: String = sha.chars().take(7).collect();

        let (author, author_email, author_time) = match commit.author() {
            Ok(sig) => (
                sig.name.to_string(),
                sig.email.to_string(),
                sig.time.seconds,
            ),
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

        // Keep full message in memory for merge commits or squash-like commits
        let has_bullets = raw_msg.lines().skip(1).any(|l| {
            let t = l.trim_start();
            t.starts_with("* ") || t.starts_with("- ")
        });
        let keep_full = is_merge
            || raw_msg.contains("Squashed commit")
            || has_bullets
            || summary.contains("(#")
            || summary.contains("(!");
        let full_message = if keep_full { Some(raw_msg) } else { None };

        id_to_idx.insert(id, idx);
        sha_to_idx.insert(sha.clone(), idx);
        raw_parents.push(parent_oids);
        commits.push(RawCommit {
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
        });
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
    let n = commits.len();
    let mut in_deg: Vec<u32> = commits.iter().map(|c| c.parents.len() as u32).collect();
    let mut queue: VecDeque<u32> = VecDeque::new();
    for (idx, &deg) in in_deg.iter().enumerate() {
        if deg == 0 {
            queue.push_back(idx as u32);
        }
    }

    let mut topo_order = Vec::with_capacity(n);
    while let Some(u) = queue.pop_front() {
        topo_order.push(u);
        let gen_u = commits[u as usize].generation;
        for c_i in 0..commits[u as usize].children.len() {
            let v = commits[u as usize].children[c_i];
            let child = &mut commits[v as usize];
            if gen_u + 1 > child.generation {
                child.generation = gen_u + 1;
            }
            in_deg[v as usize] -= 1;
            if in_deg[v as usize] == 0 {
                queue.push_back(v);
            }
        }
    }

    // Resolve ref indices
    let head_commit = head_oid.and_then(|oid| id_to_idx.get(&oid).copied());
    let mut local_branches = Vec::new();
    let mut remote_branches = Vec::new();
    let mut tags = Vec::new();
    let mut commit_refs: HashMap<u32, Vec<String>> = HashMap::new();
    let mut commit_tags: HashMap<u32, Vec<String>> = HashMap::new();

    for (name, oid) in local_branch_oids {
        if let Some(&idx) = id_to_idx.get(&oid) {
            local_branches.push((name.clone(), idx));
            commit_refs.entry(idx).or_default().push(name);
        }
    }
    for (name, oid) in remote_branch_oids {
        if let Some(&idx) = id_to_idx.get(&oid) {
            remote_branches.push((name.clone(), idx));
            commit_refs.entry(idx).or_default().push(name);
        }
    }
    for (name, oid) in tag_oids {
        if let Some(&idx) = id_to_idx.get(&oid) {
            tags.push((name.clone(), idx));
            commit_tags.entry(idx).or_default().push(name);
        }
    }

    // Sort branches deterministically (newest commit first, then name)
    local_branches.sort_by(|a, b| {
        commits[b.1 as usize]
            .committer_time
            .cmp(&commits[a.1 as usize].committer_time)
            .then_with(|| a.0.cmp(&b.0))
    });
    remote_branches.sort_by(|a, b| {
        commits[b.1 as usize]
            .committer_time
            .cmp(&commits[a.1 as usize].committer_time)
            .then_with(|| a.0.cmp(&b.0))
    });

    Ok(CommitArena {
        repo_path: path.to_string(),
        repo_name,
        commits,
        id_to_idx,
        sha_to_idx,
        topo_order,
        refs: RefInfo {
            head_branch,
            head_commit,
            local_branches,
            remote_branches,
            tags,
            commit_refs,
            commit_tags,
        },
    })
}
