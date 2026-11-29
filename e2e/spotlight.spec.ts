import { covers } from "./interactions";
import { expect, FIXTURES, test } from "./support/app";

test.beforeEach(async ({ app }) => {
  await app.open(FIXTURES.showcase);
});

test("the close button closes the spotlight and clears the selection", covers("spotlight.close"), async ({ app }) => {
  await app.clickCommit(await app.sha("Add search"));
  await app.spotlight.getByRole("button", { name: "Close lineage spotlight" }).click();
  await expect(app.spotlight).toHaveAttribute("aria-hidden", "true");
  await expect.poll(() => app.selectedSha()).toBeNull();
});

test("Locate jumps to where the commit reached another lane", covers("spotlight.locate"), async ({ app }) => {
  const start = await app.sha("Merge pull request #12 from acme/feature/login");
  await app.clickCommit(start);
  const rail = app.spotlight.getByRole("list", { name: "Lineage" });
  await expect(rail).toContainText("release/1.1");
  await rail.getByRole("button", { name: "Locate merge into release/1.1 on the map" }).click();
  // The commit that carried it into release/1.1 is selected and on screen.
  await expect.poll(() => app.selectedSha()).not.toBe(start);
  await app.still();
  const sha = (await app.selectedSha())!;
  expect(await app.onMap(await app.commitPoint(sha))).toBe(true);
});

test("Locate the fork point a lane was taken from", covers("spotlight.locate"), async ({ app }) => {
  await app.clickCommit(await app.sha("Add search"));
  const rail = app.spotlight.getByRole("list", { name: "Lineage" });
  await rail.getByRole("button", { name: "Locate fork point on the map" }).click();
  await expect.poll(() => app.state((s) => s.selectedBranchId)).toBe("trunk:main");
});

test("changed files expand to their diff and collapse again", covers("spotlight.diff"), async ({ app }) => {
  await app.clickCommit(await app.sha("Validate the user name"));
  const files = app.spotlight.getByRole("region", { name: "Changed files" });
  const file = files.getByRole("button", { name: /login\.ts/ });
  await expect(file).toHaveAttribute("aria-expanded", "false");
  await file.click();
  await expect(file).toHaveAttribute("aria-expanded", "true");
  await expect(files).toContainText("return user.length > 0;");
  expect(await app.calls("get_file_diff")).toHaveLength(1);

  await file.click();
  await expect(file).toHaveAttribute("aria-expanded", "false");
  await expect(files).not.toContainText("return user.length > 0;");
  // Reopening uses the diff already loaded.
  await file.click();
  await expect(files).toContainText("return user.length > 0;");
  expect(await app.calls("get_file_diff")).toHaveLength(1);
});

test("the commit message keeps bullets and code", covers("spotlight.diff"), async ({ app }) => {
  await app.clickCommit(await app.sha("Validate the user name"));
  const message = app.spotlight.getByRole("region", { name: "Commit message" });
  await expect(message).toContainText("The form used to accept an empty name.");
  await expect(message).toContainText("trim whitespace first");
  await expect(message).toContainText("if (!user) return false;");
});

test("a trunk commit that later reached other lanes says so", covers("spotlight.locate"), async ({ app }) => {
  await app.clickCommit(await app.sha("Merge pull request #12 from acme/feature/login"));
  const rail = app.spotlight.getByRole("list", { name: "Lineage" });
  await expect(rail).toContainText("Stays on the trunk; later carried into the lanes below");
  await expect(rail).not.toContainText(/Merged into\s*Merged/);
});
