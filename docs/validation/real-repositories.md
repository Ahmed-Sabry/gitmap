# Engine validation on real repositories

How the branch engine was checked against git itself on public repositories chosen for messy
histories, what that found, and how to re-run it.

## How to run it

```bash
cd src-tauri
cargo run --release --example dump_lanes -- <repo> > lanes.json
cd ..
python3 scripts/validate_engine.py <repo> src-tauri/lanes.json --cherry 100            # full clone
python3 scripts/validate_engine.py <repo> src-tauri/lanes.json --offline               # blobless clone
python3 scripts/validate_engine.py <repo> src-tauri/lanes.json --old old_lanes.json    # diff two engines
```

The validator shares no code with the engine: history comes from `git rev-list`, merge messages
are parsed with its own patterns, and merge status is decided the way git does it. For every
live branch lane it checks:

| Check | Meaning |
|---|---|
| shape | the lane is the branch's first-parent chain from its tip down to its fork (second parent at foxtrot merges) |
| swallowed | the lane holds no other branch's tip (a local branch and its remote twin excepted) |
| recorded | the lane holds no commit merges recorded as another branch's tip, unless its own name is recorded further down (a fast-forwarded ticket branch) |
| parent | the fork commit is on the parent lane |
| cut-short | the lane doesn't stop while merges recorded commits below its fork under its own name |
| contained | a tip in a trunk's history (`git merge-base --is-ancestor`) is reported merged |
| evidence | a branch reported merged without being contained has a merge of its tip, or a squash/rebase landing whose tree holds its change (`git diff`, `git ls-tree`) or whose patch `git cherry` finds |
| cherry | for a random sample of branches reported unmerged, git-trim's check: a commit with the branch's tree on its merge base, then `git cherry` |

## Repositories

| Repository | Why | Commits | Branches |
|---|---|---|---|
| apache/cassandra | fixes merged forward through release branches with `-s ours`; release branches fast-forwarded onto ticket branches; trunk named `trunk` | 35.6k | 20 |
| element-hq/synapse | git-flow (`develop` default, `master`, `release-vX.Y`, hotfixes), squash-merged PRs, ~1,300 branches | 39.2k | 1,275 |
| Kitware/CMake | `release` merged into `master` as "release-4.5"; "Merge topic" messages | 79k | 3 |
| nodejs/node | release lines built by cherry-picking (`vN.x`, `-staging`, `-proposal`), foxtrot merges, vendored dependencies | 111.7k | 64 |
| microsoft/vscode | scale: 6,300 branches, 140+ release branches | 202.4k | 6,300 |
| tauri-apps/tauri | default branch `dev`; squash merges | 7.7k | 68 |
| git/git | merge-heavy integration branches (`next`, `seen`, `jch`) | 86.5k | 9 |

## Results (final run)

Every check passes on every repository, with two explained exceptions:

- synapse `rei/admin_setadmin`: the engine says it was squash-merged as PR #5878 (same six files,
  same 132 added lines). `git cherry` disagrees only because git's patch id includes context lines
  and `develop` had changed lines nearby; the engine's patch id leaves context out.
- vscode: 6 squash claims could not be confirmed offline (blobless clone, `git cherry` not run).

`git cherry` samples of branches the engine reports unmerged: cassandra 0 of 6, synapse 0 of 100
(an earlier sample found 8 of 99 before the fixes below) actually merged.

Time to open (`dump_lanes`, 4-core container): cassandra 0.5 s, synapse 1.3 s, CMake 0.9 s,
node 2.6 s, vscode 5.2 s (was 94 s), tauri 0.2 s, git/git 1.1–1.5 s.

## What the real repositories found

Each of these was a bug in the first version of the fix, now covered by a fixture test in
`src-tauri/tests/branch_start_tests.rs`:

1. **Fast-forwarded ticket branches cut release branches** (cassandra): `cassandra-3.0` started in
   2019, its history since 2015 handed to a ticket branch. A lane now only stops at another
   branch's recorded tip when no commit further down is recorded under its own name.
2. **A long downstream fork took a release branch's history** (cassandra's `cndb-*` off
   `cassandra-5.0`): shared commits now go to the run that reaches deepest first.
3. **A branch merged under another name** (CMake `release` as "release-4.5") shrank to one
   commit: the names merges recorded for a branch's tip are its aliases.
4. **Amended commits counted as landed** (synapse): matching by author, date and message is gone;
   only content and patches decide.
5. **Squashes on top of other changes to the same files were missed** (synapse): patch ids added.
6. **Hotfixes squashed into the default branch were missed** (synapse): the default trunk is now
   searched as well as the trunk of the merge base; commit times are scanned, not bisected.
7. **Cherry-picked release lines** (node): with no merges, nothing in git says whether `v22.x` or
   an abandoned proposal branch taken from it owns their shared history; `*.x` lines are now
   trunks by default.
8. **Speed**: per-trunk budgets on vscode's 173 trunks, an O(squashes x branches) name match
   (66 s), full tree diffs on node's vendored trees, all reworked.
