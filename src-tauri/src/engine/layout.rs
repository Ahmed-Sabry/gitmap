use std::cmp::Reverse;
use std::collections::BinaryHeap;

use crate::engine::loader::CommitArena;
use crate::engine::reconstruct::ReconstructedGraph;
use crate::models::BranchKind;

#[derive(Debug, Clone)]
pub struct LayoutResult {
    pub commit_col: Vec<usize>,
    pub commit_row: Vec<usize>,
    pub container_row: Vec<usize>,
    pub container_start_col: Vec<usize>,
    pub container_end_col: Vec<usize>,
    pub max_col: usize,
    pub max_row: usize,
}

/// How far (in columns) a commit may sit behind the newest commit placed before it in time. A
/// little slack lets independent commits made around the same time share columns (10-20% fewer
/// columns on synapse and cassandra) while keeping the time axis aligned across lanes.
const TIME_SLACK_COLS: usize = 2;

fn intervals_overlap(a_start: usize, a_end: usize, b_start: usize, b_end: usize) -> bool {
    a_start <= b_end && b_start <= a_end
}

pub fn compute_layout(
    arena: &CommitArena,
    graph: &ReconstructedGraph,
    visible_commits: &[bool],
) -> LayoutResult {
    let n = arena.commits.len();
    let num_c = graph.containers.len();

    let mut commit_col = vec![0usize; n];
    let mut commit_row = vec![0usize; n];
    let mut container_row = vec![0usize; num_c];
    let mut container_start_col = vec![0usize; num_c];
    let mut container_end_col = vec![0usize; num_c];

    if n == 0 || num_c == 0 {
        return LayoutResult {
            commit_col,
            commit_row,
            container_row,
            container_start_col,
            container_end_col,
            max_col: 0,
            max_row: 0,
        };
    }

    // 1. Columns in time order. Commits are placed in topological order, taking the earliest
    // (by committer time) whenever several are ready, and each gets its parents' columns + 1,
    // but never less than [`TIME_SLACK_COLS`] behind the newest column so far. So x follows time
    // across the whole map: commits made on the same day on a busy trunk and a quiet release
    // branch line up, and merges between long-lived branches are short links instead of
    // diagonals across years. (Longest-path columns, used before, let a quiet branch fall
    // thousands of columns behind a busy one.) Commits that don't depend on each other share
    // columns, which keeps the map compact.
    let mut pending: Vec<u32> = vec![0; n];
    let mut ready: BinaryHeap<Reverse<(i64, u32)>> = BinaryHeap::new();
    for (idx, c) in arena.commits.iter().enumerate() {
        if !visible_commits[idx] {
            continue;
        }
        pending[idx] = c.parents.iter().filter(|&&p| visible_commits[p as usize]).count() as u32;
        if pending[idx] == 0 {
            ready.push(Reverse((c.committer_time, idx as u32)));
        }
    }
    let mut max_col = 0usize;
    while let Some(Reverse((_, u))) = ready.pop() {
        let commit = &arena.commits[u as usize];
        let mut col = max_col.saturating_sub(TIME_SLACK_COLS);
        for &p in &commit.parents {
            if visible_commits[p as usize] {
                col = col.max(commit_col[p as usize] + 1);
            }
        }
        commit_col[u as usize] = col;
        max_col = max_col.max(col);
        for &child in &commit.children {
            if !visible_commits[child as usize] {
                continue;
            }
            pending[child as usize] -= 1;
            if pending[child as usize] == 0 {
                ready.push(Reverse((arena.commits[child as usize].committer_time, child)));
            }
        }
    }

    // 2. Compute container column spans over their visible commits
    let mut container_visible = vec![false; num_c];
    for (c_idx, c) in graph.containers.iter().enumerate() {
        let mut min_c = usize::MAX;
        let mut max_c = 0usize;
        let mut any = false;
        for &idx in &c.commit_indices {
            if visible_commits[idx as usize] {
                any = true;
                let col = commit_col[idx as usize];
                if col < min_c {
                    min_c = col;
                }
                if col > max_c {
                    max_c = col;
                }
            }
        }
        if any {
            container_visible[c_idx] = true;
            container_start_col[c_idx] = min_c;
            container_end_col[c_idx] = max_c;
        }
    }

    // 3. Trunks: the first (the default branch) on row 0, the others packed by their spans into
    // the rows below it, so release lines that follow each other in time share a row instead of
    // each reserving one across the whole history (vscode has 170+ `release/*` branches).
    let mut row_intervals: Vec<Vec<(usize, usize)>> = Vec::new();
    let trunks: Vec<usize> = (0..num_c)
        .filter(|&c_idx| graph.containers[c_idx].kind == BranchKind::Trunk && container_visible[c_idx])
        .collect();
    for (i, &c_idx) in trunks.iter().enumerate() {
        let span = (
            container_start_col[c_idx].saturating_sub(1),
            container_end_col[c_idx] + 1,
        );
        let row = if i == 0 {
            0
        } else {
            (1..)
                .find(|&r| {
                    row_intervals.get(r).is_none_or(|ivs: &Vec<(usize, usize)>| {
                        !ivs.iter().any(|&(s, e)| intervals_overlap(span.0, span.1, s, e))
                    })
                })
                .expect("an empty row exists")
        };
        while row_intervals.len() <= row {
            row_intervals.push(Vec::new());
        }
        row_intervals[row].push(span);
        container_row[c_idx] = row;
    }
    let next_trunk_row = row_intervals.len();

    // 4. Pack non-trunk containers greedily into rows >= next_trunk_row
    let mut non_trunks: Vec<usize> = (0..num_c)
        .filter(|&c_idx| graph.containers[c_idx].kind != BranchKind::Trunk && container_visible[c_idx])
        .collect();

    non_trunks.sort_by(|&a, &b| {
        container_start_col[a]
            .cmp(&container_start_col[b])
            .then_with(|| {
                let ts_a = arena.commits[graph.containers[a].commit_indices[0] as usize].committer_time;
                let ts_b = arena.commits[graph.containers[b].commit_indices[0] as usize].committer_time;
                ts_a.cmp(&ts_b)
            })
            .then_with(|| graph.containers[a].id.cmp(&graph.containers[b].id))
    });

    for c_idx in non_trunks {
        let pad_start = container_start_col[c_idx].saturating_sub(1);
        let pad_end = container_end_col[c_idx] + 1;

        let preferred_row = graph.containers[c_idx]
            .parent_container
            .filter(|&p| container_visible[p])
            .map(|p| container_row[p] + 1)
            .unwrap_or(next_trunk_row)
            .max(next_trunk_row);

        // Search outward from preferred_row, staying >= next_trunk_row
        let mut chosen_row = None;
        let max_search = row_intervals.len() + 1;
        for delta in 0..=max_search {
            let candidates = if delta == 0 {
                vec![preferred_row]
            } else {
                let mut v = Vec::with_capacity(2);
                v.push(preferred_row + delta);
                if preferred_row >= next_trunk_row + delta {
                    v.push(preferred_row - delta);
                }
                v
            };

            for r in candidates {
                if r < row_intervals.len() {
                    let overlaps = row_intervals[r]
                        .iter()
                        .any(|&(s, e)| intervals_overlap(pad_start, pad_end, s, e));
                    if !overlaps {
                        chosen_row = Some(r);
                        break;
                    }
                } else {
                    chosen_row = Some(r);
                    break;
                }
            }
            if chosen_row.is_some() {
                break;
            }
        }

        let r = chosen_row.unwrap_or(row_intervals.len());
        while row_intervals.len() <= r {
            row_intervals.push(Vec::new());
        }
        row_intervals[r].push((pad_start, pad_end));
        container_row[c_idx] = r;
    }

    // 5. Assign commit_row from owning container
    for (idx, owner_opt) in graph.commit_owner.iter().enumerate() {
        if let Some(c_idx) = owner_opt {
            commit_row[idx] = container_row[*c_idx];
        }
    }

    let max_row = row_intervals.len().saturating_sub(1);

    LayoutResult {
        commit_col,
        commit_row,
        container_row,
        container_start_col,
        container_end_col,
        max_col,
        max_row,
    }
}
