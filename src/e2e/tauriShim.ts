/**
 * Stands in for the Tauri runtime when the UI runs in a plain browser for the e2e tests.
 *
 * Only the `e2e` Vite mode loads this file (see `vite.config.ts`), ahead of the app's own entry,
 * so production builds never contain it.
 *
 * - App commands go to the real engine, served over HTTP by `src-tauri/examples/e2e_server.rs`.
 * - `plugin-store` keeps its values in `localStorage`, so they survive a page reload the way the
 *   settings file survives an app restart.
 * - The folder picker returns whatever the test queued with `window.__gitmapE2E.queueDialog`.
 * - Events (`repo-changed`, drag and drop) are delivered with `window.__gitmapE2E.emit`.
 */
import { emit } from "@tauri-apps/api/event";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";

const ENGINE_URL = import.meta.env.VITE_E2E_ENGINE_URL ?? "http://127.0.0.1:1430";
const STORE_KEY = "gitmap-e2e-store";

type StoreFiles = Record<string, Record<string, unknown>>;

function readStore(): StoreFiles {
  try {
    return JSON.parse(localStorage.getItem(STORE_KEY) ?? "{}") as StoreFiles;
  } catch {
    return {};
  }
}

function writeStore(files: StoreFiles) {
  localStorage.setItem(STORE_KEY, JSON.stringify(files));
}

/** Store resources by id, as `plugin-store` hands them out. */
const storeByRid = new Map<number, string>();
let nextRid = 1;

const dialogQueue: (string | null)[] = [];
/** Every command the app invoked, in order, for tests that assert on traffic. */
const calls: { cmd: string; args: unknown }[] = [];

async function engine(cmd: string, args: unknown): Promise<unknown> {
  const res = await fetch(`${ENGINE_URL}/invoke/${cmd}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(args ?? {}),
  });
  const body: unknown = await res.json();
  // Tauri rejects a failed command with the serialized error, which for GitMap is a string.
  if (!res.ok) throw body;
  return body;
}

function storeCommand(cmd: string, args: Record<string, unknown>): unknown {
  const files = readStore();
  if (cmd === "load" || cmd === "get_store") {
    const path = String(args.path);
    const rid = nextRid++;
    storeByRid.set(rid, path);
    files[path] ??= {};
    writeStore(files);
    return rid;
  }
  const path = storeByRid.get(Number(args.rid)) ?? "";
  const file = (files[path] ??= {});
  const key = String(args.key);
  switch (cmd) {
    case "get":
      return key in file ? [file[key], true] : [null, false];
    case "set":
      file[key] = args.value;
      writeStore(files);
      return null;
    case "has":
      return key in file;
    case "delete": {
      const had = key in file;
      delete file[key];
      writeStore(files);
      return had;
    }
    case "keys":
      return Object.keys(file);
    case "values":
      return Object.values(file);
    case "entries":
      return Object.entries(file);
    case "length":
      return Object.keys(file).length;
    case "clear":
    case "reset":
      files[path] = {};
      writeStore(files);
      return null;
    default:
      // save, reload: the values already live in localStorage.
      return null;
  }
}

mockWindows("main");
mockIPC(
  async (cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    calls.push({ cmd, args: a });
    if (cmd.startsWith("plugin:store|")) return storeCommand(cmd.slice("plugin:store|".length), a);
    if (cmd === "plugin:dialog|open") return dialogQueue.shift() ?? null;
    if (cmd === "plugin:resources|close") return null;
    if (cmd.startsWith("plugin:window|") || cmd.startsWith("plugin:webview|")) {
      // Window state queries (fullscreen, maximized, …): a plain, windowed window.
      return cmd.includes("|is_") ? false : null;
    }
    if (cmd.startsWith("plugin:")) return null;
    return engine(cmd, a);
  },
  { shouldMockEvents: true },
);

declare global {
  interface Window {
    __gitmapE2E: {
      emit: (event: string, payload?: unknown) => Promise<void>;
      queueDialog: (result: string | null) => void;
      calls: typeof calls;
      /** Everything the app copied to the clipboard, in order. */
      copied: string[];
    };
  }
}

window.__gitmapE2E = {
  emit: (event, payload) => emit(event, payload),
  queueDialog: (result) => {
    dialogQueue.push(result);
  },
  calls,
  copied: [],
};
