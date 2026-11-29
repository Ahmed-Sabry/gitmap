use std::ops::Range;
use std::path::Path;

use gix::object::tree::diff::ChangeDetached;

use crate::engine::loader::CommitArena;
use crate::error::GitMapError;
use crate::models::{
    ChangedFile, CommitDetails, DiffLine, DiffLineKind, FileChangeStatus, FileDiff,
};

const MAX_DIFF_LINES: usize = 2000;
const MAX_BLOB_BYTES: usize = 512 * 1024;
const DIFF_CONTEXT: usize = 3;

pub fn get_commit_details(arena: &CommitArena, commit_idx: u32) -> Result<CommitDetails, GitMapError> {
    let raw = &arena.commits[commit_idx as usize];
    let body = match &raw.full_message {
        Some(full) => extract_body(full.as_bytes()),
        None => {
            let repo = open_repo(arena)?;
            let commit = repo
                .find_commit(raw.id)
                .map_err(|e| GitMapError::CommitNotFound(e.to_string()))?;
            extract_body(commit.message_raw_sloppy())
        }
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
        rebased_hint: raw.rebased_hint(),
    })
}

/// Returns the message body: everything after the subject paragraph (which may span
/// several lines), matching how the summary is derived in the loader.
fn extract_body(full: &[u8]) -> String {
    gix::objs::commit::MessageRef::from_bytes(full)
        .body
        .map(|b| String::from_utf8_lossy(b).trim().to_string())
        .unwrap_or_default()
}

fn is_binary(bytes: &[u8]) -> bool {
    bytes.iter().take(8192).any(|&b| b == 0)
}

fn read_blob_bytes(repo: &gix::Repository, id: Option<gix::ObjectId>) -> Vec<u8> {
    id.and_then(|id| repo.find_object(id).ok())
        .map(|obj| obj.detach().data)
        .unwrap_or_default()
}

/// A file-level change between a commit and its first parent, with tree entries removed.
struct FileChange {
    path: String,
    old_path: Option<String>,
    status: FileChangeStatus,
    old_id: Option<gix::ObjectId>,
    new_id: Option<gix::ObjectId>,
}

fn open_repo(arena: &CommitArena) -> Result<gix::Repository, GitMapError> {
    gix::open(Path::new(&arena.repo_path))
        .map_err(|e| GitMapError::RepositoryOpen(arena.repo_path.clone(), e.to_string()))
}

/// Diffs the commit's tree against its first parent (or the empty
/// tree for a root commit). Directory entries are dropped; a tree<->file type change is
/// reported as an addition or deletion of the file side only, so a tree is never read as a blob.
fn collect_changes(
    repo: &gix::Repository,
    arena: &CommitArena,
    commit_idx: u32,
) -> Result<Vec<FileChange>, GitMapError> {
    let raw = &arena.commits[commit_idx as usize];

    let new_commit = repo
        .find_commit(raw.id)
        .map_err(|e| GitMapError::CommitNotFound(e.to_string()))?;
    let new_tree = new_commit
        .tree()
        .map_err(|e| GitMapError::DiffError(e.to_string()))?;

    let old_tree = match raw.parents.first() {
        Some(&p_idx) => Some(
            repo.find_commit(arena.commits[p_idx as usize].id)
                .map_err(|e| GitMapError::DiffError(e.to_string()))?
                .tree()
                .map_err(|e| GitMapError::DiffError(e.to_string()))?,
        ),
        None => None,
    };

    let changes = repo
        .diff_tree_to_tree(old_tree.as_ref(), Some(&new_tree), None)
        .map_err(|e| GitMapError::DiffError(e.to_string()))?;

    let lossy = |b: &[u8]| String::from_utf8_lossy(b).to_string();
    let mut files = Vec::with_capacity(changes.len());
    for change in changes {
        let file = match change {
            ChangeDetached::Addition {
                location,
                entry_mode,
                id,
                ..
            } => {
                if entry_mode.is_tree() {
                    continue;
                }
                FileChange {
                    path: lossy(&location),
                    old_path: None,
                    status: FileChangeStatus::Added,
                    old_id: None,
                    new_id: Some(id),
                }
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
                FileChange {
                    path: lossy(&location),
                    old_path: None,
                    status: FileChangeStatus::Deleted,
                    old_id: Some(id),
                    new_id: None,
                }
            }
            ChangeDetached::Modification {
                location,
                previous_entry_mode,
                entry_mode,
                previous_id,
                id,
            } => {
                let old_id = (!previous_entry_mode.is_tree()).then_some(previous_id);
                let new_id = (!entry_mode.is_tree()).then_some(id);
                let status = match (old_id, new_id) {
                    (None, None) => continue,
                    (None, Some(_)) => FileChangeStatus::Added,
                    (Some(_), None) => FileChangeStatus::Deleted,
                    (Some(_), Some(_)) => FileChangeStatus::Modified,
                };
                FileChange {
                    path: lossy(&location),
                    old_path: None,
                    status,
                    old_id,
                    new_id,
                }
            }
            ChangeDetached::Rewrite {
                source_location,
                source_entry_mode,
                source_id,
                location,
                entry_mode,
                id,
                copy,
                ..
            } => {
                if entry_mode.is_tree() || source_entry_mode.is_tree() {
                    continue;
                }
                FileChange {
                    path: lossy(&location),
                    old_path: Some(lossy(&source_location)),
                    status: if copy {
                        FileChangeStatus::Copied
                    } else {
                        FileChangeStatus::Renamed
                    },
                    old_id: Some(source_id),
                    new_id: Some(id),
                }
            }
        };
        files.push(file);
    }
    Ok(files)
}

fn too_large_or_binary(old_bytes: &[u8], new_bytes: &[u8]) -> bool {
    is_binary(old_bytes)
        || is_binary(new_bytes)
        || old_bytes.len() > MAX_BLOB_BYTES
        || new_bytes.len() > MAX_BLOB_BYTES
}

fn count_line_diff(old_bytes: &[u8], new_bytes: &[u8]) -> (usize, usize) {
    if too_large_or_binary(old_bytes, new_bytes) {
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
        |before: Range<u32>, after: Range<u32>| {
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
    let repo = open_repo(arena)?;
    let changes = collect_changes(&repo, arena, commit_idx)?;
    let mut files: Vec<ChangedFile> = changes
        .into_iter()
        .map(|c| {
            let old_bytes = read_blob_bytes(&repo, c.old_id);
            let new_bytes = read_blob_bytes(&repo, c.new_id);
            let (additions, deletions) = count_line_diff(&old_bytes, &new_bytes);
            ChangedFile {
                path: c.path,
                old_path: c.old_path,
                status: c.status,
                additions,
                deletions,
            }
        })
        .collect();
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(files)
}

fn empty_file_diff(path: &str, is_binary: bool, truncated: bool) -> FileDiff {
    FileDiff {
        path: path.to_string(),
        is_binary,
        truncated,
        lines: Vec::new(),
    }
}

/// Unified-diff hunk start: 1-based line number, or the preceding line when the range is empty.
fn hunk_start(start: usize, count: usize) -> usize {
    if count == 0 { start } else { start + 1 }
}

pub fn get_file_diff(
    arena: &CommitArena,
    commit_idx: u32,
    target_path: &str,
) -> Result<FileDiff, GitMapError> {
    let repo = open_repo(arena)?;
    let changes = collect_changes(&repo, arena, commit_idx)?;
    let Some(change) = changes.into_iter().find(|c| c.path == target_path) else {
        return Ok(empty_file_diff(target_path, false, false));
    };
    let old_bytes = read_blob_bytes(&repo, change.old_id);
    let new_bytes = read_blob_bytes(&repo, change.new_id);

    if is_binary(&old_bytes) || is_binary(&new_bytes) {
        return Ok(empty_file_diff(target_path, true, false));
    }
    if old_bytes.len() > MAX_BLOB_BYTES || new_bytes.len() > MAX_BLOB_BYTES {
        return Ok(empty_file_diff(target_path, false, true));
    }

    let old_str = String::from_utf8_lossy(&old_bytes);
    let new_str = String::from_utf8_lossy(&new_bytes);
    let old_lines: Vec<&str> = old_str.lines().collect();
    let new_lines: Vec<&str> = new_str.lines().collect();

    let input = gix::diff::blob::intern::InternedInput::new(old_str.as_ref(), new_str.as_ref());
    let mut changes: Vec<(Range<usize>, Range<usize>)> = Vec::new();
    gix::diff::blob::diff(
        gix::diff::blob::Algorithm::Histogram,
        &input,
        |before: Range<u32>, after: Range<u32>| {
            changes.push((
                before.start as usize..before.end as usize,
                after.start as usize..after.end as usize,
            ));
        },
    );

    // Group changes whose context windows touch or overlap into a single hunk, like
    // `git diff -U3`. Without this, nearby changes would emit the same lines twice and
    // show changed lines as context of the neighbouring hunk.
    let mut groups: Vec<Vec<(Range<usize>, Range<usize>)>> = Vec::new();
    for ch in changes {
        match groups.last_mut() {
            Some(group)
                if ch.0.start - group.last().expect("non-empty group").0.end
                    <= 2 * DIFF_CONTEXT =>
            {
                group.push(ch);
            }
            _ => groups.push(vec![ch]),
        }
    }

    let mut lines: Vec<DiffLine> = Vec::new();
    let mut truncated = false;
    let context_line = |old_i: usize, new_i: usize| DiffLine {
        kind: DiffLineKind::Context,
        content: old_lines.get(old_i).copied().unwrap_or_default().to_string(),
        old_line: Some((old_i + 1) as u32),
        new_line: Some((new_i + 1) as u32),
    };

    for group in groups {
        if lines.len() >= MAX_DIFF_LINES {
            truncated = true;
            break;
        }
        let (first_old, first_new) = &group[0];
        let (last_old, last_new) = group.last().expect("non-empty group");

        let leading = DIFF_CONTEXT.min(first_old.start).min(first_new.start);
        let trailing = DIFF_CONTEXT
            .min(old_lines.len().saturating_sub(last_old.end))
            .min(new_lines.len().saturating_sub(last_new.end));

        let old_start = first_old.start - leading;
        let new_start = first_new.start - leading;
        let old_count = last_old.end + trailing - old_start;
        let new_count = last_new.end + trailing - new_start;

        lines.push(DiffLine {
            kind: DiffLineKind::HunkHeader,
            content: format!(
                "@@ -{},{} +{},{} @@",
                hunk_start(old_start, old_count),
                old_count,
                hunk_start(new_start, new_count),
                new_count
            ),
            old_line: None,
            new_line: None,
        });

        for offset in 0..leading {
            lines.push(context_line(old_start + offset, new_start + offset));
        }
        for (i, (before, after)) in group.iter().enumerate() {
            for old_i in before.clone() {
                lines.push(DiffLine {
                    kind: DiffLineKind::Deletion,
                    content: old_lines.get(old_i).copied().unwrap_or_default().to_string(),
                    old_line: Some((old_i + 1) as u32),
                    new_line: None,
                });
            }
            for new_i in after.clone() {
                lines.push(DiffLine {
                    kind: DiffLineKind::Addition,
                    content: new_lines.get(new_i).copied().unwrap_or_default().to_string(),
                    old_line: None,
                    new_line: Some((new_i + 1) as u32),
                });
            }
            // Unchanged lines between this change and the next one in the same hunk
            let gap_end = group
                .get(i + 1)
                .map(|(next_before, _)| next_before.start)
                .unwrap_or(before.end + trailing);
            for offset in 0..gap_end - before.end {
                lines.push(context_line(before.end + offset, after.end + offset));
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
