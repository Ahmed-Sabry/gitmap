import type { ReactNode } from "react";
import { cx } from "./styles";

export interface KbdProps {
  /** Render each key as its own cap, e.g. `["⌘", "K"]`. Takes precedence over `children`. */
  keys?: readonly string[];
  children?: ReactNode;
  className?: string;
}

const CAP =
  "inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-[4px] border border-hairline-strong bg-surface px-1 font-mono text-[10px] leading-none font-medium text-ink-muted";

/** Monospace keycap for shortcut hints. */
export function Kbd({ keys, children, className }: KbdProps) {
  if (keys && keys.length > 0) {
    return (
      <span className={cx("inline-flex items-center gap-0.5", className)}>
        {keys.map((k, i) => (
          <kbd key={`${k}-${i}`} className={CAP}>
            {k}
          </kbd>
        ))}
      </span>
    );
  }
  return <kbd className={cx(CAP, className)}>{children}</kbd>;
}
