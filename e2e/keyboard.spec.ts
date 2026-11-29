import { covers } from "./interactions";
import { expect, FIXTURES, test } from "./support/app";

test.beforeEach(async ({ app }) => {
  await app.open(FIXTURES.showcase);
});

test("Tab reaches the map and the arrow keys start from the middle of the view", covers("map.keyboard"), async ({ app, page }) => {
  const map = page.getByRole("application", { name: "Branch map of showcase" });
  await page.getByRole("textbox", { name: "Filter branches" }).focus();
  for (let i = 0; i < 30 && !(await map.evaluate((el) => el === document.activeElement)); i++) {
    await page.keyboard.press("Tab");
  }
  await expect(map).toBeFocused();
  expect(await app.selectedSha()).toBeNull();

  await page.keyboard.press("ArrowRight");
  await expect.poll(() => app.selectedSha()).not.toBeNull();
  // Focus stays on the map so the next key keeps navigating.
  await expect(map).toBeFocused();
});

test("Home and End jump along a lane, and keyboard moves keep the commit on screen", covers("map.keyboard"), async ({ app, page }) => {
  await app.clickCommit(await app.sha("Add a commits widget"));
  await page.keyboard.press("End");
  await expect.poll(() => app.selectedSha()).toBe(await app.sha("Style the widgets"));
  await page.keyboard.press("Home");
  await expect.poll(() => app.selectedSha()).toBe(await app.sha("Sketch the dashboard"));

  // Zoom in so the fork point on main is off screen, then jump to it.
  for (let i = 0; i < 5; i++) await page.getByRole("button", { name: "Zoom in" }).click();
  await page.keyboard.press("ArrowUp");
  await expect.poll(() => app.state((s) => s.selectedBranchId)).toBe("trunk:main");
  await app.still();
  expect(await app.onMap(await app.commitPoint((await app.selectedSha())!))).toBe(true);
});

test("the selected commit is announced to screen readers", covers("map.announce"), async ({ app, page }) => {
  const announcer = page.getByTestId("map-announcer");
  await expect(announcer).toHaveAttribute("aria-live", "polite");
  await expect(announcer).toHaveText("");
  await app.clickCommit(await app.sha("Return search results"));
  await expect(announcer).toContainText("Selected Return search results");
  await expect(announcer).toContainText("by Test Author");
  await expect(announcer).toContainText("On feature/search (Merged), commit 3 of 3.");
  await page.keyboard.press("ArrowLeft");
  await expect(announcer).toContainText("commit 2 of 3");
  // The map describes its keys to assistive technology.
  const map = page.getByRole("application", { name: "Branch map of showcase" });
  await expect(map).toHaveAccessibleDescription(/Arrow keys move between commits/);
});
