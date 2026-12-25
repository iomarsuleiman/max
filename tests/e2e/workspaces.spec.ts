import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

test("create a personal workspace, keep its pages separate, and switch back", async ({ page, baseURL }) => {
  // Give each attempt its own account so organizations and failed retries cannot change
  // which workspace the first/second keyboard shortcuts select.
  await page.context().addCookies([{ name: "max-dev-user", value: `ws_${randomUUID().replaceAll("-", "")}`, url: baseURL! }]);
  const name = `Side ${Date.now().toString(36)}`;
  await page.goto("/home");
  await expect(page.getByLabel("Page title")).toBeVisible();
  const sidebar = page.getByRole("complementary", { name: "Sidebar" });
  const dock = sidebar.getByRole("tablist", { name: "Workspaces" });
  const personal = dock.getByRole("tab", { name: "Personal" });
  const side = dock.getByRole("tab", { name });
  await expect(page).toHaveURL(/\/p\//);
  const personalPage = new URL(page.url()).pathname;
  await sidebar.getByRole("button", { name: "New workspace" }).click();
  const dialog = page.getByRole("dialog", { name: "New personal workspace" });
  await dialog.getByLabel("Name").fill(name);
  await dialog.getByRole("button", { name: "Create workspace" }).click();

  // The new workspace opens on its first, empty page, selected in the sidebar dock.
  await expect(side).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(/\/p\//);
  await expect(page.getByLabel("Page title")).toBeVisible();
  await expect(page.getByLabel("Page title")).toHaveValue("");
  const firstPageId = new URL(page.url()).pathname.split("-").pop()!.split("/").pop()!;
  await expect(sidebar.getByText("Welcome to Max")).toHaveCount(0);
  await page.keyboard.press("Escape");
  const created = await page.evaluate(async () => {
    const ws = localStorage.getItem("max:workspace");
    const res = await fetch("/api/local/ops", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ op: "pages.create", kind: "mutation", args: { title: "Only in the side workspace" }, ws }) });
    return (await res.json()).result.page._id as string;
  });
  expect(created).toBeTruthy();
  const workspaceId = await page.evaluate(() => localStorage.getItem("max:workspace"));
  expect(workspaceId).toBeTruthy();
  await page.reload();
  await expect(sidebar.getByText("Only in the side workspace")).toBeVisible();

  // Coming back to a workspace returns to the page you were on there.
  await personal.click();
  await expect(personal).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("Page title")).toHaveValue("Welcome to Max");

  // A stale bookmark can point to a page in another workspace, for example after a move.
  // Opening the side workspace must stay there even when the current page matches that bookmark.
  await page.evaluate(({ workspaceId, personalPage }) => {
    localStorage.setItem(`max:workspace-place:${workspaceId}`, personalPage);
  }, { workspaceId, personalPage });
  await side.click();
  await expect(page).toHaveURL(new RegExp(`${firstPageId}$`));
  // The page itself loads in the new workspace (never "This page doesn't exist").
  await expect(page.getByLabel("Page title")).toBeVisible();
  await expect(page.getByText("This page doesn't exist")).toHaveCount(0);

  // Arc-style: the workspace icons at the foot of the sidebar switch between them.
  await expect(side).toHaveAttribute("aria-selected", "true");
  // Shift+scroll over the sidebar goes to the previous workspace (Personal).
  await sidebar.hover();
  // One gesture crosses the threshold even when CI delays delivery between commands.
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, -180);
  await page.keyboard.up("Shift");
  await expect(personal).toHaveAttribute("aria-selected", "true");
  await dock.getByRole("tab", { name }).click();
  await expect(side).toHaveAttribute("aria-selected", "true");
  await expect(page).toHaveURL(new RegExp(`${firstPageId}$`));
  await expect(page.getByLabel("Page title")).toBeVisible();
  // Keyboard, like Arc: ⌃1 on a Mac (Alt+1 elsewhere) opens the first workspace, ⌃2 the second.
  const mac = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent));
  await page.locator("body").click({ position: { x: 5, y: 5 } }).catch(() => undefined);
  await page.keyboard.press(mac ? "Control+1" : "Alt+1");
  await expect(personal).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("Page title")).toBeVisible();
  await page.keyboard.press(mac ? "Control+2" : "Alt+2");
  await expect(side).toHaveAttribute("aria-selected", "true");

  // Back to the main workspace: the side page isn't there.
  await personal.click();
  await expect(personal).toHaveAttribute("aria-selected", "true");
  await expect(sidebar.getByText("Only in the side workspace")).toHaveCount(0);

  // Settings → Workspace lists both, and the side one can be deleted from inside it.
  await side.click();
  await expect(side).toHaveAttribute("aria-selected", "true");
  await page.goto("/home?settings=workspace");
  const settings = page.getByRole("dialog", { name: "Settings", exact: true });
  await expect(settings.getByRole("heading", { name: "Workspace", exact: true })).toBeVisible();
  await settings.getByRole("button", { name: "Delete", exact: true }).click();
  const confirm = page.getByRole("dialog", { name: `Delete ${name}?` });
  await confirm.getByRole("textbox").fill(name);
  await confirm.getByRole("button", { name: "Delete workspace" }).click();
  await expect(personal).toHaveAttribute("aria-selected", "true");
});

test("a slow answer about the page you left doesn't pull you back to its workspace", async ({ page, baseURL }) => {
  await page.context().addCookies([{ name: "max-dev-user", value: `ws_${randomUUID().replaceAll("-", "")}`, url: baseURL! }]);
  await page.goto("/home");
  await expect(page.getByLabel("Page title")).toBeVisible();
  const sidebar = page.getByRole("complementary", { name: "Sidebar" });
  const dock = sidebar.getByRole("tablist", { name: "Workspaces" });
  await sidebar.getByRole("button", { name: "New workspace" }).click();
  const dialog = page.getByRole("dialog", { name: "New personal workspace" });
  await dialog.getByLabel("Name").fill("Side");
  await dialog.getByRole("button", { name: "Create workspace" }).click();
  const side = dock.getByRole("tab", { name: "Side" });
  await expect(side).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("Page title")).toHaveValue("");

  // The answer about whose page this is lands at the worst moment: as the switch away begins, while the
  // page being left is still there to hear it.
  await page.evaluate(() => {
    let leave = () => {};
    const leaving = new Promise<void>((resolve) => (leave = resolve));
    const fetched = window.fetch;
    const w = window as unknown as { held: number };
    w.held = 0;
    window.fetch = async (...args) => {
      const response = await fetched(...args);
      if (String(args[1]?.body ?? "").includes('"fn":"access"')) {
        w.held++;
        await leaving;
      }
      return response;
    };
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      setItem.call(this, key, value);
      if (key === "max:workspace") leave();
    };
  });
  await dock.getByRole("tab", { name: "Personal" }).click();
  await expect(dock.getByRole("tab", { name: "Personal" })).toHaveAttribute("aria-selected", "true");
  await expect.poll(() => page.evaluate(() => (window as unknown as { held: number }).held)).toBeGreaterThan(0);
  await side.click();
  await expect(page.getByLabel("Page title")).toHaveValue("");
  await expect(side).toHaveAttribute("aria-selected", "true");
  expect(await page.evaluate(() => localStorage.getItem("max:workspace"))).toBeTruthy();
});
