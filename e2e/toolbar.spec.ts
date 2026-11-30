import { covers } from "./interactions";
import { expect, FIXTURES, test } from "./support/app";

test.beforeEach(async ({ app }) => {
  await app.open(FIXTURES.showcase);
});

test("the branch index collapses and expands with its button", covers("toolbar.sidebar-toggle"), async ({ app, page }) => {
  const toggle = page.getByRole("button", { name: "Toggle branch index" });
  const index = page.locator('aside[aria-label="Branch index"]');
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  const widthBefore = await app.stableMapWidth();

  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(index).toHaveAttribute("aria-hidden", "true");
  expect(await app.stableMapWidth()).toBe(widthBefore + 240);

  await toggle.click();
  await expect(index).not.toHaveAttribute("aria-hidden", "true");
});

test("Ctrl/⌘+B toggles the branch index", covers("keys.sidebar"), async ({ app, page }) => {
  const index = page.locator('aside[aria-label="Branch index"]');
  await app.shortcut("b");
  await expect(index).toHaveAttribute("aria-hidden", "true");
  await app.shortcut("b");
  await expect(index).not.toHaveAttribute("aria-hidden", "true");
});

test("follows the system appearance until a theme is chosen", covers("toolbar.theme"), async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
});

test("switches between dark and light themes", covers("toolbar.theme"), async ({ app, page }) => {
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-theme", "dark");
  const darkFrame = (await app.probe()).frames;
  await page.getByRole("button", { name: "Switch to light theme" }).click();
  await expect(html).toHaveAttribute("data-theme", "light");
  // The canvas repaints in the new palette.
  await expect.poll(async () => (await app.probe()).frames).toBeGreaterThan(darkFrame);
  await page.getByRole("button", { name: "Switch to dark theme" }).click();
  await expect(html).toHaveAttribute("data-theme", "dark");
});

test("preset time windows reload the map", covers("toolbar.time-window"), async ({ app, page }) => {
  const all = (await app.commitShas()).length;
  await page.getByRole("radio", { name: "Last 30 days" }).click();
  await expect(page.getByRole("radio", { name: "Last 30 days" })).toHaveAttribute("aria-checked", "true");
  // The abandoned experiment and the oldest trunk commits fall outside the last 30 days.
  await expect.poll(async () => (await app.commitShas()).length).toBeLessThan(all);
  expect(await app.laneIds()).not.toContain("live:experiment/old-idea");

  await page.getByRole("radio", { name: "All history" }).click();
  await expect.poll(async () => (await app.commitShas()).length).toBe(all);
});

test("time window radios move with the arrow keys", covers("toolbar.time-window"), async ({ page }) => {
  await page.getByRole("radio", { name: "All history" }).focus();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByRole("radio", { name: "Last year" })).toHaveAttribute("aria-checked", "true");
  await expect(page.getByRole("radio", { name: "Last year" })).toBeFocused();
});

test("applies, cancels and validates a custom date range", covers("toolbar.date-range"), async ({ app, page }) => {
  const all = (await app.commitShas()).length;
  const trigger = page.getByTitle("Custom date range");
  const panel = page.getByRole("dialog", { name: "Custom date range" });

  await trigger.click();
  await panel.getByLabel("From").fill("2024-03-20");
  await panel.getByLabel("To").fill("2024-03-01");
  await expect(panel.getByRole("alert")).toHaveText("The start date is after the end date.");
  await expect(panel.getByRole("button", { name: "Apply" })).toBeDisabled();

  await panel.getByRole("button", { name: "Cancel" }).click();
  await expect(panel).toBeHidden();
  expect((await app.commitShas()).length).toBe(all);

  await trigger.click();
  await panel.getByLabel("From").fill("2024-03-01");
  await panel.getByLabel("To").fill("2024-03-31");
  await panel.getByRole("button", { name: "Apply" }).click();
  await expect(panel).toBeHidden();
  await expect(trigger).not.toHaveText("Range");
  await expect.poll(async () => (await app.commitShas()).length).toBeLessThan(all);
  // No preset is checked while a custom range is active.
  await expect(page.getByRole("radio", { checked: true })).toHaveCount(0);
});

test("declutter filters toggle and reset", covers("toolbar.filters"), async ({ app, page }) => {
  const lanes = await app.laneIds();
  expect(lanes).toContain("live:experiment/old-idea");

  await page.getByRole("button", { name: /^Filters/ }).click();
  const panel = page.getByRole("dialog", { name: "Declutter filters" });
  await panel.getByRole("switch", { name: /Hide stale branches/ }).click();
  await expect(panel.getByRole("switch", { name: /Hide stale branches/ })).toHaveAttribute("aria-checked", "true");
  await expect.poll(async () => app.laneIds()).not.toContain("live:experiment/old-idea");
  await expect(page.getByRole("button", { name: "Filters, 1 active" })).toBeVisible();

  await panel.getByRole("switch", { name: /Hide sync merges/ }).click();
  await panel.getByRole("switch", { name: /Group linear runs/ }).click();
  await expect(page.getByRole("button", { name: "Filters, 3 active" })).toBeVisible();

  await panel.getByRole("button", { name: "Reset" }).click();
  await expect(page.getByRole("button", { name: "Filters" })).toBeVisible();
  await expect.poll(async () => (await app.laneIds()).length).toBe(lanes.length);
});

test("edits trunk patterns and rebuilds the map", covers("trunk.edit"), async ({ app, page }) => {
  expect(await app.laneIds()).toContain("trunk:release/1.1");
  await page.getByRole("button", { name: "Trunk branch patterns" }).click();
  const dialog = page.getByRole("dialog", { name: "Trunk branch patterns" });
  const field = dialog.getByRole("textbox", { name: "Trunk branch patterns" });
  await expect(field).toHaveValue("main, master, develop, trunk, release/*, *.x");
  await field.fill("main");
  await expect(dialog.getByRole("list", { name: "Parsed patterns" }).getByRole("listitem")).toHaveCount(1);
  await dialog.getByRole("button", { name: "Reconstruct graph" }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => app.laneIds()).not.toContain("trunk:release/1.1");

  // Saved per repository: reopening keeps the patterns.
  await page.reload();
  await page.getByRole("region", { name: "Recent" }).getByRole("button", { name: /^showcase/ }).click();
  await app.waitForMap();
  expect(await app.laneIds()).not.toContain("trunk:release/1.1");
});

test("the trunk patterns dialog closes without changes", covers("trunk.dismiss"), async ({ app, page }) => {
  const opener = page.getByRole("button", { name: "Trunk branch patterns" });
  const dialog = page.getByRole("dialog", { name: "Trunk branch patterns" });
  const selected = await app.selectedSha();

  for (const close of [
    () => dialog.getByRole("button", { name: "Cancel" }).click(),
    () => dialog.getByRole("button", { name: "Close" }).click(),
    () => page.keyboard.press("Escape"),
    () => page.mouse.click(5, 790),
  ]) {
    await opener.click();
    await dialog.getByRole("textbox").fill("nothing");
    await close();
    await expect(dialog).toBeHidden();
  }
  expect(await app.calls("set_trunk_patterns")).toHaveLength(0);
  // Escape closed the dialog only; the selected commit stayed selected.
  expect(await app.selectedSha()).toBe(selected);
});
