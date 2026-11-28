# GitMap Implementation Progress

Tracks Phase 1 (MVP) implementation status against [git_branch_lineage_visualizer_prd.md](./git_branch_lineage_visualizer_prd.md).

## Done

### Rust Core Engine (`src-tauri/src/`)
- **Commit Arena & Loader (`engine/loader.rs`):** Pure-Rust read-only `gix` repository loader enumerating local/remote branches, tags, and `HEAD`; builds topological order (`topo_order`) and commit generation numbers.
- **Branch Reconstruction & Naming (`engine/trunk.rs`, `engine/reconstruct.rs`, `engine/naming.rs`):** Configurable trunk spine anchoring (`main`, `master`, `develop`, `trunk`, `release/*`), live branch grouping, deleted Ghost Branch reconstruction (including sub-branches and multi-merge continuations), and name recovery for standard Git, GitHub PR, GitLab MR, Bitbucket, Azure DevOps, and SHA fallbacks.
- **Classification & Layout (`engine/classify.rs`, `engine/layout.rs`):** Classifies `ForwardMerge`, `SyncBackMerge`, and `SquashInferred` commits, flags rebase hints, and computes compact topological `(column, swimlane_row)` coordinates with non-overlapping row packing.
- **Lineage, Search & Diffs (`engine/lineage.rs`, `engine/search.rs`, `engine/diff.rs`):** 3-step Lineage Spotlight (`taken_from`, `created_in`, `merged_into` + binary-searched downstream reach and tags), fuzzy search (`nucleo-matcher`), changed-file stats, and line-level unified diffs (2,000-line cap + binary detection).
- **Sessions, IPC & Live Watcher (`commands.rs`, `watcher.rs`, `lib.rs`):** Async Tauri commands backed by `SessionManager` and a debounced `.git` watcher (`notify-debouncer-full`) emitting `repo-changed`.

### Frontend UI & 2D Canvas (`src/`)
- **2D Branch Explorer Canvas (`canvas/renderer.ts`, `canvas/viewport.ts`, `canvas/layoutGeometry.ts`, `components/BranchCanvas.tsx`):** Viewport-culled HTML5 Canvas 2D renderer with Macro/Mid/Micro semantic zoom, fork curves, merge arrows, dashed sync lines, dotted squash links, minimap, pan/pinch-zoom, double-click branch fit, and keyboard navigation (`←`/`→`/`↑`/`↓`/`Esc`/`F`).
- **Lineage Spotlight & Inspector (`components/LineageSpotlight.tsx`):** 3-step story card with `[Locate]` buttons, commit details, changed files, and expandable inline diffs.
- **Repo Management, Search & Filters (`App.tsx`, `components/Toolbar.tsx`, `components/BranchSidebar.tsx`, `components/CommandPalette.tsx`, `components/TrunkSettingsModal.tsx`, `store/useGitMapStore.ts`):** Recent repos (`@tauri-apps/plugin-store`), drag-and-drop repo opening, `⌘K` / `Ctrl+K` search palette, time-window filters (`30D`, `3M`, `1Y`, `All`), declutter toggles (`Group linear`, `Hide sync`, `Hide stale`), trunk pattern configuration, and dark/light canvas theme toggle.
- **CI & Tests (`.github/workflows/ci.yml`, `src-tauri/tests/`, `src/canvas/__tests__/`):** GitHub Actions workflow for macOS and Windows, deterministic Git fixture builder, 7 Rust unit tests, 6 Rust integration tests (including read-only `.git` verification), and 5 Vitest unit tests.

## Still Not Done

### Testing & Benchmarks
- `proptest` property tests on random DAGs for layout and ownership invariants.
- `insta` snapshot tests covering all 11 fixture scenarios from the implementation plan (e.g., octopus merges, criss-cross merges, wrong-direction P1/P2 swapped merges, shallow/bare/detached/worktree repos).
- `criterion` benchmarks and measured 10k / 100k-commit performance runs (`git/git`, `rust-lang/rust`).
- `ts-rs` automated TypeScript type generation and `eslint` / `prettier` configuration.

### Performance & IPC Optimizations
- Columnar binary `tauri::ipc::Response` for `get_graph` on large repositories.
- `load-progress` events and `rayon` parallel commit decoding in `loader.rs`, plus explicit 200k+ commit windowing prompt.
- Incremental arena appends in `watcher.rs` instead of full `reload(None)`.
- `spatialIndex.ts` grid for O(1) canvas hit-testing, 150 ms animated spotlight dimming, and click-and-drag panning on the minimap.

### UI & Release Polish
- Custom date-range picker UI for `TimeWindow::Custom`.
- Full light-theme styling for the React sidebars, toolbar, and modals (currently only the canvas palette switches).
- Apple Developer ID notarization, Windows Authenticode signing, and `tauri-action` release workflow.
