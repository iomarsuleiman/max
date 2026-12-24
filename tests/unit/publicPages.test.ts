import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { GET as llms } from "@/app/llms.txt/route";
import robots from "@/app/robots";
import { APP_URL } from "@/lib/config";
import { GUIDES } from "@/lib/docs";
import { HOME_METADATA, PUBLIC_PAGES, publicMetadata } from "@/lib/marketing/pages";
import { PRODUCTS } from "@/lib/marketing/products";

describe("public pages", () => {
  it("lists every guide and product once, and only pages that exist", () => {
    const paths = PUBLIC_PAGES.map((p) => p.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const g of GUIDES) expect(paths).toContain(`/docs/${g.slug}`);
    for (const p of PRODUCTS) expect(paths).toContain(`/product/${p.slug}`);
    const dynamic = new Set([...GUIDES.map((g) => `/docs/${g.slug}`), ...PRODUCTS.map((p) => `/product/${p.slug}`)]);
    for (const path of paths.filter((p) => !dynamic.has(p))) expect(existsSync(`app${path}/page.tsx`), path).toBe(true);
  });

  it("gives each page a canonical link and share images for both preview formats", () => {
    for (const page of PUBLIC_PAGES) {
      const meta = publicMetadata(page.path);
      const image = { url: `/api/og?page=${encodeURIComponent(page.path)}`, width: 1200, height: 630, alt: `${page.name} · Max` };
      expect(meta.description).toBe(page.description);
      expect(meta.alternates?.canonical).toBe(`${APP_URL}${page.path}`);
      expect(meta.openGraph?.images).toEqual([image]);
      expect(meta.twitter?.images).toEqual([image]);
    }
    expect(HOME_METADATA.alternates?.canonical).toBe(APP_URL);
    expect(publicMetadata("/not-a-page")).toEqual({});
  });

  it("lets crawlers fetch preview images while the rest of the API stays blocked", () => {
    const [rule] = [robots().rules].flat();
    expect(rule.allow).toContain("/api/og");
    expect(rule.disallow).toContain("/api/");
  });

  it("maps every public page in llms.txt", async () => {
    const response = llms();
    expect(response.headers.get("content-type")).toContain("text/plain");
    const text = await response.text();
    for (const page of PUBLIC_PAGES) expect(text).toContain(`](${APP_URL}${page.path}): `);
  });
});
