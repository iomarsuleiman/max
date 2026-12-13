import { expect, test } from "@playwright/test";

const settingsOf = async (request: import("@playwright/test").APIRequestContext) => (await (await request.post("/api/local/ops", { data: { op: "settings.get", args: {} } })).json()).result.settings;

test("settings: search, accent color, date and time, and the space editor", async ({ page }) => {
  await page.goto("/home?settings=account");
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  const nav = settings.getByRole("navigation", { name: "Settings sections" });

  // Search matches what's inside sections, not only their names.
  await settings.getByLabel("Search settings").fill("export");
  await expect(nav.getByRole("button", { name: "Data & export" })).toBeVisible();
  await expect(nav.getByRole("button", { name: "Editor" })).toHaveCount(0);
  await settings.getByLabel("Search settings").fill("dark");
  await nav.getByRole("button", { name: "Preferences" }).click();
  await settings.getByLabel("Search settings").fill("");

  // Accent color recolors the app.
  await settings.getByRole("radiogroup", { name: "Accent color" }).getByRole("radio", { name: "Green" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-accent", "green");
  await expect.poll(async () => (await settingsOf(page.request)).accent).toBe("green");

  // Date & time.
  await settings.getByRole("combobox", { name: "Date format" }).click();
  await page.getByRole("option", { name: "2026-11-19" }).click();
  await settings.getByRole("radiogroup", { name: "Clock" }).getByRole("radio", { name: "24-hour" }).click();
  await settings.getByRole("radiogroup", { name: "First day of the week" }).getByRole("radio", { name: "Sunday" }).click();
  await expect.poll(async () => { const s = await settingsOf(page.request); return [s.dateFormat, s.timeFormat, s.weekStart]; }).toEqual(["iso", "24h", "sunday"]);

  // Window: floating card or edge to edge.
  await settings.getByRole("radiogroup", { name: "Window" }).getByRole("radio", { name: "Edge to edge" }).click();
  await expect(page.locator("main#main")).toHaveAttribute("data-frame", "full");

  // The space editor floats over the app (Settings closes), so you can see the change.
  await settings.getByRole("button", { name: "Edit space" }).click();
  await expect(settings).not.toBeVisible();
  const panel = page.getByRole("dialog", { name: "Edit your space" });
  await panel.getByRole("radio", { name: "Use dark mode" }).click();
  await expect(page.locator("html")).toHaveClass(/dark/);
  await panel.getByRole("radio", { name: "Use light mode" }).click();
  // Dragging a color, adding one, a preset, grain and strength all save.
  const dot = panel.locator(".space-dot").first();
  await dot.scrollIntoViewIfNeeded();
  const box = (await dot.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 60, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await settingsOf(page.request)).space?.colors?.length).toBe(2);
  await panel.getByRole("button", { name: "Add a color" }).click();
  await expect.poll(async () => (await settingsOf(page.request)).space?.colors?.length).toBe(3);
  const before = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--tint-1"));
  await panel.getByRole("radiogroup", { name: "Preset colors" }).getByRole("radio", { name: "ocean" }).click();
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--tint-1"))).not.toBe(before);
  await panel.getByRole("slider", { name: "Color strength" }).focus();
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowRight");
  await expect.poll(async () => (await settingsOf(page.request)).space?.intensity).toBe(33);
  await panel.getByRole("slider", { name: "Grain" }).fill("80");
  await panel.getByRole("slider", { name: "Grain" }).press("ArrowRight");
  await expect.poll(async () => (await settingsOf(page.request)).space?.grain).toBeGreaterThanOrEqual(80);
  await panel.getByRole("button", { name: "Done" }).click();
  await expect(panel).not.toBeVisible();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-accent", "green");
  await expect(page.locator("main#main")).toHaveAttribute("data-frame", "full");
});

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

  await notice.getByRole("button", { name: "Copy token" }).click();
  const copiedWhileMasked = await page.evaluate(() => (window as unknown as { __lastCopiedText: string }).__lastCopiedText);
  expect(copiedWhileMasked).toMatch(/^max_/);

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
