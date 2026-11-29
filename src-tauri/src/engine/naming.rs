use std::sync::LazyLock;

use regex::Regex;

use crate::models::NameSource;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RecoveredBranchName {
    pub name: String,
    pub pr_number: Option<u64>,
    pub target_hint: Option<String>,
    pub source: NameSource,
    /// The merged side came from a remote (`… of <url>` or `remote-tracking branch`), i.e. the
    /// merge was made by `git pull` or a fetch-then-merge.
    pub from_remote: bool,
}

static GITHUB_PR_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^Merge pull request #(\d+) from [^/\s]+/([^\s]+)").expect("valid regex")
});

static BITBUCKET_PR_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^Merged in ([^\s]+) \(pull request #(\d+)\)").expect("valid regex")
});

static AZURE_PR_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^Merged PR (\d+): (.+)$").expect("valid regex"));

static STD_GIT_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^Merge branch '([^']+)'( of \S+)?(?: into '?([^'\s]+)'?)?").expect("valid regex")
});

static REMOTE_TRACKING_RE: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^Merge remote-tracking branch '([^']+)'(?: into '?([^'\s]+)'?)?")
        .expect("valid regex")
});

static SQUASH_PR_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\(#(\d+)\)\s*$").expect("valid regex"));

static MR_SUFFIX_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\(!(\d+)\)\s*$").expect("valid regex"));

/// Extracts a logical branch name and optional PR number from a merge commit message.
pub fn recover_branch_name(message: &str, fallback_sha: &str) -> RecoveredBranchName {
    let first_line = message.lines().next().unwrap_or("").trim();

    if let Some(caps) = GITHUB_PR_RE.captures(first_line) {
        let pr = caps.get(1).and_then(|m| m.as_str().parse::<u64>().ok());
        let branch = caps.get(2).map(|m| m.as_str()).unwrap_or("pr");
        return RecoveredBranchName {
            name: match pr {
                Some(id) => format!("{branch} (#{id})"),
                None => branch.to_string(),
            },
            pr_number: pr,
            target_hint: None,
            source: NameSource::MergeMessage,
            from_remote: false,
        };
    }

    if let Some(caps) = BITBUCKET_PR_RE.captures(first_line) {
        let branch = caps.get(1).map(|m| m.as_str()).unwrap_or("pr");
        let pr = caps.get(2).and_then(|m| m.as_str().parse::<u64>().ok());
        return RecoveredBranchName {
            name: match pr {
                Some(id) => format!("{branch} (#{id})"),
                None => branch.to_string(),
            },
            pr_number: pr,
            target_hint: None,
            source: NameSource::MergeMessage,
            from_remote: false,
        };
    }

    if let Some(caps) = AZURE_PR_RE.captures(first_line) {
        let pr = caps.get(1).and_then(|m| m.as_str().parse::<u64>().ok());
        let title = caps.get(2).map(|m| m.as_str().trim()).unwrap_or("PR");
        return RecoveredBranchName {
            name: match pr {
                Some(id) => format!("{title} (PR #{id})"),
                None => title.to_string(),
            },
            pr_number: pr,
            target_hint: None,
            source: NameSource::MergeMessage,
            from_remote: false,
        };
    }

    if let Some(caps) = STD_GIT_RE.captures(first_line) {
        let branch = caps.get(1).map(|m| m.as_str()).unwrap_or("branch");
        let target_hint = caps.get(3).map(|m| m.as_str().to_string());
        return RecoveredBranchName {
            name: branch.to_string(),
            pr_number: None,
            target_hint,
            source: NameSource::MergeMessage,
            from_remote: caps.get(2).is_some(),
        };
    }

    if let Some(caps) = REMOTE_TRACKING_RE.captures(first_line) {
        let raw = caps.get(1).map(|m| m.as_str()).unwrap_or("branch");
        let branch = raw.split_once('/').map(|(_, b)| b).unwrap_or(raw);
        let target_hint = caps.get(2).map(|m| m.as_str().to_string());
        return RecoveredBranchName {
            name: branch.to_string(),
            pr_number: None,
            target_hint,
            source: NameSource::MergeMessage,
            from_remote: true,
        };
    }

    let short: String = fallback_sha.chars().take(7).collect();
    RecoveredBranchName {
        name: format!("Merged Branch [{short}]"),
        pr_number: None,
        target_hint: None,
        source: NameSource::Fallback,
        from_remote: false,
    }
}

/// Checks if a single-parent commit looks like a squash-merged PR/MR.
///
/// Only explicit conventions count: a `(#123)` / `(!123)` suffix on the subject (GitHub,
/// GitLab), or git's own "Squashed commit of the following:" body. Returns `Some(0)` for a
/// squash without a PR number. Bullet lists alone are not a signal: hand-written commits
/// use them all the time.
pub fn detect_squash_pr(summary: &str, full_message: Option<&str>) -> Option<u64> {
    if let Some(caps) = SQUASH_PR_RE.captures(summary.trim()) {
        return caps.get(1).and_then(|m| m.as_str().parse::<u64>().ok());
    }
    if let Some(caps) = MR_SUFFIX_RE.captures(summary.trim()) {
        return caps.get(1).and_then(|m| m.as_str().parse::<u64>().ok());
    }
    if full_message.is_some_and(|msg| msg.contains("Squashed commit of the following:")) {
        return Some(0);
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recovers_standard_git_merge() {
        let res = recover_branch_name("Merge branch 'feature/checkout' into develop", "a1b2c3d");
        assert_eq!(res.name, "feature/checkout");
        assert_eq!(res.target_hint.as_deref(), Some("develop"));
        assert_eq!(res.source, NameSource::MergeMessage);
    }

    #[test]
    fn flags_merges_from_a_remote() {
        let pull = recover_branch_name(
            "Merge branch 'dev' of https://github.com/org/repo into dev",
            "a1b2c3d",
        );
        assert_eq!(pull.name, "dev");
        assert_eq!(pull.target_hint.as_deref(), Some("dev"));
        assert!(pull.from_remote);

        let tracking =
            recover_branch_name("Merge remote-tracking branch 'origin/feature' into dev", "a1b2c3d");
        assert_eq!(tracking.name, "feature");
        assert_eq!(tracking.target_hint.as_deref(), Some("dev"));
        assert!(tracking.from_remote);

        let local = recover_branch_name("Merge branch 'dev' into feature", "a1b2c3d");
        assert!(!local.from_remote);
        assert_eq!(local.target_hint.as_deref(), Some("feature"));
    }

    #[test]
    fn recovers_gitlab_mr() {
        let res = recover_branch_name("Merge branch 'feat-search' into 'main'", "a1b2c3d");
        assert_eq!(res.name, "feat-search");
        assert_eq!(res.target_hint.as_deref(), Some("main"));
    }

    #[test]
    fn recovers_github_pr() {
        let res = recover_branch_name(
            "Merge pull request #412 from org/fix/token-refresh",
            "a1b2c3d",
        );
        assert_eq!(res.name, "fix/token-refresh (#412)");
        assert_eq!(res.pr_number, Some(412));
    }

    #[test]
    fn recovers_bitbucket_pr() {
        let res = recover_branch_name(
            "Merged in feature/billing (pull request #88)",
            "a1b2c3d",
        );
        assert_eq!(res.name, "feature/billing (#88)");
        assert_eq!(res.pr_number, Some(88));
    }

    #[test]
    fn recovers_azure_pr() {
        let res = recover_branch_name("Merged PR 1042: Add SSO login", "a1b2c3d");
        assert_eq!(res.name, "Add SSO login (PR #1042)");
        assert_eq!(res.pr_number, Some(1042));
    }

    #[test]
    fn fallback_for_custom_message() {
        let res = recover_branch_name("Integrate payment changes", "a1b2c3d4e5");
        assert_eq!(res.name, "Merged Branch [a1b2c3d]");
        assert_eq!(res.source, NameSource::Fallback);
    }

    #[test]
    fn detects_squash_pr() {
        assert_eq!(detect_squash_pr("feat: add SSO (#318)", None), Some(318));
        assert_eq!(
            detect_squash_pr(
                "feat: big change",
                Some("feat: big change\n\nSquashed commit of the following:\n\ncommit abc\n")
            ),
            Some(0)
        );
        // A bullet-list body on its own is an ordinary commit
        assert_eq!(
            detect_squash_pr(
                "feat: big change",
                Some("feat: big change\n\n* commit 1\n* commit 2\n")
            ),
            None
        );
        assert_eq!(detect_squash_pr("chore: update readme", None), None);
    }
}
