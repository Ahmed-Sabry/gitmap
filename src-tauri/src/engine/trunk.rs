use crate::engine::loader::CommitArena;

pub fn default_trunk_patterns() -> Vec<String> {
    vec![
        "main".to_string(),
        "master".to_string(),
        "develop".to_string(),
        "trunk".to_string(),
        "release/*".to_string(),
    ]
}

pub fn glob_match(pattern: &str, text: &str) -> bool {
    if let Some((prefix, suffix)) = pattern.split_once('*') {
        text.starts_with(prefix) && text.ends_with(suffix) && text.len() >= prefix.len() + suffix.len()
    } else {
        pattern == text
    }
}

fn strip_remote_prefix(name: &str) -> &str {
    name.split_once('/').map(|(_, rest)| rest).unwrap_or(name)
}

/// Returns ordered trunk candidates `(display_name, tip_idx, all_matching_refs)`.
pub fn select_trunks(arena: &CommitArena, patterns: &[String]) -> Vec<(String, u32, Vec<String>)> {
    let mut selected: Vec<(usize, String, u32, Vec<String>)> = Vec::new();
    let mut used_tips: std::collections::HashSet<u32> = std::collections::HashSet::new();

    // First pass: local branches matched by pattern priority
    for (prio, pat) in patterns.iter().enumerate() {
        for (name, idx) in &arena.refs.local_branches {
            if glob_match(pat, name) && !used_tips.contains(idx) {
                used_tips.insert(*idx);
                selected.push((prio, name.clone(), *idx, vec![name.clone()]));
            } else if glob_match(pat, name) {
                // Attach ref to existing trunk with same tip
                if let Some(existing) = selected.iter_mut().find(|s| s.2 == *idx) {
                    existing.3.push(name.clone());
                }
            }
        }
    }

    // Second pass: remote branches if no local branch matched that name
    for (prio, pat) in patterns.iter().enumerate() {
        for (name, idx) in &arena.refs.remote_branches {
            let short = strip_remote_prefix(name);
            if glob_match(pat, short) {
                let already_has_short = selected.iter().any(|s| s.1 == short);
                if already_has_short {
                    if let Some(existing) = selected.iter_mut().find(|s| s.2 == *idx) {
                        existing.3.push(name.clone());
                    }
                    continue;
                }
                if !used_tips.contains(idx) {
                    used_tips.insert(*idx);
                    selected.push((prio, name.clone(), *idx, vec![name.clone()]));
                }
            }
        }
    }

    // Fallback: if no trunk matched at all, use HEAD or the first local branch
    if selected.is_empty() {
        if let Some(head_idx) = arena.refs.head_commit {
            let name = arena
                .refs
                .head_branch
                .clone()
                .unwrap_or_else(|| "HEAD".to_string());
            selected.push((0, name.clone(), head_idx, vec![name]));
        } else if let Some((name, idx)) = arena.refs.local_branches.first() {
            selected.push((0, name.clone(), *idx, vec![name.clone()]));
        }
    }

    selected.sort_by(|a, b| {
        a.0.cmp(&b.0).then_with(|| {
            arena.commits[b.2 as usize]
                .committer_time
                .cmp(&arena.commits[a.2 as usize].committer_time)
        })
    });

    selected
        .into_iter()
        .map(|(_, name, idx, refs)| (name, idx, refs))
        .collect()
}
