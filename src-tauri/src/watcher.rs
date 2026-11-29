use std::path::Path;
use std::sync::{Arc, RwLock};
use std::time::Duration;

use notify::RecursiveMode;
use notify_debouncer_full::{new_debouncer, DebounceEventResult, Debouncer, RecommendedCache};
use tauri::{AppHandle, Emitter};

use crate::engine::RepoEngine;

pub struct RepoWatcher {
    _debouncer: Debouncer<notify::RecommendedWatcher, RecommendedCache>,
}

pub fn start_watcher(
    app: AppHandle,
    repo_id: String,
    repo_path: &str,
    engine: Arc<RwLock<RepoEngine>>,
) -> Option<RepoWatcher> {
    let repo = gix::open(Path::new(repo_path)).ok()?;
    let git_dir = repo.git_dir().to_path_buf();

    let mut debouncer = new_debouncer(
        Duration::from_millis(350),
        None,
        move |res: DebounceEventResult| {
            let Ok(events) = res else {
                return;
            };
            let relevant = events.iter().any(|ev| {
                ev.paths.iter().any(|p| {
                    let s = p.to_string_lossy();
                    !s.ends_with(".lock")
                        && (s.ends_with("HEAD")
                            || s.contains("/refs/")
                            || s.contains("\\refs\\")
                            || s.ends_with("packed-refs"))
                })
            });
            if !relevant {
                return;
            }
            // Snapshot the settings under a short read lock, rebuild without holding any lock,
            // then swap. Holding the write lock for the whole reload would stall every query.
            let params = match engine.read() {
                // Ref files get touched without moving (checkout of the same commit, gc,
                // fetch with nothing new): skip the full reload in that case.
                Ok(guard) if !guard.refs_changed() => return,
                Ok(guard) => (
                    guard.repo_id.clone(),
                    guard.arena.repo_path.clone(),
                    guard.trunk_patterns.clone(),
                    guard.max_commits,
                ),
                Err(_) => return,
            };
            let (id, path, patterns, max_commits) = params;
            let Ok(mut fresh) = RepoEngine::open(id, &path, Some(patterns.clone()), max_commits)
            else {
                return;
            };
            let Ok(mut guard) = engine.write() else {
                return;
            };
            // Trunk patterns may have changed while we were loading; honour the newer ones.
            if guard.trunk_patterns != patterns {
                fresh.set_trunk_patterns(guard.trunk_patterns.clone());
            }
            *guard = fresh;
            drop(guard);
            let _ = app.emit("repo-changed", repo_id.clone());
        },
    )
    .ok()?;

    let refs_dir = git_dir.join("refs");
    if refs_dir.exists() {
        let _ = debouncer.watch(&refs_dir, RecursiveMode::Recursive);
    }
    let head_file = git_dir.join("HEAD");
    if head_file.exists() {
        let _ = debouncer.watch(&head_file, RecursiveMode::NonRecursive);
    }
    let packed_refs = git_dir.join("packed-refs");
    if packed_refs.exists() {
        let _ = debouncer.watch(&packed_refs, RecursiveMode::NonRecursive);
    }

    Some(RepoWatcher {
        _debouncer: debouncer,
    })
}
