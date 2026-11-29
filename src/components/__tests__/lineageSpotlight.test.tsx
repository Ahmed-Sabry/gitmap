// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useGitMapStore } from "../../store/useGitMapStore";
import type { CommitDetails, GraphPayload, LineageInfo } from "../../types/gitmap";
import { LineageRail } from "../LineageRail";
import { LineageSpotlight } from "../LineageSpotlight";

const initial = useGitMapStore.getState();
beforeEach(() => useGitMapStore.setState(initial, true));
afterEach(cleanup);

function lineage(overrides: Partial<LineageInfo> = {}): LineageInfo {
  return {
    commit_sha: "c0ffee1234",
    taken_from: {
      branch_id: "main",
      branch_name: "main",
      base_commit_sha: "base1234",
      base_commit_short_sha: "base123",
      base_commit_summary: "Initial commit",
      base_commit_timestamp: 1_700_000_000,
    },
    created_in: {
      branch_id: "feat",
      branch_name: "feat/rail",
      status: "Merged",
      kind: "Ghost",
      commit_index: 2,
      total_commits_in_branch: 3,
    },
    merged_into: {
      is_merged: true,
      direct_target: {
        branch_id: "main",
        branch_name: "main",
        merge_commit_sha: "merge1234",
        merge_commit_short_sha: "merge12",
        merge_timestamp: 1_700_100_000,
        merger: "Ada",
      },
      downstream_reach: [
        {
          branch_id: "rel",
          branch_name: "release/2.0",
          via_merge_sha: "rel1234",
          via_merge_short_sha: "rel1234",
          merge_timestamp: 1_700_200_000,
        },
      ],
      containing_tags: ["v2.0.0"],
    },
    highlight_shas: [],
    highlight_branch_ids: [],
    highlight_edge_ids: [],
    ...overrides,
  };
}

describe("LineageRail", () => {
  const rail = (l: LineageInfo) => {
    const onLocate = vi.fn();
    render(<LineageRail lineage={l} statusOf={() => "Trunk"} onLocate={onLocate} />);
    return onLocate;
  };

  it("tells origin → branch → destination, reach and tags, with Locate on each", () => {
    const onLocate = rail(lineage());
    const stations = [...screen.getByRole("list", { name: "Lineage" }).children];
    expect(stations.map((s) => s.textContent)).toEqual([
      expect.stringContaining("Taken frommain"),
      expect.stringContaining("Created infeat/rail"),
      expect.stringContaining("Merged intomain"),
      expect.stringContaining("Also reachedrelease/2.0"),
    ]);
    expect(screen.getByText("Commit 2 of 3")).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Tags containing this commit" })).toHaveTextContent("v2.0.0");

    fireEvent.click(screen.getByRole("button", { name: "Locate fork point on the map" }));
    fireEvent.click(screen.getByRole("button", { name: "Locate merge commit on the map" }));
    fireEvent.click(screen.getByRole("button", { name: "Locate merge into release/2.0 on the map" }));
    expect(onLocate.mock.calls.map((c) => c[0])).toEqual(["base1234", "merge1234", "rel1234"]);
  });

  it("marks an unmerged lane as open", () => {
    rail(
      lineage({
        created_in: { ...lineage().created_in, status: "Active" },
        merged_into: { is_merged: false, direct_target: null, downstream_reach: [], containing_tags: [] },
      }),
    );
    expect(screen.getByText("Open — not merged yet")).toBeInTheDocument();
  });

  it("puts trunk commits on the trunk with no origin", () => {
    rail(
      lineage({
        taken_from: null,
        created_in: { ...lineage().created_in, status: "Trunk", branch_name: "main" },
        merged_into: { is_merged: false, direct_target: null, downstream_reach: [], containing_tags: [] },
      }),
    );
    expect(screen.getByText("Root of the mainline")).toBeInTheDocument();
    expect(screen.getByText("On the trunk itself")).toBeInTheDocument();
  });
});

describe("LineageSpotlight", () => {
  const sheet = () => document.querySelector<HTMLElement>('aside[aria-label="Lineage spotlight"]')!;
  const details = {
    sha: "c0ffee1234",
    short_sha: "c0ffee1",
    author_name: "Ada",
    author_time: 1_700_000_000,
    summary: "feat: the rail",
    body: "Joins the\nwrapped lines.",
    rebased_hint: false,
  } as CommitDetails;

  function select() {
    useGitMapStore.setState({
      graph: { branches: [], commits: [] } as unknown as GraphPayload,
      selectedCommitSha: "c0ffee1234",
      lineage: lineage(),
      commitDetails: details,
      changedFiles: [
        { path: "src/components/LineageRail.tsx", old_path: null, status: "Added", additions: 12, deletions: 0 },
      ],
      fileDiffs: {
        "c0ffee1234:src/components/LineageRail.tsx": {
          path: "src/components/LineageRail.tsx",
          is_binary: false,
          truncated: false,
          lines: [
            { kind: "HunkHeader", content: "@@ -0,0 +1 @@", old_line: null, new_line: null },
            { kind: "Addition", content: "export const x = 1;", old_line: null, new_line: 1 },
          ],
        },
      },
    });
  }

  it("is collapsed and inert with nothing selected", () => {
    render(<LineageSpotlight />);
    expect(sheet()).toHaveAttribute("inert");
    expect(sheet()).toHaveClass("w-0");
  });

  it("slides in with the commit, its reflowed message and files", () => {
    select();
    render(<LineageSpotlight />);
    expect(sheet()).not.toHaveAttribute("inert");
    expect(screen.getByRole("heading", { name: "feat: the rail" })).toBeInTheDocument();
    expect(screen.getByText("Joins the wrapped lines.")).toBeInTheDocument();
    const files = screen.getByRole("region", { name: "Changed files" });
    expect(files).toHaveTextContent("+12");

    fireEvent.click(within(files).getByRole("button", { name: /LineageRail\.tsx/ }));
    const added = files.querySelector('[data-kind="Addition"]');
    expect(added).toHaveTextContent("export const x = 1;");
    expect(added).toHaveClass("bg-diff-add-bg");
  });

  it("closes from the × button and keeps its content while sliding shut", () => {
    select();
    render(<LineageSpotlight />);
    fireEvent.click(screen.getByRole("button", { name: "Close lineage spotlight" }));
    expect(useGitMapStore.getState().selectedCommitSha).toBeNull();
    expect(sheet()).toHaveAttribute("inert");
    expect(screen.getByText("feat: the rail")).toBeInTheDocument();
  });

  it("dims the previous commit while the next one loads", () => {
    select();
    render(<LineageSpotlight />);
    act(() => useGitMapStore.setState({ selectedCommitSha: "deadbeef99" }));
    expect(screen.getByText("deadbee")).toBeInTheDocument();
    expect(screen.getByText("Loading commit…")).toBeInTheDocument();
    expect(sheet().querySelector('[aria-busy="true"]')).not.toBeNull();
  });
});
