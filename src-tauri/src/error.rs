use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum GitMapError {
    #[error("Failed to open Git repository at '{0}': {1}")]
    RepositoryOpen(String, String),

    #[error("Failed to read Git commit graph: {0}")]
    GraphRead(String),
}

impl Serialize for GitMapError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        serializer.serialize_str(&self.to_string())
    }
}
