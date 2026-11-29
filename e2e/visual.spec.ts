import { expect, FIXTURES, test } from "./support/app";

/**
 * The map is drawn on a canvas, so its look is checked against reference screenshots (taken on
 * Linux Chromium in CI; `npm run e2e:update` refreshes them after an intended change).
 */
test.skip(({ browserName }) => browserName !== "chromium", "reference screenshots are Chromium-only");

for (const theme of ["dark", "light"] as const) {
  test.describe(`${theme} theme`, () => {
    test.use({ colorScheme: theme });

    test("the opening view of the map", async ({ app }) => {
      await app.open(FIXTURES.showcase);
      await expect(app.canvas).toHaveScreenshot(`map-opening-${theme}.png`);
    });

    test("a selected commit with its lineage highlighted", async ({ app, page }) => {
      await app.open(FIXTURES.showcase);
      await app.clickCommit(await app.sha("Validate the user name"));
      await page.mouse.move(2, 400); // off the map: no hover highlight
      await page.waitForTimeout(500); // the spotlight eases in
      await app.still();
      await expect(app.canvas).toHaveScreenshot(`map-selected-${theme}.png`);
    });

    test("close up, with commit messages and pinned lane names", async ({ app, page }) => {
      await app.open(FIXTURES.showcase);
      await page.getByRole("button", { name: /^Zoom \d+%, reset to 100%$/ }).click();
      await app.still();
      await expect(app.canvas).toHaveScreenshot(`map-100-${theme}.png`);
    });

    test("merges into a branch from its parent and from a sibling", async ({ app }) => {
      await app.open(FIXTURES.mergeDown);
      await expect(app.canvas).toHaveScreenshot(`map-merge-down-${theme}.png`);
    });

    test("zoomed far out", async ({ app, page }) => {
      await app.open(FIXTURES.manyBranches);
      for (let i = 0; i < 6; i++) await page.getByRole("button", { name: "Zoom out" }).click();
      await app.still();
      await expect(app.canvas).toHaveScreenshot(`map-overview-${theme}.png`);
    });
  });
}
