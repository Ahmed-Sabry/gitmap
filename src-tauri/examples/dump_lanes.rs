//! Dumps the engine's lanes as JSON, for checking them against git (see
//! `scripts/validate_engine.py`).
//!
//! ```text
//! cargo run --release --example dump_lanes -- <repo-path> > lanes.json
//! ```
//!
//! Every lane gets its kind, status, refs, tip, fork commit, parent lane, commit count and
//! outgoing merge edges; trunk and live lanes also list their commits (oldest first), so a
//! checker can see exactly which history each lane claimed.

use gitmap_lib::engine::RepoEngine;
use gitmap_lib::models::BranchKind;
use serde_json::{Value, json};

fn main() {
    let path = std::env::args()
        .nth(1)
        .expect("usage: dump_lanes <repo-path>");
    let t = std::time::Instant::now();
    let engine = RepoEngine::open("dump".into(), &path, None, None).expect("open repository");
    let open_ms = t.elapsed().as_secs_f64() * 1000.0;
    let arena = &engine.arena;
    let graph = &engine.reconstructed;
    let sha = |idx: u32| arena.commits[idx as usize].sha.clone();

    let lanes: Vec<Value> = graph
        .containers
        .iter()
        .enumerate()
        .map(|(c_idx, c)| {
            let edges: Vec<Value> = graph
                .edges
                .iter()
                .filter(|e| e.from_container == c_idx && e.to_container != c_idx)
                .map(|e| {
                    json!({
                        "to": graph.containers[e.to_container].id,
                        "merge": sha(e.merge_commit_idx),
                        "source_tip": sha(e.source_tip_idx),
                        "type": format!("{:?}", e.merge_type),
                        "inferred": e.is_inferred,
                    })
                })
                .collect();
            let full = matches!(c.kind, BranchKind::Trunk | BranchKind::Live);
            json!({
                "id": c.id,
                "name": c.display_name,
                "kind": format!("{:?}", c.kind),
                "status": format!("{:?}", c.status),
                "refs": c.refs,
                "tip": sha(c.tip_commit_idx),
                "fork": c.fork_commit_idx.map(sha),
                "parent": c.parent_container.map(|p| graph.containers[p].id.clone()),
                "count": c.commit_indices.len(),
                "first": c.commit_indices.first().map(|&i| sha(i)),
                "commits": if full { c.commit_indices.iter().map(|&i| sha(i)).collect::<Vec<_>>() } else { Vec::new() },
                "direct_merge": c.direct_merge_commit_idx.map(sha),
                "target": c.target_container.map(|t| graph.containers[t].id.clone()),
                "edges_out": edges,
            })
        })
        .collect();

    let out = json!({
        "repo": path,
        "commits": arena.commits.len(),
        "open_ms": open_ms,
        "lanes": lanes,
    });
    println!("{}", serde_json::to_string(&out).expect("serialize"));
}
