import { covers } from "./interactions";
import { ENGINE_URL, expect, FIXTURES, test } from "./support/app";

const dropTarget = (page: import("@playwright/test").Page) =>
  page.getByRole("button", { name: /Drop a repository folder here/ });

test("opens a repository chosen in the folder picker", covers("start.open-dialog"), async ({ app, page }) => {
  await app.open(FIXTURES.showcase);
  await expect(page.getByRole("button", { name: /showcase/ })).toBeVisible();
  expect(await app.calls("open_repository")).toHaveLength(1);
});

test("cancelling the folder picker stays on the start screen", covers("start.open-dialog-cancel"), async ({ app, page }) => {
  await app.queueDialog(null);
  await dropTarget(page).click();
  await expect(dropTarget(page)).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(await app.calls("open_repository")).toHaveLength(0);
});

test("reopens a recent repository", covers("start.open-recent"), async ({ app, page }) => {
  await app.open(FIXTURES.showcase);
  await page.reload();
  const recent = page.getByRole("region", { name: "Recent" });
  await expect(recent.getByRole("button", { name: /^showcase/ })).toBeVisible();
  await recent.getByRole("button", { name: /^showcase/ }).click();
  await app.waitForMap();
});

test("removes a repository from the recent list", covers("start.remove-recent"), async ({ app, page }) => {
  await app.open(FIXTURES.showcase);
  await page.reload();
  const recent = page.getByRole("region", { name: "Recent" });
  await recent.getByRole("button", { name: /^showcase/ }).hover();
  await recent.getByRole("button", { name: "Remove showcase from recent" }).click();
  await expect(recent).toHaveCount(0);
  await page.reload();
  await expect(page.getByRole("region", { name: "Recent" })).toHaveCount(0);
});

test("explains a folder that is not a repository", covers("start.open-error"), async ({ app, page }) => {
  await app.queueDialog("/not/a/repo");
  await dropTarget(page).click();
  const alert = page.getByRole("alert");
  await expect(alert).toContainText("isn’t a Git repository");
  await expect(alert).toContainText("/not/a/repo");
  await alert.getByRole("button", { name: "Choose another folder" }).click();
  await expect(alert).toHaveCount(0);
});

test("the error message can be dismissed", covers("start.open-error"), async ({ app, page }) => {
  await app.queueDialog("/not/a/repo");
  await dropTarget(page).click();
  await page.getByRole("alert").getByRole("button", { name: "Dismiss" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
});

test("dragging a folder over the window shows a drop frame and dropping opens it", covers("start.drag-drop"), async ({ app, page }) => {
  await app.emit("tauri://drag-enter", { paths: [FIXTURES.showcase], position: { x: 10, y: 10 } });
  const frame = page.getByTestId("drop-frame");
  await expect(frame).toBeVisible();
  await expect(frame).toContainText("showcase");
  await app.emit("tauri://drag-leave", null);
  await expect(frame).toBeHidden();

  await app.emit("tauri://drag-enter", { paths: [FIXTURES.showcase], position: { x: 10, y: 10 } });
  await app.emit("tauri://drag-drop", { paths: [FIXTURES.showcase], position: { x: 10, y: 10 } });
  await expect(frame).toBeHidden();
  await app.waitForMap();
});

test("map controls are unavailable before a repository is open", covers("start.controls-disabled"), async ({ app: _app, page }) => {
  await expect(page.getByRole("radio", { name: "All history" })).toBeDisabled();
  await expect(page.getByRole("button", { name: /^Filters/ })).toBeDisabled();
  await expect(page.getByTitle("Custom date range")).toBeDisabled();
  await expect(page.getByRole("button", { name: "Toggle branch index" })).toBeDisabled();
});

test("opens another folder from the repository switcher", covers("repo.switch-open-folder"), async ({ app, page }) => {
  await app.open(FIXTURES.showcase);
  await app.queueDialog(FIXTURES.manyBranches);
  await page.getByRole("button", { name: /showcase/ }).click();
  await page.getByRole("button", { name: /Open local folder/ }).click();
  await expect(page.getByRole("button", { name: /many-branches/ })).toBeVisible();
  await app.waitForMap();
});

test("switches to a recent repository from the repository switcher", covers("repo.switch-recent"), async ({ app, page }) => {
  await app.open(FIXTURES.manyBranches);
  await app.queueDialog(FIXTURES.showcase);
  await page.getByRole("button", { name: /many-branches/ }).click();
  await page.getByRole("button", { name: /Open local folder/ }).click();
  await expect(page.getByRole("button", { name: /^showcase/ })).toBeVisible();

  await page.getByRole("button", { name: /^showcase/ }).click();
  const switcher = page.getByRole("dialog", { name: "Repositories" });
  await expect(switcher.getByRole("button", { name: /showcase/ })).toHaveAttribute("aria-current", "true");
  await switcher.getByRole("button", { name: /many-branches/ }).click();
  await expect(page.getByRole("button", { name: /^many-branches/ })).toBeVisible();
});

test("the map follows changes to the repository on disk", covers("repo.live-reload"), async ({ app, page, request }) => {
  await app.open(FIXTURES.live);
  const before = (await app.commitShas()).length;
  await request.post(`${ENGINE_URL}/fixture/live/commit`, {
    data: { file: "live.txt", message: "Commit made while GitMap is open" },
  });
  await request.post(`${ENGINE_URL}/invoke/reload`, { data: { repoId: FIXTURES.live } });
  await app.emit("repo-changed", FIXTURES.live);
  await expect.poll(async () => (await app.commitShas()).length).toBe(before + 1);
  await expect(page.getByRole("navigation", { name: "Branches" })).toBeVisible();
});
