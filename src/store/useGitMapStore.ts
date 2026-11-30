import { invoke } from "@tauri-apps/api/core";
import { MAX_ZOOM, MIN_ZOOM } from "../canvas/viewport";
import { load } from "@tauri-apps/plugin-store";
import { create } from "zustand";
import type {
  BranchChanges,
  BranchReview,
  ChangedFile,
  CommitDetails,
  DeclutterFilters,
  FileDiff,
  GraphPayload,
  LineageInfo,
  RecentRepo,
  RepoSummary,
  SearchHit,
  TimeWindow,
  WireGraphPayload,
} from "../types/gitmap";
import { decodeGraph } from "../types/decodeGraph";
import { copyText } from "../clipboard";
import { chooseInitialWindow } from "./initialWindow";

/** Fetches the compact graph payload and expands it into the UI's SHA-keyed view. */
async function fetchGraph(args: {
  repoId: string;
  window: TimeWindow;
}): Promise<GraphPayload> {
  return decodeGraph(await invoke<WireGraphPayload>("get_graph", args));
}

const STORE_FILE = "gitmap-settings.json";
const DEFAULT_FILTERS: DeclutterFilters = {
  groupLinear: false,
  hideSyncMerges: false,
  hideStale: false,
};
/** Selections remembered for back/forward. */
const HISTORY_LIMIT = 100;

/** One step of back/forward: a commit, or a branch selected as a whole. */
export type HistoryEntry = { kind: "commit"; sha: string } | { kind: "branch"; id: string };

const sameEntry = (a: HistoryEntry | undefined, b: HistoryEntry) =>
  !!a &&
  (a.kind === "commit" && b.kind === "commit"
    ? a.sha === b.sha
    : a.kind === "branch" && b.kind === "branch" && a.id === b.id);

/** Data cleared whenever the selection moves to something else. */
const NO_COMMIT: {
  selectedCommitSha: null;
  lineage: null;
  commitDetails: null;
  changedFiles: ChangedFile[];
  fileDiffs: Record<string, FileDiff>;
} = {
  selectedCommitSha: null,
  lineage: null,
  commitDetails: null,
  changedFiles: [],
  fileDiffs: {},
};

/** Branch review data is per repository and trunk configuration, not per time window. */
const NO_BRANCH_DATA: {
  branchReviews: Record<string, BranchReview>;
  branchChanges: Record<string, BranchChanges>;
  branchFileDiffs: Record<string, FileDiff>;
} = {
  branchReviews: {},
  branchChanges: {},
  branchFileDiffs: {},
};

async function readRecentRepos(): Promise<RecentRepo[]> {
  try {
    const store = await load(STORE_FILE);
    const items = await store.get<RecentRepo[]>("recentRepos");
    return items ?? [];
  } catch {
    return [];
  }
}

async function saveRecentRepo(repo: RecentRepo): Promise<RecentRepo[]> {
  try {
    const store = await load(STORE_FILE);
    const existing = (await store.get<RecentRepo[]>("recentRepos")) ?? [];
    const filtered = existing.filter((r) => r.path !== repo.path);
    const updated = [repo, ...filtered].slice(0, 10);
    await store.set("recentRepos", updated);
    await store.save();
    return updated;
  } catch {
    return [repo];
  }
}

async function removeRecentRepoFromStore(path: string): Promise<RecentRepo[] | null> {
  try {
    const store = await load(STORE_FILE);
    const existing = (await store.get<RecentRepo[]>("recentRepos")) ?? [];
    const updated = existing.filter((r) => r.path !== path);
    await store.set("recentRepos", updated);
    await store.save();
    return updated;
  } catch {
    return null;
  }
}

export interface LoadStage {
  /** e.g. "Reading history" */
  label: string;
  /** e.g. the folder being opened, or how many commits are being laid out */
  detail: string | null;
  step: number;
  steps: number;
  /** Date.now() when the whole load began. */
  startedAt: number;
}

function windowLabel(w: TimeWindow): string {
  switch (w.kind) {
    case "days30":
      return "the last 30 days";
    case "months3":
      return "the last 3 months";
    case "year1":
      return "the last year";
    case "all":
      return "all history";
    default:
      return "the chosen dates";
  }
}

/** What GitMap remembers about one repository between sessions. */
export interface RepoView {
  timeWindow?: TimeWindow;
  filters?: DeclutterFilters;
  viewport?: { panX: number; panY: number; zoom: number };
}

async function readSetting<T>(key: string): Promise<T | undefined> {
  try {
    const store = await load(STORE_FILE);
    return (await store.get<T>(key)) ?? undefined;
  } catch {
    return undefined;
  }
}

async function writeSetting(key: string, value: unknown): Promise<void> {
  try {
    const store = await load(STORE_FILE);
    await store.set(key, value);
    await store.save();
  } catch {
    // Settings are a convenience; never fail an action over them.
  }
}

async function readRepoView(repoPath: string): Promise<RepoView> {
  const all = (await readSetting<Record<string, RepoView>>("repoViews")) ?? {};
  return all[repoPath] ?? {};
}

async function saveRepoView(repoPath: string, patch: RepoView): Promise<void> {
  const all = (await readSetting<Record<string, RepoView>>("repoViews")) ?? {};
  all[repoPath] = { ...all[repoPath], ...patch };
  await writeSetting("repoViews", all);
}

/** The OS appearance, for a first run with no saved theme. */
function systemTheme(): "dark" | "light" {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: light)").matches
    ? "light"
    : "dark";
}

async function readTrunkPatterns(repoPath: string): Promise<string[] | null> {
  try {
    const store = await load(STORE_FILE);
    const map = (await store.get<Record<string, string[]>>("trunkPatterns")) ?? {};
    return map[repoPath] ?? null;
  } catch {
    return null;
  }
}

async function saveTrunkPatterns(repoPath: string, patterns: string[]): Promise<void> {
  try {
    const store = await load(STORE_FILE);
    const map = (await store.get<Record<string, string[]>>("trunkPatterns")) ?? {};
    map[repoPath] = patterns;
    await store.set("trunkPatterns", map);
    await store.save();
  } catch {
    // ignore storage errors in non-tauri test environments
  }
}

interface GitMapState {
  summary: RepoSummary | null;
  graph: GraphPayload | null;
  recentRepos: RecentRepo[];
  selectedCommitSha: string | null;
  selectedBranchId: string | null;
  lineage: LineageInfo | null;
  commitDetails: CommitDetails | null;
  changedFiles: ChangedFile[];
  fileDiffs: Record<string, FileDiff>;
  expandedBranchIds: Record<string, boolean>;
  timeWindow: TimeWindow;
  /** The current window was picked automatically for a large repository, not by the user. */
  timeWindowAuto: boolean;
  /** Informational banner, e.g. why a large repository opened on a time window. */
  notice: string | null;
  filters: DeclutterFilters;
  zoomPercent: number;
  focusCommitSha: string | null;
  /** Bumped by every focusOnCommit, so focusing the same commit again still moves the map. */
  focusNonce: number;
  focusBranchId: string | null;
  /** Bumped by every focusOnBranch, so fitting the same lane again still moves the map. */
  focusBranchNonce: number;
  fitRequestNonce: number;
  searchQuery: string;
  searchHits: SearchHit[];
  isPaletteOpen: boolean;
  isTrunkSettingsOpen: boolean;
  isShortcutsOpen: boolean;
  /** The branch index rail on the left; collapsed with ⌘B to give the map the full width. */
  isSidebarOpen: boolean;
  /** The branch index stepped aside on its own to make room for the map (narrow windows). */
  sidebarAutoCollapsed: boolean;
  theme: "dark" | "light";
  loading: boolean;
  /** What a load is doing right now, shown while it takes a while. */
  loadStage: LoadStage | null;
  error: string | null;
  /** The folder whose opening produced `error`, so the banner can offer what to do next. */
  errorPath: string | null;
  /** A brief confirmation, e.g. "Copied SHA"; the toast clears itself. */
  toast: { id: number; text: string } | null;

  loadRecentRepos: () => Promise<void>;
  /** Restores the theme and the branch index's state from the last session. */
  loadSettings: () => Promise<void>;
  /** A viewport saved for the repository being opened, applied once by the map. */
  restoredViewport: { panX: number; panY: number; zoom: number } | null;
  consumeRestoredViewport: () => void;
  /** Saves the map's pan and zoom for the open repository. */
  rememberViewport: (vp: { panX: number; panY: number; zoom: number }) => void;
  removeRecentRepo: (path: string) => Promise<void>;
  openRepository: (path: string) => Promise<void>;
  refreshCurrentRepo: () => Promise<void>;
  setTimeWindow: (window: TimeWindow) => Promise<void>;
  selectCommit: (sha: string | null, opts?: { fromHistory?: boolean }) => Promise<void>;
  /** Selections so far (commits and branches), for back/forward; `historyIndex` is the current one. */
  history: HistoryEntry[];
  historyIndex: number;
  goBack: () => Promise<void>;
  goForward: () => Promise<void>;
  /** Selects history entry `i` again; false when it no longer exists on the map. */
  restoreHistoryEntry: (i: number) => Promise<boolean>;
  /**
   * Selects a branch as a whole (no commit): the inspector shows the branch and the map
   * spotlights its relatives. `fit` also fits its lane in the view (sidebar, search).
   */
  selectBranch: (
    branchId: string | null,
    opts?: { fit?: boolean; fromHistory?: boolean },
  ) => Promise<void>;
  /** Branch reviews loaded so far, by branch id. */
  branchReviews: Record<string, BranchReview>;
  /** Cumulative changes (compare base -> tip) loaded so far, by branch id. */
  branchChanges: Record<string, BranchChanges>;
  /** Cumulative diffs, keyed `${branchId}:${path}`. */
  branchFileDiffs: Record<string, FileDiff>;
  loadBranchReview: (branchId: string) => Promise<BranchReview | null>;
  loadBranchChanges: (branchId: string) => Promise<void>;
  loadBranchFileDiff: (branchId: string, path: string) => Promise<void>;
  /** The Branch Review workspace is open for this branch. */
  reviewBranchId: string | null;
  openBranchReview: (branchId: string) => void;
  closeBranchReview: () => void;
  /** A commit's message and files without touching the map's selection (Branch Review). */
  fetchCommit: (sha: string) => Promise<{ details: CommitDetails; files: ChangedFile[] } | null>;
  fetchFileDiff: (sha: string, path: string) => Promise<FileDiff | null>;
  focusOnCommit: (sha: string) => Promise<void>;
  focusOnBranch: (branchId: string) => void;
  requestFitGraph: () => void;
  toggleBranchExpanded: (branchId: string) => void;
  toggleFilter: (key: keyof DeclutterFilters) => void;
  setZoomPercent: (pct: number) => void;
  setSearchQuery: (q: string) => Promise<void>;
  setPaletteOpen: (open: boolean) => void;
  setTrunkSettingsOpen: (open: boolean) => void;
  setShortcutsOpen: (open: boolean) => void;
  setTrunkPatterns: (patterns: string[]) => Promise<void>;
  loadFileDiff: (sha: string, path: string) => Promise<void>;
  toggleTheme: () => void;
  toggleSidebar: () => void;
  /** Hides (true) or restores (false) the branch index without changing the saved preference. */
  autoCollapseSidebar: (collapse: boolean) => void;
  clearError: () => void;
  /** Copies text and confirms it with a toast naming `what` was copied. */
  copy: (text: string, what: string) => Promise<void>;
  showToast: (text: string) => void;
  dismissToast: (id: number) => void;
  clearNotice: () => void;
}

export const useGitMapStore = create<GitMapState>((set, get) => ({
  summary: null,
  graph: null,
  recentRepos: [],
  selectedCommitSha: null,
  selectedBranchId: null,
  lineage: null,
  commitDetails: null,
  changedFiles: [],
  fileDiffs: {},
  expandedBranchIds: {},
  timeWindow: { kind: "all" },
  timeWindowAuto: false,
  notice: null,
  filters: DEFAULT_FILTERS,
  zoomPercent: 100,
  focusCommitSha: null,
  focusNonce: 0,
  history: [],
  historyIndex: -1,
  focusBranchId: null,
  focusBranchNonce: 0,
  branchReviews: {},
  branchChanges: {},
  branchFileDiffs: {},
  reviewBranchId: null,
  fitRequestNonce: 0,
  searchQuery: "",
  searchHits: [],
  isPaletteOpen: false,
  isTrunkSettingsOpen: false,
  isShortcutsOpen: false,
  isSidebarOpen: true,
  sidebarAutoCollapsed: false,
  theme: systemTheme(),
  restoredViewport: null,
  loading: false,
  loadStage: null,
  error: null,
  errorPath: null,
  toast: null,

  loadRecentRepos: async () => {
    const recents = await readRecentRepos();
    set({ recentRepos: recents });
  },

  loadSettings: async () => {
    const theme = await readSetting<"dark" | "light">("theme");
    const sidebar = await readSetting<boolean>("sidebarOpen");
    set({
      ...(theme === "dark" || theme === "light" ? { theme } : {}),
      ...(typeof sidebar === "boolean" ? { isSidebarOpen: sidebar } : {}),
    });
  },

  consumeRestoredViewport: () => set({ restoredViewport: null }),

  rememberViewport: (vp) => {
    const { summary } = get();
    if (summary) void saveRepoView(summary.repo_path, { viewport: vp });
  },

  removeRecentRepo: async (path: string) => {
    const updated = await removeRecentRepoFromStore(path);
    set({
      recentRepos: updated ?? get().recentRepos.filter((r) => r.path !== path),
      ...(get().errorPath === path ? { error: null, errorPath: null } : {}),
    });
  },

  openRepository: async (path: string) => {
    const startedAt = Date.now();
    set({
      loading: true,
      error: null,
      errorPath: null,
      notice: null,
      loadStage: { label: "Reading history", detail: path, step: 1, steps: 2, startedAt },
    });
    try {
      const savedPatterns = await readTrunkPatterns(path);
      const saved = await readRepoView(path);
      const summary = await invoke<RepoSummary>("open_repository", {
        path,
        trunkPatterns: savedPatterns,
      });
      // A window chosen for this repository last time wins over the automatic one.
      const initial = saved.timeWindow
        ? { window: saved.timeWindow, auto: false }
        : chooseInitialWindow(get().timeWindow, get().timeWindowAuto, summary.total_commits);
      set({
        loadStage: {
          label: "Laying out the map",
          detail: `${summary.total_commits.toLocaleString()} commits · ${summary.branches_count.toLocaleString()} branches`,
          step: 2,
          steps: 2,
          startedAt,
        },
      });
      const graph = await fetchGraph({
        repoId: summary.repo_id,
        window: initial.window,
      });
      const recents = await saveRecentRepo({
        path: summary.repo_path,
        name: summary.repo_name,
        lastOpened: Date.now(),
      });

      // Open on the whole map: nothing selected, so the spotlight stays closed and the first
      // view can use the full width.
      set({
        summary,
        graph,
        recentRepos: recents,
        selectedCommitSha: null,
        selectedBranchId: null,
        history: [],
        historyIndex: -1,
        filters: saved.filters ?? DEFAULT_FILTERS,
        restoredViewport: saved.viewport ?? null,
        lineage: null,
        commitDetails: null,
        changedFiles: [],
        fileDiffs: {},
        ...NO_BRANCH_DATA,
        reviewBranchId: null,
        loading: false,
        loadStage: null,
        fitRequestNonce: get().fitRequestNonce + 1,
        timeWindow: initial.window,
        timeWindowAuto: initial.auto,
        notice: initial.auto
          ? `${summary.repo_name} has ${summary.total_commits.toLocaleString()} commits, so it opened on the last year of history. Choose All in the toolbar to load everything.`
          : null,
      });

    } catch (err) {
      set({
        loading: false,
        loadStage: null,
        error: err instanceof Error ? err.message : String(err),
        errorPath: path,
      });
    }
  },

  refreshCurrentRepo: async () => {
    const { summary, timeWindow, selectedCommitSha, selectedBranchId, reviewBranchId } = get();
    if (!summary) return;
    try {
      const graph = await fetchGraph({
        repoId: summary.repo_id,
        window: timeWindow,
      });
      set({ graph, ...NO_BRANCH_DATA });
      if (selectedCommitSha) {
        await get().selectCommit(selectedCommitSha, { fromHistory: true });
      } else if (selectedBranchId) {
        void get().loadBranchReview(selectedBranchId);
      }
      if (reviewBranchId && reviewBranchId !== selectedBranchId) {
        void get().loadBranchReview(reviewBranchId);
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  setTimeWindow: async (window: TimeWindow) => {
    set({ timeWindow: window, timeWindowAuto: false, notice: null });
    const { summary } = get();
    if (!summary) return;
    void saveRepoView(summary.repo_path, { timeWindow: window, viewport: undefined });
    set({
      loading: true,
      loadStage: { label: `Loading ${windowLabel(window)}`, detail: null, step: 1, steps: 1, startedAt: Date.now() },
    });
    try {
      const graph = await fetchGraph({
        repoId: summary.repo_id,
        window,
      });
      set({
        graph,
        loading: false,
        loadStage: null,
        fitRequestNonce: get().fitRequestNonce + 1,
      });
    } catch (err) {
      set({
        loading: false,
        loadStage: null,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  selectCommit: async (sha: string | null, opts?: { fromHistory?: boolean }) => {
    if (!sha) {
      // Clearing the selection clears it entirely: the branch too.
      set({ ...NO_COMMIT, selectedBranchId: null });
      return;
    }
    const { summary, graph, history, historyIndex } = get();
    const node = graph?.commits.find((c) => c.sha === sha);
    const entry: HistoryEntry = { kind: "commit", sha };
    if (!opts?.fromHistory && !sameEntry(history[historyIndex], entry)) {
      const next = [...history.slice(0, historyIndex + 1), entry].slice(-HISTORY_LIMIT);
      set({ history: next, historyIndex: next.length - 1 });
    }
    set({
      selectedCommitSha: sha,
      selectedBranchId: node?.owning_branch_id ?? get().selectedBranchId,
      fileDiffs: {},
    });
    if (!summary) return;
    try {
      const [lineage, commitDetails, changedFiles] = await Promise.all([
        invoke<LineageInfo>("get_lineage", { repoId: summary.repo_id, sha }),
        invoke<CommitDetails>("get_commit_details", {
          repoId: summary.repo_id,
          sha,
        }),
        invoke<ChangedFile[]>("get_changed_files", {
          repoId: summary.repo_id,
          sha,
        }),
      ]);
      // Guard against stale response if user clicked another commit
      if (get().selectedCommitSha === sha) {
        set({ lineage, commitDetails, changedFiles });
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  selectBranch: async (branchId, opts) => {
    if (!branchId) {
      await get().selectCommit(null);
      return;
    }
    const { graph, history, historyIndex } = get();
    if (!graph?.branches.some((b) => b.id === branchId)) return;
    const entry: HistoryEntry = { kind: "branch", id: branchId };
    if (!opts?.fromHistory && !sameEntry(history[historyIndex], entry)) {
      const next = [...history.slice(0, historyIndex + 1), entry].slice(-HISTORY_LIMIT);
      set({ history: next, historyIndex: next.length - 1 });
    }
    set({ ...NO_COMMIT, selectedBranchId: branchId });
    if (opts?.fit) get().focusOnBranch(branchId);
    await get().loadBranchReview(branchId);
  },

  loadBranchReview: async (branchId) => {
    const cached = get().branchReviews[branchId];
    if (cached) return cached;
    const { summary } = get();
    if (!summary) return null;
    try {
      const review = await invoke<BranchReview>("get_branch_review", {
        repoId: summary.repo_id,
        branchId,
      });
      if (get().summary?.repo_id !== summary.repo_id) return null;
      set({ branchReviews: { ...get().branchReviews, [branchId]: review } });
      return review;
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  loadBranchChanges: async (branchId) => {
    const { summary, branchChanges } = get();
    if (!summary || branchChanges[branchId]) return;
    try {
      const changes = await invoke<BranchChanges>("get_branch_changes", {
        repoId: summary.repo_id,
        branchId,
      });
      if (get().summary?.repo_id !== summary.repo_id) return;
      set({ branchChanges: { ...get().branchChanges, [branchId]: changes } });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  loadBranchFileDiff: async (branchId, path) => {
    const { summary, branchFileDiffs } = get();
    const key = `${branchId}:${path}`;
    if (!summary || branchFileDiffs[key]) return;
    try {
      const diff = await invoke<FileDiff>("get_branch_file_diff", {
        repoId: summary.repo_id,
        branchId,
        path,
      });
      set({ branchFileDiffs: { ...get().branchFileDiffs, [key]: diff } });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  openBranchReview: (branchId) => {
    if (!get().graph?.branches.some((b) => b.id === branchId)) return;
    set({ reviewBranchId: branchId, isPaletteOpen: false });
    void get().loadBranchReview(branchId);
  },

  closeBranchReview: () => set({ reviewBranchId: null }),

  fetchCommit: async (sha) => {
    const { summary } = get();
    if (!summary) return null;
    try {
      const [details, files] = await Promise.all([
        invoke<CommitDetails>("get_commit_details", { repoId: summary.repo_id, sha }),
        invoke<ChangedFile[]>("get_changed_files", { repoId: summary.repo_id, sha }),
      ]);
      return { details, files };
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  fetchFileDiff: async (sha, path) => {
    const { summary } = get();
    if (!summary) return null;
    try {
      return await invoke<FileDiff>("get_file_diff", { repoId: summary.repo_id, sha, path });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  },

  goBack: async () => {
    const { historyIndex } = get();
    for (let i = historyIndex - 1; i >= 0; i--) {
      if (await get().restoreHistoryEntry(i)) return;
    }
  },

  goForward: async () => {
    const { history, historyIndex } = get();
    for (let i = historyIndex + 1; i < history.length; i++) {
      if (await get().restoreHistoryEntry(i)) return;
    }
  },

  restoreHistoryEntry: async (i) => {
    const { history, graph } = get();
    const entry = history[i];
    // Skip commits the current time window no longer shows, and lanes that are gone.
    if (entry.kind === "commit") {
      if (!graph?.commits.some((c) => c.sha === entry.sha)) return false;
      set({ historyIndex: i, focusCommitSha: entry.sha, focusNonce: get().focusNonce + 1 });
      await get().selectCommit(entry.sha, { fromHistory: true });
      return true;
    }
    if (!graph?.branches.some((b) => b.id === entry.id)) return false;
    set({ historyIndex: i });
    await get().selectBranch(entry.id, { fit: true, fromHistory: true });
    return true;
  },

  focusOnCommit: async (sha: string) => {
    set({ focusCommitSha: sha, focusNonce: get().focusNonce + 1 });
    await get().selectCommit(sha);
  },

  focusOnBranch: (branchId: string) => {
    set({ focusBranchId: branchId, focusBranchNonce: get().focusBranchNonce + 1 });
  },

  requestFitGraph: () => {
    set({ fitRequestNonce: get().fitRequestNonce + 1 });
  },

  toggleBranchExpanded: (branchId: string) => {
    const prev = get().expandedBranchIds;
    set({
      expandedBranchIds: {
        ...prev,
        [branchId]: !prev[branchId],
      },
    });
  },

  toggleFilter: (key: keyof DeclutterFilters) => {
    const filters = { ...get().filters, [key]: !get().filters[key] };
    set({ filters });
    const { summary } = get();
    if (summary) void saveRepoView(summary.repo_path, { filters });
  },

  setZoomPercent: (pct: number) => {
    // Unrounded, so the map's own zoom survives the round trip through the store when it is
    // zoomed far out (a whole history can need well under 1%).
    const clamped = Math.max(MIN_ZOOM * 100, Math.min(MAX_ZOOM * 100, pct));
    set({ zoomPercent: clamped });
  },

  setSearchQuery: async (q: string) => {
    set({ searchQuery: q });
    const { summary } = get();
    if (!summary || !q.trim()) {
      set({ searchHits: [] });
      return;
    }
    try {
      const hits = await invoke<SearchHit[]>("search", {
        repoId: summary.repo_id,
        query: q,
        limit: 40,
      });
      if (get().searchQuery === q) {
        set({ searchHits: hits });
      }
    } catch {
      // ignore transient search errors
    }
  },

  setPaletteOpen: (open: boolean) => set({ isPaletteOpen: open }),
  setTrunkSettingsOpen: (open: boolean) => set({ isTrunkSettingsOpen: open }),
  setShortcutsOpen: (open: boolean) => set({ isShortcutsOpen: open }),

  setTrunkPatterns: async (patterns: string[]) => {
    const { summary, timeWindow } = get();
    if (!summary) return;
    set({
      loading: true,
      loadStage: { label: "Rebuilding lanes", detail: patterns.join(", "), step: 1, steps: 1, startedAt: Date.now() },
    });
    try {
      await saveTrunkPatterns(summary.repo_path, patterns);
      const updatedSummary = await invoke<RepoSummary>("set_trunk_patterns", {
        repoId: summary.repo_id,
        patterns,
      });
      const graph = await fetchGraph({
        repoId: updatedSummary.repo_id,
        window: timeWindow,
      });
      set({
        summary: updatedSummary,
        graph,
        ...NO_BRANCH_DATA,
        ...NO_COMMIT,
        selectedBranchId: null,
        reviewBranchId: null,
        loading: false,
        loadStage: null,
        isTrunkSettingsOpen: false,
        fitRequestNonce: get().fitRequestNonce + 1,
      });
    } catch (err) {
      set({
        loading: false,
        loadStage: null,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  loadFileDiff: async (sha: string, path: string) => {
    const { summary, fileDiffs } = get();
    if (!summary) return;
    const key = `${sha}:${path}`;
    if (fileDiffs[key]) return;
    try {
      const diff = await invoke<FileDiff>("get_file_diff", {
        repoId: summary.repo_id,
        sha,
        path,
      });
      set({
        fileDiffs: {
          ...get().fileDiffs,
          [key]: diff,
        },
      });
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  toggleTheme: () => {
    const theme = get().theme === "dark" ? "light" : "dark";
    set({ theme });
    void writeSetting("theme", theme);
  },

  toggleSidebar: () => {
    const open = !get().isSidebarOpen;
    set({ isSidebarOpen: open, sidebarAutoCollapsed: false });
    void writeSetting("sidebarOpen", open);
  },

  autoCollapseSidebar: (collapse: boolean) => {
    const { isSidebarOpen, sidebarAutoCollapsed } = get();
    if (collapse && isSidebarOpen) set({ isSidebarOpen: false, sidebarAutoCollapsed: true });
    else if (!collapse && sidebarAutoCollapsed) set({ isSidebarOpen: true, sidebarAutoCollapsed: false });
  },

  clearError: () => set({ error: null, errorPath: null }),

  copy: async (text: string, what: string) => {
    const ok = await copyText(text);
    get().showToast(ok ? `Copied ${what}` : `Couldn’t copy the ${what}`);
  },
  showToast: (text: string) => set({ toast: { id: (get().toast?.id ?? 0) + 1, text } }),
  dismissToast: (id: number) => {
    if (get().toast?.id === id) set({ toast: null });
  },
  clearNotice: () => set({ notice: null }),
}));

// The e2e tests read selection and view state from the store (see e2e/support/app.ts).
if (import.meta.env.MODE === "e2e") {
  (window as unknown as { __gitmapStore: typeof useGitMapStore }).__gitmapStore = useGitMapStore;
}
