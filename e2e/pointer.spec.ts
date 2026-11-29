import type { Page } from "@playwright/test";
import { covers } from "./interactions";
import { expect, FIXTURES, test } from "./support/app";

test.beforeEach(async ({ app }) => {
  await app.open(FIXTURES.showcase);
});

const card = (page: Page) => page.getByRole("tooltip");

test("hovering a commit shows its summary", covers("map.hover-card"), async ({ app, page }) => {
  const p = await app.commitPoint(await app.sha("Validate the user name"));
  await page.mouse.move(p.x, p.y);
  await expect(card(page)).toBeVisible();
  await expect(card(page)).toContainText("Validate the user name");
  await expect(card(page)).toContainText("Test Author");
  await expect(card(page)).toContainText("feature/login (#12)");
  await expect(card(page)).toContainText((await app.sha("Validate the user name")).slice(0, 7));

  const empty = await app.emptyPoint();
  await page.mouse.move(empty.x, empty.y);
  await expect(card(page)).toBeHidden();
});

test("resting on a lane shows its full name and status", covers("map.hover-card"), async ({ app, page }) => {
  const login = (await app.state((s) => s.graph!.branches.find((b) => b.display_name === "feature/login (#12)")!.id));
  const p = await app.lanePoint(login);
  await page.mouse.move(p.x, p.y);
  await expect(card(page)).toBeVisible();
  await expect(card(page)).toContainText("feature/login (#12)");
  await expect(card(page)).toContainText("Deleted / Reconstructed");
  await expect(card(page)).toContainText("2 commits");
});

test("the hover card hides while dragging and when the pointer leaves the map", covers("map.hover-card"), async ({ app, page }) => {
  const p = await app.commitPoint(await app.sha("Add search"));
  await page.mouse.move(p.x, p.y);
  await expect(card(page)).toBeVisible();
  await page.mouse.down();
  await page.mouse.move(p.x + 40, p.y + 20, { steps: 4 });
  await expect(card(page)).toBeHidden();
  await page.mouse.up();
  await page.mouse.move(p.x, p.y);
  await page.mouse.move(5, 400); // over the branch index
  await expect(card(page)).toBeHidden();
});

/** Synthetic touch pointers (Playwright's touchscreen can only tap). */
async function touch(page: Page, type: string, id: number, x: number, y: number) {
  await page.evaluate(
    ([type, id, x, y]) => {
      const el = document.elementFromPoint(x as number, y as number) ?? document.querySelector("main canvas")!;
      const target = document.querySelector("main canvas")!;
      void el;
      target.dispatchEvent(
        new PointerEvent(type as string, {
          bubbles: true,
          cancelable: true,
          pointerId: id as number,
          pointerType: "touch",
          isPrimary: id === 1,
          clientX: x as number,
          clientY: y as number,
          button: 0,
          buttons: type === "pointerup" ? 0 : 1,
        }),
      );
    },
    [type, id, x, y],
  );
}

test("one finger pans and two fingers pinch-zoom", covers("map.touch"), async ({ app, page }) => {
  const start = await app.emptyPoint();
  const before = (await app.probe()).viewport;
  await touch(page, "pointerdown", 1, start.x, start.y);
  await touch(page, "pointermove", 1, start.x + 30, start.y + 10);
  await touch(page, "pointermove", 1, start.x + 80, start.y + 20);
  await touch(page, "pointerup", 1, start.x + 80, start.y + 20);
  await app.settle();
  const panned = (await app.probe()).viewport;
  expect(panned.panX - before.panX).toBeCloseTo(80, 0);
  expect(panned.panY - before.panY).toBeCloseTo(20, 0);

  const c = { x: start.x + 100, y: start.y };
  await touch(page, "pointerdown", 1, c.x - 40, c.y);
  await touch(page, "pointerdown", 2, c.x + 40, c.y);
  await touch(page, "pointermove", 1, c.x - 80, c.y);
  await touch(page, "pointermove", 2, c.x + 80, c.y);
  await touch(page, "pointerup", 1, c.x - 80, c.y);
  await touch(page, "pointerup", 2, c.x + 80, c.y);
  await app.settle();
  const pinched = (await app.probe()).viewport;
  expect(pinched.zoom / panned.zoom).toBeGreaterThan(1.6);
  // A pinch never selects anything.
  expect(await app.selectedSha()).toBeNull();
});

test("tapping a commit selects it", covers("map.touch"), async ({ app, page }) => {
  const sha = await app.sha("Add search");
  const p = await app.commitPoint(sha);
  // A finger lands a little off-centre.
  await touch(page, "pointerdown", 1, p.x + 10, p.y + 8);
  await touch(page, "pointerup", 1, p.x + 10, p.y + 8);
  await expect.poll(() => app.selectedSha()).toBe(sha);
});

test("a drag keeps panning past the map's edge", covers("map.touch", "map.pan"), async ({ app, page }) => {
  const start = await app.emptyPoint();
  const box = (await app.canvas.boundingBox())!;
  const before = (await app.probe()).viewport;
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x - 100, start.y, { steps: 4 });
  // Out over the branch index, left of the map.
  await page.mouse.move(box.x - 60, start.y, { steps: 6 });
  await page.mouse.up();
  await app.settle();
  const after = (await app.probe()).viewport;
  expect(after.panX - before.panX).toBeCloseTo(box.x - 60 - start.x, 0);
  expect(await app.selectedSha()).toBeNull();
});

test("no hover card over the selected commit", covers("map.hover-card"), async ({ app, page }) => {
  const sha = await app.sha("Add search");
  await app.clickCommit(sha);
  const p = await app.commitPoint(sha);
  await page.mouse.move(p.x + 1, p.y);
  await page.waitForTimeout(300);
  await expect(card(page)).toBeHidden();
});
