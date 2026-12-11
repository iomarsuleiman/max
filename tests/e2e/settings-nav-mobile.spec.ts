import { expect, test } from "@playwright/test";

test("settings mobile tab bar does not overlap or clip behind the close button at 420x608", async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 608 });
  await page.goto("/home?settings=connections");

  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(settings).toBeVisible({ timeout: 15_000 });

  const nav = settings.getByRole("navigation", { name: "Settings sections" });
  const closeBtn = settings.getByRole("button", { name: "Close settings" }).first();
  await expect(nav).toBeVisible();
  await expect(closeBtn).toBeVisible();

  const navBox = (await nav.boundingBox())!;
  const closeBox = (await closeBtn.boundingBox())!;

  expect(navBox.x + navBox.width).toBeLessThanOrEqual(closeBox.x + 1);
  expect(closeBox.x + closeBox.width).toBeLessThanOrEqual(420);
});
