use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum GitMapError {
    #[error("Failed to open Git repository at '{0}': {1}")]
    RepositoryOpen(String, String),

    #[error("Failed to read Git commit graph: {0}")]
    GraphRead(String),

    #[error("Repository session '{0}' not found")]
    SessionNotFound(String),

    #[error("Commit '{0}' not found")]
    CommitNotFound(String),

    #[error("Branch '{0}' not found")]
    BranchNotFound(String),

    #[error("Failed to compute diff: {0}")]
    DiffError(String),
}

impl Serialize for GitMapError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}
