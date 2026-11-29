//! Portable mode: when a `portable.txt` file sits next to the executable, GitMap keeps its
//! settings and webview data in a `data` folder beside it instead of the user's profile.
//!
//! The portable zip built by the release workflow ships the marker file; installed copies have
//! none and are unaffected.

use std::path::{Path, PathBuf};

const MARKER_FILE: &str = "portable.txt";
const DATA_DIR: &str = "data";

/// The data folder of this copy of GitMap when it runs in portable mode.
pub fn data_dir() -> Option<PathBuf> {
    let exe = std::env::current_exe().ok()?;
    data_dir_beside(exe.parent()?)
}

fn data_dir_beside(exe_dir: &Path) -> Option<PathBuf> {
    exe_dir.join(MARKER_FILE).is_file().then(|| exe_dir.join(DATA_DIR))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn marker_file_turns_portable_mode_on() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(data_dir_beside(dir.path()), None);

        std::fs::write(dir.path().join(MARKER_FILE), "").unwrap();
        assert_eq!(data_dir_beside(dir.path()), Some(dir.path().join(DATA_DIR)));
    }
}
