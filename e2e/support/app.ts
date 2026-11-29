import { test as base, expect, type Page } from "@playwright/test";
import type { CanvasProbe } from "../../src/e2e/canvasProbe";

export const ENGINE_URL = "http://127.0.0.1:1430";

/** Fixture repositories served by `src-tauri/examples/e2e_server.rs`. */
export const FIXTURES = {
  showcase: "/fixtures/showcase",
  manyBranches: "/fixtures/many-branches",
} as const;

type ProbeData = Omit<CanvasProbe, "commitPoint" | "commitShas" | "laneIds" | "lanePoint">;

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
    await this.settle();
  }

  async queueDialog(result: string | null) {
    await this.page.evaluate((r) => window.__gitmapE2E.queueDialog(r), result);
  }

  async emit(event: string, payload?: unknown) {
    await this.page.evaluate(([e, p]) => window.__gitmapE2E.emit(e as string, p), [event, payload]);
  }

  /** Waits for the map to paint at least twice more, so state changes have reached it. */
  async settle() {
    const start = await this.page.evaluate(() => window.__gitmapCanvas?.frames ?? 0);
    await this.page
      .waitForFunction((n) => (window.__gitmapCanvas?.frames ?? 0) >= n + 1, start, { timeout: 2_000 })
      .catch(() => {
        // Nothing changed, so nothing repainted: the map is already settled.
      });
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

  async commitShas(): Promise<string[]> {
    return this.page.evaluate(() => window.__gitmapCanvas!.commitShas());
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

  /** Clicks a commit on the map. */
  async clickCommit(sha: string) {
    const { x, y } = await this.commitPoint(sha);
    await this.page.mouse.click(x, y);
    await this.settle();
  }

  /** The lineage spotlight sheet. */
  get spotlight() {
    return this.page.getByRole("complementary", { name: "Lineage spotlight" });
  }

  get canvas() {
    return this.page.locator("canvas").first();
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
