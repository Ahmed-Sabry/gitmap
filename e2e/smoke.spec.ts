import { expect, test } from "./support/app";

test("opens the showcase repository", async ({ app, page }) => {
  await app.open();
  expect((await app.commitShas()).length).toBeGreaterThan(5);
  await expect(app.spotlight).toBeVisible();
});
