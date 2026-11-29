// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useGitMapStore } from "../../store/useGitMapStore";
import type { RepoSummary, SearchHit } from "../../types/gitmap";
import { CommandPalette } from "../CommandPalette";
import { parsePatterns, TrunkSettingsModal } from "../TrunkSettingsModal";

const initial = useGitMapStore.getState();
beforeEach(() => {
  useGitMapStore.setState(initial, true);
  // jsdom doesn't lay out, so it has no scrollIntoView.
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(cleanup);

const hit = (kind: SearchHit["kind"], title: string, extra: Partial<SearchHit> = {}): SearchHit => ({
  kind,
  id: `${kind}:${title}`,
  title,
  subtitle: `${kind} subtitle`,
  sha: null,
  branch_id: null,
  score: 1,
  ...extra,
});

describe("CommandPalette", () => {
  function openWith(hits: SearchHit[]) {
    useGitMapStore.setState({ isPaletteOpen: true, searchQuery: "canvas", searchHits: hits });
    render(<CommandPalette />);
  }

  it("lists hits as options with kind badges and keyboard hints", () => {
    openWith([hit("Commit", "feat: ruler", { sha: "abc" }), hit("Branch", "ui/rail", { branch_id: "b1" })]);
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(2);
    expect(options[0]).toHaveTextContent("feat: ruler");
    expect(options[1]).toHaveTextContent("Branch");
    expect(options[0]).toHaveAttribute("aria-selected", "true");
    for (const hint of ["Navigate", "Open", "Close"]) expect(screen.getByText(hint)).toBeInTheDocument();
    expect(screen.getByText("2 results")).toBeInTheDocument();
  });

  it("moves with the arrows and opens the active hit on Enter", () => {
    const selectBranch = vi.fn(async () => {});
    useGitMapStore.setState({ selectBranch });
    openWith([hit("Commit", "feat: ruler", { sha: "abc" }), hit("Branch", "ui/rail", { branch_id: "b1" })]);
    const input = screen.getByRole("combobox");
    fireEvent.keyDown(input, { key: "ArrowDown" });
    expect(screen.getAllByRole("option")[1]).toHaveAttribute("aria-selected", "true");
    expect(input).toHaveAttribute("aria-activedescendant", screen.getAllByRole("option")[1].id);
    fireEvent.keyDown(input, { key: "Enter" });
    expect(selectBranch).toHaveBeenCalledWith("b1", { fit: true });
    expect(useGitMapStore.getState().isPaletteOpen).toBe(false);
  });

  it("closes on Escape without the key reaching the canvas", () => {
    openWith([]);
    let reachedWindow = false;
    const onKey = () => (reachedWindow = true);
    window.addEventListener("keydown", onKey);
    fireEvent.keyDown(screen.getByRole("combobox"), { key: "Escape" });
    window.removeEventListener("keydown", onKey);
    expect(useGitMapStore.getState().isPaletteOpen).toBe(false);
    expect(reachedWindow).toBe(false);
  });

  it("says when nothing matches", () => {
    openWith([]);
    expect(screen.getByText("Nothing matches “canvas”.")).toBeInTheDocument();
  });

  it("toggles on Ctrl/⌘+K", () => {
    render(<CommandPalette />);
    act(() => {
      fireEvent.keyDown(window, { key: "k", metaKey: true, ctrlKey: true });
    });
    expect(useGitMapStore.getState().isPaletteOpen).toBe(true);
  });
});

describe("TrunkSettingsModal", () => {
  const summary = { trunk_patterns: ["main", "release/*"] } as RepoSummary;

  it("parses comma-separated patterns", () => {
    expect(parsePatterns(" main, ,release/* ,")).toEqual(["main", "release/*"]);
  });

  it("previews the patterns and submits them with Enter", () => {
    const setTrunkPatterns = vi.fn(async () => {});
    useGitMapStore.setState({ isTrunkSettingsOpen: true, summary, setTrunkPatterns });
    render(<TrunkSettingsModal />);
    const input = screen.getByRole("textbox", { name: "Trunk branch patterns" });
    expect(input).toHaveValue("main, release/*");
    fireEvent.change(input, { target: { value: "main, develop" } });
    expect(screen.getByRole("list", { name: "Parsed patterns" })).toHaveTextContent("maindevelop");
    fireEvent.submit(input.closest("form")!);
    expect(setTrunkPatterns).toHaveBeenCalledWith(["main", "develop"]);
  });

  it("blocks an empty pattern list", () => {
    useGitMapStore.setState({ isTrunkSettingsOpen: true, summary });
    render(<TrunkSettingsModal />);
    fireEvent.change(screen.getByRole("textbox"), { target: { value: " , " } });
    expect(screen.getByText("Add at least one pattern.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reconstruct graph" })).toBeDisabled();
  });

  it("closes on Escape", () => {
    useGitMapStore.setState({ isTrunkSettingsOpen: true, summary });
    render(<TrunkSettingsModal />);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(useGitMapStore.getState().isTrunkSettingsOpen).toBe(false);
  });
});
