import { covers } from "./interactions";
import { expect, FIXTURES, test } from "./support/app";

const SEARCH = "live:feature/search";

test.beforeEach(async ({ app }) => {
  await app.open(FIXTURES.showcase);
});

const inspectorOf = (page: import("@playwright/test").Page) => page.locator('aside[aria-label="Branch inspector"]');
const reviewOf = (page: import("@playwright/test").Page) => page.getByRole("dialog", { name: /feature\/search|main/ });

test("clicking a lane selects the branch; empty space clears it", covers("map.click-lane", "branch.inspector"), async ({ app, page }) => {
  const p = await app.lanePoint(SEARCH);
  await page.mouse.click(p.x, p.y);
  await expect.poll(() => app.state((s) => s.selectedBranchId)).toBe(SEARCH);
  expect(await app.selectedSha()).toBeNull();

  const inspector = inspectorOf(page);
  await expect(inspector.getByRole("heading", { name: "feature/search" })).toBeVisible();
  await expect(inspector.getByRole("group", { name: "Branch at a glance" })).toContainText("3commits");
  const rail = inspector.getByRole("list", { name: "Lineage" });
  await expect(rail).toContainText("This branch");
  await expect(rail).toContainText("Taken from");
  await expect(rail).toContainText("release/1.1");
  await expect(inspector.getByRole("region", { name: "Latest commits" })).toContainText("Return search results");
  await expect(page.getByTestId("map-announcer")).toContainText("Selected branch feature/search");
  // The map spotlights the branch and its relatives.
  await expect
    .poll(() => app.state((s) => s.branchReviews["live:feature/search"]?.highlight_branch_ids ?? []))
    .toContain(SEARCH);

  const empty = await app.emptyPoint();
  await page.mouse.click(empty.x, empty.y);
  await expect.poll(() => app.state((s) => s.selectedBranchId)).toBeNull();
  await expect(inspectorOf(page)).toHaveAttribute("aria-hidden", "true");
});

test("the inspector selects related branches and commits", covers("branch.inspector-navigate"), async ({ app, page }) => {
  const p = await app.lanePoint(SEARCH);
  await page.mouse.click(p.x, p.y);
  const inspector = inspectorOf(page);
  await inspector.getByRole("region", { name: "Latest commits" }).getByRole("button", { name: /Return search results/ }).click();
  await expect.poll(() => app.selectedSha()).toBe(await app.sha("Return search results"));

  // From the commit back up to its branch.
  await app.spotlight.getByRole("button", { name: "Select the branch feature/search" }).click();
  await expect.poll(() => app.selectedSha()).toBeNull();
  await expect.poll(() => app.state((s) => s.selectedBranchId)).toBe(SEARCH);

  // Back and forward walk through branch selections too.
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect.poll(() => app.selectedSha()).toBe(await app.sha("Return search results"));
  await page.getByRole("button", { name: "Forward", exact: true }).click();
  await expect.poll(() => app.state((s) => s.selectedBranchId)).toBe(SEARCH);
  await expect.poll(() => app.selectedSha()).toBeNull();
});

test("a commit's spotlight goes up to its branch", covers("spotlight.select-branch"), async ({ app }) => {
  await app.clickCommit(await app.sha("Add search"));
  await app.spotlight.getByRole("button", { name: "Select the branch feature/search" }).click();
  await expect.poll(() => app.state((s) => s.selectedBranchId)).toBe(SEARCH);
  await expect.poll(() => app.selectedSha()).toBeNull();
});

test("Branch Review opens from the inspector, the lane menu and R", covers("branch.review-open", "branch.review-close"), async ({ app, page }) => {
  const p = await app.lanePoint(SEARCH);
  await page.mouse.click(p.x, p.y);
  await inspectorOf(page).getByRole("button", { name: /Review branch/ }).click();
  const review = reviewOf(page);
  await expect(review).toBeVisible();
  await expect(review.getByRole("heading", { name: "feature/search" })).toBeVisible();
  await expect(review).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(review).toBeHidden();
  // Escape closed the review only; the branch stays selected.
  await expect.poll(() => app.state((s) => s.selectedBranchId)).toBe(SEARCH);

  // The inspector narrowed the map: find the lane again.
  await app.still();
  const q = await app.lanePoint(SEARCH);
  await page.mouse.click(q.x, q.y, { button: "right" });
  await page.getByRole("menu", { name: "Lane actions" }).getByRole("menuitem", { name: /Review branch/ }).click();
  await expect(review).toBeVisible();
  await review.getByRole("button", { name: "Back to map" }).click();
  await expect(review).toBeHidden();

  // R reviews the lane of the selected commit.
  await app.clickCommit(await app.sha("Write the user guide"));
  await page.keyboard.press("r");
  const main = page.getByRole("dialog", { name: "main" });
  await expect(main).toBeVisible();
  await main.getByRole("button", { name: "Show on map" }).click();
  await expect(main).toBeHidden();
  await expect.poll(() => app.state((s) => s.selectedBranchId)).toBe("trunk:main");
  await expect.poll(() => app.selectedSha()).toBeNull();
});

test("the overview tells the branch's story", covers("branch.review-overview"), async ({ app, page }) => {
  const p = await app.lanePoint(SEARCH);
  await page.mouse.click(p.x, p.y);
  await page.keyboard.press("r");
  const review = reviewOf(page);
  const story = review.getByRole("list", { name: "Branch story" });
  await expect(story).toContainText("Taken from main");
  await expect(story).toContainText("Synced with main");
  await expect(story).toContainText("Merged into main");
  await expect(story).toContainText("Reached release/1.1");
  await expect(review.getByTestId("branch-strip")).toBeVisible();
  await expect(review.getByRole("region", { name: "Connections" })).toContainText("Merged into");

  // Locate leaves the review for the map.
  await story.getByRole("button", { name: /Locate Merged into main/ }).click();
  await expect(review).toBeHidden();
  await expect.poll(() => app.selectedSha()).toBe(await app.sha("Merge branch 'feature/search'"));

  // A related branch's name opens its own review.
  await page.keyboard.press("r");
  const main = page.getByRole("dialog", { name: "main" });
  await expect(main).toBeVisible();
  await main.getByRole("region", { name: "Connections" }).getByRole("button", { name: "feature/search", exact: true }).first().click();
  await expect(reviewOf(page).getByRole("heading", { name: "feature/search" })).toBeVisible();
});

test("the commits tab filters commits and shows one with its diffs", covers("branch.review-commits"), async ({ app, page }) => {
  const p = await app.lanePoint(SEARCH);
  await page.mouse.click(p.x, p.y);
  await page.keyboard.press("r");
  const review = reviewOf(page);
  await review.getByRole("tab", { name: /Commits/ }).click();
  const list = review.getByRole("list", { name: "Commits" });
  await expect(list.getByRole("button")).toHaveCount(3);
  await review.getByRole("searchbox", { name: "Filter commits" }).fill("add search");
  await expect(list.getByRole("button")).toHaveCount(1);
  await list.getByRole("button", { name: /Add search/ }).click();
  const detail = review.getByRole("article");
  await expect(detail.getByRole("heading", { name: "Add search" })).toBeVisible();
  const file = detail.getByRole("button", { name: /search\.ts/ });
  await file.click();
  await expect(file).toHaveAttribute("aria-expanded", "true");
  await expect(detail.locator('[data-kind="Addition"]').first()).toBeVisible();
  // Escape in the filter clears it before it closes anything.
  await review.getByRole("searchbox", { name: "Filter commits" }).press("Escape");
  await expect(list.getByRole("button")).toHaveCount(3);
  await expect(review).toBeVisible();
});

test("the changes tab compares the branch with its merge base", covers("branch.review-changes"), async ({ app, page }) => {
  const p = await app.lanePoint(SEARCH);
  await page.mouse.click(p.x, p.y);
  await page.keyboard.press("r");
  const review = reviewOf(page);
  // Arrow keys move between tabs.
  await review.getByRole("tab", { name: "Overview" }).focus();
  await page.keyboard.press("End");
  await expect(review.getByRole("tab", { name: "Changes" })).toHaveAttribute("aria-selected", "true");
  await expect(review.getByTestId("compare-base")).toContainText("merge base with main");
  const files = review.getByRole("region", { name: "Branch changes" });
  const file = files.getByRole("button", { name: /search\.ts/ });
  await file.click();
  await expect(files.locator('[data-kind="Addition"]').first()).toBeVisible();
  // Work synced in from main is not the branch's own change.
  await expect(files.getByRole("button")).toHaveCount(1);
});

test("a trunk's changes point to its commits", covers("branch.review-changes"), async ({ app, page }) => {
  const p = await app.lanePoint("trunk:main");
  await page.mouse.click(p.x, p.y);
  await page.keyboard.press("r");
  const review = page.getByRole("dialog", { name: "main" });
  await review.getByRole("tab", { name: "Changes" }).click();
  await expect(review).toContainText("starts the history");
  await review.getByRole("button", { name: "Review its commits" }).click();
  await expect(review.getByRole("tab", { name: /Commits/ })).toHaveAttribute("aria-selected", "true");
});
