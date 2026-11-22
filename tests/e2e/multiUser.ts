import { test as base, type BrowserContext, type BrowserContextOptions } from "@playwright/test";

export type PersonFactory = (name: string, options?: BrowserContextOptions) => Promise<BrowserContext>;

/**
 * Shared local multi-user Playwright fixture: sets the `max-dev-user` cookie and
 * guarantees every created BrowserContext is closed during teardown, even on failure.
 */
export const test = base.extend<{ person: PersonFactory }>({
  person: async ({ browser, baseURL }, provide) => {
    const created: BrowserContext[] = [];
    const factory: PersonFactory = async (name, options) => {
      const ctx = await browser.newContext(options);
      created.push(ctx);
      await ctx.addCookies([{ name: "max-dev-user", value: name, url: baseURL! }]);
      return ctx;
    };
    try {
      await provide(factory);
    } finally {
      await Promise.allSettled(created.map((ctx) => ctx.close()));
    }
  },
});

export { expect } from "@playwright/test";
