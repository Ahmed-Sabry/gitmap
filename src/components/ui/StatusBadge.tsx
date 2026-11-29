import type { BranchStatus, FileChangeStatus } from "../../types/gitmap";
import { cx } from "./styles";

const BRANCH: Record<BranchStatus, { label: string; cls: string }> = {
  Trunk: { label: "Trunk", cls: "text-signal-trunk bg-signal-trunk/12 border-signal-trunk/30" },
  Active: { label: "Active", cls: "text-signal-active bg-signal-active/12 border-signal-active/30" },
  Merged: { label: "Merged", cls: "text-signal-merged bg-signal-merged/12 border-signal-merged/30" },
  MergedAndDeleted: {
    label: "Deleted / Reconstructed",
    // Ghost lanes: same merged signal, but a dashed outline marks them as archival.
    cls: "text-signal-merged bg-transparent border-dashed border-signal-merged/45",
  },
  Pulled: {
    label: "Pulled from upstream",
    cls: "text-signal-pulled bg-signal-pulled/12 border-signal-pulled/30",
  },
  Stale: { label: "Stale", cls: "text-signal-stale bg-signal-stale/10 border-signal-stale/30" },
};

const CHANGE: Record<FileChangeStatus, { letter: string; cls: string }> = {
  Added: { letter: "A", cls: "text-diff-add-ink bg-diff-add-bg border-diff-add-ink/25" },
  Modified: { letter: "M", cls: "text-signal-active bg-signal-active/10 border-signal-active/25" },
  Deleted: { letter: "D", cls: "text-diff-del-ink bg-diff-del-bg border-diff-del-ink/25" },
  Renamed: { letter: "R", cls: "text-signal-pulled bg-signal-pulled/10 border-signal-pulled/25" },
  Copied: { letter: "C", cls: "text-signal-pulled bg-signal-pulled/10 border-signal-pulled/25" },
};

export type StatusBadgeProps =
  | { status: BranchStatus; change?: never; className?: string }
  | { change: FileChangeStatus; status?: never; className?: string };

export function branchStatusLabel(status: BranchStatus): string {
  return BRANCH[status].label;
}

/**
 * Semantic badge: a labelled pill for a branch status, or a single-letter cap for a file change
 * (with the full change name as its accessible label).
 */
export function StatusBadge(props: StatusBadgeProps) {
  if (props.change !== undefined) {
    const { letter, cls } = CHANGE[props.change];
    return (
      <span
        role="img"
        aria-label={props.change}
        title={props.change}
        className={cx(
          "inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px] border font-mono text-[10px] leading-none font-semibold",
          cls,
          props.className,
        )}
      >
        {letter}
      </span>
    );
  }
  const { label, cls } = BRANCH[props.status];
  return (
    <span
      className={cx(
        "inline-flex h-5 items-center rounded-[4px] border px-1.5 text-[10px] leading-none font-medium tracking-wide whitespace-nowrap",
        cls,
        props.className,
      )}
    >
      {label}
    </span>
  );
}
