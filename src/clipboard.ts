/**
 * Copies text to the clipboard: the async Clipboard API where the webview allows it, otherwise
 * a hidden textarea and `execCommand`, which every webview GitMap ships in still supports.
 */
export async function copyText(text: string): Promise<boolean> {
  if (import.meta.env.MODE === "e2e") {
    (window as unknown as { __gitmapE2E?: { copied: string[] } }).__gitmapE2E?.copied.push(text);
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // Fall through to the legacy path.
  }
  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.opacity = "0";
  const previous = document.activeElement as HTMLElement | null;
  document.body.appendChild(area);
  area.select();
  let ok = false;
  try {
    ok = document.execCommand("copy");
  } catch {
    ok = false;
  }
  area.remove();
  previous?.focus?.();
  return ok;
}
