//! Where lanes start and whether they count as merged, on histories where the order refs are
//! read in, deleted branches, rebase merges and squash merges used to mislead the engine.

mod common;

use std::process::Command;

use common::FixtureRepo;
use gitmap_lib::engine::RepoEngine;
use gitmap_lib::models::{BranchContainer, BranchStatus, GraphPayload, TimeWindow};

fn load(repo: &FixtureRepo) -> (RepoEngine, GraphPayload) {
    let engine =
        RepoEngine::open_at("t".into(), &repo.path_str(), None, None, Some(repo.tick())).unwrap();
    let payload = engine.build_graph_payload(&TimeWindow::All);
    (engine, payload)
}

fn lane<'a>(p: &'a GraphPayload, name: &str) -> &'a BranchContainer {
    p.branches
        .iter()
        .find(|b| b.display_name == name)
        .unwrap_or_else(|| {
            panic!(
                "no lane {name:?}; lanes: {:?}",
                p.branches
                    .iter()
                    .map(|b| &b.display_name)
                    .collect::<Vec<_>>()
            )
        })
}

fn summaries(p: &GraphPayload, b: &BranchContainer) -> Vec<String> {
    b.commits
        .iter()
        .map(|&i| p.commits[i as usize].summary.clone())
        .collect()
}

fn parent_name<'a>(p: &'a GraphPayload, b: &BranchContainer) -> Option<&'a str> {
    let id = b.parent_branch_id.as_deref()?;
    p.branches
        .iter()
        .find(|x| x.id == id)
        .map(|x| x.display_name.as_str())
}

/// Runs git with fixed dates, for commands the fixture builder has no helper for.
fn git_at(repo: &mut FixtureRepo, args: &[&str]) -> String {
    repo.tick_advance(60);
    let ts = format!("{} +0000", repo.tick());
    let out = Command::new("git")
        .current_dir(repo.path())
        .env("GIT_AUTHOR_DATE", &ts)
        .env("GIT_COMMITTER_DATE", &ts)
        .args(args)
        .output()
        .unwrap();
    assert!(
        out.status.success(),
        "git {args:?}: {}",
        String::from_utf8_lossy(&out.stderr)
    );
    repo.git(&["rev-parse", "HEAD"])
}

/// A branch taken from another live branch starts at that branch's tip, whatever order the
/// refs are listed in (`a-child` sorts before `z-parent`).
#[test]
fn branch_taken_from_another_branch_starts_at_its_tip() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.branch("z-parent");
    repo.commit_file("p.txt", "1\n", "parent 1");
    repo.commit_file("p.txt", "2\n", "parent 2");
    repo.branch("a-child");
    repo.commit_file("c.txt", "1\n", "child 1");
    repo.checkout("main");
    repo.commit_file("a.txt", "2\n", "main 2");

    let (_, p) = load(&repo);
    let parent = lane(&p, "z-parent");
    let child = lane(&p, "a-child");
    assert_eq!(summaries(&p, parent), ["parent 1", "parent 2"]);
    assert_eq!(parent_name(&p, parent), Some("main"));
    assert_eq!(summaries(&p, child), ["child 1"]);
    assert_eq!(parent_name(&p, child), Some("z-parent"));
}

/// A live branch taken from a branch that was later merged and deleted starts where that
/// deleted branch ended; it does not swallow the deleted branch's commits (and its merge).
#[test]
fn branch_taken_from_a_deleted_branch_starts_after_it() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.branch("feature/base");
    repo.commit_file("b.txt", "1\n", "base 1");
    repo.commit_file("b.txt", "2\n", "base 2");
    repo.branch("feature/next");
    repo.commit_file("n.txt", "1\n", "next 1");
    repo.checkout("main");
    repo.merge_no_ff("feature/base", "Merge branch 'feature/base'");
    repo.delete_branch("feature/base");

    let (_, p) = load(&repo);
    let base = lane(&p, "feature/base");
    assert_eq!(summaries(&p, base), ["base 1", "base 2"]);
    assert_eq!(base.status, BranchStatus::MergedAndDeleted);
    let next = lane(&p, "feature/next");
    assert_eq!(summaries(&p, next), ["next 1"]);
    assert_eq!(parent_name(&p, next), Some("feature/base"));
    assert_eq!(
        next.status,
        BranchStatus::Active,
        "next itself was never merged"
    );
}

/// A GitHub-style PR merge message names the deleted branch too.
#[test]
fn branch_taken_from_a_deleted_pr_branch_starts_after_it() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.branch("fix/a");
    repo.commit_file("b.txt", "1\n", "fix 1");
    repo.branch("fix/b");
    repo.commit_file("n.txt", "1\n", "fix b 1");
    repo.checkout("main");
    repo.merge_no_ff("fix/a", "Merge pull request #7 from org/fix/a");
    repo.delete_branch("fix/a");

    let (_, p) = load(&repo);
    assert_eq!(summaries(&p, lane(&p, "fix/a (#7)")), ["fix 1"]);
    let b = lane(&p, "fix/b");
    assert_eq!(summaries(&p, b), ["fix b 1"]);
    assert_eq!(b.status, BranchStatus::Active);
}

/// A branch merged, then continued under the same name, stays one lane.
#[test]
fn branch_merged_then_continued_stays_one_lane() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.branch("feature");
    repo.commit_file("f.txt", "1\n", "f 1");
    repo.checkout("main");
    repo.merge_no_ff("feature", "Merge branch 'feature'");
    repo.checkout("feature");
    repo.commit_file("f.txt", "2\n", "f 2");

    let (_, p) = load(&repo);
    let f = lane(&p, "feature");
    assert_eq!(summaries(&p, f), ["f 1", "f 2"]);
    assert_eq!(p.branches.len(), 2);
}

/// A local branch behind its remote-tracking twin is one lane, not two.
#[test]
fn local_branch_and_its_remote_twin_share_a_lane() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.branch("feature");
    repo.commit_file("f.txt", "1\n", "f 1");
    repo.commit_file("f.txt", "2\n", "f 2");
    let ahead = repo.git(&["rev-parse", "HEAD"]);
    repo.git(&["update-ref", "refs/remotes/origin/feature", &ahead]);
    repo.git(&["reset", "--hard", "HEAD~1"]);
    repo.checkout("main");

    let (_, p) = load(&repo);
    let f = lane(&p, "feature");
    assert_eq!(summaries(&p, f), ["f 1", "f 2"]);
    assert!(
        f.refs.contains(&"origin/feature".to_string()),
        "refs: {:?}",
        f.refs
    );
    assert!(
        !p.branches
            .iter()
            .any(|b| b.display_name == "origin/feature")
    );
}

/// A branch whose tip is in main's history is merged, even when no merge commit has it as a
/// parent (it reached main through another branch).
#[test]
fn branch_contained_in_trunk_is_merged() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.branch("feature");
    repo.commit_file("f.txt", "1\n", "f 1");
    repo.branch("integration");
    repo.commit_file("i.txt", "1\n", "i 1");
    repo.checkout("main");
    repo.commit_file("a.txt", "2\n", "main 2");
    let merge = repo.merge_no_ff("integration", "Merge branch 'integration'");
    repo.delete_branch("integration");

    let (_, p) = load(&repo);
    let f = lane(&p, "feature");
    assert_eq!(f.status, BranchStatus::Merged);
    assert_eq!(f.direct_merge_commit_sha.as_deref(), Some(merge.as_str()));
    assert_eq!(f.target_branch_id.as_deref(), Some("trunk:main"));
}

/// GitHub's "Rebase and merge": the branch's commits are replayed onto main with new SHAs.
#[test]
fn rebase_merged_branch_is_merged() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.branch("feature/rebased");
    let f1 = repo.commit_file("f.txt", "one\n", "f 1");
    let f2 = repo.commit_file("f.txt", "one\ntwo\n", "f 2");
    repo.checkout("main");
    repo.commit_file("a.txt", "2\n", "main 2");
    git_at(&mut repo, &["cherry-pick", &f1]);
    let landed = git_at(&mut repo, &["cherry-pick", &f2]);
    repo.commit_file("a.txt", "3\n", "main 3");

    let (_, p) = load(&repo);
    let f = lane(&p, "feature/rebased");
    assert_eq!(f.status, BranchStatus::Merged, "patches are in main");
    assert_eq!(f.direct_merge_commit_sha.as_deref(), Some(landed.as_str()));
    assert_eq!(f.target_branch_id.as_deref(), Some("trunk:main"));
}

/// "Squash and merge" with a free-form message (no PR number, no branch name).
#[test]
fn squash_merged_branch_is_merged() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.branch("feature/squashed");
    repo.commit_file("f.txt", "one\n", "wip");
    repo.commit_file("f.txt", "one\ntwo\n", "more wip");
    repo.commit_file("g.txt", "g\n", "and g");
    repo.checkout("main");
    repo.commit_file("a.txt", "2\n", "main 2");
    git_at(&mut repo, &["merge", "--squash", "feature/squashed"]);
    let squash = git_at(&mut repo, &["commit", "-m", "Add the feature"]);
    repo.commit_file("a.txt", "3\n", "main 3");

    let (_, p) = load(&repo);
    let f = lane(&p, "feature/squashed");
    assert_eq!(f.status, BranchStatus::Merged);
    assert_eq!(f.direct_merge_commit_sha.as_deref(), Some(squash.as_str()));
}

/// A branch with work that is not in main stays active even if one of its commits was
/// cherry-picked.
#[test]
fn partly_cherry_picked_branch_is_not_merged() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.branch("feature/partial");
    let f1 = repo.commit_file("f.txt", "one\n", "f 1");
    repo.commit_file("g.txt", "two\n", "f 2");
    repo.checkout("main");
    git_at(&mut repo, &["cherry-pick", &f1]);

    let (_, p) = load(&repo);
    assert_eq!(lane(&p, "feature/partial").status, BranchStatus::Active);
}

/// A long-lived integration branch keeps its history when a feature is taken from it mid-way
/// and merged back, even though the feature's name sorts first.
#[test]
fn integration_branch_keeps_its_history_when_features_are_taken_from_it() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.branch("staging");
    repo.commit_file("s.txt", "1\n", "s 1");
    repo.commit_file("s.txt", "2\n", "s 2");
    repo.branch("a-feature");
    repo.commit_file("f.txt", "1\n", "feature 1");
    repo.checkout("staging");
    repo.commit_file("s.txt", "3\n", "s 3");
    repo.merge_no_ff("a-feature", "Merge branch 'a-feature' into staging");
    repo.commit_file("s.txt", "4\n", "s 4");
    repo.checkout("a-feature");
    repo.commit_file("f.txt", "2\n", "feature 2");
    repo.checkout("main");

    let (_, p) = load(&repo);
    let staging = lane(&p, "staging");
    assert_eq!(
        summaries(&p, staging),
        [
            "s 1",
            "s 2",
            "s 3",
            "Merge branch 'a-feature' into staging",
            "s 4"
        ]
    );
    assert_eq!(parent_name(&p, staging), Some("main"));
    let feature = lane(&p, "a-feature");
    assert_eq!(summaries(&p, feature), ["feature 1", "feature 2"]);
    assert_eq!(parent_name(&p, feature), Some("staging"));
}

/// A fetched-but-not-pulled `origin/main` extends main's lane instead of starting a new one.
#[test]
fn remote_trunk_ahead_of_local_trunk_extends_it() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.commit_file("a.txt", "2\n", "upstream work");
    let ahead = repo.git(&["rev-parse", "HEAD"]);
    repo.git(&["update-ref", "refs/remotes/origin/main", &ahead]);
    repo.git(&["reset", "--hard", "HEAD~1"]);

    let (_, p) = load(&repo);
    assert_eq!(
        p.branches.len(),
        1,
        "{:?}",
        p.branches
            .iter()
            .map(|b| &b.display_name)
            .collect::<Vec<_>>()
    );
    let main = lane(&p, "main");
    assert_eq!(summaries(&p, main), ["init", "upstream work"]);
    assert!(main.refs.contains(&"origin/main".to_string()));
}

/// The inspector and lineage agree with the status for a squash-merged branch.
#[test]
fn squash_merged_branch_reports_where_it_landed() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.branch("feature/x");
    let first = repo.commit_file("x.txt", "x\n", "x 1");
    repo.commit_file("x.txt", "xx\n", "x 2");
    repo.checkout("main");
    git_at(&mut repo, &["merge", "--squash", "feature/x"]);
    let squash = git_at(&mut repo, &["commit", "-m", "Feature X (#12)"]);

    let (engine, p) = load(&repo);
    let x = lane(&p, "feature/x");
    let review = engine.get_branch_review(&x.id).unwrap();
    assert_eq!(review.merged_into.len(), 1);
    assert_eq!(review.merged_into[0].branch_name, "main");
    assert_eq!(review.merged_into[0].merge_commit_sha, squash);
    let lineage = engine.get_lineage(&first).unwrap();
    assert!(lineage.merged_into.is_merged);
    assert_eq!(
        lineage.merged_into.direct_target.unwrap().merge_commit_sha,
        squash
    );
    let edge = p
        .edges
        .iter()
        .find(|e| p.branches[e.from_branch as usize].id == x.id)
        .unwrap();
    assert!(edge.is_inferred);
    assert_eq!(p.commits[edge.merge_commit as usize].sha, squash);
}

/// Main changing the same file after the squash doesn't hide the squash: the search looks for
/// the first trunk commit holding the branch's content.
#[test]
fn squash_found_even_after_trunk_moved_on() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.branch("feature/y");
    repo.commit_file("y.txt", "y\n", "y 1");
    repo.checkout("main");
    git_at(&mut repo, &["merge", "--squash", "feature/y"]);
    let squash = git_at(&mut repo, &["commit", "-m", "Y"]);
    repo.commit_file("y.txt", "changed later\n", "rework y");

    let (_, p) = load(&repo);
    let y = lane(&p, "feature/y");
    assert_eq!(y.status, BranchStatus::Merged);
    assert_eq!(y.direct_merge_commit_sha.as_deref(), Some(squash.as_str()));
}

/// A rebase that resolved a conflict changes content; matching authorship still finds it.
#[test]
fn rebased_with_conflict_resolution_is_merged() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.branch("feature/z");
    let z = repo.commit_file("a.txt", "branch\n", "z change");
    repo.checkout("main");
    repo.commit_file("a.txt", "main\n", "main change");
    // Replay z with a hand-resolved conflict, keeping its authorship like a rebase would.
    let out = Command::new("git")
        .current_dir(repo.path())
        .args(["cherry-pick", &z])
        .output()
        .unwrap();
    assert!(!out.status.success(), "expected a conflict");
    std::fs::write(repo.path().join("a.txt"), "main and branch\n").unwrap();
    repo.git(&["add", "a.txt"]);
    let landed = git_at(
        &mut repo,
        &["-c", "core.editor=true", "cherry-pick", "--continue"],
    );

    let (_, p) = load(&repo);
    let lane_z = lane(&p, "feature/z");
    assert_eq!(lane_z.status, BranchStatus::Merged);
    assert_eq!(
        lane_z.direct_merge_commit_sha.as_deref(),
        Some(landed.as_str())
    );
}

/// With two trunks, a branch reached through `develop` and later through a release merge into
/// `main` counts as merged where it first arrived.
#[test]
fn contained_branch_is_merged_where_it_first_arrived() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.branch("develop");
    repo.commit_file("d.txt", "1\n", "d 1");
    repo.branch("feature/q");
    repo.commit_file("q.txt", "1\n", "q 1");
    repo.branch("bundle");
    repo.commit_file("b.txt", "1\n", "bundle 1");
    repo.checkout("develop");
    let into_develop = repo.merge_no_ff("bundle", "Merge branch 'bundle' into develop");
    repo.delete_branch("bundle");
    repo.checkout("main");
    repo.merge_no_ff("develop", "Merge branch 'develop'");

    let (_, p) = load(&repo);
    let q = lane(&p, "feature/q");
    assert_eq!(q.status, BranchStatus::Merged);
    assert_eq!(q.target_branch_id.as_deref(), Some("trunk:develop"));
    assert_eq!(
        q.direct_merge_commit_sha.as_deref(),
        Some(into_develop.as_str())
    );
}

/// The default branch (`origin/HEAD`) is the main trunk even when no trunk pattern matches its
/// name, so a `release/*` branch doesn't take over the history.
#[test]
fn default_branch_is_the_main_trunk_whatever_its_name() {
    let mut repo = FixtureRepo::new();
    repo.git(&["checkout", "-b", "dev"]);
    repo.commit_file("a.txt", "1\n", "init");
    repo.commit_file("a.txt", "2\n", "dev 2");
    repo.branch("release/v1");
    repo.commit_file("r.txt", "1\n", "release prep");
    repo.checkout("dev");
    repo.commit_file("a.txt", "3\n", "dev 3");
    let dev = repo.git(&["rev-parse", "HEAD"]);
    repo.git(&["update-ref", "refs/remotes/origin/dev", &dev]);
    repo.git(&[
        "symbolic-ref",
        "refs/remotes/origin/HEAD",
        "refs/remotes/origin/dev",
    ]);

    let (_, p) = load(&repo);
    assert_eq!(p.branches[0].id, "trunk:dev");
    assert_eq!(summaries(&p, &p.branches[0]), ["init", "dev 2", "dev 3"]);
    assert!(p.branches[0].refs.contains(&"origin/dev".to_string()));
    let release = lane(&p, "release/v1");
    assert_eq!(summaries(&p, release), ["release prep"]);
    assert_eq!(parent_name(&p, release), Some("dev"));
}

/// A branch merged and then worked on again has unmerged work: it is not "merged" until its
/// latest commit is.
#[test]
fn branch_with_work_after_its_merge_is_not_merged() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.branch("feature");
    repo.commit_file("f.txt", "1\n", "f 1");
    repo.checkout("main");
    let merge = repo.merge_no_ff("feature", "Merge branch 'feature'");
    repo.checkout("feature");
    repo.commit_file("f.txt", "2\n", "f 2");

    let (_, p) = load(&repo);
    let f = lane(&p, "feature");
    assert_eq!(f.status, BranchStatus::Active);
    // The earlier merge is still shown.
    assert!(
        p.edges
            .iter()
            .any(|e| p.commits[e.merge_commit as usize].sha == merge)
    );

    // Merging it again makes it merged.
    repo.checkout("main");
    repo.merge_no_ff("feature", "Merge branch 'feature'");
    let (_, p) = load(&repo);
    assert_eq!(lane(&p, "feature").status, BranchStatus::Merged);
}
