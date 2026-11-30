use crate::engine::loader::CommitArena;

pub fn default_trunk_patterns() -> Vec<String> {
    vec![
        "main".to_string(),
        "master".to_string(),
        "develop".to_string(),
        "trunk".to_string(),
        "release/*".to_string(),
        // Maintenance lines: `1.x`, `v22.x`, `6.1.x`. Projects that build them by cherry-picking
        // (Node.js) leave no merges that would tell a line from a proposal branch taken from it.
        "*.x".to_string(),
    ]
}

pub fn glob_match(pattern: &str, text: &str) -> bool {
    let p: Vec<char> = pattern.chars().collect();
    let t: Vec<char> = text.chars().collect();
    let (mut pi, mut ti) = (0usize, 0usize);
    let (mut star_pi, mut match_ti) = (None, 0usize);

    while ti < t.len() {
        if pi < p.len() && p[pi] == t[ti] {
            pi += 1;
            ti += 1;
        } else if pi < p.len() && p[pi] == '*' {
            star_pi = Some(pi);
            match_ti = ti;
            pi += 1;
        } else if let Some(sp) = star_pi {
            pi = sp + 1;
            match_ti += 1;
            ti = match_ti;
        } else {
            return false;
        }
    }

    while pi < p.len() && p[pi] == '*' {
        pi += 1;
    }
    pi == p.len()
}

fn strip_remote_prefix(name: &str) -> &str {
    name.split_once('/').map(|(_, rest)| rest).unwrap_or(name)
}

/// Returns ordered trunk candidates `(display_name, tip_idx, all_matching_refs)`.
///
/// The repository's default branch (what `origin/HEAD` points at) always comes first, whatever
/// its name: it is the line everything else is measured against, even when it is called `dev`
/// or `stable` and no pattern matches it. The configured patterns follow, in order.
pub fn select_trunks(arena: &CommitArena, patterns: &[String]) -> Vec<(String, u32, Vec<String>)> {
    let mut selected: Vec<(usize, String, u32, Vec<String>)> = Vec::new();
    let mut used_tips: std::collections::HashSet<u32> = std::collections::HashSet::new();
    let mut matched_short_names: std::collections::HashSet<String> = std::collections::HashSet::new();

    // The default branch: the local branch of that name if there is one, else the remote's.
    if let Some(default) = arena.refs.default_branches.first() {
        let remote = arena.refs.remote_branches.iter().find(|(n, _)| n == default);
        let short = strip_remote_prefix(default);
        let local = arena.refs.local_branches.iter().find(|(n, _)| n == short);
        if let Some((name, idx)) = local.or(remote) {
            let mut refs = vec![name.clone()];
            if let Some((r, r_idx)) = remote
                && r != name
                && r_idx == idx
            {
                refs.push(r.clone());
            }
            matched_short_names.insert(short.to_string());
            used_tips.insert(*idx);
            selected.push((0, name.clone(), *idx, refs));
        }
    }
    let first_prio = selected.len();

    // First pass: local branches matched by pattern priority
    for (prio, pat) in patterns.iter().enumerate() {
        let prio = prio + first_prio;
        for (name, idx) in &arena.refs.local_branches {
            if glob_match(pat, name) {
                matched_short_names.insert(name.clone());
                if !used_tips.contains(idx) {
                    used_tips.insert(*idx);
                    selected.push((prio, name.clone(), *idx, vec![name.clone()]));
                } else if let Some(existing) = selected.iter_mut().find(|s| s.2 == *idx)
                    && !existing.3.contains(name)
                {
                    existing.3.push(name.clone());
                }
            }
        }
    }

    // Second pass: remote branches if no local/remote branch already matched that short name
    for (prio, pat) in patterns.iter().enumerate() {
        let prio = prio + first_prio;
        for (name, idx) in &arena.refs.remote_branches {
            let short = strip_remote_prefix(name);
            if glob_match(pat, short) {
                if matched_short_names.contains(short) {
                    if let Some(existing) = selected.iter_mut().find(|s| s.2 == *idx)
                        && !existing.3.contains(name)
                    {
                        existing.3.push(name.clone());
                    }
                    continue;
                }
                matched_short_names.insert(short.to_string());
                if !used_tips.contains(idx) {
                    used_tips.insert(*idx);
                    selected.push((prio, name.clone(), *idx, vec![name.clone()]));
                } else if let Some(existing) = selected.iter_mut().find(|s| s.2 == *idx)
                    && !existing.3.contains(name)
                {
                    existing.3.push(name.clone());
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn glob_match_supports_multiple_wildcards() {
        assert!(glob_match("release/*", "release/v1"));
        assert!(glob_match("release/*/*", "release/2026/v1"));
        assert!(glob_match("*/main/*", "origin/main/hotfix"));
        assert!(!glob_match("release/*/*", "release/v1"));
        assert!(!glob_match("main", "main-dev"));
        assert!(glob_match("*.x", "v22.x"));
        assert!(glob_match("*.x", "6.1.x"));
        assert!(!glob_match("*.x", "v22.x-staging"));
    }
}
