import { ChevronRight } from "lucide-react";
import type { ChangedFile, FileDiff } from "../types/gitmap";
import { StatusBadge } from "./ui/StatusBadge";
import { cx, FOCUS_RING } from "./ui/styles";

export function splitPath(path: string): { dir: string; base: string } {
  const i = path.lastIndexOf("/");
  return i < 0 ? { dir: "", base: path } : { dir: path.slice(0, i), base: path.slice(i + 1) };
}

export function FileRow({
  file,
  isOpen,
  diff,
  onToggle,
  inset = "panel",
}: {
  file: ChangedFile;
  isOpen: boolean;
  diff: FileDiff | undefined;
  onToggle: () => void;
  /** Horizontal padding of the row, to line up with the surrounding panel. */
  inset?: "panel" | "page";
}) {
  const { dir, base } = splitPath(file.path);
  return (
    <li>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={isOpen}
        title={file.old_path ? `${file.old_path} → ${file.path}` : file.path}
        className={cx(
          "flex h-7 w-full items-center gap-2 text-left text-[11px] transition-colors hover:bg-hover",
          inset === "page" ? "px-5" : "px-4",
          isOpen && "bg-hover",
          FOCUS_RING,
        )}
      >
        <ChevronRight
          className={cx(
            "h-3 w-3 shrink-0 text-ink-muted transition-transform duration-150",
            isOpen && "rotate-90",
          )}
        />
        <StatusBadge change={file.status} />
        {/* Name first so it never truncates away; the directory gives way instead. */}
        <span className="flex min-w-0 flex-1 items-baseline gap-1.5 font-mono">
          <span className="max-w-full shrink-0 truncate text-ink">{base}</span>
          {dir && <span className="min-w-0 truncate text-[10px] text-ink-muted">{dir}</span>}
        </span>
        <span className="shrink-0 font-mono text-[10px] text-diff-add-ink tabular-nums">
          +{file.additions}
        </span>
        <span className="shrink-0 font-mono text-[10px] text-diff-del-ink tabular-nums">
          −{file.deletions}
        </span>
      </button>
      {isOpen && <DiffView diff={diff} tall={inset === "page"} />}
    </li>
  );
}

const LINE: Record<string, string> = {
  Addition: "bg-diff-add-bg text-diff-add-ink",
  Deletion: "bg-diff-del-bg text-diff-del-ink",
  HunkHeader: "bg-hover text-ink-muted",
  Context: "text-ink-secondary",
};

const SIGN: Record<string, string> = { Addition: "+", Deletion: "−", HunkHeader: "", Context: "" };

export function DiffView({ diff, tall = false }: { diff: FileDiff | undefined; tall?: boolean }) {
  const message = !diff
    ? "Loading diff…"
    : diff.is_binary
      ? "Binary file"
      : diff.lines.length === 0
        ? "No text changes"
        : null;
  return (
    // Focusable so the keyboard can scroll a long diff.
    <div
      tabIndex={0}
      role="region"
      aria-label={diff ? `Diff of ${diff.path}` : "Diff"}
      className={cx(tall ? "max-h-[60vh]" : "max-h-72", FOCUS_RING, "overflow-auto border-y border-hairline bg-canvas font-mono text-[10.5px] leading-[17px]")}>
      {message ? (
        <div className="px-4 py-2 text-ink-muted">{message}</div>
      ) : (
        <div className="inline-block min-w-full py-1">
          {diff!.lines.map((line, i) => (
            <div key={i} data-kind={line.kind} className={cx("flex pr-3", LINE[line.kind])}>
              <span className="w-9 shrink-0 pr-1.5 text-right text-ink-muted select-none">
                {line.old_line ?? ""}
              </span>
              <span className="w-9 shrink-0 pr-1.5 text-right text-ink-muted select-none">
                {line.new_line ?? ""}
              </span>
              <span className="w-3 shrink-0 select-none">{SIGN[line.kind]}</span>
              <span className="whitespace-pre">{line.content}</span>
            </div>
          ))}
          {diff!.truncated && (
            <div className="px-4 py-2 text-signal-active">Diff truncated at 2,000 lines</div>
          )}
        </div>
      )}
    </div>
  );
}

