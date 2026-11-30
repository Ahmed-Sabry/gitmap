// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { MIN_ZOOM } from "../../canvas/viewport";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CanvasHud, formatZoom } from "../CanvasHud";
import { EmptyState, formatOpened } from "../EmptyState";

afterEach(cleanup);

function hud(zoomPercent = 100) {
  const handlers = {
    onZoomIn: vi.fn(),
    onZoomOut: vi.fn(),
    onResetZoom: vi.fn(),
    onFit: vi.fn(),
  };
  render(<CanvasHud zoomPercent={zoomPercent} {...handlers} />);
  return handlers;
}

describe("CanvasHud", () => {
  it("routes each control to its handler", () => {
    const h = hud(135);
    fireEvent.click(screen.getByRole("button", { name: "Zoom in" }));
    fireEvent.click(screen.getByRole("button", { name: "Zoom out" }));
    fireEvent.click(screen.getByRole("button", { name: /Zoom 135%/ }));
    fireEvent.click(screen.getByRole("button", { name: /Fit/ }));
    expect(h.onZoomIn).toHaveBeenCalledOnce();
    expect(h.onZoomOut).toHaveBeenCalledOnce();
    expect(h.onResetZoom).toHaveBeenCalledOnce();
    expect(h.onFit).toHaveBeenCalledOnce();
  });

  it("disables zoom buttons at the limits", () => {
    hud(MIN_ZOOM * 100);
    expect(screen.getByRole("button", { name: "Zoom out" })).toBeDisabled();
    cleanup();
    hud(20);
    expect(screen.getByRole("button", { name: "Zoom out" })).toBeEnabled();
    cleanup();
    hud(250);
    expect(screen.getByRole("button", { name: "Zoom in" })).toBeDisabled();
  });

  it("opens the legend popover", () => {
    hud();
    fireEvent.click(screen.getByRole("button", { name: "Legend" }));
    const legend = screen.getByRole("dialog", { name: "Map legend" });
    for (const label of ["Merge", "Squash / rebased", "Deleted", "Merge down", "Pull"]) {
      expect(legend).toHaveTextContent(label);
    }
  });
});

describe("EmptyState", () => {
  const now = Date.UTC(2026, 10, 29, 12);
  const recent = [
    { path: "/src/gitmap", name: "gitmap", lastOpened: now - 5 * 60_000 },
    { path: "/src/klipsa", name: "klipsa", lastOpened: now - 3 * 86_400_000 },
  ];

  it("opens the picker and recent repositories", () => {
    const onOpenRepo = vi.fn();
    const onOpenRecent = vi.fn();
    render(
      <EmptyState loading={false} recentRepos={recent} onOpenRepo={onOpenRepo} onOpenRecent={onOpenRecent} now={now} />,
    );
    fireEvent.click(screen.getByRole("button", { name: /Drop a repository folder/ }));
    expect(onOpenRepo).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole("button", { name: /klipsa/ }));
    expect(onOpenRecent).toHaveBeenCalledWith("/src/klipsa");
    expect(screen.getByText("5m ago")).toBeInTheDocument();
    expect(screen.getByText("3d ago")).toBeInTheDocument();
  });

  it("shows progress and hides the ledger when empty", () => {
    render(<EmptyState loading recentRepos={[]} onOpenRepo={() => {}} onOpenRecent={() => {}} />);
    expect(screen.getByRole("button", { name: /Opening repository/ })).toBeDisabled();
    expect(screen.queryByText("Recent")).toBeNull();
  });

  it("formatOpened steps from relative to dates", () => {
    expect(formatOpened(now - 10_000, now)).toBe("just now");
    expect(formatOpened(now - 2 * 3_600_000, now)).toBe("2h ago");
    expect(formatOpened(now - 40 * 86_400_000, now)).not.toMatch(/ago/);
  });
});

describe("formatZoom", () => {
  it("shows whole percentages, and decimals only when zoomed far out", () => {
    expect(formatZoom(135.4)).toBe("135");
    expect(formatZoom(4.25)).toBe("4.3");
    expect(formatZoom(2)).toBe("2");
    expect(formatZoom(0.034)).toBe("0.03");
  });
});
