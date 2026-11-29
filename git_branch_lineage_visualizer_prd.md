# Product Requirements Document (PRD)
**Project Working Title:** GitMap (Git Branch & Lineage Explorer)  
**Document Status:** Draft v1.2  
**Target Platforms:** macOS & Windows  

---

## 1. Executive Summary & Vision
In version control systems like **Plastic SCM (Unity Version Control)**, branches are first-class objects. Every commit (changeset) permanently belongs to the branch where it was created, allowing developers to view a clean, horizontal "Branch Explorer" diagram. Even years later, you can immediately see where a branch started, every commit inside it, and where it merged.

In **Git**, branches are merely lightweight, temporary pointers to commits. Once a feature branch is merged and deleted, Git discards the explicit "branch container" metadata. Existing Git GUIs (GitKraken, SourceTree, Fork, VS Code Git Graph) render history as tightly packed vertical "subway lines" next to a list of commits. In active repositories, this quickly turns into unreadable "spaghetti," making it painstakingly hard to answer three simple questions about any commit:
1. **Where did this work start?** (Source branch and exact base commit)
2. **Which logical branch did this commit belong to?** (Even if the Git branch ref was deleted long ago)
3. **Where did this commit end up?** (Direct merge target branch, merge commit, and downstream release branches)

**Product Vision:**  
Build a fast, visually intuitive cross-platform desktop application for **macOS and Windows** that reconstructs Git history into **branch-centric horizontal containers (swimlanes)**. By analyzing Git's Directed Acyclic Graph (DAG) topology and commit metadata, the tool treats branches—including deleted ones—as visual objects, providing instant, one-click clarity on any commit's origin, branch context, and merge destination.

---

## 2. Problem Statement
| Pain Point in Existing Git Tools | Impact on Developers & Leads | Desired Outcome in GitLane |
| :--- | :--- | :--- |
| **Deleted branches disappear** | Once `feature/login` is merged and deleted, its commits look like anonymous dots in the graph. | Group divergent-then-merged commit chains into **Reconstructed Branch Containers**, recovering names from merge commits where possible. |
| **Vertical "Guitar Hero" graphs don't scale** | $15+$ concurrent branches create crisscrossing vertical lines that cannot be traced by eye. | Render a **2D Pan-and-Zoom Canvas** with distinct horizontal branch swimlanes (inspired by Plastic SCM's Branch Explorer). |
| **Tracing a commit's lifecycle requires manual CLI forensics** | Answering *"Did this commit make it into `main` or `release/2.0`, and where did it fork from?"* requires complex `git log --ancestry-path` or `git merge-base` commands. | Clicking any commit opens a **Lineage Spotlight** that dims unrelated noise and summarizes **Origin -> Branch -> Target(s)** in plain English. |
| **Sync merges ("back-merges") clutter history** | Pulling `main` into a feature branch creates visual knots in traditional graphs. | Detect and visually distinguish **Forward Merges** (delivering features) from **Sync Merges** (updating a branch from its parent). |

---

## 3. Competitive Landscape & Market Gap
Our market validation confirms that no standalone, cross-platform desktop tool currently solves forensic branch reconstruction and commit lineage cleanly:

| Existing Category | Examples | Why They Fall Short |
| :--- | :--- | :--- |
| **Traditional Git Clients** | GitKraken, Fork, SourceTree, Sublime Merge, SourceGit | Use vertical commit tables with narrow colored rails; deleted branches become nameless side-threads that are tedious to trace across hundreds of commits. |
| **Plastic SCM `GitSync`** | Unity Version Control | Cannot directly open a local `.git` folder; requires setting up a Plastic workspace, Unity Cloud account, and two-way network sync, and breaks easily on Git rebases or squashes. |
| **IDE Sidebar Extensions** | GitCarbon (VS Code), Git Graph | Locked inside VS Code, freemium repo limits, or opinionated around replacing Git's commit/staging workflow rather than offering fast, standalone commit-lineage forensics. |

### Core Product Differentiators
1. **Zero-Setup Standalone Native App:** Open *any* local `.git` folder on macOS or Windows in $<1.0\text{ second}$—no accounts, servers, or IDE lock-in.
2. **First-Class "Ghost Branch" Containers:** Reconstructs deleted branches as named visual boxes rather than bare lines.
3. **One-Click Commit Lineage Spotlight:** Treats clicking a commit as an investigative story (**Taken From -> Created In -> Merged Into**), eliminating manual graph tracing.
4. **100% Non-Destructive Companion:** Read-only by default in v1 so developers can safely use it alongside any terminal or IDE workflow.

---

## 4. Target Audience & Personas
1. **Software Engineers:** Want to quickly inspect legacy or unfamiliar commits to understand *why* a group of commits was built together and what feature/PR introduced it.
2. **Release Managers & Tech Leads:** Need to audit whether specific commits or bugfixes originated from a hotfix or feature branch and verify which target branches (`main`, `develop`, `release/*`) now contain them.
3. **Developers Migrating from Plastic SCM / Perforce (Game Dev & Enterprise):** Miss clear topological branch swimlanes and want Plastic's visual mental model over standard Git repositories.

---

## 5. Core Architecture: The "Branch Reconstruction Engine"
Because Git does not store a permanent `branch_id` inside commit objects, the application's core engine synthesizes Plastic-style branch objects in memory from Git's DAG:

### 5.1. Trunk & Long-Lived Spine Detection (`--first-parent`)
* In Git, a merge commit records ordered parents: **Parent 1 (`P1`)** is the target branch that received the merge, and **Parent 2 (`P2`)** is the tip of the source branch being merged in.
* By traversing the `P1` (first-parent) chain backward from primary refs (`main`, `master`, `develop`, `release/*`), the engine anchors continuous horizontal swimlanes for mainlines.

### 5.2. Reconstructing Deleted Branches ("Ghost Branches")
* Whenever a merge commit `M` is encountered on a target swimlane, the engine walks backward from `P2` until it hits the fork point (the `merge-base` commit `B` on a parent branch).
* Every commit along that isolated segment (`B` excluded through `P2` included) is assigned to a single **Reconstructed Branch Container**, even when no Git branch ref exists anymore.

### 5.3. Branch Name Recovery Heuristics
To label reconstructed branches automatically, a parser extracts metadata from merge commit messages:
* **Standard Git:** `Merge branch 'feature/checkout' into develop` -> **`feature/checkout`**
* **GitHub PRs:** `Merge pull request #412 from org/fix/token-refresh` -> **`fix/token-refresh (#412)`**
* **GitLab MRs:** `Merge branch 'feat-search' into 'main'` -> **`feat-search`**
* **Bitbucket / Azure DevOps:** Standard PR merge headers -> Extracted branch name & PR ID.
* **Fallback Label:** If a custom merge message omits the branch name, the container displays a clean derived name from its root commit summary or short SHA (e.g., `Merged Branch [a1b2c3]`), with support for local user renaming.
* **Same-Branch Pulls:** If the recovered name is the target branch itself (e.g., `Merge branch 'main' of github.com:org/repo` on `main`, or `Merge remote-tracking branch 'origin/main'`), the `P2` side is that branch's own remote work, not a separate branch. It is shown as **`main (pulled)`** and the merge is classified as a **Sync Merge** (see §7).

### 5.4. Sub-Branches & Multi-Stage Downstream Reach
* If `sub-task` branches off `feature-A`, merges into `feature-A`, and `feature-A` later merges into `main` (and `main` merges into `release/v2`), the engine tracks both:
  * **Direct Merge Target:** `feature-A` (via merge commit $M_1$)
  * **Downstream Reach:** `main` (via $M_2$) and `release/v2` (via $M_3$)

### 5.5. Logical Object Model (In-Memory Cache)
* **Stable IDs:** Container and edge IDs are derived from commit SHAs, never from processing order (e.g., `ghost:<first merged tip SHA>`, `detached:<tip SHA>`, `edge:<merge SHA>:<P2 SHA>`), so a branch keeps its ID across reloads and new history. Selection, user renames, and bookmarks key on these IDs.
* **`BranchContainer`:** `id`, `display_name`, `status` (`Active` | `Merged & Deleted` | `Stale`), `parent_branch_id`, `fork_commit_sha`, `tip_commit_sha`, `direct_merge_commit_sha`, `target_branch_id`, `commit_shas[]`, `swimlane_row`.
* **`CommitNode`:** `sha`, `author`, `timestamp`, `summary`, `parent_shas[]`, `owning_branch_id`, `index_in_branch`, `merge_type` (`None` | `ForwardMerge` | `SyncBackMerge` | `SquashInferred`).

---

## 6. Key Functional Requirements

### FR-1: Repository Management
* **FR-1.1:** Open any local Git repository folder on macOS or Windows with zero modifications to `.git` (strictly read-only).
* **FR-1.2:** Recent repositories home screen and quick-switcher dropdown.
* **FR-1.3:** Live file-system watcher on `.git/refs` and `HEAD` to smoothly update the canvas whenever commits, fetches, or merges occur in external tools. The graph is rebuilt only when a ref actually moved, and in the background, so the UI stays responsive during the rebuild.
* **FR-1.4:** User-configurable "Trunk/Mainline Branches" list (auto-detected defaults: `main`, `master`, `develop`, `trunk`, `release/*`).

### FR-2: Interactive 2D "Branch Explorer" Canvas
* **FR-2.1 (Horizontal Branch Containers):** Render each branch as a rounded horizontal lane/container holding sequential commit nodes ordered left-to-right.
* **FR-2.2 (Distinct Connector Semantics):**
  * **Fork Curve:** Clean solid curve emerging from the exact base commit (`B`) into the start of the child branch container.
  * **Merge Arrow:** Solid directional curve from the merged commit (`P2`) into the merge commit (`M`), ending in an arrowhead at `M`, in the source branch's colour.
  * **Sync / Back-Merge Arrow:** A parent or trunk merged down into a branch is drawn the same way, as an arrow from the parent's commit into the branch's merge commit, so the direction of every merge can be read. Only a same-branch pull (`<branch> (pulled)`) uses a subtle dashed connector.
* **FR-2.3 (Semantic Zooming & Navigation):**
  * *Macro Zoom (Bird's-Eye View):* Collapses individual commit labels so users see high-level branch boxes, branch names, commit counts, and merge topology across months of work.
  * *Micro Zoom (Detail View):* Smoothly reveals individual commit nodes, short SHAs, author avatars/initials, dates, and commit summaries inside each container.

### FR-3: Commit Selection & "Lineage Spotlight" (Signature UX)
Clicking **any commit** activates **Lineage Spotlight Mode**:
* **FR-3.1 (Visual Isolation):** Unrelated branches dim to $20\%$ opacity. The selected commit, its branch container, its base fork commit, and its merge target path stay at $100\%$ brightness with highlighted flow arrows.
* **FR-3.2 (3-Step Lineage Story Card):** Immediately displays three crystal-clear answers at the top of the right-hand inspector:
  1. **TAKEN FROM (Origin):** Parent Branch + Base Commit (`SHA`, title, date) + `[Locate on Graph]` button.
  2. **CREATED IN (Branch):** Branch Name + Status Badge (`Active` or `Deleted / Reconstructed`) + sequence badge (e.g., *Commit 3 of 6 in branch*).
  3. **MERGED INTO (Destination):**
     * *Direct Target:* Target Branch + Merge Commit (`SHA`, date, merger) + `[Locate on Graph]` button.
     * *Also Reached:* Downstream mainline/release branches and version tags containing this commit.
     * *Unmerged State:* Clearly badged as `Open / Unmerged` if not yet integrated into any target branch.
* **FR-3.3 (Commit Details & File Changes):** Full commit message, metadata, and list of added/modified/deleted files (with expandable inline diff preview).

### FR-4: Search, Filtering & Simplification Controls
* **FR-4.1:** Instant fuzzy search across Commit SHAs, commit messages, active & reconstructed branch names, PR numbers, tags, and authors.
* **FR-4.2:** Time-window filter (`Last 30 days`, `3 months`, `1 year`, `All history`, or custom date range) to keep huge repositories effortless to read.
* **FR-4.3:** One-click declutter toggles:
  * `[x] Group linear commits` (collapses intermediate commits inside branches so only fork, selected, and tip commits show until expanded)
  * `[x] Hide sync/back-merges`
  * `[x] Hide stale unmerged branches` (a live branch is **stale** when it is not merged and its tip is older than 90 days, measured against the current date)

---

## 7. Handling Git Edge Cases Gracefully
1. **Standard Merge Commits (`--no-ff` / GitHub, GitLab, Bitbucket PR Merges):** $100\%$ topological reconstruction of deleted branch containers and origin/target links.
2. **Squash Merges:** Because squash merges create a single commit on `main` without a second parent pointer, Git discards the DAG loop once local refs are pruned.
   * *Behavior:* Detect explicit squash conventions: a PR/MR suffix on the title (`feat: add SSO (#318)`, GitLab `(!42)`) or Git's own `Squashed commit of the following:` body. A bullet-list body alone is **not** a squash signal, since hand-written commits use bullets too. Render a distinct **"Squashed PR Badge"** on the node so users immediately distinguish PR deliveries from direct trunk commits. If the original unmerged branch still exists locally or on `origin/*`, optionally show a dotted "Inferred Squash Link" (the branch name or PR number must match as a whole word, and the branch tip must predate the squash commit).
3. **Rebase & Fast-Forward Merges:** Rendered cleanly inline on the target swimlane without fabricating fake branches, while surfacing subtle metadata hints when Author Date differs from Committer Date (indicating rebased/cherry-picked origin).
4. **Octopus Merges ($3+$ Parents):** Supported cleanly by drawing multiple incoming `P2..Pn` merge arrows into the single integration commit.
5. **Non-Rebase Pulls:** A plain `git pull` on a branch with local work creates `Merge branch 'main' of <remote>`, whose `P2` is the remote side of the *same* branch. These are not reconstructed as a second branch with the same name; they appear as a `<branch> (pulled)` lane joined by a dashed Sync line, and are hidden by `Hide sync/back-merges`.

---

## 8. UI/UX Design & Interactive Wireframe
The interface prioritizes **calm clarity, generous whitespace, and zero Git jargon**:

```text
+---------------------------------------------------------------------------------------------------+
| [Repo: acme-app v]   [ Search SHA, branch, PR #, message...       ]   [3M | 6M | All]  [- 100% +] |
+--------------------+---------------------------------------------------------+--------------------+
| BRANCHES           |  2D HORIZONTAL BRANCH EXPLORER CANVAS                   | LINEAGE SPOTLIGHT  |
|                    |                                                         |                    |
| > Trunk            |               +--- [feature/auth-flow (Deleted)] ---+   | Selected: [c4f91a] |
|   * main           |              /     (c1)--->[*c4f91a*]--->(c3)        \  | "Fix token expiry" |
|   * release/v2.1   |             /                                         v |                    |
|                    |  [main] ===(B0)=================(c8)=================(M1)===(c9)===>         |
| > Reconstructed    |                                    \                    | 1. TAKEN FROM      |
|   o feature/auth   |                                     +--- [fix/ui] ---+  |    Branch: main    |
|   o fix/cart-tax   |                                         (d1)-->(d2)     |    Base:   B0      |
|                    |                                                         |    [Jump to Base]  |
| > Active           |  +---------------+                                      |                    |
|   * fix/ui         |  | Minimap       |   Legend: (o) Commit  (M) Merge      | 2. CREATED IN      |
|                    |  +---------------+           [*] Selected Path          |    feature/auth    |
|                    |                                                         |    [Deleted Branch]|
|                    |                                                         |    Commit 2 of 3   |
|                    |                                                         |                    |
|                    |                                                         | 3. MERGED INTO     |
|                    |                                                         |    Target: main    |
|                    |                                                         |    Via:    M1      |
|                    |                                                         |    [Jump to Merge] |
|                    |                                                         |--------------------|
|                    |                                                         | Changed Files (4)  |
|                    |                                                         |  M src/auth/jwt.ts |
+--------------------+---------------------------------------------------------+--------------------+
```

### Visual Design Principles
* **Consistent Color Semantics:**
  * **Mainline / Trunk (`main`, `release/*`):** Grounded slate/indigo lane anchored continuously across the canvas.
  * **Merged / Reconstructed Branches:** Soft emerald/teal containers—instantly signaling completed, integrated work.
  * **Active / Unmerged Branches:** Warm amber/violet containers—signaling open work in progress.
  * **Spotlight Selection:** High-contrast electric blue/gold path highlight while unselected lanes fade into the background.
* **Effortless Navigation:** Trackpad two-finger pan, pinch-to-zoom, click-and-drag canvas, double-click any branch box to auto-fit it to screen, and keyboard arrows (`Left`/`Right` along branch commits, `Up`/`Down` to jump to fork parent or merge target).

---

## 9. Recommended Tech Stack (macOS & Windows)

| Layer | Technology Choice | Why It Fits macOS + Windows Best |
| :--- | :--- | :--- |
| **Desktop Framework** | **Tauri v2** | Produces tiny ($\sim 12\text{ MB}$), native installers (`.dmg`/`.app` on macOS, `.msi`/`.exe` on Windows) with minimal RAM overhead compared to Electron ($\sim 150\text{ MB}+$). |
| **Core Engine & Git Parser** | **Rust + `gix` (`gitoxide`)** | Pure-Rust Git packfile & commit-graph reader. Parses $50,000+$ commits in milliseconds on background threads without spawning slow `git` CLI subprocesses. |
| **Graph Canvas** | **HTML5 Canvas 2D / PixiJS (WebGL)** | Hardware-accelerated viewport culling guarantees smooth $60\text{--}120\text{ FPS}$ panning and semantic zooming even with thousands of branches. |
| **UI Shell & Panels** | **React + TypeScript + Tailwind CSS** | Rapid development of crisp, modern sidebars, search command palettes, and the Lineage Spotlight inspector across Light and Dark modes. |

---

## 10. Non-Functional Requirements
* **Performance Targets:**
  * Medium repository ($10,000$ commits): Initial parse, branch reconstruction, and render in $< 1.0\text{ s}$.
  * Large repository ($100,000$ commits): Initial windowed render in $< 3.0\text{ s}$.
  * Interactive frame rate during pan/zoom/spotlight transitions: $\ge 60\text{ FPS}$.
  * The graph crosses the Rust→UI boundary in a compact, index-based format (commits, branches, and edges reference each other by position instead of repeating SHAs), roughly halving payload size versus a SHA-keyed format.
* **Safety & Privacy:**
  * $100\%$ Read-Only filesystem access in MVP (cannot corrupt or alter `.git` state).
  * $100\%$ Offline & Local-First (zero source code, branch names, or commit data ever leaves the user's machine).
* **Platform Compatibility:**
  * **macOS:** macOS 12+ (Universal binary supporting Apple Silicon M1–M4 & Intel).
  * **Windows:** Windows 10 (1809+) and Windows 11 (x64 & ARM64).

---

## 11. Phased Release Roadmap
* **Phase 1 — MVP (Core Visual Explorer & Lineage Forensics):**
  * Open local Git repos + fast Rust DAG parser & Ghost Branch Reconstruction Engine.
  * 2D Horizontal Branch Explorer Canvas with semantic zoom, minimap, and declutter toggles.
  * One-click **Commit Lineage Spotlight** (`Taken From -> Created In -> Merged Into`).
  * Global search, time filters, and changed-file list per commit.
  * Signed installers for macOS and Windows.
* **Phase 2 — Deep Inspection & Custom Context:**
  * Built-in syntax-highlighted file diff viewer (inline & side-by-side).
  * Local user annotations (rename unnamed reconstructed branches, bookmark key releases/commits).
  * Branch-to-Branch visual comparison ("Highlight commits in `release/2.0` missing from `main`").
  * Optional GitHub / GitLab / Azure DevOps read-only token integration to enrich squashed/unnamed merges with exact PR titles and links.
* **Phase 3 — Optional Git Actions (If Needed):**
  * Checkout commit/branch, create branch here, or cherry-pick with full visual preview.

---

## 12. Open Scope Decisions (Quick A/B Choices)
To lock v1.1 into a final build-ready specification, we just need to decide on four preferences:
1. **Tool Scope:** **(A)** Strictly Read-Only Visual Companion in v1 *(Recommended)*, or **(B)** Include Git write actions (checkout, merge, commit, push) in v1?
2. **Horizontal Spacing:** **(A)** Compact Topological Spacing *(keeps branches neat with no giant empty gaps during quiet months)*, or **(B)** Strict Calendar Timeline Spacing?
3. **Primary Repo Workflow:** **(A)** Mostly standard Merge Commits / PR Merges, or **(B)** Heavy Squash-Merge / Rebase repos too?
4. **External Integrations:** **(A)** $100\%$ Offline `.git`-only for v1, or **(B)** Include optional GitHub/GitLab API enrichment in v1?