use nucleo_matcher::pattern::{CaseMatching, Normalization, Pattern};
use nucleo_matcher::{Config, Matcher, Utf32Str};

use crate::engine::loader::CommitArena;
use crate::engine::reconstruct::ReconstructedGraph;
use crate::models::{SearchHit, SearchHitKind};

pub fn search_graph(
    arena: &CommitArena,
    graph: &ReconstructedGraph,
    query: &str,
    limit: usize,
) -> Vec<SearchHit> {
    let trimmed = query.trim();
    if trimmed.is_empty() {
        return Vec::new();
    }

    let mut matcher = Matcher::new(Config::DEFAULT);
    let pattern = Pattern::parse(trimmed, CaseMatching::Ignore, Normalization::Smart);
    let mut buf = Vec::new();
    let mut hits: Vec<SearchHit> = Vec::new();

    // 1. Branches (active, trunk, ghost)
    for c in &graph.containers {
        let haystack = Utf32Str::new(&c.display_name, &mut buf);
        if let Some(score) = pattern.score(haystack, &mut matcher) {
            let pr_label = c
                .pr_number
                .map(|p| format!("PR #{p} · "))
                .unwrap_or_default();
            hits.push(SearchHit {
                kind: SearchHitKind::Branch,
                id: format!("branch:{}", c.id),
                title: c.display_name.clone(),
                subtitle: format!("{pr_label}{:?} · {} commits", c.status, c.commit_indices.len()),
                sha: Some(arena.commits[c.tip_commit_idx as usize].sha.clone()),
                branch_id: Some(c.id.clone()),
                score: score + 200, // slight boost for branches
            });
        }
    }

    // 2. Tags
    for (tag_name, idx) in &arena.refs.tags {
        let haystack = Utf32Str::new(tag_name, &mut buf);
        if let Some(score) = pattern.score(haystack, &mut matcher) {
            let commit = &arena.commits[*idx as usize];
            let branch_id = graph.commit_owner[*idx as usize].map(|c| graph.containers[c].id.clone());
            hits.push(SearchHit {
                kind: SearchHitKind::Tag,
                id: format!("tag:{tag_name}"),
                title: tag_name.clone(),
                subtitle: format!("Tag on {} · {}", commit.short_sha, commit.summary),
                sha: Some(commit.sha.clone()),
                branch_id,
                score: score + 180,
            });
        }
    }

    // 3. Commits (SHA, summary, author)
    let lower_q = trimmed.to_lowercase();
    let is_sha_prefix =
        lower_q.len() >= 4 && lower_q.bytes().all(|b| b.is_ascii_hexdigit());
    for (idx, commit) in arena.commits.iter().enumerate() {
        // Exact SHA prefix match gets top priority
        if is_sha_prefix && commit.sha.starts_with(&lower_q) {
            let branch_id = graph.commit_owner[idx].map(|c| graph.containers[c].id.clone());
            hits.push(SearchHit {
                kind: SearchHitKind::Commit,
                id: format!("commit:{}", commit.sha),
                title: commit.summary.clone(),
                subtitle: format!("{} · {}", commit.short_sha, commit.author),
                sha: Some(commit.sha.clone()),
                branch_id,
                score: 5000,
            });
            continue;
        }

        let haystack = Utf32Str::new(&commit.summary, &mut buf);
        if let Some(score) = pattern.score(haystack, &mut matcher) {
            let branch_id = graph.commit_owner[idx].map(|c| graph.containers[c].id.clone());
            hits.push(SearchHit {
                kind: SearchHitKind::Commit,
                id: format!("commit:{}", commit.sha),
                title: commit.summary.clone(),
                subtitle: format!("{} · {}", commit.short_sha, commit.author),
                sha: Some(commit.sha.clone()),
                branch_id,
                score,
            });
            continue;
        }

        let author_haystack = Utf32Str::new(&commit.author, &mut buf);
        if let Some(score) = pattern.score(author_haystack, &mut matcher) {
            let branch_id = graph.commit_owner[idx].map(|c| graph.containers[c].id.clone());
            hits.push(SearchHit {
                kind: SearchHitKind::Author,
                id: format!("author:{}:{}", commit.author, commit.short_sha),
                title: commit.summary.clone(),
                subtitle: format!("{} · by {}", commit.short_sha, commit.author),
                sha: Some(commit.sha.clone()),
                branch_id,
                score: score.saturating_sub(20),
            });
        }
    }

    hits.sort_by(|a, b| b.score.cmp(&a.score).then_with(|| a.title.cmp(&b.title)));
    hits.truncate(limit);
    hits
}
