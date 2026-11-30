//! Serves the real GitMap engine over HTTP for the browser UI tests (`e2e/`).
//!
//! ```text
//! cargo run --example e2e_server -- [port]
//! ```
//!
//! The UI runs in a plain browser during the tests, where Tauri's IPC does not exist. The e2e
//! build replaces `invoke` with a POST to `/invoke/<command>` on this server, which answers
//! from a real `RepoEngine`, so the tests exercise the engine's actual output instead of
//! hand-written JSON.
//!
//! The fixture repositories are built deterministically at startup (fixed authors and
//! timestamps, so SHAs are stable) and opened by virtual paths such as `/fixtures/showcase`.
//! Other endpoints:
//! - `POST /reset` closes every session and rebuilds the `live` fixture (test isolation).
//! - `POST /fixture/<name>/commit` adds a commit to a fixture repo (live reload tests).
//! - `POST /delay` (`{"command": "get_graph", "ms": 800}`) slows a command, for loading states.
//! - `GET /health` answers once the fixtures are built.

#[path = "../tests/common/mod.rs"]
mod common;

use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex};

use common::FixtureRepo;
use gitmap_lib::engine::RepoEngine;
use gitmap_lib::models::TimeWindow;
use serde_json::{Value, json};

const FIXTURE_PREFIX: &str = "/fixtures/";
/// Staleness is measured against this fixed time, about a week after the showcase's last
/// commit; the abandoned experiment is ~120 days older (the stale threshold is 90 days).
const REFERENCE_TS: i64 = 1_711_000_000;

struct Fixture {
    repo: FixtureRepo,
}

struct State {
    fixtures: HashMap<String, Fixture>,
    sessions: HashMap<String, RepoEngine>,
}

type Shared = Arc<Mutex<State>>;

fn main() {
    let port: u16 = std::env::args()
        .nth(1)
        .map(|p| p.parse().expect("port must be a number"))
        .unwrap_or(1430);

    let mut fixtures = HashMap::new();
    fixtures.insert(
        "showcase".to_string(),
        Fixture {
            repo: build_showcase(),
        },
    );
    fixtures.insert("live".to_string(), Fixture { repo: build_live() });
    fixtures.insert(
        "merge-down".to_string(),
        Fixture {
            repo: build_merge_down(),
        },
    );
    fixtures.insert(
        "many-branches".to_string(),
        Fixture {
            repo: build_many_branches(230),
        },
    );
    let state: Shared = Arc::new(Mutex::new(State {
        fixtures,
        sessions: HashMap::new(),
    }));

    let listener = TcpListener::bind(("127.0.0.1", port)).expect("bind e2e server port");
    eprintln!("e2e engine server listening on http://127.0.0.1:{port}");
    for stream in listener.incoming() {
        let Ok(stream) = stream else { continue };
        let state = Arc::clone(&state);
        std::thread::spawn(move || {
            if let Err(e) = handle(stream, &state) {
                eprintln!("e2e server: {e}");
            }
        });
    }
}

// ---------------------------------------------------------------------------------------------
// Fixtures

/// A branch that takes merges from its parent and from a sibling: `x` leaves main, main moves on
/// and is merged down into `x`, and `y` is merged into `x` as well.
fn build_merge_down() -> FixtureRepo {
    let mut r = FixtureRepo::new_named("merge-down");
    // Recent against REFERENCE_TS, so no lane is stale.
    r.tick_advance(126 * 86_400);
    r.commit_file("a.txt", "0\n", "Initial commit");
    r.commit_file("a.txt", "1\n", "Set up the project");
    r.branch("x");
    r.commit_file("x.txt", "1\n", "Start x");
    r.commit_file("x.txt", "2\n", "More x");
    r.commit_file("x.txt", "3\n", "Third x commit");
    r.checkout("main");
    r.commit_file("a.txt", "2\n", "Main moves on");
    r.branch("y");
    r.commit_file("y.txt", "1\n", "Start y");
    r.commit_file("y.txt", "2\n", "Finish y");
    r.checkout("main");
    r.commit_file("a.txt", "3\n", "Main moves on again");
    r.checkout("x");
    r.merge_no_ff("main", "Merge branch 'main' into x");
    r.commit_file("x.txt", "4\n", "x after the merge down");
    r.merge_no_ff("y", "Merge branch 'y' into x");
    r.commit_file("x.txt", "5\n", "x after taking y");
    r.checkout("main");
    r.commit_file("a.txt", "4\n", "Main keeps going");
    r
}

/// One repository with every lane kind and merge kind the UI distinguishes.
fn build_showcase() -> FixtureRepo {
    let mut r = FixtureRepo::new_named("showcase");
    r.commit_file(
        "README.md",
        "# Showcase\n\nA fixture repository for GitMap's UI tests.\n",
        "Initial commit",
    );
    r.commit_file(
        "src/app.ts",
        "export function main() {\n  console.log(\"hello\");\n}\n",
        "Add application entry point",
    );

    // A long-abandoned experiment: stale and never merged.
    r.branch("experiment/old-idea");
    r.commit_file(
        "src/experiment.ts",
        "export const idea = 1;\n",
        "Try a different rendering approach",
    );
    r.checkout("main");
    r.tick_advance(120 * 86_400);

    // A pull request merged and then deleted: a ghost lane named from the merge message.
    r.branch("feature/login");
    r.commit_file(
        "src/login.ts",
        "export function login() {}\n",
        "Add login form",
    );
    r.commit_file(
        "src/login.ts",
        "export function login(user: string) {\n  return user.length > 0;\n}\n",
        "Validate the user name\n\nThe form used to accept an empty name.\n\n- trim whitespace first\n- reject empty input\n\n    if (!user) return false;\n",
    );
    r.checkout("main");
    r.commit_file("docs/guide.md", "# Guide\n", "Write the user guide");
    r.merge_no_ff(
        "feature/login",
        "Merge pull request #12 from acme/feature/login",
    );
    r.delete_branch("feature/login");
    r.tag("v1.0.0");

    // A feature that synced main back in before merging, and still exists.
    r.branch("feature/search");
    r.commit_file(
        "src/search.ts",
        "export const search = () => [];\n",
        "Add search",
    );
    r.checkout("main");
    r.commit_file(
        "src/app.ts",
        "export function main() {\n  console.log(\"hello, world\");\n}\n",
        "Greet the world",
    );
    r.checkout("feature/search");
    r.merge_no_ff("main", "Merge branch 'main' into feature/search");
    r.commit_file(
        "src/search.ts",
        &(0..40)
            .map(|i| format!("export const result{i} = {i};\n"))
            .collect::<String>(),
        "Return search results",
    );
    r.checkout("main");
    r.merge_no_ff("feature/search", "Merge branch 'feature/search'");

    // The same short-lived branch name used twice, both deleted: the index groups them.
    for (i, fix) in ["Fix a typo in the guide", "Fix another typo in the guide"].iter().enumerate() {
        r.branch("fix/typo");
        r.commit_file("docs/guide.md", &format!("# Guide{}\n", "!".repeat(i + 1)), fix);
        r.checkout("main");
        r.merge_no_ff("fix/typo", "Merge branch 'fix/typo'");
        r.delete_branch("fix/typo");
    }

    // Release branch, part of the trunk.
    r.branch("release/1.1");
    r.commit_file(
        "CHANGELOG.md",
        "## 1.1\n\n- Search\n- Login\n",
        "Prepare release 1.1",
    );
    r.checkout("main");

    // Work in progress, recent and unmerged.
    r.branch("feature/dashboard");
    r.commit_file(
        "src/dashboard.ts",
        "export const widgets = [];\n",
        "Sketch the dashboard",
    );
    r.commit_file(
        "src/dashboard.ts",
        "export const widgets = [\"commits\"];\n",
        "Add a commits widget",
    );
    r.commit_file(
        "src/dashboard.ts",
        "export const widgets = [\"commits\", \"branches\"];\n",
        "Add a branches widget",
    );
    r.commit_file(
        "src/dashboard.css",
        ".widget {\n  padding: 8px;\n}\n",
        "Style the widgets",
    );
    r.checkout("main");
    r.commit_file(
        "README.md",
        "# Showcase\n\nA fixture repository for GitMap's UI tests.\n\nSee docs/guide.md.\n",
        "Link the guide from the README",
    );
    r
}

/// A small repository the live-reload tests add commits to; rebuilt by `POST /reset`.
fn build_live() -> FixtureRepo {
    let mut r = FixtureRepo::new_named("live");
    r.commit_file("README.md", "# Live\n", "Initial commit");
    r.branch("feature/watch");
    r.commit_file("watch.txt", "1\n", "Start watching");
    r.checkout("main");
    r.merge_no_ff("feature/watch", "Merge branch 'feature/watch'");
    r
}

/// Enough merged branches to page the branch index ("Show more" appears past 200 rows).
fn build_many_branches(count: usize) -> FixtureRepo {
    let mut r = FixtureRepo::new_named("many-branches");
    r.commit_file("README.md", "# Many branches\n", "Initial commit");
    for i in 0..count {
        let name = format!("topic/{i:03}");
        r.branch(&name);
        r.commit_file(
            &format!("topics/{i:03}.txt"),
            &format!("{i}\n"),
            &format!("Work on topic {i}"),
        );
        r.checkout("main");
        r.merge_no_ff(&name, &format!("Merge branch '{name}'"));
    }
    r
}

// ---------------------------------------------------------------------------------------------
// HTTP

fn handle(mut stream: TcpStream, state: &Shared) -> std::io::Result<()> {
    let mut reader = BufReader::new(stream.try_clone()?);
    let mut request_line = String::new();
    reader.read_line(&mut request_line)?;
    let mut parts = request_line.split_whitespace();
    let method = parts.next().unwrap_or("").to_string();
    let path = parts.next().unwrap_or("").to_string();

    let mut content_length = 0usize;
    loop {
        let mut line = String::new();
        if reader.read_line(&mut line)? == 0 || line == "\r\n" || line == "\n" {
            break;
        }
        if let Some((k, v)) = line.split_once(':')
            && k.trim().eq_ignore_ascii_case("content-length")
        {
            content_length = v.trim().parse().unwrap_or(0);
        }
    }
    let mut body = vec![0u8; content_length];
    reader.read_exact(&mut body)?;

    let (status, payload) = if method == "OPTIONS" {
        (204, Value::Null)
    } else {
        let args: Value = if body.is_empty() {
            json!({})
        } else {
            serde_json::from_slice(&body).unwrap_or(json!({}))
        };
        route(&method, &path, args, state)
    };

    let body = if status == 204 {
        String::new()
    } else {
        payload.to_string()
    };
    let reason = match status {
        200 => "OK",
        204 => "No Content",
        404 => "Not Found",
        _ => "Bad Request",
    };
    write!(
        stream,
        "HTTP/1.1 {status} {reason}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\
         Access-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\n\
         Access-Control-Allow-Headers: content-type\r\nConnection: close\r\n\r\n{body}",
        body.len()
    )?;
    stream.flush()
}

/// Artificial latency per command (`POST /delay`), so tests can watch loading states.
static DELAYS: Mutex<Option<HashMap<String, u64>>> = Mutex::new(None);

fn route(method: &str, path: &str, args: Value, state: &Shared) -> (u16, Value) {
    if method == "POST" && path == "/delay" {
        let command = args["command"].as_str().unwrap_or("").to_string();
        let ms = args["ms"].as_u64().unwrap_or(0);
        DELAYS.lock().unwrap().get_or_insert_with(HashMap::new).insert(command, ms);
        return (200, json!("ok"));
    }
    if let Some(command) = path.strip_prefix("/invoke/") {
        let ms = DELAYS
            .lock()
            .unwrap()
            .as_ref()
            .and_then(|d| d.get(command).copied())
            .unwrap_or(0);
        if ms > 0 {
            std::thread::sleep(std::time::Duration::from_millis(ms));
        }
    }
    let mut st = state.lock().unwrap();
    if method == "GET" && path == "/health" {
        return (200, json!("ok"));
    }
    if method == "POST" && path == "/reset" {
        st.sessions.clear();
        *DELAYS.lock().unwrap() = None;
        st.fixtures.insert("live".to_string(), Fixture { repo: build_live() });
        return (200, json!("ok"));
    }
    if let Some(rest) = path.strip_prefix("/fixture/")
        && let Some(name) = rest.strip_suffix("/commit")
    {
        let Some(fixture) = st.fixtures.get_mut(name) else {
            return (404, json!(format!("no fixture '{name}'")));
        };
        let file = args["file"].as_str().unwrap_or("live.txt").to_string();
        let message = args["message"]
            .as_str()
            .unwrap_or("Live commit")
            .to_string();
        let sha = fixture
            .repo
            .commit_file(&file, &format!("{message}\n"), &message);
        return (200, json!(sha));
    }
    if let Some(command) = path.strip_prefix("/invoke/") {
        return match invoke(&mut st, command, &args) {
            Ok(v) => (200, v),
            Err(e) => (400, json!(e)),
        };
    }
    (404, json!(format!("no route {method} {path}")))
}

fn str_arg<'a>(args: &'a Value, key: &str) -> Result<&'a str, String> {
    args[key]
        .as_str()
        .ok_or_else(|| format!("missing argument '{key}'"))
}

fn to_json<T: serde::Serialize>(v: T) -> Result<Value, String> {
    serde_json::to_value(v).map_err(|e| e.to_string())
}

fn invoke(st: &mut State, command: &str, args: &Value) -> Result<Value, String> {
    if command == "open_repository" {
        let path = str_arg(args, "path")?.to_string();
        let patterns: Option<Vec<String>> =
            serde_json::from_value(args["trunkPatterns"].clone()).map_err(|e| e.to_string())?;
        let name = path.strip_prefix(FIXTURE_PREFIX).unwrap_or("");
        let engine = match st.fixtures.get(name) {
            Some(fixture) => {
                let real = fixture.repo.path_str();
                RepoEngine::open_at(path.clone(), &real, patterns, None, Some(REFERENCE_TS))
            }
            // Real repositories by absolute path, for looking at the map on large histories
            // (`GITMAP_E2E_REAL_REPOS=1`); the test suite only ever opens fixtures.
            None if std::env::var_os("GITMAP_E2E_REAL_REPOS").is_some() && path.starts_with('/') => {
                RepoEngine::open(path.clone(), &path, patterns, None)
            }
            None => {
                return Err(format!(
                    "Failed to open Git repository at '{path}': not a git repository"
                ));
            }
        }
        .map_err(|e| e.to_string())?;
        let mut summary = to_json(engine.summary())?;
        summary["repo_path"] = json!(path);
        st.sessions.insert(path, engine);
        return Ok(summary);
    }

    let repo_id = str_arg(args, "repoId")?;
    let engine = st
        .sessions
        .get_mut(repo_id)
        .ok_or_else(|| format!("Repository session '{repo_id}' not found"))?;
    match command {
        "get_graph" => {
            let window: TimeWindow =
                serde_json::from_value(args["window"].clone()).map_err(|e| e.to_string())?;
            to_json(engine.build_graph_payload(&window))
        }
        "get_lineage" => to_json(
            engine
                .get_lineage(str_arg(args, "sha")?)
                .map_err(|e| e.to_string())?,
        ),
        "get_commit_details" => to_json(
            engine
                .get_commit_details(str_arg(args, "sha")?)
                .map_err(|e| e.to_string())?,
        ),
        "get_changed_files" => to_json(
            engine
                .get_changed_files(str_arg(args, "sha")?)
                .map_err(|e| e.to_string())?,
        ),
        "get_file_diff" => to_json(
            engine
                .get_file_diff(str_arg(args, "sha")?, str_arg(args, "path")?)
                .map_err(|e| e.to_string())?,
        ),
        "get_branch_review" => to_json(
            engine
                .get_branch_review(str_arg(args, "branchId")?)
                .map_err(|e| e.to_string())?,
        ),
        "get_branch_changes" => to_json(
            engine
                .get_branch_changes(str_arg(args, "branchId")?)
                .map_err(|e| e.to_string())?,
        ),
        "get_branch_file_diff" => to_json(
            engine
                .get_branch_file_diff(str_arg(args, "branchId")?, str_arg(args, "path")?)
                .map_err(|e| e.to_string())?,
        ),
        "search" => {
            let limit = args["limit"].as_u64().unwrap_or(50) as usize;
            to_json(engine.search(str_arg(args, "query")?, limit))
        }
        "set_trunk_patterns" => {
            let patterns: Vec<String> =
                serde_json::from_value(args["patterns"].clone()).map_err(|e| e.to_string())?;
            engine.set_trunk_patterns(patterns);
            let mut summary = to_json(engine.summary())?;
            summary["repo_path"] = json!(repo_id);
            Ok(summary)
        }
        "reload" => {
            engine.reload().map_err(|e| e.to_string())?;
            Ok(Value::Null)
        }
        other => Err(format!("unknown command '{other}'")),
    }
}
