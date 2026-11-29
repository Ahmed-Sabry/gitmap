// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useGitMapStore } from "../../store/useGitMapStore";
import type { BranchContainer, BranchStatus, GraphPayload } from "../../types/gitmap";
import { BranchSidebar } from "../BranchSidebar";

const initial = useGitMapStore.getState();

function lane(id: string, display_name: string, status: BranchStatus, commits = 1): BranchContainer {
  return {
    id,
    display_name,
    kind: status === "Trunk" ? "Trunk" : "Ghost",
    status,
    name_source: "MergeMessage",
    refs: [],
    pr_number: null,
    parent_branch_id: null,
    fork_commit_sha: null,
    tip_commit_sha: id,
    direct_merge_commit_sha: null,
    target_branch_id: null,
    commit_shas: Array.from({ length: commits }, (_, i) => `${id}${i}`),
    merge_edges: [],
    swimlane_row: 0,
    start_col: 0,
    end_col: 0,
    first_ts: 0,
    last_ts: 0,
  };
}

const branches = [
  lane("t", "main", "Trunk", 16),
  lane("m1", "ui/canvas-hud", "MergedAndDeleted", 2),
  lane("m2", "fix/engine-review", "Merged", 10),
  lane("a", "feat/rail", "Active", 3),
  lane("s", "old/spike", "Stale"),
  lane("d1", "dev", "Merged"),
  lane("d2", "dev", "Merged"),
];

beforeEach(() =>
  useGitMapStore.setState(
    { ...initial, graph: { branches, commits: [] } as unknown as GraphPayload },
    true,
  ),
);
afterEach(cleanup);

const rail = () => document.querySelector<HTMLElement>('aside[aria-label="Branch index"]')!;

describe("BranchSidebar", () => {
  it("lists lanes by section with tabular counts", () => {
    render(<BranchSidebar />);
    const merged = screen.getByRole("region", { name: "Merged · reconstructed" });
    expect(within(merged).getByRole("button", { name: /fix\/engine-review/ })).toHaveTextContent("10");
    expect(screen.getByRole("region", { name: "Active · open" })).toHaveTextContent("old/spike");
  });

  it("folds lanes that share a name into an expandable group", () => {
    render(<BranchSidebar />);
    const group = screen.getByRole("button", { name: /dev\s*×2/ });
    expect(group).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(group);
    expect(group).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByRole("button", { name: /^dev\s*1$/ })).toHaveLength(2);
  });

  it("filters by name and clears on Escape without the key escaping the input", () => {
    render(<BranchSidebar />);
    const input = screen.getByRole("textbox", { name: "Filter branches" });
    fireEvent.change(input, { target: { value: "CANVAS" } });
    expect(screen.getByText("1/7")).toBeInTheDocument();
    expect(screen.queryByText("main")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /ui\/canvas-hud/ })).toBeInTheDocument();

    let reachedWindow = false;
    const onKey = () => (reachedWindow = true);
    window.addEventListener("keydown", onKey);
    fireEvent.keyDown(input, { key: "Escape" });
    window.removeEventListener("keydown", onKey);
    expect(input).toHaveValue("");
    expect(reachedWindow).toBe(false);
    expect(screen.getByText("main")).toBeInTheDocument();
  });

  it("says when nothing matches", () => {
    render(<BranchSidebar />);
    fireEvent.change(screen.getByRole("textbox", { name: "Filter branches" }), {
      target: { value: "nope" },
    });
    expect(screen.getByText("No branches match “nope”.")).toBeInTheDocument();
  });

  it("selects a lane and marks it current", () => {
    render(<BranchSidebar />);
    fireEvent.click(screen.getByRole("button", { name: /feat\/rail/ }));
    expect(useGitMapStore.getState().selectedBranchId).toBe("a");
    expect(screen.getByRole("button", { name: /feat\/rail/ })).toHaveAttribute("aria-current", "true");
  });

  it("honours Hide stale", () => {
    useGitMapStore.setState({ filters: { ...initial.filters, hideStale: true } });
    render(<BranchSidebar />);
    expect(screen.queryByText("old/spike")).not.toBeInTheDocument();
  });

  it("collapses to an inert zero-width rail", () => {
    render(<BranchSidebar />);
    expect(rail()).not.toHaveAttribute("inert");
    expect(rail()).toHaveClass("w-60");
    act(() => useGitMapStore.getState().toggleSidebar());
    expect(rail()).toHaveAttribute("inert");
    expect(rail()).toHaveAttribute("aria-hidden", "true");
    expect(rail()).toHaveClass("w-0");
  });

  it("stays collapsed with no repository open", () => {
    useGitMapStore.setState({ graph: null });
    render(<BranchSidebar />);
    expect(rail()).toHaveAttribute("inert");
  });
});
