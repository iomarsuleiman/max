import { expect, test } from "@playwright/test";
import { pageIdFromPath } from "../../lib/pageUrl";

test("mobile navigation drawer opens and navigates", async ({ page }) => {
  await page.goto("/home");
  await page.waitForURL(/\/p\//);
  await page.getByRole("button", { name: "Open navigation" }).click();
  const nav = page.getByRole("dialog", { name: "Navigation" });
  await expect(nav).toBeVisible();
  // Like Notion, the places you visit now and then are in the ⊞ menu at the foot of the sidebar.
  await nav.getByRole("button", { name: "More" }).click();
  await page.getByRole("menuitem", { name: /Templates/ }).click();
  await expect(page).toHaveURL(/\/templates/);
  await expect(page.getByRole("heading", { name: "Templates", exact: true })).toBeVisible();
});

test("mobile page options show both submenus inside the viewport", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/home");
  await page.waitForURL(/\/p\//);
  const options = page.getByRole("button", { name: "Page options" });
  const back = page.getByRole("menuitem", { name: "Back to page options" });
  await options.tap();

  await page.getByRole("menuitem", { name: "More", exact: true }).tap();
  await expect(back).toBeFocused();
  const exportItem = page.getByRole("menuitem", { name: "Export as Markdown" });
  await exportItem.scrollIntoViewIfNeeded();
  await expect(exportItem).toBeInViewport({ ratio: 1 });
  await back.tap();
  await expect(page.getByRole("menuitem", { name: "More", exact: true })).toBeFocused();

  await page.getByRole("menuitem", { name: "Appearance & layout" }).tap();
  const smallText = page.getByRole("menuitemcheckbox", { name: "Small text" });
  const checked = (await smallText.getAttribute("aria-checked")) === "true";
  await smallText.tap();
  await expect(smallText).toHaveAttribute("aria-checked", String(!checked));
  await smallText.tap();
  await expect(smallText).toHaveAttribute("aria-checked", String(checked));
  await page.keyboard.press("Escape");
  await options.tap();
  await expect(back).toHaveCount(0);
  await expect(page.getByRole("menuitem", { name: "More", exact: true })).toBeVisible();
});

test("mobile card stays compact and settings remain reachable", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/home?settings=about");
  const dialog = page.getByRole("dialog", { name: "Settings", exact: true });
  const card = dialog.getByRole("article", { name: "Your profile card preview" });
  await expect(card).toBeVisible();
  expect((await card.boundingBox())!.width).toBeLessThanOrEqual(248);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/max-mobile-card.png" });
  await dialog.getByRole("button", { name: "Close settings", exact: true }).click();
  await expect(dialog).not.toBeVisible();
});

test("mobile keyboard toolbar formats, inserts blocks and saves without losing focus", async ({ page }) => {
  // A real phone opens the OS keyboard. Model its visual viewport here, keeping layout width unchanged.
  await page.addInitScript(() => {
    // Windows WebKit emulates touch events but reports zero touch points; model the phone hardware too.
    Object.defineProperty(navigator, "maxTouchPoints", { configurable: true, get: () => 5 });
    let height = 840;
    if (window.visualViewport) Object.defineProperty(window.visualViewport, "height", { configurable: true, get: () => height });
    Object.defineProperty(window, "setTestKeyboardHeight", {
      value: (next: number) => {
        height = next;
        window.visualViewport?.dispatchEvent(new Event("resize"));
      },
    });
  });
  await page.goto("/home");
  await page.waitForURL(/\/p\//);
  const original = page.url();
  // A new page is one tap away in the top bar.
  await page.locator(".max-topbar").getByRole("button", { name: "New note", exact: true }).click();
  await page.waitForURL((url) => url.href !== original && url.pathname.startsWith("/p/"));
  const editor = page.locator(".bn-editor");
  await expect(editor).toBeVisible();
  // Starting a swipe in the editor's blank space must leave the gesture to the browser.
  expect(await editor.evaluate((element) => element.dispatchEvent(new PointerEvent("pointerdown", {
    bubbles: true, cancelable: true, pointerType: "touch", isPrimary: true, button: 0,
  })))).toBe(true);
  await editor.click();
  await editor.press("Control+End");
  await editor.press("Enter");
  await page.evaluate(() => {
    Reflect.get(window, "setTestKeyboardHeight")(470);
  });
  const toolbar = page.locator(".bn-mobile-formatting-toolbar");
  await expect(toolbar).toBeVisible();
  await toolbar.getByRole("button", { name: /^Bold/ }).click();
  await page.keyboard.insertText("Mobile bold note");
  await expect(editor.locator("strong").filter({ hasText: "Mobile bold note" })).toBeVisible();
  await toolbar.getByRole("button", { name: "More formatting", exact: true }).tap();
  await expect(toolbar.getByRole("group", { name: "More formatting" })).toBeVisible();
  await expect(toolbar.getByRole("button", { name: /^Underline/ })).toBeVisible();
  expect(await toolbar.evaluate((element) => element.scrollWidth <= innerWidth)).toBe(true);
  await toolbar.getByRole("button", { name: "More formatting", exact: true }).click();
  await toolbar.getByRole("button", { name: "Insert block", exact: true }).click();
  await page.getByRole("option", { name: /^Heading 2/ }).click();
  await page.keyboard.insertText("Phone heading");
  await expect(editor.getByRole("heading", { name: "Phone heading", exact: true }).last()).toBeVisible();
  // Undo and redo sit in the main row above the keyboard.
  await toolbar.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(editor.getByRole("heading", { name: "Phone heading", exact: true })).toHaveCount(0);
  await toolbar.getByRole("button", { name: "Redo", exact: true }).click();
  await expect(editor.getByRole("heading", { name: "Phone heading", exact: true })).toBeVisible();
  await toolbar.getByRole("button", { name: "Insert block", exact: true }).click();
  await page.getByRole("option", { name: /^Code/ }).click();
  await page.keyboard.insertText("const message = '" + "A_long_unbroken_code_line_".repeat(30) + "';");
  const code = editor.locator('[data-content-type="codeBlock"] pre');
  await expect(code).toBeVisible();
  expect(await code.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  const scroll = page.locator("#page-scroll");
  expect(await scroll.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await toolbar.getByRole("button", { name: "More formatting", exact: true }).click();
  await toolbar.getByRole("button", { name: "Duplicate block", exact: true }).click();
  await expect(editor.locator('[data-content-type="codeBlock"]')).toHaveCount(2);
  await toolbar.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(editor.locator('[data-content-type="codeBlock"]')).toHaveCount(1);
  // Selection handles must own scrolling, even when the selected range extends under the keyboard.
  const selectionScrolls = await editor.evaluate(async (element) => {
    const scroller = element.closest<HTMLElement>("#page-scroll");
    if (!scroller) throw new Error("Missing page scroller");
    const original = scroller.scrollBy;
    let calls = 0;
    scroller.scrollBy = () => { calls++; };
    try {
      const range = document.createRange();
      range.selectNodeContents(element);
      const selection = window.getSelection();
      if (!selection) throw new Error("Missing native selection");
      selection.removeAllRanges();
      selection.addRange(range);
      for (let i = 0; i < 4; i++) {
        document.dispatchEvent(new Event("selectionchange"));
        window.visualViewport?.dispatchEvent(new Event("scroll"));
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      // Selection handles can transiently report a caret. Selection and viewport scroll
      // events are not requests to reveal that caret.
      selection.collapseToEnd();
      for (let i = 0; i < 2; i++) {
        document.dispatchEvent(new Event("selectionchange"));
        window.visualViewport?.dispatchEvent(new Event("scroll"));
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
      }
      return calls;
    } finally {
      scroller.scrollBy = original;
    }
  });
  expect(selectionScrolls).toBe(0);
  // The line being typed stays above the keyboard and the formatting row.
  await editor.press("Control+End");
  await page.keyboard.insertText(" tail");
  await expect.poll(() => page.evaluate(() => window.getSelection()!.getRangeAt(0).getBoundingClientRect().bottom)).toBeLessThanOrEqual(470 - 56);
  await page.screenshot({ path: "test-results/max-mobile-editor.png" });
  await toolbar.getByRole("button", { name: "Done editing", exact: true }).click();
  await expect(toolbar).not.toBeVisible();
  const pageId = pageIdFromPath(new URL(page.url()).pathname);
  await expect.poll(async () => {
    const response = await page.request.post("/api/local/ops", {
      data: { op: "documents.get", kind: "query", args: { pageId, format: "markdown" } },
    });
    return (await response.json()).result?.markdown;
  }).toContain("Phone heading");
  await page.reload();
  await expect(editor).toContainText("Phone heading");
  await expect(editor).toContainText("Mobile bold note");
});


test("wide mobile documents wrap text, stack columns and scroll tables locally", async ({ page, request }) => {
  const created = await request.post("/api/local/ops", { data: { op: "pages.create", args: { title: "Wide phone document" } } });
  expect(created.ok()).toBe(true);
  const pageId = (await created.json()).result.page._id;
  const paragraph = (text: string) => ({ type: "paragraph", content: [{ type: "text", text, styles: {} }] });
  const saved = await request.post("/api/local/ops", { data: { op: "documents.save", args: { pageId, blocks: [
    paragraph("Unbroken_".repeat(60)),
    { type: "columnList", children: [
      { type: "column", props: { width: 1 }, children: [paragraph("First column on a phone")] },
      { type: "column", props: { width: 1 }, children: [paragraph("Second column on a phone")] },
    ] },
    { type: "table", content: { type: "tableContent", rows: [
      { cells: Array.from({ length: 12 }, (_, index) => [{ type: "text", text: `Column ${index}`, styles: {} }]) },
      { cells: Array.from({ length: 12 }, () => [{ type: "text", text: "A wide table cell", styles: {} }]) },
    ] } },
  ] } } });
  expect(saved.ok()).toBe(true);
  await page.goto(`/p/${pageId}`);
  const editor = page.locator(".bn-editor");
  await expect(editor).toContainText("Second column on a phone");
  await expect(editor.locator(".bn-block-column-list")).toHaveCSS("flex-direction", "column");
  await expect(page.locator(".lx-side-menu:visible")).toHaveCount(0);
  const scroll = page.locator("#page-scroll");
  expect(await scroll.evaluate((element) => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  const table = editor.locator('[data-content-type="table"] .tableWrapper');
  await table.scrollIntoViewIfNeeded();
  expect(await table.evaluate((element) => element.scrollWidth > element.clientWidth)).toBe(true);
  await table.evaluate((element) => { element.scrollLeft = element.scrollWidth; });
  expect(await table.evaluate((element) => element.scrollLeft)).toBeGreaterThan(0);
  await page.screenshot({ path: "test-results/max-mobile-wide-content.png" });
});

test("tapping a text field doesn't zoom the page on iPhone; Android keeps the plain viewport", async ({ page }, info) => {
  await page.goto("/home?settings=preferences");
  const viewport = page.locator('meta[name="viewport"]');
  if (info.project.name === "mobile-webkit") await expect(viewport).toHaveAttribute("content", /maximum-scale=1/);
  else await expect(viewport).not.toHaveAttribute("content", /maximum-scale/);
});

test("selecting text on a phone doesn't open the keyboard; a tap to type does", async ({ page }) => {
  await page.goto("/home");
  await page.waitForURL(/\/p\//);
  const editable = page.locator(".bn-editor[contenteditable=true]");
  await expect(editable).toBeVisible();
  // Reading mode: selection handles work, but no on-screen keyboard.
  await expect(editable).toHaveAttribute("inputmode", "none");
  // A deliberate tap on text switches to typing (the keyboard opens there).
  const box = (await editable.locator("p").first().boundingBox())!;
  await page.touchscreen.tap(box.x + 8, box.y + box.height / 2);
  await expect(editable).toHaveAttribute("inputmode", "text");
  // Leaving the editor goes back to reading mode.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await expect(editable).toHaveAttribute("inputmode", "none");
});

test("phone notifications remain bottom-centered and bounded, even expanded", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.goto("/home");
  await page.waitForURL(/\/p\//);
  await page.locator(".bn-editor").waitFor();
  const setMessage = (msg: string) =>
    page.evaluate((m) => {
      const w = window as unknown as { __mockToastMsg?: string; __mockToastInstalled?: boolean };
      w.__mockToastMsg = m;
      if (w.__mockToastInstalled) return;
      w.__mockToastInstalled = true;
      const orig = window.fetch.bind(window);
      window.fetch = async (input, init) => {
        const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
        if (url.includes("/api/local/ops") && typeof init?.body === "string" && init.body.includes('"pages.create"')) {
          return new Response(JSON.stringify({ error: { code: "VALIDATION", message: w.__mockToastMsg ?? "" } }), { status: 400, headers: { "Content-Type": "application/json" } });
        }
        return orig(input, init);
      };
    }, msg);
  let message = "Short notification";
  await setMessage(message);
  const trigger = page.locator(".max-topbar").getByRole("button", { name: "New note", exact: true });
  const assertBounds = async () => {
    const toast = page.locator('[data-sonner-toast].max-toast[data-front="true"]');
    await expect(toast).toBeVisible();
    await expect.poll(async () => {
      const box = await toast.boundingBox();
      const viewport = await page.evaluate(() => ({ width: document.documentElement.clientWidth, height: document.documentElement.clientHeight }));
      return !!box && box.x >= 11 && box.x + box.width <= viewport.width - 11
        && Math.abs(box.x + box.width / 2 - viewport.width / 2) <= 1
        && box.y >= 0 && box.y + box.height <= viewport.height - 11;
    }).toBe(true);
    return toast;
  };
  await trigger.click();
  await expect(page.getByText(message, { exact: true })).toBeVisible();
  const short = await assertBounds();
  await short.getByRole("button", { name: /close toast/i }).click();
  message = "Very long notification " + "unbroken_content_".repeat(250);
  await setMessage(message);
  await trigger.click();
  const long = await assertBounds();
  await long.getByRole("button", { name: "Expand notification" }).click();
  await expect(long).toHaveAttribute("data-expanded-content", "true");
  await assertBounds();
  await page.evaluate(() => { document.documentElement.dir = "rtl"; });
  await assertBounds();
  await page.setViewportSize({ width: 430, height: 500 });
  await assertBounds();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
