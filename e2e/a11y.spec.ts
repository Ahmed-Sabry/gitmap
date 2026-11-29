import AxeBuilder from "@axe-core/playwright";
import type { Page } from "@playwright/test";
import { expect, FIXTURES, test } from "./support/app";

/**
 * axe-core over every screen and overlay, in both themes. WCAG 2.1 A/AA rules; a dimmed
 * backdrop behind a modal is excluded because it is deliberately low contrast.
 */
async function audit(page: Page, label: string) {
  // Measure settled colours, not a colour transition caught halfway.
  await page.addStyleTag({ content: "*, *::before, *::after { transition: none !important; }" });
  const results = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  const problems = results.violations.flatMap((v) =>
    v.nodes.map((n) => `${label}: ${v.id} (${v.impact}) ${n.target.join(" ")} — ${n.failureSummary?.split("\n")[1]?.trim() ?? v.help}`),
  );
  expect(problems, problems.join("\n")).toEqual([]);
}

for (const theme of ["dark", "light"] as const) {
  test.describe(`${theme} theme`, () => {
    test.use({ colorScheme: theme });

    // With no saved theme GitMap follows the system appearance.
    test.beforeEach(async ({ app, page }) => {
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
      void app;
    });

    test("start screen", async ({ app, page }) => {
      await audit(page, "start");
      await app.open(FIXTURES.showcase);
      await page.reload();
      await expect(page.getByRole("region", { name: "Recent" })).toBeVisible();
      await audit(page, "start with recents");
      await app.queueDialog("/not/a/repo");
      await page.getByRole("button", { name: /Drop a repository folder here/ }).click();
      await expect(page.getByRole("alert")).toBeVisible();
      await audit(page, "open error");
    });

    test("branch inspector and review", async ({ app, page }) => {
      await app.open(FIXTURES.showcase);
      const p = await app.lanePoint("live:feature/search");
      await page.mouse.click(p.x, p.y);
      await expect(page.locator('aside[aria-label="Branch inspector"]')).toContainText("Latest commits");
      await audit(page, "branch inspector");
      await page.keyboard.press("r");
      const review = page.getByRole("dialog", { name: "feature/search" });
      await expect(review.getByRole("list", { name: "Branch story" })).toBeVisible();
      await audit(page, "review overview");
      await review.getByRole("tab", { name: /Commits/ }).click();
      await review.getByRole("article").getByRole("button", { name: /search\.ts/ }).click();
      await audit(page, "review commits");
      await review.getByRole("tab", { name: "Changes" }).click();
      await expect(review.getByTestId("compare-base")).toBeVisible();
      await audit(page, "review changes");
    });

    test("map, index and spotlight", async ({ app, page }) => {
      await app.open(FIXTURES.showcase);
      await app.clickCommit(await app.sha("Validate the user name"));
      await app.spotlight.getByRole("button", { name: /login\.ts/ }).click();
      await expect(app.spotlight).toContainText("return user.length > 0;");
      await audit(page, "opened");
    });

    test("overlays", async ({ app, page }) => {
      await app.open(FIXTURES.showcase);
      await app.shortcut("k");
      await page.keyboard.type("search");
      await expect(page.getByRole("option").first()).toBeVisible();
      await audit(page, "search");
      await page.keyboard.press("Escape");

      await page.getByRole("button", { name: /^Filters/ }).click();
      await audit(page, "filters");
      await page.keyboard.press("Escape");

      await page.getByTitle("Custom date range").click();
      await audit(page, "date range");
      await page.keyboard.press("Escape");

      await page.getByRole("button", { name: /Legend/ }).click();
      await audit(page, "legend");
      await page.keyboard.press("Escape");

      await page.getByRole("button", { name: "Trunk branch patterns" }).click();
      await audit(page, "trunk patterns");
      await page.keyboard.press("Escape");

      await page.keyboard.press("?");
      await audit(page, "shortcuts");
      await page.keyboard.press("Escape");

      const sha = await app.sha("Add search");
      const p = await app.commitPoint(sha);
      await page.mouse.move(p.x, p.y);
      await expect(page.getByRole("tooltip")).toBeVisible();
      await audit(page, "hover card");
      await page.mouse.click(p.x, p.y, { button: "right" });
      await expect(page.getByRole("menu", { name: "Commit actions" })).toBeVisible();
      await audit(page, "context menu");
      await page.keyboard.press("Escape");

      await app.clickCommit(sha);
      await app.spotlight.getByRole("button", { name: "Copy…" }).click();
      await audit(page, "copy menu");
    });
  });
}
