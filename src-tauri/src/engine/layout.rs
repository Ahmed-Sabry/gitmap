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

    // 1. Longest-path topological column assignment on visible commits
    let mut max_col = 0usize;
    for &u in &arena.topo_order {
        if !visible_commits[u as usize] {
            continue;
        }
        let mut col = 0usize;
        for &p in &arena.commits[u as usize].parents {
            if visible_commits[p as usize] {
                col = col.max(commit_col[p as usize] + 1);
            }
        }
        commit_col[u as usize] = col;
        if col > max_col {
            max_col = col;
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

    // 3. Assign fixed top rows to visible Trunks
    let mut row_intervals: Vec<Vec<(usize, usize)>> = Vec::new();
    let mut next_trunk_row = 0usize;
    for (c_idx, c) in graph.containers.iter().enumerate() {
        if c.kind == BranchKind::Trunk && container_visible[c_idx] {
            container_row[c_idx] = next_trunk_row;
            while row_intervals.len() <= next_trunk_row {
                row_intervals.push(Vec::new());
            }
            row_intervals[next_trunk_row].push((
                container_start_col[c_idx].saturating_sub(1),
                container_end_col[c_idx] + 1,
            ));
            next_trunk_row += 1;
        }
    }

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
