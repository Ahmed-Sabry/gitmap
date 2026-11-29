import { invoke } from "@tauri-apps/api/core";
import { load } from "@tauri-apps/plugin-store";
import { create } from "zustand";
import type {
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
/** Selections remembered for back/forward. */
const HISTORY_LIMIT = 100;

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
  fitRequestNonce: number;
  searchQuery: string;
  searchHits: SearchHit[];
  isPaletteOpen: boolean;
  isTrunkSettingsOpen: boolean;
  isShortcutsOpen: boolean;
  /** The branch index rail on the left; collapsed with ⌘B to give the map the full width. */
  isSidebarOpen: boolean;
  theme: "dark" | "light";
  loading: boolean;
  error: string | null;
  /** The folder whose opening produced `error`, so the banner can offer what to do next. */
  errorPath: string | null;
  /** A brief confirmation, e.g. "Copied SHA"; the toast clears itself. */
  toast: { id: number; text: string } | null;

  loadRecentRepos: () => Promise<void>;
  removeRecentRepo: (path: string) => Promise<void>;
  openRepository: (path: string) => Promise<void>;
  refreshCurrentRepo: () => Promise<void>;
  setTimeWindow: (window: TimeWindow) => Promise<void>;
  selectCommit: (sha: string | null, opts?: { fromHistory?: boolean }) => Promise<void>;
  /** Commits selected so far, for back/forward; `historyIndex` is the current one. */
  history: string[];
  historyIndex: number;
  goBack: () => Promise<void>;
  goForward: () => Promise<void>;
  selectBranch: (branchId: string | null) => Promise<void>;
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
  filters: {
    groupLinear: false,
    hideSyncMerges: false,
    hideStale: false,
  },
  zoomPercent: 100,
  focusCommitSha: null,
  focusNonce: 0,
  history: [],
  historyIndex: -1,
  focusBranchId: null,
  fitRequestNonce: 0,
  searchQuery: "",
  searchHits: [],
  isPaletteOpen: false,
  isTrunkSettingsOpen: false,
  isShortcutsOpen: false,
  isSidebarOpen: true,
  theme: "dark",
  loading: false,
  error: null,
  errorPath: null,
  toast: null,

  loadRecentRepos: async () => {
    const recents = await readRecentRepos();
    set({ recentRepos: recents });
  },

  removeRecentRepo: async (path: string) => {
    const updated = await removeRecentRepoFromStore(path);
    set({
      recentRepos: updated ?? get().recentRepos.filter((r) => r.path !== path),
      ...(get().errorPath === path ? { error: null, errorPath: null } : {}),
    });
  },

  openRepository: async (path: string) => {
    set({ loading: true, error: null, errorPath: null, notice: null });
    try {
      const savedPatterns = await readTrunkPatterns(path);
      const summary = await invoke<RepoSummary>("open_repository", {
        path,
        trunkPatterns: savedPatterns,
      });
      const initial = chooseInitialWindow(
        get().timeWindow,
        get().timeWindowAuto,
        summary.total_commits,
      );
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
        lineage: null,
        commitDetails: null,
        changedFiles: [],
        fileDiffs: {},
        loading: false,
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
        error: err instanceof Error ? err.message : String(err),
        errorPath: path,
      });
    }
  },

  refreshCurrentRepo: async () => {
    const { summary, timeWindow, selectedCommitSha } = get();
    if (!summary) return;
    try {
      const graph = await fetchGraph({
        repoId: summary.repo_id,
        window: timeWindow,
      });
      set({ graph });
      if (selectedCommitSha) {
        await get().selectCommit(selectedCommitSha);
      }
    } catch (err) {
      set({ error: err instanceof Error ? err.message : String(err) });
    }
  },

  setTimeWindow: async (window: TimeWindow) => {
    set({ timeWindow: window, timeWindowAuto: false, notice: null });
    const { summary } = get();
    if (!summary) return;
    set({ loading: true });
    try {
      const graph = await fetchGraph({
        repoId: summary.repo_id,
        window,
      });
      set({
        graph,
        loading: false,
        fitRequestNonce: get().fitRequestNonce + 1,
      });
    } catch (err) {
      set({
        loading: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  },

  selectCommit: async (sha: string | null, opts?: { fromHistory?: boolean }) => {
    if (!sha) {
      set({
        selectedCommitSha: null,
        lineage: null,
        commitDetails: null,
        changedFiles: [],
        fileDiffs: {},
      });
      return;
    }
    const { summary, graph, history, historyIndex } = get();
    const node = graph?.commits.find((c) => c.sha === sha);
    if (!opts?.fromHistory && history[historyIndex] !== sha) {
      const next = [...history.slice(0, historyIndex + 1), sha].slice(-HISTORY_LIMIT);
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

  selectBranch: async (branchId: string | null) => {
    set({ selectedBranchId: branchId });
    if (!branchId) return;
    const branch = get().graph?.branches.find((b) => b.id === branchId);
    if (branch && branch.commit_shas.length > 0) {
      const tipSha = branch.commit_shas[branch.commit_shas.length - 1];
      set({ focusBranchId: branchId });
      await get().selectCommit(tipSha);
    }
  },

  goBack: async () => {
    const { history, historyIndex, graph } = get();
    // Skip commits the current time window no longer shows.
    for (let i = historyIndex - 1; i >= 0; i--) {
      if (graph?.commits.some((c) => c.sha === history[i])) {
        set({ historyIndex: i, focusCommitSha: history[i], focusNonce: get().focusNonce + 1 });
        await get().selectCommit(history[i], { fromHistory: true });
        return;
      }
    }
  },

  goForward: async () => {
    const { history, historyIndex, graph } = get();
    for (let i = historyIndex + 1; i < history.length; i++) {
      if (graph?.commits.some((c) => c.sha === history[i])) {
        set({ historyIndex: i, focusCommitSha: history[i], focusNonce: get().focusNonce + 1 });
        await get().selectCommit(history[i], { fromHistory: true });
        return;
      }
    }
  },

  focusOnCommit: async (sha: string) => {
    set({ focusCommitSha: sha, focusNonce: get().focusNonce + 1 });
    await get().selectCommit(sha);
  },

  focusOnBranch: (branchId: string) => {
    set({ focusBranchId: branchId });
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
    const prev = get().filters;
    set({
      filters: {
        ...prev,
        [key]: !prev[key],
      },
    });
  },

  setZoomPercent: (pct: number) => {
    const clamped = Math.max(20, Math.min(250, Math.round(pct)));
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
    set({ loading: true });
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
        loading: false,
        isTrunkSettingsOpen: false,
        fitRequestNonce: get().fitRequestNonce + 1,
      });
    } catch (err) {
      set({
        loading: false,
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
    set({ theme: get().theme === "dark" ? "light" : "dark" });
  },

  toggleSidebar: () => set({ isSidebarOpen: !get().isSidebarOpen }),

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
