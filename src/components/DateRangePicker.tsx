import { CalendarRange } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useGitMapStore } from "../store/useGitMapStore";
import { defaultRangeInputs, formatRangeLabel, rangeFromInputs, toDateInput } from "./dateRange";

/** Toolbar control for `TimeWindow::Custom`: a button that opens a from/to date popover. */
export function DateRangePicker() {
  const graph = useGitMapStore((s) => s.graph);
  const timeWindow = useGitMapStore((s) => s.timeWindow);
  const setTimeWindow = useGitMapStore((s) => s.setTimeWindow);

  const [open, setOpen] = useState(false);
  const [fromValue, setFromValue] = useState("");
  const [toValue, setToValue] = useState("");
  const rootRef = useRef<HTMLDivElement>(null);

  const active = timeWindow.kind === "custom" ? timeWindow : null;
  const parsed = rangeFromInputs(fromValue, toValue);

  const openPicker = () => {
    if (!graph) return;
    const initial = defaultRangeInputs(graph.min_ts, graph.max_ts, active);
    setFromValue(initial.from);
    setToValue(initial.to);
    setOpen(true);
  };

  // Close on Escape or a click outside the popover.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const onPointer = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointer);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  const apply = () => {
    if ("error" in parsed) return;
    setOpen(false);
    void setTimeWindow({ kind: "custom", from: parsed.from, to: parsed.to });
  };

  const repoMin = graph ? toDateInput(graph.min_ts) : undefined;
  const repoMax = graph ? toDateInput(graph.max_ts) : undefined;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => (open ? setOpen(false) : openPicker())}
        disabled={!graph}
        title="Custom date range"
        aria-expanded={open}
        className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] font-medium transition disabled:opacity-40 ${
          active ? "bg-sky-500/20 text-sky-300" : "text-slate-400 hover:text-slate-200"
        }`}
      >
        <CalendarRange className="h-3.5 w-3.5" />
        {active ? formatRangeLabel(active.from, active.to) : "Range"}
      </button>

      {open && (
        <div className="absolute right-0 top-full z-40 mt-2 w-64 rounded-lg border border-slate-700 bg-slate-900 p-3 shadow-2xl">
          <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Custom range
          </div>
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              apply();
            }}
          >
            <label className="flex items-center justify-between gap-2 text-xs text-slate-300">
              From
              <input
                type="date"
                value={fromValue}
                min={repoMin}
                max={repoMax}
                onChange={(e) => setFromValue(e.target.value)}
                className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100 [color-scheme:dark]"
              />
            </label>
            <label className="flex items-center justify-between gap-2 text-xs text-slate-300">
              To
              <input
                type="date"
                value={toValue}
                min={repoMin}
                max={repoMax}
                onChange={(e) => setToValue(e.target.value)}
                className="rounded border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-slate-100 [color-scheme:dark]"
              />
            </label>
            {"error" in parsed && (
              <div className="text-[11px] text-rose-300" role="alert">
                {parsed.error}
              </div>
            )}
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded px-2 py-1 text-xs text-slate-400 hover:text-slate-200"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={"error" in parsed}
                className="rounded bg-sky-500/20 px-2.5 py-1 text-xs font-medium text-sky-300 hover:bg-sky-500/30 disabled:opacity-40"
              >
                Apply
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
