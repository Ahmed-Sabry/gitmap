mod common;

use common::FixtureRepo;
use gitmap_lib::engine::RepoEngine;
use gitmap_lib::models::{BranchStatus, MergeType, TimeWindow};

/// main ─ base ─────────── s ─────────────── M2
///          └ feature ─ f1 ─ S(sync main) ─ f2 ┘   (M1: fix merged into feature)
///                         └ fix ─ x1 ┘
#[test]
fn reviews_a_branch_with_merges_in_out_and_a_child() {
    let mut repo = FixtureRepo::new();
    let base = repo.commit_file("README.md", "# Init\n", "init");

    repo.branch("feature");
    let f1 = repo.commit_file("feature.txt", "one\n", "feature part 1");

    repo.branch("fix");
    let x1 = repo.commit_file("fix.txt", "fixed\n", "fix a bug");
    repo.checkout("feature");
    let m1 = repo.merge_no_ff("fix", "Merge branch 'fix' into feature");
    repo.delete_branch("fix");

    repo.checkout("main");
    let s = repo.commit_file("main.txt", "main work\n", "work on main");
    repo.checkout("feature");
    let sync = repo.merge_no_ff("main", "Merge branch 'main' into feature");
    let f2 = repo.commit_file("feature.txt", "one\ntwo\n", "feature part 2");

    repo.checkout("main");
    let m2 = repo.merge_no_ff("feature", "Merge branch 'feature' into main");
    repo.delete_branch("feature");

    let engine = RepoEngine::open("test".into(), &repo.path_str(), None, None).unwrap();
    let payload = engine.build_graph_payload(&TimeWindow::All);
    let feature = payload
        .branches
        .iter()
        .find(|b| b.display_name == "feature")
        .unwrap();
    let review = engine.get_branch_review(&feature.id).unwrap();

    assert_eq!(review.branch_name, "feature");
    assert_eq!(review.status, BranchStatus::MergedAndDeleted);
    assert_eq!(review.tip_sha, f2);
    let shas: Vec<&str> = review.commits.iter().map(|c| c.sha.as_str()).collect();
    assert!(shas.contains(&f1.as_str()) && shas.contains(&f2.as_str()));
    assert_eq!(review.total_commits, review.commits.len());

    let origin = review.taken_from.as_ref().unwrap();
    assert_eq!(origin.branch_name, "main");
    assert_eq!(origin.base_commit_sha, base);

    // Merged into main.
    assert_eq!(review.merged_into.len(), 1);
    assert_eq!(review.merged_into[0].branch_name, "main");
    assert_eq!(review.merged_into[0].merge_commit_sha, m2);
    assert_eq!(review.merged_into[0].merge_type, MergeType::ForwardMerge);
    assert_eq!(
        review
            .destination
            .direct_target
            .as_ref()
            .unwrap()
            .merge_commit_sha,
        m2
    );

    // fix merged in, main synced in.
    let fix_in = review
        .merged_in
        .iter()
        .find(|l| l.branch_name == "fix")
        .unwrap();
    assert_eq!(fix_in.merge_commit_sha, m1);
    assert_eq!(fix_in.source_tip_sha, x1);
    let sync_in = review
        .merged_in
        .iter()
        .find(|l| l.branch_name == "main")
        .unwrap();
    assert_eq!(sync_in.merge_commit_sha, sync);
    assert_eq!(sync_in.merge_type, MergeType::SyncBackMerge);
    let m1_commit = review.commits.iter().find(|c| c.sha == m1).unwrap();
    assert_eq!(m1_commit.merged_branch_name.as_deref(), Some("fix"));

    // fix was taken from feature and merged back.
    let child = review
        .children
        .iter()
        .find(|c| c.branch_name == "fix")
        .unwrap();
    assert_eq!(child.fork_commit_sha, f1);
    assert!(child.merged_back);

    // Compared with main just before the merge: the sync's main work is not feature's change.
    let base_info = review.compare_base.as_ref().unwrap();
    assert_eq!(base_info.sha, s);
    assert_eq!(base_info.method, "merge-base");
    let changes = engine.get_branch_changes(&feature.id).unwrap();
    let paths: Vec<&str> = changes.files.iter().map(|f| f.path.as_str()).collect();
    assert_eq!(paths, vec!["feature.txt", "fix.txt"]);
    let diff = engine
        .get_branch_file_diff(&feature.id, "feature.txt")
        .unwrap();
    assert!(diff.lines.iter().any(|l| l.content == "two"));

    // Highlights cover the lane, its merges and its relatives.
    assert!(review.highlight_branch_ids.contains(&feature.id));
    assert!(review.highlight_shas.contains(&m2));
    assert!(review.highlight_shas.contains(&x1));
    assert!(review.highlight_edge_ids.len() >= 3);
}

#[test]
fn a_trunk_without_parent_has_no_compare_base() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.commit_file("a.txt", "2\n", "second");
    let engine = RepoEngine::open("test".into(), &repo.path_str(), None, None).unwrap();
    let payload = engine.build_graph_payload(&TimeWindow::All);
    let main = payload
        .branches
        .iter()
        .find(|b| b.display_name == "main")
        .unwrap();
    let review = engine.get_branch_review(&main.id).unwrap();
    assert_eq!(review.status, BranchStatus::Trunk);
    assert!(review.compare_base.is_none());
    assert_eq!(review.authors.iter().map(|a| a.commits).sum::<usize>(), 2);
    assert!(
        engine
            .get_branch_changes(&main.id)
            .unwrap()
            .files
            .is_empty()
    );
    assert!(engine.get_branch_review("nope").is_err());
}
