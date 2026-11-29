# Branch selection, Branch inspector and Branch Review

Status: implemented. Extends PRD FR-2 (canvas) and FR-3 (spotlight).

## 1. Problem

Today the map is commit-centric. A lane can only be "selected" by clicking one of its
commits (or a sidebar row, which silently selects the lane's tip commit). There is no way to
ask questions about a branch as a whole:

- What is in this branch: how many commits, by whom, over what period, which files changed?
- Where was it taken from, and where did it go (merged into, later reached, released in)?
- What came *into* it (feature branches merged in, syncs from its parent)?
- What was taken *from* it (sub-branches forked off it)?

The goal: a user can understand the history and the content of any branch at a glance, and
can drill into a focused, in-depth review of one branch.

## 2. Concepts

| Term | Meaning |
| --- | --- |
| **Selection** | Exactly one of: nothing, a **branch**, or a **commit** (a commit always implies its owning branch as context). |
| **Branch inspector** | The right-hand sheet (same slot and width as the lineage spotlight) when a branch is selected without a commit. |
| **Branch Review** | A full-window focused workspace for one branch, opened from the inspector, the map's context menu or the sidebar. |
| **Compare base** | The commit a branch's cumulative changes are shown against (§5.3), like a pull request's merge base. |

## 3. Interaction design

### 3.1 Selecting a branch

| Gesture | Result |
| --- | --- |
| Click a lane body / lane name on the map (not on a commit) | Select the branch. The commit selection clears. |
| Click a commit | Select the commit (unchanged). Its lane is the context branch. |
| Click a sidebar row | Select the branch and fit its lane (was: select its tip commit). |
| Search palette → branch hit | Select the branch and fit its lane. |
| Click empty canvas / `Esc` / × | Clear the selection. |
| Double-click a lane | Fit the lane (unchanged); the first click of it selects the branch. |
| `Enter` with a branch selected | Select its newest commit (drill in). |
| `R` with a branch or commit selected | Open Branch Review for the (context) branch. |
| Commit inspector header: branch chip | Go up to the branch (select the branch). |
| Back / forward | Walk through earlier selections, branches included. |

Selecting a branch must never move the map unexpectedly: clicking on the map does not pan;
the sidebar and palette fit the lane (that is what they did before).

### 3.2 Map rendering of a selected branch

The existing spotlight mechanism (dim everything that is not highlighted, ease in/out over
150 ms) is reused. A branch selection highlights:

- the lane itself and all its visible commits,
- the fork connector and the commit it was taken from,
- every merge edge out of it and the merge commits it landed in,
- every merge edge into it and the source lanes' tips,
- the lanes forked off it (children) and their fork connectors.

The selected lane gets an accent outline (Signal Vermilion is reserved for "you are here").

### 3.3 Branch inspector (sheet, 352 px)

```
┌ BRANCH                         [Copy] [Esc] [×] ┐
│ feature/dashboard                    ● Merged   │
│ Reconstructed · PR #42 · origin/feature/…       │
│ [ Review branch  R ]                            │
├─────────────────────────────────────────────────┤
│ [6 commits] [2 authors] [2 merged in] [1 taken] │
│  Mar 3 – Mar 9, 2026 · mostly Ada               │
├─────────────────────────────────────────────────┤
│ ○ TAKEN FROM   main @ a1b2c3d · Mar 3 [Locate]  │
│ ◉ THIS BRANCH  6 commits                        │
│ ⊚ MERGED INTO  main via 9f8e7d · Mar 9 [Locate] │
│ ◦ ALSO REACHED release/2.0 …                    │
│   tags: v2.0.0                                  │
├─────────────────────────────────────────────────┤
│ MERGED INTO THIS BRANCH (2)                     │
│   fix/typo → 4d5e6f · Mar 5          [Locate]   │
│ SYNCED FROM main (1)                            │
│ TAKEN FROM THIS BRANCH (1)                      │
│   feature/dashboard-charts @ 7a8b9c  [Select]   │
├─────────────────────────────────────────────────┤
│ LATEST COMMITS                                  │
│   Style the widgets          b1c2d3 · Mar 9     │
│   …                         [All 6 in review →] │
└─────────────────────────────────────────────────┘
```

The rail reuses the lineage rail's glyph vocabulary (ring = origin, beacon = here,
merge = merge target, small ring = reached), so a branch reads the same as a commit.

### 3.4 Branch Review (full window)

Opens over the map area (toolbar stays; the map, sidebar and inspector are covered and inert),
so the user focuses on one branch only. `Esc` or "Back to map" closes it and leaves the map
selection as it was; "Show on map" closes it and selects and fits the branch. Choosing a
search result also closes it. A related branch's name inside the review opens that branch's
review. It has a header and three tabs.

```
┌ ← Back to map   feature/dashboard  ● Merged · Reconstructed     [Show on map] ┐
│ [ Overview ] [ Commits 6 ] [ Changes 12 ]                                     │
├───────────────────────────────────────────────────────────────────────────────┤
```

**Overview**

1. *Summary tiles*: commits, authors, files changed, lines +/−, active period, merges in/out.
2. *Focused diagram*: an SVG "subway strip" of this branch only. Its commits are evenly
   spaced stations on one horizontal line; the lane it was taken from runs above with the
   fork curve down into the first commit; merges out curve up from the source tip into the
   target lane; syncs from the lane above arrive from it (dashed); merges in arrive from below
   at their merge commit, labelled with the source branch; branches taken from it, and lanes
   it was synced into (a trunk keeping features up to date), leave downwards, labelled. Labels
   are packed into rows so they never overlap. Stations are spaced to fill the available
   width. Clicking a station opens that commit in the Commits tab.
3. *Story*: a chronological, plain-language timeline of everything that happened to the
   branch: "Taken from main at a1b2c3d", "3 commits by Ada", "fix/typo merged in",
   "main synced in", "feature/x taken from it", "Merged into main by Bob",
   "Reached release/2.0", "Released in v2.0.0". Every entry links to the map or to the commit.
4. *Connections*: full lists of merged-into, merged-in, synced-from and taken-from-it, each
   with date, SHA and a Select / Locate action.
5. *Authors*: who contributed and how much.

**Commits**: every commit of the branch (newest first, capped at 1,000 for trunks), with
author, date, merge markers ("merge of fix/typo", "sync from main"). Selecting one shows its
message and changed files with inline diffs, on the right (master/detail).

**Changes**: the branch's cumulative changes, compare base → tip, as a file list with inline
unified diffs (same renderer as the spotlight). The header states the base in words:
"Compared with main at 3c4d5e6 (merge base)".

## 4. State model (frontend)

`useGitMapStore` keeps `selectedCommitSha` and `selectedBranchId` and adds:

- `branchReviews: Record<branchId, BranchReview>`: loaded branch payloads, shared by the
  inspector, the review and the map spotlight; cleared when the graph reloads, the trunk
  patterns change or another repository opens (not when the time window changes: a review
  covers the whole history).
- `branchChanges` and `branchFileDiffs`: loaded lazily by the Changes tab.
- `reviewBranchId: string | null`: the Branch Review overlay is open for this branch.
- `fetchCommit` / `fetchFileDiff`: commit details and diffs for the review's Commits tab,
  without touching the map's selection.
- `history` entries become `{ kind: "commit", sha } | { kind: "branch", id }`.

Invariants:

- `selectedCommitSha !== null` ⇒ `selectedBranchId` is the commit's owning lane.
- `selectCommit(null)` clears the branch too (clear = nothing selected).
- The right sheet is open when anything is selected; it shows the commit view when a commit
  is selected, else the branch view.
- The canvas spotlight is fed a `Highlight` (shas, branch ids, edge ids) from either the
  commit's `LineageInfo` or the branch's `BranchReview`.

## 5. Engine (Rust) and IPC

### 5.1 `get_branch_review(repo_id, branch_id) -> BranchReview`

Built from the reconstructed graph (whole history, not the time window):

- identity: id, name, kind, status, name source, refs, PR number;
- `commits` (oldest → newest, newest 1,000 kept) with sha, summary, author, time,
  merge type, and for merge commits the branch merged in; `total_commits`;
- `authors` with commit counts; `first_ts` / `last_ts`;
- `taken_from: LineageOrigin?` (parent lane + fork commit);
- `merged_into: [BranchLink]` — edges leaving the lane (forward / squash merges);
- `merged_in: [BranchLink]` — edges arriving on the lane (forward merges of other lanes and
  sync-back merges from its parent; same-branch pulls are reported separately as
  `pulled_in` count);
- `children: [BranchChild]` — lanes whose parent is this lane, with fork commit and status;
- `destination: LineageDestination` — the tip commit's lineage destination (direct target,
  downstream reach across trunks, containing tags), reusing `compute_lineage`;
- `highlight_*` — the ids for the map spotlight (§3.2).

Lists that can be huge on a trunk (merges in, children) keep the newest 500 and report the
total.

### 5.2 `get_branch_changes(repo_id, branch_id) -> BranchChanges` and `get_branch_file_diff(repo_id, branch_id, path) -> FileDiff`

Reuse `diff::get_changed_files` / `diff::get_file_diff` with `commit = tip` and
`base = compare base`. Loaded lazily (diffing a long-lived branch can take a moment).

### 5.3 Compare base

The question a reviewer asks is "what did this branch itself change?", like a pull request:

1. merged into a target at merge commit M → `merge_base(M^1, tip)`;
2. otherwise, with a parent lane → `merge_base(parent tip, tip)` (so syncs from the parent
   are not counted as the branch's own changes);
3. otherwise the fork commit;
4. a trunk with no parent has no compare base; its Changes tab explains that and points to
   the Commits tab.

`merge_base` marks the ancestors of one side and walks the other side's ancestry, keeping
the reached common ancestor with the highest generation number.

## 6. Accessibility and keyboard

- The review overlay is a `role="dialog"` with a labelled header; tabs are a proper
  `tablist`; focus moves into it on open and back to the map on close.
- Branch selection is announced by the map's live region ("Selected branch feature/x, merged,
  6 commits").
- Every new interaction is listed in `e2e/interactions.ts` and covered by an e2e test.

## 7. Out of scope (follow-ups)

- Comparing two arbitrary branches ("commits in release/2.0 missing from main", PRD §9).
- Review notes / checklists persisted per branch.
- Blame / file history inside the review.
