//! Snapshot tests for repository shapes that are easy to get wrong: octopus and criss-cross
//! merges, a "foxtrot" merge that swaps the trunk's first parent, work on a detached HEAD, and
//! shallow, bare and worktree checkouts.
//!
//! Each test builds a deterministic fixture and snapshots a readable summary of what GitMap
//! reconstructs (lanes, edges, merge types, lineage), keyed by commit subject rather than SHA so
//! that a diff in review shows what changed. Update with `INSTA_UPDATE=always cargo test` (or
//! `cargo insta review`) and read the new snapshot before committing it.

mod common;

use std::collections::HashMap;
use std::fmt::Write as _;
use std::path::Path;
use std::process::Command;

use common::FixtureRepo;
use gitmap_lib::engine::RepoEngine;
use gitmap_lib::models::TimeWindow;
use tempfile::TempDir;

/// Opens `path` with staleness measured against `now` so snapshots don't depend on the clock.
fn open(path: &str, now: i64) -> RepoEngine {
    RepoEngine::open_at("snapshot".into(), path, None, None, Some(now)).expect("open repository")
}

/// Commits, lanes, edges and merges of the full history, plus the lineage of `lineage_of`
/// (commit subjects), as stable text.
fn summarize(engine: &RepoEngine, lineage_of: &[&str]) -> String {
    let payload = engine.build_graph_payload(&TimeWindow::All);
    let subject_of: HashMap<&str, &str> = payload
        .commits
        .iter()
        .map(|c| (c.sha.as_str(), c.summary.as_str()))
        .collect();
    let subject = |sha: &str| {
        subject_of
            .get(sha)
            .map(|s| format!("{s:?}"))
            .unwrap_or_else(|| "<outside history>".to_string())
    };
    let lane_name: HashMap<&str, &str> = payload
        .branches
        .iter()
        .map(|b| (b.id.as_str(), b.display_name.as_str()))
        .collect();

    let mut out = String::new();
    writeln!(
        out,
        "{} commits, {} lanes",
        payload.total_commits,
        payload.branches.len()
    )
    .unwrap();

    writeln!(out, "\nlanes:").unwrap();
    for b in &payload.branches {
        let refs = if b.refs.is_empty() {
            String::new()
        } else {
            format!(" refs={:?}", b.refs)
        };
        writeln!(
            out,
            "  {} [{:?}/{:?}, named by {:?}]{refs}",
            b.display_name, b.kind, b.status, b.name_source
        )
        .unwrap();
        let subjects: Vec<String> = b
            .commits
            .iter()
            .map(|&c| format!("{:?}", payload.commits[c as usize].summary))
            .collect();
        writeln!(out, "    commits: {}", subjects.join(", ")).unwrap();
        if let Some(parent) = &b.parent_branch_id {
            let fork = b
                .fork_commit_sha
                .as_deref()
                .map(subject)
                .unwrap_or_default();
            writeln!(
                out,
                "    forks from: {} at {fork}",
                lane_name[parent.as_str()]
            )
            .unwrap();
        }
        if let (Some(target), Some(merge)) = (&b.target_branch_id, &b.direct_merge_commit_sha) {
            writeln!(
                out,
                "    merged into: {} via {}",
                lane_name[target.as_str()],
                subject(merge)
            )
            .unwrap();
        }
    }

    writeln!(out, "\nedges:").unwrap();
    for e in &payload.edges {
        writeln!(
            out,
            "  {} -> {} {:?}{} via {}",
            payload.branches[e.from_branch as usize].display_name,
            payload.branches[e.to_branch as usize].display_name,
            e.merge_type,
            if e.is_inferred { " (inferred)" } else { "" },
            subject(payload.edge_merge_sha(e)),
        )
        .unwrap();
    }

    writeln!(out, "\nmerge commits:").unwrap();
    for c in payload.commits.iter().filter(|c| c.is_merge) {
        let parents: Vec<String> = c
            .parents
            .iter()
            .map(|&p| format!("{:?}", payload.commits[p as usize].summary))
            .collect();
        writeln!(
            out,
            "  {:?} {:?} parents: {}",
            c.summary,
            c.merge_type,
            parents.join(", ")
        )
        .unwrap();
    }

    for wanted in lineage_of {
        let commit = payload
            .commits
            .iter()
            .find(|c| c.summary == *wanted)
            .unwrap_or_else(|| panic!("no commit with subject {wanted:?}"));
        let l = engine.get_lineage(&commit.sha).expect("lineage");
        writeln!(out, "\nlineage of {wanted:?}:").unwrap();
        match &l.taken_from {
            Some(o) => writeln!(
                out,
                "  taken from: {} at {:?}",
                o.branch_name, o.base_commit_summary
            ),
            None => writeln!(out, "  taken from: -"),
        }
        .unwrap();
        writeln!(
            out,
            "  created in: {} ({:?}/{:?}, commit {} of {})",
            l.created_in.branch_name,
            l.created_in.kind,
            l.created_in.status,
            l.created_in.commit_index,
            l.created_in.total_commits_in_branch
        )
        .unwrap();
        match &l.merged_into.direct_target {
            Some(t) => writeln!(
                out,
                "  merged into: {} via {}",
                t.branch_name,
                subject(&t.merge_commit_sha)
            ),
            None => writeln!(
                out,
                "  merged into: - (is_merged: {})",
                l.merged_into.is_merged
            ),
        }
        .unwrap();
        for r in &l.merged_into.downstream_reach {
            writeln!(
                out,
                "  also reached: {} via {}",
                r.branch_name,
                subject(&r.via_merge_sha)
            )
            .unwrap();
        }
        if !l.merged_into.containing_tags.is_empty() {
            writeln!(out, "  tags: {:?}", l.merged_into.containing_tags).unwrap();
        }
    }
    out
}

/// Runs git in `dir` with a fixed date, for commits made outside `FixtureRepo` (e.g. in a
/// worktree).
fn git_at(dir: &Path, ts: i64, args: &[&str]) {
    let date = format!("{ts} +0000");
    let output = Command::new("git")
        .current_dir(dir)
        .env("GIT_AUTHOR_DATE", &date)
        .env("GIT_COMMITTER_DATE", &date)
        .args(args)
        .output()
        .expect("run git");
    assert!(
        output.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&output.stderr)
    );
}

/// main with one merged-and-deleted feature branch and a tag, used as the source for the
/// shallow, bare and worktree scenarios.
fn small_history() -> FixtureRepo {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.commit_file("a.txt", "2\n", "main work");
    repo.branch("feature/login");
    repo.commit_file("login.txt", "1\n", "login form");
    repo.commit_file("login.txt", "2\n", "login validation");
    repo.checkout("main");
    repo.merge_no_ff("feature/login", "Merge branch 'feature/login' into main");
    repo.delete_branch("feature/login");
    repo.tag("v1.0");
    repo.commit_file("a.txt", "3\n", "after release");
    repo
}

#[test]
fn octopus_merge() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    for name in ["topic/a", "topic/b", "topic/c"] {
        repo.checkout("main");
        repo.branch(name);
        let file = format!("{}.txt", name.replace('/', "-"));
        repo.commit_file(&file, "1\n", &format!("{name} work"));
    }
    repo.checkout("main");
    repo.merge_many(
        &["topic/a", "topic/b", "topic/c"],
        "Merge branches 'topic/a', 'topic/b' and 'topic/c'",
    );
    for name in ["topic/a", "topic/b", "topic/c"] {
        repo.delete_branch(name);
    }

    let engine = open(&repo.path_str(), repo.tick());
    insta::assert_snapshot!(summarize(&engine, &["topic/c work"]));
}

#[test]
fn criss_cross_merge() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.branch("left");
    let left1 = repo.commit_file("l.txt", "1\n", "left work");
    repo.checkout("main");
    repo.branch("right");
    repo.commit_file("r.txt", "1\n", "right work");
    // Each side merges the other's first commit: two merges with swapped parents.
    repo.checkout("left");
    repo.merge_no_ff("right", "Merge branch 'right' into left");
    repo.checkout("right");
    repo.merge_no_ff(&left1, "Merge branch 'left' into right");
    repo.checkout("main");
    repo.merge_no_ff("left", "Merge branch 'left'");
    repo.merge_no_ff("right", "Merge branch 'right'");
    repo.delete_branch("left");
    repo.delete_branch("right");

    let engine = open(&repo.path_str(), repo.tick());
    insta::assert_snapshot!(summarize(&engine, &["left work", "right work"]));
}

#[test]
fn foxtrot_merge_swaps_the_trunks_first_parent() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.branch("feature");
    repo.commit_file("f.txt", "1\n", "feature work");
    repo.checkout("main");
    repo.commit_file("a.txt", "2\n", "main work");
    // Merge main *into* the feature, then fast-forward main onto that merge: main's first-parent
    // chain now runs through the feature, and "main work" sits on the second parent.
    repo.checkout("feature");
    repo.merge_no_ff("main", "Merge branch 'main' into feature");
    repo.checkout("main");
    repo.git(&["merge", "--ff-only", "feature"]);
    repo.delete_branch("feature");

    let engine = open(&repo.path_str(), repo.tick());
    insta::assert_snapshot!(summarize(&engine, &["main work", "feature work"]));
}

#[test]
fn work_on_a_detached_head() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.commit_file("a.txt", "2\n", "main work");
    // Experiment on a detached HEAD off the first commit; only HEAD points at it.
    let init = repo.git(&["rev-list", "--max-parents=0", "HEAD"]);
    repo.checkout(&init);
    repo.commit_file("x.txt", "1\n", "experiment 1");
    repo.commit_file("x.txt", "2\n", "experiment 2");

    let engine = open(&repo.path_str(), repo.tick());
    insta::assert_snapshot!(summarize(&engine, &["experiment 1"]));
}

#[test]
fn shallow_clone() {
    let source = small_history();
    let dest = TempDir::new().unwrap();
    let clone = dest.path().join("shallow");
    // `--no-local` goes through the transport, so `--depth` is honoured for a local path.
    source.git(&[
        "clone",
        "--quiet",
        "--no-local",
        "--depth",
        "2",
        "--branch",
        "main",
        &source.path_str(),
        &clone.to_string_lossy(),
    ]);

    let engine = open(&clone.to_string_lossy(), source.tick());
    insta::assert_snapshot!(summarize(&engine, &["after release"]));
}

#[test]
fn bare_repository() {
    let source = small_history();
    let dest = TempDir::new().unwrap();
    let bare = dest.path().join("bare.git");
    source.git(&[
        "clone",
        "--quiet",
        "--bare",
        &source.path_str(),
        &bare.to_string_lossy(),
    ]);

    let engine = open(&bare.to_string_lossy(), source.tick());
    insta::assert_snapshot!(summarize(&engine, &["login form"]));
}

#[test]
fn linked_worktree() {
    let source = small_history();
    let dest = TempDir::new().unwrap();
    let worktree = dest.path().join("wt");
    source.git(&[
        "worktree",
        "add",
        "--quiet",
        "-b",
        "wt-branch",
        &worktree.to_string_lossy(),
    ]);
    std::fs::write(worktree.join("wt.txt"), "1\n").unwrap();
    git_at(&worktree, source.tick() + 60, &["add", "wt.txt"]);
    git_at(
        &worktree,
        source.tick() + 60,
        &["commit", "--quiet", "-m", "worktree work"],
    );

    // Opening the worktree (whose `.git` is a file) sees the shared history and its own HEAD.
    let engine = open(&worktree.to_string_lossy(), source.tick() + 60);
    insta::assert_snapshot!(summarize(&engine, &["worktree work", "login form"]));
}

/// Branch `x` leaves main and gets three commits, main moves on and is merged down into `x`,
/// and another branch `y` is merged into `x` as well. With `deliver`, `x` is then merged back
/// into main and both branches are deleted.
fn branch_with_merges_down(deliver: bool) -> (FixtureRepo, i64) {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "0\n", "m0");
    repo.commit_file("a.txt", "1\n", "m1");
    repo.branch("x");
    repo.commit_file("x.txt", "1\n", "x1");
    repo.commit_file("x.txt", "2\n", "x2");
    repo.commit_file("x.txt", "3\n", "x3");
    repo.checkout("main");
    repo.commit_file("a.txt", "2\n", "m2");
    repo.branch("y");
    repo.commit_file("y.txt", "1\n", "y1");
    repo.commit_file("y.txt", "2\n", "y2");
    repo.checkout("main");
    repo.commit_file("a.txt", "3\n", "m3");
    repo.checkout("x");
    repo.merge_no_ff("main", "Merge branch 'main' into x");
    repo.commit_file("x.txt", "4\n", "x4");
    repo.merge_no_ff("y", "Merge branch 'y' into x");
    repo.commit_file("x.txt", "5\n", "x5");
    repo.checkout("main");
    repo.commit_file("a.txt", "4\n", "m4");
    if deliver {
        repo.merge_no_ff("x", "Merge branch 'x'");
        repo.delete_branch("x");
        repo.delete_branch("y");
    }
    let now = repo.tick();
    (repo, now)
}

#[test]
fn branch_takes_merges_from_its_parent_and_a_sibling() {
    let (repo, now) = branch_with_merges_down(false);
    let engine = open(&repo.path_str(), now);
    insta::assert_snapshot!(summarize(&engine, &["x1", "y1", "m3"]));
}

#[test]
fn deleted_branch_that_took_merges_from_its_parent_and_a_sibling() {
    let (repo, now) = branch_with_merges_down(true);
    let engine = open(&repo.path_str(), now);
    insta::assert_snapshot!(summarize(&engine, &["x1", "y1", "m3"]));
}
