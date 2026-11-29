pub mod commands;
pub mod engine;
pub mod error;
pub mod models;
pub mod portable;
pub mod watcher;

use commands::SessionManager;
use tauri::utils::config::AppDirectoriesOverride;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut context = tauri::generate_context!();
    if let Some(data_dir) = portable::data_dir() {
        context.config_mut().app.app_directories_override =
            Some(AppDirectoriesOverride::Root(data_dir));
    }

    tauri::Builder::default()
        .manage(SessionManager::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_store::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            commands::open_repository,
            commands::get_graph,
            commands::get_lineage,
            commands::get_commit_details,
            commands::get_changed_files,
            commands::get_branch_review,
            commands::get_branch_changes,
            commands::get_branch_file_diff,
            commands::get_file_diff,
            commands::search,
            commands::set_trunk_patterns,
        ])
        .run(context)
        .expect("error while running GitMap application");
}
