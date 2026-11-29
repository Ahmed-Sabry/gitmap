// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useGitMapStore } from "../../store/useGitMapStore";
import type { GraphPayload, RepoSummary } from "../../types/gitmap";
import { DateRangePicker } from "../DateRangePicker";
import { toDateInput } from "../dateRange";
import { FiltersPopover, Toolbar } from "../Toolbar";

const initial = useGitMapStore.getState();

beforeEach(() => useGitMapStore.setState(initial, true));
afterEach(cleanup);

const DAY = 86_400;
const graph = { min_ts: 1_700_000_000, max_ts: 1_700_000_000 + 400 * DAY } as GraphPayload;

describe("FiltersPopover", () => {
  it("is unavailable until a repository is open", () => {
    render(<FiltersPopover />);
    expect(screen.getByRole("button", { name: "Filters" })).toBeDisabled();
  });

  it("toggles filters and shows how many are active", () => {
    useGitMapStore.setState({ summary: { repo_id: "r" } as RepoSummary });
    render(<FiltersPopover />);
    fireEvent.click(screen.getByRole("button", { name: "Filters" }));
    const panel = screen.getByRole("dialog", { name: "Declutter filters" });

    fireEvent.click(within(panel).getByRole("switch", { name: /Hide stale/ }));
    fireEvent.click(within(panel).getByRole("switch", { name: /Group linear/ }));
    expect(useGitMapStore.getState().filters).toEqual({
      groupLinear: true,
      hideSyncMerges: false,
      hideStale: true,
    });
    expect(within(panel).getByRole("switch", { name: /Hide stale/ })).toBeChecked();
    expect(screen.getByRole("button", { name: "Filters, 2 active" })).toBeInTheDocument();

    fireEvent.click(within(panel).getByRole("button", { name: "Reset" }));
    expect(Object.values(useGitMapStore.getState().filters)).not.toContain(true);
    expect(screen.getByRole("button", { name: "Filters" })).toBeInTheDocument();
  });
});

describe("DateRangePicker", () => {
  it("is disabled until a repository is loaded", () => {
    render(<DateRangePicker />);
    expect(screen.getByRole("button", { name: /Range/ })).toBeDisabled();
  });

  it("seeds the inputs from the repository span and applies a custom window", () => {
    useGitMapStore.setState({ graph });
    render(<DateRangePicker />);
    fireEvent.click(screen.getByRole("button", { name: /Range/ }));
    const panel = screen.getByRole("dialog", { name: "Custom date range" });
    // No custom range yet: the last 90 days of the repository's history.
    expect(within(panel).getByLabelText("From")).toHaveValue(toDateInput(graph.max_ts - 90 * DAY));
    expect(within(panel).getByLabelText("To")).toHaveValue(toDateInput(graph.max_ts));

    fireEvent.click(within(panel).getByRole("button", { name: "Apply" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(useGitMapStore.getState().timeWindow.kind).toBe("custom");
  });

  it("dismisses on Escape without letting the key reach other shortcuts", () => {
    useGitMapStore.setState({ graph });
    render(<DateRangePicker />);
    let reachedWindow = false;
    const onKey = () => (reachedWindow = true);
    window.addEventListener("keydown", onKey);
    fireEvent.click(screen.getByRole("button", { name: /Range/ }));
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    window.removeEventListener("keydown", onKey);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(reachedWindow).toBe(false);
  });
});

describe("Toolbar", () => {
  it("drives the time window, sidebar and palette", () => {
    useGitMapStore.setState({ summary: { repo_name: "gitmap" } as RepoSummary });
    render(<Toolbar onOpenRepo={() => {}} />);

    const windows = screen.getByRole("radiogroup", { name: "Time window" });
    expect(within(windows).getByRole("radio", { name: "All history" })).toBeChecked();
    fireEvent.click(within(windows).getByRole("radio", { name: "Last 3 months" }));
    expect(useGitMapStore.getState().timeWindow).toEqual({ kind: "months3" });

    const sidebar = screen.getByRole("button", { name: "Toggle branch index" });
    expect(sidebar).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(sidebar);
    expect(useGitMapStore.getState().isSidebarOpen).toBe(false);
    expect(sidebar).toHaveAttribute("aria-pressed", "false");

    fireEvent.click(screen.getByRole("button", { name: /Search commits/ }));
    expect(useGitMapStore.getState().isPaletteOpen).toBe(true);
  });

  it("disables the sidebar toggle until a repository is open", () => {
    render(<Toolbar onOpenRepo={() => {}} />);
    expect(screen.getByRole("button", { name: "Toggle branch index" })).toBeDisabled();
  });

  it("leaves no preset checked for a custom range and drops the zoom controls", () => {
    useGitMapStore.setState({ timeWindow: { kind: "custom", from: 0, to: DAY } });
    render(<Toolbar onOpenRepo={() => {}} />);
    expect(screen.queryAllByRole("radio", { checked: true })).toHaveLength(0);
    expect(screen.queryByRole("button", { name: /Zoom/ })).not.toBeInTheDocument();
  });

  it("is the window drag handle", () => {
    const { container } = render(<Toolbar onOpenRepo={() => {}} />);
    expect(container.querySelector("header")).toHaveAttribute("data-tauri-drag-region");
  });
});
