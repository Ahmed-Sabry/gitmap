use std::path::Path;

use gix::object::tree::diff::ChangeDetached;

use crate::engine::loader::CommitArena;
use crate::error::GitMapError;
use crate::models::{
    ChangedFile, CommitDetails, DiffLine, DiffLineKind, FileChangeStatus, FileDiff,
};

const MAX_DIFF_LINES: usize = 2000;
const MAX_BLOB_BYTES: usize = 512 * 1024;

pub fn get_commit_details(arena: &CommitArena, commit_idx: u32) -> Result<CommitDetails, GitMapError> {
    let raw = &arena.commits[commit_idx as usize];
    let body = if let Some(full) = &raw.full_message {
        extract_body(full)
    } else {
        let repo = gix::open(Path::new(&arena.repo_path))
            .map_err(|e| GitMapError::RepositoryOpen(arena.repo_path.clone(), e.to_string()))?;
        let commit = repo
            .find_commit(raw.id)
            .map_err(|e| GitMapError::CommitNotFound(e.to_string()))?;
        let full = String::from_utf8_lossy(commit.message_raw_sloppy()).to_string();
        extract_body(&full)
    };

    let parent_shas = raw
        .parents
        .iter()
        .map(|&p| arena.commits[p as usize].sha.clone())
        .collect();
    let refs = arena
        .refs
        .commit_refs
        .get(&commit_idx)
        .cloned()
        .unwrap_or_default();
    let tags = arena
        .refs
        .commit_tags
        .get(&commit_idx)
        .cloned()
        .unwrap_or_default();

    Ok(CommitDetails {
        sha: raw.sha.clone(),
        short_sha: raw.short_sha.clone(),
        author_name: raw.author.clone(),
        author_email: raw.author_email.clone(),
        author_time: raw.author_time,
        committer_name: raw.committer_name.clone(),
        committer_time: raw.committer_time,
        summary: raw.summary.clone(),
        body,
        parent_shas,
        refs,
        tags,
        rebased_hint: (raw.author_time - raw.committer_time).abs() > 60,
    })
}

fn extract_body(full: &str) -> String {
    let mut lines = full.lines();
    let _ = lines.next(); // skip summary
    let rest: Vec<&str> = lines.collect();
    rest.join("\n").trim().to_string()
}

fn is_binary(bytes: &[u8]) -> bool {
    bytes.iter().take(8192).any(|&b| b == 0)
}

fn read_blob_bytes(repo: &gix::Repository, id: gix::ObjectId) -> Option<Vec<u8>> {
    repo.find_object(id)
        .ok()
        .map(|obj| obj.data.clone())
}

fn count_line_diff(old_bytes: &[u8], new_bytes: &[u8]) -> (usize, usize) {
    if is_binary(old_bytes)
        || is_binary(new_bytes)
        || old_bytes.len() > MAX_BLOB_BYTES
        || new_bytes.len() > MAX_BLOB_BYTES
    {
        return (0, 0);
    }
    let old_str = String::from_utf8_lossy(old_bytes);
    let new_str = String::from_utf8_lossy(new_bytes);
    let input = gix::diff::blob::intern::InternedInput::new(old_str.as_ref(), new_str.as_ref());
    let mut additions = 0usize;
    let mut deletions = 0usize;
    gix::diff::blob::diff(
        gix::diff::blob::Algorithm::Histogram,
        &input,
        |before: std::ops::Range<u32>, after: std::ops::Range<u32>| {
            deletions += before.len();
            additions += after.len();
        },
    );
    (additions, deletions)
}

pub fn get_changed_files(
    arena: &CommitArena,
    commit_idx: u32,
) -> Result<Vec<ChangedFile>, GitMapError> {
    let raw = &arena.commits[commit_idx as usize];
    let repo = gix::open(Path::new(&arena.repo_path))
        .map_err(|e| GitMapError::RepositoryOpen(arena.repo_path.clone(), e.to_string()))?;

    let new_commit = repo
        .find_commit(raw.id)
        .map_err(|e| GitMapError::CommitNotFound(e.to_string()))?;
    let new_tree = new_commit
        .tree()
        .map_err(|e| GitMapError::DiffError(e.to_string()))?;

    let old_tree = if let Some(&p_idx) = raw.parents.first() {
        let p_commit = repo
            .find_commit(arena.commits[p_idx as usize].id)
            .map_err(|e| GitMapError::DiffError(e.to_string()))?;
        Some(
            p_commit
                .tree()
                .map_err(|e| GitMapError::DiffError(e.to_string()))?,
        )
    } else {
        None
    };

    let changes = repo
        .diff_tree_to_tree(old_tree.as_ref(), Some(&new_tree), None)
        .map_err(|e| GitMapError::DiffError(e.to_string()))?;

    let mut files = Vec::new();
    for change in changes {
        match change {
            ChangeDetached::Addition {
                location,
                entry_mode,
                id,
                ..
            } => {
                if entry_mode.is_tree() {
                    continue;
                }
                let new_bytes = read_blob_bytes(&repo, id).unwrap_or_default();
                let (additions, deletions) = count_line_diff(&[], &new_bytes);
                files.push(ChangedFile {
                    path: String::from_utf8_lossy(&location).to_string(),
                    old_path: None,
                    status: FileChangeStatus::Added,
                    additions,
                    deletions,
                });
            }
            ChangeDetached::Deletion {
                location,
                entry_mode,
                id,
                ..
            } => {
                if entry_mode.is_tree() {
                    continue;
                }
                let old_bytes = read_blob_bytes(&repo, id).unwrap_or_default();
                let (additions, deletions) = count_line_diff(&old_bytes, &[]);
                files.push(ChangedFile {
                    path: String::from_utf8_lossy(&location).to_string(),
                    old_path: None,
                    status: FileChangeStatus::Deleted,
                    additions,
                    deletions,
                });
            }
            ChangeDetached::Modification {
                location,
                previous_entry_mode,
                entry_mode,
                previous_id,
                id,
                ..
            } => {
                if entry_mode.is_tree() || previous_entry_mode.is_tree() {
                    continue;
                }
                let old_bytes = read_blob_bytes(&repo, previous_id).unwrap_or_default();
                let new_bytes = read_blob_bytes(&repo, id).unwrap_or_default();
                let (additions, deletions) = count_line_diff(&old_bytes, &new_bytes);
                files.push(ChangedFile {
                    path: String::from_utf8_lossy(&location).to_string(),
                    old_path: None,
                    status: FileChangeStatus::Modified,
                    additions,
                    deletions,
                });
            }
            ChangeDetached::Rewrite {
                source_location,
                location,
                source_id,
                id,
                entry_mode,
                ..
            } => {
                if entry_mode.is_tree() {
                    continue;
                }
                let old_bytes = read_blob_bytes(&repo, source_id).unwrap_or_default();
                let new_bytes = read_blob_bytes(&repo, id).unwrap_or_default();
                let (additions, deletions) = count_line_diff(&old_bytes, &new_bytes);
                files.push(ChangedFile {
                    path: String::from_utf8_lossy(&location).to_string(),
                    old_path: Some(String::from_utf8_lossy(&source_location).to_string()),
                    status: FileChangeStatus::Renamed,
                    additions,
                    deletions,
                });
            }
        }
    }

    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(files)
}

pub fn get_file_diff(
    arena: &CommitArena,
    commit_idx: u32,
    target_path: &str,
) -> Result<FileDiff, GitMapError> {
    let raw = &arena.commits[commit_idx as usize];
    let repo = gix::open(Path::new(&arena.repo_path))
        .map_err(|e| GitMapError::RepositoryOpen(arena.repo_path.clone(), e.to_string()))?;

    let new_commit = repo
        .find_commit(raw.id)
        .map_err(|e| GitMapError::CommitNotFound(e.to_string()))?;
    let new_tree = new_commit
        .tree()
        .map_err(|e| GitMapError::DiffError(e.to_string()))?;

    let old_tree = if let Some(&p_idx) = raw.parents.first() {
        let p_commit = repo
            .find_commit(arena.commits[p_idx as usize].id)
            .map_err(|e| GitMapError::DiffError(e.to_string()))?;
        Some(
            p_commit
                .tree()
                .map_err(|e| GitMapError::DiffError(e.to_string()))?,
        )
    } else {
        None
    };

    let changes = repo
        .diff_tree_to_tree(old_tree.as_ref(), Some(&new_tree), None)
        .map_err(|e| GitMapError::DiffError(e.to_string()))?;

    let mut old_bytes = Vec::new();
    let mut new_bytes = Vec::new();
    let mut found = false;

    for change in changes {
        let (loc, is_tree) = match &change {
            ChangeDetached::Addition {
                location,
                entry_mode,
                ..
            }
            | ChangeDetached::Deletion {
                location,
                entry_mode,
                ..
            }
            | ChangeDetached::Modification {
                location,
                entry_mode,
                ..
            }
            | ChangeDetached::Rewrite {
                location,
                entry_mode,
                ..
            } => (
                String::from_utf8_lossy(location).to_string(),
                entry_mode.is_tree(),
            ),
        };
        if is_tree || loc != target_path {
            continue;
        }
        found = true;
        match change {
            ChangeDetached::Addition { id, .. } => {
                new_bytes = read_blob_bytes(&repo, id).unwrap_or_default();
            }
            ChangeDetached::Deletion { id, .. } => {
                old_bytes = read_blob_bytes(&repo, id).unwrap_or_default();
            }
            ChangeDetached::Modification {
                previous_id, id, ..
            } => {
                old_bytes = read_blob_bytes(&repo, previous_id).unwrap_or_default();
                new_bytes = read_blob_bytes(&repo, id).unwrap_or_default();
            }
            ChangeDetached::Rewrite { source_id, id, .. } => {
                old_bytes = read_blob_bytes(&repo, source_id).unwrap_or_default();
                new_bytes = read_blob_bytes(&repo, id).unwrap_or_default();
            }
        }
        break;
    }

    if !found {
        return Ok(FileDiff {
            path: target_path.to_string(),
            is_binary: false,
            truncated: false,
            lines: Vec::new(),
        });
    }

    if is_binary(&old_bytes) || is_binary(&new_bytes) {
        return Ok(FileDiff {
            path: target_path.to_string(),
            is_binary: true,
            truncated: false,
            lines: Vec::new(),
        });
    }

    if old_bytes.len() > MAX_BLOB_BYTES || new_bytes.len() > MAX_BLOB_BYTES {
        return Ok(FileDiff {
            path: target_path.to_string(),
            is_binary: false,
            truncated: true,
            lines: Vec::new(),
        });
    }

    let old_str = String::from_utf8_lossy(&old_bytes);
    let new_str = String::from_utf8_lossy(&new_bytes);
    let old_lines: Vec<&str> = old_str.lines().collect();
    let new_lines: Vec<&str> = new_str.lines().collect();

    let input = gix::diff::blob::intern::InternedInput::new(old_str.as_ref(), new_str.as_ref());
    let mut hunks: Vec<(std::ops::Range<u32>, std::ops::Range<u32>)> = Vec::new();
    gix::diff::blob::diff(
        gix::diff::blob::Algorithm::Histogram,
        &input,
        |before, after| {
            hunks.push((before, after));
        },
    );

    let mut lines: Vec<DiffLine> = Vec::new();
    let mut truncated = false;
    let context = 3usize;

    for (before, after) in hunks {
        if lines.len() >= MAX_DIFF_LINES {
            truncated = true;
            break;
        }
        let b_start = before.start as usize;
        let b_end = before.end as usize;
        let a_start = after.start as usize;
        let a_end = after.end as usize;

        let leading = (b_start - b_start.saturating_sub(context))
            .min(a_start - a_start.saturating_sub(context));
        let trailing = ((b_end + context).min(old_lines.len()) - b_end)
            .min((a_end + context).min(new_lines.len()) - a_end);

        let ctx_start_old = b_start - leading;
        let ctx_end_old = b_end + trailing;
        let ctx_start_new = a_start - leading;
        let ctx_end_new = a_end + trailing;

        lines.push(DiffLine {
            kind: DiffLineKind::HunkHeader,
            content: format!(
                "@@ -{},{} +{},{} @@",
                if ctx_end_old == ctx_start_old {
                    ctx_start_old
                } else {
                    ctx_start_old + 1
                },
                ctx_end_old - ctx_start_old,
                if ctx_end_new == ctx_start_new {
                    ctx_start_new
                } else {
                    ctx_start_new + 1
                },
                ctx_end_new - ctx_start_new
            ),
            old_line: None,
            new_line: None,
        });

        for offset in 0..leading {
            let old_i = ctx_start_old + offset;
            let new_i = ctx_start_new + offset;
            if let Some(&l) = old_lines.get(old_i) {
                lines.push(DiffLine {
                    kind: DiffLineKind::Context,
                    content: l.to_string(),
                    old_line: Some((old_i + 1) as u32),
                    new_line: Some((new_i + 1) as u32),
                });
            }
        }
        for i in b_start..b_end {
            if let Some(&l) = old_lines.get(i) {
                lines.push(DiffLine {
                    kind: DiffLineKind::Deletion,
                    content: l.to_string(),
                    old_line: Some((i + 1) as u32),
                    new_line: None,
                });
            }
        }
        for i in a_start..a_end {
            if let Some(&l) = new_lines.get(i) {
                lines.push(DiffLine {
                    kind: DiffLineKind::Addition,
                    content: l.to_string(),
                    old_line: None,
                    new_line: Some((i + 1) as u32),
                });
            }
        }
        for offset in 0..trailing {
            let old_i = b_end + offset;
            let new_i = a_end + offset;
            if let Some(&l) = old_lines.get(old_i) {
                lines.push(DiffLine {
                    kind: DiffLineKind::Context,
                    content: l.to_string(),
                    old_line: Some((old_i + 1) as u32),
                    new_line: Some((new_i + 1) as u32),
                });
            }
        }
    }

    if lines.len() > MAX_DIFF_LINES {
        lines.truncate(MAX_DIFF_LINES);
        truncated = true;
    }

    Ok(FileDiff {
        path: target_path.to_string(),
        is_binary: false,
        truncated,
        lines,
    })
}
