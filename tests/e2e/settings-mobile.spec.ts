import { expect, test } from "@playwright/test";

test("settings grain covers the stationary header when tabs scroll", async ({ page }) => {
  await page.setViewportSize({ width: 342, height: 608 });
  await page.goto("/home?settings=account");
  const nav = page.getByRole("navigation", { name: "Settings sections" });
  await expect(nav).toBeVisible({ timeout: 15_000 });
  await nav.evaluate((el) => { el.scrollLeft = el.scrollWidth; });
  await expect.poll(() => nav.evaluate((el) => el.scrollLeft)).toBeGreaterThan(0);

  const header = nav.locator("..");
  await expect(header).toHaveCSS("width", "342px");
  await expect(header).toHaveCSS("background-image", /grain/, { pseudo: "before" });
  await expect(nav).toHaveCSS("background-image", "none");
});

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
