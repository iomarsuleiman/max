import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

async function axe(page: Page) {
  const results = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze();
  expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
}

test("the landing's sample form records an answer as a row and in the chart", async ({ page }) => {
  await page.goto("/welcome");
  const section = page.locator('section[aria-labelledby="questions-title"]');
  await expect(section.getByRole("heading", { name: "Good questions. Better answers." })).toBeVisible();
  const rows = section.locator("tbody tr");
  await expect(rows).toHaveCount(3);
  const submit = section.getByRole("button", { name: "Submit" });
  await expect(submit).toBeDisabled();
  const form = section.getByRole("form", { name: /sample form/ });
  await form.getByText("Neither", { exact: true }).click();
  await form.getByText("Morning", { exact: true }).click();
  await submit.click();
  await expect(rows).toHaveCount(4);
  await expect(rows.last()).toContainText("Neither");
  await expect(section.getByRole("img", { name: /Neither 1/ })).toBeVisible();

  // Focus layout: one question at a time, with a list to jump between them.
  await section.getByRole("radio", { name: "Focus" }).click();
  await section.getByRole("button", { name: /1 of 2/ }).click();
  await section.getByRole("list", { name: "Questions" }).getByRole("button", { name: /Best time to meet/ }).click();
  await expect(form.getByRole("group", { name: "Best time to meet?" })).toBeVisible();
  await expect(form.getByRole("group", { name: "Coffee or tea?" })).toHaveCount(0);
  await axe(page);
});

test("the landing has a descriptive title and links to every public section, including pricing", async ({ page }) => {
  await page.goto("/welcome");
  await expect(page).toHaveTitle("Max: The open-source workspace your AI can use");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Think together.");
  await expect(page.getByRole("contentinfo").getByRole("link", { name: "Source code (MIT)" })).toHaveAttribute("href", "https://github.com/iomarsuleiman/max");
  await expect(page.getByRole("contentinfo").getByRole("link", { name: "Guides" })).toHaveAttribute("href", "/docs");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await axe(page);
  await page.getByRole("contentinfo").getByRole("link", { name: "Pricing" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Max is free.");
  await axe(page);
});

test("public pages have a share image that crawlers may fetch", async ({ page, request }) => {
  for (const path of ["/pricing", "/integrations", "/product/forms", "/docs/getting-started"]) {
    await page.goto(path);
    const image = new URL((await page.locator('meta[property="og:image"]').getAttribute("content"))!);
    expect(image.pathname + image.search).toBe(`/api/og?page=${encodeURIComponent(path)}`);
    await expect(page.locator('meta[name="twitter:image"]')).toHaveAttribute("content", image.href);
    const png = await request.get(image.pathname + image.search);
    expect(png.headers()["content-type"]).toBe("image/png");
  }
  // A name nobody has yet may be claimed later, so its stand-in image must not be cached.
  expect((await request.get("/api/og?u=nobody-here-123")).headers()["cache-control"]).toBe("no-store");
  expect((await request.get("/api/og?page=%2Fpricing")).headers()["cache-control"]).toBe("public, max-age=86400");
  expect(await (await request.get("/robots.txt")).text()).toContain("Allow: /api/og");
});

test("the public header keeps its links on one line, with the Sign in link shown in cloud mode", async ({ page }) => {
  await page.goto("/pricing");
  const nav = page.getByRole("navigation", { name: "Site" });
  await expect(nav).toBeVisible();
  // Local mode has no accounts, so add the link the way SiteHeader renders it.
  await nav.evaluate((el) => {
    const link = document.createElement("a");
    link.href = "/sign-in";
    link.textContent = "Sign in";
    link.className = "rounded-full px-3 py-1.5 font-medium max-sm:hidden";
    el.lastElementChild!.before(link);
  });
  for (const width of [360, 640, 690, 768, 1024]) {
    await page.setViewportSize({ width, height: 600 });
    const fit = await nav.evaluate((el) => ({
      tallest: Math.max(...[...el.querySelectorAll("a")].map((a) => a.getBoundingClientRect().height)),
      overlapsLogo: el.getBoundingClientRect().left < el.previousElementSibling!.getBoundingClientRect().right,
      scrolls: document.documentElement.scrollWidth > innerWidth,
    }));
    expect(fit.tallest, `${width}px`).toBeLessThan(44);
    expect(fit, `${width}px`).toMatchObject({ overlapsLogo: false, scrolls: false });
  }
});

for (const slug of ["forms", "quizzes", "exams", "analytics"]) {
  test(`the ${slug} product page renders, links onward and passes axe`, async ({ page }) => {
    await page.goto(`/product/${slug}`);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", new RegExp(`/product/${slug}$`));
    const ld = JSON.parse((await page.locator('script[type="application/ld+json"]').first().textContent()) ?? "{}");
    expect(ld["@graph"][0]["@type"]).toBe("WebPage");
    await expect(page.getByRole("navigation", { name: "More of Max" }).getByRole("link")).toHaveCount(2);
    await axe(page);
  });
}

test("unknown product pages are not found and the sitemap lists the real ones", async ({ page, request }) => {
  expect((await page.goto("/product/nope"))?.status()).toBe(404);
  const xml = await (await request.get("/sitemap.xml")).text();
  for (const slug of ["forms", "quizzes", "exams", "analytics"]) expect(xml).toContain(`/product/${slug}</loc>`);
});
