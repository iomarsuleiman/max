import { expect, test } from "@playwright/test";

test("Trash popup and full manager fit long titles on phones", async ({ page }) => {
  const ops = async (op: string, args: Record<string, unknown>) => (await (await page.request.post("/api/local/ops", { data: { op, kind: "mutation", args } })).json()).result;
  const title = "Very long deleted page " + "LongUnbrokenTitle".repeat(12);
  const { page: deleted } = await ops("pages.create", { title });
  await ops("pages.archive", { id: deleted._id });
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/home");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("button", { name: "More", exact: true }).filter({visible:true}).click();
  await page.getByRole("menuitem", { name: "Trash", exact: true }).click();
  const popup = page.getByRole("dialog", { name: "Trash", exact: true });
  await expect(popup).toBeVisible();
  await expect(popup.getByRole("button", { name: "Restore " + title, exact: true })).toBeVisible();
  await expect(popup.getByRole("button", { name: "Delete " + title + " permanently", exact: true })).toBeVisible();
  await popup.getByRole("button", { name: "Go to trash" }).click();
  await expect(page).toHaveURL(/\/trash$/);
  const row = page.getByRole("listitem").filter({ hasText: title });
  await expect(row).toBeVisible();
  const bounds = await row.boundingBox();
  const action = await row.getByRole("button", { name: "Delete " + title + " permanently", exact: true }).boundingBox();
  expect(bounds!.x + bounds!.width).toBeLessThanOrEqual(320);
  expect(action!.x + action!.width).toBeLessThanOrEqual(320);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await row.getByRole("button", { name: "Restore " + title, exact: true }).click();
  await expect(row).toHaveCount(0);
});
