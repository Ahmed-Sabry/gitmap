//! Times each stage of opening a repository and building the graph payload.
//!
//! ```text
//! cargo run --release --example bench_load -- <repo-path> [runs]
//! ```
//!
//! Reports the median over `runs` (default 5) for: opening the repository, loading the commit
//! arena, branch reconstruction, merge classification, finding branches merged without a merge
//! commit (contained, squashed, rebased), building the `get_graph` payload (which
//! includes layout) and serializing it to JSON, for the full history and for a 3-month window.
//! This covers the Rust side of the PRD §10 targets; IPC transfer and frontend decoding and
//! rendering come on top.

use std::time::{Duration, Instant};

use gitmap_lib::engine::classify::classify_graph;
use gitmap_lib::engine::graph_payload;
use gitmap_lib::engine::integration::detect_integrations;
use gitmap_lib::engine::loader::{load_from_repo, open_repo};
use gitmap_lib::engine::reconstruct::reconstruct_branches;
use gitmap_lib::engine::trunk::default_trunk_patterns;
use gitmap_lib::engine::RepoEngine;
use gitmap_lib::models::TimeWindow;

fn now_ts() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn median(mut samples: Vec<Duration>) -> Duration {
    samples.sort();
    samples[samples.len() / 2]
}

fn ms(d: Duration) -> String {
    format!("{:>9.1} ms", d.as_secs_f64() * 1000.0)
}

fn main() {
    let mut args = std::env::args().skip(1);
    let path = args.next().expect("usage: bench_load <repo-path> [runs]");
    let runs: usize = args.next().map(|r| r.parse().expect("runs must be a number")).unwrap_or(5);
    let patterns = default_trunk_patterns();
    let windows = [("all", TimeWindow::All), ("3 months", TimeWindow::Months3)];

    let stage_names = [
        "open repository",
        "load commit arena",
        "reconstruct branches",
        "classify merges",
        "find squash/rebase merges",
    ];
    let mut stages: Vec<Vec<Duration>> = vec![Vec::new(); stage_names.len()];
    let mut payload_build: Vec<Vec<Duration>> = vec![Vec::new(); windows.len()];
    let mut payload_json: Vec<Vec<Duration>> = vec![Vec::new(); windows.len()];
    let mut totals = Vec::new();
    let mut shape = None;

    for _ in 0..runs {
        let t = Instant::now();
        let repo = open_repo(&path).expect("open repository");
        stages[0].push(t.elapsed());

        let t = Instant::now();
        let arena = load_from_repo(&repo, &path, None).expect("load commits");
        stages[1].push(t.elapsed());

        let t = Instant::now();
        let mut graph = reconstruct_branches(&arena, &patterns);
        stages[2].push(t.elapsed());

        let t = Instant::now();
        let mut merge_types = classify_graph(&arena, &mut graph, now_ts());
        stages[3].push(t.elapsed());

        let t = Instant::now();
        detect_integrations(&repo, &arena, &mut graph, &mut merge_types);
        stages[4].push(t.elapsed());

        let mut sizes = Vec::new();
        for (i, (_, window)) in windows.iter().enumerate() {
            let t = Instant::now();
            let payload = graph_payload("bench", &arena, &graph, &merge_types, window);
            payload_build[i].push(t.elapsed());

            let t = Instant::now();
            let json = serde_json::to_vec(&payload).expect("serialize payload");
            payload_json[i].push(t.elapsed());
            sizes.push((payload.window_commits, payload.branches.len(), json.len()));
        }
        if std::env::var_os("BENCH_LANES").is_some() && shape.is_none() {
            for c in graph.containers.iter().filter(|c| c.kind != gitmap_lib::models::BranchKind::Ghost) {
                let parent = c.parent_container.map_or("-", |p| graph.containers[p].display_name.as_str());
                println!("{:?} {:?} {} ({} commits, from {parent})", c.kind, c.status, c.display_name, c.commit_indices.len());
            }
        }
        shape = Some((arena.commits.len(), graph.containers.len(), sizes));

        // What `open_repository` does in the app, end to end.
        let t = Instant::now();
        let engine = RepoEngine::open("bench".into(), &path, None, None).expect("engine open");
        totals.push(t.elapsed());
        drop(engine);
    }

    let (commits, lanes, sizes) = shape.expect("at least one run");
    println!("{path}");
    println!("{commits} commits, {lanes} lanes, median of {runs} runs\n");
    for (name, samples) in stage_names.iter().zip(&stages) {
        println!("  {name:<28}{}", ms(median(samples.clone())));
    }
    println!("  {:<28}{}", "open_repository (total)", ms(median(totals)));
    for (i, (label, _)) in windows.iter().enumerate() {
        let (window_commits, window_lanes, bytes) = sizes[i];
        println!(
            "\n  get_graph [{label}]: {window_commits} commits, {window_lanes} lanes, {:.2} MB JSON",
            bytes as f64 / 1_048_576.0
        );
        println!("    {:<26}{}", "build payload + layout", ms(median(payload_build[i].clone())));
        println!("    {:<26}{}", "serialize JSON", ms(median(payload_json[i].clone())));
    }
}
