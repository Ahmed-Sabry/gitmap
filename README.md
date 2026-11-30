# GitMap — Git Branch & Lineage Explorer

A cross-platform (macOS & Windows) desktop application built with **Tauri v2**, **Rust (`gix` / gitoxide)**, **React**, **TypeScript**, and **Tailwind CSS** that reconstructs Git history into horizontal branch swimlanes and provides one-click Commit Lineage Spotlight forensics.

See [git_branch_lineage_visualizer_prd.md](./git_branch_lineage_visualizer_prd.md) for the full product specification.

## Project Structure

- `src/` — React + TypeScript + Tailwind CSS UI shell, 2D branch canvas, and Lineage Spotlight inspector.
- `src-tauri/src/engine/` — Pure-Rust read-only Git DAG parser & Ghost Branch Reconstruction Engine (`gix`).
- `src-tauri/src/models.rs` — Core `BranchContainer`, `CommitNode`, and `RepositoryGraph` types.
- `src-tauri/src/commands.rs` — Tauri IPC commands exposed to the frontend.

## Portable Windows build

Pushing a `v*` tag builds `GitMap_<version>_x64-portable.zip` and attaches it to a draft release. The installers (macOS, Windows x64 and ARM64) and the ARM64 portable zip are built on demand: run the Release workflow by hand, pick the variants, and give the tag to attach them to that release. Unzip it anywhere (a USB stick works) and run `GitMap.exe`; nothing is installed. The `portable.txt` file beside the executable makes GitMap keep its settings and browser data in a `data` folder next to it instead of the user profile, so the folder must be writable. It needs the WebView2 runtime, which ships with Windows 11 and current Windows 10.

## Development

```bash
npm install
npm run tauri dev
```

### Verification Commands

```bash
npm run build
npm test
cd src-tauri && cargo test
```

### UI tests

Browser tests drive the real UI against the real engine (fixture repositories built at startup). Playwright starts both servers itself:

```bash
npm run e2e                 # all tests, Chromium and WebKit
npx playwright test --project=chromium e2e/map.spec.ts
npm run e2e:coverage        # every interaction in e2e/interactions.ts has a test
npm run e2e:update          # refresh the map's reference screenshots after an intended change
```

To look at a real repository in the browser, start the engine server with `GITMAP_E2E_REAL_REPOS=1` (it then also opens absolute paths) and `npx vite --mode e2e`, and open the repository by its path.

WebKit needs `npx playwright install webkit` once. Reference screenshots are taken on Linux (CI); on other systems run the suite with `--grep-invert` on the screenshot tests or expect pixel differences.
