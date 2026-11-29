import { covers } from "./interactions";
import { expect, FIXTURES, test } from "./support/app";

test.beforeEach(async ({ app }) => {
  await app.open(FIXTURES.showcase);
});

const palette = (page: import("@playwright/test").Page) =>
  page.getByRole("dialog", { name: "Search the repository" });

test("opens from the toolbar and with the shortcut", covers("palette.open"), async ({ page }) => {
  await page.getByRole("button", { name: /Search commits, branches, authors/ }).click();
  await expect(palette(page)).toBeVisible();
  await expect(palette(page).getByRole("combobox")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(palette(page)).toBeHidden();

  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette(page)).toBeVisible();
  // The shortcut toggles it closed again.
  await page.keyboard.press("ControlOrMeta+k");
  await expect(palette(page)).toBeHidden();
});

test("searches commits and branches as you type", covers("palette.search"), async ({ page }) => {
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("search");
  const results = palette(page).getByRole("listbox", { name: "Results" }).getByRole("option");
  await expect(results.first()).toContainText("feature/search");
  await expect(results.filter({ hasText: "Add search" })).toHaveCount(1);
  await expect(results.filter({ hasText: "Return search results" })).toHaveCount(1);

  await palette(page).getByRole("combobox").fill("zzzz-nothing");
  await expect(palette(page)).toContainText("Nothing matches “zzzz-nothing”.");
});

test("arrow keys move through results and Enter opens one", covers("palette.keyboard"), async ({ app, page }) => {
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("search");
  const combobox = palette(page).getByRole("combobox");
  const options = palette(page).getByRole("option");
  // Wait for the final query's results before navigating them.
  await expect(options).toHaveCount(5);
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(combobox).toHaveAttribute("aria-activedescendant", (await options.nth(1).getAttribute("id"))!);
  await page.keyboard.press("ArrowUp");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");

  // The first result is the feature/search branch: Enter selects its tip.
  await page.keyboard.press("Enter");
  await expect(palette(page)).toBeHidden();
  await expect.poll(() => app.state((s) => s.selectedBranchId)).toBe("live:feature/search");
  await expect(page.getByRole("navigation", { name: "Branches" }).getByRole("button", { name: /feature\/search/ }))
    .toHaveAttribute("aria-current", "true");
});

test("clicking a commit result selects it and centres the map on it", covers("palette.click"), async ({ app, page }) => {
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("Add login form");
  await palette(page).getByRole("option", { name: /Add login form/ }).click();
  await expect(palette(page)).toBeHidden();
  const sha = await app.sha("Add login form");
  await expect.poll(() => app.selectedSha()).toBe(sha);
  await expect(app.spotlight.getByRole("heading", { name: "Add login form" })).toBeVisible();
  await app.settle();
  const p = await app.commitPoint(sha);
  const box = (await app.canvas.boundingBox())!;
  expect(p.x).toBeGreaterThan(box.x);
  expect(p.x).toBeLessThan(box.x + box.width);
});

test("closes with Escape or a click outside, returning focus", covers("palette.dismiss"), async ({ app, page }) => {
  const trigger = page.getByRole("button", { name: /Search commits, branches, authors/ });
  const selected = await app.selectedSha();
  await trigger.click();
  await page.keyboard.press("Escape");
  await expect(palette(page)).toBeHidden();
  await expect(trigger).toBeFocused();
  // Escape closed the palette only.
  expect(await app.selectedSha()).toBe(selected);

  await trigger.click();
  await page.mouse.click(20, 780);
  await expect(palette(page)).toBeHidden();
});
