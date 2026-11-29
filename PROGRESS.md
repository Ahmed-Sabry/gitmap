# GitMap Implementation Progress

Tracks Phase 1 (MVP) implementation status against [git_branch_lineage_visualizer_prd.md](./git_branch_lineage_visualizer_prd.md).

## Done

### Rust Core Engine (`src-tauri/src/`)
- **Commit Arena & Loader (`engine/loader.rs`):** Pure-Rust read-only `gix` repository loader enumerating local/remote branches, tags, and `HEAD`; builds topological order (`topo_order`) and commit generation numbers.
- **Branch Reconstruction & Naming (`engine/trunk.rs`, `engine/reconstruct.rs`, `engine/naming.rs`):** Configurable trunk spine anchoring (`main`, `master`, `develop`, `trunk`, `release/*`), live branch grouping, deleted Ghost Branch reconstruction (including sub-branches and multi-merge continuations), and name recovery for standard Git, GitHub PR, GitLab MR, Bitbucket, Azure DevOps, and SHA fallbacks.
- **Classification & Layout (`engine/classify.rs`, `engine/layout.rs`):** Classifies `ForwardMerge`, `SyncBackMerge`, and `SquashInferred` commits, flags rebase hints, and computes compact topological `(column, swimlane_row)` coordinates with non-overlapping row packing.
- **Lineage, Search & Diffs (`engine/lineage.rs`, `engine/search.rs`, `engine/diff.rs`):** 3-step Lineage Spotlight (`taken_from`, `created_in`, `merged_into` + binary-searched downstream reach and tags), fuzzy search (`nucleo-matcher`), changed-file stats, and line-level unified diffs (2,000-line cap + binary detection).
- **Foxtrot merges (`engine/reconstruct.rs`):** when a trunk or live branch was fast-forwarded onto a merge made on another branch ("Merge branch 'main' into feature"), its lane follows the merge's second parent (its own history) and the first parent becomes a lane named after the "into" target, shown as a forward merge; the merge's changed files and diffs are taken against the lane's own parent. cs249r_book has 26 such merges on `dev`, git/git 57 on `master`.
- **Edge-case snapshots (`src-tauri/tests/edge_case_snapshots.rs`):** `insta` snapshots of the reconstructed lanes, edges, merge types and lineage for octopus and criss-cross merges, a foxtrot merge (main fast-forwarded onto a merge of main into a feature), work on a detached HEAD, and shallow, bare and linked-worktree checkouts.
- **Light theme for the whole UI (`index.css`):** the theme toggle now sets `data-theme` on the root, and light mode mirrors the Tailwind colour scales the panels use (slate and six accent hues) around their 500 step, so panels, sidebar, toolbar, spotlight, diffs, palette and modals follow the canvas theme without per-element classes.
- **Custom date range (`components/DateRangePicker.tsx`):** a toolbar "Range" popover with from/to dates (whole local days, bounded by the repository's first and last commit) applies `TimeWindow::Custom`; the button shows the active range.
- **Fast loading (`engine/loader.rs`):** the history walk runs with a temporary object cache and commit bodies are decoded in parallel (`rayon`, one `gix` handle per worker); the sidebar pages long lane lists (200 rows, "Show more"). `examples/bench_load.rs` times each stage (`cargo run --release --example bench_load -- <repo>`).
- **Measured performance (11-core M-series Mac, time to first canvas frame):** cs249r_book (9k commits) ~0.25–0.5 s; git/git (86k commits, full history) ~1.1–1.8 s with a commit-graph file and ~2.3–2.9 s without one on a heavily loaded machine (open alone: 0.65 s without a commit-graph when the machine is idle). The PRD's 10k < 1 s target is met. Repositories over 50k commits open on a one-year window with a notice (`store/initialWindow.ts`), which brings git/git to ~1.0–1.1 s without a commit-graph and ~0.35 s with one; "All" stays one click away.
- **Sessions, IPC & Live Watcher (`commands.rs`, `watcher.rs`, `lib.rs`):** Async Tauri commands backed by `SessionManager` and a debounced `.git` watcher (`notify-debouncer-full`) emitting `repo-changed`.

### Frontend UI & 2D Canvas (`src/`)
- **2D Branch Explorer Canvas (`canvas/renderer.ts`, `canvas/viewport.ts`, `canvas/layoutGeometry.ts`, `components/BranchCanvas.tsx`):** Viewport-culled HTML5 Canvas 2D renderer with Macro/Mid/Micro semantic zoom, fork curves, merge arrows, dashed sync lines, dotted squash links, minimap, pan/pinch-zoom, double-click branch fit, and keyboard navigation (`←`/`→`/`↑`/`↓`/`Esc`/`F`).
- **Lineage Spotlight & Inspector (`components/LineageSpotlight.tsx`):** 3-step story card with `[Locate]` buttons, commit details, changed files, and expandable inline diffs.
- **Repo Management, Search & Filters (`App.tsx`, `components/Toolbar.tsx`, `components/BranchSidebar.tsx`, `components/CommandPalette.tsx`, `components/TrunkSettingsModal.tsx`, `store/useGitMapStore.ts`):** Recent repos (`@tauri-apps/plugin-store`), drag-and-drop repo opening, `⌘K` / `Ctrl+K` search palette, time-window filters (`30D`, `3M`, `1Y`, `All`), declutter toggles (`Group linear`, `Hide sync`, `Hide stale`), trunk pattern configuration, and dark/light canvas theme toggle.
- **Compact graph IPC (`models.rs`, `src/types/decodeGraph.ts`):** `get_graph` sends an index-based payload (commits/branches/edges reference each other by array position, authors interned, defaults omitted) that the frontend expands into its SHA-keyed view; ~52% smaller JSON (6.9 MB → 3.3 MB on a 9k-commit repo).
- **Generated TS types (`ts-rs`):** IPC types in `src/types/generated/` are generated from `src-tauri/src/models.rs` by `cargo test`; CI fails if they are stale.
- **Stable ids & live reload:** branch/edge ids derive from commit SHAs (`ghost:<sha>`, `edge:<merge>:<p2>`), so they survive reloads; the watcher skips reloads when no ref moved and rebuilds outside the engine lock.
- **CI & Tests (`.github/workflows/ci.yml`, `src-tauri/tests/`, `src/canvas/__tests__/`, `src/types/__tests__/`):** GitHub Actions workflow for macOS and Windows, deterministic Git fixture builder, Rust unit tests, 21 Rust integration tests (including read-only `.git` verification), a `proptest` invariant suite over 300 random in-memory DAGs (ownership, lane shape, edges, layout, lineage, payload indices), and Vitest unit tests for the canvas and graph decoder.

## Still Not Done

### Testing & Benchmarks
- Snapshot coverage for repositories with submodules or replace refs; foxtrot detection inside deleted (ghost) branches, whose real name is unknown.
- `criterion` regression benchmarks in CI, and a measured run beyond 100k commits (e.g. `rust-lang/rust`).
- `eslint` / `prettier` configuration.

### Performance & IPC Optimizations
- `load-progress` events and an explicit 200k+ commit windowing prompt.
- Columnar binary `tauri::ipc::Response` for `get_graph`: not needed yet. On git/git the JSON path (build + serialize ~0.1 s, transfer + `JSON.parse` ~0.1–0.2 s) is a small share of the total; revisit above 200k commits.
- Incremental arena appends in `watcher.rs` instead of a full reload when refs do move.
- `spatialIndex.ts` grid for O(1) canvas hit-testing, 150 ms animated spotlight dimming, and click-and-drag panning on the minimap.

### UI & Release Polish
- Apple Developer ID notarization, Windows Authenticode signing, and `tauri-action` release workflow.
