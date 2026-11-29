import { CalendarRange } from "lucide-react";
import { useState } from "react";
import { useGitMapStore } from "../store/useGitMapStore";
import { defaultRangeInputs, formatRangeLabel, rangeFromInputs, toDateInput } from "./dateRange";
import { Popover } from "./ui/Popover";
import { buttonClass, cx, FIELD, FOCUS_RING } from "./ui/styles";

/** Toolbar control for `TimeWindow::Custom`: a button that opens a from/to date popover. */
export function DateRangePicker() {
  const graph = useGitMapStore((s) => s.graph);
  const timeWindow = useGitMapStore((s) => s.timeWindow);
  const setTimeWindow = useGitMapStore((s) => s.setTimeWindow);

  const [open, setOpen] = useState(false);
  const [fromValue, setFromValue] = useState("");
  const [toValue, setToValue] = useState("");

  const active = timeWindow.kind === "custom" ? timeWindow : null;
  const parsed = rangeFromInputs(fromValue, toValue);

  const onOpenChange = (next: boolean) => {
    if (next) {
      if (!graph) return;
      // Seed the inputs each time so an abandoned edit never lingers.
      const initial = defaultRangeInputs(graph.min_ts, graph.max_ts, active);
      setFromValue(initial.from);
      setToValue(initial.to);
    }
    setOpen(next);
  };

  const apply = () => {
    if ("error" in parsed) return;
    setOpen(false);
    void setTimeWindow({ kind: "custom", from: parsed.from, to: parsed.to });
  };

  const repoMin = graph ? toDateInput(graph.min_ts) : undefined;
  const repoMax = graph ? toDateInput(graph.max_ts) : undefined;

  return (
    <Popover
      open={open}
      onOpenChange={onOpenChange}
      align="end"
      label="Custom date range"
      panelClassName="w-64 p-3"
      trigger={(props, isOpen) => (
        <button
          type="button"
          {...props}
          disabled={!graph}
          title="Custom date range"
          className={cx(
            "inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2 text-[11px] font-medium tabular-nums transition-colors",
            "disabled:pointer-events-none disabled:opacity-40",
            active
              ? "border-hairline-strong bg-elevated text-ink"
              : "border-hairline text-ink-muted hover:text-ink",
            isOpen && "bg-hover text-ink",
            FOCUS_RING,
          )}
        >
          <CalendarRange className={cx("h-3.5 w-3.5", active && "text-accent")} />
          {active ? formatRangeLabel(active.from, active.to) : "Range"}
        </button>
      )}
    >
      {(close) => (
        <form
          // min/max only guide the date pickers; a range past the repository's ends is valid.
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            apply();
          }}
        >
          <h3 className="mb-2.5 font-mono text-[9.5px] font-medium tracking-[0.12em] text-ink-muted uppercase">
            Custom range
          </h3>
          <div className="space-y-2">
            {(
              [
                ["From", fromValue, setFromValue],
                ["To", toValue, setToValue],
              ] as const
            ).map(([label, value, setValue]) => (
              <label
                key={label}
                className="flex items-center justify-between gap-2 text-[11px] text-ink-secondary"
              >
                {label}
                <input
                  type="date"
                  value={value}
                  min={repoMin}
                  max={repoMax}
                  onChange={(e) => setValue(e.target.value)}
                  className={cx(FIELD, "w-40 font-mono")}
                />
              </label>
            ))}
          </div>
          {"error" in parsed && (
            <div className="mt-2 text-[11px] text-diff-del-ink" role="alert">
              {parsed.error}
            </div>
          )}
          <div className="mt-3 flex justify-end gap-1.5 border-t border-hairline pt-2.5">
            <button type="button" onClick={close} className={buttonClass("ghost")}>
              Cancel
            </button>
            <button type="submit" disabled={"error" in parsed} className={buttonClass("primary")}>
              Apply
            </button>
          </div>
        </form>
      )}
    </Popover>
  );
}
