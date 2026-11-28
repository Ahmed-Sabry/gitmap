pub mod commands;
pub mod engine;
pub mod error;
pub mod models;
pub mod watcher;

use commands::SessionManager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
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
            commands::get_file_diff,
            commands::search,
            commands::set_trunk_patterns,
        ])
        .run(tauri::generate_context!())
        .expect("error while running GitMap application");
}
