import { useRef, type KeyboardEvent, type ReactNode } from "react";
import { cx, FOCUS_RING } from "./styles";

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  /** Tooltip and accessible name when `label` is terse (e.g. "1Y" → "Last year"). */
  title?: string;
  disabled?: boolean;
}

export interface SegmentedControlProps<T extends string> {
  options: readonly SegmentedOption<T>[];
  /** May be a value outside `options` (e.g. a custom range) — then no segment is checked. */
  value: T | null;
  onChange: (value: T) => void;
  /** Accessible name for the group. */
  label: string;
  size?: "sm" | "md";
  className?: string;
}

/**
 * Mutually exclusive choice as a radio group: one tab stop, arrow keys / Home / End move and
 * select, disabled segments are skipped.
 */
export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  label,
  size = "md",
  className,
}: SegmentedControlProps<T>) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);

  const checkedIndex = options.findIndex((o) => o.value === value);
  const firstEnabled = options.findIndex((o) => !o.disabled);
  const tabStop = checkedIndex >= 0 && !options[checkedIndex].disabled ? checkedIndex : firstEnabled;

  const move = (from: number, step: 1 | -1) => {
    for (let i = 1; i <= options.length; i++) {
      const next = (from + step * i + options.length) % options.length;
      if (!options[next].disabled) return next;
    }
    return from;
  };

  const select = (index: number) => {
    buttons.current[index]?.focus();
    if (options[index].value !== value) onChange(options[index].value);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLButtonElement>, index: number) => {
    let target: number | null = null;
    if (e.key === "ArrowRight" || e.key === "ArrowDown") target = move(index, 1);
    else if (e.key === "ArrowLeft" || e.key === "ArrowUp") target = move(index, -1);
    else if (e.key === "Home") target = firstEnabled;
    else if (e.key === "End") target = move(0, -1);
    if (target === null || target < 0) return;
    e.preventDefault();
    select(target);
  };

  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cx(
        "inline-flex items-center gap-px rounded-[6px] border border-hairline bg-canvas p-px",
        className,
      )}
    >
      {options.map((option, i) => {
        const checked = i === checkedIndex;
        return (
          <button
            key={option.value}
            ref={(el) => {
              buttons.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={checked}
            aria-label={option.title}
            title={option.title}
            disabled={option.disabled}
            tabIndex={i === tabStop ? 0 : -1}
            onClick={() => select(i)}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cx(
              "inline-flex items-center justify-center rounded-[5px] border font-medium tabular-nums transition-colors",
              "disabled:pointer-events-none disabled:opacity-40",
              size === "md" ? "h-6 min-w-8 px-2 text-[11px]" : "h-5 min-w-6 px-1.5 text-[10px]",
              checked
                ? "border-hairline-strong bg-elevated text-ink shadow-[0_1px_0_0_var(--border-subtle)]"
                : "border-transparent text-ink-muted hover:text-ink",
              FOCUS_RING,
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
