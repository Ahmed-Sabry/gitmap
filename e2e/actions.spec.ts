import { covers } from "./interactions";
import { expect, FIXTURES, test } from "./support/app";

test.beforeEach(async ({ app }) => {
  await app.open(FIXTURES.showcase);
});

test("the spotlight copies the SHA, message and branch name", covers("spotlight.copy"), async ({ app, page }) => {
  const sha = await app.sha("Validate the user name");
  await app.clickCommit(sha);
  await app.spotlight.getByRole("button", { name: `Copy SHA ${sha.slice(0, 7)}` }).click();
  await expect(page.getByRole("status").filter({ hasText: "Copied SHA" })).toBeVisible();
  expect((await app.copied()).at(-1)).toBe(sha);

  await app.spotlight.getByRole("button", { name: "Copy…" }).click();
  await page.getByRole("menuitem", { name: "Copy message" }).click();
  expect((await app.copied()).at(-1)).toContain("Validate the user name\n\nThe form used to accept an empty name.");

  await app.spotlight.getByRole("button", { name: "Copy…" }).click();
  await page.getByRole("menuitem", { name: "Copy branch name" }).click();
  expect((await app.copied()).at(-1)).toBe("feature/login (#12)");
  await expect(page.getByRole("status").filter({ hasText: "Copied branch name" })).toBeVisible();
});

test("right-clicking a commit offers copy and navigation actions", covers("map.context-menu"), async ({ app, page }) => {
  const sha = await app.sha("Add search");
  const p = await app.commitPoint(sha);
  await page.mouse.click(p.x, p.y, { button: "right" });
  const menu = page.getByRole("menu", { name: "Commit actions" });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Show lineage",
    "Copy SHA",
    "Copy summary",
    "Select branch",
    /Review branch/,
    "Copy branch name",
    /Fit this lane/,
    /Go to fork point/,
    /Go to merge/,
  ]);
  // Arrow keys move through the menu; Enter runs the item.
  await expect(menu.getByRole("menuitem", { name: "Show lineage" })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(menu).toBeHidden();
  expect((await app.copied()).at(-1)).toBe(sha);

  await page.mouse.click(p.x, p.y, { button: "right" });
  await menu.getByRole("menuitem", { name: /Go to merge/ }).click();
  await expect.poll(() => app.selectedSha()).toBe(await app.sha("Merge branch 'feature/search'"));
});

test("right-clicking a lane offers lane actions; Escape closes the menu", covers("map.context-menu"), async ({ app, page }) => {
  const p = await app.lanePoint("live:feature/search");
  await page.mouse.click(p.x, p.y, { button: "right" });
  const menu = page.getByRole("menu", { name: "Lane actions" });
  await expect(menu.getByRole("menuitem").first()).toHaveText("Select branch");
  await expect(menu.getByRole("menuitem", { name: "Copy branch name" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  // Escape closed the menu only, and focus is back on the map.
  await expect(page.getByRole("application", { name: /Branch map/ })).toBeFocused();

  await page.mouse.click(p.x, p.y, { button: "right" });
  const zoom = (await app.probe()).viewport.zoom;
  await menu.getByRole("menuitem", { name: /Fit this lane/ }).click();
  await app.still();
  expect((await app.probe()).viewport.zoom).toBeGreaterThan(zoom);
});

test("Shift+F10 opens the menu for the selected commit", covers("map.context-menu", "map.keyboard"), async ({ app, page }) => {
  await app.clickCommit(await app.sha("Add search"));
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menu", { name: "Commit actions" })).toBeVisible();
  // A click elsewhere closes it.
  const empty = await app.emptyPoint();
  await page.mouse.click(empty.x, empty.y);
  await expect(page.getByRole("menu", { name: "Commit actions" })).toBeHidden();
});

test("back and forward walk through earlier selections", covers("map.history"), async ({ app, page }) => {
  const back = page.getByRole("button", { name: "Back", exact: true });
  const forward = page.getByRole("button", { name: "Forward", exact: true });
  await expect(back).toBeDisabled();
  const a = await app.sha("Add search");
  const b = await app.sha("Sketch the dashboard");
  await app.clickCommit(a);
  await app.clickCommit(b);
  await page.keyboard.press("ArrowRight");
  const c = await app.sha("Add a commits widget");
  await expect.poll(() => app.selectedSha()).toBe(c);

  await back.click();
  await expect.poll(() => app.selectedSha()).toBe(b);
  await page.keyboard.press("Alt+ArrowLeft");
  await expect.poll(() => app.selectedSha()).toBe(a);
  await expect(back).toBeDisabled();
  // Going back brings the commit into view.
  await app.still();
  expect(await app.onMap(await app.commitPoint(a))).toBe(true);

  await forward.click();
  await expect.poll(() => app.selectedSha()).toBe(b);
  await page.keyboard.press("Alt+ArrowRight");
  await expect.poll(() => app.selectedSha()).toBe(c);
  await expect(forward).toBeDisabled();

  // A new selection after going back drops the forward history.
  await back.click();
  await app.clickCommit(await app.sha("Add login form"));
  await expect(forward).toBeDisabled();
});

test("? lists the keyboard shortcuts", covers("keys.help"), async ({ app, page }) => {
  const selected = await app.selectedSha();
  await page.keyboard.press("?");
  const dialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("region", { name: "Map" })).toContainText("Where the lane was forked from");
  await expect(dialog.getByRole("region", { name: "Anywhere" })).toContainText("Back to the previous selection");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect(await app.selectedSha()).toBe(selected);

  await page.getByRole("button", { name: "Keyboard shortcuts" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByRole("button", { name: "Keyboard shortcuts" })).toBeFocused();
});
