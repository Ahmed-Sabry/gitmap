# GitMap — Git Branch & Lineage Explorer

A cross-platform (macOS & Windows) desktop application built with **Tauri v2**, **Rust (`gix` / gitoxide)**, **React**, **TypeScript**, and **Tailwind CSS** that reconstructs Git history into horizontal branch swimlanes and provides one-click Commit Lineage Spotlight forensics.

See [git_branch_lineage_visualizer_prd.md](./git_branch_lineage_visualizer_prd.md) for the full product specification.

## Project Structure

- `src/` — React + TypeScript + Tailwind CSS UI shell, 2D branch canvas, and Lineage Spotlight inspector.
- `src-tauri/src/engine/` — Pure-Rust read-only Git DAG parser & Ghost Branch Reconstruction Engine (`gix`).
- `src-tauri/src/models.rs` — Core `BranchContainer`, `CommitNode`, and `RepositoryGraph` types.
- `src-tauri/src/commands.rs` — Tauri IPC commands exposed to the frontend.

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

WebKit needs `npx playwright install webkit` once. Reference screenshots are taken on Linux (CI); on other systems run the suite with `--grep-invert` on the screenshot tests or expect pixel differences.
