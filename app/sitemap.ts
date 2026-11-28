import type { MetadataRoute } from "next";
import { APP_URL } from "@/lib/config";
import { GUIDES } from "@/lib/docs";
import { PRODUCTS } from "@/lib/marketing/products";
import { getIndexableSites } from "@/lib/server/sites";

export const dynamic = "force-dynamic";

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const core: MetadataRoute.Sitemap = [
    { url: APP_URL, changeFrequency: "weekly", priority: 1 },
    { url: `${APP_URL}/integrations`, changeFrequency: "weekly", priority: 0.8 },
    { url: `${APP_URL}/support`, changeFrequency: "monthly", priority: 0.6 },
    { url: `${APP_URL}/docs`, changeFrequency: "weekly", priority: 0.8 },
    { url: `${APP_URL}/docs/api-reference`, changeFrequency: "weekly", priority: 0.7 },
    { url: `${APP_URL}/connect`, changeFrequency: "monthly", priority: 0.7 },
    { url: `${APP_URL}/privacy`, changeFrequency: "monthly", priority: 0.5 },
    { url: `${APP_URL}/terms`, changeFrequency: "monthly", priority: 0.5 },
    { url: `${APP_URL}/feedback-policy`, changeFrequency: "monthly", priority: 0.5 },
    ...PRODUCTS.map((p) => ({ url: `${APP_URL}/product/${p.slug}`, changeFrequency: "monthly" as const, priority: 0.8 })),
    ...GUIDES.map((g) => ({
      url: `${APP_URL}/docs/${g.slug}`,
      changeFrequency: "monthly" as const,
      priority: 0.7,
    })),
  ];

  const published = await getIndexableSites();
  const seen = new Set(core.map((entry) => entry.url));
  const siteEntries: MetadataRoute.Sitemap = [];
  for (const item of published) {
    const url = `${APP_URL}${item.canonicalPath}`;
    if (seen.has(url)) continue;
    seen.add(url);
    siteEntries.push({
      url,
      lastModified: new Date(item.updatedAt),
      changeFrequency: "weekly",
      priority: item.isRoot ? 0.8 : 0.6,
    });
  }
  return [...core, ...siteEntries];
}
