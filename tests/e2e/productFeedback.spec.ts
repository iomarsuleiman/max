import { expect, test } from "@playwright/test";

test("Max feedback uses native controls, stays in Max, and retries the same submission", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const requests: Record<string, unknown>[] = [];
  await page.route("https://chaos.fail/api/max-feedback", async route => {
    const headers = { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "Content-Type" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    requests.push(route.request().postDataJSON());
    return route.fulfill({ status: requests.length === 1 ? 503 : 200, headers, json: requests.length === 1 ? { error: "Unavailable" } : { ok: true, receipt: "TEST1234" } });
  });
  await page.goto("/feedback");
  await expect(page.getByRole("heading", { name: "Send feedback" })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Type" })).toHaveText(/Crash/);
  await page.getByRole("combobox", { name: "Type" }).click();
  await expect(page.getByRole("option", { name: "Feature request" })).toBeVisible();
  await page.getByRole("option", { name: "Crash", exact: true }).click();
  await expect(page.locator("select:not([aria-hidden='true']), iframe, a[href*='chaos.fail/f/']")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("textbox", { name: "What happened or what would you change?" }).fill("The page could not open.");
  await page.getByRole("button", { name: "Send report" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "couldn’t send" })).toBeVisible();
  await expect(page.getByRole("textbox", { name: "What happened or what would you change?" })).toHaveValue("The page could not open.");
  await page.getByRole("button", { name: "Send report" }).click();
  await expect(page.getByRole("status")).toContainText("TEST1234");
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  expect(Object.keys(requests[0]).sort()).toEqual(["area", "kind", "message", "submissionKey", "version"]);
  await expect(page).toHaveURL(/\/feedback$/);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
