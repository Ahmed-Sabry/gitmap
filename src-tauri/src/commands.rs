use std::collections::HashMap;
use std::sync::{Arc, RwLock};

use tauri::{AppHandle, State};

use crate::engine::RepoEngine;
use crate::error::GitMapError;
use crate::models::{
    BranchChanges, BranchReview, ChangedFile, CommitDetails, FileDiff, GraphPayload, LineageInfo, RepoSummary, SearchHit,
    TimeWindow,
};
use crate::watcher::{start_watcher, RepoWatcher};

pub struct SessionEntry {
    pub engine: Arc<RwLock<RepoEngine>>,
    pub _watcher: Option<RepoWatcher>,
}

#[derive(Default)]
pub struct SessionManager {
    sessions: RwLock<HashMap<String, SessionEntry>>,
}

impl SessionManager {
    fn get_engine(&self, repo_id: &str) -> Result<Arc<RwLock<RepoEngine>>, GitMapError> {
        let guard = self.sessions.read().unwrap();
        guard
            .get(repo_id)
            .map(|entry| Arc::clone(&entry.engine))
            .ok_or_else(|| GitMapError::SessionNotFound(repo_id.to_string()))
    }
}

#[tauri::command]
pub async fn open_repository(
    app: AppHandle,
    state: State<'_, SessionManager>,
    path: String,
    trunk_patterns: Option<Vec<String>>,
) -> Result<RepoSummary, GitMapError> {
    let repo_id = path.clone();
    let path_clone = path.clone();
    let engine = tauri::async_runtime::spawn_blocking(move || {
        RepoEngine::open(repo_id, &path_clone, trunk_patterns, None)
    })
    .await
    .map_err(|e| GitMapError::GraphRead(e.to_string()))??;

    let summary = engine.summary();
    let engine_arc = Arc::new(RwLock::new(engine));
    let watcher = start_watcher(app, summary.repo_id.clone(), &path, Arc::clone(&engine_arc));

    let mut sessions = state.sessions.write().unwrap();
    sessions.insert(
        summary.repo_id.clone(),
        SessionEntry {
            engine: engine_arc,
            _watcher: watcher,
        },
    );

    Ok(summary)
}

#[tauri::command]
pub async fn get_graph(
    state: State<'_, SessionManager>,
    repo_id: String,
    window: TimeWindow,
) -> Result<GraphPayload, GitMapError> {
    let engine = state.get_engine(&repo_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let guard = engine.read().unwrap();
        Ok(guard.build_graph_payload(&window))
    })
    .await
    .map_err(|e| GitMapError::GraphRead(e.to_string()))?
}

#[tauri::command]
pub async fn get_lineage(
    state: State<'_, SessionManager>,
    repo_id: String,
    sha: String,
) -> Result<LineageInfo, GitMapError> {
    let engine = state.get_engine(&repo_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let guard = engine.read().unwrap();
        guard.get_lineage(&sha)
    })
    .await
    .map_err(|e| GitMapError::GraphRead(e.to_string()))?
}

#[tauri::command]
pub async fn get_commit_details(
    state: State<'_, SessionManager>,
    repo_id: String,
    sha: String,
) -> Result<CommitDetails, GitMapError> {
    let engine = state.get_engine(&repo_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let guard = engine.read().unwrap();
        guard.get_commit_details(&sha)
    })
    .await
    .map_err(|e| GitMapError::GraphRead(e.to_string()))?
}

#[tauri::command]
pub async fn get_changed_files(
    state: State<'_, SessionManager>,
    repo_id: String,
    sha: String,
) -> Result<Vec<ChangedFile>, GitMapError> {
    let engine = state.get_engine(&repo_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let guard = engine.read().unwrap();
        guard.get_changed_files(&sha)
    })
    .await
    .map_err(|e| GitMapError::GraphRead(e.to_string()))?
}

#[tauri::command]
pub async fn get_file_diff(
    state: State<'_, SessionManager>,
    repo_id: String,
    sha: String,
    path: String,
) -> Result<FileDiff, GitMapError> {
    let engine = state.get_engine(&repo_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let guard = engine.read().unwrap();
        guard.get_file_diff(&sha, &path)
    })
    .await
    .map_err(|e| GitMapError::GraphRead(e.to_string()))?
}

#[tauri::command]
pub async fn get_branch_review(
    state: State<'_, SessionManager>,
    repo_id: String,
    branch_id: String,
) -> Result<BranchReview, GitMapError> {
    let engine = state.get_engine(&repo_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let guard = engine.read().unwrap();
        guard.get_branch_review(&branch_id)
    })
    .await
    .map_err(|e| GitMapError::GraphRead(e.to_string()))?
}

#[tauri::command]
pub async fn get_branch_changes(
    state: State<'_, SessionManager>,
    repo_id: String,
    branch_id: String,
) -> Result<BranchChanges, GitMapError> {
    let engine = state.get_engine(&repo_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let guard = engine.read().unwrap();
        guard.get_branch_changes(&branch_id)
    })
    .await
    .map_err(|e| GitMapError::GraphRead(e.to_string()))?
}

#[tauri::command]
pub async fn get_branch_file_diff(
    state: State<'_, SessionManager>,
    repo_id: String,
    branch_id: String,
    path: String,
) -> Result<FileDiff, GitMapError> {
    let engine = state.get_engine(&repo_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let guard = engine.read().unwrap();
        guard.get_branch_file_diff(&branch_id, &path)
    })
    .await
    .map_err(|e| GitMapError::GraphRead(e.to_string()))?
}

#[tauri::command]
pub async fn search(
    state: State<'_, SessionManager>,
    repo_id: String,
    query: String,
    limit: Option<usize>,
) -> Result<Vec<SearchHit>, GitMapError> {
    let engine = state.get_engine(&repo_id)?;
    let max_hits = limit.unwrap_or(50);
    tauri::async_runtime::spawn_blocking(move || {
        let guard = engine.read().unwrap();
        Ok(guard.search(&query, max_hits))
    })
    .await
    .map_err(|e| GitMapError::GraphRead(e.to_string()))?
}

#[tauri::command]
pub async fn set_trunk_patterns(
    state: State<'_, SessionManager>,
    repo_id: String,
    patterns: Vec<String>,
) -> Result<RepoSummary, GitMapError> {
    let engine = state.get_engine(&repo_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = engine.write().unwrap();
        guard.set_trunk_patterns(patterns);
        Ok(guard.summary())
    })
    .await
    .map_err(|e| GitMapError::GraphRead(e.to_string()))?
}
