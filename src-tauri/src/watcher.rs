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
            if let Ok(mut guard) = engine.write()
                && guard.reload(None).is_ok()
            {
                let _ = app.emit("repo-changed", repo_id.clone());
            }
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
