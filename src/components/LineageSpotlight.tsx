import { ChevronRight, Copy, X } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { useGitMapStore } from "../store/useGitMapStore";
import type { ChangedFile, CommitDetails, FileDiff, LineageInfo } from "../types/gitmap";
import { reflowMessage } from "./commitMessage";
import { formatDate, LineageRail } from "./LineageRail";
import { IconButton } from "./ui/IconButton";
import { Kbd } from "./ui/Kbd";
import { Popover } from "./ui/Popover";
import { StatusBadge } from "./ui/StatusBadge";
import { cx, FOCUS_RING } from "./ui/styles";

const SECTION_LABEL =
  "font-mono text-[9.5px] font-medium tracking-[0.12em] text-ink-muted uppercase";

interface Shown {
  sha: string;
  lineage: LineageInfo;
  details: CommitDetails | null;
  files: ChangedFile[];
}

/**
 * The inspector for the selected commit: a sheet that slides in from the right when a commit
 * is selected and gives the width back to the map when it is cleared (× or Esc). It holds the
 * lineage rail, the commit message and the changed files with inline unified diffs.
 */
export function LineageSpotlight() {
  const selectedCommitSha = useGitMapStore((s) => s.selectedCommitSha);
  const lineage = useGitMapStore((s) => s.lineage);
  const commitDetails = useGitMapStore((s) => s.commitDetails);
  const changedFiles = useGitMapStore((s) => s.changedFiles);
  const fileDiffs = useGitMapStore((s) => s.fileDiffs);
  const graph = useGitMapStore((s) => s.graph);
  const focusOnCommit = useGitMapStore((s) => s.focusOnCommit);
  const selectCommit = useGitMapStore((s) => s.selectCommit);
  const loadFileDiff = useGitMapStore((s) => s.loadFileDiff);
  const copy = useGitMapStore((s) => s.copy);

  // Keyed by `${sha}:${path}` so an expanded file never carries over to another commit.
  const [expandedFiles, setExpandedFiles] = useState<Record<string, boolean>>({});

  const statusById = useMemo(
    () => new Map((graph?.branches ?? []).map((b) => [b.id, b.status])),
    [graph],
  );

  const open = selectedCommitSha !== null;

  // The store clears the commit's data the moment the selection does; keep painting the last
  // loaded commit so the sheet slides shut with its content rather than as an empty frame.
  const shownRef = useRef<Shown | null>(null);
  if (open && lineage) {
    shownRef.current = {
      sha: lineage.commit_sha,
      lineage,
      details: commitDetails?.sha === lineage.commit_sha ? commitDetails : null,
      files: changedFiles,
    };
  }
  const shown = shownRef.current;
  // A new commit is selected but its lineage hasn't arrived: dim the previous one meanwhile.
  const loading = open && shown?.sha !== selectedCommitSha;

  const toggleFile = (sha: string, path: string) => {
    const key = `${sha}:${path}`;
    const next = !expandedFiles[key];
    setExpandedFiles((prev) => ({ ...prev, [key]: next }));
    if (next) void loadFileDiff(sha, path);
  };

  const totals = (shown?.files ?? []).reduce(
    (acc, f) => ({ add: acc.add + f.additions, del: acc.del + f.deletions }),
    { add: 0, del: 0 },
  );

  return (
    <aside
      aria-label="Lineage spotlight"
      aria-hidden={!open}
      inert={!open}
      className={cx(
        "shrink-0 overflow-hidden bg-surface transition-[width] duration-200 ease-out motion-reduce:transition-none",
        open ? "w-88 border-l border-hairline" : "w-0",
      )}
    >
      <div className="flex h-full w-88 flex-col">
        <header className="flex shrink-0 items-start gap-2 border-b border-hairline px-4 pt-3 pb-3">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <span className={SECTION_LABEL}>Lineage</span>
              {selectedCommitSha && (
                <button
                  type="button"
                  data-testid="spotlight-sha"
                  onClick={() => void copy(selectedCommitSha, "SHA")}
                  title="Copy the full SHA"
                  aria-label={`Copy SHA ${selectedCommitSha.slice(0, 7)}`}
                  className={cx(
                    "rounded-[4px] border border-accent/30 bg-accent/10 px-1.5 font-mono text-[10.5px] leading-4 text-accent transition-colors hover:bg-accent/20",
                    FOCUS_RING,
                  )}
                >
                  {shown && !loading && shown.details
                    ? shown.details.short_sha
                    : selectedCommitSha.slice(0, 7)}
                </button>
              )}
            </div>
            <h2 className="mt-1.5 text-[13.5px] leading-snug font-semibold text-ink">
              {loading || !shown?.details ? "Loading commit…" : shown.details.summary}
            </h2>
            {!loading && shown?.details && (
              <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] text-ink-muted">
                <span className="text-ink-secondary">{shown.details.author_name}</span>
                <span aria-hidden>·</span>
                <span className="tabular-nums">{formatDate(shown.details.author_time)}</span>
                {shown.details.rebased_hint && (
                  <span className="inline-flex h-[18px] items-center rounded-[4px] border border-signal-squash/35 bg-signal-squash/10 px-1.5 text-[10px] text-signal-squash">
                    Rebased / cherry-picked
                  </span>
                )}
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            {shown?.details && !loading && (
              <CopyMenu
                sha={shown.details.sha}
                message={[shown.details.summary, shown.details.body].filter(Boolean).join("\n\n")}
                branch={shown.lineage.created_in.branch_name}
              />
            )}
            <Kbd>Esc</Kbd>
            <IconButton label="Close lineage spotlight" size="sm" onClick={() => void selectCommit(null)}>
              <X />
            </IconButton>
          </div>
        </header>

        <div
          aria-busy={loading}
          className={cx(
            "min-h-0 flex-1 overflow-y-auto transition-opacity duration-150",
            loading && "opacity-50",
          )}
        >
          {shown && (
            <>
              <section className="px-4 pt-4 pb-2">
                <LineageRail
                  lineage={shown.lineage}
                  statusOf={(id) => statusById.get(id)}
                  onLocate={(sha) => void focusOnCommit(sha)}
                />
              </section>

              {shown.details?.body && (
                <section aria-label="Commit message" className="px-4 pt-2 pb-3">
                  <h3 className={cx(SECTION_LABEL, "mb-1.5")}>Message</h3>
                  <MessageBody body={shown.details.body} />
                </section>
              )}

              <section aria-label="Changed files" className="border-t border-hairline pt-3 pb-4">
                <div className="mb-1.5 flex items-center justify-between px-4">
                  <h3 className={SECTION_LABEL}>
                    Changed files <span className="tabular-nums">{shown.files.length}</span>
                  </h3>
                  {shown.files.length > 0 && (
                    <span className="font-mono text-[10px] tabular-nums">
                      <span className="text-diff-add-ink">+{totals.add.toLocaleString()}</span>{" "}
                      <span className="text-diff-del-ink">−{totals.del.toLocaleString()}</span>
                    </span>
                  )}
                </div>
                <ul>
                  {shown.files.map((file) => {
                    const key = `${shown.sha}:${file.path}`;
                    return (
                      <FileRow
                        key={key}
                        file={file}
                        isOpen={!!expandedFiles[key]}
                        diff={fileDiffs[key]}
                        onToggle={() => toggleFile(shown.sha, file.path)}
                      />
                    );
                  })}
                </ul>
              </section>
            </>
          )}
        </div>
      </div>
    </aside>
  );
}

function MessageBody({ body }: { body: string }) {
  const lines = useMemo(() => reflowMessage(body), [body]);
  return (
    <div className="border-l border-hairline-strong pl-3 text-[11.5px] leading-relaxed text-ink-secondary">
      {lines.map((line, i) =>
        line === null ? (
          <div key={i} aria-hidden className="h-2" />
        ) : (
          <p
            key={i}
            className={cx(
              "break-words",
              line.bullet && "pl-[1em] -indent-[1em]",
              line.verbatim && "font-mono text-[10.5px] whitespace-pre-wrap",
            )}
          >
            {line.text}
          </p>
        ),
      )}
    </div>
  );
}

function splitPath(path: string): { dir: string; base: string } {
  const i = path.lastIndexOf("/");
  return i < 0 ? { dir: "", base: path } : { dir: path.slice(0, i), base: path.slice(i + 1) };
}

function FileRow({
  file,
  isOpen,
  diff,
  onToggle,
}: {
  file: ChangedFile;
  isOpen: boolean;
  diff: FileDiff | undefined;
  onToggle: () => void;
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
          "flex h-7 w-full items-center gap-2 px-4 text-left text-[11px] transition-colors hover:bg-hover",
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
      {isOpen && <DiffView diff={diff} />}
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

function DiffView({ diff }: { diff: FileDiff | undefined }) {
  const message = !diff
    ? "Loading diff…"
    : diff.is_binary
      ? "Binary file"
      : diff.lines.length === 0
        ? "No text changes"
        : null;
  return (
    <div className="max-h-72 overflow-auto border-y border-hairline bg-canvas font-mono text-[10.5px] leading-[17px]">
      {message ? (
        <div className="px-4 py-2 text-ink-muted">{message}</div>
      ) : (
        <div className="inline-block min-w-full py-1">
          {diff!.lines.map((line, i) => (
            <div key={i} data-kind={line.kind} className={cx("flex pr-3", LINE[line.kind])}>
              <span className="w-9 shrink-0 pr-1.5 text-right text-ink-muted/70 select-none">
                {line.old_line ?? ""}
              </span>
              <span className="w-9 shrink-0 pr-1.5 text-right text-ink-muted/70 select-none">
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

/** "Copy…" in the spotlight header: the commit's SHA, its message or its branch's name. */
function CopyMenu({ sha, message, branch }: { sha: string; message: string; branch: string }) {
  const copy = useGitMapStore((s) => s.copy);
  const items: [string, string, string][] = [
    ["Copy SHA", sha, "SHA"],
    ["Copy message", message, "commit message"],
    ["Copy branch name", branch, "branch name"],
  ];
  return (
    <Popover
      label="Copy"
      align="end"
      panelClassName="w-48 p-1"
      trigger={(props) => (
        <IconButton {...props} label="Copy…" size="sm">
          <Copy />
        </IconButton>
      )}
    >
      {(close) => (
        <div role="menu" aria-label="Copy">
          {items.map(([label, text, what]) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              onClick={() => {
                close();
                void copy(text, what);
              }}
              className={cx(
                "flex w-full items-center rounded-[4px] px-2 py-1.5 text-left text-[12px] text-ink hover:bg-hover",
                FOCUS_RING,
              )}
            >
              {label}
            </button>
          ))}
        </div>
      )}
    </Popover>
  );
}
