import { expect, test, type Locator, type Page } from "@playwright/test";

type ShiftSource = { node: Node | null; previousRect: DOMRectReadOnly; currentRect: DOMRectReadOnly };
type PerfVitals = {
  lcp: number;
  cls: number;
  inp: number;
  shifts: { value: number; time: number; sources: { node: string; from: number[]; to: number[] }[] }[];
};

declare global {
  interface Window {
    __maxPerf: PerfVitals;
    __maxClickPaint: Promise<{ paintMs: number; sawSkeleton: boolean }>;
  }
}

type ClickOutcome =
  | { kind: "button"; label: string }
  | { kind: "navigation"; path: string; text: string };

async function measureClick(page: Page, locator: Locator, outcome: ClickOutcome, assertCommit: () => Promise<void>) {
  await locator.evaluate((element, expected) => {
    window.__maxClickPaint = new Promise((resolve) => {
      element.addEventListener("click", (event) => {
        let sawSkeleton = false;
        function frame(now: number) {
          const atDestination = expected.kind === "navigation" && location.pathname === expected.path;
          if (atDestination && document.querySelector('#main [aria-label="Loading content"]')) sawSkeleton = true;
          const committed = expected.kind === "button"
            ? Array.from(document.querySelectorAll("button")).some((button) =>
                button.getAttribute("aria-label") === expected.label && button.getClientRects().length > 0)
            : atDestination &&
                document.querySelector(".bn-editor")?.textContent?.includes(expected.text);
          if (committed) resolve({ paintMs: now - event.timeStamp, sawSkeleton });
          else requestAnimationFrame(frame);
        }
        requestAnimationFrame(frame);
      }, { capture: true, once: true });
    });
  }, outcome);
  const start = performance.now();
  await locator.click();
  await assertCommit();
  const paint = await page.evaluate(() => window.__maxClickPaint);
  return { ...paint, rawMs: performance.now() - start };
}

/**
 * Local Frontend Performance & Web Vitals Qualification Suite.
 *
 * Measures real browser interactions against the isolated local production build:
 * - LCP < 1000 ms
 * - CLS < 0.05
 * - Typing responsiveness < 16 ms (median keystroke frame commit)
 * - Sidebar toggle interaction < 50 ms
 * - Optimistic update < 50 ms
 * - Cached page navigation < 100 ms
 * - Interaction to Next Paint (INP) < 100 ms
 * - Drag-and-drop frame pacing (smooth rAF frame intervals)
 */
test.describe("Frontend Performance & Web Vitals Budgets", () => {
  test("meets LCP, CLS, typing, sidebar, optimistic update, cached nav, INP, and drag frame budgets", async ({ page }) => {
    // Install PerformanceObservers before navigation to capture real LCP, CLS, and Event Timing (INP).
    await page.addInitScript(() => {
      localStorage.setItem("max:spaceTipSeen", "1");
      const perf: PerfVitals = { lcp: 0, cls: 0, inp: 0, shifts: [] };
      window.__maxPerf = perf;
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            perf.lcp = Math.max(perf.lcp, entry.startTime);
          }
        }).observe({ type: "largest-contentful-paint", buffered: true });
      } catch {}
      try {
        let sessionStart = -Infinity;
        let lastShift = -Infinity;
        let sessionValue = 0;
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as (PerformanceEntry & { hadRecentInput: boolean; value: number; sources: ShiftSource[] })[]) {
            if (entry.hadRecentInput || entry.value <= 0) continue;
            if (entry.startTime - lastShift >= 1000 || entry.startTime - sessionStart >= 5000) {
              sessionStart = entry.startTime;
              sessionValue = 0;
            }
            lastShift = entry.startTime;
            sessionValue += entry.value;
            perf.cls = Math.max(perf.cls, sessionValue);
            perf.shifts.push({
              value: entry.value,
              time: entry.startTime,
              sources: entry.sources.map(({ node, previousRect, currentRect }) => {
                const element = node instanceof Element ? node : node?.parentElement;
                const path: string[] = [];
                for (let el = element; el && path.length < 4; el = el.parentElement) {
                  const label = el.id || el.getAttribute("aria-label") || el.getAttribute("class");
                  path.unshift(label ? `${el.localName}[${label}]` : el.localName);
                }
                return {
                  node: path.join(" > "),
                  from: [previousRect.x, previousRect.y, previousRect.width, previousRect.height],
                  to: [currentRect.x, currentRect.y, currentRect.width, currentRect.height],
                };
              }),
            });
          }
        }).observe({ type: "layout-shift", buffered: true });
      } catch {}
      try {
        new PerformanceObserver((list) => {
          for (const entry of list.getEntries() as (PerformanceEntry & { interactionId: number })[]) {
            if (entry.interactionId) perf.inp = Math.max(perf.inp, entry.duration);
          }
        }).observe({ type: "event", buffered: true, durationThreshold: 16 } as PerformanceObserverInit);
      } catch {}
    });

    // 1. Seed account & two pages via local API (skipping onboarding modal) so benchmarks run on real pages.
    const postOp = async (op: string, args: Record<string, unknown> = {}) => {
      const res = await page.request.post("/api/local/ops", { data: { op, args } });
      expect(res.ok(), await res.text()).toBe(true);
      return ((await res.json()) as { result: unknown }).result;
    };
    await postOp("account.init");
    await postOp("settings.update", { onboarded: true, profileCardOnboarded: true });
    const tag = Date.now().toString(36);
    const title1 = `Perf Alpha ${tag}`;
    const title2 = `Perf Beta ${tag}`;
    const p1 = (await postOp("pages.create", {
      title: title1,
      markdown: "Baseline paragraph for typing and navigation benchmark.",
    })) as { page: { _id: string } };
    const p2 = (await postOp("pages.create", {
      title: title2,
      markdown: "Second page for cached client-side navigation check.",
    })) as { page: { _id: string } };
    const created = { p1: p1.page._id, p2: p2.page._id };

    // 2. Measure clean LCP & CLS on direct page load.
    await page.goto(`/p/${created.p1}`, { waitUntil: "domcontentloaded" });
    const editor = page.locator(".bn-editor").first();
    await expect(editor).toContainText("Baseline paragraph for typing and navigation benchmark.", { timeout: 10_000 });
    const tree = page.getByRole("tree", { name: "Pages" });
    const linkP2 = tree.getByRole("link", { name: title2 }).first();
    const linkP1 = tree.getByRole("link", { name: title1 }).first();
    await expect(linkP1).toBeVisible();
    await expect(linkP2).toBeVisible();
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    });

    const vitals = await page.evaluate(() => window.__maxPerf);

    // 3. Typing responsiveness: measure per-keystroke commit time inside the editor.
    await editor.locator("p").first().click();
    const typingSamples: number[] = [];
    for (const ch of "Fast local typing check 12345") {
      const dt = await page.evaluate(async (char) => {
        const t0 = performance.now();
        document.execCommand("insertText", false, char);
        await new Promise<void>((r) => requestAnimationFrame(() => r()));
        return performance.now() - t0;
      }, ch);
      typingSamples.push(dt);
    }
    typingSamples.sort((a, b) => a - b);
    const typingMedianMs = typingSamples[Math.floor(typingSamples.length / 2)] ?? 0;

    // 4. Sidebar interaction latency: toggle sidebar collapse/expand.
    const sidebarToggle = page.getByRole("button", { name: /Close sidebar/i }).first();
    const openSidebar = page.getByRole("button", { name: "Open sidebar", exact: true });
    const sidebar = await measureClick(page, sidebarToggle, { kind: "button", label: "Open sidebar" }, async () => {
      await expect(openSidebar).toBeVisible();
      await expect(tree).toBeHidden();
    });
    await openSidebar.click();

    // 5. Optimistic update: toggle Favorite star in topbar and measure immediate visual reflection.
    const favorite = await measureClick(page, page.getByRole("button", { name: "Add to Favorites", exact: true }),
      { kind: "button", label: "Remove from Favorites" }, () =>
        expect(page.getByRole("button", { name: "Remove from Favorites", exact: true })).toHaveAttribute("aria-pressed", "true"));

    // 6. Cached page navigation: click p2 in sidebar, then back to p1 (warmed in React/Next cache).
    await linkP2.click();
    await expect(editor).toContainText("Second page for cached client-side navigation check.");
    const canonicalP1 = await linkP1.evaluate((link) => new URL(link.getAttribute("href")!, location.href).pathname);
    const cachedNav = await measureClick(page, linkP1, { kind: "navigation", path: canonicalP1, text: "Baseline paragraph" }, async () => {
      await page.waitForURL((url) => url.pathname === canonicalP1, { waitUntil: "commit", timeout: 5000 });
      await expect(editor).toContainText("Baseline paragraph");
    });

    // 7. Real drag-and-drop frame pacing on sidebar tree (24 rAF frames while dragging pointer).
    const dragHandle = tree.getByRole("button", { name: `Drag to move ${title1}` }).first();
    const box = await dragHandle.boundingBox();
    const fpsPromise = page.evaluate(async () => {
      const frames: number[] = [];
      let last = performance.now();
      for (let i = 0; i < 24; i++) {
        await new Promise<void>((r) =>
          requestAnimationFrame((now) => {
            frames.push(now - last);
            last = now;
            r();
          }),
        );
      }
      const avgFrameMs = frames.slice(2).reduce((s, x) => s + x, 0) / Math.max(1, frames.length - 2);
      return { avgFrameMs, approxFps: 1000 / Math.max(1, avgFrameMs) };
    });
    if (box) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.down();
      for (let step = 1; step <= 8; step++) {
        await page.mouse.move(box.x + box.width / 2 + step * 3, box.y + box.height / 2 + step * 4);
      }
      await page.mouse.up();
    }
    const fpsResult = await fpsPromise;

    const finalVitals = await page.evaluate(() => window.__maxPerf);

    console.log(
      JSON.stringify(
        {
          lcpMs: +finalVitals.lcp.toFixed(1),
          loadCls: +vitals.cls.toFixed(4),
          finalCls: +finalVitals.cls.toFixed(4),
          ...(finalVitals.cls > 0 && { layoutShifts: finalVitals.shifts }),
          inpMs: +finalVitals.inp.toFixed(1),
          typingMedianMs: +typingMedianMs.toFixed(2),
          sidebarMs: +sidebar.paintMs.toFixed(2),
          sidebarRawMs: +sidebar.rawMs.toFixed(2),
          optimisticMs: +favorite.paintMs.toFixed(2),
          optimisticRawMs: +favorite.rawMs.toFixed(2),
          cachedNavMs: +cachedNav.paintMs.toFixed(2),
          cachedNavRawMs: +cachedNav.rawMs.toFixed(2),
          approxFps: +fpsResult.approxFps.toFixed(1),
        },
        null,
        2,
      ),
    );

    expect.soft(vitals.cls, "CLS before interactions").toBeLessThan(0.05);
    expect.soft(finalVitals.cls, "CLS after interactions").toBeLessThan(0.05);
    expect.soft(finalVitals.lcp).toBeGreaterThan(0);
    expect.soft(finalVitals.lcp).toBeLessThan(1000);
    expect.soft(finalVitals.inp).toBeLessThan(100);
    expect.soft(typingMedianMs).toBeLessThan(16);
    expect.soft(sidebar.paintMs).toBeLessThan(50);
    expect.soft(favorite.paintMs).toBeLessThan(50);
    expect.soft(cachedNav.paintMs).toBeLessThan(100);
    expect.soft(cachedNav.sawSkeleton, "Cached navigation painted a loading skeleton").toBe(false);
    expect.soft(fpsResult.approxFps).toBeGreaterThanOrEqual(55);
  });

  test("opening a page never resends the sidebar, whatever the workspace's size", async ({ page }) => {
    const post = async (op: string, args: Record<string, unknown> = {}) => {
      const res = await page.request.post("/api/local/ops", { data: { op, args } });
      expect(res.ok(), await res.text()).toBe(true);
      return ((await res.json()) as { result: { page: { _id: string } } }).result;
    };
    await page.addInitScript(() => localStorage.setItem("max:spaceTipSeen", "1"));
    await post("account.init");
    await post("settings.update", { onboarded: true, profileCardOnboarded: true });
    const tag = Date.now().toString(36);
    const names = [`Wire One ${tag}`, `Wire Two ${tag}`, `Wire Three ${tag}`];
    const ids: string[] = [];
    for (const title of names) ids.push((await post("pages.create", { title, markdown: `Content of ${title}.` })).page._id);
    for (let i = 0; i < 4; i++) {
      await post("batch", { operations: Array.from({ length: 50 }, (_, k) => ({ op: "pages.create", args: { parentId: ids[0], title: `Filler ${i}-${k} ${tag}` } })) });
    }
    const editor = page.locator(".bn-editor").first();
    await page.goto(`/p/${ids[1]}`);
    await expect(editor).toContainText(`Content of ${names[1]}.`);
    await page.waitForLoadState("networkidle").catch(() => undefined);

    const responses: { op: string; bytes: Promise<number> }[] = [];
    page.on("response", (res) => {
      const url = new URL(res.url());
      if (!url.pathname.startsWith("/api/local/") || url.pathname.endsWith("/events")) return;
      const op = (JSON.parse(res.request().postData() ?? "{}") as { op?: string }).op ?? url.pathname;
      responses.push({ op, bytes: res.body().then((b) => b.byteLength, () => 0) });
    });
    // Resting on the link gets everything ready, so the click itself waits for no route.
    const link = page.getByRole("tree", { name: "Pages" }).getByRole("link", { name: names[2] });
    const route = page.waitForResponse((res) => new URL(res.url()).searchParams.has("_rsc") && res.url().includes(ids[2]));
    await link.hover();
    await (await route).finished();
    const routeRequests: string[] = [];
    page.on("request", (req) => {
      if (new URL(req.url()).searchParams.has("_rsc")) routeRequests.push(req.url());
    });
    const recents = page.waitForResponse((res) => (res.request().postData() ?? "").includes('"pages.recents"'));
    await link.click();
    await expect(editor).toContainText(`Content of ${names[2]}.`);
    // Recents refresh last, once the visit is recorded.
    await recents;

    const bytes = (await Promise.all(responses.map((r) => r.bytes))).reduce((sum, n) => sum + n, 0);
    expect(responses.map((r) => r.op)).not.toContain("pages.tree");
    expect(routeRequests).toEqual([]);
    expect(bytes).toBeLessThan(20_000);
  });
});
