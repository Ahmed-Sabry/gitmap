import { covers } from "./interactions";
import { expect, FIXTURES, test } from "./support/app";

test.beforeEach(async ({ app }) => {
  await app.open(FIXTURES.showcase);
});

test("every lane shows its full name in the opening view", covers("map.lane-labels"), async ({ app }) => {
  const names = await app.state((s) => Object.fromEntries(s.graph!.branches.map((b) => [b.id, b.display_name])));
  const labels = await app.laneLabels();
  for (const [id, name] of Object.entries(names)) {
    const label = labels.find((l) => l.branchId === id);
    expect(label, `label for ${id}`).toBeTruthy();
    expect(label!.text, `label for ${id}`).toBe(name);
  }
});

test("a lane's name stays on screen while its start is scrolled off", covers("map.lane-labels"), async ({ app, page }) => {
  // Zoom right in on the newest commits: main's start is far off to the left.
  await app.clickCommit(await app.sha("Link the guide from the README"));
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /^Zoom \d+%, reset to 100%$/ }).click();
  await app.still();
  const box = (await app.canvas.boundingBox())!;
  const mainStart = await app.page.evaluate(() => {
    const p = window.__gitmapCanvas!;
    return p.commitPoint(p.commits().find((c) => c.branchId === "trunk:main")!.sha)!.x;
  });
  expect(mainStart).toBeLessThan(box.x);
  const main = (await app.laneLabels()).find((l) => l.branchId === "trunk:main");
  expect(main?.text).toBe("main");
  expect(main!.x).toBeGreaterThanOrEqual(box.x);
  expect(main!.x).toBeLessThan(box.x + 20);
});

test("names stay readable when zoomed far out", covers("map.lane-labels"), async ({ app, page }) => {
  for (let i = 0; i < 4; i++) await page.getByRole("button", { name: "Zoom out" }).click();
  await app.still();
  const labels = await app.laneLabels();
  for (const name of ["main", "feature/search", "feature/dashboard"]) {
    expect(labels.find((l) => l.text === name), name).toBeTruthy();
  }
});
