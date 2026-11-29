import { test as base, expect, type Page } from "@playwright/test";
import type { CanvasProbe } from "../../src/e2e/canvasProbe";
import type { useGitMapStore } from "../../src/store/useGitMapStore";

type StoreState = ReturnType<typeof useGitMapStore.getState>;

declare global {
  interface Window {
    __gitmapStore: typeof useGitMapStore;
  }
}

export const ENGINE_URL = "http://127.0.0.1:1430";

/** Fixture repositories served by `src-tauri/examples/e2e_server.rs`. */
export const FIXTURES = {
  showcase: "/fixtures/showcase",
  manyBranches: "/fixtures/many-branches",
  live: "/fixtures/live",
  mergeDown: "/fixtures/merge-down",
} as const;

type ProbeData = Omit<CanvasProbe, "commitPoint" | "commitShas" | "commits" | "laneIds" | "lanePoint" | "pillPoint" | "emptyPoint" | "laneLabels">;

/** Drives the GitMap window: opening repositories, the canvas, and the Tauri stand-in. */
export class GitMapApp {
  constructor(readonly page: Page) {}

  /** Opens a fixture repository the way a user does: the folder picker. */
  async open(path: string = FIXTURES.showcase) {
    await this.queueDialog(path);
    await this.page.getByRole("button", { name: /Drop a repository folder here/ }).click();
    await this.waitForMap();
  }

  async waitForMap() {
    await expect(this.page.getByRole("navigation", { name: "Branches" })).toBeVisible();
    await this.page.waitForFunction(() => (window.__gitmapCanvas?.commitShas().length ?? 0) > 0);
    await this.still();
  }

  /** Waits until panels have stopped sliding and the view has stopped moving. */
  async still() {
    let last = "";
    for (let i = 0; i < 50; i++) {
      await this.settle();
      const p = await this.probe();
      const now = JSON.stringify([p.size, p.viewport]);
      if (now === last) return;
      last = now;
      await this.page.waitForTimeout(80);
    }
  }

  async queueDialog(result: string | null) {
    await this.page.evaluate((r) => window.__gitmapE2E.queueDialog(r), result);
  }

  async emit(event: string, payload?: unknown) {
    await this.page.evaluate(([e, p]) => window.__gitmapE2E.emit(e as string, p), [event, payload]);
  }

  /** Lets pending state changes reach the map: two animation frames. */
  async settle() {
    await this.page.evaluate(
      () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))),
    );
  }

  async probe(): Promise<ProbeData> {
    return this.page.evaluate(() => {
      const p = window.__gitmapCanvas!;
      return { viewport: p.viewport, size: p.size, hovered: p.hovered, frames: p.frames };
    });
  }

  /** The map's width once panels have finished sliding. */
  async stableMapWidth(): Promise<number> {
    let last = -1;
    for (let i = 0; i < 40; i++) {
      const w = (await this.probe()).size.width;
      if (w === last) return w;
      last = w;
      await this.page.waitForTimeout(120);
    }
    return last;
  }

  async commitShas(): Promise<string[]> {
    return this.page.evaluate(() => window.__gitmapCanvas!.commitShas());
  }

  /** The SHA of the drawn commit whose summary is exactly `summary`. */
  async sha(summary: string): Promise<string> {
    const all = await this.page.evaluate(() => window.__gitmapCanvas!.commits());
    const hit = all.find((c) => c.summary === summary);
    if (!hit) throw new Error(`no commit "${summary}" on the map`);
    return hit.sha;
  }

  /** A value from the app's state store, e.g. `state((s) => s.selectedCommitSha)`. */
  async state<T>(pick: (s: StoreState) => T): Promise<T> {
    return this.page.evaluate(
      (fn) => new Function("s", `return (${fn})(s)`)(window.__gitmapStore.getState()) as T,
      pick.toString(),
    );
  }

  async selectedSha(): Promise<string | null> {
    return this.state((s) => s.selectedCommitSha);
  }

  async laneIds(): Promise<string[]> {
    return this.page.evaluate(() => window.__gitmapCanvas!.laneIds());
  }

  async commitPoint(sha: string) {
    const p = await this.page.evaluate((s) => window.__gitmapCanvas!.commitPoint(s), sha);
    if (!p) throw new Error(`commit ${sha} is not on the map`);
    return p;
  }

  async lanePoint(id: string) {
    const p = await this.page.evaluate((s) => window.__gitmapCanvas!.lanePoint(s), id);
    if (!p) throw new Error(`lane ${id} is not on the map`);
    return p;
  }

  async laneLabels() {
    return this.page.evaluate(() => window.__gitmapCanvas!.laneLabels());
  }

  async emptyPoint() {
    const p = await this.page.evaluate(() => window.__gitmapCanvas!.emptyPoint());
    if (!p) throw new Error("no empty spot on the map");
    return p;
  }

  async pillPoint(id: string) {
    const p = await this.page.evaluate((s) => window.__gitmapCanvas!.pillPoint(s), id);
    if (!p) throw new Error(`lane ${id} has no folded run`);
    return p;
  }

  /** Whether a page point lies on the visible part of the map canvas. */
  async onMap(p: { x: number; y: number }): Promise<boolean> {
    return this.page.evaluate(
      ({ x, y }) => document.elementFromPoint(x, y) === document.querySelector("main canvas"),
      p,
    );
  }

  /** Makes sure a commit is on screen, fitting the map if it is not. */
  async reveal(sha: string) {
    await this.still();
    if (await this.onMap(await this.commitPoint(sha))) return;
    await this.page.getByRole("button", { name: /^Fit/ }).click();
    await this.still();
    if (!(await this.onMap(await this.commitPoint(sha)))) {
      throw new Error(`commit ${sha} is not visible even after fitting the map`);
    }
  }

  /** Clicks a commit on the map. */
  async clickCommit(sha: string) {
    await this.reveal(sha);
    const { x, y } = await this.commitPoint(sha);
    await this.page.mouse.click(x, y);
    await this.still();
  }

  /** The lineage spotlight sheet. */
  get spotlight() {
    // A CSS locator: the sheet stays in the DOM (aria-hidden) while closed.
    return this.page.locator('aside[aria-label="Lineage spotlight"]');
  }

  get canvas() {
    return this.page.locator("canvas").first();
  }

  /** The shortcut modifier the app expects: ⌘ when it believes it runs on a Mac (WebKit's
   * Safari profile), Ctrl otherwise. Playwright's ControlOrMeta follows the host OS instead. */
  async mod(): Promise<"Meta" | "Control"> {
    return this.page.evaluate(() => (/Mac|iPhone|iPad/.test(navigator.userAgent) ? "Meta" : "Control"));
  }

  /** Presses a shortcut with the app's modifier, e.g. `shortcut("k")`. */
  async shortcut(key: string) {
    await this.page.keyboard.press(`${await this.mod()}+${key}`);
  }

  /** Text the app copied to the clipboard, in order. */
  async copied(): Promise<string[]> {
    return this.page.evaluate(() => [...window.__gitmapE2E.copied]);
  }

  /** Engine commands the UI sent, in order. */
  async calls(cmd?: string) {
    const all = await this.page.evaluate(() => window.__gitmapE2E.calls);
    return cmd ? all.filter((c) => c.cmd === cmd) : all;
  }
}

/** Every test starts from a fresh engine, empty settings and the start screen. */
export const test = base.extend<{ app: GitMapApp }>({
  app: async ({ page, request }, use) => {
    await request.post(`${ENGINE_URL}/reset`);
    await page.addInitScript(() => {
      // One clean settings file per test; reloads within a test keep it.
      if (!sessionStorage.getItem("gitmap-e2e-started")) {
        localStorage.clear();
        sessionStorage.setItem("gitmap-e2e-started", "1");
      }
    });
    await page.goto("/");
    await expect(page.getByRole("button", { name: /Drop a repository folder here/ })).toBeVisible();
    await use(new GitMapApp(page));
  },
});

export { expect };
