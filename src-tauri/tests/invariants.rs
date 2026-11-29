//! Property tests: random commit DAGs (built in memory, no git repo) must always satisfy the
//! engine's structural invariants: ownership, lane shape, edges, layout, lineage, payload.

use std::collections::{HashMap, HashSet};

use gitmap_lib::engine::classify::classify_graph;
use gitmap_lib::engine::graph_payload;
use gitmap_lib::engine::layout::compute_layout;
use gitmap_lib::engine::lineage::{compute_lineage, is_ancestor};
use gitmap_lib::engine::loader::{build_arena, compute_initials, CommitArena, RawCommit, RefSnapshot};
use gitmap_lib::engine::reconstruct::{
    reconstruct_branches, spine_branch, spine_parent, ReconstructedGraph,
};
use gitmap_lib::engine::trunk::default_trunk_patterns;
use gitmap_lib::models::{BranchKind, BranchStatus, MergeType, TimeWindow};
use gix::ObjectId;
use proptest::prelude::*;
use smallvec::SmallVec;

/// One generated commit, in creation order. Parents are given as distances back.
#[derive(Debug, Clone)]
struct CommitSpec {
    first_back: u8,
    second_back: Option<u8>,
    message: u8,
}

#[derive(Debug, Clone)]
struct HistorySpec {
    commits: Vec<CommitSpec>,
    /// (commit selector, kind: 0 local, 1 remote, 2 tag, name number)
    refs: Vec<(u8, u8, u8)>,
    main_at: u8,
    detached_head: bool,
    /// Drop this many oldest commits, like `max_commits` truncation
    truncate_oldest: u8,
}

fn history_strategy() -> impl Strategy<Value = HistorySpec> {
    let commit = (any::<u8>(), prop::option::weighted(0.25, any::<u8>()), any::<u8>()).prop_map(
        |(first_back, second_back, message)| CommitSpec {
            first_back,
            second_back,
            message,
        },
    );
    (
        prop::collection::vec(commit, 1..60),
        prop::collection::vec((any::<u8>(), 0u8..3, 0u8..6), 0..8),
        any::<u8>(),
        prop::bool::weighted(0.15),
        prop::option::weighted(0.2, 1u8..10).prop_map(|t| t.unwrap_or(0)),
    )
        .prop_map(|(commits, refs, main_at, detached_head, truncate_oldest)| HistorySpec {
            commits,
            refs,
            main_at,
            detached_head,
            truncate_oldest,
        })
}

fn oid(i: usize) -> ObjectId {
    ObjectId::from_hex(format!("{:040x}", i + 1).as_bytes()).unwrap()
}

fn message_for(i: usize, spec: &CommitSpec) -> String {
    let k = spec.message % 6;
    if spec.second_back.is_some() {
        match spec.message % 6 {
            0 => format!("Merge branch 'feature/{k}' into main"),
            1 => format!("Merge pull request #{i} from org/feature/{k}"),
            2 => "Merge branch 'main' of github.com:org/repo".to_string(),
            3 => format!("Merge remote-tracking branch 'origin/feature/{k}'"),
            // A foxtrot when `main` is later fast-forwarded onto it.
            4 => format!("Merge branch 'main' into feature/{k}"),
            _ => "Integrate things".to_string(),
        }
    } else {
        match spec.message % 7 {
            0 => format!("feat: feature/{k} done (#{i})"),
            1 => format!("fix: feature/{k} edge case"),
            2 => format!("wip {i}\n\nSquashed commit of the following:\n"),
            _ => format!("commit {i}"),
        }
    }
}

fn build(spec: &HistorySpec) -> CommitArena {
    let n = spec.commits.len();
    // parents per creation index
    let parents: Vec<Vec<usize>> = (0..n)
        .map(|i| {
            if i == 0 {
                return vec![];
            }
            let c = &spec.commits[i];
            let first = i - 1 - (c.first_back as usize % i.min(6));
            let mut ps = vec![first];
            if let Some(sb) = c.second_back {
                let second = i - 1 - (sb as usize % i);
                if second != first {
                    ps.push(second);
                }
            }
            ps
        })
        .collect();

    // Refs first (by creation index), so the arena holds only what a real walk would load:
    // commits reachable from a ref, minus the oldest `truncate_oldest` ones.
    let keep_from = (spec.truncate_oldest as usize).min(n - 1);
    let kept = n - keep_from;
    let pick = |sel: u8| keep_from + sel as usize % kept;
    let main_at = pick(spec.main_at);
    let head_at = if spec.detached_head { pick(spec.main_at / 2) } else { main_at };
    let mut named: Vec<(u8, String, usize)> = vec![(0, "main".to_string(), main_at)];
    let mut seen = HashSet::from(["main".to_string()]);
    for &(sel, kind, num) in &spec.refs {
        let name = match kind {
            0 => format!("feature/{num}"),
            1 => format!("origin/feature/{num}"),
            _ => format!("v{num}"),
        };
        if seen.insert(name.clone()) {
            named.push((kind, name, pick(sel)));
        }
    }

    let mut reachable = vec![false; n];
    let mut stack: Vec<usize> = named.iter().map(|r| r.2).chain([head_at]).collect();
    while let Some(i) = stack.pop() {
        if i < keep_from || reachable[i] {
            continue;
        }
        reachable[i] = true;
        stack.extend(parents[i].iter().copied());
    }

    let base_ts = 1_700_000_000i64;
    // Arena order is newest first, like the loader's commit-time walk
    let mut commits = Vec::new();
    let mut raw_parents = Vec::new();
    for i in (keep_from..n).rev().filter(|&i| reachable[i]) {
        let message = message_for(i, &spec.commits[i]);
        let summary = message.lines().next().unwrap().to_string();
        let ts = base_ts + i as i64 * 3_600;
        let author = if i % 3 == 0 { "Ada Lovelace" } else { "Linus" };
        let id = oid(i);
        commits.push(RawCommit {
            id,
            sha: id.to_string(),
            short_sha: id.to_string()[..7].to_string(),
            parents: SmallVec::new(),
            children: SmallVec::new(),
            author: author.to_string(),
            author_email: String::new(),
            author_initials: compute_initials(author),
            author_time: ts,
            committer_name: author.to_string(),
            committer_time: ts,
            full_message: (parents[i].len() > 1 || message.contains("Squashed commit"))
                .then(|| message.clone()),
            summary,
            generation: 0,
        });
        raw_parents.push(parents[i].iter().map(|&p| oid(p)).collect::<SmallVec<[ObjectId; 2]>>());
    }

    let mut snapshot = RefSnapshot {
        head_branch: (!spec.detached_head).then(|| "main".to_string()),
        head_oid: Some(oid(head_at)),
        ..RefSnapshot::default()
    };
    for (kind, name, at) in named {
        let list = match kind {
            0 => &mut snapshot.local_branches,
            1 => &mut snapshot.remote_branches,
            _ => &mut snapshot.tags,
        };
        list.push((name, oid(at)));
    }
    build_arena("/fake".into(), "fake".into(), snapshot, commits, raw_parents)
}

fn analyze(arena: &CommitArena) -> (ReconstructedGraph, Vec<MergeType>) {
    let mut graph = reconstruct_branches(arena, &default_trunk_patterns());
    let now = arena.commits.iter().map(|c| c.committer_time).max().unwrap_or(0);
    let types = classify_graph(arena, &mut graph, now);
    (graph, types)
}

fn check_ownership_and_lanes(arena: &CommitArena, g: &ReconstructedGraph) {
    let n = arena.commits.len();
    let mut seen = vec![0usize; n];
    for (c_idx, c) in g.containers.iter().enumerate() {
        assert!(!c.commit_indices.is_empty(), "empty container {}", c.id);
        for (pos, &idx) in c.commit_indices.iter().enumerate() {
            seen[idx as usize] += 1;
            assert_eq!(g.commit_owner[idx as usize], Some(c_idx), "owner mismatch");
            assert_eq!(g.commit_pos_in_branch[idx as usize], pos, "position mismatch");
            if pos > 0 {
                assert_eq!(
                    spine_parent(arena, idx, spine_branch(c)),
                    Some(c.commit_indices[pos - 1]),
                    "lane {} does not follow its spine (first parents, or second at foxtrots)",
                    c.id
                );
            }
        }
        let first = c.commit_indices[0];
        assert_eq!(
            spine_parent(arena, first, spine_branch(c)),
            c.fork_commit_idx,
            "fork commit of {} must be the spine parent of its oldest commit",
            c.id
        );
        assert_eq!(c.tip_commit_idx, *c.commit_indices.last().unwrap(), "tip of {}", c.id);
        assert_eq!(
            c.parent_container,
            c.fork_commit_idx.and_then(|f| g.commit_owner[f as usize]),
            "parent container of {}",
            c.id
        );
        match c.kind {
            BranchKind::Trunk => assert_eq!(c.status, BranchStatus::Trunk),
            BranchKind::Ghost => assert!(matches!(
                c.status,
                BranchStatus::MergedAndDeleted | BranchStatus::Pulled
            )),
            BranchKind::Detached => assert_eq!(c.status, BranchStatus::Stale),
            BranchKind::Live => assert!(matches!(
                c.status,
                BranchStatus::Active | BranchStatus::Merged | BranchStatus::Stale
            )),
        }
    }
    assert!(seen.iter().all(|&k| k == 1), "every commit is owned exactly once");

    let ids: HashSet<&str> = g.containers.iter().map(|c| c.id.as_str()).collect();
    assert_eq!(ids.len(), g.containers.len(), "container ids are unique");
    let edge_ids: HashSet<&str> = g.edges.iter().map(|e| e.id.as_str()).collect();
    assert_eq!(edge_ids.len(), g.edges.len(), "edge ids are unique");
}

fn check_edges(arena: &CommitArena, g: &ReconstructedGraph) {
    for e in &g.edges {
        assert_ne!(e.from_container, e.to_container, "self edge {}", e.id);
        assert_eq!(g.commit_owner[e.source_tip_idx as usize], Some(e.from_container));
        if e.is_inferred {
            assert_eq!(e.merge_type, MergeType::SquashInferred);
            assert_eq!(g.containers[e.from_container].kind, BranchKind::Live);
        } else {
            assert!(matches!(e.merge_type, MergeType::ForwardMerge | MergeType::SyncBackMerge));
            assert_eq!(g.commit_owner[e.merge_commit_idx as usize], Some(e.to_container));
            let merge = e.merge_commit_idx;
            let lane_parent = spine_parent(arena, merge, spine_branch(&g.containers[e.to_container]));
            assert!(
                arena.commits[merge as usize].parents.contains(&e.source_tip_idx)
                    && Some(e.source_tip_idx) != lane_parent,
                "edge {} source must be a merged parent (not the lane's own parent) of the merge",
                e.id
            );
        }
    }
}

fn check_layout(arena: &CommitArena, g: &ReconstructedGraph, visible: &[bool]) {
    let layout = compute_layout(arena, g, visible);
    for (idx, c) in arena.commits.iter().enumerate() {
        if !visible[idx] {
            continue;
        }
        for &p in &c.parents {
            if visible[p as usize] {
                assert!(layout.commit_col[p as usize] < layout.commit_col[idx], "parent left of child");
            }
        }
        let owner = g.commit_owner[idx].unwrap();
        assert_eq!(layout.commit_row[idx], layout.container_row[owner]);
    }
    let vis: Vec<usize> = (0..g.containers.len())
        .filter(|&c| g.containers[c].commit_indices.iter().any(|&i| visible[i as usize]))
        .collect();
    let trunk_rows: HashSet<usize> = vis
        .iter()
        .filter(|&&c| g.containers[c].kind == BranchKind::Trunk)
        .map(|&c| layout.container_row[c])
        .collect();
    let trunks = vis.iter().filter(|&&c| g.containers[c].kind == BranchKind::Trunk).count();
    assert_eq!(trunk_rows.len(), trunks, "each trunk has its own row");
    let mut by_row: HashMap<usize, Vec<(usize, usize)>> = HashMap::new();
    for &c in &vis {
        let row = layout.container_row[c];
        if g.containers[c].kind != BranchKind::Trunk {
            assert!(!trunk_rows.contains(&row), "non-trunk placed on a trunk row");
            let span = (layout.container_start_col[c], layout.container_end_col[c]);
            for &(s, e) in by_row.get(&row).into_iter().flatten() {
                assert!(span.1 + 1 < s || e + 1 < span.0, "lanes overlap on row {row}");
            }
            by_row.entry(row).or_default().push(span);
        }
    }
}

fn check_lineage(arena: &CommitArena, g: &ReconstructedGraph) {
    for idx in 0..arena.commits.len() as u32 {
        let info = compute_lineage(arena, g, idx);
        let owner = &g.containers[g.commit_owner[idx as usize].unwrap()];
        assert_eq!(info.created_in.branch_id, owner.id);
        assert!((1..=info.created_in.total_commits_in_branch).contains(&info.created_in.commit_index));
        let sha_idx = |sha: &str| arena.sha_to_idx[sha];
        if let Some(t) = &info.merged_into.direct_target {
            assert!(is_ancestor(arena, idx, sha_idx(&t.merge_commit_sha)), "direct target contains commit");
        }
        for r in &info.merged_into.downstream_reach {
            assert!(is_ancestor(arena, idx, sha_idx(&r.via_merge_sha)), "reach via contains commit");
        }
        for tag in &info.merged_into.containing_tags {
            let (_, t_idx) = arena.refs.tags.iter().find(|(n, _)| n == tag).unwrap();
            assert!(is_ancestor(arena, idx, *t_idx));
        }
    }
}

fn check_payload(arena: &CommitArena, g: &ReconstructedGraph, types: &[MergeType], window: &TimeWindow) {
    let p = graph_payload("t", arena, g, types, window);
    let nc = p.commits.len() as u32;
    let nb = p.branches.len() as u32;
    assert_eq!(p.window_commits, p.commits.len());
    for (ci, c) in p.commits.iter().enumerate() {
        assert!(c.branch < nb && (c.author as usize) < p.authors.len());
        assert!(c.parents.iter().all(|&x| x < nc));
        assert!(p.branches[c.branch as usize].commits.contains(&(ci as u32)), "commit listed in its branch");
    }
    for b in &p.branches {
        assert!(!b.commits.is_empty() && b.commits.iter().all(|&x| x < nc));
    }
    for e in &p.edges {
        assert!(e.from_branch < nb && e.to_branch < nb && e.source_tip < nc && e.merge_commit < nc);
    }
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(300))]

    #[test]
    fn engine_invariants_hold_on_random_histories(spec in history_strategy(), window_cut in any::<u8>()) {
        let arena = build(&spec);
        let (graph, types) = analyze(&arena);

        check_ownership_and_lanes(&arena, &graph);
        check_edges(&arena, &graph);

        let all = vec![true; arena.commits.len()];
        check_layout(&arena, &graph, &all);
        // A time window hides an arbitrary prefix of old history
        let min = arena.commits.iter().map(|c| c.committer_time).min().unwrap();
        let from = min + (window_cut as i64 % 40) * 3_600;
        let partial: Vec<bool> = arena.commits.iter().map(|c| c.committer_time >= from).collect();
        check_layout(&arena, &graph, &partial);

        check_lineage(&arena, &graph);
        check_payload(&arena, &graph, &types, &TimeWindow::All);
        check_payload(&arena, &graph, &types, &TimeWindow::Custom { from, to: i64::MAX });

        // Deterministic: same input, same ids
        let (again, _) = analyze(&arena);
        let ids = |g: &ReconstructedGraph| g.containers.iter().map(|c| c.id.clone()).collect::<Vec<_>>();
        prop_assert_eq!(ids(&graph), ids(&again));
    }
}
