import type { TimeWindow } from "../types/gitmap";

/**
 * Repositories above this many commits open on a one-year window instead of the full history
 * (PRD §10: "initial windowed render" for large repositories). On git/git (86k commits) the
 * full graph is 35 MB of IPC payload; its last year is a few hundred KB.
 */
export const LARGE_REPO_COMMITS = 50_000;

/**
 * Picks the window a repository opens with. A window the user chose is kept. One chosen
 * automatically for the previous repository is not carried over: small repositories go back to
 * "All". `auto` says whether the result was chosen here, so the UI can explain it.
 */
export function chooseInitialWindow(
  current: TimeWindow,
  currentIsAuto: boolean,
  totalCommits: number,
): { window: TimeWindow; auto: boolean } {
  const base: TimeWindow = currentIsAuto ? { kind: "all" } : current;
  if (base.kind === "all" && totalCommits > LARGE_REPO_COMMITS) {
    return { window: { kind: "year1" }, auto: true };
  }
  return { window: base, auto: false };
}
