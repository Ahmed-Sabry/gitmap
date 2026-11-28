use std::path::Path;

use crate::error::GitMapError;
use crate::models::{BranchContainer, BranchStatus, CommitNode, MergeType, RepositoryGraph};

/// Opens a local Git repository in strictly read-only mode and builds an
/// initial branch & commit graph.
///
/// Full Ghost Branch Reconstruction (first-parent trunk traversal, merge-base
/// fork detection, and back-merge classification) will be expanded here.
pub fn parse_repository(path: &str, max_commits: usize) -> Result<RepositoryGraph, GitMapError> {
    let repo_path = Path::new(path);
    let repo = gix::open(repo_path)
        .map_err(|err| GitMapError::RepositoryOpen(path.to_string(), err.to_string()))?;

    let repo_name = repo_path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("repository")
        .to_string();

    let Ok(head_commit) = repo.head_commit() else {
        return Ok(RepositoryGraph {
            repo_path: path.to_string(),
            repo_name,
            branches: Vec::new(),
            commits: Vec::new(),
        });
    };

    let head_branch_name = repo
        .head_name()
        .ok()
        .flatten()
        .map(|name| name.shorten().to_string())
        .unwrap_or_else(|| "HEAD".to_string());

    let trunk_id = format!("branch:{head_branch_name}");
    let walk = repo
        .rev_walk([head_commit.id])
        .all()
        .map_err(|err| GitMapError::GraphRead(err.to_string()))?;

    let mut commits = Vec::new();
    let mut commit_shas = Vec::new();

    for (index, info_res) in walk.take(max_commits).enumerate() {
        let info = info_res.map_err(|err| GitMapError::GraphRead(err.to_string()))?;
        let commit = info
            .object()
            .map_err(|err| GitMapError::GraphRead(err.to_string()))?;

        let sha = commit.id.to_string();
        let short_sha = sha.chars().take(7).collect();
        let author = commit
            .author()
            .map(|sig| sig.name.to_string())
            .unwrap_or_else(|_| "Unknown".to_string());
        let timestamp = commit.time().map(|t| t.seconds).unwrap_or(0);
        let summary = commit
            .message()
            .map(|msg| msg.title.to_string())
            .unwrap_or_default();
        let parent_shas: Vec<String> = commit.parent_ids().map(|id| id.to_string()).collect();

        let merge_type = if parent_shas.len() > 1 {
            MergeType::ForwardMerge
        } else {
            MergeType::None
        };

        commit_shas.push(sha.clone());
        commits.push(CommitNode {
            sha,
            short_sha,
            author,
            timestamp,
            summary,
            parent_shas,
            owning_branch_id: trunk_id.clone(),
            index_in_branch: index,
            merge_type,
        });
    }

    let tip_commit_sha = commit_shas.first().cloned().unwrap_or_default();
    let branches = if commit_shas.is_empty() {
        Vec::new()
    } else {
        vec![BranchContainer {
            id: trunk_id,
            display_name: head_branch_name,
            status: BranchStatus::Trunk,
            parent_branch_id: None,
            fork_commit_sha: None,
            tip_commit_sha,
            direct_merge_commit_sha: None,
            target_branch_id: None,
            commit_shas,
            swimlane_row: 0,
        }]
    };

    Ok(RepositoryGraph {
        repo_path: path.to_string(),
        repo_name,
        branches,
        commits,
    })
}

/// Extracts a human-readable branch name from standard Git / GitHub / GitLab
/// merge commit headlines.
pub fn recover_branch_name_from_merge_message(summary: &str) -> Option<String> {
    let trimmed = summary.trim();

    if let Some(rest) = trimmed.strip_prefix("Merge pull request #") {
        let mut parts = rest.splitn(2, " from ");
        let pr_num = parts.next()?.trim();
        let branch_part = parts.next()?.trim();
        let branch_name = branch_part
            .split_once('/')
            .map(|(_, b)| b)
            .unwrap_or(branch_part);
        return Some(format!("{branch_name} (#{pr_num})"));
    }

    if let Some(rest) = trimmed.strip_prefix("Merge branch '") {
        if let Some((branch_name, _)) = rest.split_once('\'') {
            return Some(branch_name.to_string());
        }
    }

    None
}

#[cfg(test)]
mod tests {
    use super::recover_branch_name_from_merge_message;

    #[test]
    fn recovers_standard_git_merge_branch() {
        assert_eq!(
            recover_branch_name_from_merge_message("Merge branch 'feature/checkout' into develop"),
            Some("feature/checkout".to_string())
        );
    }

    #[test]
    fn recovers_github_pr_merge_branch() {
        assert_eq!(
            recover_branch_name_from_merge_message(
                "Merge pull request #412 from org/fix/token-refresh"
            ),
            Some("fix/token-refresh (#412)".to_string())
        );
    }
}
