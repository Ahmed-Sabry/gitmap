use std::collections::{HashMap, HashSet};

use crate::engine::loader::CommitArena;
use crate::engine::naming::detect_squash_pr;
use crate::engine::reconstruct::{InternalContainer, InternalEdge, ReconstructedGraph};
use crate::models::{BranchKind, BranchStatus, MergeType};

const STALE_DAYS_SECONDS: i64 = 90 * 86_400;

fn is_ancestor_container(
    candidate_ancestor: usize,
    node: usize,
    containers: &[InternalContainer],
) -> bool {
    let mut curr = containers[node].parent_container;
    let mut visited = HashSet::new();
    while let Some(p) = curr {
        if p == candidate_ancestor {
            return true;
        }
        if !visited.insert(p) {
            break;
        }
        curr = containers[p].parent_container;
    }
    false
}

/// Shortest branch-name fragment considered meaningful when matching it inside a commit
/// summary; shorter fragments ("a", "fix", "ui") would match almost any message.
const MIN_NAME_MATCH_LEN: usize = 4;

#[cfg(test)]
/// True if `name` contains the PR number as a standalone token (e.g. `pr-318`, `318-sso`, `#318`).
fn branch_name_mentions_pr(name: &str, pr: u64) -> bool {
    let pr_num = pr.to_string();
    name.split(|ch: char| !ch.is_ascii_alphanumeric())
        .any(|tok| tok == pr_num)
}

#[cfg(test)]
/// True if `needle` occurs in `haystack` delimited by non-alphanumeric characters (or the ends).
fn contains_word(haystack: &str, needle: &str) -> bool {
    if needle.is_empty() {
        return false;
    }
    haystack.match_indices(needle).any(|(pos, _)| {
        let before_ok = haystack[..pos]
            .chars()
            .next_back()
            .is_none_or(|ch| !ch.is_alphanumeric());
        let after_ok = haystack[pos + needle.len()..]
            .chars()
            .next()
            .is_none_or(|ch| !ch.is_alphanumeric());
        before_ok && after_ok
    })
}

/// The lowercased parts of a branch name a squash summary may mention: its full name, its name
/// without the leading remote/category segment, and its last path segment, each at least
/// [`MIN_NAME_MATCH_LEN`] long.
fn name_fragments(branch_name: &str) -> Vec<String> {
    let name = branch_name.to_lowercase();
    let without_prefix = name.split_once('/').map(|(_, rest)| rest);
    let last_segment = name.rsplit('/').next();
    [Some(name.as_str()), without_prefix, last_segment]
        .into_iter()
        .flatten()
        .filter(|cand| cand.len() >= MIN_NAME_MATCH_LEN)
        .map(str::to_string)
        .collect()
}

/// Every run of whole words in `text` (from the start of one word to the end of a later one,
/// keeping what lies between): the substrings [`contains_word`] can find a name fragment at.
fn word_spans(text: &str) -> Vec<&str> {
    let mut words: Vec<(usize, usize)> = Vec::new();
    let mut start: Option<usize> = None;
    for (i, ch) in text.char_indices() {
        match (ch.is_alphanumeric(), start) {
            (true, None) => start = Some(i),
            (false, Some(s)) => {
                words.push((s, i));
                start = None;
            }
            _ => {}
        }
    }
    if let Some(s) = start {
        words.push((s, text.len()));
    }
    let mut spans = Vec::new();
    for (i, &(s, _)) in words.iter().enumerate() {
        for &(_, e) in &words[i..] {
            spans.push(&text[s..e]);
        }
    }
    spans
}

/// True if a (lowercased) squash summary names the branch: its full name, its name without the
/// leading remote/category segment, or its last path segment, matched as whole words.
#[cfg(test)]
fn summary_mentions_branch(summary_lower: &str, branch_name: &str) -> bool {
    name_fragments(branch_name)
        .iter()
        .any(|cand| contains_word(summary_lower, cand))
}

pub fn classify_graph(arena: &CommitArena, graph: &mut ReconstructedGraph, now_ts: i64) -> Vec<MergeType> {
    let n = arena.commits.len();
    let mut commit_merge_types = vec![MergeType::None; n];

    // 1. Classify merge edges: SyncBackMerge vs ForwardMerge
    for edge in &mut graph.edges {
        if edge.is_inferred {
            continue;
        }
        let from_c = &graph.containers[edge.from_container];
        let to_c = &graph.containers[edge.to_container];

        let is_sync = edge.same_branch
            || is_ancestor_container(edge.from_container, edge.to_container, &graph.containers)
            || (from_c.kind == BranchKind::Trunk && to_c.kind != BranchKind::Trunk);

        if is_sync {
            edge.merge_type = MergeType::SyncBackMerge;
            if commit_merge_types[edge.merge_commit_idx as usize] == MergeType::None {
                commit_merge_types[edge.merge_commit_idx as usize] = MergeType::SyncBackMerge;
            }
        } else {
            edge.merge_type = MergeType::ForwardMerge;
            commit_merge_types[edge.merge_commit_idx as usize] = MergeType::ForwardMerge;
        }
    }

    // Recompute direct_merge_commit_idx & target_container using ONLY ForwardMerge edges,
    // so SyncBackMerge edges never mark an unmerged parent branch as merged.
    for c in &mut graph.containers {
        if c.kind != BranchKind::Trunk {
            c.direct_merge_commit_idx = None;
            c.target_container = None;
        }
    }
    for edge in &graph.edges {
        if edge.merge_type == MergeType::ForwardMerge
            && !edge.is_inferred
            && graph.containers[edge.from_container].kind != BranchKind::Trunk
            && graph.containers[edge.from_container]
                .direct_merge_commit_idx
                .is_none()
        {
            graph.containers[edge.from_container].direct_merge_commit_idx =
                Some(edge.merge_commit_idx);
            graph.containers[edge.from_container].target_container = Some(edge.to_container);
        }
    }

    // 2. Detect SquashInferred commits on Trunk / Live branches, and on Pulled lanes: those hold
    // a branch's upstream commits (e.g. PRs squash-merged on the host before a local `git pull`).
    let mut squash_candidates: Vec<(u32, usize, u64)> = Vec::new();
    for (idx, commit) in arena.commits.iter().enumerate() {
        if commit.parents.len() > 1 {
            continue;
        }
        if let Some(c_idx) = graph.commit_owner[idx] {
            let c = &graph.containers[c_idx];
            if (c.kind == BranchKind::Trunk
                || c.kind == BranchKind::Live
                || c.status == BranchStatus::Pulled)
                && let Some(pr) = detect_squash_pr(&commit.summary, commit.full_message.as_deref())
            {
                commit_merge_types[idx] = MergeType::SquashInferred;
                if pr > 0 {
                    squash_candidates.push((idx as u32, c_idx, pr));
                }
            }
        }
    }

    // 3. Optional inferred dotted link from unmerged Live branch to SquashInferred commit.
    // Oldest squash first, so a branch links to the earliest squash after its tip. Branches are
    // indexed by the PR numbers and name fragments they could be matched on, so each squash only
    // looks at the branches it can match (vscode: tens of thousands of squashes, thousands of
    // branches).
    squash_candidates.sort_by_key(|&(idx, _, _)| arena.commits[idx as usize].committer_time);
    let mut by_pr: HashMap<String, Vec<usize>> = HashMap::new();
    let mut by_fragment: HashMap<String, Vec<usize>> = HashMap::new();
    for (c_idx, c) in graph.containers.iter().enumerate() {
        if c.kind != BranchKind::Live {
            continue;
        }
        // PR numbers are matched as standalone tokens, exactly as written (`pr-318`, `318-sso`).
        let mut prs: Vec<&str> = c
            .display_name
            .split(|ch: char| !ch.is_ascii_alphanumeric())
            .filter(|tok| !tok.is_empty() && tok.bytes().all(|b| b.is_ascii_digit()))
            .collect();
        prs.sort_unstable();
        prs.dedup();
        for pr in prs {
            by_pr.entry(pr.to_string()).or_default().push(c_idx);
        }
        let mut fragments = name_fragments(&c.display_name);
        fragments.sort_unstable();
        fragments.dedup();
        for fragment in fragments {
            by_fragment.entry(fragment).or_default().push(c_idx);
        }
    }
    let mut linked: HashSet<usize> = HashSet::new();
    for (squash_idx, to_c, pr) in squash_candidates {
        let squash_commit = &arena.commits[squash_idx as usize];
        let summary_lower = squash_commit.summary.to_lowercase();
        let mut candidates: Vec<usize> = by_pr.get(&pr.to_string()).cloned().unwrap_or_default();
        for span in word_spans(&summary_lower) {
            if let Some(found) = by_fragment.get(span) {
                candidates.extend(found);
            }
        }
        // The first matching branch in lane order, as a scan over all lanes would find.
        let found = candidates.into_iter().filter(|&from_c| {
            let c = &graph.containers[from_c];
            from_c != to_c
                && c.direct_merge_commit_idx.is_none()
                && !linked.contains(&from_c)
                && arena.commits[c.tip_commit_idx as usize].committer_time
                    <= squash_commit.committer_time
        }).min();
        if let Some(from_c) = found {
            let c = &graph.containers[from_c];
            linked.insert(from_c);
            graph.edges.push(InternalEdge {
                id: format!("squash:{}:{}", squash_commit.sha, arena.commits[c.tip_commit_idx as usize].sha),
                from_container: from_c,
                to_container: to_c,
                source_tip_idx: c.tip_commit_idx,
                merge_commit_idx: squash_idx,
                merge_type: MergeType::SquashInferred,
                is_inferred: true,
                same_branch: false,
            });
        }
    }

    // 4. Update BranchStatus for Live containers (Merged vs Active vs Stale). A branch is merged
    // when its tip was: one merged earlier and worked on since has unmerged work (its earlier
    // merges are still edges, and its commits' lineage still shows them merged).
    let merged_live: HashSet<usize> = graph
        .edges
        .iter()
        .filter(|e| {
            e.merge_type == MergeType::ForwardMerge
                && e.source_tip_idx == graph.containers[e.from_container].tip_commit_idx
        })
        .map(|e| e.from_container)
        .collect();

    for (c_idx, c) in graph.containers.iter_mut().enumerate() {
        if c.kind == BranchKind::Live {
            if merged_live.contains(&c_idx) {
                c.status = BranchStatus::Merged;
            } else {
                let last_ts = arena.commits[c.tip_commit_idx as usize].committer_time;
                if now_ts - last_ts > STALE_DAYS_SECONDS {
                    c.status = BranchStatus::Stale;
                } else {
                    c.status = BranchStatus::Active;
                }
            }
        }
    }

    commit_merge_types
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn summary_match_requires_whole_meaningful_words() {
        // Short fragments never match
        assert!(!summary_mentions_branch("add a new parser", "feature/a"));
        assert!(!summary_mentions_branch("fix the ui", "fix/ui"));
        // Substrings inside other words don't match
        assert!(!summary_mentions_branch("relogin flow (#5)", "feature/login"));
        // Whole-word matches do
        assert!(summary_mentions_branch("feat: login page (#5)", "feature/login"));
        assert!(summary_mentions_branch("merge feature/login-page (#5)", "origin/feature/login-page"));
    }

    /// The indexed lookup (name fragments against the summary's word runs) finds exactly the
    /// branches the whole-word scan would.
    #[test]
    fn indexed_name_match_agrees_with_the_word_scan() {
        let summaries = [
            "feat: login page (#5)",
            "merge feature/login-page (#5)",
            "relogin flow (#5)",
            "fix the ui",
            "Fix_Login handling in auth (#12)",
            "chore(deps): bump serde to 1.0 (#99)",
            "Ünïcode naïve-branch work (#3)",
            "update readme",
        ];
        let names = [
            "feature/login", "origin/feature/login-page", "fix/ui", "fix_login", "deps",
            "renovate/serde", "naïve-branch", "readme", "feature/a", "origin/feat/auth",
        ];
        for summary in summaries {
            let lower = summary.to_lowercase();
            let spans: HashSet<&str> = word_spans(&lower).into_iter().collect();
            for name in names {
                let indexed = name_fragments(name).iter().any(|f| spans.contains(f.as_str()));
                assert_eq!(indexed, summary_mentions_branch(&lower, name), "{summary:?} / {name:?}");
            }
        }
    }

    #[test]
    fn pr_number_must_be_a_standalone_token() {
        assert!(branch_name_mentions_pr("pr-318", 318));
        assert!(branch_name_mentions_pr("feature/318-sso", 318));
        assert!(!branch_name_mentions_pr("feature/3180-sso", 318));
    }
}
