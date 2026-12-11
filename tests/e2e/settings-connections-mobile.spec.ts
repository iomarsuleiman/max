import { expect, test } from "@playwright/test";

test("settings connections access tokens banner, form, and rows do not overflow at 420x608", async ({ page }) => {
  await page.setViewportSize({ width: 420, height: 608 });
  await page.goto("/home?settings=connections");

  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(settings).toBeVisible({ timeout: 15_000 });

  const tokenInput = settings.getByLabel("Token name");
  const createBtn = settings.getByRole("button", { name: "Create token" });
  await tokenInput.scrollIntoViewIfNeeded();
  await tokenInput.fill("Claude Desktop Mobile Verification Token");
  await createBtn.click();

  const notice = settings.getByRole("status").filter({ hasText: "Copy your new token now" });
  await expect(notice).toBeVisible({ timeout: 15_000 });

  const accessTokensSection = settings.locator("section", { has: page.getByRole("heading", { name: "Access tokens" }) });
  const card = accessTokensSection.locator(".settings-card");
  const cardBox = (await card.boundingBox())!;
  const noticeBox = (await notice.boundingBox())!;
  const inputBox = (await tokenInput.boundingBox())!;
  const createBox = (await createBtn.boundingBox())!;
  const revokeBtn = accessTokensSection.getByRole("button", { name: "Revoke" }).first();
  const revokeBox = (await revokeBtn.boundingBox())!;

  expect(cardBox.x + cardBox.width).toBeLessThanOrEqual(420);
  expect(noticeBox.x + noticeBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 1);
  expect(inputBox.x + inputBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 1);
  expect(createBox.x + createBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 1);
  expect(revokeBox.x + revokeBox.width).toBeLessThanOrEqual(cardBox.x + cardBox.width + 1);

  const hasHorizontalOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  expect(hasHorizontalOverflow).toBe(false);
});
