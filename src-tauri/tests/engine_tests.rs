mod common;

use common::FixtureRepo;
use gitmap_lib::engine::RepoEngine;
use gitmap_lib::models::{BranchKind, BranchStatus, MergeType, TimeWindow};

#[test]
fn reconstructs_deleted_feature_branch_and_lineage() {
    let mut repo = FixtureRepo::new();
    let base = repo.commit_file("README.md", "# Init\n", "chore: initial commit");

    repo.branch("feature/login");
    let c1 = repo.commit_file("src/login.ts", "export const a = 1;\n", "feat: add login form");
    let c2 = repo.commit_file("src/login.ts", "export const a = 2;\n", "fix: validate email");

    repo.checkout("main");
    let merge_sha = repo.merge_no_ff("feature/login", "Merge branch 'feature/login' into main");
    repo.delete_branch("feature/login");

    let engine = RepoEngine::open("test".into(), &repo.path_str(), None, None).unwrap();
    let payload = engine.build_graph_payload(&TimeWindow::All);

    assert_eq!(payload.total_commits, 4);
    let ghost = payload
        .branches
        .iter()
        .find(|b| b.display_name == "feature/login")
        .expect("ghost branch recovered");
    assert_eq!(ghost.kind, BranchKind::Ghost);
    assert_eq!(ghost.status, BranchStatus::MergedAndDeleted);
    assert_eq!(ghost.commit_shas, vec![c1.clone(), c2.clone()]);
    assert_eq!(ghost.fork_commit_sha.as_deref(), Some(base.as_str()));
    assert_eq!(ghost.direct_merge_commit_sha.as_deref(), Some(merge_sha.as_str()));

    let lineage = engine.get_lineage(&c1).unwrap();
    assert_eq!(lineage.taken_from.as_ref().unwrap().branch_name, "main");
    assert_eq!(lineage.taken_from.as_ref().unwrap().base_commit_sha, base);
    assert_eq!(lineage.created_in.branch_name, "feature/login");
    assert_eq!(lineage.created_in.commit_index, 1);
    assert_eq!(lineage.created_in.total_commits_in_branch, 2);
    assert!(lineage.merged_into.is_merged);
    assert_eq!(
        lineage.merged_into.direct_target.as_ref().unwrap().branch_name,
        "main"
    );
    assert_eq!(
        lineage.merged_into.direct_target.as_ref().unwrap().merge_commit_sha,
        merge_sha
    );
}

#[test]
fn tracks_sub_branch_and_downstream_reach_into_release() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.branch("release/v2");
    repo.checkout("main");

    repo.branch("feature-A");
    repo.commit_file("f1.txt", "a\n", "feat A part 1");

    repo.branch("sub-task");
    let sub_c = repo.commit_file("sub.txt", "sub\n", "sub-task work");
    repo.checkout("feature-A");
    let m1 = repo.merge_no_ff("sub-task", "Merge branch 'sub-task' into feature-A");
    repo.delete_branch("sub-task");

    repo.checkout("main");
    let m2 = repo.merge_no_ff("feature-A", "Merge branch 'feature-A' into main");
    repo.delete_branch("feature-A");

    repo.checkout("release/v2");
    let m3 = repo.merge_no_ff("main", "Merge branch 'main' into release/v2");
    repo.tag("v2.0.0");

    let engine = RepoEngine::open("test".into(), &repo.path_str(), None, None).unwrap();
    let lineage = engine.get_lineage(&sub_c).unwrap();

    assert_eq!(lineage.created_in.branch_name, "sub-task");
    assert_eq!(
        lineage.merged_into.direct_target.as_ref().unwrap().branch_name,
        "feature-A"
    );
    assert_eq!(
        lineage.merged_into.direct_target.as_ref().unwrap().merge_commit_sha,
        m1
    );

    let reach_names: Vec<&str> = lineage
        .merged_into
        .downstream_reach
        .iter()
        .map(|r| r.branch_name.as_str())
        .collect();
    assert!(reach_names.contains(&"main"), "should reach main via {m2}");
    assert!(
        reach_names.contains(&"release/v2"),
        "should reach release/v2 via {m3}"
    );
    assert_eq!(lineage.merged_into.containing_tags, vec!["v2.0.0"]);
}

#[test]
fn classifies_sync_back_merge_and_squash_commits() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");

    repo.branch("feature/sync");
    repo.commit_file("f.txt", "f\n", "feature work");

    repo.checkout("main");
    repo.commit_file("m.txt", "m\n", "feat: add SSO (#318)");

    repo.checkout("feature/sync");
    let sync_m = repo.merge_no_ff("main", "Merge branch 'main' into feature/sync");

    let engine = RepoEngine::open("test".into(), &repo.path_str(), None, None).unwrap();
    let payload = engine.build_graph_payload(&TimeWindow::All);

    let sync_node = payload.commits.iter().find(|c| c.sha == sync_m).unwrap();
    assert_eq!(sync_node.merge_type, MergeType::SyncBackMerge);

    let squash_node = payload
        .commits
        .iter()
        .find(|c| c.summary == "feat: add SSO (#318)")
        .unwrap_or_else(|| {
            panic!(
                "missing squash commit; summaries: {:?}",
                payload.commits.iter().map(|c| &c.summary).collect::<Vec<_>>()
            )
        });
    assert_eq!(squash_node.merge_type, MergeType::SquashInferred);
    assert_eq!(squash_node.pr_number, Some(318));
}

#[test]
fn layout_places_parents_strictly_left_of_children_and_no_overlaps() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "c0");

    for i in 0..5 {
        let name = format!("feat-{i}");
        repo.branch(&name);
        repo.commit_file(&format!("f{i}.txt"), "x\n", &format!("work {i}"));
        repo.checkout("main");
        repo.merge_no_ff(&name, &format!("Merge branch '{name}' into main"));
        repo.delete_branch(&name);
    }

    let engine = RepoEngine::open("test".into(), &repo.path_str(), None, None).unwrap();
    let payload = engine.build_graph_payload(&TimeWindow::All);

    let col_by_sha: std::collections::HashMap<&str, usize> = payload
        .commits
        .iter()
        .map(|c| (c.sha.as_str(), c.column))
        .collect();

    for c in &payload.commits {
        for p in &c.parent_shas {
            let p_col = col_by_sha[p.as_str()];
            assert!(
                p_col < c.column,
                "parent {} (col {}) must be strictly left of {} (col {})",
                p,
                p_col,
                c.sha,
                c.column
            );
        }
    }

    // No two containers on the same row overlap in [start_col, end_col]
    for (i, a) in payload.branches.iter().enumerate() {
        for b in payload.branches.iter().skip(i + 1) {
            if a.swimlane_row == b.swimlane_row {
                let overlaps = a.start_col <= b.end_col && b.start_col <= a.end_col;
                assert!(
                    !overlaps,
                    "containers {} and {} overlap on row {}",
                    a.display_name, b.display_name, a.swimlane_row
                );
            }
        }
    }
}

#[test]
fn computes_changed_files_and_file_diff() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("hello.txt", "line 1\nline 2\n", "init");
    let c2 = repo.commit_file("hello.txt", "line 1\nline 2 edited\nline 3\n", "update hello");

    let engine = RepoEngine::open("test".into(), &repo.path_str(), None, None).unwrap();
    let files = engine.get_changed_files(&c2).unwrap();
    assert_eq!(files.len(), 1);
    assert_eq!(files[0].path, "hello.txt");
    assert!(files[0].additions >= 1);

    let diff = engine.get_file_diff(&c2, "hello.txt").unwrap();
    assert!(!diff.is_binary);
    assert!(!diff.lines.is_empty());
}

#[test]
fn strictly_read_only_does_not_modify_dot_git() {
    let mut repo = FixtureRepo::new();
    let c1 = repo.commit_file("a.txt", "hello\n", "init");
    let git_dir = repo.path().join(".git");

    let snapshot_before = dir_fingerprint(&git_dir);

    let engine = RepoEngine::open("test".into(), &repo.path_str(), None, None).unwrap();
    let _ = engine.build_graph_payload(&TimeWindow::All);
    let _ = engine.get_lineage(&c1).unwrap();
    let _ = engine.get_changed_files(&c1).unwrap();
    let _ = engine.get_file_diff(&c1, "a.txt").unwrap();
    let _ = engine.search("init", 10);

    let snapshot_after = dir_fingerprint(&git_dir);
    assert_eq!(snapshot_before, snapshot_after, ".git must not be modified");
}

fn dir_fingerprint(dir: &std::path::Path) -> Vec<(String, u64)> {
    let mut entries = Vec::new();
    fn walk(root: &std::path::Path, curr: &std::path::Path, out: &mut Vec<(String, u64)>) {
        for entry in std::fs::read_dir(curr).unwrap() {
            let entry = entry.unwrap();
            let path = entry.path();
            if path.is_dir() {
                walk(root, &path, out);
            } else {
                let rel = path.strip_prefix(root).unwrap().to_string_lossy().to_string();
                let len = entry.metadata().unwrap().len();
                out.push((rel, len));
            }
        }
    }
    walk(dir, dir, &mut entries);
    entries.sort();
    entries
}

#[test]
fn sync_back_merge_from_live_parent_does_not_mark_parent_merged() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");

    repo.branch("feature/parent");
    let p1 = repo.commit_file("p.txt", "p1\n", "parent work");

    repo.branch("feature/child");
    repo.commit_file("c.txt", "c1\n", "child work");

    // Parent advances, then child syncs from parent (SyncBackMerge)
    repo.checkout("feature/parent");
    let p2 = repo.commit_file("p.txt", "p2\n", "parent work 2");

    repo.checkout("feature/child");
    let sync_m = repo.merge_no_ff("feature/parent", "Merge branch 'feature/parent' into feature/child");

    // Parent continues after the sync-back merge
    repo.checkout("feature/parent");
    let _p3 = repo.commit_file("p.txt", "p3\n", "parent work 3");

    let engine = RepoEngine::open("test".into(), &repo.path_str(), None, None).unwrap();
    let payload = engine.build_graph_payload(&TimeWindow::All);

    let parent_branch = payload
        .branches
        .iter()
        .find(|b| b.display_name == "feature/parent")
        .unwrap();
    assert_eq!(parent_branch.status, BranchStatus::Active);
    assert!(parent_branch.direct_merge_commit_sha.is_none());

    let sync_node = payload.commits.iter().find(|c| c.sha == sync_m).unwrap();
    assert_eq!(sync_node.merge_type, MergeType::SyncBackMerge);

    let lineage = engine.get_lineage(&p1).unwrap();
    assert!(!lineage.merged_into.is_merged);
    assert!(lineage.merged_into.direct_target.is_none());
    let _ = p2;
}

#[test]
fn lineage_ignores_earlier_merge_that_does_not_contain_commit() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");
    repo.branch("staging");

    repo.checkout("main");
    repo.branch("feature/multi");
    let c1 = repo.commit_file("f.txt", "1\n", "feat part 1");

    // First merge into staging (contains c1, not c2)
    repo.checkout("staging");
    let m_staging = repo.merge_no_ff("feature/multi", "Merge branch 'feature/multi' into staging");

    // Second commit on feature/multi, then merged into main
    repo.checkout("feature/multi");
    let c2 = repo.commit_file("f.txt", "2\n", "feat part 2");

    repo.checkout("main");
    let m_main = repo.merge_no_ff("feature/multi", "Merge branch 'feature/multi' into main");
    repo.delete_branch("feature/multi");

    let engine = RepoEngine::open("test".into(), &repo.path_str(), None, None).unwrap();

    let lin_c1 = engine.get_lineage(&c1).unwrap();
    assert!(lin_c1.merged_into.is_merged);
    assert_eq!(
        lin_c1.merged_into.direct_target.as_ref().unwrap().merge_commit_sha,
        m_staging
    );

    let lin_c2 = engine.get_lineage(&c2).unwrap();
    assert!(lin_c2.merged_into.is_merged);
    assert_eq!(
        lin_c2.merged_into.direct_target.as_ref().unwrap().merge_commit_sha,
        m_main
    );
    assert_eq!(
        lin_c2.merged_into.direct_target.as_ref().unwrap().branch_name,
        "main"
    );
}

#[test]
fn extended_ghost_branch_reconstructs_nested_sub_branch() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "init");

    repo.branch("feature/long");
    repo.commit_file("f.txt", "1\n", "long part 1");

    repo.checkout("main");
    repo.merge_no_ff("feature/long", "Merge branch 'feature/long' into main");

    // Continue feature/long, merge a sub-branch into it, then merge feature/long into main again
    repo.checkout("feature/long");
    repo.branch("sub/helper");
    let sub_c = repo.commit_file("sub.txt", "s\n", "sub helper work");
    repo.checkout("feature/long");
    repo.merge_no_ff("sub/helper", "Merge branch 'sub/helper' into feature/long");
    repo.delete_branch("sub/helper");

    repo.checkout("main");
    repo.merge_no_ff("feature/long", "Merge branch 'feature/long' into main");
    repo.delete_branch("feature/long");

    let engine = RepoEngine::open("test".into(), &repo.path_str(), None, None).unwrap();
    let lineage = engine.get_lineage(&sub_c).unwrap();
    assert_eq!(lineage.created_in.branch_name, "sub/helper");
    assert_eq!(
        lineage.merged_into.direct_target.as_ref().unwrap().branch_name,
        "feature/long"
    );
}

#[test]
fn multi_hunk_diff_has_consistent_hunk_headers_and_line_numbers() {
    let mut repo = FixtureRepo::new();
    let initial = (1..=20)
        .map(|i| format!("line {i}"))
        .collect::<Vec<_>>()
        .join("\n")
        + "\n";
    repo.commit_file("multi.txt", &initial, "init");

    let mut modified_lines: Vec<String> = (1..=20).map(|i| format!("line {i}")).collect();
    modified_lines.insert(1, "inserted A".to_string());
    modified_lines.insert(2, "inserted B".to_string());
    modified_lines[16] = "line 15 edited".to_string();
    let modified = modified_lines.join("\n") + "\n";
    let c2 = repo.commit_file("multi.txt", &modified, "multi hunk edit");

    let engine = RepoEngine::open("test".into(), &repo.path_str(), None, None).unwrap();
    let diff = engine.get_file_diff(&c2, "multi.txt").unwrap();
    assert!(!diff.lines.is_empty());

    // Verify every hunk header count matches the actual lines emitted in that hunk
    let mut i = 0;
    while i < diff.lines.len() {
        if diff.lines[i].kind == gitmap_lib::models::DiffLineKind::HunkHeader {
            let header = &diff.lines[i].content;
            let parts: Vec<&str> = header.split_whitespace().collect();
            let old_count: usize = parts[1].split(',').nth(1).unwrap().parse().unwrap();
            let new_count: usize = parts[2].split(',').nth(1).unwrap().parse().unwrap();

            let mut actual_old = 0usize;
            let mut actual_new = 0usize;
            i += 1;
            while i < diff.lines.len()
                && diff.lines[i].kind != gitmap_lib::models::DiffLineKind::HunkHeader
            {
                match diff.lines[i].kind {
                    gitmap_lib::models::DiffLineKind::Context => {
                        actual_old += 1;
                        actual_new += 1;
                    }
                    gitmap_lib::models::DiffLineKind::Deletion => actual_old += 1,
                    gitmap_lib::models::DiffLineKind::Addition => actual_new += 1,
                    gitmap_lib::models::DiffLineKind::HunkHeader => unreachable!(),
                }
                i += 1;
            }
            assert_eq!(actual_old, old_count, "old count mismatch in {header}");
            assert_eq!(actual_new, new_count, "new count mismatch in {header}");
        } else {
            i += 1;
        }
    }
}

#[test]
fn short_hex_query_does_not_trigger_sha_prefix_boost() {
    let mut repo = FixtureRepo::new();
    repo.commit_file("a.txt", "1\n", "alpha feature");
    repo.commit_file("b.txt", "2\n", "unrelated");

    let engine = RepoEngine::open("test".into(), &repo.path_str(), None, None).unwrap();
    let hits = engine.search("a", 10);
    assert!(hits.iter().all(|h| h.score < 5000));
}
