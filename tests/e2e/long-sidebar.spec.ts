import { expect, test } from "@playwright/test";

const COUNT = 400;

test("a sidebar with hundreds of pages draws the ones in view and still works like a whole list", async ({ page }) => {
  await page.context().addCookies([{ name: "max-dev-user", value: `long_sidebar_${Date.now()}`, url: new URL("/", test.info().project.use.baseURL).origin }]);
  const op = async (name: string, args: Record<string, unknown> = {}) => {
    const res = await page.request.post("/api/local/ops", { data: { op: name, args } });
    const body = await res.json();
    if (body.error) throw new Error(`${name}: ${body.error.message}`);
    return body.result;
  };
  await op("account.init");
  await op("settings.update", { onboarded: true, profileCardOnboarded: true });
  const ids: string[] = [];
  for (let i = 0; i < COUNT; i += 50) {
    const { results } = await op("batch", { operations: Array.from({ length: 50 }, (_, k) => ({ op: "pages.create", args: { title: `Entry ${String(i + k).padStart(3, "0")}` } })) });
    ids.push(...results.map((r: { page: { _id: string } }) => r.page._id));
  }
  const tree = page.getByRole("tree", { name: "Pages" });
  const row = (n: number) => tree.getByRole("treeitem").filter({ hasText: `Entry ${String(n).padStart(3, "0")}` });
  const rows = () => tree.getByRole("treeitem").count();

  // Opening a page far down the list brings it into view.
  await page.goto(`/p/${ids[300]}`);
  await expect(row(300)).toBeInViewport();
  await expect(row(300)).toHaveAttribute("aria-selected", "true");
  expect(await rows()).toBeLessThan(100);
  // Screen readers still hear where it is.
  const size = Number(await row(300).getAttribute("aria-setsize"));
  expect(size).toBeGreaterThanOrEqual(COUNT);
  expect(Number(await row(300).getAttribute("aria-posinset"))).toBe(size - (COUNT - 1 - 300));

  // Scrolling is free: the open page doesn't pull the list back when its row is drawn again.
  const scroller = tree.locator("xpath=ancestor::*[contains(@class,'overflow-y-auto')][1]");
  await scroller.evaluate((el) => (el.scrollTop = 0));
  await expect(row(0)).toBeInViewport();
  await expect(row(300)).toHaveCount(0);
  await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(row(COUNT - 1)).toBeInViewport();
  await scroller.evaluate((el) => (el.scrollTop -= 1500));
  await page.waitForTimeout(300);
  const resting = await scroller.evaluate((el) => el.scrollTop);
  await page.waitForTimeout(300);
  expect(await scroller.evaluate((el) => el.scrollTop)).toBe(resting);

  // A focused row survives being scrolled away, so the keyboard carries on from it.
  await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight));
  const link = row(COUNT - 5).getByRole("link");
  await link.focus();
  await scroller.evaluate((el) => (el.scrollTop = 0));
  await expect(row(0)).toBeInViewport();
  await expect(link).toBeFocused();
  const moved = page.waitForResponse((r) => (r.request().postData() ?? "").includes('"pages.move"') && r.ok());
  await page.keyboard.press("Alt+Shift+ArrowUp");
  await moved;

  // Dragging works on rows that weren't drawn when the page opened.
  await scroller.evaluate((el) => (el.scrollTop = el.scrollHeight));
  await expect(row(COUNT - 1)).toBeInViewport();
  const from = (await row(COUNT - 1).boundingBox())!;
  const to = (await row(COUNT - 3).boundingBox())!;
  await row(COUNT - 1).hover();
  const handle = (await row(COUNT - 1).getByRole("button", { name: /^Drag to move/ }).boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2, (from.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(handle.x + handle.width / 2, to.y + to.height / 2, { steps: 5 });
  const dropped = page.waitForResponse((r) => (r.request().postData() ?? "").includes('"pages.move"') && r.ok());
  await page.mouse.up();
  await dropped;
  const order = (await op("pages.tree")).pages.map((p: { title: string }) => p.title).filter((t: string) => t.startsWith("Entry"));
  expect(order.indexOf(`Entry ${COUNT - 5}`)).toBe(order.indexOf(`Entry ${COUNT - 6}`) - 1);
  expect(order.indexOf(`Entry ${COUNT - 1}`)).toBeLessThan(order.indexOf(`Entry ${COUNT - 2}`));
});
