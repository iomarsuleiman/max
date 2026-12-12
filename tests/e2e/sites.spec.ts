import { expect, test } from "@playwright/test";

test("publish a page as a website and browse it as a visitor", async ({ page, browser }) => {
  const ops = async (op: string, kind: "query" | "mutation", args: Record<string, unknown>) => (await (await page.request.post("/api/local/ops", { data: { op, kind, args } })).json()).result;
  const home = (await ops("pages.create", "mutation", { title: "Field guide", icon: "🧭" })).page as { _id: string };
  const birds = (await ops("pages.create", "mutation", { title: "Birds", parentId: home._id, markdown: "Robins sing at dawn." })).page as { _id: string };
  await ops("pages.create", "mutation", { title: "Trees", parentId: home._id, markdown: "Oaks live for centuries." });
  const longTitle = "03 — Prioritized Delivery & Acceptance Checklist " + "UnbrokenTitle".repeat(12);
  await ops("pages.create", "mutation", { title: longTitle, parentId: home._id, icon: "✅" });
  await ops("pages.create", "mutation", { title: "Private plans" });

  await page.goto(`/p/${home._id}`);
  // Publishing lives in Share → Publish, like Notion.
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await page.getByRole("tab", { name: "Publish" }).click();
  const dialog = page.getByRole("form", { name: "Site settings" });
  await dialog.getByRole("textbox", { name: "Address" }).fill("field-guide");
  await dialog.getByRole("button", { name: "Publish", exact: true }).click();
  await expect(page.getByText("Your site is live")).toBeVisible();

  // A visitor without an account: navigation, content, search, previous/next.
  const visitor = await browser.newContext();
  const v = await visitor.newPage();
  await v.goto("/site/field-guide");
  const nav = v.getByRole("navigation", { name: "Field guide pages" });
  await expect(nav.getByRole("link", { name: "Birds" })).toBeVisible();
  await expect(nav.getByText("Private plans")).toHaveCount(0);
  await nav.getByRole("link", { name: "Birds" }).click();
  await expect(v).toHaveURL(new RegExp(`/site/field-guide/birds-${birds._id}`));
  await expect(v.locator(".bn-editor")).toContainText("Robins sing at dawn.");
  await expect(v.locator(".bn-editor")).toHaveAttribute("contenteditable", "false");
  await v.getByRole("link", { name: /Next/ }).click();
  await expect(v.locator(".bn-editor")).toContainText("Oaks live for centuries.");
  await v.getByRole("button", { name: "Search this site" }).click();
  await v.getByRole("dialog", { name: "Search this site" }).getByLabel("Search this site").fill("robins");
  await v.getByRole("dialog", { name: "Search this site" }).getByRole("button", { name: /Birds/ }).click();
  await expect(v.locator(".bn-editor")).toContainText("Robins sing at dawn.");
  // The usual address is under the owner's username: max.wareed.io/<username>/<site>.
  const username = (await ops("account.username", "query", {})).username as string;
  await v.goto(`/${username}/field-guide`);
  await expect(v.getByRole("navigation", { name: /pages/ })).toContainText("Birds");
  await v.getByRole("navigation", { name: /pages/ }).getByRole("link", { name: "Birds" }).click();
  await expect(v).toHaveURL(new RegExp(`/${username}/field-guide/birds-${birds._id}`));
  // Another username doesn't lead to it.
  expect((await v.goto(`/someone-else/field-guide`))!.status()).toBe(404);

  // Narrow mobile headers reserve space for the icon-only duplicate action.
  await v.setViewportSize({ width: 320, height: 700 });
  await v.goto("/site/field-guide");
  const duplicate = v.getByRole("button", { name: "Duplicate page", exact: true });
  await expect(duplicate).toBeVisible();
  await expect(duplicate.locator("span")).toBeHidden();
  const header = v.locator(".site-header-inner");
  expect(await header.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  const cards = v.getByRole("navigation", { name: "Pages inside", exact: true });
  const longCard = cards.getByRole("link", { name: longTitle, exact: true });
  await expect(longCard).toBeVisible();
  for (const width of [320, 390, 768, 1280]) {
    await v.setViewportSize({ width, height: 800 });
    expect(await cards.evaluate(el => {
      const container = el.getBoundingClientRect();
      return Array.from(el.querySelectorAll("a")).every(link => {
        const card = link.getBoundingClientRect();
        const arrow = link.lastElementChild!.getBoundingClientRect();
        return card.left >= container.left - 1 && card.right <= container.right + 1 && arrow.right <= card.right && arrow.width >= 15;
      });
    })).toBe(true);
    expect(await v.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
  await expect(duplicate.locator("span")).toBeVisible();
  await v.setViewportSize({ width: 320, height: 700 });
  await longCard.click();
  await expect(v.getByRole("heading", { name: longTitle, exact: true })).toBeVisible();
  expect(await v.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);

  // Unknown sites say so.
  await v.goto("/site/nope-not-here");
  await expect(v.getByText("This site isn't published")).toBeVisible();
  await visitor.close();
});
