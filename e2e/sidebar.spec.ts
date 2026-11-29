import { covers } from "./interactions";
import { expect, FIXTURES, test } from "./support/app";

const index = (page: import("@playwright/test").Page) => page.getByRole("navigation", { name: "Branches" });

test("filters the branch index and clears with Escape", covers("sidebar.filter"), async ({ app, page }) => {
  await app.open(FIXTURES.showcase);
  const field = page.getByRole("textbox", { name: "Filter branches" });
  await field.fill("feat");
  await expect(index(page).getByRole("button", { name: /^feature\/search/ })).toBeVisible();
  await expect(index(page).getByRole("button", { name: /^main/ })).toHaveCount(0);
  await expect(page.getByText(/^\d+\/\d+$/)).toHaveText("3/8");

  await field.fill("nothing-like-this");
  await expect(index(page)).toContainText("No branches match “nothing-like-this”.");

  const selected = await app.selectedSha();
  await field.press("Escape");
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  await field.press("Escape");
  await expect(field).not.toBeFocused();
  // Escape in the field never clears the map's selection.
  expect(await app.selectedSha()).toBe(selected);
});

test("selecting a branch selects its tip and flies to it", covers("sidebar.select-branch"), async ({ app, page }) => {
  await app.open(FIXTURES.showcase);
  const row = index(page).getByRole("button", { name: /^feature\/dashboard/ });
  await row.click();
  await expect(row).toHaveAttribute("aria-current", "true");
  const tip = await app.sha("Style the widgets");
  await expect.poll(() => app.selectedSha()).toBe(tip);
  await expect(app.spotlight.getByRole("heading", { name: "Style the widgets" })).toBeVisible();
  await app.settle();
  const p = await app.commitPoint(tip);
  const box = (await app.canvas.boundingBox())!;
  expect(p.x).toBeGreaterThan(box.x);
  expect(p.x).toBeLessThan(box.x + box.width);
  expect(p.y).toBeGreaterThan(box.y);
  expect(p.y).toBeLessThan(box.y + box.height);
});

test("groups branches that share a name", covers("sidebar.group"), async ({ app, page }) => {
  await app.open(FIXTURES.showcase);
  const group = index(page).getByRole("button", { name: /^fix\/typo\s*×2/ });
  await expect(group).toHaveAttribute("aria-expanded", "false");
  await group.click();
  await expect(group).toHaveAttribute("aria-expanded", "true");
  await expect(index(page).getByRole("button", { name: /^fix\/typo\s*2?$|^fix\/typo 1$/ })).toHaveCount(2);
  await group.click();
  await expect(group).toHaveAttribute("aria-expanded", "false");
});

test("pages a long branch list", covers("sidebar.show-more"), async ({ app, page }) => {
  await app.open(FIXTURES.manyBranches);
  const merged = index(page).getByRole("region", { name: /Merged/ });
  await expect(merged.getByRole("button", { name: /^topic\// })).toHaveCount(200);
  await merged.getByRole("button", { name: "Show 30 more of 30" }).click();
  await expect(merged.getByRole("button", { name: /^topic\// })).toHaveCount(230);
  await expect(merged.getByRole("button", { name: /^Show/ })).toHaveCount(0);
});
