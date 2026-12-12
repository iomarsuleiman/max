import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

async function audit(page: Page, name: string) {
  // Measure contrast on the settled UI: wait for running animations (toasts, peeks) to finish.
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity), null, { timeout: 5_000 });
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze();
  const problems = results.violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.length} × ${v.help} → ${v.nodes.slice(0, 3).map((n) => n.target.join(" ") + " " + n.html.slice(0, 160)).join(" | ")}`);
  expect(problems, `${name}\n${problems.join("\n")}`).toEqual([]);
}

test.describe("accessibility (axe, WCAG 2.2 AA)", () => {
  test("public pages have no violations, in light and dark", async ({ page }) => {
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      for (const path of ["/welcome", "/privacy", "/join?from=7"]) {
        await page.goto(path);
        await page.mouse.wheel(0, 4000);
        await audit(page, `${path} (${scheme})`);
      }
    }
  });

  test("main screens have no violations", async ({ page }) => {
    await page.goto("/home");
    await expect(page.getByRole("tree", { name: "Pages" })).toBeVisible();
    await audit(page, "home");

    await page.goto("/templates");
    const videoCard = page.locator("article, section, li, div").filter({ hasText: "Video projects" }).filter({ has: page.getByRole("button", { name: "Add to my pages" }) }).last();
    await videoCard.getByRole("button", { name: "Add to my pages" }).waitFor();
    await audit(page, "templates");
    await videoCard.getByRole("button", { name: "Add to my pages" }).click();
    await page.waitForURL(/\/p\//);
    await page.getByRole("tab", { name: /All videos/ }).click();
    if (await page.getByRole("row").count() < 2) {
      await page.getByRole("button", { name: "New row" }).click();
    }
    await expect(page.getByRole("row").nth(1)).toBeVisible();
    await audit(page, "database table");

    await page.getByRole("button", { name: /^Open / }).first().click();
    await expect(page.getByRole("dialog", { name: "Side peek" })).toBeVisible();
    await audit(page, "side peek");
    await page.keyboard.press("Escape");

    await page.goto("/home");
    await page.getByRole("treeitem").filter({ hasText: "Welcome to Max" }).getByRole("link").click();
    await page.locator(".bn-editor").waitFor();
    await audit(page, "page");

    await page.keyboard.press("Control+k");
    await audit(page, "search");
    await page.keyboard.press("Escape");

    for (const s of ["account", "preferences", "connections", "shortcuts"]) {
      await page.goto(`/home?settings=${s}`);
      await page.getByRole("dialog", { name: "Settings" }).waitFor();
      await audit(page, `settings ${s}`);
    }

    await page.goto("/trash");
    await audit(page, "trash");

    await page.goto("/graph");
    await page.getByRole("img", { name: /Graph of/ }).waitFor();
    await page.getByRole("button", { name: "Graph settings" }).click();
    await page.getByRole("button", { name: "Pages as a list" }).click();
    await audit(page, "graph");
  });
});
