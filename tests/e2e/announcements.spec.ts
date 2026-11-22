import { expect, test } from "@playwright/test";

test("Max staff publish an official update; people see it in What's New and as a banner", async ({ page, browser, baseURL }) => {
  test.setTimeout(90_000);
  await page.goto("/home");
  await page.waitForURL(/\/p\//);
  await page.goto("/admin");
  await page.getByRole("radiogroup", { name: "Section" }).getByRole("radio", { name: "Communications" }).click();
  await page.getByRole("button", { name: "New announcement" }).click();
  const editor = page.getByRole("dialog", { name: "New announcement" });
  await editor.getByLabel("Title").fill("Timelines are here");
  await editor.getByLabel("Summary").fill("Plan projects as bars from start to finish.");
  await editor.getByLabel("Details (optional)").fill("What's new:\n\n- Timeline view\n- Workload view");
  await editor.getByLabel("Button label (optional)").fill("Open My work");
  await editor.getByLabel("Button link").fill("/work");
  await editor.getByRole("checkbox", { name: "Banner" }).check();
  await page.screenshot({ path: "test-results/comms-editor.png" });
  await editor.getByRole("button", { name: "Save draft" }).click();
  await page.getByRole("button", { name: "Publish" }).click();
  const publish = page.getByRole("dialog", { name: /Publish this announcement/ });
  await publish.getByRole("textbox").fill("Timelines are here");
  await publish.getByRole("button", { name: "Publish" }).click();
  await expect(page.getByRole("list", { name: "Announcements" })).toContainText("published");

  // Someone else sees it.
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx.addCookies([{ name: "max-dev-user", value: "reader", url: baseURL! }]);
  const reader = await ctx.newPage();
  await reader.goto("/home");
  await reader.waitForURL(/\/p\//);
  await expect(reader.getByRole("status").filter({ hasText: "Timelines are here" })).toBeVisible();
  await reader.screenshot({ path: "test-results/comms-banner.png" });
  await reader.getByRole("button", { name: /What's new/ }).click();
  await expect(reader.getByRole("list", { name: "Updates" })).toContainText("Official Max · New");
  await reader.screenshot({ path: "test-results/comms-whats-new.png" });
  await reader.getByRole("status").filter({ hasText: "Timelines are here" }).getByRole("button", { name: "Dismiss" }).click();
  await expect(reader.getByRole("status").filter({ hasText: "Timelines are here" })).toBeHidden();
  await ctx.close();
});
