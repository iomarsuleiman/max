import { expect, test } from "@playwright/test";

test("workspace preview route returns 404 in local mode", async ({ page }) => {
  const response = await page.goto("/w/tenant01");
  expect(response?.status()).toBe(404);
});
