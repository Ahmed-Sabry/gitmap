#!/usr/bin/env python3
"""Checks GitMap's lanes for a real repository against git itself.

    cargo run --release --example dump_lanes -- <repo> > lanes.json
    python3 scripts/validate_engine.py <repo> lanes.json [--cherry N] [--old old_lanes.json]

Nothing here reuses engine code: history comes from `git rev-list`, merge messages are parsed
with this script's own patterns, and merge status is decided the way git does it. For every live
branch lane it checks:

  shape      the lane is the branch's first-parent chain from its tip, ending at its fork commit
  swallowed  the lane holds no other branch's tip (a local branch and its remote twin excepted)
  recorded   the lane holds no commit merges recorded as a different branch's tip, unless
             merges recorded the lane's own name (or its tip's alias) at or below it: then that
             tip was only fast-forwarded into the lane
  parent     the fork commit belongs to the parent lane
  cut-short  below the fork, down to the trunk, no commit was recorded by merges under the
             lane's own name (that history is the branch's own, so the lane should not stop)
  contained  a tip in a trunk's history (`git merge-base --is-ancestor`) is reported merged
  evidence   a lane reported merged without being contained has a merge into another branch,
             or a squash/rebase landing whose tree really holds the branch's change
             (`git diff` + `git ls-tree`, not the engine's object reader) or whose patch
             `git cherry` finds upstream
  cherry     (--cherry N) for N branches reported unmerged, git-trim's check: a commit with the
             branch's tree on its merge base, then `git cherry`; '-' means the patch is upstream
"""

import argparse
import collections
import json
import random
import re
import subprocess
import sys


def git(repo, *args, check=True):
    out = subprocess.run(["git", "-C", repo, *args], capture_output=True, text=True,
                         encoding="utf-8", errors="replace")
    if check and out.returncode != 0:
        raise RuntimeError(f"git {' '.join(args)}: {out.stderr.strip()}")
    return out.stdout


MERGE_PATTERNS = [
    # (regex, group with the branch name, strip a remote prefix)
    (re.compile(r"^Merge pull request #\d+ from [^/\s]+/(\S+)"), 1, False),
    (re.compile(r"^Merged in (\S+) \(pull request #\d+\)"), 1, False),
    (re.compile(r"^Merge remote-tracking branch '([^']+)'"), 1, True),
    (re.compile(r"^Merge branch '([^']+)'"), 1, False),
]


def recorded_branch(summary):
    """The branch a two-parent merge message says its second parent is the tip of."""
    for regex, group, strip_remote in MERGE_PATTERNS:
        m = regex.match(summary)
        if m:
            name = m.group(group)
            return name.split("/", 1)[1] if strip_remote and "/" in name else name
    return None


def same_branch(recorded, ref):
    """`feature` names `feature`, `origin/feature` and `upstream/feature`."""
    return ref == recorded or ref.endswith("/" + recorded) or recorded.endswith("/" + ref)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("repo")
    ap.add_argument("dump")
    ap.add_argument("--cherry", type=int, default=0, help="branches to check with git cherry")
    ap.add_argument("--old", help="the previous engine's dump, to list what changed")
    ap.add_argument("--seed", type=int, default=1)
    ap.add_argument("--offline", action="store_true",
                    help="blobless clone: don't run git cherry (it would fetch file contents)")
    args = ap.parse_args()
    repo = args.repo
    dump = json.load(open(args.dump))
    lanes = dump["lanes"]
    by_id = {l["id"]: l for l in lanes}

    # History, from git.
    parents = {}
    for line in git(repo, "rev-list", "--all", "--parents").splitlines():
        shas = line.split()
        parents[shas[0]] = shas[1:]
    recorded = collections.defaultdict(set)  # commit -> branch names merges recorded for it
    summaries = {}
    log = git(repo, "log", "--all", "--merges", "--format=%H%x00%P%x00%s")
    for line in log.splitlines():
        sha, ps, summary = line.split("\0", 2)
        ps = ps.split()
        summaries[sha] = summary
        name = recorded_branch(summary)
        if name and len(ps) == 2:
            recorded[ps[1]].add(name)

    refs = {}
    for line in git(repo, "for-each-ref", "--format=%(refname:short) %(objectname) %(*objectname)",
                    "refs/heads", "refs/remotes").splitlines():
        name, obj, *_ = line.split()
        if not name.endswith("/HEAD") and name != "origin":
            refs[name] = obj

    trunks = [l for l in lanes if l["kind"] == "Trunk"]
    live = [l for l in lanes if l["kind"] == "Live"]
    in_trunk = set()
    stack = [t["tip"] for t in trunks]
    while stack:
        c = stack.pop()
        if c in in_trunk:
            continue
        in_trunk.add(c)
        stack.extend(parents.get(c, []))

    trunk_spine = {c for t in trunks for c in t["commits"]}
    owner = {}
    for l in lanes:
        for c in l["commits"]:
            owner[c] = l["id"]

    issues = collections.defaultdict(list)
    tips = {}
    for name, sha in refs.items():
        tips.setdefault(sha, []).append(name)

    remote_names = set(git(repo, "remote").split())

    def short_ref(name):
        head, _, rest = name.partition("/")
        return rest if head in remote_names and rest else name

    for l in live:
        names = set(l["refs"]) | {l["name"]}
        shorts = {short_ref(n) for n in names}
        commits = l["commits"]
        # shape: first-parent chain from the tip, ending at the fork. At a "foxtrot" merge (the
        # branch was merged into another one and fast-forwarded onto that merge: "Merge branch
        # 'v0.12' into topic") the branch's own history is the second parent.
        chain, c = [], l["tip"]
        for _ in range(len(commits)):
            chain.append(c)
            ps = parents.get(c, [])
            into = re.search(r" into '?([^'\s]+)'?", summaries.get(c, ""))
            foxtrot = (len(ps) == 2 and into is not None
                       and not any(same_branch(into.group(1), n) for n in names)
                       and any(same_branch(r, n) for r in recorded.get(ps[1], ()) for n in names))
            c = ps[1] if foxtrot else (ps[0] if ps else None)
        chain.reverse()
        if chain != commits or c != l["fork"]:
            issues["shape"].append(f"{l['name']}: lane is not the first-parent chain down to its fork")
        # swallowed: another branch's tip inside the lane.
        for c in commits[:-1]:
            for other in tips.get(c, []):
                if short_ref(other) not in shorts:
                    issues["swallowed"].append(f"{l['name']} holds the tip of {other} ({c[:10]})")
        # recorded: a commit merges recorded as another branch's tip, with no commit at or below
        # it recorded under the lane's own name (or an alias: a name recorded for its tip).
        own = names | recorded.get(l["tip"], set())
        def is_own(c):
            return any(same_branch(r, n) for r in recorded.get(c, ()) for n in own)
        below = []  # the lane's commits newest first, then its history below the fork
        below.extend(reversed(commits))
        c, steps = l["fork"], 0
        while c and c not in trunk_spine and steps < 100_000:
            below.append(c)
            ps = parents.get(c, [])
            c = ps[0] if ps else None
            steps += 1
        own_at = [i for i, c in enumerate(below) if is_own(c)]
        deepest_own = own_at[-1] if own_at else -1
        for i, c in enumerate(below[: len(commits)]):
            if c == l["tip"]:
                aliases = [r for r in recorded.get(c, ()) if not any(same_branch(r, n) for n in names)]
                if aliases:
                    issues["alias"].append(f"{l['name']}: tip recorded by merges as {sorted(aliases)}")
                continue
            foreign = [r for r in recorded.get(c, ()) if not any(same_branch(r, n) for n in own)]
            if foreign and i > deepest_own:
                issues["recorded-inside"].append(
                    f"{l['name']} holds {c[:10]}, recorded as the tip of {foreign[0]!r}, "
                    f"with none of its own history recorded below")
        # parent: the fork commit belongs to the parent lane.
        if l["fork"] and l["parent"]:
            p = by_id[l["parent"]]
            if p["commits"] and l["fork"] not in p["commits"]:
                issues["parent"].append(f"{l['name']}: fork {l['fork'][:10]} is not on {p['name']}")
        # cut-short: the branch's own recorded history continues below the fork. Judged by the
        # branch's own names, not aliases ('master' for a hotfix branch merged as master), and
        # not at the fork itself (a hotfix branch taken from a release commit).
        named_below = [i for i, c in enumerate(below)
                       if i > len(commits)
                       and any(same_branch(r, n) for r in recorded.get(c, ()) for n in names)]
        if named_below:
            c = below[named_below[-1]]
            issues["cut-short"].append(
                f"{l['name']}: stops at {l['fork'][:10]}, but {c[:10]} below it was recorded "
                f"as its own tip")
        # contained.
        merged = l["status"] == "Merged"
        if l["tip"] in in_trunk and not merged:
            issues["contained"].append(f"{l['name']}: tip is in a trunk but reported {l['status']}")
        # evidence for merged-but-not-contained.
        if merged and l["tip"] not in in_trunk:
            out = [e for e in l["edges_out"] if e["type"] != "SyncBackMerge"]
            ok = False
            for e in out:
                if e["type"] == "ForwardMerge" and e["source_tip"] == l["tip"] \
                        and l["tip"] in parents.get(e["merge"], []):
                    ok = True
                elif e["type"] == "SquashInferred" and e["inferred"]:
                    ok = landing_holds_change(repo, l, e["merge"], in_trunk, parents)
                    if not ok and args.offline:
                        issues["unconfirmed"].append(
                            f"{l['name']}: landing {e['merge'][:10]} holds a different version of "
                            f"its files (a patch match; git cherry not run offline)")
                        ok = True
                    ok = ok or cherry_verdict(repo, l, trunks) is True
                    if not ok:
                        issues["evidence"].append(
                            f"{l['name']}: landing {e['merge'][:10]} does not hold its change")
            if not ok and not any(e["type"] == "SquashInferred" for e in out):
                issues["evidence"].append(f"{l['name']}: merged, but no merge of its tip found")

    print(f"{repo}: {dump['commits']} commits, {len(trunks)} trunks, {len(live)} live lanes, "
          f"opened in {dump['open_ms']:.0f} ms")
    statuses = collections.Counter(l["status"] for l in live)
    print("  live statuses:", dict(statuses))
    checks = ["shape", "swallowed", "recorded-inside", "parent", "cut-short", "contained",
              "evidence"]
    for check in checks:
        found = issues.get(check, [])
        print(f"  {check:<16} {'ok' if not found else f'{len(found)} issue(s)'}")
        for msg in found[:8]:
            print(f"      {msg}")

    unconfirmed = issues.get("unconfirmed", [])
    if unconfirmed:
        print(f"  {'unconfirmed':<16} {len(unconfirmed)} squash claim(s) left to git cherry")
    aliases = issues.get("alias", [])
    print(f"  {'aliases':<16} {len(aliases)} lane(s) whose tip merges recorded under another name")
    for msg in aliases[:4]:
        print(f"      {msg}")

    if args.cherry:
        unmerged = [l for l in live if l["status"] != "Merged" and l["tip"] not in in_trunk]
        random.Random(args.seed).shuffle(unmerged)
        missed, checked = [], 0
        for l in unmerged[: args.cherry]:
            verdict = cherry_verdict(repo, l, trunks)
            if verdict is None:
                continue
            checked += 1
            if verdict:
                missed.append(l["name"])
        print(f"  cherry           {checked} unmerged branches checked with git cherry, "
              f"{len(missed)} actually merged by patch")
        for name in missed[:10]:
            print(f"      {name}")

    if args.old:
        compare(json.load(open(args.old)), dump)


def landing_holds_change(repo, lane, landing, in_trunk, parents):
    """True if the trunk commit's tree holds every file the branch changed since its merge base."""
    # The squash was taken against the trunk just before it landed.
    base = git(repo, "merge-base", landing + "^", lane["tip"], check=False).strip()
    if not base:
        return False
    diff = git(repo, "diff", "--no-renames", "--raw", "--no-abbrev", base, lane["tip"])
    want = {}
    for line in diff.splitlines():
        meta, path = line.split("\t", 1)
        want[path] = meta.split()[3]
    if not want:
        return False
    have = {}
    for path in want:
        out = git(repo, "ls-tree", landing, "--", path).strip()
        have[path] = out.split()[2] if out else "0" * 40
    return all(have[p] == want[p] for p in want)


def cherry_verdict(repo, lane, trunks):
    """git-trim's squash check against the default trunk; None if it can't be run."""
    trunk = trunks[0]["tip"]
    try:
        base = git(repo, "merge-base", trunk, lane["tip"]).strip()
        if not base:
            return None
        tree = git(repo, "rev-parse", lane["tip"] + "^{tree}").strip()
        if tree == git(repo, "rev-parse", base + "^{tree}").strip():
            return None
        tmp = git(repo, "commit-tree", tree, "-p", base, "-m", "validate").strip()
        out = git(repo, "cherry", trunk, tmp).strip()
        if out.startswith("-"):
            return True
        per_commit = git(repo, "cherry", trunk, lane["tip"]).split()
        signs = set(per_commit[0::2])
        return signs == {"-"}
    except RuntimeError:
        return None


def compare(old, new):
    old_live = {l["id"]: l for l in old["lanes"] if l["kind"] in ("Live", "Trunk")}
    new_live = {l["id"]: l for l in new["lanes"] if l["kind"] in ("Live", "Trunk")}
    moved, status, gone, added = [], [], [], []
    for lid, n in new_live.items():
        o = old_live.get(lid)
        if not o:
            added.append(n["name"])
            continue
        if (o["fork"], o["count"]) != (n["fork"], n["count"]):
            moved.append(f"{n['name']}: {o['count']} -> {n['count']} commits, fork "
                         f"{(o['fork'] or '-')[:10]} -> {(n['fork'] or '-')[:10]}")
        if o["status"] != n["status"]:
            status.append(f"{n['name']}: {o['status']} -> {n['status']}")
    gone = [o["name"] for lid, o in old_live.items() if lid not in new_live]
    print(f"  vs old engine:   {len(moved)} lanes start elsewhere, {len(status)} statuses changed, "
          f"{len(added)} new lanes, {len(gone)} lanes gone")
    for title, items in (("start", moved), ("status", status), ("new", added), ("gone", gone)):
        transitions = collections.Counter(s.split(": ", 1)[1] for s in items) if title == "status" else None
        if transitions:
            print(f"      status changes: {dict(transitions)}")
        for msg in items[:6]:
            print(f"      {title}: {msg}")


if __name__ == "__main__":
    sys.exit(main())
