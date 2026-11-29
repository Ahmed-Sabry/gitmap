/**
 * Turns the engine's error strings (`GitMapError` in src-tauri/src/error.rs) into a sentence a
 * person can act on. The raw text is kept as `detail` for anyone who needs it.
 */
export interface FriendlyError {
  title: string;
  detail: string | null;
  /** The failure was about opening a folder, so choosing another one is the way forward. */
  canChooseAnother: boolean;
}

const OPEN_FAILED = /^Failed to open Git repository at '(.*)': (.*)$/s;

export function friendlyError(raw: string, path: string | null): FriendlyError {
  const open = OPEN_FAILED.exec(raw);
  if (open) {
    const [, where, reason] = open;
    const missing = /no such file|not found|does not exist|cannot find/i.test(reason);
    return {
      title: missing
        ? `“${where}” no longer exists. It may have been moved or deleted.`
        : `“${where}” isn’t a Git repository. Choose a folder that contains a .git directory.`,
      detail: reason,
      canChooseAnother: true,
    };
  }
  if (path) {
    return { title: `Couldn’t open “${path}”.`, detail: raw, canChooseAnother: true };
  }
  if (/^Repository session '.*' not found$/.test(raw)) {
    return {
      title: "This repository is no longer open. Reopen it from the repository menu.",
      detail: null,
      canChooseAnother: false,
    };
  }
  return { title: raw, detail: null, canChooseAnother: false };
}
