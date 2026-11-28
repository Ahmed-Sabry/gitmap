use crate::engine;
use crate::error::GitMapError;
use crate::models::RepositoryGraph;

const DEFAULT_MAX_COMMITS: usize = 500;

#[tauri::command]
pub fn open_repository(path: String) -> Result<RepositoryGraph, GitMapError> {
    engine::parse_repository(&path, DEFAULT_MAX_COMMITS)
}
