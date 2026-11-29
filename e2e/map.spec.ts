import { covers } from "./interactions";
import { expect, FIXTURES, test, type GitMapApp } from "./support/app";

test.beforeEach(async ({ app }) => {
  await app.open(FIXTURES.showcase);
});

const zoomLabel = (page: import("@playwright/test").Page) =>
  page.getByRole("button", { name: /^Zoom \d+%, reset to 100%$/ });

async function zoomPercent(page: import("@playwright/test").Page): Promise<number> {
  const name = (await zoomLabel(page).getAttribute("aria-label")) ?? "";
  return Number(/Zoom (\d+)%/.exec(name)?.[1]);
}

async function selectBySummary(app: GitMapApp, summary: string) {
  await app.clickCommit(await app.sha(summary));
  await expect.poll(async () => app.selectedSha()).toBe(await app.sha(summary));
}

test("clicking a commit selects it and opens its lineage", covers("map.click-commit"), async ({ app }) => {
  await selectBySummary(app, "Add search");
  await expect(app.spotlight.getByRole("heading", { name: "Add search" })).toBeVisible();
  await expect(app.spotlight.getByRole("list", { name: "Lineage" })).toContainText("feature/search");
});

test("clicking empty space clears the selection", covers("map.click-empty"), async ({ app, page }) => {
  await selectBySummary(app, "Add search");
  const p = await app.emptyPoint();
  await page.mouse.click(p.x, p.y);
  await expect.poll(() => app.selectedSha()).toBeNull();
  await expect(app.spotlight).toHaveAttribute("aria-hidden", "true");
});

test("dragging pans the map without changing the selection", covers("map.pan"), async ({ app, page }) => {
  const selected = await app.selectedSha();
  const before = (await app.probe()).viewport;
  const p = await app.emptyPoint();
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(p.x + 60, p.y + 30, { steps: 5 });
  await page.mouse.move(p.x + 120, p.y + 40, { steps: 5 });
  await page.mouse.up();
  await app.settle();
  const after = (await app.probe()).viewport;
  expect(after.panX - before.panX).toBeCloseTo(120, 0);
  expect(after.panY - before.panY).toBeCloseTo(40, 0);
  expect(after.zoom).toBe(before.zoom);
  expect(await app.selectedSha()).toBe(selected);
});

test("the wheel pans and Ctrl/⌘ + wheel zooms around the pointer", covers("map.wheel"), async ({ app, page }) => {
  const p = await app.emptyPoint();
  await page.mouse.move(p.x, p.y);
  const before = (await app.probe()).viewport;
  await page.mouse.wheel(40, 80);
  await app.settle();
  const panned = (await app.probe()).viewport;
  expect(panned.panX).toBeCloseTo(before.panX - 40, 0);
  expect(panned.panY).toBeCloseTo(before.panY - 80, 0);

  const zoomBefore = await zoomPercent(page);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -100);
  await page.keyboard.up("Control");
  await app.settle();
  expect((await app.probe()).viewport.zoom).toBeGreaterThan(panned.zoom);
  await expect.poll(() => zoomPercent(page)).toBeGreaterThan(zoomBefore);
});

test("double-clicking a lane fits it", covers("map.double-click-lane"), async ({ app, page }) => {
  const zoomBefore = (await app.probe()).viewport.zoom;
  const p = await app.lanePoint("live:feature/search");
  await page.mouse.dblclick(p.x, p.y);
  await app.settle();
  expect((await app.probe()).viewport.zoom).toBeGreaterThan(zoomBefore);
  // The lane's commits are all on screen.
  const box = (await app.canvas.boundingBox())!;
  for (const summary of ["Add search", "Return search results"]) {
    const c = await app.commitPoint(await app.sha(summary));
    expect(c.x).toBeGreaterThan(box.x);
    expect(c.x).toBeLessThan(box.x + box.width);
  }
});

test("a folded linear run expands when its pill is clicked", covers("map.expand-run"), async ({ app, page }) => {
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Filters/ }).click();
  await page.getByRole("switch", { name: /Group linear runs/ }).click();
  await page.keyboard.press("Escape");
  await app.settle();
  const folded = (await app.commitShas()).length;
  const pill = await app.pillPoint("live:feature/dashboard");
  await page.mouse.click(pill.x, pill.y);
  await expect.poll(async () => (await app.commitShas()).length).toBe(folded + 2);
});

test("arrow keys walk along a lane, to its fork and to its merge", covers("keys.arrows"), async ({ app, page }) => {
  await selectBySummary(app, "Add a commits widget");
  await page.keyboard.press("ArrowLeft");
  await expect.poll(() => app.selectedSha()).toBe(await app.sha("Sketch the dashboard"));
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect.poll(() => app.selectedSha()).toBe(await app.sha("Add a branches widget"));

  // Up: the commit the lane was forked from, on main.
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => app.state((s) => s.selectedBranchId)).toBe("trunk:main");

  // Down from a merged lane: the commit that merged it.
  await selectBySummary(app, "Return search results");
  await page.keyboard.press("ArrowDown");
  await expect.poll(() => app.selectedSha()).toBe(await app.sha("Merge branch 'feature/search'"));
});

test("arrow keys in toolbar controls don't move the selection", covers("keys.arrows"), async ({ app, page }) => {
  await selectBySummary(app, "Add a commits widget");
  const selected = await app.selectedSha();
  await page.getByRole("radio", { name: "All history" }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("radio", { name: "Last year" })).toBeChecked();
  await app.still();
  expect(await app.selectedSha()).toBe(selected);
});

test("Escape closes the lineage spotlight", covers("keys.escape"), async ({ app, page }) => {
  await selectBySummary(app, "Add search");
  await page.keyboard.press("Escape");
  await expect.poll(() => app.selectedSha()).toBeNull();
  await expect(app.spotlight).toHaveAttribute("aria-hidden", "true");
});

test("F fits the whole map", covers("keys.fit"), async ({ app, page }) => {
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await app.settle();
  await page.keyboard.press("f");
  await app.settle();
  const box = (await app.canvas.boundingBox())!;
  for (const sha of await app.commitShas()) {
    const c = await app.commitPoint(sha);
    expect(c.x).toBeGreaterThanOrEqual(box.x);
    expect(c.x).toBeLessThanOrEqual(box.x + box.width);
  }
});

test("zoom buttons step the zoom and the readout resets it", covers("hud.zoom"), async ({ app, page }) => {
  const start = await zoomPercent(page);
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect.poll(() => zoomPercent(page)).toBeGreaterThan(start);
  await page.getByRole("button", { name: "Zoom out" }).click();
  await page.getByRole("button", { name: "Zoom out" }).click();
  await expect.poll(() => zoomPercent(page)).toBeLessThan(start);
  await zoomLabel(page).click();
  await expect.poll(() => zoomPercent(page)).toBe(100);
  await app.settle();
  expect((await app.probe()).viewport.zoom).toBeCloseTo(1, 2);
});

test("the Fit button fits the whole map", covers("hud.fit"), async ({ app, page }) => {
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.getByRole("button", { name: /^Fit/ }).click();
  await app.settle();
  const box = (await app.canvas.boundingBox())!;
  for (const sha of await app.commitShas()) {
    const c = await app.commitPoint(sha);
    expect(c.x).toBeGreaterThanOrEqual(box.x);
    expect(c.x).toBeLessThanOrEqual(box.x + box.width);
  }
});

test("the legend explains the map's symbols", covers("hud.legend"), async ({ page }) => {
  await page.getByRole("button", { name: /Legend/ }).click();
  const legend = page.getByRole("dialog", { name: "Map legend" });
  await expect(legend).toContainText("Stations");
  await expect(legend).toContainText("Corridors");
  await expect(legend).toContainText("Connectors");
  await page.keyboard.press("Escape");
  await expect(legend).toBeHidden();
});

test("clicking and dragging on the overview map moves the view", covers("minimap.navigate"), async ({ app, page }) => {
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.getByRole("button", { name: "Zoom in" }).click();
  await app.settle();
  const minimap = page.getByRole("img", { name: /Overview map/ }).or(page.getByLabel(/Overview map/));
  const box = (await minimap.boundingBox())!;
  const before = (await app.probe()).viewport;
  await page.mouse.click(box.x + box.width * 0.15, box.y + box.height / 2);
  await app.settle();
  const jumped = (await app.probe()).viewport;
  expect(jumped.panX).not.toBeCloseTo(before.panX, 0);

  await page.mouse.move(box.x + box.width * 0.15, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height / 2, { steps: 6 });
  await page.mouse.up();
  await app.settle();
  // Dragging right on the overview moves the view right, so the world shifts left.
  expect((await app.probe()).viewport.panX).toBeLessThan(jumped.panX);
});
