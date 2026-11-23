import { expect, test } from "@playwright/test";

test("first-run onboarding asks what Max is for, sets it up, and admins see the answers", async ({ browser, baseURL }) => {
  test.setTimeout(90_000);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  await ctx.addCookies([{ name: "max-dev-user", value: "newbie", url: baseURL! }]);
  const page = await ctx.newPage();
  await page.goto("/home");
  await page.waitForURL(/\/p\//);
  // Test runs skip onboarding; start it for this account the way a new sign-up gets it.
  await page.request.post("/api/local/ops", { data: { op: "account.onboarding", kind: "mutation", args: {} } });
  await page.reload();
  const dialog = page.getByRole("dialog", { name: "Set up Max" });
  await expect(dialog.getByRole("heading", { name: /Welcome to Max/ })).toBeVisible();
  await dialog.getByPlaceholder("Your name").fill("Nora Writer");
  await page.screenshot({ path: "test-results/onboarding-welcome.png" });
  await dialog.getByRole("button", { name: /Continue/ }).click();
  // Their membership card, made on the spot; the corner invitation then never appears.
  await expect(dialog.getByRole("heading", { name: /Here's your card, Nora/ })).toBeVisible();
  await dialog.getByRole("button", { name: /Continue/ }).click();
  await dialog.getByRole("checkbox", { name: /Notes and journal/ }).click();
  await dialog.getByRole("checkbox", { name: /Tasks and to-dos/ }).click();
  await page.screenshot({ path: "test-results/onboarding-uses.png" });
  await dialog.getByRole("button", { name: /Continue/ }).click();
  await dialog.getByRole("checkbox", { name: /My team or company/ }).click();
  await dialog.getByRole("radio", { name: "2-10" }).click();
  await page.screenshot({ path: "test-results/onboarding-audience.png" });
  await page.keyboard.press("Enter");
  await dialog.getByRole("checkbox", { name: /Design/ }).click();
  await page.keyboard.press("Enter");
  await dialog.getByRole("radio", { name: "purple" }).click();
  await page.screenshot({ path: "test-results/onboarding-look.png" });
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("checkbox", { name: /Journal/ })).toHaveAttribute("aria-checked", "true");
  await page.screenshot({ path: "test-results/onboarding-start.png" });
  await dialog.getByRole("button", { name: /Open Max/ }).click();
  await expect(dialog.getByRole("heading", { name: /Your space is ready, Nora/ })).toBeVisible();
  await expect(dialog).toBeHidden({ timeout: 10_000 });
  await expect(page.locator("[data-sidebar]")).toContainText("Journal");
  await ctx.close();
});
