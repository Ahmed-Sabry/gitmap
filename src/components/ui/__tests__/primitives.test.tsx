// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IconButton } from "../IconButton";
import { Kbd } from "../Kbd";
import { Popover } from "../Popover";
import { SegmentedControl, type SegmentedOption } from "../SegmentedControl";
import { StatusBadge } from "../StatusBadge";

afterEach(cleanup);

type Win = "30d" | "3m" | "1y" | "all";

const OPTIONS: SegmentedOption<Win>[] = [
  { value: "30d", label: "30D", title: "Last 30 days" },
  { value: "3m", label: "3M", title: "Last 3 months", disabled: true },
  { value: "1y", label: "1Y", title: "Last year" },
  { value: "all", label: "All", title: "All history" },
];

function Segmented({ initial = "30d", onChange }: { initial?: Win | null; onChange?: (v: Win) => void }) {
  const [value, setValue] = useState<Win | null>(initial);
  return (
    <SegmentedControl
      label="Time window"
      options={OPTIONS}
      value={value}
      onChange={(v) => {
        setValue(v);
        onChange?.(v);
      }}
    />
  );
}

describe("SegmentedControl", () => {
  it("exposes a radio group with the current value checked", () => {
    render(<Segmented />);
    expect(screen.getByRole("radiogroup", { name: "Time window" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Last 30 days" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("radio", { name: "Last year" })).toHaveAttribute("aria-checked", "false");
  });

  it("selects on click and ignores clicks on the current value", () => {
    const onChange = vi.fn();
    render(<Segmented onChange={onChange} />);
    fireEvent.click(screen.getByRole("radio", { name: "Last 30 days" }));
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("radio", { name: "All history" }));
    expect(onChange).toHaveBeenCalledWith("all");
    expect(screen.getByRole("radio", { name: "All history" })).toHaveAttribute("aria-checked", "true");
  });

  it("has a single tab stop on the checked segment", () => {
    render(<Segmented initial="1y" />);
    const tabbable = screen.getAllByRole("radio").filter((r) => r.tabIndex === 0);
    expect(tabbable).toHaveLength(1);
    expect(tabbable[0]).toHaveAccessibleName("Last year");
  });

  it("moves with arrow keys, skipping disabled segments and wrapping", () => {
    const onChange = vi.fn();
    render(<Segmented onChange={onChange} />);
    const first = screen.getByRole("radio", { name: "Last 30 days" });
    first.focus();

    fireEvent.keyDown(first, { key: "ArrowRight" });
    const year = screen.getByRole("radio", { name: "Last year" });
    expect(onChange).toHaveBeenLastCalledWith("1y"); // skipped disabled "3m"
    expect(year).toHaveFocus();

    fireEvent.keyDown(year, { key: "ArrowLeft" });
    expect(onChange).toHaveBeenLastCalledWith("30d");

    fireEvent.keyDown(first, { key: "ArrowLeft" });
    expect(onChange).toHaveBeenLastCalledWith("all"); // wrapped
  });

  it("supports Home and End", () => {
    const onChange = vi.fn();
    render(<Segmented initial="1y" onChange={onChange} />);
    const year = screen.getByRole("radio", { name: "Last year" });
    fireEvent.keyDown(year, { key: "End" });
    expect(onChange).toHaveBeenLastCalledWith("all");
    fireEvent.keyDown(screen.getByRole("radio", { name: "All history" }), { key: "Home" });
    expect(onChange).toHaveBeenLastCalledWith("30d");
  });

  it("checks nothing for a value outside the options but stays reachable", () => {
    render(<Segmented initial={null} />);
    const radios = screen.getAllByRole("radio");
    expect(radios.every((r) => r.getAttribute("aria-checked") === "false")).toBe(true);
    expect(radios[0].tabIndex).toBe(0);
  });
});

function renderPopover(props: Partial<Parameters<typeof Popover>[0]> = {}) {
  return render(
    <div>
      <button type="button">Outside</button>
      <Popover
        label="Filters"
        trigger={(p) => (
          <button type="button" {...p}>
            Filters
          </button>
        )}
        {...props}
      >
        {props.children ?? <input aria-label="Inside field" />}
      </Popover>
    </div>,
  );
}

describe("Popover", () => {
  it("toggles from its trigger and wires aria attributes", () => {
    renderPopover();
    const trigger = screen.getByRole("button", { name: "Filters" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(trigger);
    const dialog = screen.getByRole("dialog", { name: "Filters" });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger).toHaveAttribute("aria-controls", dialog.id);

    fireEvent.click(trigger);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("closes on Escape, refocuses the trigger and swallows the key", () => {
    const globalEscape = vi.fn();
    window.addEventListener("keydown", globalEscape);
    try {
      renderPopover({ defaultOpen: true });
      fireEvent.keyDown(screen.getByLabelText("Inside field"), { key: "Escape" });
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.getByRole("button", { name: "Filters" })).toHaveFocus();
      expect(globalEscape).not.toHaveBeenCalled();

      // Once closed, Escape flows to global shortcuts again.
      fireEvent.keyDown(document.body, { key: "Escape" });
      expect(globalEscape).toHaveBeenCalledTimes(1);
    } finally {
      window.removeEventListener("keydown", globalEscape);
    }
  });

  it("closes on outside pointer-down but not inside", () => {
    renderPopover({ defaultOpen: true });
    fireEvent.pointerDown(screen.getByLabelText("Inside field"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole("button", { name: "Outside" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("reports changes in controlled mode without owning state", () => {
    const onOpenChange = vi.fn();
    renderPopover({ open: true, onOpenChange });
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.getByRole("dialog")).toBeInTheDocument(); // parent decides
  });

  it("passes close to function children", () => {
    renderPopover({
      defaultOpen: true,
      children: (close: () => void) => (
        <button type="button" onClick={close}>
          Apply
        </button>
      ),
    });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("IconButton, Kbd, StatusBadge", () => {
  it("IconButton names itself and reflects toggle state", () => {
    render(
      <IconButton label="Fit to screen" active={false}>
        <svg />
      </IconButton>,
    );
    const btn = screen.getByRole("button", { name: "Fit to screen" });
    expect(btn).toHaveAttribute("aria-pressed", "false");
    expect(btn).toHaveAttribute("title", "Fit to screen");
    expect(btn).toHaveAttribute("type", "button");
  });

  it("Kbd renders one cap per key", () => {
    const { container } = render(<Kbd keys={["⌘", "K"]} />);
    expect(container.querySelectorAll("kbd")).toHaveLength(2);
  });

  it("StatusBadge labels branch statuses and file changes", () => {
    render(
      <>
        <StatusBadge status="MergedAndDeleted" />
        <StatusBadge change="Deleted" />
      </>,
    );
    expect(screen.getByText("Deleted / Reconstructed")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "Deleted" })).toHaveTextContent("D");
  });
});
