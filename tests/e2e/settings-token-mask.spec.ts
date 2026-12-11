import { expect, test } from "@playwright/test";

test("settings connections: newly created access token is masked by default with show/hide toggle and working copy", async ({ page }) => {
  await page.addInitScript(() => {
    let copied = "";
    Object.defineProperty(window, "__lastCopiedText", {
      get: () => copied,
      configurable: true,
    });
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text: string) => {
          copied = text;
        },
      },
      configurable: true,
    });
  });

  await page.goto("/home?settings=connections");
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(settings).toBeVisible({ timeout: 15_000 });

  await settings.getByLabel("Token name").fill("Mask test token");
  await settings.getByRole("button", { name: "Create token" }).click();

  const notice = settings.getByRole("status").filter({ hasText: "Copy your new token now" });
  await expect(notice).toBeVisible({ timeout: 15_000 });

  const tokenCode = notice.locator("code").last();
  await expect(tokenCode).toHaveText("•".repeat(24));
  await expect(tokenCode).not.toHaveAttribute("title", /max_/);

  // One-click Copy copies the real token even while masked.
  await notice.getByRole("button", { name: "Copy token" }).click();
  const copiedWhileMasked = await page.evaluate(() => (window as unknown as { __lastCopiedText: string }).__lastCopiedText);
  expect(copiedWhileMasked).toMatch(/^max_/);

  // Eye toggle reveals and hides the plaintext token.
  const showBtn = notice.getByRole("button", { name: "Show token" });
  await expect(showBtn).toHaveAttribute("aria-pressed", "false");
  await showBtn.click();

  const hideBtn = notice.getByRole("button", { name: "Hide token" });
  await expect(hideBtn).toHaveAttribute("aria-pressed", "true");
  await expect(tokenCode).toHaveText(copiedWhileMasked);
  await expect(tokenCode).toHaveAttribute("title", copiedWhileMasked);

  await hideBtn.click();
  await expect(tokenCode).toHaveText("•".repeat(24));
  await expect(tokenCode).not.toHaveAttribute("title", /max_/);
});
