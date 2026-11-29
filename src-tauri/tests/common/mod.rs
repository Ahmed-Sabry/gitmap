// Each integration test file compiles its own copy of this module and uses a different subset.
#![allow(dead_code)]

use std::path::{Path, PathBuf};
use std::process::Command;
use tempfile::TempDir;

/// Deterministic Git repository builder for integration tests.
/// Uses fixed author/committer identities and incrementing timestamps so
/// commit SHAs and ordering are reproducible across runs.
pub struct FixtureRepo {
    pub dir: TempDir,
    /// The repository's working tree: the tempdir itself, or a named folder inside it.
    root: PathBuf,
    tick: i64,
}

impl FixtureRepo {
    pub fn new() -> Self {
        let dir = TempDir::new().expect("create tempdir");
        let root = dir.path().to_path_buf();
        Self::init(dir, root)
    }

    /// A repository in a folder called `name`, so its repository name is predictable.
    pub fn new_named(name: &str) -> Self {
        let dir = TempDir::new().expect("create tempdir");
        let root = dir.path().join(name);
        std::fs::create_dir_all(&root).expect("create repo folder");
        Self::init(dir, root)
    }

    fn init(dir: TempDir, root: PathBuf) -> Self {
        let repo = Self {
            dir,
            root,
            tick: 1_700_000_000,
        };
        repo.git(&["init", "-b", "main"]);
        repo.git(&["config", "user.name", "Test Author"]);
        repo.git(&["config", "user.email", "test@gitmap.dev"]);
        repo
    }

    pub fn path(&self) -> &Path {
        self.root.as_path()
    }

    pub fn path_str(&self) -> String {
        self.root.as_path().to_string_lossy().to_string()
    }

    pub fn git(&self, args: &[&str]) -> String {
        let output = Command::new("git")
            .current_dir(self.root.as_path())
            .args(args)
            .output()
            .expect("run git command");
        if !output.status.success() {
            panic!(
                "git {:?} failed:\nstdout: {}\nstderr: {}",
                args,
                String::from_utf8_lossy(&output.stdout),
                String::from_utf8_lossy(&output.stderr)
            );
        }
        String::from_utf8_lossy(&output.stdout).trim().to_string()
    }

    pub fn commit_file(&mut self, rel_path: &str, content: &str, message: &str) -> String {
        self.tick += 60;
        let full_path: PathBuf = self.root.as_path().join(rel_path);
        if let Some(parent) = full_path.parent() {
            std::fs::create_dir_all(parent).expect("create parent dirs");
        }
        std::fs::write(&full_path, content).expect("write file");
        self.git(&["add", rel_path]);
        let ts = format!("{} +0000", self.tick);
        let output = Command::new("git")
            .current_dir(self.root.as_path())
            .env("GIT_AUTHOR_DATE", &ts)
            .env("GIT_COMMITTER_DATE", &ts)
            .args(["commit", "-m", message])
            .output()
            .expect("git commit");
        assert!(
            output.status.success(),
            "git commit failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        self.git(&["rev-parse", "HEAD"])
    }

    pub fn branch(&self, name: &str) {
        self.git(&["checkout", "-b", name]);
    }

    pub fn checkout(&self, target: &str) {
        self.git(&["checkout", target]);
    }

    pub fn merge_no_ff(&mut self, branch: &str, message: &str) -> String {
        self.merge_many(&[branch], message)
    }

    /// `git merge --no-ff` of one or more branches (several make an octopus merge).
    pub fn merge_many(&mut self, branches: &[&str], message: &str) -> String {
        self.tick += 60;
        let ts = format!("{} +0000", self.tick);
        let output = Command::new("git")
            .current_dir(self.root.as_path())
            .env("GIT_AUTHOR_DATE", &ts)
            .env("GIT_COMMITTER_DATE", &ts)
            .args(["merge", "--no-ff", "-m", message])
            .args(branches)
            .output()
            .expect("git merge");
        assert!(
            output.status.success(),
            "git merge failed: {}",
            String::from_utf8_lossy(&output.stderr)
        );
        self.git(&["rev-parse", "HEAD"])
    }

    pub fn delete_branch(&self, branch: &str) {
        self.git(&["branch", "-D", branch]);
    }

    pub fn tag(&self, name: &str) {
        self.git(&["tag", name]);
    }

    pub fn tick_advance(&mut self, seconds: i64) {
        self.tick += seconds;
    }

    pub fn tick(&self) -> i64 {
        self.tick
    }
}
