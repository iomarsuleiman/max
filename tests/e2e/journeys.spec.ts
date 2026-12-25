import { expect, test, type Page } from "@playwright/test";

async function newPage(page: Page, title: string) {
  // Opening Max goes to your last (or first) page, so wait for that before creating another.
  await page.goto("/home");
  await page.waitForURL(/\/p\//);
  await page.locator(".bn-editor").waitFor();
  const before = new URL(page.url()).pathname;
  await page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: "New note" }).click();
  await page.waitForURL((u) => u.pathname !== before && u.pathname.startsWith("/p/"));
  const current = page.getByRole("navigation", { name: "Breadcrumb" }).locator('a[aria-current="page"]');
  await expect(current).toHaveAttribute("href", new URL(page.url()).pathname);
  await page.getByLabel("Page title").fill(title);
}

test("first visit creates a welcome page", async ({ page }) => {
  await page.context().addCookies([{ name: "max-dev-user", value: `first_visit_${Date.now()}`, url: new URL("/", test.info().project.use.baseURL).origin }]);
  await page.goto("/home");
  await expect(page.getByRole("treeitem").first()).toBeVisible();
  await expect(page.getByRole("tree", { name: "Pages" })).toContainText("Welcome to Max");
  await expect(page.locator("[data-sidebar]").getByRole("link", { name: "Home", exact: true })).toHaveCount(0);
});

test("write, autosave and find the content after a reload", async ({ page }) => {
  await newPage(page, "Journal entry");
  await expect(page.locator(".bn-editor")).toBeVisible();
  await page.getByLabel("Page title").press("Enter");
  const saved = page.waitForResponse((r) => r.url().includes("/api/local/ops") && (r.request().postData() ?? "").includes("documents.save") && r.ok());
  await page.keyboard.type("The quick brown fox");
  await saved;
  await expect(page.getByRole("status").filter({ hasText: /Unsaved|Saving|Retrying|Offline|Not saved|Changed elsewhere/ })).toHaveCount(0);
  await expect(page.getByLabel("Page title")).toHaveValue("Journal entry");
  await page.reload();
  await expect(page.locator(".bn-editor")).toContainText("The quick brown fox");
  await page.getByRole("complementary", { name: "Sidebar" }).getByRole("button", { name: /Search/ }).click();
  await page.getByPlaceholder("Search pages, databases and rows…").fill("brown fox");
  await expect(page.getByRole("option").filter({ hasText: "Journal entry" })).toBeVisible();
  await expect(page.getByRole("complementary", { name: "Page preview" })).toContainText("The quick brown fox");
});

test("the page in the address is asked for at once, not after the preferences arrive", async ({ page }) => {
  await newPage(page, "Straight to it");
  await page.getByLabel("Page title", { exact: true }).press("Enter");
  const saved = page.waitForResponse((r) => (r.request().postData() ?? "").includes("documents.save") && r.ok());
  await page.keyboard.type("Already on its way.");
  await saved;
  // Hold the preferences back: nothing can be drawn yet, but the page should already be coming.
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/api/local/ops", async (route) => {
    if ((route.request().postData() ?? "").includes('"settings.get"')) await held;
    await route.continue();
  });
  const asked = ["pages.get", "documents.get", "comments.list"].map((op) => page.waitForResponse((r) => (r.request().postData() ?? "").includes(`"${op}"`)));
  await page.reload({ waitUntil: "commit" });
  await Promise.all(asked);
  release();
  await expect(page.locator(".bn-editor")).toContainText("Already on its way.");
});

test("a title shows everywhere as it's typed, and goes back if it can't be saved", async ({ page }) => {
  const saved = page.waitForResponse((r) => (r.request().postData() ?? "").includes('"pages.update"') && (r.request().postData() ?? "").includes("Quarter plan") && r.ok());
  await newPage(page, "Quarter plan");
  await saved;
  const title = page.getByLabel("Page title", { exact: true });
  const crumb = page.getByRole("navigation", { name: "Breadcrumb" }).locator('a[aria-current="page"]');
  const row = page.getByRole("tree", { name: "Pages" }).locator('[role="treeitem"][aria-selected="true"]');
  await expect(row.getByRole("link")).toHaveAttribute("href", /quarter-plan/);

  // The server hasn't answered, and won't until we say so.
  let answer: (ok: boolean) => void = () => {};
  const answered = new Promise<boolean>((resolve) => (answer = resolve));
  await page.route("**/api/local/ops", async (route) => {
    if (!(route.request().postData() ?? "").includes('"pages.update"')) return route.continue();
    if (await answered) return route.continue();
    await route.fulfill({ status: 409, contentType: "application/json", body: JSON.stringify({ error: { code: "CONFLICT", message: "Someone else is renaming this page." } }) });
  });
  const address = await row.getByRole("link").getAttribute("href");
  await title.press("End");
  await page.keyboard.type(" for spring");
  await expect(row).toContainText("Quarter plan for spring");
  await expect(crumb).toHaveText("Quarter plan for spring");
  // The link's address waits for the save, so typing doesn't fetch a route per letter.
  expect(await row.getByRole("link").getAttribute("href")).toBe(address);

  answer(false);
  await expect(page.getByText("Someone else is renaming this page.")).toBeVisible();
  await expect(crumb).toHaveText("Quarter plan");
  await expect(row).not.toContainText("spring");
});

test("a new page is ready to type in: name it, press Enter, write", async ({ page }) => {
  await page.goto("/home");
  await page.waitForURL(/\/p\//);
  await page.locator(".bn-editor").waitFor();
  const before = new URL(page.url()).pathname;
  await page.keyboard.press("ControlOrMeta+Alt+n");
  await page.waitForURL((u) => u.pathname !== before && u.pathname.startsWith("/p/"));
  const title = page.getByLabel("Page title", { exact: true });
  await expect(title).toHaveValue("");
  await expect(title).toBeFocused();
  // No clicks from here on.
  await page.keyboard.type("Named without a click");
  await page.keyboard.press("Enter");
  await expect(page.locator(".bn-editor")).toBeFocused();
  await page.keyboard.type("And written in too.");
  await expect(title).toHaveValue("Named without a click");
  await expect(page.locator(".bn-editor")).toContainText("And written in too.");
  expect(new URL(page.url()).searchParams.has("new")).toBe(false);
  // Coming back later leaves the cursor alone.
  await expect(page.getByRole("status").filter({ hasText: /Unsaved|Saving/ })).toHaveCount(0);
  await page.reload();
  await expect(page.locator(".bn-editor")).toContainText("And written in too.");
  await expect(title).not.toBeFocused();
});

test("nest pages, move to trash and restore", async ({ page }) => {
  await page.context().addCookies([{ name: "max-dev-user", value: `trash_journey_${Date.now()}`, url: new URL("/", test.info().project.use.baseURL).origin }]);
  await newPage(page, "Parent page");
  await page.getByRole("treeitem").filter({ hasText: "Parent page" }).hover();
  await page.getByRole("treeitem").filter({ hasText: "Parent page" }).getByRole("button", { name: "Add a page inside" }).click();
  const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
  const parentLink = breadcrumb.getByRole("link", { name: "Parent page", exact: true });
  // The new URL can arrive before React replaces the previous page's editor.
  await expect(breadcrumb.locator('a[aria-current="page"]')).toHaveText("Untitled");
  await expect(parentLink).toBeVisible();
  await expect(parentLink.locator("[aria-hidden=true]")).toBeVisible();
  await expect(breadcrumb.locator('[aria-current="page"] [aria-hidden=true]')).toBeVisible();
  const title = page.getByLabel("Page title");
  await title.fill("Child page");
  await title.blur();
  await expect(breadcrumb.locator('a[aria-current="page"]')).toHaveText("Child page");

  await parentLink.click();
  await expect(breadcrumb.locator('a[aria-current="page"]')).toHaveText("Parent page");
  await page.getByRole("button", { name: "Page options" }).click();
  await page.getByRole("menuitem", { name: "Move to trash" }).click();
  await expect(page.getByText(/Moved “Parent page” and 1 subpage to trash/)).toBeVisible();
  await page.goto("/trash");
  await expect(page.getByText("Parent page")).toBeVisible();
  await page.getByRole("button", { name: "Restore Parent page" }).click();
  await expect(page.getByText(/Restored/).first()).toBeVisible();
  await page.goto("/home");
  const tree = page.getByRole("tree", { name: "Pages" });
  await expect(tree.getByRole("link", { name: "Parent page", exact: true })).toBeVisible();
  const expandParent = tree.getByRole("button", { name: "Expand Parent page" });
  if (await expandParent.isVisible()) await expandParent.click();
  await expect(tree.getByRole("link", { name: "Child page", exact: true })).toBeVisible();
});

test("databases: add rows and filter", async ({ page }) => {
  await page.goto("/templates");
  const videoCard = page.locator("article, section, li, div").filter({ hasText: "Video projects" }).filter({ has: page.getByRole("button", { name: "Add to my pages" }) }).last();
  await videoCard.getByRole("button", { name: "Add to my pages" }).click();
  await page.waitForURL(/\/p\//);
  await page.getByRole("tab", { name: /All videos/ }).click();
  await expect(page.getByRole("row")).toHaveCount(1);
  await page.getByRole("button", { name: "New row" }).click();
  await expect(page.getByRole("row")).toHaveCount(2);
  await page.getByRole("row").nth(1).getByText("Untitled").click();
  const titleInput = page.getByRole("dialog").getByRole("textbox").first();
  await titleInput.fill("Trailer");
  await titleInput.press("Enter");
  await page.getByRole("button", { name: "New row" }).click();
  await expect(page.getByRole("row")).toHaveCount(3);
  await page.getByRole("button", { name: "Search this database" }).click();
  await page.getByLabel("Search rows").fill("Trailer");
  await expect(page.getByText(/Showing 1 of 2 rows/)).toBeVisible();
});

test("preferences persist", async ({ page }) => {
  await page.goto("/home?settings=preferences");
  await page.getByRole("radio", { name: "Dark", exact: true }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.reload();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await page.getByRole("radio", { name: "Light", exact: true }).click();
});

test("MCP: tokens authenticate and tools match the UI", async ({ page, request }) => {
  await page.goto("/home?settings=connections");
  await page.getByLabel("Token name").fill("E2E");
  await page.getByRole("button", { name: "Create token" }).click();
  await page.getByRole("button", { name: "Show token", exact: true }).click();
  const secret = await page.locator("code").filter({ hasText: /^max_/ }).innerText();
  const headers = { Authorization: `Bearer ${secret}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
  const list = await request.post("/mcp", { headers, data: { jsonrpc: "2.0", id: 1, method: "tools/list" } });
  const tools = (await list.json()).result.tools.map((t: { name: string }) => t.name);
  expect(tools).toEqual(expect.arrayContaining(["pages_create", "documents_get", "databases_query", "records_update", "templates_apply", "batch"]));
  expect(tools).not.toContain("tokens_create");
  const created = await request.post("/mcp", { headers, data: { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "pages_create", arguments: { title: "From an assistant" } } } });
  expect((await created.json()).result.isError).toBeFalsy();
  await page.goto("/home");
  await expect(page.getByRole("tree", { name: "Pages" })).toContainText("From an assistant");
  const denied = await request.post("/mcp", { headers: { "Content-Type": "application/json" }, data: { jsonrpc: "2.0", id: 3, method: "tools/list" } });
  expect(denied.status()).toBe(401);
  await page.goto("/home?settings=connections");
  await expect(page.getByRole("img", { name: "Succeeded", exact: true }).first()).toBeVisible();
});
