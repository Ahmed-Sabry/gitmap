import { covers } from "./interactions";
import { expect, FIXTURES, test, type GitMapApp } from "./support/app";

/** Every drawn commit is on the visible part of the map. */
async function allOnMap(app: GitMapApp) {
  for (const sha of await app.commitShas()) {
    if (!(await app.onMap(await app.commitPoint(sha)))) return false;
  }
  return true;
}

test("a repository opens on the whole map with nothing selected", covers("start.open-dialog"), async ({ app }) => {
  await app.open(FIXTURES.showcase);
  expect(await app.selectedSha()).toBeNull();
  await expect(app.spotlight).toHaveAttribute("aria-hidden", "true");
  expect(await allOnMap(app)).toBe(true);
  // Everything fits, so the overview map would only repeat it.
  await expect(app.page.getByLabel(/Overview map/)).toHaveCount(0);
});

test("a long history opens readable on its newest commits", covers("start.open-dialog"), async ({ app, page }) => {
  await app.open(FIXTURES.manyBranches);
  const { viewport } = await app.probe();
  expect(viewport.zoom).toBeGreaterThanOrEqual(0.6);
  const newest = await app.sha("Merge branch 'topic/229'");
  expect(await app.onMap(await app.commitPoint(newest))).toBe(true);
  // Only part of it is visible, so the overview map is there to navigate the rest.
  await expect(page.getByLabel(/Overview map/)).toBeVisible();
});

test("closing the spotlight gives the map its width back", covers("spotlight.close", "hud.fit"), async ({ app, page }) => {
  await app.open(FIXTURES.showcase);
  await app.clickCommit(await app.sha("Add search"));
  await page.getByRole("button", { name: /^Fit/ }).click();
  await app.still();
  expect(await allOnMap(app)).toBe(true);
  const narrow = (await app.probe()).size.width;

  await page.keyboard.press("Escape");
  await app.still();
  expect((await app.probe()).size.width).toBeGreaterThan(narrow + 300);
  // Still all on screen, centred in the wider map rather than pinned to its left side.
  expect(await allOnMap(app)).toBe(true);
  const shas = await app.commitShas();
  const xs = await Promise.all(shas.map(async (s) => (await app.commitPoint(s)).x));
  const box = (await app.canvas.boundingBox())!;
  const left = Math.min(...xs) - box.x;
  const right = box.x + box.width - Math.max(...xs);
  expect(Math.abs(left - right)).toBeLessThan(40);
});
