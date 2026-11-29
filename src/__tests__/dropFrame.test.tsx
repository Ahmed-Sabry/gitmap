// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type DragPayload =
  | { type: "enter"; paths: string[]; position: { x: number; y: number } }
  | { type: "over"; position: { x: number; y: number } }
  | { type: "drop"; paths: string[]; position: { x: number; y: number } }
  | { type: "leave" };

let emitDrag: (payload: DragPayload) => void = () => {};

vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({
    onDragDropEvent: (handler: (e: { payload: DragPayload }) => void) => {
      emitDrag = (payload) => handler({ payload });
      return Promise.resolve(() => {});
    },
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: () => Promise.resolve(() => {}) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
// The panes need a real canvas and backend; the frame is all this suite looks at.
for (const mod of ["BranchCanvas", "BranchSidebar", "CommandPalette", "LineageSpotlight", "Toolbar", "TrunkSettingsModal"]) {
  vi.doMock(`../components/${mod}`, () => ({ [mod]: () => null }));
}

const { App } = await import("../App");
const { useGitMapStore } = await import("../store/useGitMapStore");

const initial = useGitMapStore.getState();
const at = { x: 10, y: 10 };
let openRepository: ReturnType<typeof vi.fn<(path: string) => Promise<void>>>;

beforeEach(() => {
  openRepository = vi.fn(async (_path: string) => {});
  useGitMapStore.setState({ ...initial, openRepository, loadRecentRepos: async () => {} }, true);
});
afterEach(cleanup);

describe("drop-target frame", () => {
  it("appears while a folder is dragged over the window and names it", () => {
    render(<App />);
    expect(screen.queryByText("Drop to open repository")).not.toBeInTheDocument();

    act(() => emitDrag({ type: "enter", paths: ["/Users/dev/Repos/klipsa/"], position: at }));
    expect(screen.getByText("Drop to open repository")).toBeInTheDocument();
    expect(screen.getByText("klipsa")).toBeInTheDocument();

    act(() => emitDrag({ type: "over", position: at }));
    expect(screen.getByText("Drop to open repository")).toBeInTheDocument();

    act(() => emitDrag({ type: "leave" }));
    expect(screen.queryByText("Drop to open repository")).not.toBeInTheDocument();
    expect(openRepository).not.toHaveBeenCalled();
  });

  it("notes extra folders and opens the first one on drop", () => {
    render(<App />);
    act(() => emitDrag({ type: "enter", paths: ["/a/one", "/a/two", "/a/three"], position: at }));
    expect(screen.getByText(/\+ 2 more/)).toBeInTheDocument();

    act(() => emitDrag({ type: "drop", paths: ["/a/one", "/a/two", "/a/three"], position: at }));
    expect(screen.queryByText("Drop to open repository")).not.toBeInTheDocument();
    expect(openRepository).toHaveBeenCalledWith("/a/one");
  });

  it("ignores drags that carry no paths", () => {
    render(<App />);
    act(() => emitDrag({ type: "enter", paths: [], position: at }));
    expect(screen.queryByText("Drop to open repository")).not.toBeInTheDocument();
  });
});
