import { covers } from "./interactions";
import { ENGINE_URL, expect, FIXTURES, test } from "./support/app";

test("reopening a repository restores its window, filters and view", covers("repo.remember-view"), async ({ app, page }) => {
  await app.open(FIXTURES.showcase);
  await page.getByRole("radio", { name: "Last 3 months" }).click();
  await page.getByRole("button", { name: /^Filters/ }).click();
  await page.getByRole("switch", { name: /Hide sync merges/ }).click();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await app.still();
  const zoom = (await app.probe()).viewport.zoom;
  await page.waitForTimeout(800); // the view is saved once it settles

  await page.reload();
  await page.getByRole("region", { name: "Recent" }).getByRole("button", { name: /^showcase/ }).click();
  await app.waitForMap();
  await expect(page.getByRole("radio", { name: "Last 3 months" })).toBeChecked();
  await expect(page.getByRole("button", { name: "Filters, 1 active" })).toBeVisible();
  expect((await app.probe()).viewport.zoom).toBeCloseTo(zoom, 3);
});

test("the theme and the branch index are remembered", covers("repo.remember-view"), async ({ app, page }) => {
  await app.open(FIXTURES.showcase);
  await page.getByRole("button", { name: "Switch to light theme" }).click();
  await app.shortcut("b");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByRole("region", { name: "Recent" }).getByRole("button", { name: /^showcase/ }).click();
  await expect.poll(() => app.state((s) => s.graph !== null)).toBe(true);
  await expect(page.locator('aside[aria-label="Branch index"]')).toHaveAttribute("aria-hidden", "true");
});

test("a new repository starts from the defaults", covers("repo.remember-view"), async ({ app, page }) => {
  await app.open(FIXTURES.showcase);
  await page.getByRole("button", { name: /^Filters/ }).click();
  await page.getByRole("switch", { name: /Hide stale branches/ }).click();
  await page.keyboard.press("Escape");
  await app.queueDialog(FIXTURES.manyBranches);
  await page.getByRole("button", { name: /^showcase/ }).click();
  await page.getByRole("button", { name: /Open local folder/ }).click();
  await app.waitForMap();
  await expect(page.getByRole("button", { name: "Filters", exact: true })).toBeVisible();
});

test("opening a repository shows what it is doing", covers("repo.load-progress"), async ({ app, page, request }) => {
  await request.post(`${ENGINE_URL}/delay`, { data: { command: "open_repository", ms: 1500 } });
  await request.post(`${ENGINE_URL}/delay`, { data: { command: "get_graph", ms: 1200 } });
  await app.queueDialog(FIXTURES.showcase);
  await page.getByRole("button", { name: /Drop a repository folder here/ }).click();
  const status = page.getByRole("status").filter({ hasText: "Reading history" });
  await expect(status).toBeVisible();
  await expect(status).toContainText("1/2");
  await expect(status).toContainText("/fixtures/showcase");
  await expect(status).toContainText("1 s");
  const layout = page.getByRole("status").filter({ hasText: "Laying out the map" });
  await expect(layout).toContainText("2/2");
  await expect(layout).toContainText(/\d+ commits · \d+ branches/);
  await app.waitForMap();
  await expect(page.getByRole("status").filter({ hasText: "Laying out" })).toHaveCount(0);
});

test("reloading an open map shows progress over it", covers("repo.load-progress"), async ({ app, page, request }) => {
  await app.open(FIXTURES.showcase);
  await request.post(`${ENGINE_URL}/delay`, { data: { command: "get_graph", ms: 1000 } });
  await page.getByRole("radio", { name: "Last 30 days" }).click();
  await expect(page.getByRole("status").filter({ hasText: "Loading the last 30 days" })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Loading the last 30 days" })).toHaveCount(0);
});

test.describe("in a small window", () => {
  test.use({ viewport: { width: 1024, height: 680 } });

  test("the branch index steps aside while the spotlight is open", covers("layout.narrow"), async ({ app, page }) => {
    await app.open(FIXTURES.showcase);
    const index = page.locator('aside[aria-label="Branch index"]');
    await expect(index).not.toHaveAttribute("aria-hidden", "true");
    await app.clickCommit(await app.sha("Add search"));
    await expect(index).toHaveAttribute("aria-hidden", "true");
    expect(await app.stableMapWidth()).toBeGreaterThanOrEqual(560);
    // The clicked commit is still on screen.
    expect(await app.onMap(await app.commitPoint(await app.sha("Add search")))).toBe(true);

    await page.keyboard.press("Escape");
    await expect(index).not.toHaveAttribute("aria-hidden", "true");
  });

  test("a branch index closed by hand stays closed", covers("layout.narrow"), async ({ app, page }) => {
    await app.open(FIXTURES.showcase);
    const index = page.locator('aside[aria-label="Branch index"]');
    await app.shortcut("b");
    await app.clickCommit(await app.sha("Add search"));
    await page.keyboard.press("Escape");
    await expect(index).toHaveAttribute("aria-hidden", "true");
  });

  test("toolbar controls stay usable", covers("layout.narrow"), async ({ app, page }) => {
    await app.open(FIXTURES.showcase);
    for (const name of ["Last 30 days", "All history"]) {
      await expect(page.getByRole("radio", { name })).toBeVisible();
    }
    await expect(page.getByRole("button", { name: /^Filters/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /Search commits/ })).toBeVisible();
    // Nothing in the toolbar overflows the window.
    const overflow = await page.evaluate(() => document.querySelector("header")!.scrollWidth > window.innerWidth);
    expect(overflow).toBe(false);
  });
});
